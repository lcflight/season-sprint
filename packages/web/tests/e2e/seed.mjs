// Every test runs on this day (see fixtures.js), so nothing here goes stale.
export const TODAY = "2026-12-26";

export const USERS = 300;
/** The server's own sk_ keys: each made-up user signs in with one. */
export const userKey = (n) => `sk_e2e_${n}`;

const season = (name, start, end) => ({
  name,
  start: `${start}T00:00:00.000Z`,
  end: `${end}T00:00:00.000Z`,
  source: "wikitable",
});
const seasons = [
  season("Season 10", "2026-03-26", "2026-07-09"),
  season("Season 11", "2026-07-09", "2026-10-20"),
  season("PRIME TIME", "2026-10-20", "2027-02-04"), // the wiki's name for Season 12
];
export const SEASONS = {
  fetchedAt: `${TODAY}T00:00:00.000Z`,
  source: "e2e",
  seasons,
  currentSeason: seasons[2],
};

// This season counts fans; Season 11 counted World Tour points.
export const THIS_SEASON = [
  { date: "2026-10-28", winPoints: 14000 },
  { date: "2026-11-08", winPoints: 42000 },
  { date: "2026-11-20", winPoints: 69000 },
  { date: "2026-12-05", winPoints: 98000 },
  { date: "2026-12-25", winPoints: 119000 }, // Gold 3, 9,000 / 22,000
];
export const LAST_SEASON = [
  { date: "2026-07-15", winPoints: 150 },
  { date: "2026-08-20", winPoints: 900 },
  { date: "2026-10-10", winPoints: 1875 },
];
