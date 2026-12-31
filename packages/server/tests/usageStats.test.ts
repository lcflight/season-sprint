// The totals on the Admin page (#355): right, and without anything about a person.
import { beforeEach, expect, it, vi } from "vitest";

const signedIn = vi.hoisted(() => ({ userId: "boss", tokenType: "session_token" }));
vi.mock("@clerk/hono", () => ({
  clerkMiddleware: () => (_: unknown, next: () => Promise<void>) => next(),
  getAuth: () => ({ tokenType: signedIn.tokenType, isAuthenticated: true, userId: signedIn.userId }),
}));
import type { UsageStats } from "@season-sprint/shared";
import { app } from "../src/index";
import { usageStats, usageStatsWithAdmins } from "../src/utils/usageStats";
import { createTestD1 } from "./helpers/d1";

const NOW = new Date("2026-12-31T12:00:00Z"); // a Thursday
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().replace("Z", "+00:00");
let d1: D1Database;
let count: number;
const run = (sql: string, ...values: unknown[]) => d1.prepare(sql).bind(...values).run();
const person = (id: string, created = 200, isAdmin = 0) =>
  run(`INSERT INTO "User" ("id", "email", "clerkUserId", "isAdmin", "createdAt", "updatedAt") VALUES (?1, ?1 || '@example.com', 'clerk_' || ?1, ?2, ?3, ?3)`, id, isAdmin, daysAgo(created));
const score = (userId: string, mode: string, created: number, updated = created) =>
  run(`INSERT INTO "Record" ("id", "date", "winPoints", "mode", "userId", "createdAt", "updatedAt") VALUES (?1, ?2, 5, ?3, ?4, ?5, ?6)`, `r${String(++count)}`, daysAgo(count), mode, userId, daysAgo(created), daysAgo(updated));
const stats = () => usageStats(d1, new Set(["clerk_boss"]), NOW);
const people = async (n: number, prefix = "p") => {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${String(i)}`);
  for (const id of ids) await person(id);
  return ids;
};

beforeEach(async () => {
  d1 = await createTestD1();
  count = 0;
  signedIn.userId = "boss";
  signedIn.tokenType = "session_token";
});

it("counts nobody when there's nobody", async () => {
  const { weeks, ...rest } = await stats();
  expect(rest).toEqual({ accounts: 0, withScore: 0, active7: 0, active30: 0, deletionsWaiting: 0, modes: { worldTour: 0, ranked: 0, both: 0 }, withGoal: 0, withApiKey: 0, withBadgePictures: 0 });
  expect(weeks).toHaveLength(12);
  expect([weeks[0].start, weeks[11].start]).toEqual(["2026-10-12T00:00:00.000Z", "2026-12-28T00:00:00.000Z"]);
});

it("counts who is active by their last change, each once", async () => {
  await people(4);
  await score("p0", "ranked", 1);
  await score("p0", "world-tour", 2);
  await score("p1", "ranked", 100, 6); // old, but changed
  await score("p2", "ranked", 8);
  await score("p3", "ranked", 31);
  await person("never");
  expect(await stats()).toMatchObject({ accounts: 5, withScore: 4, active7: 2, active30: 3 });
});

it("puts people in the weeks they came and saved in", async () => {
  await person("new", 3.4); // Monday the 28th, 02:24 UTC
  await person("older", 3.6); // the Sunday before
  await person("ancient", 80.6); // a day before the first week
  await score("ancient", "ranked", 80.6, 8);
  await score("older", "ranked", 3.6, 1);
  await score("older", "world-tour", 1);
  const { weeks } = await stats();
  expect(weeks.map((w) => w.newAccounts)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
  expect(weeks.map((w) => w.active)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 1]);
});

it("hides all modes when one of them has 1 to 4 people", async () => {
  const [wt, ranked, both] = [await people(5, "w"), await people(5, "r"), await people(5, "b")];
  for (const id of [...wt, ...both]) await score(id, "world-tour", 1);
  for (const id of [...ranked, ...both.slice(1)]) await score(id, "ranked", 1);
  expect((await stats()).modes).toBeNull(); // only 4 use both
  await score(both[0], "ranked", 40);
  expect((await stats()).modes).toBeNull(); // that was too long ago
  await score(both[0], "ranked", 1);
  expect((await stats()).modes).toEqual({ worldTour: 5, ranked: 5, both: 5 });
});

it("hides how many have something when few have it, or few don't", async () => {
  const ids = await people(10);
  const goal = (id: string) => run(`INSERT INTO "Goal" ("userId", "mode", "badge", "updatedAt") VALUES (?, 'ranked', 'Gold 1', ?)`, id, daysAgo(1));
  const key = (id: string, revoked: string | null) => run(`INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "revokedAt", "updatedAt") VALUES (?1, 'k', ?1, 'sk', ?1, ?2, ?3)`, id, revoked, daysAgo(1));
  for (const id of ids.slice(0, 4)) await goal(id);
  for (const id of ids.slice(0, 5)) await key(id, null);
  await key(ids[5], daysAgo(1)); // revoked
  expect(await stats()).toMatchObject({ withGoal: null, withApiKey: 5, withBadgePictures: 0 });
  await goal(ids[4]);
  expect((await stats()).withGoal).toBe(5);
  await goal(ids[5]);
  expect((await stats()).withGoal).toBeNull(); // 4 without
});

it("leaves out admins, by the settings and by the database, everywhere", async () => {
  await person("boss", 1);
  await person("helper", 1, 1);
  for (const id of ["boss", "helper"]) {
    await score(id, "ranked", 1);
    await run(`INSERT INTO "DeletionRequest" ("id", "email", "clerkUserId", "deleteAfter") VALUES (?1, 'x', 'clerk_' || ?1, ?2)`, id, daysAgo(-3));
  }
  await run(`INSERT INTO "DeletionRequest" ("id", "email", "clerkUserId", "deleteAfter") VALUES ('a', 'x', 'clerk_ann', ?), ('b', 'x', 'clerk_bob', NULL)`, daysAgo(-3));
  const { weeks, ...rest } = await stats();
  expect(rest).toMatchObject({ accounts: 0, withScore: 0, active7: 0, active30: 0, deletionsWaiting: 1, modes: { ranked: 0 } });
  expect(weeks.every((w) => !w.active && !w.newAccounts)).toBe(true);
});

const get = (headers = {}) =>
  app.fetch(new Request("https://api.example.test/admin/stats", { headers }), { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss" });

it("answers admins with numbers and dates only", async () => {
  await person("ann", 1);
  await score("ann", "ranked", 1);
  const res = await get();
  expect(res.status).toBe(200);
  const text = await res.text();
  expect((JSON.parse(text) as UsageStats).accounts).toBe(1);
  expect(text).not.toMatch(/ann|@|clerk/);
});

it("refuses everybody else, and API keys", async () => {
  signedIn.userId = "clerk_ann";
  expect((await get()).status).toBe(403);
  await person("own", 1, 1);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sk_test"))), (b) => b.toString(16).padStart(2, "0")).join("");
  await run(`INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "updatedAt") VALUES ('k', 'k', ?, 'sk', 'own', ?)`, hash, daysAgo(1));
  expect((await get({ Authorization: "sk_test" })).status).toBe(403);
});

it("adds admins when asked, but never gives away a hidden number", async () => {
  await person("boss"); // by the server's settings
  await person("own", 1, 1);
  await people(9);
  const goal = (id: string) => run(`INSERT INTO "Goal" ("userId", "mode", "badge", "updatedAt") VALUES (?, 'ranked', 'Gold 1', ?)`, id, daysAgo(1));
  for (const id of ["p0", "p1", "p2", "p3", "boss"]) await goal(id); // 4 people: hidden. 5 with the admin.
  await score("own", "ranked", 1);
  const all = await usageStatsWithAdmins(d1, new Set(["clerk_boss"]), NOW);
  expect(await stats()).toMatchObject({ accounts: 9, active7: 0, withGoal: null });
  expect(all).toMatchObject({ accounts: 11, active7: 1, withGoal: null });
  expect(all.weeks[11]).toMatchObject({ newAccounts: 1, active: 1 });

  const accounts = async (path: string) =>
    (await (await app.request(path, {}, { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "clerk_boss,boss" })).json<UsageStats>()).accounts;
  expect([await accounts("/admin/stats"), await accounts("/admin/stats?admins=1")]).toEqual([9, 11]);
});
