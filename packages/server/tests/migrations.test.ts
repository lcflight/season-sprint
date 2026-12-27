import { describe, it, expect } from "vitest";
import { applyMigration, applySql, createEmptyD1, migrationFiles } from "./helpers/d1";

// The live database had these when this test was written. Later ones are applied
// to a database with a row in every table, as they will be on the live one.
const LAST_BEFORE_ROWS = "0013_tighten_user_and_record.sql";

const ROWS = `
  INSERT INTO "User" ("id", "email", "clerkUserId", "updatedAt") VALUES ('u', 'a@example.com', 'clerk-1', '2026-12-01');
  INSERT INTO "Record" ("id", "date", "winPoints", "userId", "updatedAt") VALUES ('r', '2026-12-01', 100, 'u', '2026-12-01');
  INSERT INTO "Goal" ("userId", "mode", "badge", "updatedAt") VALUES ('u', 'ranked', 'Gold 1', '2026-12-01');
  INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "updatedAt") VALUES ('k', 'laptop', 'hash', 'sk_0', 'u', '2026-12-01');
  INSERT INTO "FeatureFlag" ("key", "updatedAt") VALUES ('test-flag', '2026-12-01');
  INSERT INTO "UserFlagOverride" ("id", "userId", "flagKey", "enabled", "updatedAt") VALUES ('o', 'u', 'test-flag', 1, '2026-12-01');
  INSERT INTO "ScrapeCache" ("key", "value") VALUES ('seasons', '{}');
  INSERT INTO "DeletionRequest" ("id", "email") VALUES ('d', 'a@example.com');
  INSERT INTO "BadgeSample" ("id", "userId", "kind", "image", "imageType", "required", "inRank", "templateSource", "learnEvent", "captureWidth", "captureHeight", "sessionId")
    VALUES ('b', 'u', 'prompt', 'AAAA', 'image/png', 24000, 1, 'none', 'none', 2560, 1440, 's');
`;

/** Rows per table. */
async function countRows(d1: D1Database): Promise<Record<string, number>> {
  const { results } = await d1
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")
    .all<{ name: string }>();
  const counts: Record<string, number> = {};
  for (const { name } of results) {
    counts[name] = (await d1.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first<number>("n")) ?? 0;
  }
  return counts;
}

/** Tables that are gone or have fewer rows than before. */
const lost = (before: Record<string, number>, after: Record<string, number>) =>
  Object.keys(before).filter((t) => !(t in after) || after[t] < before[t]);

async function databaseWithRows() {
  const d1 = await createEmptyD1();
  for (const file of migrationFiles().filter((f) => f <= LAST_BEFORE_ROWS)) await applyMigration(d1, file);
  await applySql(d1, ROWS);
  return d1;
}

describe("migrations", () => {
  it("newer ones keep every existing row", async () => {
    const d1 = await databaseWithRows();
    let before = await countRows(d1);
    for (const file of migrationFiles().filter((f) => f > LAST_BEFORE_ROWS)) {
      await applyMigration(d1, file);
      const after = await countRows(d1);
      expect(lost(before, after), `${file} loses rows`).toEqual([]);
      before = after;
    }
  });

  it("has a row in every table, and notices when rebuilding User loses some", async () => {
    const d1 = await databaseWithRows();
    const before = await countRows(d1);
    expect(Object.keys(before).filter((t) => before[t] === 0)).toEqual([]);

    // What Prisma writes to change a column of User. D1 ignores the PRAGMA.
    await applySql(
      d1,
      `PRAGMA foreign_keys=OFF;
       CREATE TABLE "new_User" ("id" TEXT NOT NULL PRIMARY KEY, "email" TEXT NOT NULL, "name" TEXT NOT NULL DEFAULT '', "clerkUserId" TEXT NOT NULL,
         "isAdmin" INTEGER NOT NULL DEFAULT 0, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL);
       INSERT INTO "new_User" ("id", "email", "clerkUserId", "updatedAt") SELECT "id", "email", "clerkUserId", "updatedAt" FROM "User";
       DROP TABLE "User";
       ALTER TABLE "new_User" RENAME TO "User";
       PRAGMA foreign_keys=ON;`
    );
    expect(lost(before, await countRows(d1)).sort()).toEqual(["ApiKey", "BadgeSample", "Goal", "Record", "UserFlagOverride"]);
  });
});
