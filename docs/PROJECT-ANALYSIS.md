# FounderOS — project analysis

*Analysis date: 2026-11-23 (HEAD `e26392c`). Companion to `docs/ARCHITECTURE.md`,
which this extends with structure, implementation detail and data-flow diagrams.*

## 1. What the project is

FounderOS is a **self-hosted, single-process "personal operating system"** for a
one-person business. It brings clients, comms, social growth, revenue, finances,
knowledge and a roster of AI agents onto one operating picture.

It is the **GladOS codebase** with two additions of its own:

- `founderos/` — the FounderOS v1 Agents board and Social UI (`app/agents`,
  `app/social`), reading GladOS's database and connectors (no data layer of its own).
- `lib/demo/` — a fictional demo company. A fresh clone opens in demo
  ("Filming") mode, built into `demo-data/`, and never writes to `data/`.

Everything runs as **one Next.js server** on port 4100: no separate backend, no
database server, no Docker.

## 2. Technical stack

| Layer | Technology | Notes |
|---|---|---|
| Runtime | Node.js 22 LTS (`.node-version`) | Node 24 crashes `better-sqlite3` under vitest |
| Framework | Next.js 14 App Router, React 18, TypeScript 5 | Server components, route handlers, edge middleware, `instrumentation.ts` boot hook |
| Storage | SQLite via `better-sqlite3` (WAL) | Main `glados.db`, plus `ledger.db`, `bank.db`, and JSON/markdown file stores under the data dir |
| Validation | zod (`lib/schemas.ts`, ~1.9k lines) | Rows parsed into typed domain objects on read |
| Styling | Tailwind CSS 3 + PostCSS, one large token sheet `app/globals.css` (~19k lines) | Every colour is a CSS token; three UI styles (see §6) |
| Fonts / icons | Geist, Geist Mono, JetBrains Mono (bundled locally); lucide-react, simple-icons | No font requests leave the machine |
| Visualisation | d3-force, hand-rolled SVG charts | Knowledge graph, brain graph, funnel radial, workflow canvas |
| AI | Vercel AI SDK v6 (`ai`) via AI Gateway (`AI_GATEWAY_API_KEY`) | `LLM_PROVIDER=stub` = deterministic, offline (tests) |
| Integrations | imapflow, nodemailer, node-ical, `@slack/web-api`, `@notionhq/client`, `stripe`, `@miosa/sdk`, plus HTTP connectors | ~33 connectors in `lib/connectors/` |
| Auth | Node `crypto` scrypt + `timingSafeEqual`, session cookie | `lib/auth.ts`, `lib/auth-gate.ts`, `middleware.ts` |
| Tooling | Vitest 2, `tsc --noEmit`, tsx scripts, GitHub Actions | CI: `npm ci → typecheck → test` on every push/PR |

## 3. Project structure

```
FounderOS/
├── app/                    Next.js App Router (≈44 pages, ≈184 API route files)
│   ├── layout.tsx          Root shell: sidebar, topbar, ⌘K palette, Wizard dock, module gate
│   ├── page.tsx            Home (command center)
│   ├── <feature>/page.tsx  One folder per view (see §3.1)
│   ├── api/<domain>/…      REST-ish route handlers, grouped by domain
│   ├── globals.css         Design tokens + every style layer (GladOS / Classic / Legacy)
│   └── fonts/              Bundled variable fonts
├── components/             Shared UI (≈447 files)
│   ├── *.tsx               Cross-cutting pieces (Sidebar, Topbar, CommandPalette, ConductorPanel…)
│   ├── <feature>/          Per-feature trees, usually *G (GladOS), *Classic, *Legacy variants
│   ├── ui/                 Primitives (Toast, dialogs, etc.)
│   ├── g/, legacy/, fo-classic/   Style-specific kits
├── founderos/              FounderOS v1 island (UI only)
│   ├── components/         Board, deliverables, Conductor chat, social stats, slab kit
│   └── lib/                Board/deliverable logic, failover, volume meters, zernio upload
├── lib/                    All domain logic (≈458 files) — see §3.2
├── middleware.ts           Edge auth gate + CSRF guard
├── instrumentation.ts      Boot hook: demo store, cache warm-up, cron loop
├── scripts/                serve.mjs boot wrapper, seeding, audits, lab jobs
├── tests/                  ≈384 vitest files (unit + smoke + invariant tests)
├── data/                   Real workspace (gitignored, starts blank)
├── demo-data/              Demo company store (generated)
├── archive/                Retired pages (content page, design prototypes, neural graph)
├── public/                 Static assets, generated content media
└── docs/                   ARCHITECTURE, THEMES, TASKS-REDESIGN, this file
```

Code size (ts/tsx/mjs): `components` ~88k lines, `lib` ~78k, `tests` ~54k,
`app` ~15k, `founderos` ~8.5k, `scripts` ~6k.

### 3.1 Feature areas (from `lib/nav.ts`)

| Group | Views |
|---|---|
| Command | Home `/`, Wizard `/wizard`, Comms `/inbox` |
| Revenue | Funnel, Brand Deals, Clients, Finances, Trading |
| Growth | Social, AdPilot, Creative Engine, Analytics, Content Lab, Lead Magnets |
| Workforce | Agents (+ `/org`), Chats, Tasks, Workflows, Skills, Compute |
| Knowledge | Optimal Engine `/brain`, Brain Files `/database`, Knowledge Visualizer, Drift |
| System | Settings `/setup`, Connections `/integrations`, Usage, Blueprint, Roadmap |

`lib/nav.ts` is the single source for the sidebar, the ⌘K palette and digit
hotkeys, so they cannot drift. Settings → Modules can switch whole views off
(`lib/modules*.ts`, `components/ModuleGate.tsx`).

### 3.2 `lib/` layout and naming conventions

| Path / pattern | Role |
|---|---|
| `db.ts` (~2.3k lines) | Schema DDL (≈76 tables), migrations, all core repositories → `GladosDb` |
| `data.ts` | `getDb()` singleton; resolves DB path; seeds structural rows |
| `paths.ts`, `stores.ts` | Which data dir (real vs demo) and where off-DB stores live |
| `schemas.ts` | zod domain schemas |
| `creds.ts`, `keys.ts` | Credential resolution and `.env.local` writes |
| `auth.ts`, `auth-gate.ts`, `push-auth.ts` | Password hashing, session, gate decision table |
| `swr.ts`, `warm.ts` | Server-side stale-while-revalidate cache and boot warm-up |
| `cron*.ts` | Cron parsing, scheduler, runner, loopback tick loop |
| `connectors/` | One file per external service, each exporting `status()` + reads |
| `agents/` | Runtime registry, real agents, chat, conductor (Wizard) routing |
| `db-ext/` | Newer additive repositories (clients, trading, usage, recordings, lead magnets…) |
| `lab/`, `creative-engine/`, `foreplay/`, `arcads/`, `higgsfield/` | Large sub-domains (content research, ad creative generation, ad intel) |
| `wizard/`, `blueprint/`, `compute/`, `database/` | Wizard projects, system map compiler, Miosa cloud computers, disk scan |
| `demo/`, `demo-mode.ts`, `*-demo.ts`, `fo-sample.ts` | Demo company and scripted stand-ins |
| `*-view.ts` | **View builders**: one payload shared by a page and its GET route |
| `*-data.ts`, `*-live.ts` | Reads / live connector merges |
| `appearance*.ts`, `theme.ts`, `palette.ts`, `use-*.ts` | Theming and client hooks |

## 4. Architecture and design

### 4.1 High-level architecture

```mermaid
flowchart LR
  Browser -->|HTTP :4100| MW[middleware.ts<br/>edge auth gate]
  MW -->|loopback probe| AuthCheck[/api/auth/check/]
  MW --> Pages[app/**/page.tsx<br/>server components]
  MW --> API[app/api/**/route.ts]
  Pages --> Views[lib/*-view.ts<br/>view builders]
  API --> Views
  API --> Agents[lib/agents<br/>runtime · chat · conductor]
  Views --> DB[(getDb → GladosDb<br/>SQLite glados.db)]
  Views --> SWR[lib/swr.ts cache]
  SWR --> Conn[lib/connectors/*]
  Agents --> LLM[connectors/llm.ts<br/>AI Gateway / stub]
  Agents --> DB
  Conn --> Ext[(IMAP · Slack · Notion · Stripe<br/>Zernio · Beehiiv · Meta …)]
  DB --> Dir{{paths.ts<br/>data/ or demo-data/}}
  Boot[instrumentation.ts] --> Demo[demo store build]
  Boot --> Warm[cache warm-up]
  Boot --> Cron[cron loop] -->|POST loopback| API
```

It is a **modular monolith**: one deployable, layered as

1. **Edge layer** — `middleware.ts` (auth, CSRF, unconfigured-remote 503).
2. **Presentation** — App Router pages (server components, `force-dynamic`) and
   client components in `components/` / `founderos/components/`.
3. **Application / API** — route handlers in `app/api/**` (Node runtime, since
   `better-sqlite3` is native).
4. **Domain** — `lib/**`: view builders, agent runtime, cron, domain stores.
5. **Infrastructure** — `lib/db.ts` repositories, `lib/connectors/*`,
   `lib/creds.ts`, `lib/swr.ts`, file stores.

### 4.2 Key design principles (enforced in code and tests)

- **Honest or absent.** Nothing claims a state the system is not in. Connectors
  report `connected | not_configured | error` *per capability*; unconfigured ones
  render *Not configured* + *Set up* (`tests/setup-links.test.ts`,
  `analytics-honesty.test.ts`). `RuntimeAgent.configured()` keeps the Blueprint
  from calling a stub "live". The SWR cache never invents a value.
- **One of each.** One DB abstraction, one credential resolver, one cache, one
  nav definition, shared page/API view builders.
- **Real data is sacred.** Demo mode swaps the *directory*, never seeds over
  `data/`; `assertSeedTarget()` refuses seeding real data.
- **Local-first security.** Binds to loopback until a password exists; the
  middleware fails closed.
- **Design-system discipline.** Every colour is a token; no emojis; style
  invariants are enforced by sweep tests (e.g. the recent "glass" sweep).

## 5. How it is implemented

### 5.1 Boot sequence

1. `npm run dev|start|preview` → `scripts/serve.mjs` parses `.env.local`,
   decides the bind address (non-loopback `GLADOS_HOST` refused without a
   password), spawns `next` on `:4100`. `preview` builds into `.next-preview`.
2. `instrumentation.ts` (Node runtime only):
   - `ensureDemoStore()` builds `demo-data/` if needed (rebuilt weekly).
   - `warmCaches()` primes connector reads in the background.
   - `startCronLoop()` if `GLADOS_CRON=1`.
3. `next.config.mjs` adds redirects/rewrites for renamed areas
   (`/ad-engine → /creative-engine`, `/reference → /blueprint`) and marks native
   packages as server-external.

### 5.2 Data layer

- `openDb(path)` (`lib/db.ts`) opens SQLite in WAL mode, runs embedded DDL
  (`CREATE TABLE IF NOT EXISTS` for ≈76 tables), applies idempotent column
  migrations (`PRAGMA table_info` checks), retires dead tables, and returns a
  `GladosDb` object of repositories: `departments`, `agents`, `tools`,
  `roadmap`, `metrics`, `phases`, `agentRuns`, `agentMessages`, `agentTasks`,
  `agentCrons`, `brandDeals`, `setupChecks`, `broadcasts`, `contactTags`,
  `social`, `emailList`, `socialPosts`, `funnel`, `people`, `sopTasks`,
  `workflows`, `workflowVersions`, `configVersions`, `skills`, plus the
  `db-ext/` and Lab (`lab_*`, ~35 tables) stores.
- Table families: agents & runs, comms/digests, funnel & contacts, social &
  DMs, brand deals, clients & work, trading, usage, lab (content research),
  workflows/skills, roadmap/metrics.
- `getDb()` (`lib/data.ts`) is the process singleton: `GLADOS_DB` →
  `<dataDir>/glados.db` (legacy `founder-os.db` fallback). It seeds only
  departments; real installs start blank.
- Off-DB stores (`lib/stores.ts`, `dataPath(...)`): `ledger.db`, `bank.db`,
  JSON stores (content queue/pipelines, drift, ventures, AdPilot campaigns),
  the markdown brain, skills folder, wizard projects, lab assets.
- Read-only foreign SQLite: WhatsApp `ChatStorage` and Wispr Flow (macOS).

### 5.3 Real vs demo mode

`lib/paths.ts#filmingMode()` resolves, in order: `GLADOS_DATA_DIR` (pins real)
→ `DEMO_MODE=1/0` → `.glados-mode` file (Settings toggle, 1 s cache) →
`GLADOS_DEFAULT_MODE` (default `demo`). `dataDir()` returns `data/` or
`demo-data/`, and `lib/stores.ts` repoints every external store too, so the
whole OS flips at once without a restart.

`lib/demo/store.ts` builds the demo world: structural seed → v1 demo seed
(`seed-v1.ts`) → `company.json` (agents, tasks, funnel, social, trading,
brand deals, Wizard projects…) → stub brain + stub `gbrain` CLI
(`demo/brain.ts`). All ISO dates are shifted to "now". `lib/demo-mode.ts`
supplies scripted connector/comms/task/event stand-ins.

### 5.4 Connectors and credentials

- Each `lib/connectors/<svc>.ts` exports `status(): ConnectorStatus` (state,
  detail, optional capabilities with `setupHref`) and live read helpers.
- `lib/connectors/index.ts` aggregates statuses through `lib/swr.ts`, which keeps
  per-source TTLs (connector 1 min fresh / 10 min stale, comms 30 s / 5 min,
  money 5 min / 30 min…), shares in-flight calls and supports prefix
  invalidation. Held on `globalThis` so dev reloads share it.
- `lib/creds.ts#resolveCred` order: fresh `.env.local` → `process.env` →
  machine credential files / MCP config. `upsertEnvLocal()` lets the UI connect
  flow save keys without a restart, then invalidates the SWR prefix.

### 5.5 Agent system

- `lib/agents/runtime.ts` — `RuntimeAgent { id, name, description,
  departmentId, run(), configured?(), respond?(), chatTools?() }` and
  `createRuntime()` (run → journal to `agent_runs`; broadcast → parallel
  `respond`/`run`, stored in `broadcasts` / `broadcast_replies`).
- `lib/agents/real.ts` — the concrete roster: Wizard (conductor), Optimal Engine
  data agent (G-Brain search tool), Markdown/Vector Auditors, Notion Sync, Stack
  Monitor, Daily Briefing, Automation Jobs, Comms Agent, Email/WhatsApp/Slack
  workers, Draft Approval Bot, Inbound Watcher, Brand Deal Drafter, Verified
  Sender, etc. Each wraps existing connectors.
- `lib/agents/chat.ts` — persists the user turn, builds a system prompt
  (agent identity, **read-only** rule, optional on-screen context ≤4000 chars),
  calls `llm.chat` with the agent's tools and per-agent model (failover), stores
  tool calls and the reply in `agent_messages`.
- `lib/agents/conductor.ts` — the Wizard router: `@agent` prefix or an LLM
  pick from the roster, then delegates to `chatWithAgent`.
- `lib/connectors/llm.ts` — provider abstraction: `gateway` (AI SDK
  `generateText` + tools + step limit) or `stub`.
- `founderos/lib/` adds the board layer: deliverables, approvals/decisions,
  snooze/revision, failover, live board feed.

### 5.6 Scheduling

`lib/cron-loop.ts` ticks every 60 s by **POSTing `/api/cron/tick` over
loopback** (same module graph and DB handle as the routes; carries the session
cookie when a password is set). `cron-scheduler.ts` matches 5-field cron
expressions, `cron-runner.ts` collects due jobs (agent crons + system jobs such
as the 07:00 comms digest) and records each in `cron_runs`.

### 5.7 Auth and security

- Password set in Settings → Security: `GLADOS_PASSWORD_HASH`
  (`scrypt:N:r:p:salt:key`) + `GLADOS_SESSION_SECRET` written to `.env.local`.
- `middleware.ts` (edge, cannot read files) asks `/api/auth/check` at the bind
  address (never the client Host), caches 10 s per cookie, **fails closed**.
- `lib/auth-gate.ts#decideGate` → `pass | cross-origin (403) |
  unauthorized-api (401) | unconfigured-remote (503) | redirect-login`.
- Cross-origin mutations are refused; `GLADOS_TRUSTED_HOSTS` allows filming
  aliases.

### 5.8 UI implementation

- `app/layout.tsx` renders the shell server-side: Sidebar, Topbar, NavProgress,
  CommandPalette (commands from nav + agents + tools), ConductorPanel (Wizard
  dock that pushes the content column via `--conductor-w`), ToastProvider,
  ModuleGate, LegacySlab.
- **Three UI styles** chosen by the `glados-appearance` cookie and rendered
  from the first byte (`data-ui`, `data-accent`, `data-mode`, `data-theme` on
  `<html>`; an inline init script prevents flashes):
  `glados` (GladOS), `classic`, `legacy` ("Bennett Legacy", the FounderOS default).
- Pages pick a component tree per style, e.g. `app/chats/page.tsx` builds one
  view model then renders `ChatsG`, `ChatsClassic` or `ChatsLegacy`.
- Product name flips between FounderOS and GladOS via `GLADOS_BRAND`
  (`lib/brand.ts`, inlined at build).

## 6. Data flow

### 6.1 Read path (page render)

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as middleware
  participant P as page.tsx (RSC)
  participant V as lib/*-view.ts
  participant D as GladosDb (SQLite)
  participant S as swr cache
  participant C as connector
  B->>M: GET /chats
  M->>M: decideGate (cached /api/auth/check)
  M->>P: pass
  P->>V: buildXView(getDb(), …)
  V->>D: repo.all()/get() → zod parse
  V->>S: live read (if any)
  S-->>C: call only if stale/missing
  C-->>S: real result (or demo stand-in when filming)
  V-->>P: typed view model
  P-->>B: HTML for the chosen UI tree
```

The matching `GET /api/...` route calls the **same** view builder, so a page
and its JSON can never disagree. `smoke-api.test.ts` checks that every GET route answers 200.

### 6.2 Write path

UI action → `POST/PATCH/DELETE /api/...` → validation → repository
insert/upsert (or `upsertEnvLocal` for credentials, or a JSON/markdown store
write) → `invalidateSwr(prefix)` where relevant → client refreshes
(`router.refresh()` / re-fetch) → next read sees fresh data.

### 6.3 Agent chat path

```
ConductorPanel / AgentChat
  → POST /api/agents/{id}/chat { message, context }
      → 404 if unknown agent
      → id == 'conductor' ? routeConductorMessage : chatWithAgent
          → agent_messages.insert(user)
          → history = agent_messages.byAgent(id)
          → llm.chat(system prompt + history + chatTools, model)
              → tools call connectors (read-only)
          → agent_messages.insert(tool calls, assistant)
  ← { reply, messages[, routedTo] }
```

### 6.4 Background flow

```
instrumentation.ts → startCronLoop (60 s)
  → POST /api/cron/tick → cronPlan(db) → dueCrons
      → fireJob → agent run / comms digest / lab jobs
      → cron_runs + agent_runs journal → visible on Agents / Tasks / Home
```

### 6.5 Mode switch

```
Settings toggle → write .glados-mode → invalidateModeCache
  → next request: dataDir() = demo-data/ | data/
  → getDb(), stores.ts, demo-mode stand-ins all follow
```

## 7. Testing and quality

- ≈384 vitest files, Node environment, hermetic env (`vitest.config.ts` points
  `.env.local` and `.glados-mode` at non-existent paths, forces
  `GLADOS_DEFAULT_MODE=real`, disables on-disk migrations).
- Smoke suites: `smoke.test.ts` (every page renders) and `smoke-api.test.ts`
  (every GET route returns 200).
- Invariant tests: honesty (`setup-links`, `analytics-honesty`), auth gate,
  code-splitting, theme/glass sweeps, radius/token sweeps.
- `scripts/` holds visual/perf audits (`screenshot-matrix`, `theme-audit`,
  `perf-nav`, `nav-timing`, `audit-routes`).
- CI (`.github/workflows/ci.yml`): Node 22, `npm ci`, `npm run typecheck`,
  `npm test`.

## 8. Configuration (key env vars)

| Variable | Purpose |
|---|---|
| `GLADOS_DEFAULT_MODE` | `demo` (default) or `real` for a fresh clone |
| `GLADOS_DATA_DIR`, `DEMO_MODE`, `GLADOS_MODE_FILE` | Data dir override / forced mode / mode file path |
| `GLADOS_DB`, `LEDGER_DB`, `BANK_DB` | Database paths |
| `GLADOS_HOST`, `PORT` | Bind address (loopback until a password exists), port (4100) |
| `GLADOS_PASSWORD_HASH`, `GLADOS_SESSION_SECRET` | Written by Settings → Security |
| `GLADOS_TRUSTED_HOSTS` | Extra hostnames trusted by the gate |
| `GLADOS_CRON` | `1` enables the in-process cron loop |
| `GLADOS_BRAND` | FounderOS vs GladOS branding |
| `AI_GATEWAY_API_KEY`, `LLM_PROVIDER` | LLM access / `stub` |
| `BRAIN_PROVIDER`, `GBRAIN_BIN`, `GBRAIN_STORE` | Knowledge brain |
| Connector keys | See `.env.example` |

## 9. Assessment

**Strengths**
- Clear, consistently applied patterns (singleton DB, repositories, view
  builders, SWR cache, single creds resolver) despite a very large surface.
- Strong safety properties: demo/real directory swap, fail-closed gate,
  loopback-by-default binding, read-only agent chat.
- "Honest or absent" is encoded in types (`ConnectorStatus`, capabilities,
  `configured()`) and enforced by tests.
- Zero-infrastructure deployment; offline-capable tests via the stub LLM.

**Costs and risks**
- Monolithic files: `lib/db.ts` (~2.3k lines), `lib/schemas.ts` (~1.9k),
  `app/globals.css` (~19k).
- Flat `lib/` namespace (~180 top-level entries) relies on naming conventions.
- Three parallel UI trees per page multiply component count and maintenance.
- Embedded DDL + ad-hoc migrations scale poorly without versioning.
- Single-process SQLite and in-process cron limit horizontal scaling (by design
  for a one-person OS).
- Many comments reference SPEC/FR IDs and docs (`docs/PROJECTS.md`,
  `docs/DESIGN-CONSOLE.md`, `docs/projects/`) that are not in this repo.
