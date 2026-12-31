// An admin deletes the account somebody asked to have deleted (#317).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ getUser: vi.fn(), deleteUser: vi.fn() }));
vi.mock("@clerk/backend", () => ({ createClerkClient: () => ({ users: clerk }) }));
const signedIn = vi.hoisted(() => ({ userId: "boss" }));
vi.mock("@clerk/hono", () => ({
  clerkMiddleware: () => (_: unknown, next: () => Promise<void>) => next(),
  getAuth: () => ({ tokenType: "session_token", isAuthenticated: true, ...signedIn }),
}));
import type { AccountToDelete, DeleteAccountAnswer } from "@season-sprint/shared";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";
import { DbService } from "../src/services/db";

// Everything a person can have, straight from the database, so a new table can't be forgotten.
const ownedTables = async () => {
  const tables = await d1.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
  const owned: string[] = [];
  for (const { name } of tables.results) {
    const keys = await d1.prepare(`SELECT "table" FROM pragma_foreign_key_list('${name}')`).all<{ table: string }>();
    if (keys.results.some((k) => k.table === "User")) owned.push(name);
  }
  return owned.sort();
};
const rowsOf = async (userId: string) => {
  const rows: Record<string, number> = {};
  for (const table of await ownedTables()) {
    rows[table] = (await d1.prepare(`SELECT count(*) AS n FROM "${table}" WHERE "userId" = ?`).bind(userId).first<number>("n")) ?? 0;
  }
  return rows;
};

let d1: D1Database;
let db: DbService;
let logs: string[];
const ids: Record<string, string> = {};

/** An account with one of everything. */
async function makeAccount(name: string) {
  const email = `${name}@example.com`;
  await db.upsertRecord(name, email, new Date("2026-12-01"), 5);
  ids[name] = (await d1.prepare('SELECT "id" FROM "User" WHERE "clerkUserId" = ?').bind(name).first<string>("id")) ?? "";
  const at = "2026-12-01T00:00:00.000+00:00";
  await d1.batch([
    d1.prepare(`INSERT INTO "Goal" ("userId", "mode", "badge", "updatedAt") VALUES (?, 'ranked', 'Gold 1', ?)`).bind(ids[name], at),
    d1.prepare(`INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "updatedAt") VALUES (?, 'k', ?, 'sk', ?, ?)`).bind(`k-${name}`, `h-${name}`, ids[name], at),
    d1.prepare(`INSERT INTO "UserFlagOverride" ("id", "userId", "flagKey", "enabled", "updatedAt") VALUES (?, ?, 'ranked', 1, ?)`).bind(`o-${name}`, ids[name], at),
    d1.prepare(`INSERT INTO "BadgeSample" ("id", "userId", "kind", "image", "imageType", "required", "inRank", "templateSource", "learnEvent", "captureWidth", "captureHeight", "sessionId") VALUES (?, ?, 'known', 'x', 'image/png', 1, 1, 'none', 'none', 1, 1, 's')`).bind(`b-${name}`, ids[name]),
  ]);
}
const ONE_OF_EACH = { ApiKey: 1, BadgeSample: 1, Goal: 1, Record: 1, UserFlagOverride: 1 };
const NOTHING = { ApiKey: 0, BadgeSample: 0, Goal: 0, Record: 0, UserFlagOverride: 0 };

beforeEach(async () => {
  d1 = await createTestD1();
  db = new DbService(d1);
  signedIn.userId = "boss";
  clerk.getUser.mockReset().mockRejectedValue(new Error("down"));
  clerk.deleteUser.mockReset().mockResolvedValue({});
  logs = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void logs.push(line));
  vi.spyOn(console, "error").mockImplementation((...line: unknown[]) => void logs.push(line.join(" ")));
  await db.createFlag("ranked");
  await makeAccount("ann");
  await makeAccount("bob");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const call = async (method: string, path: string, body?: object) =>
  app.fetch(
    new Request(`https://api.example.test/admin/deletion-requests/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    }),
    { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss" }
  );
const ask = async (name: string, email = `${name}@example.com`) => (await db.createDeletionRequest(name, email)).id;
const remove = (id: string, email = "ann@example.com") => call("POST", `${id}/delete-account`, { email });
const answer = async (res: Response) => {
  expect(res.status).toBe(200);
  return await res.json<DeleteAccountAnswer>();
};
const requests = async () => (await db.listDeletionRequests()).map((r) => r.clerkUserId).sort();

/** Nothing happened to Ann. */
async function expectUntouched() {
  expect(clerk.deleteUser).not.toHaveBeenCalled();
  expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
}

it("shows what the account holds", async () => {
  const res = await call("GET", `${await ask("ann")}/account`);
  const { isAdmin, saved } = await res.json<AccountToDelete>();
  expect(isAdmin).toBe(false);
  expect(saved).toMatchObject({ email: "ann@example.com", scores: 1, goals: 1, apiKeys: 1, badgePictures: 1 });
  const never = await call("GET", `${await ask("carl")}/account`);
  expect(await never.json()).toEqual({ isAdmin: false, saved: null });
});

it("deletes the sign-in, everything the account holds and its requests, and nobody else's", async () => {
  const id = await ask("ann");
  await ask("ann"); // asked twice
  await ask("bob");
  expect(await answer(await remove(id, " Ann@Example.com "))).toEqual({ signIn: "deleted", data: "deleted" });
  expect(clerk.deleteUser.mock.calls).toEqual([["ann"]]);
  expect(await rowsOf(ids.ann)).toEqual(NOTHING);
  expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
  const left = await d1.prepare('SELECT "clerkUserId" FROM "User"').all<{ clerkUserId: string }>();
  expect(left.results.map((u) => u.clerkUserId)).toEqual(["bob"]);
  expect(await requests()).toEqual(["bob"]);
});

it("deletes the sign-in of somebody who never saved anything", async () => {
  expect(await answer(await remove(await ask("carl"), "carl@example.com"))).toEqual({ signIn: "deleted", data: "missing" });
  expect(clerk.deleteUser.mock.calls).toEqual([["carl"]]);
  expect(await requests()).toEqual([]);
});

it("writes it to the audit log, without the address", async () => {
  const id = await ask("ann");
  await remove(id);
  const line = logs.find((l) => l.includes("account.delete")) ?? "{}";
  expect(JSON.parse(line)).toMatchObject({ audit: true, actor: "boss", requestId: id, clerkUserId: "ann", signIn: "deleted", data: "deleted" });
  expect(logs.join("\n")).not.toContain("@");
});

describe("a sign-in that still works for a moment", () => {
  const as = async (method: string, path: string, body: object) =>
    app.fetch(
      new Request(`https://api.example.test${path}`, {
        method,
        headers: { "Content-Type": "application/json", Origin: "http://localhost:8080" },
        body: JSON.stringify(body),
      }),
      { D1: d1, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss", CLERK_SECRET_KEY: "x" }
    );
  const saveEverything = async () => [
    await as("POST", "/me/records", { date: "2026-12-02", winPoints: 9 }),
    await as("POST", "/me/records/bulk", { records: [{ date: "2026-12-03", winPoints: 9 }] }),
    await as("PUT", "/me/goals/ranked", { badge: "Gold 1" }),
    await as("POST", "/me/api-keys", { name: "k" }),
    await as("POST", "/me/deletion-requests", {}),
  ];
  const accounts = async () => (await d1.prepare('SELECT "clerkUserId" AS id FROM "User" ORDER BY 1').all()).results.map((u) => u.id);

  it.each(["ann", "carl"])("doesn't bring the account back (%s)", async (name) => {
    await remove(await ask(name), `${name}@example.com`);
    signedIn.userId = name;
    const answers = await saveEverything();
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
    expect(answers[0].headers.get("Access-Control-Allow-Origin")).toBeTruthy(); // the web app can read it
    expect(await accounts()).toEqual(name === "ann" ? ["bob"] : ["ann", "bob"]);
    expect(await requests()).toEqual([]);
  });

  it("doesn't bring it back with saves during the deletion either", async () => {
    const id = await ask("ann");
    const deleting = remove(id);
    const saves = Array.from({ length: 12 }, async (_, i) =>
      db.upsertRecord("ann", "ann@example.com", new Date(Date.UTC(2026, 10, i + 1)), 1).catch(() => undefined)
    );
    await Promise.all([deleting, ...saves]);
    expect(await accounts()).toEqual(["bob"]);
    expect(await rowsOf(ids.ann)).toEqual(NOTHING);
  });

  it("still lets others save, also for the first time", async () => {
    await remove(await ask("ann"));
    signedIn.userId = "dora";
    expect((await saveEverything()).map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await accounts()).toEqual(["bob", "dora"]);
  });

  it("is forgotten with the next deletion a day later", async () => {
    await remove(await ask("ann"));
    await d1.exec(`UPDATE "DeletedAccount" SET "deletedAt" = '2026-01-01T00:00:00.000+00:00'`);
    await remove(await ask("bob"), "bob@example.com");
    expect((await d1.prepare('SELECT "clerkUserId" AS id FROM "DeletedAccount"').all()).results).toEqual([{ id: "bob" }]);
  });
});

it("says that it's done when asked again because the answer got lost", async () => {
  const id = await ask("ann");
  await remove(id);
  expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "deleted" });
  expect(clerk.deleteUser).toHaveBeenCalledTimes(1);
  // Marked as handled is not the same as deleted
  const other = await ask("bob");
  await db.dismissDeletionRequest(other);
  expect((await remove(other, "bob@example.com")).status).toBe(404);
  expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
});

describe("when only part of it works", () => {
  it("keeps the data and the request if Clerk fails, and can be tried again", async () => {
    const id = await ask("ann");
    clerk.deleteUser.mockRejectedValueOnce(Object.assign(new Error("oops"), { status: 500 }));
    expect(await answer(await remove(id))).toEqual({ signIn: "failed", data: "kept" });
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
    expect(await requests()).toEqual(["ann"]);
    expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "deleted" });
  });

  it("doesn't wait forever for Clerk", async () => {
    const id = await ask("ann");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    clerk.deleteUser.mockReturnValueOnce(new Promise(() => undefined));
    const removing = remove(id);
    await vi.waitFor(() => { expect(clerk.deleteUser).toHaveBeenCalled(); });
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    expect(await answer(await removing)).toEqual({ signIn: "failed", data: "kept" });
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
  });

  it("keeps the request if the data can't be deleted, and finishes on the next try", async () => {
    const id = await ask("ann");
    await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
    expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "failed" });
    expect(await requests()).toEqual(["ann"]);
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
    await d1.exec("DROP TRIGGER refuse");
    // Clerk doesn't know them any more
    clerk.deleteUser.mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }));
    expect(await answer(await remove(id))).toEqual({ signIn: "missing", data: "deleted" });
    expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    expect(await requests()).toEqual([]);
  });
});

describe("refuses", () => {
  it("another address than the request's", async () => {
    const id = await ask("ann");
    for (const email of ["bob@example.com", "ann@example.co", "ann"]) expect((await remove(id, email)).status).toBe(400);
    expect((await call("POST", `${id}/delete-account`, {})).status).toBe(400);
    await expectUntouched();
  });

  it("an admin's account, from the settings or the database", async () => {
    await db.setUserAdmin(ids.ann, true);
    const id = await ask("ann");
    expect(await (await call("GET", `${id}/account`)).json()).toMatchObject({ isAdmin: true });
    expect((await remove(id)).status).toBe(409);
    expect((await remove(await ask("boss"), "boss@example.com")).status).toBe(409);
    await expectUntouched();
    await expect(db.deleteAccount("ann", id)).rejects.toThrow();
    await expectUntouched();
  });

  it("a request that is gone or doesn't say whose it is", async () => {
    await d1.exec(`INSERT INTO "DeletionRequest" ("id", "email") VALUES ('old', 'ann@example.com')`);
    expect((await call("GET", "old/account")).status).toBe(409);
    expect((await remove("old")).status).toBe(409);
    expect((await call("GET", "nope/account")).status).toBe(404);
    expect((await remove("nope")).status).toBe(404);
    await expectUntouched();
  });

  it("anybody who isn't an admin, also for their own request", async () => {
    const id = await ask("ann");
    signedIn.userId = "ann";
    expect((await call("GET", `${id}/account`)).status).toBe(403);
    expect((await remove(id)).status).toBe(403);
    await expectUntouched();
  });
});
