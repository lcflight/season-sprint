# Season Sprint

Track your season progress in **THE FINALS**. Season Sprint records your World
Tour fans (win points before Season 12) and Ranked score over a season and shows
how you're pacing toward a goal rank, with rank bands, projection lines and a
required-vs-earned pace graph. Your data syncs live between your devices, and on a
phone the website can be added to the Home Screen like an app. On a computer, a
tracker in the website (still behind a feature flag) can read your score off a
shared screen while you play.

Live at **https://app.seasonsprint.com** (marketing site:
**https://www.seasonsprint.com**).

## Monorepo layout

pnpm workspace; every package lives under `packages/*`.

| Package | What it is | Stack |
|---------|-----------|-------|
| [`web`](packages/web) | The main app at `app.seasonsprint.com`; also installs to a phone's Home Screen | Vue 3 (Vite, moving to TypeScript), Vitest |
| [`server`](packages/server) | The API, live updates and database | Cloudflare Worker, Hono, Prisma, D1 (SQLite), Durable Objects, Clerk |
| [`shared`](packages/shared) | The shape of every request body, used by both `web` and `server` | TypeScript, zod |
| [`landing`](packages/landing) | Marketing site (`www`) | Static HTML/CSS/JS |
| [`tracker-templates`](packages/tracker-templates) | Pictures of the game's digits and headers that the website's tracker matches against | PGM images |

The native iPhone and Android apps and the Windows and Linux trackers were retired
in December 2026 in favour of the website. Their last version is in the history at
commit [`1aaf4ab`](https://github.com/lcflight/season-sprint/tree/1aaf4ab/packages).

## Architecture

```
                                          ┌─ D1 (SQLite)     scores, goals, flags
web ── HTTPS + live WebSocket ─► server ──┼─ Clerk           sign-in
                                          └─ Durable Object  live updates, one per user
```

- **Sign-in** is Clerk: `web` sends a session token. Scripts can use a personal API
  key (`sk_…`) made in the website's settings. A key reads and saves scores and goals;
  managing keys, live updates and the admin page need a sign-in.
- **Scores** are season totals, one per user, day and game mode (`world-tour` or
  `ranked`).
- **Goals** are one rank per user and mode, so every device shows the same one.
- **Live updates** go out over a WebSocket, so a change on one device shows up on
  the others straight away.
- **Rank tables** are `worldTourRanks.json` and `worldTourRanksBySeason.json` in
  `packages/web/src/data` for World Tour, and in `Ranked.vue` for Ranked.

## Getting started

Requires [pnpm](https://pnpm.io) (see `packageManager` in `package.json` for the
pinned version) and Node (see `.nvmrc`).

```bash
pnpm install                 # install all workspace deps

pnpm -F web run serve        # web app dev server (hot reload)
pnpm -F server run dev       # backend on http://localhost:8787
pnpm -F landing dev          # landing site on http://localhost:3000
```

See the [web](packages/web/README.md) and [server](packages/server/README.md)
READMEs for running the two together with a local database.

Run any package script from the repo root with `pnpm -F <package> run <script>`.

## Checks

Every pull request must pass these before it can merge into `main`:

| Check | What it runs |
|-------|--------------|
| `lint` | `pnpm -F web run lint --no-fix`, `pnpm -F web run format:check`, `pnpm -F web run typecheck`, `pnpm -F server run lint`, `pnpm -F server run typecheck` |
| `test` | `pnpm -F web run test`, `pnpm -F server run test` |
| `build` | `pnpm -F web run build` |
| `Workers Builds` | Cloudflare builds the server |

The server commands need `pnpm -F server run codegen` once after installing.

## Deploy

Merging to `main` deploys everything:

- **web** and **landing** on Render (see
  [`packages/landing/README.md`](packages/landing/README.md) for the domains).
- **server** on Cloudflare Workers. **Database migrations are not included**: see
  [Database changes](packages/server/README.md#creating-a-database-migration).

See [`WARP.md`](WARP.md) for additional command reference.
