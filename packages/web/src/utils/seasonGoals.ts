// Rank thresholds can change between seasons (Season 12 replaced World Tour
// points with fans), so a season can carry its own table. See
// data/worldTourRanksBySeason.json.
//
// An entry applies from its season onward: "Season 12" covers Season 12, 13,
// … until a later entry takes over. Seasons before the first entry use the
// fallback table. A season whose name has no number (the wiki calls Season 12
// "PRIME TIME") gets its number from the seasons before it; if that can't be told
// it gets the newest entry, so only the old numbered seasons fall back.

import type { Threshold } from './types'

/** Ranks from one season onward. */
interface SeasonRanks {
  thresholds?: Threshold[]
  note?: string
  unit?: string
  yAxisLabel?: string
  fans?: boolean
}
/** By the first season they apply to ("Season 12"). */
export type RanksBySeason = Record<string, SeasonRanks>

interface NamedSeason {
  key: string
  name: string
}

interface SeasonGoalsOptions {
  bySeason?: RanksBySeason | null
  /** Name of the season being viewed. */
  seasonKey: string
  /** Every season, oldest first. */
  seasons?: NamedSeason[]
  /** The table for seasons before every bySeason entry, and their header note. */
  fallback?: Threshold[]
  fallbackNote?: string
  /** The "Upcoming season" placeholder: no thresholds, but the latest entry's units (it's a newer season). */
  upcoming?: boolean
}

export interface SeasonGoals {
  thresholds: Threshold[]
  note: string
  unit: string | null
  yAxisLabel: string | null
  fans: boolean
}

/** "Season 12" -> 12; null for names without a number. */
export function seasonNumber(name: string | null | undefined): number | null {
  const m = String(name || '').match(/(\d+)\s*$/)
  return m ? Number(m[1]) : null
}

/**
 * A season's number, counting on from the last numbered season for ones the
 * wiki only names ("PRIME TIME" after "Season 11" -> 12). null if unknown.
 * `seasons` is oldest first.
 */
export function seasonOrdinal(seasons: NamedSeason[], key: string): number | null {
  const at = seasons.findIndex((s) => s.key === key)
  for (let i = at; i >= 0; i--) {
    const n = seasonNumber(seasons[i].name)
    if (n !== null) return n + (at - i)
  }
  return null
}

/** The entry for the highest-numbered season, or null. */
function latestEntry(bySeason: RanksBySeason | null | undefined): SeasonRanks | null {
  const entries = Object.entries(bySeason || {})
  return entries.length
    ? entries.reduce((a, b) => ((seasonNumber(b[0]) ?? -1) > (seasonNumber(a[0]) ?? -1) ? b : a))[1]
    : null
}

/** The bySeason entry in force for a season, or null. */
function entryFor(
  bySeason: RanksBySeason | null | undefined,
  seasonKey: string,
  seasons: NamedSeason[],
): SeasonRanks | null {
  const own = (bySeason || {})[seasonKey]
  if (own) return own
  const n = seasonNumber(seasonKey) ?? seasonOrdinal(seasons, seasonKey)
  if (n === null) return latestEntry(bySeason)
  let best: SeasonRanks | null = null
  let bestN = -Infinity
  for (const [key, entry] of Object.entries(bySeason || {})) {
    const k = seasonNumber(key)
    if (k !== null && k <= n && k > bestN) {
      best = entry
      bestN = k
    }
  }
  return best
}

/** Pick the rank-threshold table, header note and units for the season on screen. */
export function resolveSeasonGoals({
  bySeason,
  seasonKey,
  seasons = [],
  fallback,
  fallbackNote = '',
  upcoming = false,
}: SeasonGoalsOptions): SeasonGoals {
  const own = upcoming ? latestEntry(bySeason) : entryFor(bySeason, seasonKey, seasons)
  const units = {
    unit: own?.unit || null,
    yAxisLabel: own?.yAxisLabel || null,
    fans: !!own?.fans,
  }
  if (upcoming) return { thresholds: [], note: fallbackNote, ...units }
  if (own && Array.isArray(own.thresholds)) {
    return { thresholds: own.thresholds, note: own.note || fallbackNote, ...units }
  }
  return { thresholds: Array.isArray(fallback) ? fallback : [], note: fallbackNote, ...units }
}
