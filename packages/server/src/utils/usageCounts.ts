import { COUNTED } from "@season-sprint/shared";
import type { Counted, UsageCounts } from "@season-sprint/shared";

const DAYS = 30;
const ADMIN = "admin:";
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** Adds one to today's total. That's all: see "How your data is used" in the privacy policy. */
export async function countUse(d1: D1Database, name: Counted, byAdmin: boolean, now = new Date()): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO "UsageCount" ("day", "name", "n") VALUES (?1, ?2, 1)
       ON CONFLICT ("day", "name") DO UPDATE SET "n" = "n" + 1`
    )
    .bind(dayOf(now), byAdmin ? ADMIN + name : name)
    .run();
}

export async function usageCounts(d1: D1Database, withAdmins: boolean, now = new Date()): Promise<UsageCounts> {
  // With today, so 30 days start 29 days ago.
  const start = (days: number) => dayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
  const [sums, first] = await d1.batch<Record<string, unknown>>([
    d1.prepare(
      `SELECT "name", sum("n") FILTER (WHERE "day" >= ?1) AS "last30", sum("n") FILTER (WHERE "day" < ?1) AS "before"
       FROM "UsageCount" WHERE "day" >= ?2 GROUP BY "name"`
    ).bind(start(DAYS), start(2 * DAYS)),
    d1.prepare(`SELECT min("day") AS "since" FROM "UsageCount" WHERE ?1 OR "name" NOT LIKE ?2`)
      .bind(withAdmins ? 1 : 0, `${ADMIN}%`),
  ]);
  const totals = (part: "last30" | "before") => {
    const sum = (name: string) => Number(sums.results.find((r) => r.name === name)?.[part] ?? 0);
    return Object.fromEntries(
      COUNTED.map((name) => [name, sum(name) + (withAdmins ? sum(ADMIN + name) : 0)])
    ) as Record<Counted, number>;
  };
  return {
    last30: totals("last30"),
    before: totals("before"),
    since: (first.results[0].since as string | null) ?? null,
  };
}
