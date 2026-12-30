// Notices when the game's score numbers stop looking the way the tracker
// expects (new rank sizes, a new layout). Such reads are refused, so without
// a warning the score would just silently stop updating. A second number that
// can't be read at all (maxValue null) is usually a small or unclear picture.

import type { Reading } from './types'

type Read = Pick<Reading, 'screen' | 'mode' | 'total' | 'shown' | 'needsBadge'>

const RANKED_TIER_MAX = 2499 // "X / 2,499" is known even when it can't be placed
// A fade or a one-off misread must not warn: the same max has to stay up for
// this long, over at least this many reads in a row.
export const FORMAT_WARN_MS = 3000
export const FORMAT_WARN_READS = 5

/** The { value, maxValue } on screen if the reader refused its format, else null. */
export function unknownFormat(r: Read): Reading['shown'] {
  if (!r.shown || r.total !== null || r.needsBadge) return null
  if (r.mode === 'ranked' && r.shown.maxValue === RANKED_TIER_MAX) return null
  return r.shown
}

/** Watches reads in order. `at` is in ms. */
export function createFormatCheck() {
  let streak: { key: string; since: number; reads: number } | null = null
  return {
    /** 'ok' (format known), 'unknown' (steadily not), or null (can't say yet). */
    check(r: Read, at: number): 'ok' | 'unknown' | null {
      const shown = unknownFormat(r)
      if (!shown) {
        streak = null
        return r.shown ? 'ok' : null
      }
      const key = `${r.screen}|${r.mode}|${shown.maxValue}`
      if (streak?.key !== key) streak = { key, since: at, reads: 0 }
      streak.reads++
      return streak.reads >= FORMAT_WARN_READS && at - streak.since >= FORMAT_WARN_MS ? 'unknown' : null
    },
  }
}
