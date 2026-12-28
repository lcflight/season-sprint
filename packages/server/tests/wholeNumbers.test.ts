// A score is a whole number the database column can hold: anything else is refused, and
// nothing is saved.
import { beforeEach, describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";

const TOKEN = "test-dev-token";
const MAX = 2_147_483_647;
const NOT_SCORES = [5.5, -1, MAX + 1, 1e300, "5", null];
let d1: D1Database;

const send = (method: string, path: string, body?: unknown) =>
  app.fetch(
    new Request(`http://localhost/me/records${path}`, {
      method,
      headers: { Authorization: TOKEN, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {
      D1: d1,
      ENVIRONMENT: "development",
      DEV_AUTH_TOKEN: TOKEN,
      DEV_USER_ID: "test-user-id",
      CLERK_PUBLISHABLE_KEY: "test-key",
      CLERK_SECRET_KEY: "test-secret",
      DATABASE_URL: "file:./test.db",
    }
  );
const saved = async () =>
  (await (await send("GET", "")).json<{ id: string; winPoints: number }[]>()).map((r) => r.winPoints);

beforeEach(async () => {
  d1 = await createTestD1();
});

describe("scores are whole numbers", () => {
  it("saves 0 and the largest number", async () => {
    expect((await send("POST", "", { date: "2026-12-01", winPoints: 0 })).status).toBe(200);
    const res = await send("POST", "/bulk", { records: [{ date: "2026-12-02", winPoints: MAX }] });
    expect(res.status).toBe(200);
    expect(await saved()).toEqual([MAX, 0]);
  });

  it("refuses anything else as a day's score", async () => {
    await send("POST", "", { date: "2026-12-01", winPoints: 100 });
    for (const winPoints of NOT_SCORES) {
      expect((await send("POST", "", { date: "2026-12-01", winPoints })).status).toBe(400);
    }
    expect(await saved()).toEqual([100]);
  });

  it("saves none of a file that has one", async () => {
    for (const winPoints of NOT_SCORES) {
      const records = [
        { date: "2026-12-01", winPoints: 1 },
        { date: "2026-12-02", winPoints },
        { date: "2026-12-03", winPoints: 3 },
      ];
      expect((await send("POST", "/bulk", { records })).status).toBe(400);
    }
    expect(await saved()).toEqual([]);
  });

  it("refuses it as a change to a score", async () => {
    const res = await send("POST", "", { date: "2026-12-01", winPoints: 100 });
    const { record } = await res.json<{ record: { id: string } }>();
    for (const winPoints of NOT_SCORES) {
      expect((await send("PUT", `/${record.id}`, { winPoints })).status).toBe(400);
    }
    expect((await send("PUT", `/${record.id}`, { winPoints: 0 })).status).toBe(200);
    expect(await saved()).toEqual([0]);
  });
});
