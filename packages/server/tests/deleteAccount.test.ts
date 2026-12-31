// Deleting accounts: by an admin when somebody asks (#317), and by people themselves
// after a waiting period (#350).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ getUser: vi.fn(), deleteUser: vi.fn(), getUserList: vi.fn() }));
vi.mock("@clerk/backend", () => ({ createClerkClient: () => ({ users: clerk }) }));
// minutes: since they last typed their password or a code; null if the token doesn't say.
const signedIn = vi.hoisted((): { userId: string; minutes: number | null } => ({ userId: "boss", minutes: 0 }));
vi.mock("@clerk/hono", () => ({
  clerkMiddleware: () => (_: unknown, next: () => Promise<void>) => next(),
  getAuth: () => ({
    tokenType: "session_token",
    isAuthenticated: true,
    userId: signedIn.userId,
    // As Clerk's: true if it's less than that long ago.
    has: ({ reverification: r }: { reverification: { level: string; afterMinutes: number } }) =>
      r.level === "first_factor" && signedIn.minutes !== null && signedIn.minutes < r.afterMinutes,
  }),
}));
vi.mock("../src/utils/wait", () => ({ wait: () => Promise.resolve() }));
vi.mock("../src/services/seasonScraper", () => ({ scrapeAndStore: () => Promise.resolve({ fetchedAt: "", seasons: [] }), getCachedSeasons: vi.fn() }));
import type { AccountDeletionAnswer, AccountToDelete, DeleteAccountAnswer, DeletionsPause } from "@season-sprint/shared";
import { createTestD1 } from "./helpers/d1";
import { createTestLedger } from "./helpers/ledger";
import worker, { app } from "../src/index";
import type { LedgerOrder } from "../src/durable-objects/deletionLedger";
import { askLedger } from "../src/utils/deletionLedger";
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

/** Clerk's answers to "which of these exist?" and "who is this?". */
const clerkHasAllBut = (...gone: string[]) => {
  clerk.getUserList.mockReset().mockImplementation(({ userId }: { userId: string[] }) =>
    Promise.resolve({ data: userId.filter((id) => !gone.includes(id)).map((id) => ({ id })) }));
  if (gone.length) {
    clerk.getUser.mockImplementation((id: string) =>
      gone.includes(id) ? Promise.reject(Object.assign(new Error("Not Found"), { status: 404 })) : Promise.resolve({ emailAddresses: [] }));
  }
};

let d1: D1Database;
let ledger: ReturnType<typeof createTestLedger>;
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
const accounts = async () => (await d1.prepare('SELECT "clerkUserId" AS id FROM "User" ORDER BY 1').all()).results.map((u) => u.id);
const ONE_OF_EACH = { ApiKey: 1, BadgeSample: 1, Goal: 1, Record: 1, UserFlagOverride: 1 };
const NOTHING = { ApiKey: 0, BadgeSample: 0, Goal: 0, Record: 0, UserFlagOverride: 0 };

beforeEach(async () => {
  d1 = await createTestD1();
  ledger = createTestLedger();
  db = new DbService(d1);
  signedIn.userId = "boss";
  signedIn.minutes = 0;
  clerk.getUser.mockReset().mockRejectedValue(new Error("down"));
  clerk.deleteUser.mockReset().mockResolvedValue({});
  clerkHasAllBut();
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
    { D1: d1, USER_STREAM: ledger.namespace, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss" }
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
  expect(await answer(await remove(id, " Ann@Example.com "))).toEqual({ signIn: "deleted", data: "deleted", emailed: false });
  expect(clerk.deleteUser.mock.calls).toEqual([["ann"]]);
  expect(await rowsOf(ids.ann)).toEqual(NOTHING);
  expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
  const left = await d1.prepare('SELECT "clerkUserId" FROM "User"').all<{ clerkUserId: string }>();
  expect(left.results.map((u) => u.clerkUserId)).toEqual(["bob"]);
  expect(await requests()).toEqual(["bob"]);
});

it("deletes the sign-in of somebody who never saved anything", async () => {
  expect(await answer(await remove(await ask("carl"), "carl@example.com"))).toEqual({ signIn: "deleted", data: "missing", emailed: false });
  expect(clerk.deleteUser.mock.calls).toEqual([["carl"]]);
  expect(await requests()).toEqual([]);
});

it("writes it to the audit log, without the address", async () => {
  const id = await ask("ann");
  await remove(id);
  const line = logs.find((l) => l.includes("account.delete")) ?? "{}";
  expect(JSON.parse(line)).toMatchObject({ audit: true, actor: "boss", requestId: id, clerkUserId: "ann", signIn: "deleted", data: "deleted", emailed: false });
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
      { D1: d1, USER_STREAM: ledger.namespace, ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss", CLERK_SECRET_KEY: "x" }
    );
  const saveEverything = async () => [
    await as("POST", "/me/records", { date: "2026-12-02", winPoints: 9 }),
    await as("POST", "/me/records/bulk", { records: [{ date: "2026-12-03", winPoints: 9 }] }),
    await as("PUT", "/me/goals/ranked", { badge: "Gold 1" }),
    await as("POST", "/me/api-keys", { name: "k" }),
    await as("POST", "/me/deletion-requests", {}),
  ];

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
});

it("says that it's done when asked again because the answer got lost", async () => {
  const id = await ask("ann");
  await remove(id);
  expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "deleted", emailed: false });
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
    expect(await answer(await remove(id))).toEqual({ signIn: "failed", data: "kept", emailed: false });
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
    expect(await requests()).toEqual(["ann"]);
    expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "deleted", emailed: false });
  });

  it("doesn't wait forever for Clerk", async () => {
    const id = await ask("ann");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    clerk.deleteUser.mockReturnValueOnce(new Promise(() => undefined));
    const removing = remove(id);
    await vi.waitFor(() => { expect(clerk.deleteUser).toHaveBeenCalled(); });
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    expect(await answer(await removing)).toEqual({ signIn: "failed", data: "kept", emailed: false });
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
  });

  it("keeps the request if the data can't be deleted, and finishes on the next try", async () => {
    const id = await ask("ann");
    await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
    expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "failed", emailed: false });
    expect(await requests()).toEqual(["ann"]);
    expect(await rowsOf(ids.ann)).toEqual(ONE_OF_EACH);
    await d1.exec("DROP TRIGGER refuse");
    // Clerk doesn't know them any more
    clerk.deleteUser.mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }));
    expect(await answer(await remove(id))).toEqual({ signIn: "missing", data: "deleted", emailed: false });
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

describe("people deleting their own account", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const env: { ENVIRONMENT: "production"; ADMIN_CLERK_USER_IDS: string; CLERK_SECRET_KEY: string; RESEND_API_KEY?: string; HEALTHCHECKS_PING_KEY?: string } = { ENVIRONMENT: "production", ADMIN_CLERK_USER_IDS: "boss", CLERK_SECRET_KEY: "x" };
  const own = async (method: string, body?: object, headers = {}) =>
    app.fetch(
      new Request("https://api.example.test/me/account-deletion", {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: body && JSON.stringify(body),
      }),
      { ...env, D1: d1, USER_STREAM: ledger.namespace }
    );
  const date = async (res: Response) => {
    expect(res.status).toBe(200);
    return (await res.json<AccountDeletionAnswer>()).deleteAfter;
  };
  const start = (name = "ann") => {
    signedIn.userId = name;
    clerk.getUser.mockResolvedValue({ primaryEmailAddressId: "e", emailAddresses: [{ id: "e", emailAddress: `${name}@example.com` }] });
    return own("POST", { reason: "bye" });
  };
  const tellLedger = (order: LedgerOrder) => askLedger({ USER_STREAM: ledger.namespace } as Parameters<typeof askLedger>[0], order);
  /** Makes every waiting period end that long ago, in both records. */
  const endWait = async (msAgo = DAY / 4) => {
    const at = new Date(Date.now() - msAgo).toISOString();
    await d1.prepare(`UPDATE "DeletionRequest" SET "deleteAfter" = ? WHERE "deleteAfter" IS NOT NULL`).bind(at.replace("Z", "+00:00")).run();
    const { wanted } = (await tellLedger({ do: "read" })).ledger;
    for (const [userId, w] of Object.entries(wanted)) await tellLedger({ do: "want", userId, ...w, deleteAfter: at });
  };
  /** What the server does every 6 hours. */
  const runJob = async () => {
    const work: Promise<unknown>[] = [];
    const ctx = { waitUntil: (w: Promise<unknown>) => work.push(w) } as unknown as ExecutionContext;
    worker.scheduled({} as ScheduledEvent, { ...env, D1: d1, USER_STREAM: ledger.namespace } as unknown as Parameters<typeof worker.scheduled>[1], ctx);
    await Promise.all(work);
  };
  const audits = () => logs.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Record<string, unknown>);

  it("waits 7 days, and then deletes it and nobody else's", async () => {
    expect(await date(await start())).toBe(await date(await own("GET")));
    const at = Date.parse((await date(await own("GET"))) ?? "");
    expect(Math.abs(at - Date.now() - 7 * DAY)).toBeLessThan(60_000);
    signedIn.userId = "bob";
    expect(await date(await own("GET"))).toBeNull();

    await runJob();
    await expectUntouched();
    await endWait();
    await runJob();
    expect(clerk.deleteUser.mock.calls).toEqual([["ann"]]);
    expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
    expect(await requests()).toEqual([]);
    expect(audits().map((a) => [a.actor, a.action])).toEqual([["ann", "account.delete.schedule"], ["schedule", "account.delete"]]);
    expect(logs.join("\n")).not.toContain("@");
    // Their sign-in may work for another moment
    expect((await start()).status).toBe(401);
    expect(await requests()).toEqual([]);
  });

  it("can be cancelled, but not once the date has passed", async () => {
    await start();
    expect(await date(await own("DELETE"))).toBeNull();
    expect(await date(await own("DELETE"))).toBeNull(); // twice is fine
    expect(await date(await own("GET"))).toBeNull();
    await endWait();
    await runJob();
    await expectUntouched();

    await start();
    await endWait(1000);
    expect((await own("DELETE")).status).toBe(409);
    expect(await requests()).toEqual(["ann"]);
    await runJob(); // a moment later than the last chance to cancel
    await expectUntouched();
    await endWait();
    await runJob();
    expect(await rowsOf(ids.ann)).toEqual(NOTHING);
  });

  it("cancels nobody else's", async () => {
    await start("ann");
    await start("bob");
    expect(await date(await own("DELETE"))).toBeNull();
    expect(await requests()).toEqual(["ann"]);
  });

  it("keeps the first date when asked twice, also at once", async () => {
    const answers = await Promise.all([start(), start(), start()]);
    const dates = await Promise.all(answers.map(date));
    expect(new Set(dates).size).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await date(await start())).toBe(dates[0]);
    expect(await requests()).toEqual(["ann"]);
  });

  it("replaces requests an admin could act on sooner, but no others", async () => {
    await ask("ann");
    await ask("bob");
    await start();
    expect((await db.listDeletionRequests()).map((r) => [r.clerkUserId, !!r.deleteAfter]).sort()).toEqual([["ann", true], ["bob", false]]);
  });

  it("leaves requests without a date to an admin", async () => {
    await ask("ann");
    await d1.exec(`UPDATE "DeletionRequest" SET "createdAt" = '2020-01-01T00:00:00.000+00:00'`);
    await runJob();
    await expectUntouched();
    expect(await requests()).toEqual(["ann"]);
  });

  it("tries again if a step fails, and one that keeps failing doesn't stop others", async () => {
    await start("ann");
    await start("bob");
    await endWait();
    clerk.deleteUser.mockImplementation((id: string) => (id === "ann" ? Promise.reject(new Error("down")) : Promise.resolve({})));
    await runJob();
    expect([await rowsOf(ids.ann), await rowsOf(ids.bob)]).toEqual([ONE_OF_EACH, NOTHING]);
    expect(await requests()).toEqual(["ann"]);

    clerk.deleteUser.mockReset().mockResolvedValue({});
    await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
    await runJob();
    expect(await requests()).toEqual(["ann"]);
    await d1.exec("DROP TRIGGER refuse");
    clerk.deleteUser.mockRejectedValue(Object.assign(new Error("not found"), { status: 404 }));
    await runJob();
    expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    expect(await requests()).toEqual([]);
  });

  it("refuses admins, also ones who became it while waiting", async () => {
    expect((await start("boss")).status).toBe(409);
    await start("ann");
    await db.setUserAdmin(ids.ann, true);
    await endWait();
    await runJob();
    await expectUntouched();
    expect((await start("ann")).status).toBe(409);
    expect(await requests()).toEqual(["ann"]); // stays, for an admin to see
  });

  it("has to know that it's them, but not to cancel it", async () => {
    for (const minutes of [10, 600, null]) {
      signedIn.minutes = minutes;
      expect((await start()).status).toBe(403);
    }
    expect(await requests()).toEqual([]);
    signedIn.minutes = 9;
    expect(await date(await start())).not.toBeNull();
    signedIn.minutes = 600;
    expect(await date(await own("DELETE"))).toBeNull();
    expect(await requests()).toEqual([]);
  });

  it("wants a session, not an API key", async () => {
    const key = "sk_test";
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))), (b) => b.toString(16).padStart(2, "0")).join("");
    await d1.prepare(`UPDATE "ApiKey" SET "keyHash" = ? WHERE "id" = 'k-ann'`).bind(hash).run();
    for (const method of ["GET", "DELETE"]) expect((await own(method, undefined, { Authorization: key })).status).toBe(403);
    expect((await own("POST", {}, { Authorization: key })).status).toBe(403);
    expect(await requests()).toEqual([]);
  });

  it("an admin can't delete or dismiss it while they can still cancel, but can if it's stuck", async () => {
    await start();
    const [{ id }] = await db.listDeletionRequests();
    signedIn.userId = "boss";
    expect((await remove(id)).status).toBe(409);
    expect(await (await call("DELETE", id)).json()).toEqual({ dismissed: false });
    await expectUntouched();
    await endWait();
    expect(await answer(await remove(id))).toEqual({ signIn: "deleted", data: "deleted", emailed: false });
  });

  it("forgets a deleted account's ID after a day, and not sooner", async () => {
    const left = async () => (await d1.prepare('SELECT "clerkUserId" AS id FROM "DeletedAccount" ORDER BY 1').all()).results.map((r) => r.id);
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString().replace("Z", "+00:00");
    await d1.prepare(`INSERT INTO "DeletedAccount" ("clerkUserId", "requestId", "deletedAt") VALUES ('old', 'r1', ?), ('recent', 'r2', ?)`)
      .bind(hoursAgo(25), hoursAgo(23)).run();
    await runJob();
    expect(await left()).toEqual(["recent"]);
  });

  describe("when the database is restored", () => {
    const TABLES = ["User", "Record", "Goal", "ApiKey", "FeatureFlag", "UserFlagOverride", "BadgeSample", "DeletionRequest", "DeletedAccount", "DeletionGuard"];
    /** Remembers the whole database. The answer puts it back as it was. */
    const restorePoint = async () => {
      const saved: [string, Record<string, unknown>[]][] = [];
      for (const t of TABLES) saved.push([t, (await d1.prepare(`SELECT * FROM "${t}"`).all()).results]);
      return async () => {
        await d1.batch([
          ...[...TABLES].reverse().map((t) => d1.prepare(`DELETE FROM "${t}"`)),
          ...saved.flatMap(([t, rows]) => rows.map((row) => {
            const columns = Object.keys(row);
            return d1.prepare(`INSERT INTO "${t}" (${columns.map((c) => `"${c}"`).join()}) VALUES (${columns.map(() => "?").join()})`).bind(...Object.values(row));
          })),
        ]);
      };
    };
    const admin = (path = "", method = "GET", as = "boss") => {
      signedIn.userId = as;
      return app.fetch(new Request(`https://api.example.test/admin/deletions-pause${path}`, { method }), { ...env, D1: d1, USER_STREAM: ledger.namespace });
    };
    const pause = async () => await (await admin()).json<DeletionsPause>();
    const clerkHas = (...names: string[]) => clerk.getUser.mockImplementation((id: string) =>
      names.includes(id) ? Promise.resolve({ primaryEmailAddressId: "e", emailAddresses: [{ id: "e", emailAddress: `${id}@example.com` }] })
        : Promise.reject(Object.assign(new Error("Not Found"), { status: 404 })));
    const cancel = async (name: string) => { signedIn.userId = name; expect(await date(await own("DELETE"))).toBeNull(); };

    it("never deletes somebody who changed their mind", async () => {
      await runJob();
      await start("ann");
      const restore = await restorePoint();
      await cancel("ann");
      await restore();
      expect(await requests()).toEqual(["ann"]);
      signedIn.userId = "ann";
      expect(await date(await own("GET"))).toBeNull(); // the app doesn't say it's back
      await endWait();
      await runJob();
      await runJob();
      await expectUntouched();

      clerkHas("ann", "bob");
      expect(await pause()).toMatchObject({ pausedAt: expect.any(String) as string, cameBack: [{ email: "ann@example.com", hasSignIn: true }], lost: [] });
      expect((await admin("/resume", "POST")).status).toBe(200);
      expect(await pause()).toEqual({ pausedAt: null, cameBack: [], lost: [] });
      expect(await requests()).toEqual([]);
      await runJob();
      await expectUntouched();
    });

    it("gives somebody who changed their mind the full wait if they ask again", async () => {
      await runJob();
      await start("ann");
      const restore = await restorePoint();
      await cancel("ann");
      await restore();
      await d1.exec(`UPDATE "DeletionRequest" SET "createdAt" = '2026-01-01T00:00:00.000+00:00', "deleteAfter" = '2026-01-08T00:00:00.000+00:00'`);
      expect(Date.parse((await date(await start("ann"))) ?? "") - Date.now()).toBeGreaterThan(6.9 * DAY);
    });

    it("stops all deletions, also an admin's, until they're resumed", async () => {
      await runJob();
      await start("bob");
      await endWait();
      const restore = await restorePoint();
      clerk.deleteUser.mockRejectedValueOnce(new Error("down"));
      await runJob(); // counted, but Bob stays
      clerk.deleteUser.mockClear();
      await restore();
      const id = await ask("ann");
      signedIn.userId = "boss";
      expect((await remove(id)).status).toBe(409);
      await runJob();
      expect(clerk.deleteUser).not.toHaveBeenCalled();
      expect(audits().filter((a) => a.action === "deletions.pause")).toHaveLength(1);

      // Bob's date has passed, but nothing is being deleted, so there's still time
      signedIn.userId = "bob";
      expect(await (await own("GET")).json()).toMatchObject({ paused: true });
      await cancel("bob");
      expect((await admin("/resume", "POST")).status).toBe(200);
      expect(await answer(await remove(id))).toMatchObject({ data: "deleted" });
      await runJob();
      expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
    });

    it("puts back requests that were lost, with a day to cancel", async () => {
      await runJob();
      const restore = await restorePoint();
      await start("ann");
      await endWait();
      await restore();
      await runJob();
      clerkHas("ann", "bob");
      expect((await pause()).lost).toMatchObject([{ email: "ann@example.com" }]);
      await admin("/resume", "POST");
      signedIn.userId = "ann";
      expect(Date.parse((await date(await own("GET"))) ?? "") - Date.now()).toBeGreaterThan(0.99 * DAY);
      await runJob();
      await expectUntouched();
      await endWait();
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    });

    it("deletes again who was deleted, but resumes only if Clerk says so", async () => {
      await runJob();
      await start("ann");
      await endWait();
      const restore = await restorePoint();
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
      await restore();
      clerk.getUser.mockRejectedValue(new Error("down"));
      expect((await pause()).cameBack).toMatchObject([{ hasSignIn: null }]);
      expect((await admin("/resume", "POST")).status).toBe(503);
      expect((await pause()).pausedAt).not.toBeNull();
      expect(await requests()).toEqual(["ann"]);

      clerkHas("bob");
      expect((await pause()).cameBack).toMatchObject([{ hasSignIn: false }]);
      expect((await admin("/resume", "POST")).status).toBe(200);
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
      expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
    });

    it("notices a moment from before runs were counted", async () => {
      await runJob();
      await d1.exec(`DROP TABLE "DeletionGuard"`);
      await runJob();
      expect((await pause()).pausedAt).not.toBeNull();
    });

    it("deletes nothing while the ledger can't be reached, and nobody is told that it's cancelled", async () => {
      await start("ann");
      await endWait();
      ledger.down = true;
      await runJob();
      await expectUntouched();
      signedIn.userId = "ann";
      expect((await own("DELETE")).status).toBe(500);
      ledger.down = false;
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    });

    it("takes over what was waiting before there was a ledger", async () => {
      await start("ann");
      await tellLedger({ do: "forget", userId: "ann" });
      signedIn.userId = "ann";
      expect(await date(await own("GET"))).not.toBeNull();
      await runJob();
      expect(Object.keys((await tellLedger({ do: "read" })).ledger.wanted)).toEqual(["ann"]);
      await endWait();
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
    });

    it("isn't suspected when the ledger wasn't told of a deletion", async () => {
      await runJob();
      await start("ann");
      const { wanted } = (await tellLedger({ do: "read" })).ledger;
      await endWait();
      await runJob();
      await tellLedger({ do: "want", userId: "ann", ...wanted.ann });
      await runJob();
      expect((await tellLedger({ do: "read" })).ledger).toMatchObject({ pausedAt: null, wanted: {} });
    });

    it("tells the owner once a day, without saying who", async () => {
      const send = vi.fn<(url: string, init: { body: string }) => Promise<Response>>(() => Promise.resolve(Response.json({})));
      vi.stubGlobal("fetch", send);
      await runJob();
      await start("ann");
      const restore = await restorePoint();
      await cancel("ann");
      await restore();
      env.RESEND_API_KEY = "re_test";
      try {
        send.mockResolvedValueOnce(new Response("", { status: 422 }));
        await runJob(); // refused, so the next run tries again
        await runJob();
        await runJob();
        expect(send).toHaveBeenCalledTimes(2);
        await tellLedger({ do: "mailed", day: "2026-01-01" });
        await runJob();
        expect(send).toHaveBeenCalledTimes(3);
        const mail = JSON.parse(send.mock.calls[2][1].body) as { to: string; subject: string; text: string; html: string };
        expect(mail).toMatchObject({ to: "larthur.creations@gmail.com", subject: expect.stringMatching(/^IMPORTANT: /) as string });
        expect(mail.text).toContain("cancelled or done: 1. Requests that were lost: 0.");
        expect(mail.text).not.toContain("ann");
        expect(mail.html).toContain('<a href="https://app.seasonsprint.com/admin?tab=deletions">');
      } finally {
        vi.unstubAllGlobals();
        delete env.RESEND_API_KEY;
      }
    });

    it("is for admins to resume", async () => {
      expect((await admin("", "GET", "bob")).status).toBe(403);
      expect((await admin("/resume", "POST", "bob")).status).toBe(403);
    });
  });

  describe("accounts whose sign-in is gone, as after restoring the database", () => {
    const admin = (path: string, method = "GET", as = "boss") => {
      signedIn.userId = as;
      return app.fetch(new Request(`https://api.example.test/admin/gone-accounts${path}`, { method }), { ...env, D1: d1, USER_STREAM: ledger.namespace });
    };

    it("are deleted, and nobody else's", async () => {
      clerkHasAllBut("ann");
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
      expect(await rowsOf(ids.bob)).toEqual(ONE_OF_EACH);
      expect(await accounts()).toEqual(["bob"]);
      expect(clerk.deleteUser).not.toHaveBeenCalled();
    });

    it.each([
      ["Clerk is down", () => { clerk.getUserList.mockRejectedValue(new Error("down")); }],
      ["Clerk knows nobody, as with a wrong key", () => { clerkHasAllBut("ann", "bob"); }],
      ["Clerk then finds the account", () => { clerk.getUser.mockResolvedValue({}); }],
      ["Clerk then fails", () => { clerk.getUser.mockRejectedValue(Object.assign(new Error("busy"), { status: 429 })); }],
    ])("are kept when %s", async (_, change) => {
      clerkHasAllBut("ann");
      change();
      await runJob();
      expect(await accounts()).toEqual(["ann", "bob"]);
    });

    it("are kept when they're an admin's", async () => {
      clerkHasAllBut("ann");
      await d1.exec(`UPDATE "User" SET "isAdmin" = 1 WHERE "clerkUserId" = 'ann'`);
      await runJob();
      expect(await accounts()).toEqual(["ann", "bob"]);
      expect((await admin(`/${ids.ann}/delete`, "POST")).status).toBe(409);
    });

    it("are kept while deletions are paused", async () => {
      await runJob();
      clerkHasAllBut("ann");
      await tellLedger({ do: "pause" });
      await runJob();
      expect((await admin(`/${ids.ann}/delete`, "POST")).status).toBe(409);
      expect(await accounts()).toEqual(["ann", "bob"]);
      await db.setGuardRuns(9);
      await tellLedger({ do: "resume", runs: 9 });
      await runJob();
      expect(await accounts()).toEqual(["bob"]);
    });

    it("are left to their deletion request if there is one, which ends with an email", async () => {
      await start("ann");
      await endWait();
      await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
      clerkHasAllBut("ann");
      await runJob(); // the sign-in is deleted, the data isn't
      await d1.exec("DROP TRIGGER refuse");
      expect(await (await admin("")).json()).toEqual([]);
      expect(await requests()).toEqual(["ann"]);
      await runJob();
      expect(await accounts()).toEqual(["bob"]);
      expect(audits().filter((a) => a.action === "account.delete").map((a) => a.data)).toEqual(["failed", "deleted"]);
      expect(audits().filter((a) => a.action === "account.deleteGone")).toEqual([]);
    });

    it("don't hold up each other when one fails", async () => {
      await makeAccount("carl");
      clerkHasAllBut("ann", "bob");
      await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" WHEN OLD."clerkUserId" = 'ann' BEGIN SELECT RAISE(ABORT, 'no'); END`);
      await runJob();
      expect(await accounts()).toEqual(["ann", "carl"]);
    });

    it("are reported to the owner every day if there are more than 3, without saying who", async () => {
      const send = vi.fn<(url: string, init: { headers: Record<string, string>; body: string }) => Promise<Response>>(() => Promise.resolve(Response.json({})));
      vi.stubGlobal("fetch", send);
      env.RESEND_API_KEY = "re_test";
      try {
        const gone = ["ann", "carl", "dora", "eve"];
        for (const name of gone.slice(1)) await makeAccount(name);
        clerkHasAllBut(...gone);
        await runJob();
        const [, { headers, body }] = send.mock.calls[0];
        expect(headers["Idempotency-Key"]).toBe(`gone-${new Date().toISOString().slice(0, 10)}-4`);
        expect(JSON.parse(body)).toMatchObject({ to: "larthur.creations@gmail.com", subject: expect.stringContaining("4 accounts") as string });
        expect(body).not.toContain("ann@");
      } finally {
        vi.unstubAllGlobals();
        delete env.RESEND_API_KEY;
      }
    });

    it("wait for an admin if there are more than 3", async () => {
      const gone = ["ann", "carl", "dora", "eve"];
      for (const name of gone.slice(1)) await makeAccount(name);
      clerkHasAllBut(...gone);
      await runJob();
      expect(await accounts()).toEqual(["ann", "bob", "carl", "dora", "eve"]);
      expect(logs.join("\n")).toContain('"refused":"too many","count":4');

      const listed: { id: string; email: string; scores: number }[] = await (await admin("")).json();
      expect(listed.map((a) => a.email).sort()).toEqual(gone.map((name) => `${name}@example.com`));
      expect(JSON.stringify(listed)).not.toContain("clerkUserId");
      expect(await (await admin(`/${ids.eve}/delete`, "POST")).json()).toEqual({ deleted: true });
      expect(await (await admin(`/${ids.bob}/delete`, "POST")).json()).toEqual({ deleted: false }); // can sign in
      expect(await accounts()).toEqual(["ann", "bob", "carl", "dora"]);
      await runJob(); // 3 left
      expect(await accounts()).toEqual(["bob"]);
    });

    it("are for admins only", async () => {
      expect((await admin("", "GET", "bob")).status).toBe(403);
      expect((await admin(`/${ids.ann}/delete`, "POST", "bob")).status).toBe(403);
    });
  });

  describe("Healthchecks.io", () => {
    const send = vi.fn<(url: string) => Promise<Response>>();
    /** Whether a run of the job says that the deletions work. */
    const saysItWorks = async () => {
      send.mockClear();
      await runJob();
      return send.mock.calls.some(([url]) => url.endsWith("/account-deletions"));
    };
    beforeEach(() => {
      send.mockImplementation(() => Promise.resolve(new Response("OK")));
      vi.stubGlobal("fetch", send);
      env.HEALTHCHECKS_PING_KEY = "key";
      return () => {
        vi.unstubAllGlobals();
        delete env.HEALTHCHECKS_PING_KEY;
      };
    });

    it("is told when nothing is due and when all that was due is gone, without saying who", async () => {
      await start("ann");
      expect(await saysItWorks()).toBe(true);
      await endWait();
      expect(await saysItWorks()).toBe(true);
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
      expect(JSON.stringify(send.mock.calls)).not.toContain("ann");
    });

    it("isn't told while a deletion fails, at Clerk or here, also if another one works", async () => {
      await start("ann");
      await start("bob");
      await endWait();
      clerk.deleteUser.mockImplementation((id: string) => (id === "ann" ? Promise.reject(new Error("down")) : Promise.resolve({})));
      expect(await saysItWorks()).toBe(false);
      expect(await rowsOf(ids.bob)).toEqual(NOTHING);
      clerk.deleteUser.mockReset().mockResolvedValue({});
      await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
      expect(await saysItWorks()).toBe(false);
      await d1.exec("DROP TRIGGER refuse");
      expect(await saysItWorks()).toBe(true);
    });

    it("isn't told while one is refused, as somebody became an admin", async () => {
      await start("ann");
      await db.setUserAdmin(ids.ann, true);
      await endWait();
      expect(await saysItWorks()).toBe(false);
    });

    it("isn't told while the two records don't agree, or one can't be reached", async () => {
      await start("ann");
      expect(await saysItWorks()).toBe(true);
      ledger.down = true;
      expect(await saysItWorks()).toBe(false);
      ledger.down = false;
      await tellLedger({ do: "forget", userId: "ann" });
      expect(await saysItWorks()).toBe(false); // paused
    });

    it("isn't told when the due ones can't be looked up, but the rest still runs", async () => {
      vi.spyOn(DbService.prototype, "dueDeletions").mockRejectedValue(new Error("down"));
      clerkHasAllBut("ann");
      expect(await saysItWorks()).toBe(false);
      expect(await accounts()).toEqual(["bob"]);
    });

    it("isn't told while accounts without a sign-in can't be deleted, or Clerk can't be asked", async () => {
      clerk.getUserList.mockRejectedValue(new Error("down"));
      expect(await saysItWorks()).toBe(false);
      clerkHasAllBut("ann");
      await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
      expect(await saysItWorks()).toBe(false);
      await d1.exec("DROP TRIGGER refuse");
      for (const name of ["carl", "dora", "eve"]) await makeAccount(name);
      clerkHasAllBut("ann", "carl", "dora", "eve"); // too many: they wait for an admin
      expect(await saysItWorks()).toBe(false);
    });
  });

  describe("emails", () => {
    const send = vi.fn<(url: string, init: { headers: Record<string, string>; body: string }) => Promise<Response>>();
    const sent = () => send.mock.calls.map(([, { headers, body }]) => ({ key: headers["Idempotency-Key"], ...(JSON.parse(body) as { to: string; subject: string; from: string; text: string; html: string; reply_to: string }) }));
    beforeEach(() => {
      send.mockReset().mockImplementation(() => Promise.resolve(Response.json({ id: "1" })));
      vi.stubGlobal("fetch", send);
      env.RESEND_API_KEY = "re_test";
      return () => {
        vi.unstubAllGlobals();
        delete env.RESEND_API_KEY;
      };
    });

    it("go to the account's address when it's scheduled and when it's gone, once each", async () => {
      const at = new Date((await date(await start())) ?? "");
      await start(); // asked again
      const [{ id }] = await db.listDeletionRequests();
      expect(sent()).toMatchObject([{ to: "ann@example.com", key: `scheduled-${id}`, from: "Season Sprint <account@mail.seasonsprint.com>", reply_to: "larthur.creations@gmail.com" }]);
      expect(sent()[0].text).toContain(at.toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }));
      expect(sent()[0].html).toContain('<a href="https://app.seasonsprint.com/delete-account">');
      const [url, { headers }] = send.mock.calls[0];
      expect([url, headers.Authorization, !!headers["User-Agent"]]).toEqual(["https://api.resend.com/emails", "Bearer re_test", true]);

      await runJob();
      expect(send).toHaveBeenCalledTimes(1);
      await endWait();
      await runJob();
      await runJob();
      expect(sent().slice(1)).toMatchObject([{ to: "ann@example.com", key: `deleted-${id}`, subject: expect.stringMatching(/is deleted/) as string }]);
      expect(logs.join("\n")).not.toContain("@");
    });

    it("never say that it's gone while it isn't", async () => {
      await start();
      await endWait();
      clerk.deleteUser.mockRejectedValueOnce(new Error("down"));
      await runJob();
      await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "User" BEGIN SELECT RAISE(ABORT, 'no'); END`);
      await runJob();
      expect(send).toHaveBeenCalledTimes(1); // only that it's scheduled
    });

    it.each([
      ["refuses", () => Promise.resolve(Response.json({ message: "bad address ann@example.com" }, { status: 422 })), 1],
      ["is busy", () => Promise.resolve(new Response("", { status: 429 })), 2],
      ["can't be reached", () => Promise.reject(new Error("offline")), 2],
    ])("don't hold up the deletion when Resend %s", async (_, answer, tries) => {
      send.mockImplementation(answer);
      expect(await date(await start())).not.toBeNull();
      await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(tries); });
      await endWait();
      await runJob();
      expect(await rowsOf(ids.ann)).toEqual(NOTHING);
      expect(await requests()).toEqual([]);
      expect(send).toHaveBeenCalledTimes(2 * tries);
      expect(logs.join("\n")).toContain("wasn't sent");
      expect(logs.join("\n")).not.toContain("@");
    });

    it("aren't sent without a key or a real address", async () => {
      delete env.RESEND_API_KEY;
      await start();
      env.RESEND_API_KEY = "re_test";
      signedIn.userId = "carl";
      clerk.getUser.mockRejectedValue(new Error("down"));
      expect(await date(await own("POST", {}))).not.toBeNull();
      expect(send).not.toHaveBeenCalled();
    });

    it("tell the admin whether they were told", async () => {
      const id = await ask("ann");
      signedIn.userId = "boss";
      const res = await app.fetch(
        new Request(`https://api.example.test/admin/deletion-requests/${id}/delete-account`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "ann@example.com" }),
        }),
        { ...env, D1: d1, USER_STREAM: ledger.namespace }
      );
      expect(await res.json()).toEqual({ signIn: "deleted", data: "deleted", emailed: true });
    });
  });
});
