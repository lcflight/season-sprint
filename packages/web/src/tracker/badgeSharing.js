// Opt-in badge sharing: turns a badge the tracker saw into a sample for the
// server (shared/badgeSamples.ts), so the developer can see how well badge
// reading works and improve it. Only used when the user has turned sharing on
// in the tracker card; nothing else from the screen is ever sent.

import { parseBadgeLabel } from './badgeReader'

/**
 * Kept per account, because browsers are shared and each person decides for
 * themselves. `user` is from currentUser(). It used to be one setting for the whole
 * browser, without a user in the key: that one is ignored, as it doesn't say whose it was.
 */
export const shareKey = (user) => `season-sprint:screen-tracker:share-badges:${user}`

export function loadShareSetting(user) {
  try {
    return !!user && localStorage.getItem(shareKey(user)) === '1'
  } catch {
    return false // the browser may block even looking at localStorage
  }
}

/** Returns whether it was remembered. */
export function saveShareSetting(user, on) {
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

/** The thumbnail ({ w, h, data } RGBA) as base64 WebP (PNG where WebP isn't encoded). */
export async function encodeThumb(thumb) {
  const canvas = new OffscreenCanvas(thumb.w, thumb.h)
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(thumb.data), thumb.w, thumb.h), 0, 0)
  let blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { image: btoa(bin), imageType: blob.type }
}

const round = (v) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000)

/**
 * Sample payload (without the image). kind: "known" | "auto" | "prompt".
 * match: identify() result; knownLabel: the badge the numbers gave (or null).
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
}) {
  const b = reading.badge || {}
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
