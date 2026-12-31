import { describe, it, expect, beforeEach } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";
import { badgeMetrics, type BadgeSampleRow } from "../src/utils/badgeMetrics";

const DEV_AUTH_TOKEN = "test-dev-token";
const DEV_USER_ID = "test-user-id";

/** A sample as the admin list returns it; image and userId must stay out of it. */
interface Sample {
  id: string;
  mode: string;
  user: string;
  image?: unknown;
  userId?: unknown;
}
type Metrics = ReturnType<typeof badgeMetrics> & { mode: string };

function call(d1: D1Database, p: string, init: RequestInit = {}, admin = false) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", DEV_AUTH_TOKEN);
  if (init.body) headers.set("Content-Type", "application/json");
  return app.fetch(new Request(`http://localhost${p}`, { ...init, headers }), {
    D1: d1,
    ENVIRONMENT: "development",
    DEV_AUTH_TOKEN,
    DEV_USER_ID,
    CLERK_PUBLISHABLE_KEY: "test-key",
    CLERK_SECRET_KEY: "test-secret",
    DATABASE_URL: "file:./test.db",
    ...(admin ? { ADMIN_CLERK_USER_IDS: DEV_USER_ID } : {}),
  });
}

// A 1x1 PNG.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function sample(over: Record<string, unknown> = {}) {
  return {
    consent: true,
    kind: "prompt",
    image: PNG,
    imageType: "image/png",
    required: 24000,
    inRank: 6450,
    tierRead: 4,
    tierScore: 0.93,
    predictedMetal: "Diamond",
    predictedScore: 0.81,
    secondMetal: "Platinum",
    secondScore: 0.8,
    templateSource: "learned",
    knownLabel: null,
    userLabel: "Platinum 4",
    decidedLabel: "Platinum 4",
    learnEvent: "pending",
    confirmations: 1,
    captureWidth: 2560,
    captureHeight: 1440,
    sessionId: "s1",
    clientVersion: "test",
    ...over,
  };
}

describe("badge samples", () => {
  let d1: D1Database;
  beforeEach(async () => {
    d1 = await createTestD1();
  });

  it("stores a sample and counts it", async () => {
    // getEmail looks the user up in Clerk unless they exist: create them first.
    await call(d1, "/me/records", { method: "POST", body: JSON.stringify({ date: "2026-12-01", winPoints: 1 }) });
    const res = await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(sample()) });
    expect(res.status).toBe(200);
    const count = await (await call(d1, "/me/badge-samples/count")).json();
    expect(count).toEqual({ count: 1 });
  });

  it("refuses a sample without consent", async () => {
    const res = await call(d1, "/me/badge-samples", {
      method: "POST",
      body: JSON.stringify(sample({ consent: false })),
    });
    expect(res.status).toBe(400);
  });

  it("refuses a bad label", async () => {
    const res = await call(d1, "/me/badge-samples", {
      method: "POST",
      body: JSON.stringify(sample({ userLabel: "Ruby 1" })),
    });
    expect(res.status).toBe(400);
  });

  it("deletes the caller's samples", async () => {
    await call(d1, "/me/records", { method: "POST", body: JSON.stringify({ date: "2026-12-01", winPoints: 1 }) });
    await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(sample()) });
    await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(sample()) });
    const del = await (await call(d1, "/me/badge-samples", { method: "DELETE" })).json();
    expect(del).toEqual({ deleted: 2 });
  });

  it("stores the mode, defaults it for old clients, and filters by it", async () => {
    await call(d1, "/me/records", { method: "POST", body: JSON.stringify({ date: "2026-12-01", winPoints: 1 }) });
    const old: Record<string, unknown> = sample();
    delete old.mode;
    await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(old) });
    await call(d1, "/me/badge-samples", {
      method: "POST",
      body: JSON.stringify(sample({ mode: "ranked", required: 2499, inRank: 189, userLabel: "Gold 2", decidedLabel: "Gold 2" })),
    });
    const all = await (await call(d1, "/admin/badge-samples", {}, true)).json<Sample[]>();
    expect(all.map((r) => r.mode).sort()).toEqual(["ranked", "world-tour"]);
    const ranked = await (await call(d1, "/admin/badge-samples?mode=ranked", {}, true)).json<Sample[]>();
    expect(ranked.map((r) => r.mode)).toEqual(["ranked"]);
    const m = await (await call(d1, "/admin/badge-metrics?mode=ranked", {}, true)).json<Metrics>();
    expect(m.mode).toBe("ranked");
    expect(m.totals.samples).toBe(1);
    const bad = await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(sample({ mode: "cashout" })) });
    expect(bad.status).toBe(400);
  });

  it("keeps the admin endpoints admin-only", async () => {
    expect((await call(d1, "/admin/badge-samples")).status).toBe(403);
    expect((await call(d1, "/admin/badge-metrics")).status).toBe(403);
  });

  it("lists, serves, reviews and measures samples for an admin", async () => {
    await call(d1, "/me/records", { method: "POST", body: JSON.stringify({ date: "2026-12-01", winPoints: 1 }) });
    await call(d1, "/me/badge-samples", { method: "POST", body: JSON.stringify(sample()) });
    const list = await (await call(d1, "/admin/badge-samples", {}, true)).json<Sample[]>();
    expect(list).toHaveLength(1);
    expect(list[0].image).toBeUndefined();
    expect(list[0].userId).toBeUndefined();
    expect(typeof list[0].user).toBe("string");
    const id = list[0].id;

    const img = await call(d1, `/admin/badge-samples/${id}/image`, {}, true);
    expect(img.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await img.arrayBuffer()).slice(1, 4)).toEqual(new TextEncoder().encode("PNG"));

    const rev = await call(d1, `/admin/badge-samples/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ reviewLabel: "Platinum 4" }),
    }, true);
    expect(rev.status).toBe(200);
    const unreviewed = await (await call(d1, "/admin/badge-samples?reviewed=no", {}, true)).json<Sample[]>();
    expect(unreviewed).toHaveLength(0);

    const m = await (await call(d1, "/admin/badge-metrics", {}, true)).json<Metrics>();
    expect(m.totals.samples).toBe(1);
    expect(m.userAnswers).toEqual({ hit: 1, total: 1, rate: 1 });
    expect(m.matcher.accuracy).toEqual({ hit: 0, total: 1, rate: 0 }); // predicted Diamond, really Platinum
  });
});

describe("badgeMetrics", () => {
  const base: BadgeSampleRow = {
    id: "x", userId: "u", mode: "world-tour", kind: "known", required: 8000, inRank: 1, tierRead: 2, tierScore: 0.9,
    predictedMetal: "Bronze", predictedScore: 0.97, secondMetal: "Silver", secondScore: 0.7,
    templateSource: "auto", knownLabel: "Bronze 2", userLabel: null, decidedLabel: "Bronze 2",
    learnEvent: "none", confirmations: 0, captureWidth: 2560, captureHeight: 1440, sessionId: "s",
    clientVersion: "", reviewLabel: null, reviewInvalid: false, reviewedAt: null,
    createdAt: new Date("2026-12-18T12:00:00Z"),
  };

  it("scores the matcher and tier reader against the best truth", () => {
    const m = badgeMetrics([
      base,
      { ...base, id: "y", predictedMetal: "Silver", predictedScore: 0.91, tierRead: null },
      { ...base, id: "z", kind: "auto", required: 24000, knownLabel: null, predictedMetal: "Gold",
        decidedLabel: "Gold 1", reviewLabel: "Gold 1", reviewedAt: new Date(), tierRead: 1 },
      { ...base, id: "w", kind: "prompt", knownLabel: null, userLabel: null, predictedMetal: null },
    ]);
    expect(m.matcher.accuracy).toEqual({ hit: 2, total: 3, rate: 2 / 3 });
    expect(m.matcher.confusion.Bronze).toEqual({ Bronze: 1, Silver: 1 });
    expect(m.tier.accuracy).toEqual({ hit: 2, total: 2, rate: 1 });
    expect(m.tier.missing).toEqual({ hit: 1, total: 3, rate: 1 / 3 });
    expect(m.autoDecisions).toEqual({ hit: 1, total: 1, rate: 1 });
    expect(m.autoRate).toEqual({ hit: 1, total: 2, rate: 0.5 });
    expect(m.daily).toEqual([{ day: "2026-12-18", known: 2, auto: 1, prompt: 0, skipped: 1 }]);
  });

  it("lists the reads that were wrong or not sure, without whose they are", () => {
    const m = badgeMetrics([
      base,
      { ...base, id: "wrong", predictedMetal: "Silver" },
      { ...base, id: "low", predictedScore: 0.63, secondMetal: null, secondScore: null },
      { ...base, id: "close", secondScore: 0.95 },
      { ...base, id: "nobody knows", knownLabel: null, predictedScore: 0.63 },
    ]);
    expect(m.matcher.doubts.map((d) => [d.id, d.truth, d.scoreBin, d.marginBin])).toEqual([
      ["wrong", "Bronze 2", 23, 24],
      ["low", "Bronze 2", 6, null],
      ["close", "Bronze 2", 23, 2],
    ]);
    expect(JSON.stringify(m)).not.toContain("userId");
  });

  it("counts a score on the edge of a bar in that bar", () => {
    const m = badgeMetrics([{ ...base, predictedScore: 0.58, secondScore: 0.29 }]);
    const text = JSON.stringify(m);
    expect(text).toContain(JSON.stringify(Array.from({ length: 25 }, (_, i) => (i === 4 ? 1 : 0))));
    expect(text).toContain(JSON.stringify(Array.from({ length: 25 }, (_, i) => (i === 24 ? 1 : 0))));
  });
});
