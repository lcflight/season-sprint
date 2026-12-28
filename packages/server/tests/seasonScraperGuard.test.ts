// What a bad edit on the wiki may and may not do to the saved seasons (#225).
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { getCachedSeasons, parseSeasons, scrapeAndStore } from "../src/services/seasonScraper";
import { createTestD1 } from "./helpers/d1";

type Rows = Record<string, string>;
const WIKI: Rows = {
  "PRIME TIME": "October 20 2026 -\n<p>February 4 2027\n</p>",
  "Season 11": "July 9 2026 - October 20 2026",
  "Season 10": "March 26 2026 - July 9 2026",
};
const page = (rows: Rows) =>
  `<table class="wikitable"><tr><th>Season</th><th>Duration</th></tr>${Object.entries(rows)
    .map(([name, duration]) => `<tr><td><a href="/x">${name}</a>\n</td><td>${duration}</td></tr>`)
    .join("")}</table>`;
const without = (name: string) => Object.fromEntries(Object.entries(WIKI).filter(([n]) => n !== name));

let d1: D1Database;
let log: MockInstance<typeof console.error>;
const answer = (body: string, status = 200) => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(body, { status }))));
};
/** One run of the scraper; what is saved after it, as "name start end". */
async function scrape(rows: Rows | string, status = 200) {
  answer(typeof rows === "string" ? rows : page(rows), status);
  await scrapeAndStore(d1);
  return stored();
}
async function stored() {
  const day = (iso: string | null) => iso?.slice(0, 10) ?? "?";
  return (await getCachedSeasons(d1))?.seasons.map((s) => `${s.name} ${day(s.start)} ${day(s.end)}`);
}
const SAVED = [
  "Season 10 2026-03-26 2026-07-09",
  "Season 11 2026-07-09 2026-10-20",
  "PRIME TIME 2026-10-20 2027-02-04",
];
const S13 = "Season 13 2027-02-04 2027-05-20";
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-27T12:00:00Z");
  log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  d1 = await createTestD1();
  expect(await scrape(WIKI)).toEqual(SAVED);
  expect(log).not.toHaveBeenCalled();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dates", () => {
  it.each([
    "October 20 2026 — February 4 2027",
    "October 20th 2026 - February 4th, 2027",
    "October 20 2026 to February 4 2027",
    "2026-10-20 – 2027-02-04",
    "October&#160;20 2026&nbsp;&ndash; February\u00a04 2027",
    "20 Oct 2026 - 4 Feb. 2027",
    "October 20 2026<br/>February 4 2027 (extended)[3]",
  ])("are read from %s", (duration) => {
    expect(parseSeasons(page({ S: duration }))).toMatchObject([
      { start: "2026-10-20T00:00:00.000Z", end: "2027-02-04T00:00:00.000Z" },
    ]);
  });

  it.each([
    "October 20 - February 4 2027",
    "February 4 2027 - October 20 2026",
    "October 20 2026 - February 4 2207",
    "October 20 2026 - February 4 2029",
    "February 31 2026 - May 4 2026",
    "10/20/2026 - 02/04/2027",
    "TBD",
    "",
  ])('make no season of "%s"', (duration) => {
    const found = parseSeasons(page({ S: duration }));
    expect(found.filter((s) => s.end !== null)).toEqual([]);
    expect(found.every((s) => s.start === "2026-10-20T00:00:00.000Z")).toBe(true);
  });
});

describe("a bad edit", () => {
  it.each([
    ["no year", "October 20 - February 4 2027"],
    ["a typo in the year", "October 20 2026 - February 4 2026"],
    ["a vague end", "October 20 2026 - Early 2027"],
    ["no end", "October 20 2026 - TBD"],
    ["other text", "<b>lol</b>"],
    ["nothing", ""],
  ])("keeps the live season: %s", async (_, duration) => {
    expect(await scrape({ ...WIKI, "PRIME TIME": duration })).toEqual(SAVED);
    expect((await getCachedSeasons(d1))?.currentSeason?.name).toBe("PRIME TIME");
    expect(log.mock.calls.length).toBeGreaterThan(0);
    expect(log.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("keeps a season whose row is gone, live or past", async () => {
    expect(await scrape(without("PRIME TIME"))).toEqual(SAVED);
    expect(await scrape(without("Season 11"))).toEqual(SAVED);
    expect(log).toHaveBeenCalledWith('[seasons] Kept from the saved copy: ["Season 11"]');
  });

  it("logs the wiki's text on one short line", async () => {
    await scrape({ ...WIKI, "PRIME TIME": `x\n[seasons] fake${"y".repeat(50000)}` });
    for (const [line] of log.mock.calls) {
      expect(line).not.toContain("\n");
      expect(String(line).length).toBeLessThan(1100);
    }
  });

  it("is gone once it's corrected", async () => {
    // Real-looking rows can't be told from true ones, but they don't stay.
    await scrape({ ...WIKI, Fake: "December 1 2026 - March 1 2027" });
    expect(await scrape(WIKI)).toEqual(SAVED);
    await scrape({ ...WIKI, "Season 13": "February 4 2027 - May 20 2027" });
    expect(await scrape(WIKI)).toEqual(SAVED);
  });

  it.each([403, 500])("a %i answer changes nothing, even with a table in it", async (status) => {
    expect(await scrape({ Other: "January 1 2027 - March 1 2027" }, status)).toEqual(SAVED);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("a page without seasons changes nothing", async () => {
    expect(await scrape("<html>Just a moment...</html>")).toEqual(SAVED);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("a real change gets through", () => {
  const prime = (duration: string) => ({ ...WIKI, "PRIME TIME": duration });

  it.each([
    ["extended", "October 20 2026 - February 18 2027", "PRIME TIME 2026-10-20 2027-02-18"],
    ["shortened", "October 20 2026 - January 21 2027", "PRIME TIME 2026-10-20 2027-01-21"],
    ["a corrected start", "October 21 2026 - February 4 2027", "PRIME TIME 2026-10-21 2027-02-04"],
  ])("%s", async (_, duration, expected) => {
    expect((await scrape(prime(duration)))?.at(-1)).toBe(expected);
    expect(log).not.toHaveBeenCalled();
  });

  it("a new name for the same season", async () => {
    const renamed = await scrape({ "Season 12": WIKI["PRIME TIME"], ...without("PRIME TIME") });
    expect(renamed).toEqual([...SAVED.slice(0, 2), "Season 12 2026-10-20 2027-02-04"]);
  });

  it("a new season, also while another row is broken", async () => {
    const next = { "Season 13": "February 4 2027 - May 20 2027" };
    expect(await scrape({ ...next, ...WIKI })).toEqual([...SAVED, S13]);
    expect(await scrape({ ...next, ...prime("soon over") })).toEqual([...SAVED, S13]);
  });

  it("a new season without an end, which comes later", async () => {
    at("2027-02-04T12:00:00Z");
    const open = [...SAVED, "Season 13 2027-02-04 ?"];
    expect(await scrape({ ...WIKI, "Season 13": "February 4 2027 - TBD" })).toEqual(open);
    expect(log).not.toHaveBeenCalled();
    expect((await getCachedSeasons(d1))?.currentSeason?.name).toBe("Season 13");
    expect(await scrape({ ...WIKI, "Season 13": "February 4 2027 - May 20 2027" })).toEqual([...SAVED, S13]);
  });

  it("a season that goes on past its end, without a new one", async () => {
    at("2027-02-05T12:00:00Z");
    expect((await scrape(prime("October 20 2026 - TBD")))?.at(-1)).toBe("PRIME TIME 2026-10-20 ?");
  });

  it("but a past season keeps its end", async () => {
    expect(await scrape({ ...WIKI, "Season 11": "July 9 2026 - TBD" })).toEqual(SAVED);
  });

  it("over a saved copy that is already damaged", async () => {
    const seasons = [
      { name: "PRIME TIME", start: "2026-01-01T00:00:00.000Z", end: "2001-04-01T06:00:00.000Z", source: "wikitable" },
      { name: "Old", start: "0160-10-20T05:50:36.000Z", end: null, source: "wikitable" },
    ];
    await d1.prepare(`UPDATE ScrapeCache SET "value" = ?`).bind(JSON.stringify({ seasons })).run();
    expect(await scrape(prime("October 20 2026 - soon"))).toEqual([
      ...SAVED.slice(0, 2),
      "PRIME TIME 2026-10-20 ?",
    ]);
    expect(await scrape(WIKI)).toEqual(SAVED);
  });
});

it("says nothing about a next season that has no dates yet", async () => {
  expect(await scrape({ "Season 13": "TBD", ...WIKI })).toEqual(SAVED);
  expect(log).not.toHaveBeenCalled();
});

it("keeps an announced season whose dates became unreadable", async () => {
  await scrape({ ...WIKI, "Season 13": "February 4 2027 - May 20 2027" });
  expect(await scrape({ ...WIKI, "Season 13": "Feb-ish" })).toEqual([...SAVED, S13]);
});

it("leaves no part of an HTML tag in a name", () => {
  const names = ["Season 12<<b>script>", "<a href='/x'>Season <b>12</b></a>", "Season 12<script"];
  const rows = names.map((n) => `<tr><td>${n}</td><td>October 20 2026 - February 4 2027</td></tr>`).join("");
  const html = `<table class="wikitable"><tr><th>Season</th><th>Duration</th></tr>${rows}</table>`;
  const found = parseSeasons(html).map((s) => s.name);
  expect(found).toContain("Season 12");
  expect(found.join("")).not.toContain("<");
});
