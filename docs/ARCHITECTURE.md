# FounderOS — architecture analysis

## What it is

A self-hosted, single-process "personal operating system" for a one-person
business — a command center that unifies clients, comms, social, finances,
knowledge, and a roster of AI agents. It's the **GladOS codebase** with
FounderOS v1's Agents board and Social pages layered on (`founderos/`).
Everything runs as one Node.js app; there is no separate backend, database
server, or Docker. It doubles as a product demo ("Filming mode") and a real
workspace.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 14 App Router, React 18, TypeScript 5 |
| Storage | SQLite via `better-sqlite3` (WAL mode), file on disk — `data/` or `demo-data/` |
| Validation | zod — every row is parsed through a schema on read |
| Styling | Tailwind 3, bundled Geist/JetBrains Mono fonts, lucide-react + simple-icons, all colors as CSS tokens in `app/globals.css` |
| AI | Vercel AI SDK + AI Gateway (`AI_GATEWAY_API_KEY`, default `anthropic/claude-sonnet-5`); `LLM_PROVIDER=stub` for offline/tests |
| Integrations | ~33 connectors: imapflow/nodemailer (mail), Slack, Notion, Stripe, node-ical/CalDAV, plus HTTP connectors (Beehiiv, ManyChat, Attio, Zernio, Meta Ads, etc.) |
| Tests | Vitest (~372 test files), `tsc --noEmit`, GitHub Actions CI on Node 22 |

## Directory layout

```
app/            ~35 pages (App Router) + app/api/ (~188 route files)
components/     ~106 shared UI files + per-feature subdirs
founderos/      v1 island: Agents board / Social UI + its own lib (no own data layer)
lib/            ~179 files — all domain logic, connectors, repos, view builders
  lib/connectors/   third-party integrations (status + live reads)
  lib/db-ext/       additive repositories (trading, clients, lab, usage…)
  lib/demo/         the demo company (company.json + seeders + fake brain store)
  lib/agents/       agent runtime, chat, conductor routing
  lib/wizard/       wizard project store + protocol
scripts/serve.mjs boot wrapper (env checks, bind address, preview build mode)
tests/          ~372 vitest files incl. smoke.test.ts + smoke-api.test.ts
archive/        retired pages (design prototypes, old content page)
```

## Data layer — the core pattern

Everything flows through one file: `lib/db.ts` (~2,300 lines). `openDb()`
returns a `GladosDb` — a bag of ~30 **repositories** (`db.agents.all()`,
`db.funnel`, `db.social`, `db.agentMessages.insert()`…). Key traits:

- **DDL is embedded as string constants** (`DDL`, `FO_DDL`, `LAB_DDL`) with
  `CREATE TABLE IF NOT EXISTS`, run on every open — plus idempotent column
  migrations (`migrateLabV2`, `migrateAgentsTable`, …) and `retireTables` for
  dead tables. No external migration tool.
- **Zod at the boundary**: rows are `.parse()`d into typed domain objects on
  read; JSON columns (tools, tool_calls, snapshots) are serialized/parsed
  inside the repos.
- `lib/data.ts` is the app-level singleton `getDb()`: resolves `GLADOS_DB` →
  `data/glados.db` (with legacy `founder-os.db` fallback), seeds only
  structural rows (departments + agent roster) on first touch — a fresh real
  install is **blank by design**.
- Domain files like `lib/chats-view.ts`, `lib/home-summary.ts` are **view
  builders**: pages and API routes share the same builder so a page and its
  GET route can never disagree.

## The dual-mode data trick (real vs. demo)

`lib/paths.ts` decides *which directory* the OS reads. `filmingMode()`
resolves: `GLADOS_DATA_DIR` → `DEMO_MODE` env → `.glados-mode` file (written
by the Settings toggle, re-read every ~1s) → `GLADOS_DEFAULT_MODE` (default
`demo`). Demo mode flips the path to `demo-data/` — it never seeds over real
data, so toggling can't destroy real history. `lib/demo/store.ts` builds
`demo-data/` on first use from `lib/demo/company.json` (all ISO dates shifted
to "now", rebuilt weekly so charts never age out), and `lib/demo-mode.ts`
supplies scripted stand-ins (`demoConnectors`, `demoComms`, `demoTasks`,
`demoEvents`) for surfaces that would otherwise read empty live systems.
`assertSeedTarget()` hard-refuses seeds against `data/`.

## Connectors & credentials

- Each of the ~33 files in `lib/connectors/` exports a `status()` returning
  `ConnectorStatus { state: 'connected' | 'not_configured' | 'error',
  detail, capabilities? }` — per-capability states so e.g. WhatsApp can be
  "reads local app, can't send" (`lib/connectors/types.ts`).
- `lib/connectors/index.ts` aggregates all checks through `lib/swr.ts`: a
  server-side stale-while-revalidate cache on `globalThis` (per-source TTLs,
  shared in-flight calls, generation-based invalidation). `lib/warm.ts`
  pre-warms these at boot.
- `lib/creds.ts` resolves secrets in order: fresh-read `.env.local` →
  `process.env` → machine credential files (`~/.config/social/.env`,
  `~/knowledge/.env.agents`, MCP registrations in `~/.config/mcp.json`).
  Blank values are a deliberate "unset". `upsertEnvLocal` powers the UI
  connect flow without a restart, and invalidates the SWR cache so the next
  render re-checks for real.

## Agent system

- `lib/agents/runtime.ts`: `RuntimeAgent` interface — `run()`,
  `configured?()`, `respond?()`, `chatTools?()` (read-only
  zod-parameterized tools wrapping connectors). Runs are journaled to
  `agent_runs`/`cron_runs`.
- `lib/agents/chat.ts`: persists each turn to `agent_messages`, builds a
  system prompt (incl. current screen context for grounding), calls the LLM
  provider with the agent's tools.
- `lib/agents/conductor.ts`: the "Wizard" router — `@name` mention or
  model-picks-best-agent, then delegates to that agent's chat.
- `lib/cron-loop.ts` (enabled by `GLADOS_CRON=1`): a 60s in-process loop
  that POSTs `/api/cron/tick` over loopback — deliberately routed through
  HTTP so cron jobs share the same module graph and DB handle as the routes.

## Request/data flow

1. **Boot** — `serve.mjs` parses `.env.local`, refuses non-loopback binds
   without a password, spawns `next` on `:4100`. `instrumentation.ts` then
   builds the demo store if needed, warms caches, and starts the cron loop.
2. **Gate** — `middleware.ts` (edge) asks node-side `/api/auth/check` over
   loopback whether a password exists and whether the session cookie is
   valid (10s cache, fail-closed). Decision table in `lib/auth-gate.ts`:
   open paths pass, no-password+non-loopback gets a 503 explaining setup,
   authed passes, else 401/redirect to `/login`. Also blocks cross-origin
   mutations.
3. **Read path** — page (server component, `force-dynamic`) or API route →
   `getDb()` → repo → zod parse → view builder, which may merge live
   connector reads (SWR-cached, demo stand-ins when filming) → RSC render
   or JSON.
4. **Write path** — API routes → repo inserts/upserts, or `upsertEnvLocal`
   for credentials → `invalidateSwr` so subsequent reads are fresh.
5. **Chat path** — `POST /api/agents/[id]/chat` → `chatWithAgent` →
   history from SQLite → `llm.chat` (gateway or stub) → tool calls
   executed → assistant turn persisted → reply + full thread returned.

## Design rules that shape the code

- **Honest or absent**: nothing may claim a state the system isn't in —
  unconfigured connectors render *Not configured* + a *Set up* link;
  `tests/setup-links.test.ts` enforces it. This is why `ConnectorStatus`,
  `configured?()`, and the demo stand-ins all exist.
- **Dual branding**: `GLADOS_BRAND` flips the product name between FounderOS
  and GladOS (`lib/brand.ts`), inlined at build.
- **Modules**: `getModulesOff`/`ModuleGate` gate whole feature areas.
- Renames are handled at the edge (`ad-engine` → `creative-engine`
  redirects + body-preserving rewrites, asset-dir migration at boot).

## Testing & CI

~372 vitest files covering unit-level domain logic plus two smoke suites:
every page renders, every GET route answers 200. CI (`ci.yml`) runs
typecheck + tests on every push. Notable enforcement tests beyond smoke:
`setup-links.test.ts` (honesty), `auth-gate.test.ts`,
`analytics-honesty.test.ts`, `code-splitting.test.ts`. Node 22 is pinned
because Node 24 crashes better-sqlite3 in vitest.

## Observations

- **Strengths**: unusually disciplined architecture for a solo project —
  one DB abstraction, one creds resolver, one cache, shared view builders,
  heavy "honesty" invariants backed by tests. The demo/real directory-swap
  is a clean way to ship a populated demo with zero risk to real data.
- **Costs**: `lib/db.ts` and `lib/schemas.ts` are monolithic (~2.3k / ~1.9k
  lines); `lib/` is a flat 179-file namespace where finding things requires
  knowing the naming convention (`*-view.ts` = page payload, `*-data.ts` =
  reads, `db-ext/` = newer repos). Comments carry SPEC/FR references
  (`SPEC O12`, `F9`, `S02 FR-14`) pointing to docs not all present in this
  repo.
- **One discrepancy**: `CLAUDE.md`/`AGENTS.md` instruct agents to read
  `docs/PROJECTS.md` and `docs/projects/<name>/TASKS.md`, but neither
  exists — `docs/` only contains `TASKS-REDESIGN.md` and `THEMES.md`.
  Either the board moved elsewhere or the rules are stale; worth flagging.
