// What the website counts (#355, part 2): right, and without who it was.
import { beforeEach, expect, it, vi } from "vitest";

const signedIn = vi.hoisted(() => ({ userId: "someone", tokenType: "session_token" }));
vi.mock("@clerk/hono", () => ({
  clerkMiddleware: () => (_: unknown, next: () => Promise<void>) => next(),
  getAuth: () => ({ tokenType: signedIn.tokenType, isAuthenticated: true, userId: signedIn.userId }),
}));
import type { UsageCounts } from "@season-sprint/shared";
import { app } from "../src/index";
import { countUse, usageCounts } from "../src/utils/usageCounts";
import { createTestD1 } from "./helpers/d1";

const NOW = new Date("2026-12-31T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
let d1: D1Database;
const call = (path: string, body?: unknown) =>
  app.request(
    path,
    body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss" }
  );
const rows = async () => (await d1.prepare(`SELECT * FROM "UsageCount"`).all()).results;

beforeEach(async () => {
  d1 = await createTestD1();
  signedIn.userId = "someone";
  signedIn.tokenType = "session_token";
});

it("adds one to the day's total, and saves nothing else", async () => {
  expect((await call("/me/usage", { name: "saved-hand" })).status).toBe(204);
  signedIn.userId = "somebody-else";
  await call("/me/usage", { name: "saved-hand" });
  await call("/me/usage", { name: "tracker-started" });
  const day = new Date().toISOString().slice(0, 10);
  expect(await rows()).toEqual([
    { day, name: "saved-hand", n: 2 },
    { day, name: "tracker-started", n: 1 },
  ]);
  // Nor does it make an account for them.
  expect(await d1.prepare(`SELECT count(*) AS n FROM "User"`).first("n")).toBe(0);
});

it("refuses names it doesn't know and anything extra", async () => {
  for (const body of [{ name: "someone@example.com" }, { name: "saved-hand", userId: "x" }, { name: "saved-hand", n: 50 }, {}]) {
    expect((await call("/me/usage", body)).status).toBe(400);
  }
  expect(await rows()).toEqual([]);
});

it("counts admins apart, and API keys not at all", async () => {
  signedIn.userId = "boss";
  expect((await call("/me/usage", { name: "saved-hand" })).status).toBe(204);
  signedIn.userId = "helper";
  await d1.prepare(`INSERT INTO "User" ("id", "email", "clerkUserId", "isAdmin", "updatedAt") VALUES ('h', 'h@example.com', 'helper', 1, '2026-12-01')`).run();
  await call("/me/usage", { name: "saved-hand" });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sk_test"))), (b) => b.toString(16).padStart(2, "0")).join("");
  await d1.batch([
    d1.prepare(`INSERT INTO "User" ("id", "email", "clerkUserId", "updatedAt") VALUES ('p', 'p@example.com', 'player', '2026-12-01')`),
    d1.prepare(`INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "updatedAt") VALUES ('k', 'k', ?, 'sk', 'p', '2026-12-01')`).bind(hash),
  ]);
  const key = await app.request("/me/usage", { method: "POST", headers: { Authorization: "sk_test", "Content-Type": "application/json" }, body: `{"name":"saved-hand"}` }, { D1: d1, ENVIRONMENT: "production" });
  expect(key.status).toBe(403);
  expect(await rows()).toEqual([{ day: new Date().toISOString().slice(0, 10), name: "admin:saved-hand", n: 2 }]);
});

it("sums the last 30 days and the 30 before", async () => {
  for (const n of [0, 29, 30, 59, 60]) await countUse(d1, "tracker-dropped", false, daysAgo(n));
  await countUse(d1, "saved-import", false, daysAgo(3));
  const { last30, before, since } = await usageCounts(d1, false, NOW);
  expect(last30).toMatchObject({ "tracker-dropped": 2, "saved-import": 1, "saved-hand": 0 });
  expect(before).toMatchObject({ "tracker-dropped": 2, "saved-import": 0 });
  expect(since).toBe("2026-11-01");
});

it("shows the totals to admins only", async () => {
  expect((await call("/admin/usage")).status).toBe(403);
  signedIn.userId = "boss";
  const res = await call("/admin/usage");
  expect((await res.json<UsageCounts>()).since).toBeNull();
});

it("adds what admins did only when asked", async () => {
  await countUse(d1, "saved-hand", true, daysAgo(40));
  expect((await usageCounts(d1, false, NOW)).since).toBeNull();
  await countUse(d1, "saved-hand", false, daysAgo(2));
  await countUse(d1, "saved-hand", true, daysAgo(1));
  expect(await usageCounts(d1, false, NOW)).toMatchObject({ last30: { "saved-hand": 1 }, before: { "saved-hand": 0 }, since: "2026-12-29" });
  expect(await usageCounts(d1, true, NOW)).toMatchObject({ last30: { "saved-hand": 2 }, before: { "saved-hand": 1 }, since: "2026-11-21" });

  signedIn.userId = "boss";
  await call("/me/usage", { name: "saved-import" });
  const saved = async (path: string) => (await (await call(path)).json<UsageCounts>()).last30["saved-import"];
  expect([await saved("/admin/usage"), await saved("/admin/usage?admins=1")]).toEqual([0, 1]);
});
