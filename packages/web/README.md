# Season Sprint: web

The main app at **https://app.seasonsprint.com**: Vue 3 with Vite.
On a phone it can be added to the Home Screen, where it switches to an
app-style layout.

## Run it locally

From the repo root:

```bash
pnpm install
pnpm -F web run serve      # http://localhost:8080
```

It talks to a server on `http://localhost:8787`, so
[start that too](../server/README.md#getting-started). To skip signing in, put the
server's `DEV_AUTH_TOKEN` in a `.env` file at the **repo root**:

```bash
VUE_APP_DEV_AUTH_TOKEN=<same value as DEV_AUTH_TOKEN in packages/server/.dev.vars>
```

| Setting | What it does |
|---------|--------------|
| `VUE_APP_DEV_AUTH_TOKEN` | Signs you in as the local test user, with every feature flag on. Local only |
| `VUE_APP_API_BASE_URL` | Server address. Needed for the live site; defaults to `http://localhost:8787` on localhost |
| `VUE_APP_CLERK_PUBLISHABLE_KEY` | Clerk key for real sign-in. A live key is ignored on localhost |

To see the phone layout in a normal browser, make the window narrow and add
`?app` to the address (local only).

## Commands

```bash
pnpm -F web run test                                  # all tests, once
pnpm -F web exec vitest                               # rerun tests as you edit
pnpm -F web exec vitest run tests/fans.spec.js        # one file
pnpm -F web exec vitest run -t "part of a test name"
pnpm -F web run lint                                  # also fixes; CI adds --no-fix
pnpm -F web run format                                # tidy the code style; CI checks it
pnpm -F web run typecheck                             # finds type mistakes; the build and tests don't
pnpm -F web run build                                 # production build in dist/
```

## TypeScript

New files in `src` are TypeScript: `.ts`, and `<script setup lang="ts">` for
components. The rest is still JavaScript and moves over bit by bit (#298). A
JavaScript file that needs a big change is converted first, in a commit of its own.

Avoid `any`: use `unknown` and check what it is. Types for what the app sends to the
server are in `@season-sprint/shared`. Settings such as `VUE_APP_API_BASE_URL` have
theirs in `src/env.d.ts`.

Tests can be either.

## Where things are

| Folder | What's in it |
|--------|--------------|
| `src/views` | One file per page: World Tour, Ranked, Settings, Admin and so on |
| `src/components` | Pieces of a page. `LineGraph.vue` is the heart of the app: the graph, goals and seasons. `App*.vue` are for the phone layout |
| `src/composables` | State and behaviour shared by components: scores (`usePointsData`), seasons, goal syncing, the graph's maths (`useChartGeometry`) |
| `src/utils` | Plain functions: dates, CSV, fans and badges, chart maths |
| `src/services` | Talking to the server and Clerk |
| `src/tracker` | The screen tracker that reads scores off a shared screen |
| `src/data` | Rank tables. Seasons with their own table are in `worldTourRanksBySeason.json` |
| `public` | Icons, app manifest and `sw.js`, which lets the app open offline. Signing in and scores still need a connection |

## Tests

Vitest, without a browser. `tests/helpers/component.js` runs a component's code so
a test can call its functions directly, and `tests/helpers/account.js` stands in
for the server.

`tests/lineGraph.spec.js` compares the graph with exact copies in
`tests/snapshots`. If you meant to change how it looks, update them with
`pnpm -F web run test -u` and check the difference before committing.

The tests don't check layout, or whether a button is connected to its function, so
try visual changes in the app and on a phone.
