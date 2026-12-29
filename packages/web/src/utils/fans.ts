// World Tour "fans" (Season 12 onward).
//
// Fans replaced World Tour points in Season 12. The game no longer shows a
// season total: the "X / Y" readout is fans earned since entering the current
// badge / fans that badge needs. Badge n (Bronze 4 = 1 … Emerald 1 = 24) needs
// 2,000·(n+1) fans (Bronze 2 = 8,000 and Silver 1 = 18,000 in game) until that
// reaches 24,000 at Gold 2; every badge from Gold 2 up to Emerald 2 needs
// 24,000. Emerald 1 is the end: it shows the season total, 444,000 / 444,000. So:
//
//   fans to enter badge n  =  1,000 · n · (n+1)                n ≤ 11 (Gold 2)
//                          =  132,000 + 24,000 · (n-11)        n > 11
//   season total           =  that + X
//
// These are the wiki's "Total Fans" (https://www.thefinals.wiki/wiki/World_Tour):
// Bronze 4 itself takes 2,000, so a season starts unranked. Unranked is badge 0
// here, "X / 2,000".
//
// Below Gold 2, Y alone identifies the badge. "/ 24,000" is any of the 13
// capped badges, so the caller must also say which (the badge picker in the
// entry forms, the badge read off the screen in the tracker).
//
// Everything in the app (graph, pace, goals) works on the season total.

export const FANS_STEP = 2000
export const FANS_BADGES = 24
// The most a badge ever needs, and the first badge that needs it (Gold 2).
export const FANS_CAP = 24000
export const FANS_CAP_BADGE = FANS_CAP / FANS_STEP - 1

export const FANS_BADGE_NAMES = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Emerald'].flatMap((metal) =>
  [4, 3, 2, 1].map((tier) => `${metal} ${tier}`),
)

/** "Gold 2" for badge n; "Unranked" for 0. */
export const fansBadgeName = (n: number): string => (n === 0 ? 'Unranked' : FANS_BADGE_NAMES[n - 1])

// The smallest and largest "Y" (unranked, Gold 2 onward).
export const FANS_MIN_REQUIRED = FANS_STEP
export const FANS_MAX_REQUIRED = FANS_CAP

/** The "Y" badge n shows (n is 1-based; 0 = unranked). Emerald 1 shows the top total. */
export function fansRequired(n: number): number {
  if (n === FANS_BADGES) return fansToEnter(n)
  return Math.min(FANS_STEP * (n + 1), FANS_CAP)
}

/** Season-total fans at the moment you enter badge n (n is 1-based; 0 = unranked). */
export function fansToEnter(n: number): number {
  if (n <= FANS_CAP_BADGE) return (FANS_STEP / 2) * n * (n + 1)
  return fansToEnter(FANS_CAP_BADGE) + FANS_CAP * (n - FANS_CAP_BADGE)
}

/**
 * Where the third fans table (Dec 2026) put badge n: it left out the 2,000 fans
 * Bronze 4 takes. Only used to move goals saved on it.
 */
export function zeroBasedFansToEnter(n: number): number {
  return fansToEnter(n) - FANS_STEP
}

/**
 * Where the second fans table (Oct–Dec 2026) put badge n: it kept adding
 * 2,000 per badge past Gold 2. Only used to move goals saved on it.
 */
export function uncappedFansToEnter(n: number): number {
  return (FANS_STEP / 2) * (n - 1) * (n + 2)
}

/**
 * Where the first fans table (before Oct 2026's fix) put badge n: it had every
 * badge one requirement too low. Only used to move goals saved on it.
 */
export function legacyFansToEnter(n: number): number {
  return (FANS_STEP / 2) * n * (n - 1)
}

/** The badges (1-based; 0 = unranked) whose requirement is Y: one below the cap, 13 at it. */
export function fansBadgesFor(required: number): number[] {
  const y = Number(required)
  if (!Number.isInteger(y) || y <= 0 || y % FANS_STEP !== 0) return []
  if (y === FANS_CAP) {
    return Array.from({ length: FANS_BADGES - FANS_CAP_BADGE }, (_, i) => FANS_CAP_BADGE + i)
  }
  if (y === fansToEnter(FANS_BADGES)) return [FANS_BADGES]
  const n = y / FANS_STEP - 1
  return n >= 0 && n < FANS_CAP_BADGE ? [n] : []
}

/**
 * Season-total fans from the in-game "X / Y" readout, or null when it doesn't
 * describe a real badge (Y not a requirement the game shows, or X > Y). At
 * "/ 24,000" pass the badge (1-based); without it the readout is ambiguous and
 * this returns null.
 */
export function fansTotalFromReadout(
  inRank: number,
  required: number,
  badge: number | string | null = null,
): number | null {
  const x = Number(inRank)
  const y = Number(required)
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > y) return null
  const options = fansBadgesFor(y)
  let n
  if (badge === null || badge === undefined || badge === '') {
    if (options.length !== 1) return null
    n = options[0]
  } else {
    n = Number(badge)
    if (!options.includes(n)) return null
  }
  // Finished: "444,000 / 444,000" is already the season total.
  if (n === FANS_BADGES) return x === y ? x : null
  return fansToEnter(n) + x
}

/** The in-game "X / Y": `inRank` of `required`, in badge `badge` (1-based; 0 = unranked). */
export interface FansReadout {
  inRank: number
  required: number
  badge: number
}

/** The in-game readout for a season total. */
export function fansReadoutFromTotal(total: number): FansReadout {
  const t = Math.max(0, Math.floor(Number(total) || 0))
  const top = fansToEnter(FANS_BADGES)
  if (t >= top) return { inRank: top, required: top, badge: FANS_BADGES }
  let n = 0
  while (n < FANS_BADGES && t >= fansToEnter(n + 1)) n++
  return { inRank: t - fansToEnter(n), required: fansRequired(n), badge: n }
}
