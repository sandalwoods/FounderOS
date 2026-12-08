# Home page rendering and data flow

This note explains how the Home page (`/`) is rendered end to end: request
handling, server-side data loading, React Server Components, client hydration,
styling, and one example write path back into the backend.

## Architecture at a glance

FounderOS is **not** a browser SPA that loads an empty shell and then fetches
`/api/home`. The Home page is primarily rendered on the server by Next.js React
Server Components.

```text
Browser GET /
  ↓
middleware.ts
  auth / host / origin gate
  ↓
app/layout.tsx
  html attrs, theme, fonts, sidebar/topbar shell
  ↓
app/page.tsx
  <Home6Console />
  ↓
server-side data fan-out
  SQLite + files + external connector reads
  ↓
domain reduction
  counts, series, status, cards, chart data
  ↓
React Server Component render
  HTML + RSC payload + client-component islands
  ↓
browser
  pre-paint theme scripts → CSS layout → hydration → interactions
```

## 1. Request enters Next.js

A browser request for `/` first passes through `middleware.ts`.

The middleware:

- checks whether a password/session is configured,
- redirects unauthenticated users to `/login`,
- rejects cross-origin mutating requests,
- blocks non-loopback access when the install is not secured yet.

It does this before the page or API route runs.

After middleware passes, Next.js matches `/` to `app/page.tsx`:

```tsx
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  return <Home6Console />;
}
```

Two important facts:

- `force-dynamic` means Home is rendered per request, not served as a static
  build artifact.
- `Home6Console` has no `'use client'`, so it is an **async server component**.

## 2. The root layout wraps the page

Before Home renders, `app/layout.tsx` creates the application shell. It:

- loads local Geist fonts,
- imports `app/globals.css`,
- reads the appearance cookie server-side,
- puts `data-ui`, `data-theme`, `data-mode`, etc. on `<html>`,
- installs pre-paint scripts so the correct theme/sidebar width is applied
  before the first visible paint,
- renders sidebar, topbar, command palette, conductor panel, and page
  container.

The layout itself is server code, but many shell pieces are client components:

- `Sidebar`
- `Topbar`
- `CommandPalette`
- `ConductorPanel`
- `AppearanceSync`
- `ModuleGate`
- `LegacySlab`

The page content is passed through the shell as React `children`.

The layout also reads SQLite to build command-palette entries for tools and
agents. So even the “chrome” around the page can have server-derived data.

## 3. `Home6Console` gathers data on the server

The main data fan-out starts in `components/Home6Console.tsx`:

```tsx
const db = getDb();

const [connections, store, feed, postDays] = await Promise.all([
  allConnectorStatuses(),
  createGBrainProvider().localStats(),
  gatherCommsFeed(200),
  zernioPostDays(),
]);
```

This is the central architectural point: **the initial Home read does not go
through an API route**. The server component directly calls backend/domain
functions.

### Data sources

#### A. SQLite through `getDb()`

`getDb()` is an application singleton. It:

1. decides whether the app is using real or demo data,
2. resolves the database path,
3. creates the directory if needed,
4. opens SQLite through `better-sqlite3`,
5. applies DDL/migrations,
6. seeds structural departments if the DB is empty.

Rows are exposed as repository-like objects:

```ts
db.agents.all()
db.agentRuns.recent(400)
db.agentTasks.all()
db.roadmap.all()
db.journalMode()
```

These repositories execute SQL synchronously and parse rows into typed domain
objects, often through zod schemas.

#### B. Connector statuses

`allConnectorStatuses()` checks the integration landscape: brain, LLM,
WhatsApp, Zernio, beehiiv, CRM systems, payments, Slack, email, calendar,
local tools, etc.

It uses a shared stale-while-revalidate cache so a slow connector does not make
every Home render slow. Errors become explicit connector error states rather
than crashing the page.

So `force-dynamic` means the page itself renders dynamically; it does **not**
mean every external API is called uncached on every request.

#### C. Comms feed

`gatherCommsFeed(200)` asks the comms connectors for recent material:

- WhatsApp chats,
- email,
- Slack messages.

It uses `Promise.allSettled`, merges the successful source results,
sorts/limits them, and degrades gracefully if one source fails.

Home then derives values such as:

```ts
const inbound = inboundLast24h(feed);
```

#### D. Posting history

`zernioPostDays()` reads posting history from the Zernio/Late API using the
configured API key, caching the read and returning an empty array when
unconfigured or unavailable.

Home converts those `{ date, platforms[] }` records into a 90-day per-platform
stacked chart.

#### E. Brain/markdown store

Two different brain reads happen:

- `createGBrainProvider().localStats()` counts markdown files and reports the
  store path.
- `loadObservatoryData()` reads markdown files and their modification times
  for freshness.

Home uses this to compute:

- total pages,
- fresh pages,
- aging pages,
- stale pages.

#### F. Payment processor data

Unless the app is in demo/filming mode, Home may pull month-to-date income
from Stripe and FanBasis. These are external connector reads, converted into
honest account/category models shared with `/finances`.

#### G. SQLite historical/domain rows

The rest comes from SQLite:

```ts
const agents = db.agents.all();
const recentRuns = db.agentRuns.recent(400);
const lastRuns = db.agentRuns.recent(5);
const allTasks = db.agentTasks.all();
const roadmap = db.roadmap.all();
```

Audience data is read from social/email snapshot tables through
`audienceSeries(db)`. Home itself reads that stored history; other social
routes/sync paths are responsible for keeping snapshots current.

## 4. Raw data is reduced into view models

After fetching, `Home6Console` performs the presentation-oriented
calculations.

Examples:

```ts
const connected = connections.filter((c) => c.state === 'connected').length;
const activeAgents = agents.filter((a) => a.status === 'active').length;
const runs7 = runsPerDay(recentRuns, 7);
const failed = db.agentRuns.recent(40).filter((r) => !r.ok).length;
```

Other derivations include:

- status segments and pill: `stateOfWorld()` and `statusPill()` in
  `lib/pulse-history.ts`,
- posting/comms chart series: `postSeriesFromDays()` or comms fallback,
- audience tiles: latest value plus delta from snapshot history,
- needs-you/done-today: `needsYou()` and `doneToday()` in `lib/home-today.ts`.

This reduction layer is important: the UI does not receive raw database rows
and figure everything out in the browser. The server converts them into small,
serializable view models.

## 5. The page chooses a visual tree

There is an appearance fork in `Home6Console`:

```ts
if (treeFor(getAppearance(), '/') === 'glados') {
  return <HomeG data={data} />;
}
```

Meaning:

- **GladOS style**: the server constructs one plain `HomeGData` object and
  passes it to `HomeG`.
- **Classic style**: execution continues into the Home6 markup in
  `Home6Console.tsx`.
- **Bennett Legacy style**: `/` does not currently have its own Legacy tree,
  so it uses the Classic/Home6 tree, wrapped and themed by the Legacy shell.

Even when `HomeG` is used, the data gathering already happened on the server.
`HomeG` is a client component, but it receives a plain serializable `data`
object; it does not independently query SQLite.

## 6. Classic Home6 render structure

The Classic tree's conceptual structure is:

```text
h6-home
  atmosphere/background
  h6-inner
    header
      greeting
      status pill
      status segments
      optional setup link

    h6-grid
      main column
        KPI cards
        Interject composer
        posting/comms chart
        finance pipeline

      left column
        agent activity
        brain freshness
        audience
        recent runs

      right column
        details
        needs you
        done today
        agents live
        current roadmap items

    sandbox preview
```

The DOM order is main → left → right, which is useful for narrow layouts and
document order. On wide screens CSS grid areas rearrange it visually to
left | main | right.

## 7. How the visual appearance is produced

The Home-specific CSS lives in the “S10 home responsive” block of
`app/globals.css`.

Key mechanics:

- `.h6-home` is a CSS container named `home`.
- `.h6-grid` starts as one column.
- At 640px container width it becomes main on top with left/right below.
- At 1184px it becomes:

```css
grid-template-columns: 320px minmax(440px, 1fr) 312px;
grid-template-areas: 'left main right';
```

- Every `.h6-card` is also its own container, so card internals respond to the
  card’s actual width rather than the browser viewport.
- Colors come from CSS custom properties such as `--bg`, `--text`, `--accent`,
  `--h6-gold`, not hard-coded component colors.

The `<html>` attributes determine which token set applies. That is why the
server and pre-paint script care about `data-theme`, `data-ui`, and
`data-mode`.

## 8. Server render reaches the browser

For the initial request, Next.js produces:

1. HTML the browser can display immediately,
2. the React Server Component payload,
3. JavaScript chunks for client components,
4. CSS/font assets.

Files without `'use client'` are server components. Files with `'use client'`
become hydration boundaries.

Important client islands on/around Home include:

- shell: sidebar, topbar, palette, conductor,
- `InterjectClassic` / `InterjectG`,
- `Home6Chart`,
- `FinancePipelineStrip`,
- `HomeCopyValue`,
- the GladOS `HomeG` tree when that appearance is active.

The server must pass only serializable props across those boundaries: strings,
numbers, arrays, plain objects. No database handles or functions.

## 9. Hydration and interactive rendering

Once the HTML is visible, React downloads and hydrates the client islands.

A good example is `Home6Chart`. Initially the client component does not know
its pixel width, so it renders a skeleton. After hydration:

1. `ResizeObserver` measures the wrapper,
2. width is stored in React state,
3. `bucketSeries()` converts day-level data into bars appropriate for the
   available pixels,
4. the component renders an SVG,
5. pointer and keyboard handlers become active.

So there are really two chart “renders”:

- server/client pre-hydration render: structural placeholder,
- post-measurement client render: real responsive SVG.

## 10. Example interaction: Interject write flow

This is the clearest UI → API → backend → database round trip on Home.

### Browser side

`InterjectClassic` is a client component. It owns local React state:

- input value,
- busy state,
- error state.

On submit it sends:

```ts
fetch('/api/interject', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: trimmed }),
});
```

### Server/API side

The request again passes middleware, then reaches
`app/api/interject/route.ts`.

The route:

1. parses and validates the body with zod,
2. calls `routeInterject()`,
3. classifies the input as:
   - normal task,
   - relayed agent task,
   - brain note,
4. writes it.

The routing rules are pure TypeScript, not an LLM.

For a task:

```ts
getDb().agentTasks.insert({
  id,
  agentId,
  title,
  status: 'open',
  // ...
});
```

That becomes a SQLite `INSERT OR REPLACE INTO agent_tasks ...` in `lib/db.ts`.

For a note, the route writes into the brain inbox and may also capture/embed it
through the Optimal Engine provider.

### Response side

The API returns JSON like:

```json
{
  "ok": true,
  "kind": "task",
  "id": "...",
  "href": "/tasks?task=...",
  "undo": true
}
```

The client then:

- clears the input,
- shows a toast,
- optionally offers Undo,
- can link directly to the created task.

Undo sends `DELETE /api/interject`, which deletes the row if still inside the
undo window.

One architectural consequence: the composer confirms the write, but it does
not re-run the entire Home dashboard in place. Home’s server-derived cards are
recomputed on a later navigation/refresh/server render.

## 11. UI section → data provenance

| Home UI | Main source | Derivation |
|---|---|---|
| Greeting | server clock + `OPERATOR_NAME` | time-of-day string |
| Status pill/segments | agents, connector statuses, comms, failed runs | `stateOfWorld()` / `statusPill()` |
| Systems KPI | connector statuses | connected count / total count |
| Agents KPI | `agents` table | active count / total count |
| Inbound KPI | WhatsApp/email/Slack feed | arrivals in last 24h |
| Runs KPI | `agent_runs` table | seven-day total + failures |
| Pages KPI | markdown brain store | file count |
| Main chart | Zernio posting history, or comms fallback | per-day/per-platform stacked series |
| Finance strip | Stripe/FanBasis or demo books | income categories and period |
| Agent activity | `agent_runs` | 7-day histogram, latest run, recent outcomes |
| Brain freshness | markdown file mtimes | fresh/aging/stale buckets |
| Audience | social/email snapshot tables | latest value + delta |
| Details | brain store, SQLite pragma, request host/env | store path, page count, journal mode, port |
| Needs you | `agent_tasks` | blocked tasks, priority/order |
| Done today | `agent_tasks` + `agent_runs` | completed since local midnight |
| Agents live | `agents` table | first active agents |
| Now/roadmap | `roadmap_items` | current quarter items |
| Sandbox preview | SOP/team data | explicitly simulated/labeled sample |

## Key mental model

The easiest way to understand the architecture is:

> **Reads for first render happen inside server components; writes and
> interactive server operations happen through `/api` route handlers; client
> components are mostly interaction islands.**

So the Home page is not “frontend calls backend after load.” It is closer to:

1. backend gathers and reduces the data,
2. React renders the page on the server,
3. browser receives a populated page,
4. small client islands hydrate for interaction,
5. interactions call API routes when they need to mutate state,
6. the next server render reflects the new persisted state.

## Important files

- `middleware.ts` — auth/host/origin gate before pages and APIs.
- `app/layout.tsx` — root HTML shell, appearance attributes, shell chrome.
- `app/page.tsx` — `/` route entry, renders `Home6Console`.
- `components/Home6Console.tsx` — main server-side data gathering and Classic tree.
- `components/home/HomeG.tsx` — GladOS visual tree.
- `components/Home6Chart.tsx` — hydrated responsive SVG chart.
- `components/home/Interject.tsx` — client composer.
- `app/api/interject/route.ts` — example write endpoint.
- `lib/data.ts` — database singleton and path resolution.
- `lib/db.ts` — SQLite DDL, migrations, repositories, zod row parsing.
- `lib/connectors/index.ts` — connector status fan-out/cache.
- `lib/comms-feed.ts` — unified comms reads.
- `lib/connectors/zernio.ts` — posting history and social connector reads.
- `lib/gbrain-observatory.ts` — markdown brain-store observatory data.
- `app/globals.css` — visual tokens and responsive Home layout.
