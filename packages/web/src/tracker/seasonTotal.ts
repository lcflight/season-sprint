// From the numbers on the screen to the season total to record.

import { fansTotalFromReadout, FANS_CAP } from '@/utils/fans'
import type { Reading } from './types'

// Ranked (Season 12+): leagues of 10,000 RS in four tiers of 2,500, Tier 4
// lowest. See ranked_total in screen_reader.py for why the steps are capped.
export const RANKED_TIER = 2500
const RANKED_LEAGUE = 4 * RANKED_TIER
const RANKED_LEAGUES = 5
const RANKED_MAX_STEP = 2000
const RANKED_MAX_STEP_NO_TIER = 1000
const RANKED_TOP = RANKED_LEAGUES * RANKED_LEAGUE // end of Diamond 1

/**
 * Season rank score from the ranked readout. The game has shown it two ways:
 *   "27,710 / 29,999"  the season total, up to the end of the tier. Needs no
 *                      saved score; the badge tier (if read) must agree.
 *   "189 / 2,499"      RS within the tier (early Season 12; also Bronze 4 in
 *                      the other form). Placed by the tier and anchor.
 * tier: the badge tier (1-4) or null; anchor: the last saved ranked score.
 * Returns the total, or null, and a text about it.
 */
export function rankedTotal(
  value: number,
  maxValue: number | null,
  tier: number | null,
  anchor: number | null | undefined,
): [number | null, string] {
  if (maxValue !== RANKED_TIER - 1) {
    const shown = maxValue !== null ? `${value} / ${maxValue}` : `${value} (no max)`
    const end = maxValue! + 1
    if (
      maxValue === null ||
      end % RANKED_TIER !== 0 ||
      end > RANKED_TOP ||
      value < end - RANKED_TIER ||
      value > maxValue
    ) {
      return [null, `${shown} isn't a ranked tier`]
    }
    const shownTier = 4 - ((end / RANKED_TIER - 1) % 4)
    if (tier !== null && tier !== shownTier) {
      return [null, `${shown} is tier ${shownTier}, but the badge reads tier ${tier}`]
    }
    return [value, `${value} RS`]
  }
  if (anchor === null || anchor === undefined || anchor < 0) {
    return [null, 'no saved ranked score to place it from (enter it once in the app)']
  }
  const [base, step, n, limit] =
    tier !== null
      ? [(4 - tier) * RANKED_TIER + value, RANKED_LEAGUE, RANKED_LEAGUES, RANKED_MAX_STEP]
      : [value, RANKED_TIER, 4 * RANKED_LEAGUES, RANKED_MAX_STEP_NO_TIER]
  const k = Math.min(n - 1, Math.max(0, Math.floor((anchor - base + Math.floor(step / 2)) / step)))
  const total = base + k * step
  const off = Math.abs(total - anchor)
  if (off > limit) {
    return [null, `nearest fit ${total} is ${off} from the saved ${anchor} (limit ${limit}) — update it in the app`]
  }
  return [total, `${total} RS`]
}

/** Completes a reading that has its value. */
export function finish(r: Reading, rankedAnchor: number | null | undefined): Reading {
  r.shown = { value: r.value, maxValue: r.maxValue }
  if (r.mode === 'ranked') {
    const [total, why] = rankedTotal(r.value!, r.maxValue, r.tier, rankedAnchor)
    if (total === null) {
      r.verdict = `${r.verdict} — ${why}, not saving`
      return r
    }
    r.total = total
    r.verdict = `${r.verdict} = ${why}`
    return r
  }
  if (r.mode !== 'world-tour') {
    r.total = r.value
    return r
  }
  if (r.maxValue === FANS_CAP && r.value! <= FANS_CAP) {
    // Gold 2 through Emerald 1 all need 24,000: the readout alone can't say
    // which. The tracker names the badge from r.badge (MODES) or the last
    // saved total (post-match); see useScreenTracker.js.
    r.needsBadge = true
    r.verdict = `${r.verdict} — badge from Gold 2 up, identifying it`
    return r
  }
  const total = r.maxValue !== null ? fansTotalFromReadout(r.value!, r.maxValue) : null
  if (total === null) {
    const shown = r.maxValue !== null ? `${r.value} / ${r.maxValue}` : `${r.value} (no max)`
    r.verdict = `${r.verdict} — ${shown} isn't a World Tour badge's fans, rejecting`
    r.value = r.maxValue = null
    return r
  }
  r.total = total
  r.verdict = `${r.verdict} = ${total} fans this season`
  return r
}
