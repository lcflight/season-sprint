import { describe, it, expect, beforeEach } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";

const DEV_AUTH_TOKEN = "test-dev-token";
const DEV_USER_ID = "test-user-id";

// What a script holding an API key may use. Everything else needs the person to
// be signed in, so a new route is refused here until someone adds it.
const KEY_MAY_USE = [
  "GET /me/records",
  "POST /me/records",
  "POST /me/records/bulk",
  "PUT /me/records/:id",
  "DELETE /me/records/:id",
  "DELETE /me/records",
  "GET /me/goals",
  "PUT /me/goals/:mode",
  "GET /me/flags",
  "POST /me/badge-samples",
  "GET /me/badge-samples/count",
  "DELETE /me/badge-samples",
  "GET /admin/badge-samples",
  "GET /admin/badge-samples/:id/image",
  "PATCH /admin/badge-samples/:id",
  "GET /admin/badge-metrics",
];
const PUBLIC = ["GET /", "GET /seasons", "GET /me/stream"];

describe("what an API key can reach", () => {
  let d1: D1Database;
  let key: string;
  let keyId: string;

  const call = (method: string, path: string, auth: string, body?: unknown) =>
    app.fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      {
        D1: d1,
        ENVIRONMENT: "development",
        DEV_AUTH_TOKEN,
        DEV_USER_ID,
        CLERK_PUBLISHABLE_KEY: "test-key",
        CLERK_SECRET_KEY: "test-secret",
        ADMIN_CLERK_USER_IDS: DEV_USER_ID,
      }
    );

  beforeEach(async () => {
    d1 = await createTestD1();
    const res = await call("POST", "/me/api-keys", DEV_AUTH_TOKEN, { name: "laptop" });
    ({ key, id: keyId } = await res.json<{ key: string; id: string }>());
  });

  it("only reaches the listed routes, even an admin's", async () => {
    const routes = app.routes
      .filter((r) => r.method !== "ALL")
      .map((r) => `${r.method} ${r.path}`);
    const all = [...new Set(routes)].filter((r) => !PUBLIC.includes(r));
    const reached: string[] = [];
    for (const route of all) {
      const [method, path] = route.split(" ");
      const send = () =>
        call(method, path.replace(/:\w+/g, "x"), key, method === "GET" || method === "DELETE" ? undefined : {});
      let res = await send();
      // Miniflare's rare "AssertionError: false == true" would look like a way in.
      if (res.status === 500) res = await send();
      if (res.status !== 403) reached.push(route);
    }
    expect(all.length).toBeGreaterThan(KEY_MAY_USE.length);
    expect(reached.sort()).toEqual([...KEY_MAY_USE].sort());
  });

  it("can't make or revoke keys", async () => {
    expect((await call("POST", "/me/api-keys", key, { name: "another" })).status).toBe(403);
    expect((await call("DELETE", `/me/api-keys/${keyId}`, key)).status).toBe(403);
    const keys = await (await call("GET", "/me/api-keys", DEV_AUTH_TOKEN)).json();
    expect(keys).toHaveLength(1);
  });

  it("can't open a live connection, directly or through a token", async () => {
    expect((await call("POST", "/me/stream/token", key)).status).toBe(403);
    expect((await call("GET", `/me/stream?token=${key}`, "")).status).toBe(401);
  });

  it("still lets a signed-in person open one", async () => {
    const res = await call("POST", "/me/stream/token", DEV_AUTH_TOKEN);
    const { token } = await res.json<{ token: string }>();
    // 426: the token was accepted, and only the WebSocket upgrade is missing.
    expect((await call("GET", `/me/stream?token=${encodeURIComponent(token)}`, "")).status).toBe(426);
    const forged = token.replace(DEV_USER_ID, "someone-else");
    expect((await call("GET", `/me/stream?token=${encodeURIComponent(forged)}`, "")).status).toBe(401);
  });

  it("still lets a signed-in admin use the admin page", async () => {
    expect((await call("GET", "/admin/flags", DEV_AUTH_TOKEN)).status).toBe(200);
    expect((await call("GET", "/admin/deletion-requests", DEV_AUTH_TOKEN)).status).toBe(200);
  });
});
