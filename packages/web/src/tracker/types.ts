import type { HeaderName } from './readerTemplates'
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

/** What was read from one frame. */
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
  /** The colour the value was found in: "yellow", or "cyan" (colourblind settings). */
  accent: string | null
  verdict: string
}

/** Where a header was found. */
export interface HeaderPlace<N = HeaderName> {
  name: N
  x: number
  y: number
  w: number
  h: number
  score: number
}

/** The numbers under a header, or why there are none. */
export type ScoreRead<Max = number | null> =
  | { value: number; maxValue: Max; accent?: string; why?: undefined }
  | {
      why: string
      accent?: string
      /** What was there, if it was numbers but not as they should be (see formatCheck.ts). */
      shown?: Reading['shown']
    }

/** A saved score, and its day (YYYY-MM-DD). */
export interface SavedScore {
  day: string
  value: number
}

/** A score's numbers in a form the tracker doesn't know. */
export interface UnknownFormat {
  value: number
  maxValue: number | null
}

/** What the page tells the worker. */
export type ToWorker =
  | { type: 'init'; files: Record<string, ArrayBuffer> }
  | { type: 'stream'; readable: ReadableStream<VideoFrame> }
  | { type: 'frame'; bitmap: ImageBitmap }
  /** The last saved ranked score. */
  | { type: 'anchor'; ranked: number | null }
  | { type: 'preview' }
  | { type: 'snapshot' }
  | { type: 'stop' }

/** A reading, how long it took and the size of the captured picture. */
export interface ReadingMessage {
  type: 'reading'
  reading: Reading
  ms: number
  width: number
  height: number
  /** Date.now() */
  at: number
}

/** What the worker tells the page. */
export type FromWorker =
  | { type: 'ready' }
  | ReadingMessage
  | { type: 'preview'; bitmap: ImageBitmap; meanLuma: number }
  | { type: 'snapshot'; blob: Blob }
  | { type: 'error'; message: string }
  | { type: 'ended' }
