const WIKI_URL = "https://www.thefinals.wiki/wiki/Seasons";

export interface Season {
  name: string;
  start: string | null;
  end: string | null;
  source: string;
}

export interface SeasonsPayload {
  fetchedAt: string;
  source: string;
  seasons: Season[];
  currentSeason: { name: string; start: string | null; end: string | null } | null;
}

/** An HTML table cell as plain text, with ordinary spaces and dashes. */
function stripHtml(html: string): string {
  return html
    // Without tags. Splitting leaves no "<" behind, whatever the text looks like.
    .split("<")
    .map((part, i) => (i ? part.split(">").slice(1).join(">") : part))
    .join("")
    .replace(/&(?:nbsp|#160|#xa0);/gi, " ")
    .replace(/&(?:ndash|mdash|minus|#8211|#8212|#8722);/gi, "-")
    .replace(/&amp;/gi, "&")
    .replace(/[\u200b-\u200f\u2060]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function stripFootnotes(text: string): string {
  return text.replace(/\[[^\]]*\]/g, "").trim();
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(20\\d{2})(?!\\d)";
const MONTH_FIRST = new RegExp(`^${MONTH} ${DAY},? ${YEAR}`, "i");
const DAY_FIRST = new RegExp(`^${DAY} ${MONTH},? ${YEAR}`, "i");
const ISO_DAY = /^(20\d{2})-(\d{2})-(\d{2})(?!\d)/;

// How the wiki says that a date isn't known yet.
const NOT_KNOWN = /^(?:present|ongoing|current|tb[adc]|unknown|n\/a|\?+|-)?$/i;

const DAY_MS = 24 * 60 * 60 * 1000;
// The longest season so far took eight months. More is a typo in the year.
const MAX_SEASON_DAYS = 400;
const MAX_NAME_LENGTH = 60;

/** The full date at the start of the text, and what follows it. Null if there is none. */
function takeDate(text: string): { date: string; rest: string } | null {
  let m = ISO_DAY.exec(text);
  let parts = m && [m[1], Number(m[2]) - 1, m[3]];
  if (!m && (m = MONTH_FIRST.exec(text))) {
    parts = [m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), m[2]];
  } else if (!m && (m = DAY_FIRST.exec(text))) {
    parts = [m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), m[1]];
  }
  if (!m || !parts) return null;
  const [year, month, day] = parts.map(Number);
  const d = new Date(Date.UTC(year, month, day));
  // 31 February would become 3 March.
  if (d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  return { date: d.toISOString(), rest: text.slice(m[0].length).trim() };
}

/** A season whose dates can't be (fully) read, and the text they were in. */
interface Unreadable {
  name: string;
  text: string;
}

/**
 * The dates in "October 20 2026 - February 4 2027". `end` is null if the text has
 * none, and `ok` false if there is something else there. Null without a usable start.
 */
function parseDuration(text: string): { start: string; end: string | null; ok: boolean } | null {
  const first = takeDate(text);
  if (!first) return null;
  const start = first.date;
  const endText = first.rest.replace(/^(?:-|to\b|until\b)\s*/i, "");
  const end = takeDate(endText)?.date ?? null;
  if (!end) return { start, end, ok: NOT_KNOWN.test(endText) };
  return isPlausible(start, end) ? { start, end, ok: true } : null;
}

function isPlausible(start: string, end: string): boolean {
  const days = (Date.parse(end) - Date.parse(start)) / DAY_MS;
  return days > 0 && days <= MAX_SEASON_DAYS;
}

function extractRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
    const cells: string[] = [];
    const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
      cells.push(stripHtml(cellMatch[1]));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function extractFromWikitable(tableHtml: string, unreadable: Unreadable[]): Season[] {
  const rows = extractRows(tableHtml);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase());
  const idxName = headers.findIndex(
    (h) => h.includes("season") || h.includes("name")
  );
  const idxDuration = headers.findIndex((h) => h.includes("duration"));
  const idxStart = headers.findIndex((h) => h.includes("start"));
  const idxEnd = headers.findIndex((h) => h.includes("end"));

  const hasDateCols = idxStart >= 0 && idxEnd >= 0;
  const hasDuration = idxDuration >= 0;

  if (idxName < 0 || (!hasDateCols && !hasDuration)) return [];

  const seasons: Season[] = [];

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const name = stripFootnotes(cells[idxName] || "");
    if (!name) continue;

    const text = stripFootnotes(
      hasDuration && cells[idxDuration]
        ? cells[idxDuration]
        : hasDateCols
          ? `${stripFootnotes(cells[idxStart] || "")} - ${cells[idxEnd] || ""}`
          : ""
    );
    const dates = name.length <= MAX_NAME_LENGTH ? parseDuration(text) : null;
    if (!dates?.ok) unreadable.push({ name, text });
    if (dates) {
      seasons.push({ name, start: dates.start, end: dates.end, source: "wikitable" });
    }
  }

  return seasons;
}

function extractFallback(tableHtml: string): Season[] {
  const rows = extractRows(tableHtml);
  const seasons: Season[] = [];

  for (const cells of rows) {
    if (cells.length >= 3) {
      const name = stripFootnotes(cells[0]);
      const dates = parseDuration(`${stripFootnotes(cells[1])} - ${stripFootnotes(cells[2])}`);
      if (name && name.length <= MAX_NAME_LENGTH && dates) {
        seasons.push({ name, start: dates.start, end: dates.end, source: "fallback" });
      }
    }
  }

  return seasons;
}

/** The seasons on the wiki page. The ones it can't fully read are added to `unreadable`. */
export function parseSeasons(html: string, unreadable: Unreadable[] = []): Season[] {
  const seasons: Season[] = [];

  // Try wikitable(s) first
  const wikitableRegex =
    /<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>([\s\S]*?)<\/table>/gi;
  let match;
  while ((match = wikitableRegex.exec(html)) !== null) {
    const extracted = extractFromWikitable(match[0], unreadable);
    seasons.push(...extracted);
  }

  // Fallback: try any table with 3+ column rows
  if (seasons.length === 0) {
    const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
    let tMatch;
    while ((tMatch = tableRegex.exec(html)) !== null) {
      const extracted = extractFallback(tMatch[0]);
      seasons.push(...extracted);
    }
  }

  // Deduplicate by name+start
  const seen = new Set<string>();
  const unique: Season[] = [];
  for (const s of seasons) {
    const key = `${s.name}|${s.start ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(s);
    }
  }

  // Sort by start date
  unique.sort((a, b) => {
    if (!a.start || !b.start) return 0;
    return new Date(a.start).getTime() - new Date(b.start).getTime();
  });

  return unique;
}

export function pickCurrentSeason(
  seasons: Season[],
  now: Date = new Date()
): Season | null {
  const nowMs = now.getTime();
  const matching = seasons.filter((s) => {
    if (!s.start) return false;
    const startMs = new Date(s.start).getTime();
    if (startMs > nowMs) return false;
    if (s.end) {
      const endMs = new Date(s.end).getTime();
      return nowMs <= endMs;
    }
    return true; // null end = ongoing
  });

  if (matching.length === 0) return null;

  // Pick the one with the latest start
  matching.sort(
    (a, b) => new Date(b.start ?? 0).getTime() - new Date(a.start ?? 0).getTime()
  );
  return matching[0];
}

export async function getCachedSeasons(
  d1: D1Database
): Promise<SeasonsPayload | null> {
  const row = await d1
    .prepare(`SELECT "value" FROM "ScrapeCache" WHERE "key" = ?`)
    .bind("finals-seasons")
    .first<{ value: string }>();

  if (!row) return null;

  try {
    return JSON.parse(row.value) as SeasonsPayload;
  } catch {
    return null;
  }
}

const startMs = (s: Season) => Date.parse(s.start ?? "");
// Without an end, only the first day is certain.
const endMs = (s: Season) => (s.end ? Date.parse(s.end) : startMs(s) + DAY_MS);
const overlap = (a: Season, b: Season) => startMs(a) < endMs(b) && startMs(b) < endMs(a);

/**
 * The page's seasons, plus what a bad edit took away. The page always wins where
 * it can be read. From the saved copy come only:
 *   - an end date, if the page has none: until that day has passed, or for good
 *     if another season has started since
 *   - a season the page lost: if it has started (one that hasn't may have been
 *     taken back) or is there but unreadable. Not once the page has another season
 *     on those dates, so nothing saved can stand in the way of a new season.
 * What was kept is added to `kept`, for the log.
 */
function mergeSeasons(
  page: Season[],
  saved: Season[],
  unreadable: Unreadable[],
  now: number,
  kept: string[]
): Season[] {
  const sound = saved.filter(
    (s) => s.start && startMs(s) > 0 && (s.end === null || isPlausible(s.start, s.end))
  );
  const merged = page.map((p) => {
    const old = sound.find((s) => s.name === p.name);
    if (p.end || !p.start || !old?.end || !isPlausible(p.start, old.end)) return p;
    const followed = [...page, ...sound].some(
      (s) => s.name !== p.name && startMs(s) > startMs(p) && startMs(s) <= now
    );
    if (Date.parse(old.end) <= now && !followed) return p;
    kept.push(`${p.name} (end date)`);
    return { ...p, end: old.end };
  });
  for (const s of sound) {
    if (page.some((p) => p.name === s.name)) continue;
    if (startMs(s) > now && !unreadable.some((u) => u.name === s.name)) continue;
    if (merged.some((p) => overlap(p, s))) continue;
    kept.push(s.name);
    merged.push(s);
  }
  return merged.sort((a, b) => startMs(a) - startMs(b));
}

/** One line per scrape (four a day), cut short: anyone can edit the wiki. */
function logProblem(message: string, details: unknown[] = []) {
  console.error(`[seasons] ${message}${details.length ? ` ${JSON.stringify(details).slice(0, 1000)}` : ""}`);
}

export async function scrapeAndStore(
  d1: D1Database
): Promise<SeasonsPayload> {
  const cached = await getCachedSeasons(d1);
  let html: string;
  try {
    const res = await fetch(WIKI_URL, {
      headers: {
        "User-Agent": "season-sprint-bot/1.0 (+https://seasonsprint.com)",
      },
    });
    if (!res.ok) throw new Error(`the wiki answered ${String(res.status)}`);
    html = await res.text();
  } catch (e) {
    logProblem(`Couldn't fetch the wiki: ${String(e)}`);
    // Fetch failed — return cached if available
    if (cached) return cached;
    throw new Error(`Failed to fetch wiki and no cache available: ${String(e)}`);
  }

  const unreadable: Unreadable[] = [];
  const page = parseSeasons(html, unreadable);

  // Don't overwrite cache with empty results
  if (page.length === 0) {
    logProblem("No seasons found on the wiki", unreadable);
    if (cached) return cached;
    // No cache and no results — return empty payload
    return {
      fetchedAt: new Date().toISOString(),
      source: WIKI_URL,
      seasons: [],
      currentSeason: null,
    };
  }

  const kept: string[] = [];
  const saved = Array.isArray(cached?.seasons) ? cached.seasons : [];
  const seasons = mergeSeasons(page, saved, unreadable, Date.now(), kept);
  // A new season without dates yet is normal, and not worth a line.
  const garbled = unreadable.filter((u) => !u.text.split("-").every((t) => NOT_KNOWN.test(t.trim())));
  if (kept.length) logProblem("Kept from the saved copy:", kept);
  if (garbled.length) logProblem("Couldn't read on the wiki:", garbled);

  const currentSeason = pickCurrentSeason(seasons);

  const payload: SeasonsPayload = {
    fetchedAt: new Date().toISOString(),
    source: WIKI_URL,
    seasons,
    currentSeason: currentSeason
      ? { name: currentSeason.name, start: currentSeason.start, end: currentSeason.end }
      : null,
  };

  // Write to D1 cache
  await d1
    .prepare(
      `INSERT INTO "ScrapeCache" ("key", "value", "updatedAt")
       VALUES (?, ?, datetime('now'))
       ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value", "updatedAt" = datetime('now')`
    )
    .bind("finals-seasons", JSON.stringify(payload))
    .run();

  return payload;
}
