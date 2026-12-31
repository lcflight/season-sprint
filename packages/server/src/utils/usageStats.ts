import type { UsageStats } from "@season-sprint/shared";

const DAY = 24 * 60 * 60; // seconds, as SQLite's unixepoch()
const WEEKS = 12;
// The privacy policy says that nobody can be recognized in the totals. Fewer people than
// this could be.
const FEWEST = 5;

const isSmall = (n: number) => n > 0 && n < FEWEST;
/** Null if one of the parts is small. All of them, as the rest would give it away. */
const unlessSmall = <T extends Record<string, number>>(parts: T) => (Object.values(parts).some(isSmall) ? null : parts);

/**
 * Everybody but admins, whose testing isn't use. ?1: the ones by the server's settings.
 * Null: with all admins.
 */
const PEOPLE = `people AS (
  SELECT "id", "createdAt" FROM "User"
  WHERE ?1 IS NULL OR (NOT "isAdmin" AND "clerkUserId" NOT IN (SELECT value FROM json_each(?1))))`;

/**
 * Counts how Season Sprint is used, from what is saved anyway. Only totals leave the
 * database, and nothing is kept. What it counts has to match "How your data is used" in
 * the privacy policy.
 */
export async function usageStats(d1: D1Database, admins: Set<string>, now = new Date()): Promise<UsageStats> {
  return count(d1, JSON.stringify([...admins]), now);
}

/** The same with admins. What is hidden without them stays hidden: the difference would give it away. */
export async function usageStatsWithAdmins(d1: D1Database, admins: Set<string>, now = new Date()): Promise<UsageStats> {
  const [all, without] = await Promise.all([count(d1, null, now), usageStats(d1, admins, now)]);
  const hidden = Object.entries(without).filter(([, value]) => value === null);
  return {
    ...all,
    ...(Object.fromEntries(hidden) as Partial<UsageStats>),
    // Admins' accounts can't be deleted.
    deletionsWaiting: without.deletionsWaiting,
  };
}

async function count(d1: D1Database, not: string | null, now: Date): Promise<UsageStats> {
  const today = Math.floor(now.getTime() / 1000 / DAY);
  // Day 0, January 1st 1970, was a Thursday.
  const monday = today - ((today + 3) % 7);
  const firstWeek = (monday - 7 * (WEEKS - 1)) * DAY;
  const time = Math.floor(now.getTime() / 1000);

  const has = (table: string, where = "true") =>
    `count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "${table}" x WHERE x."userId" = p."id" AND ${where}))`;
  // D1 binds numbers as decimals, so whole weeks need the CAST.
  const week = (at: string) => `CAST((${at} - ?2) / ${String(7 * DAY)} AS INTEGER) AS "week"`;
  const [totals, modes, created, active, deletions] = await d1.batch<Record<string, number>>([
    d1.prepare(
      `WITH ${PEOPLE} SELECT count(*) AS "accounts",
         ${has("Record")} AS "withScore",
         ${has("Record", `unixepoch(x."updatedAt") > ?2`)} AS "active7",
         ${has("Record", `unixepoch(x."updatedAt") > ?3`)} AS "active30",
         ${has("Goal")} AS "withGoal",
         ${has("ApiKey", `x."revokedAt" IS NULL`)} AS "withApiKey",
         ${has("BadgeSample")} AS "withBadgePictures"
       FROM people p`
    ).bind(not, time - 7 * DAY, time - 30 * DAY),
    d1.prepare(
      `WITH ${PEOPLE}, used AS (
         SELECT max(r."mode" = 'world-tour') AS wt, max(r."mode" = 'ranked') AS ranked
         FROM "Record" r JOIN people p ON p."id" = r."userId"
         WHERE unixepoch(r."updatedAt") > ?2 GROUP BY r."userId")
       SELECT count(*) FILTER (WHERE wt AND NOT ranked) AS "worldTour",
         count(*) FILTER (WHERE ranked AND NOT wt) AS "ranked",
         count(*) FILTER (WHERE wt AND ranked) AS "both"
       FROM used`
    ).bind(not, time - 30 * DAY),
    d1.prepare(
      `WITH ${PEOPLE} SELECT ${week(`unixepoch("createdAt")`)}, count(*) AS "n" FROM people
       WHERE unixepoch("createdAt") >= ?2 GROUP BY 1`
    ).bind(not, firstWeek),
    d1.prepare(
      `WITH ${PEOPLE}, saves AS (
         SELECT "userId", unixepoch("createdAt") AS at FROM "Record"
         UNION SELECT "userId", unixepoch("updatedAt") FROM "Record")
       SELECT ${week("at")}, count(DISTINCT "userId") AS "n"
       FROM saves WHERE at >= ?2 AND "userId" IN (SELECT "id" FROM people) GROUP BY 1`
    ).bind(not, firstWeek),
    d1.prepare(
      `SELECT count(*) AS "n" FROM "DeletionRequest" d WHERE "deleteAfter" IS NOT NULL
         AND "clerkUserId" NOT IN (SELECT value FROM json_each(coalesce(?1, '[]')))
         AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."clerkUserId" = d."clerkUserId" AND u."isAdmin")`
    ).bind(not),
  ]);

  const { accounts, withScore, active7, active30, withGoal, withApiKey, withBadgePictures } = totals.results[0];
  const { worldTour, ranked, both } = modes.results[0];
  const share = (n: number) => unlessSmall({ n, others: accounts - n })?.n ?? null;
  const inWeek = (rows: Record<string, number>[], i: number) => rows.find((r) => r.week === i)?.n ?? 0;
  return {
    accounts,
    withScore,
    active7,
    active30,
    deletionsWaiting: deletions.results[0].n,
    modes: unlessSmall({ worldTour, ranked, both }),
    withGoal: share(withGoal),
    withApiKey: share(withApiKey),
    withBadgePictures: share(withBadgePictures),
    weeks: Array.from({ length: WEEKS }, (_, i) => ({
      start: new Date((firstWeek + i * 7 * DAY) * 1000).toISOString(),
      newAccounts: inWeek(created.results, i),
      active: inWeek(active.results, i),
    })),
  };
}
