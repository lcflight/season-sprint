# Season Sprint: shared

The shape of every request the website sends to the server, written once with
[zod](https://zod.dev). `web` checks a request before sending it and `server`
checks it again on arrival, so the two can't quietly drift apart.

## Changing a request

1. Edit or add a file in `src/`, and export new ones from `src/index.ts`.
2. Rebuild with `pnpm -F @season-sprint/shared run build`. `pnpm install` also does
   this, and `pnpm -F @season-sprint/shared run dev` rebuilds as you edit.

The website and server don't update at the same moment, so keep accepting
the old shape for a while: add new fields as optional or with a default.
