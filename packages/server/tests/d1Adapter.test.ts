import fs from "fs";
import path from "path";
import { describe, it, expect, beforeEach } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { DATE_COLUMNS } from "../src/services/d1Adapter";
import { DbService } from "../src/services/db";

// Each shape the D1 adapter takes for a date.
const DATE_LIKE = [
  "2026-12-27 10:00:00",
  "2026-12-27T10:00:00.000Z",
  "2026-12-27T10:00:00+00:00",
  "2026-12-27T10:00Z",
];
const USER = "user-1";
const EMAIL = "user-1@example.com";

const SAMPLE = {
  mode: "world-tour" as const,
  kind: "prompt" as const,
  image: "AAAA",
  imageType: "image/png" as const,
  required: 24000,
  inRank: 6450,
  tierRead: 4,
  tierScore: 0.93,
  predictedMetal: null,
  predictedScore: null,
  secondMetal: null,
  secondScore: null,
  templateSource: "none" as const,
  knownLabel: null,
  userLabel: null,
  decidedLabel: null,
  learnEvent: "none" as const,
  confirmations: 0,
  captureWidth: 2560,
  captureHeight: 1440,
};

describe("text that looks like a date", () => {
  let db: DbService;
  beforeEach(async () => {
    db = new DbService(await createTestD1());
  });

  it("is kept as written in a deletion request, next to ordinary ones", async () => {
    const reasons = ["moving on", ...DATE_LIKE, undefined];
    for (const reason of reasons) {
      const made = await db.createDeletionRequest("clerk-1", EMAIL, reason);
      expect(made.reason).toBe(reason ?? null);
      // Whichever row comes first decides the guess, so look after each one.
      await db.listDeletionRequests();
    }
    const rows = await db.listDeletionRequests();
    expect(rows.map((r) => r.reason).sort()).toEqual(reasons.map((r) => r ?? null).sort());
    expect(rows.every((r) => r.createdAt instanceof Date && !isNaN(r.createdAt.getTime()))).toBe(true);
  });

  it("is kept as written in an API key's name", async () => {
    const names = ["laptop", ...DATE_LIKE];
    for (const [i, name] of names.entries()) await db.createApiKey(USER, EMAIL, name, `hash-${String(i)}`, "sk_0");
    const keys = await db.listApiKeys(USER);
    expect(keys.map((k) => k.name).sort()).toEqual([...names].sort());
    expect(await db.revokeApiKey(USER, keys[0].id)).toBe(true);
    expect(await db.listApiKeys(USER)).toHaveLength(names.length - 1);
  });

  it("is kept as written in a badge sample", async () => {
    const ids = ["s1", ...DATE_LIKE];
    for (const id of ids) await db.createBadgeSample(USER, EMAIL, { ...SAMPLE, sessionId: id, clientVersion: id });
    const rows = await db.listBadgeSamples({ limit: 10 });
    expect(rows.map((r) => r.sessionId).sort()).toEqual([...ids].sort());
    expect(rows.map((r) => r.clientVersion).sort()).toEqual([...ids].sort());
  });
});

it("DATE_COLUMNS lists the schema's DateTime columns, and no text column shares a name", () => {
  const schema = fs.readFileSync(path.resolve(__dirname, "../prisma/schema.prisma"), "utf8");
  const columns = (type: string) =>
    new Set([...schema.matchAll(new RegExp(`^\\s+(\\w+)\\s+${type}\\b`, "gm"))].map((m) => m[1]));
  expect([...DATE_COLUMNS].sort()).toEqual([...columns("DateTime")].sort());
  expect([...columns("String")].filter((c) => DATE_COLUMNS.has(c))).toEqual([]);
});
