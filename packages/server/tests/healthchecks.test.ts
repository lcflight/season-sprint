// What the scheduled job tells Healthchecks.io. The deletions that keep it quiet are in
// deleteAccount.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({ users: { getUserList: () => Promise.resolve({ data: [] }) } }),
}));
import worker from "../src/index";
import { createTestD1 } from "./helpers/d1";
import { createTestLedger } from "./helpers/ledger";

const WIKI = `<table class="wikitable"><tr><th>Season</th><th>Duration</th></tr>
  <tr><td>Season 11</td><td>July 9 2026 - October 20 2026</td></tr></table>`;
const ALL = ["account-deletions", "forget-deleted-ids", "season-dates"];

let d1: D1Database;
let ledger: ReturnType<typeof createTestLedger>;
let logs: string[];
let wiki: () => Response;
let hc: () => Promise<Response>;
const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const pings = () => send.mock.calls.filter(([url]) => url.startsWith("https://hc-ping.com/"));
/** One run of the job; which checks it told. */
async function run(key: string | undefined = "the-key") {
  send.mockClear();
  const work: Promise<unknown>[] = [];
  const ctx = { waitUntil: (w: Promise<unknown>) => work.push(w) } as unknown as ExecutionContext;
  const env = { ENVIRONMENT: "production", CLERK_SECRET_KEY: "x", D1: d1, USER_STREAM: ledger.namespace, HEALTHCHECKS_PING_KEY: key };
  worker.scheduled({} as ScheduledEvent, env as unknown as Parameters<typeof worker.scheduled>[1], ctx);
  await Promise.allSettled(work);
  return pings().map(([url]) => url.replace("https://hc-ping.com/the-key/", "")).sort();
}

beforeEach(async () => {
  d1 = await createTestD1();
  ledger = createTestLedger(); // before faking fetch: it removes all fakes
  logs = [];
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation((...line: unknown[]) => void logs.push(line.join(" ")));
  wiki = () => new Response(WIKI);
  hc = () => Promise.resolve(new Response("OK"));
  send.mockImplementation((url) => (url.startsWith("https://hc-ping.com/") ? hc() : Promise.resolve(wiki())));
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("tells each check when all went well, and sends nothing else", async () => {
  expect(await run()).toEqual(ALL);
  for (const [, init] of pings()) expect(init).toEqual({ headers: { "User-Agent": "season-sprint-server" } });
  expect(logs).toEqual([]);
});

it("tells nobody without a key", async () => {
  expect(await run("")).toEqual([]);
  expect(send).toHaveBeenCalledTimes(1); // the wiki
});

it.each([
  ["can't be reached", () => new Response("", { status: 503 })],
  ["has no seasons any more", () => new Response("<p>moved</p>")],
])("says nothing about the seasons when the wiki %s, with or without a saved copy", async (_, answer) => {
  const rest = ALL.filter((c) => c !== "season-dates");
  const good = wiki;
  wiki = answer;
  expect(await run()).toEqual(rest);
  wiki = good;
  expect(await run()).toEqual(ALL);
  await new Promise((resolve) => setTimeout(resolve, 5));
  wiki = answer;
  expect(await run()).toEqual(rest);
});

it("says nothing about the deleted IDs when they can't be forgotten", async () => {
  await d1.exec(`INSERT INTO "DeletedAccount" ("clerkUserId", "requestId", "deletedAt") VALUES ('old', 'r', '2020-01-01T00:00:00.000+00:00')`);
  await d1.exec(`CREATE TRIGGER refuse BEFORE DELETE ON "DeletedAccount" BEGIN SELECT RAISE(ABORT, 'no'); END`);
  expect(await run()).toEqual(ALL.filter((c) => c !== "forget-deleted-ids"));
});

it.each([
  ["refuses", () => Promise.resolve(new Response("", { status: 404 })), "status 404"],
  ["can't be reached", () => Promise.reject(new Error("no route to https://hc-ping.com/the-key/x")), "no answer"],
])("only logs it when Healthchecks.io %s, without the key", async (_, answer, problem) => {
  hc = answer;
  expect(await run()).toEqual(ALL);
  expect(logs.sort()).toEqual(ALL.map((c) => `[checkIn] ${c} wasn't sent: ${problem}`));
});
