# server

Hono API server running on Cloudflare Workers with D1 (SQLite) for storage and Clerk for auth.

## Getting Started

```bash
# Install dependencies (from repo root)
pnpm install

# Everything below runs in this folder
cd packages/server

# Generate types and Prisma client
pnpm run codegen

# Create the local database
pnpm wrangler d1 migrations apply season-sprint-dev --local

# Start the dev server (runs on http://localhost:8787)
pnpm run dev
```

The dev server uses a **local D1 database** by default — a SQLite file stored in `.wrangler/state/v3/d1/`. No remote database is touched during local development.

To sign in locally, set up `.dev.vars` as described in
[Testing the API locally](#testing-the-api-locally).

> **`season-sprint-dev` is the live database**, despite its name. Commands with
> `--local` use the file on your computer; `--remote` changes real users' data.

## Checks

```bash
pnpm run test        # Vitest, against throwaway databases
pnpm run lint
pnpm run typecheck
```

## Local D1 Database

### Applying migrations

After cloning or pulling new migration files, apply them locally:

```bash
pnpm wrangler d1 migrations apply season-sprint-dev --local
```

### Checking migration status

```bash
pnpm wrangler d1 migrations list season-sprint-dev --local
```

### Querying the local database

```bash
pnpm wrangler d1 execute season-sprint-dev --local --command "SELECT * FROM User;"
pnpm wrangler d1 execute season-sprint-dev --local --command "SELECT * FROM Record;"
```

### Resetting the local database

Delete the local SQLite file and re-apply migrations from scratch:

```bash
rm -rf .wrangler/state/v3/d1
pnpm wrangler d1 migrations apply season-sprint-dev --local
```

### Testing the API locally

For **local** testing only, `wrangler dev` reads a `DEV_AUTH_TOKEN` from the
gitignored `.dev.vars` file and accepts it as an `Authorization` header to bypass
Clerk. This bypass is disabled in production (the token is never set in
`wrangler.jsonc`, and the auth middleware also refuses it unless
`ENVIRONMENT !== "production"`). Set your own value in `.dev.vars`:

```bash
# .dev.vars (gitignored)
ENVIRONMENT=development
DEV_AUTH_TOKEN=<choose-a-local-only-value>
DEV_USER_ID=the-dev-user-id
# Any made-up value: live updates sign their tokens with it.
CLERK_SECRET_KEY=sk_test_made-up
```

```bash
# Season list (no sign-in needed)
curl http://localhost:8787/seasons

# Get records (uses your local DEV_AUTH_TOKEN)
curl -H "Authorization: $DEV_AUTH_TOKEN" http://localhost:8787/me/records

# Upsert a record
curl -H "Authorization: $DEV_AUTH_TOKEN" \
     -H "Content-Type: application/json" \
     -X POST http://localhost:8787/me/records \
     -d '{"date":"2026-03-27","winPoints":100}'
```

## Sending email

`src/utils/email.ts` sends two emails through [Resend](https://resend.com), from
`account@mail.seasonsprint.com`: when somebody has their account deleted, and when it's
gone. Replies go to the address on the Delete Account page. The key is a secret on the live server; without it no emails are sent, so none are
during development.

```bash
pnpm wrangler secret put RESEND_API_KEY   # asks for the key
```

## Knowing that the scheduled job works

The job that runs every 6 hours tells [Healthchecks.io](https://healthchecks.io) which
parts of it worked (`src/utils/healthchecks.ts`). If it hears nothing for too long, it
emails the owner, also when the job doesn't run at all. Only the name of the check is sent,
nothing about people. Each check is made by hand there, with exactly this slug:

| Slug | Period | Grace | Told when |
| --- | --- | --- | --- |
| `account-deletions` | 6 hours | 7 hours | no account is left that should be gone. Not while deletions are paused |
| `forget-deleted-ids` | 6 hours | 7 hours | the IDs of deleted accounts were cleaned up |
| `season-dates` | 6 hours | 2 days | the wiki had seasons that could be read |

So one failed run is no email, but two in a row are. The project's ping key is a secret on
the live server; without it nothing is sent, so nothing is during development.

```bash
pnpm wrangler secret put HEALTHCHECKS_PING_KEY   # asks for the key
```

## Creating a Database Migration

> **A migration can delete users' data.** Always read the generated SQL. D1
> ignores `PRAGMA foreign_keys=OFF`, so `DROP TABLE "User"` also deletes every
> user's scores, goals and API keys, even when the file puts `User` back.

Modify `prisma/schema.prisma`, then:

```bash
# 1. Create the migration file. It prints the name, e.g. 0014_the_migration_name.sql
pnpm wrangler d1 migrations create season-sprint-dev the_migration_name

# 2. Fill it with the difference between main's schema and yours
git fetch origin
git show origin/main:./prisma/schema.prisma > /tmp/main.prisma
pnpm prisma migrate diff \
    --from-schema-datamodel /tmp/main.prisma \
    --to-schema-datamodel prisma/schema.prisma \
    --script \
    --output migrations/NNNN_the_migration_name.sql

# 3. Read the SQL (see below), then check that it keeps existing rows
pnpm run test

# 4. Apply locally
pnpm wrangler d1 migrations apply season-sprint-dev --local

# 5. Note the live database's restore point (the bookmark it prints), then apply there
pnpm wrangler d1 time-travel info season-sprint-dev
pnpm wrangler d1 migrations apply season-sprint-dev --remote
```

- **Only your change should be in the file.** Don't compare with a database
  instead (`--from-url`), or use `prisma db push` or `prisma migrate dev`. The
  tables differ slightly from the schema, so those also rebuild `User` and drop
  `ScrapeCache`, which isn't in the schema.
- **If it has `DROP TABLE`,** Prisma is rebuilding that table, for example to make
  a column required. That's only safe for a table no other table refers to. For
  `User` and `FeatureFlag`, find a change that only needs `ALTER TABLE`, such as
  adding an optional column.
- **`tests/migrations.test.ts`** applies new migrations to a database with a row
  in every table, and fails if any disappear.

Deploying doesn't run migrations. If new code needs a new table or column, apply
the migration **before** merging the code.

### If a migration goes wrong

Cloudflare can put the live database back to any minute of the last 30 days. This
overwrites it: everything saved since then is lost.

```bash
pnpm wrangler d1 time-travel restore season-sprint-dev --bookmark=<the bookmark from step 5>
```

**What a restore does to deleting accounts.** It undoes cancellations and forgets newer
requests. So the server keeps a second record of who is waiting to be deleted outside the
database, in a Durable Object (`src/durable-objects/deletionLedger.ts`), and only deletes an account if both
agree. When the database is behind, it stops all deletions and emails the owner
(`src/utils/deletionGuard.ts`). Resume them on the Admin page, which shows who changed
their mind.

**What it also undoes, for you to redo:** API keys that were revoked since then work
again, people who are no longer an admin are one again, and deleted badge pictures are
back.

**Accounts deleted since then come back too.** The job that runs every 6 hours deletes
them again once deletions are resumed, as Clerk no longer has their sign-in. If there are
more than 3, they wait on the Admin page, and the owner gets an email every day.

**Don't export the live database to a file.** It holds people's email addresses, and the
privacy policy promises that copies of deleted accounts are gone after 30 days.
Cloudflare drops its own history by then; nothing does that for a file.

## Deployment

Merging to `main` deploys the server through Cloudflare's Workers Builds.
`pnpm run deploy` does the same from your computer, for emergencies.

Production env vars (Clerk keys, etc.) should be set in the Cloudflare dashboard under Workers > Settings > Variables.
