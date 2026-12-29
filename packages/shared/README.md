# Season Sprint: shared

The shape of every request the website sends to the server, written once with
[zod](https://zod.dev). `web` checks a request before sending it and `server`
checks it again on arrival, so the two can't quietly drift apart.

The server's answers are here too, as types: `SavedRecord`, `MyFlagsAnswer` and so on,
and `LiveUpdates` for what a live connection sends. The server's type check compares
what it sends with them (`satisfies Answer<…>`). Nothing checks them while it runs.

## Changing a request or an answer

1. Edit or add a file in `src/`, and export new ones from `src/index.ts`.
2. Rebuild with `pnpm -F @season-sprint/shared run build`. `pnpm install` also does
   this, and `pnpm -F @season-sprint/shared run dev` rebuilds as you edit.

The website and server don't update at the same moment, so keep accepting
the old shape for a while: add new fields as optional or with a default. For the same
reason, don't take a field out of an answer until no website in use reads it.
