// Saving when things don't go smoothly: two devices at once (#209), an import that
// can't be saved (#215), a slow Clerk (#231, #232), and unknown rows in Admin (#233).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@clerk/backend", () => ({ createClerkClient: () => ({ users: { getUser } }) }));
vi.mock("@clerk/hono", () => ({
  clerkMiddleware: () => (_: unknown, next: () => Promise<void>) => next(),
  getAuth: () => ({ tokenType: "session_token", isAuthenticated: true, userId: "ann" }),
}));
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";
import { DbService } from "../src/services/db";

let d1: D1Database;
let db: DbService;
beforeEach(async () => {
  d1 = await createTestD1();
  db = new DbService(d1);
  getUser.mockReset().mockResolvedValue(clerkUser("ann@example.com"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const clerkUser = (email: string) => ({
  primaryEmailAddressId: "b",
  emailAddresses: [
    { id: "a", emailAddress: "other@example.com" },
    { id: "b", emailAddress: email },
  ],
});
const call = async (method: string, path: string, body?: object) =>
  app.fetch(
    new Request(`https://api.example.test${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    }),
    { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "ann" }
  );
const save = (date: string, winPoints = 1) => call("POST", "/me/records", { date, winPoints });
const emails = async () => (await d1.prepare('SELECT "email" FROM "User"').all()).results.map((r) => r.email);
const makeOld = () => d1.prepare(`UPDATE "User" SET "updatedAt" = '2026-01-01T00:00:00.000+00:00'`).run();

it("keeps every save of a new account when they arrive at once (#209)", async () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const answers = await Promise.all(days.map((day) => save(day)));
  expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  expect(await db.getUserRecords("ann")).toHaveLength(4);
  expect(await emails()).toHaveLength(1);
});

describe("importing (#215)", () => {
  const day = (d: string, winPoints: number) => ({ date: new Date(d), winPoints });
  const scores = async () =>
    Object.fromEntries((await db.getUserRecords("ann")).map((r) => [r.date.toISOString().slice(0, 10), r.winPoints]));

  it("saves nothing when one score can't be saved", async () => {
    await db.upsertRecord("ann", "ann@example.com", new Date("2026-12-01"), 5);
    await d1.exec(
      `CREATE TRIGGER refuse BEFORE INSERT ON "Record" WHEN NEW."winPoints" = 13 BEGIN SELECT RAISE(ABORT, 'no'); END`
    );
    const rows = [day("2026-12-01", 6), day("2026-12-02", 13), day("2026-12-03", 14)];
    await expect(db.bulkUpsertRecords("ann", "ann@example.com", rows)).rejects.toThrow();
    expect(await scores()).toEqual({ "2026-12-01": 5 });
  });

  it("meets the scores that were saved one at a time, and the other way round", async () => {
    const first = await db.upsertRecord("ann", "ann@example.com", new Date("2026-12-01"), 5);
    await db.updateRecordIfOwner("ann", first.id, { bar: "hidden" });
    const made = await db.bulkUpsertRecords("ann", "ann@example.com", [
      day("2026-12-01T15:00:00Z", 6),
      day("2026-12-02", 7),
      day("2026-12-02", 8),
    ]);
    expect(made).toHaveLength(2);
    expect(made).toContainEqual({ ...first, winPoints: 6, bar: "hidden" });
    await db.upsertRecord("ann", "ann@example.com", new Date("2026-12-02"), 9);
    expect(await scores()).toEqual({ "2026-12-01": 6, "2026-12-02": 9 });
    // As Prisma reads and writes them.
    const { results } = await d1.prepare('SELECT DISTINCT length("date") d, length("createdAt") c, length("updatedAt") u, typeof("winPoints") t FROM "Record"').all();
    expect(results).toEqual([{ d: 29, c: 29, u: 29, t: "integer" }]);
  });
});

describe("the account's address (#231, #232)", () => {
  it("is the primary one", async () => {
    await save("2026-12-01");
    expect(await emails()).toEqual(["ann@example.com"]);
  });

  it("isn't waited for once it's known, and is checked once a day", async () => {
    await save("2026-12-01");
    await save("2026-12-02");
    expect(getUser).toHaveBeenCalledTimes(1);

    await makeOld();
    let answer: (user: object) => void = () => undefined;
    getUser.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    expect((await save("2026-12-03")).status).toBe(200); // though Clerk hasn't answered
    expect(getUser).toHaveBeenCalledTimes(2);
    answer(clerkUser("new@example.com"));
    await vi.waitFor(async () => { expect(await emails()).toEqual(["new@example.com"]); });
    await save("2026-12-04");
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it("is given up on when Clerk doesn't answer, and asked for again next time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    getUser.mockReturnValueOnce(new Promise(() => undefined));
    const saving = save("2026-12-01");
    await vi.waitFor(() => { expect(getUser).toHaveBeenCalled(); });
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect((await saving).status).toBe(200);
    expect(await emails()).toEqual(["ann@unknown.local"]);
    await save("2026-12-02");
    expect(await emails()).toEqual(["ann@example.com"]);
  });

  it("is up to date in a deletion request, or else the saved one, and says whose it is", async () => {
    await save("2026-12-01");
    getUser.mockResolvedValue(clerkUser("new@example.com"));
    await call("POST", "/me/deletion-requests", {});
    getUser.mockRejectedValue(new Error("down"));
    await call("POST", "/me/deletion-requests", {});
    const asked = (await db.listDeletionRequests()).map((r) => `${r.email} ${String(r.clerkUserId)}`).sort();
    expect(asked).toEqual(["ann@example.com ann", "new@example.com ann"]);
  });
});

describe("Admin (#233)", () => {
  it("answers 404 for a flag or user that doesn't exist", async () => {
    await call("POST", "/admin/flags", { key: "ranked", description: "Ranked mode" });
    const answers = await Promise.all([
      call("PATCH", "/admin/flags/nope", { enabledGlobally: true }),
      call("PATCH", "/admin/users/nope", { isAdmin: true }),
      call("PUT", "/admin/users/nope/flags/ranked", { enabled: true }),
    ]);
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404]);
  });

  it("keeps a flag's description unless there's a new one", async () => {
    await call("POST", "/admin/flags", { key: "ranked", description: "Ranked mode" });
    await call("POST", "/admin/flags", { key: "ranked", description: "" });
    expect((await db.listFlags())[0].description).toBe("Ranked mode");
    await call("POST", "/admin/flags", { key: "ranked", description: "New" });
    expect((await db.listFlags())[0].description).toBe("New");
  });
});

it("only takes days that exist, written as 2026-12-01", async () => {
  for (const date of ["2026-02-29", "2026-13-01", "2026-12-1", "2026-12-01T00:00:00Z", "", undefined, null, 5]) {
    const score = { date, winPoints: 1 };
    expect((await call("POST", "/me/records", score)).status).toBe(400);
    expect((await call("POST", "/me/records/bulk", { records: [score] })).status).toBe(400);
  }
  expect(await db.getUserRecords("ann")).toEqual([]);
  expect((await save("2028-02-29")).status).toBe(200);
});
