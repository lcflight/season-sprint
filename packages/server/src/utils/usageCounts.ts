import { COUNTED } from "@season-sprint/shared";
import type { Counted, UsageCounts } from "@season-sprint/shared";

const DAYS = 30;
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** Adds one to today's total. That's all: see "How your data is used" in the privacy policy. */
export async function countUse(d1: D1Database, name: Counted, now = new Date()): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO "UsageCount" ("day", "name", "n") VALUES (?1, ?2, 1)
       ON CONFLICT ("day", "name") DO UPDATE SET "n" = "n" + 1`
    )
    .bind(dayOf(now), name)
    .run();
}

export async function usageCounts(d1: D1Database, now = new Date()): Promise<UsageCounts> {
  // With today, so 30 days start 29 days ago.
  const start = (days: number) => dayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
  const [sums, first] = await d1.batch<Record<string, unknown>>([
    d1.prepare(
      `SELECT "name", sum("n") FILTER (WHERE "day" >= ?1) AS "last30", sum("n") FILTER (WHERE "day" < ?1) AS "before"
       FROM "UsageCount" WHERE "day" >= ?2 GROUP BY "name"`
    ).bind(start(DAYS), start(2 * DAYS)),
    d1.prepare(`SELECT min("day") AS "since" FROM "UsageCount"`),
  ]);
  const totals = (part: "last30" | "before") =>
    Object.fromEntries(
      COUNTED.map((name) => [name, Number(sums.results.find((r) => r.name === name)?.[part] ?? 0)])
    ) as Record<Counted, number>;
  return {
    last30: totals("last30"),
    before: totals("before"),
    since: (first.results[0].since as string | null) ?? null,
  };
}
