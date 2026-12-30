// Opt-in badge sharing: turns a badge the tracker saw into a sample for the
// server (shared/badgeSamples.ts), so the developer can see how well badge
// reading works and improve it. Only used when the user has turned sharing on
// in the tracker card; nothing else from the screen is ever sent.

import { parseBadgeLabel } from './badgeReader'
import type { BadgeMatch, Learned } from './badgeMemory'
import type { Picture, Reading } from './types'
import type { CreateBadgeSampleInput } from '@season-sprint/shared'

/**
 * Kept per account, because browsers are shared and each person decides for
 * themselves. `user` is from currentUser(). It used to be one setting for the whole
 * browser, without a user in the key: that one is ignored, as it doesn't say whose it was.
 */
export const shareKey = (user: string | null) => `season-sprint:screen-tracker:share-badges:${user}`

export function loadShareSetting(user: string | null): boolean {
  try {
    return !!user && localStorage.getItem(shareKey(user)) === '1'
  } catch {
    return false // the browser may block even looking at localStorage
  }
}

/** Returns whether it was remembered. */
export function saveShareSetting(user: string | null, on: boolean): boolean {
  if (!user) return false
  try {
    if (on) localStorage.setItem(shareKey(user), '1')
    else localStorage.removeItem(shareKey(user))
    return true
  } catch {
    // Not remembered; sharing stays on for this page only.
    return false
  }
}

/** The thumbnail as base64 WebP (PNG where WebP isn't encoded). */
export async function encodeThumb(thumb: Picture): Promise<Pick<CreateBadgeSampleInput, 'image' | 'imageType'>> {
  const canvas = new OffscreenCanvas(thumb.w, thumb.h)
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(thumb.data), thumb.w, thumb.h), 0, 0)
  let blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { image: btoa(bin), imageType: blob.type as CreateBadgeSampleInput['imageType'] }
}

const round = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000)

/**
 * Sample payload (without the image). match: identify() result; knownLabel: the badge
 * the numbers gave (or null).
 */
export function buildSample({
  kind,
  reading,
  match,
  knownLabel = null,
  userLabel = null,
  decidedLabel = null,
  learn = { event: 'none', confirmations: 0 },
  width,
  height,
  sessionId,
  clientVersion = '',
}: {
  kind: CreateBadgeSampleInput['kind']
  reading: Pick<Reading, 'mode' | 'value' | 'maxValue' | 'badge'>
  match?: BadgeMatch | null
  knownLabel?: string | null
  userLabel?: string | null
  decidedLabel?: string | null
  learn?: Learned
  width: number
  height: number
  sessionId: string
  clientVersion?: string
}): Omit<CreateBadgeSampleInput, 'image' | 'imageType'> {
  const b: Partial<NonNullable<Reading['badge']>> = reading.badge || {}
  return {
    consent: true,
    mode: reading.mode === 'ranked' ? 'ranked' : 'world-tour',
    kind,
    required: reading.maxValue ?? 0,
    inRank: reading.value ?? 0,
    tierRead: b.tier ?? null,
    tierScore: round(b.tierScore),
    predictedMetal: match?.metal ?? null,
    predictedScore: match?.metal ? round(match.score) : null,
    secondMetal: match?.secondMetal ?? null,
    secondScore: match?.secondMetal ? round(match.secondScore) : null,
    templateSource: match?.metal ? match.source : 'none',
    knownLabel: parseBadgeLabel(knownLabel) ? knownLabel : null,
    userLabel: parseBadgeLabel(userLabel) ? userLabel : null,
    decidedLabel: parseBadgeLabel(decidedLabel) ? decidedLabel : null,
    learnEvent: learn.event,
    confirmations: learn.confirmations,
    captureWidth: width || 0,
    captureHeight: height || 0,
    sessionId,
    clientVersion,
  }
}
