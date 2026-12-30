import type { BADGE_METALS, GameMode } from '@season-sprint/shared'

/** The metal of a badge; Ranked calls it the league. */
export type Metal = (typeof BADGE_METALS)[number]

/** An RGBA picture. */
export interface Picture {
  w: number
  h: number
  data: Uint8ClampedArray
}

/** What a badge looks like, as numbers to compare: see badgeDescriptor. */
export type Descriptor = number[]

/** The current badge, left of the score panel on the MODES tab. */
export interface BadgeRead {
  /** 1-4, or null if it can't be read. */
  tier: number | null
  tierScore: number | null
  nextTier: number | null
  // Null if the badge is off the picture
  desc: Descriptor | null
  /** Its picture, tier number included. */
  thumb: Picture | null
}

/** What was read from one frame: see newReading in screenReader.js. */
export interface Reading {
  /** Empty until a screen is recognised. */
  screen: '' | 'modes' | 'post'
  onModes: boolean
  gateScore: number
  header: string | null
  headerScores: Record<string, number>
  /** As shown: World Tour = fans in this badge. */
  value: number | null
  maxValue: number | null
  /** What to record: the season total. */
  total: number | null
  /** As read, kept even if refused (see formatCheck.ts). */
  shown: { value: number | null; maxValue: number | null } | null
  /** Ranked: the badge's tier (1-4) if both badges agree. */
  tier: number | null
  badge: BadgeRead | null
  /** World Tour "/ 24,000": the total depends on the badge. */
  needsBadge: boolean
  mode: GameMode | null
  /** The colour the value was found in. */
  accent: string | null
  verdict: string
}

/** A saved score, and its day (YYYY-MM-DD). */
export interface SavedScore {
  day: string
  value: number
}
