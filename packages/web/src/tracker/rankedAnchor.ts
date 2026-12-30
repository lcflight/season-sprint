// Ranked reads are placed next to the last saved ranked score (the "anchor",
// see rankedTotal in screenReader.ts). Only this season's records count.

import type { SavedRecord, Season } from '@season-sprint/shared'

/**
 * Start (ms) of the season running at nowMs: the latest start or end not after
 * it. An end counts because it is the next season's first day, also while the wiki
 * doesn't list that one yet. For the player's own date, pass that date at midnight
 * UTC, like the server's dates.
 */
export function currentSeasonStart(
  seasons: Pick<Season, 'start' | 'end'>[] | null | undefined,
  nowMs: number,
): number | null {
  let best: number | null = null
  for (const day of (seasons || []).flatMap((s) => [s.start, s.end])) {
    const t = day ? new Date(day).getTime() : NaN
    if (!isNaN(t) && t <= nowMs && (best === null || t > best)) best = t
  }
  return best
}

/**
 * The latest saved ranked score if it's from this season (records come newest
 * first), else null: last season's score is no guide after a reset.
 */
export function rankedAnchorFrom(
  records: Pick<SavedRecord, 'date' | 'winPoints'>[],
  seasonStartMs: number | null,
): number | null {
  const latest = Array.isArray(records) && records.length ? records[0] : null
  if (!latest) return null
  if (seasonStartMs !== null && new Date(latest.date).getTime() < seasonStartMs) return null
  return latest.winPoints
}
