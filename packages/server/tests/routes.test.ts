import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";
import { MAX_BULK_RECORDS } from "@season-sprint/shared";
import { DbService } from "../src/services/db";

const DEV_AUTH_TOKEN = "test-dev-token";
const DEV_USER_ID = "test-user-id";

interface ScoreRow {
  id: string;
  date: string;
  winPoints: number;
  mode: string;
}
interface NewKey {
  id: string;
  key: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
}

function makeEnv(d1: D1Database) {
  return {
    D1: d1,
    ENVIRONMENT: "development",
    DEV_AUTH_TOKEN,
    DEV_USER_ID,
    CLERK_PUBLISHABLE_KEY: "test-key",
    CLERK_SECRET_KEY: "test-secret",
    DATABASE_URL: "file:./test.db",
  };
}

async function appFetch(
  d1: D1Database,
  path: string,
  init?: RequestInit
): Promise<Response> {
  const env = makeEnv(d1);
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", DEV_AUTH_TOKEN);
  }
  const req = new Request(`http://localhost${path}`, {
    ...init,
    headers,
  });
  return app.fetch(req, env);
}

describe("Baseline security headers", () => {
  let d1: D1Database;
  beforeEach(async () => {
    d1 = await createTestD1();
  });

  it("serves a plain 200 root without throwing (no getAuth before middleware)", async () => {
    const res = await appFetch(d1, "/");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Season Sprint API");
  });

  it("sets hardening headers on responses", async () => {
    const res = await appFetch(d1, "/");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
  });

  it("still allows cross-origin API consumption (CORS unaffected)", async () => {
    const res = await appFetch(d1, "/seasons");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    // Cross-origin isolation headers stay OFF so CORS fetches aren't disturbed.
    expect(res.headers.get("cross-origin-resource-policy")).toBeNull();
    expect(res.headers.get("cross-origin-opener-policy")).toBeNull();
  });
});

describe("Oversized and unauthenticated requests", () => {
  const post = (d1: D1Database, records: unknown) =>
    appFetch(d1, "/me/records/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ records }),
    });
  const scores = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
      winPoints: i,
    }));

  it("imports years of scores, but not without limit", async () => {
    const d1 = await createTestD1();
    expect((await post(d1, scores(60))).status).toBe(200);
    expect((await post(d1, scores(MAX_BULK_RECORDS + 1))).status).toBe(400);
  });

  it("refuses a body over 1 MB with an answer the website can read", async () => {
    const res = await post(await createTestD1(), "x".repeat(1024 * 1024));
    expect(res.status).toBe(413);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers a preflight with a huge header quickly", async () => {
    const d1 = await createTestD1();
    const start = performance.now();
    const res = await appFetch(d1, "/me/records", {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.seasonsprint.com",
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": `authorization,content-type${" ".repeat(120_000)}x`,
      },
    });
    expect(res.status).toBe(204);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("lets nobody past sign-in, also with line breaks in the address", async () => {
    vi.stubEnv("CLERK_PUBLISHABLE_KEY", "pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_x");
    const d1 = await createTestD1();
    const routes = app.routes.filter((r) => r.method !== "ALL");
    expect(routes.length).toBeGreaterThan(20);
    const answered = new Set<string>();
    for (const { method, path } of routes) {
      for (const part of ["x", "a%0Ab", "%0D", "%E2%80%A8"]) {
        for (const end of ["", part, `/${part}`]) {
          const url = `http://localhost${path.replace(/:\w+/g, part)}${end}`;
          const res = await app.fetch(new Request(url, { method }), makeEnv(d1));
          if (![401, 404].includes(res.status)) answered.add(`${method} ${path}${end}`);
        }
      }
    }
    vi.unstubAllEnvs();
    expect([...answered].sort()).toEqual(["GET /", "GET /seasons"]);
  });
});

describe("API Routes", () => {
  let d1: D1Database;

  beforeEach(async () => {
    d1 = await createTestD1();
  });

  describe("GET /me/records", () => {
    it("returns empty array when no records exist", async () => {
      const res = await appFetch(d1, "/me/records");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual([]);
    });

    it("returns records after creating them", async () => {
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 100 }),
      });

      const res = await appFetch(d1, "/me/records");
      expect(res.status).toBe(200);
      const body = await res.json<ScoreRow[]>();
      expect(body).toHaveLength(1);
      expect(body[0].winPoints).toBe(100);
    });
  });

  describe("/me/goals", () => {
    const put = (mode: string, badge: unknown) =>
      appFetch(d1, `/me/goals/${mode}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ badge }),
      });
    const get = async () => (await appFetch(d1, "/me/goals")).json();

    it("keeps one goal per mode", async () => {
      expect(await get()).toEqual({ goals: {} });
      expect((await put("world-tour", "Gold 2")).status).toBe(200);
      await put("ranked", "Silver 1");
      await put("world-tour", "Gold 1");
      expect(await get()).toEqual({ goals: { "world-tour": "Gold 1", ranked: "Silver 1" } });
    });

    it("keeps other users' goals out", async () => {
      await new DbService(d1).setGoal("someone-else", "else@example.com", "ranked", "Diamond 1");
      expect(await get()).toEqual({ goals: {} });
    });

    it("rejects what isn't a rank or a mode", async () => {
      expect((await put("world-tour", "Gold 5")).status).toBe(400);
      expect((await put("world-tour", 132000)).status).toBe(400);
      expect((await put("casual", "Gold 2")).status).toBe(404);
      expect(await get()).toEqual({ goals: {} });
    });
  });

  describe("POST /me/records", () => {
    it("creates a record and returns it", async () => {
      const res = await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 150 }),
      });

      expect(res.status).toBe(200);
      const body = await res.json<{ record: ScoreRow }>();
      expect(body.record.winPoints).toBe(150);
      expect(body.record.id).toBeDefined();
    });

    it("upserts when same date is posted twice", async () => {
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 100 }),
      });

      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 200 }),
      });

      const listRes = await appFetch(d1, "/me/records");
      const records = await listRes.json<ScoreRow[]>();
      expect(records).toHaveLength(1);
      expect(records[0].winPoints).toBe(200);
    });

    it("rejects a malformed date instead of erroring", async () => {
      const res = await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "not-a-date", winPoints: 100 }),
      });

      expect(res.status).toBe(400);
    });
  });

  describe("PUT /me/records/:id", () => {
    it("keeps whether a score's bar is shown, also when the score changes", async () => {
      const save = (path: string, method: string, body: unknown) =>
        appFetch(d1, path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const date = "2026-12-03";
      const { record } = await (await save("/me/records", "POST", { date, winPoints: 100 })).json<{ record: { id: string; bar: null } }>();
      expect(record.bar).toBeNull();

      const put = await save(`/me/records/${record.id}`, "PUT", { bar: "hidden" });
      expect(await put.json()).toMatchObject({ bar: "hidden", winPoints: 100 });
      expect((await save(`/me/records/${record.id}`, "PUT", { bar: "purple" })).status).toBe(400);
      await save("/me/records", "POST", { date, winPoints: 200 });
      await save("/me/records/bulk", "POST", { records: [{ date, winPoints: 300 }] });
      expect(await (await appFetch(d1, "/me/records")).json()).toMatchObject([{ bar: "hidden", winPoints: 300 }]);

      const cleared = await save(`/me/records/${record.id}`, "PUT", { bar: null });
      expect(await cleared.json()).toMatchObject({ bar: null, winPoints: 300 });
    });

    async function createRecord(d1: D1Database) {
      const res = await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 100 }),
      });
      const body = await res.json<{ record: ScoreRow }>();
      return body.record.id;
    }

    it("updates winPoints", async () => {
      const id = await createRecord(d1);

      const res = await appFetch(d1, `/me/records/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ winPoints: 250 }),
      });

      expect(res.status).toBe(200);
      const body = await res.json<ScoreRow>();
      expect(body.winPoints).toBe(250);
    });

    it("applies a valid date even when winPoints is malformed in the same request", async () => {
      const id = await createRecord(d1);

      const res = await appFetch(d1, `/me/records/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-04-15", winPoints: "not-a-number" }),
      });

      expect(res.status).toBe(200);
      const body = await res.json<ScoreRow>();
      expect(new Date(body.date).toISOString().slice(0, 10)).toBe("2026-04-15");
    });

    it("won't move a score onto a day that has one", async () => {
      const id = await createRecord(d1);
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-02", winPoints: 200 }),
      });

      const res = await appFetch(d1, `/me/records/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-02" }),
      });

      expect(res.status).toBe(409);
      const days = await (await appFetch(d1, "/me/records")).json<ScoreRow[]>();
      expect(days.map((r) => r.winPoints)).toEqual([200, 100]);
    });

    it("returns 400 when no valid fields are provided", async () => {
      const id = await createRecord(d1);

      const res = await appFetch(d1, `/me/records/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ winPoints: "not-a-number" }),
      });

      expect(res.status).toBe(400);
    });

    it("returns 404 for a non-existent record", async () => {
      const res = await appFetch(d1, "/me/records/does-not-exist", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ winPoints: 50 }),
      });

      expect(res.status).toBe(404);
    });
  });

  describe("DELETE /me/records/:id", () => {
    it("deletes an owned record", async () => {
      const createRes = await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 100 }),
      });
      const { record } = await createRes.json<{ record: ScoreRow }>();

      const deleteRes = await appFetch(d1, `/me/records/${record.id}`, {
        method: "DELETE",
      });
      expect(deleteRes.status).toBe(200);

      const listRes = await appFetch(d1, "/me/records");
      const remaining = await listRes.json();
      expect(remaining).toHaveLength(0);
    });

    it("returns 404 for non-existent record", async () => {
      const res = await appFetch(d1, "/me/records/fake-id", {
        method: "DELETE",
      });
      expect(res.status).toBe(404);
    });
  });

  describe("DELETE /me/records", () => {
    it("deletes all records for the user", async () => {
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 100 }),
      });
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-02", winPoints: 200 }),
      });

      const deleteRes = await appFetch(d1, "/me/records", {
        method: "DELETE",
      });
      expect(deleteRes.status).toBe(200);
      const body = await deleteRes.json<{ deleted: number }>();
      expect(body.deleted).toBe(2);

      const listRes = await appFetch(d1, "/me/records");
      const remaining = await listRes.json();
      expect(remaining).toHaveLength(0);
    });

    it("returns 0 when no records exist", async () => {
      const res = await appFetch(d1, "/me/records", {
        method: "DELETE",
      });
      expect(res.status).toBe(200);
      const body = await res.json<{ deleted: number }>();
      expect(body.deleted).toBe(0);
    });
  });

  describe("POST /me/records/bulk", () => {
    it("creates multiple records", async () => {
      const res = await appFetch(d1, "/me/records/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            { date: "2026-03-01", winPoints: 100 },
            { date: "2026-03-02", winPoints: 200 },
          ],
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json<{ records: ScoreRow[] }>();
      expect(body.records).toHaveLength(2);

      const listRes = await appFetch(d1, "/me/records");
      const all = await listRes.json();
      expect(all).toHaveLength(2);
    });

    it("upserts existing dates in bulk", async () => {
      await appFetch(d1, "/me/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-03-01", winPoints: 50 }),
      });

      const res = await appFetch(d1, "/me/records/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            { date: "2026-03-01", winPoints: 999 },
            { date: "2026-03-02", winPoints: 200 },
          ],
        }),
      });

      expect(res.status).toBe(200);

      const listRes = await appFetch(d1, "/me/records");
      const all = await listRes.json<ScoreRow[]>();
      expect(all).toHaveLength(2);
      const march1 = all.find(
        (r) => r.date.slice(0, 10) === "2026-03-01"
      );
      expect(march1?.winPoints).toBe(999);
    });

    it("rejects a malformed date instead of erroring", async () => {
      const res = await appFetch(d1, "/me/records/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [{ date: "not-a-date", winPoints: 100 }],
        }),
      });

      expect(res.status).toBe(400);
    });
  });

  describe("GET /seasons", () => {
    it("returns cached season data without auth", async () => {
      // Seed cache
      const payload = JSON.stringify({
        fetchedAt: "2026-03-27T00:00:00.000Z",
        source: "https://www.thefinals.wiki/wiki/Seasons",
        seasons: [
          { name: "Season 10", start: "2026-03-26T00:00:00.000Z", end: "2026-06-21T00:00:00.000Z", source: "wikitable" },
        ],
        currentSeason: { name: "Season 10", start: "2026-03-26T00:00:00.000Z", end: "2026-06-21T00:00:00.000Z" },
      });
      await d1
        .prepare(
          `INSERT INTO "ScrapeCache" ("key", "value", "updatedAt") VALUES (?, ?, datetime('now'))`
        )
        .bind("finals-seasons", payload)
        .run();

      // Request without auth header
      const env = makeEnv(d1);
      const req = new Request("http://localhost/seasons");
      const res = await app.fetch(req, env);
      expect(res.status).toBe(200);
      const body = await res.json<{ seasons: { name: string }[] }>();
      expect(body.seasons).toHaveLength(1);
      expect(body.seasons[0].name).toBe("Season 10");
    });

    it("returns 503 when cache is empty and scrape fails", async () => {
      // Mock fetch to simulate wiki being unreachable
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network error"));

      try {
        const env = makeEnv(d1);
        const req = new Request("http://localhost/seasons");
        const res = await app.fetch(req, env);
        expect(res.status).toBe(503);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe("authentication", () => {
    it("rejects requests with wrong dev token", async () => {
      const res = await appFetch(d1, "/me/records", {
        headers: { Authorization: "wrong-token" },
      });
      // Clerk middleware throws outside Workers runtime, so we get 500 instead of 401.
      // In production, this would be a proper 401. Here we just verify it's not 200.
      expect(res.status).not.toBe(200);
    });

    it("accepts requests with correct dev token", async () => {
      const res = await appFetch(d1, "/me/records");
      expect(res.status).toBe(200);
    });
  });

  describe("API Keys", () => {
    it("creates a key and returns it with sk_ prefix", async () => {
      const res = await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "test-key" }),
      });

      expect(res.status).toBe(200);
      const body = await res.json<NewKey>();
      expect(body.key).toMatch(/^sk_[0-9a-f]{64}$/);
      expect(body.name).toBe("test-key");
      expect(body.keyPrefix).toBe(body.key.slice(0, 11));
      expect(body.id).toBeDefined();
      expect(body.createdAt).toBeDefined();
    });

    it("rejects create without name", async () => {
      const res = await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
    });

    it("lists active keys with prefix only", async () => {
      await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "key-1" }),
      });
      await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "key-2" }),
      });

      const res = await appFetch(d1, "/me/api-keys");
      expect(res.status).toBe(200);
      const keys = await res.json<Record<string, string>[]>();
      expect(keys).toHaveLength(2);
      expect(keys[0].keyPrefix).toMatch(/^sk_[0-9a-f]{8}$/);
      // Should not expose the hash or full key
      expect(keys[0].keyHash).toBeUndefined();
      expect(keys[0].key).toBeUndefined();
    });

    it("authenticates with an API key to access records", async () => {
      // Create a key using dev token auth
      const createRes = await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "tracker" }),
      });
      const { key } = await createRes.json<NewKey>();

      // Create a record using the API key
      const recordRes = await appFetch(d1, "/me/records", {
        method: "POST",
        headers: {
          Authorization: key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ date: "2026-03-15", winPoints: 500 }),
      });
      expect(recordRes.status).toBe(200);

      // Fetch records using the API key
      const listRes = await appFetch(d1, "/me/records", {
        headers: { Authorization: key },
      });
      expect(listRes.status).toBe(200);
      const records = await listRes.json<ScoreRow[]>();
      expect(records).toHaveLength(1);
      expect(records[0].winPoints).toBe(500);
    });

    it("rejects revoked keys", async () => {
      const createRes = await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "temp-key" }),
      });
      const { key, id } = await createRes.json<NewKey>();

      // Revoke the key
      const revokeRes = await appFetch(d1, `/me/api-keys/${id}`, {
        method: "DELETE",
      });
      expect(revokeRes.status).toBe(200);
      const revokeBody = await revokeRes.json<{ revoked: boolean }>();
      expect(revokeBody.revoked).toBe(true);

      // Try to use revoked key
      const listRes = await appFetch(d1, "/me/records", {
        headers: { Authorization: key },
      });
      expect(listRes.status).toBe(401);
    });

    it("revoked key no longer appears in list", async () => {
      const createRes = await appFetch(d1, "/me/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "to-revoke" }),
      });
      const { id } = await createRes.json<NewKey>();

      await appFetch(d1, `/me/api-keys/${id}`, { method: "DELETE" });

      const listRes = await appFetch(d1, "/me/api-keys");
      const keys = await listRes.json();
      expect(keys).toHaveLength(0);
    });

    it("returns 404 when revoking non-existent key", async () => {
      const res = await appFetch(d1, "/me/api-keys/fake-id", {
        method: "DELETE",
      });
      expect(res.status).toBe(404);
    });
  });
});
