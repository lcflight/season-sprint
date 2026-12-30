// The badges either side of a score panel on the MODES tab: the tier number on
// them, and what the current one looks like.

import { badgeRect, pictureRect, badgeDescriptor, badgeThumb } from './badgeReader'
import { classifyDigit, components, glyphImage } from './cutDigits'
import { clip01, crop, int, luma, round3 } from './readerImage'
import type { Glyphs } from './readerTemplates'
import type { BadgeRead, Picture } from './types'

// Ranked badge tier number (see TIER_* in screen_reader.py).
const TIER_DX = 267
const TIER_DY = 130
const TIER_ZONE = 30
const TIER_LUMA_MIN = 90
const TIER_INK_LO = 50
const TIER_INK_SPAN = 100
const TIER_MIN = 0.75
const TIER_MARGIN = 0.1

/** Tier number (1-4) on the badge whose tier circle is near (cx, cy) in img. */
function readBadgeTier(
  img: Picture,
  cx: number,
  cy: number,
  s: number,
  tiers: Glyphs,
): [tier: number | null, best: number, second: number] {
  const zr = int(TIER_ZONE * s)
  const x0 = Math.max(0, int(cx) - zr)
  const y0 = Math.max(0, int(cy) - zr)
  const x1 = Math.min(img.w, int(cx) + zr)
  const y1 = Math.min(img.h, int(cy) + zr)
  if (x1 - x0 < 4 || y1 - y0 < 4) return [null, 0, 0]
  const zone = crop(img, x0, y0, x1, y1)
  const n = zone.w * zone.h
  const lum = new Float64Array(n)
  const bright = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    lum[i] = luma(zone.data, i * 4)
    bright[i] = lum[i] > TIER_LUMA_MIN ? 1 : 0
  }
  const comps = components({ w: zone.w, h: zone.h, data: bright }).filter(
    (c) => 11 * s <= c.h && c.h <= 24 * s && c.w <= c.h && c.x0 > 0 && c.y0 > 0 && c.x1 < zone.w && c.y1 < zone.h,
  )
  if (!comps.length) return [null, 0, 0]
  const lx = cx - x0
  const ly = cy - y0
  let c: (typeof comps)[number] | null = null
  let bestD = Infinity
  for (const k of comps) {
    const dist = Math.abs((k.x0 + k.x1) / 2 - lx) + Math.abs((k.y0 + k.y1) / 2 - ly)
    if (dist < bestD) {
      bestD = dist
      c = k
    }
  }
  const ink = { w: zone.w, h: zone.h, data: Float32Array.from(lum, (v) => clip01((v - TIER_INK_LO) / TIER_INK_SPAN)) }
  const [d, best, second] = classifyDigit(glyphImage(ink, c!), tiers, TIER_MIN, TIER_MARGIN)
  return [d !== null ? Number(d) : null, best, second]
}

/**
 * Current tier from the badges either side of the ranked header (at hx, hy,
 * width tw, in img). Both must be read and agree. Returns the tier and a text about it.
 */
export function badgeTier(
  img: Picture,
  hx: number,
  hy: number,
  tw: number,
  s: number,
  tiers: Glyphs,
): [number | null, string] {
  if (Object.keys(tiers).length < 2) return [null, 'tier templates not installed']
  const cx = hx + tw / 2
  const cy = hy + TIER_DY * s
  const [a] = readBadgeTier(img, cx - TIER_DX * s, cy, s, tiers)
  const [b] = readBadgeTier(img, cx + TIER_DX * s, cy, s, tiers)
  const shown = `badges ${a ?? '?'} → ${b ?? '?'}`
  if (a === null || b === null || !(b === a - 1 || (a === 1 && b === 4))) return [null, `tier unknown (${shown})`]
  return [a, `tier ${a} (${shown})`]
}

/**
 * The current badge (left of the World Tour or ranked panel): its tier number,
 * plus a descriptor and small picture of the badge for matching its metal
 * (badgeReader.ts). The right badge is the next one.
 */
export function readBadge(img: Picture, hx: number, hy: number, tw: number, s: number, tiers: Glyphs): BadgeRead {
  const cx = hx + tw / 2
  const left = cx - TIER_DX * s
  let tier: number | null = null
  let tierScore: number | null = null
  let nextTier: number | null = null
  if (Object.keys(tiers).length >= 2) {
    const current = readBadgeTier(img, left, hy + TIER_DY * s, s, tiers)
    tier = current[0]
    tierScore = current[1]
    nextTier = readBadgeTier(img, cx + TIER_DX * s, hy + TIER_DY * s, s, tiers)[0]
    // The next badge is one tier up (or Tier 4 of the next metal); if it's
    // read and disagrees, trust neither.
    if (tier !== null && nextTier !== null && !(nextTier === tier - 1 || (tier === 1 && nextTier === 4))) {
      tier = null
    }
  }
  const [x0, y0, x1, y1] = badgeRect(left, hy, s)
  const c = crop(img, x0, y0, x1, y1)
  if (c.w < 8 || c.h < 8) return { tier, tierScore, nextTier, desc: null, thumb: null }
  // The picture (prompt, sharing) includes the tier number; the descriptor
  // doesn't, so one template covers every tier of a metal.
  const [px0, py0, px1, py1] = pictureRect(left, hy, s)
  const pic = crop(img, px0, py0, px1, py1)
  return {
    tier,
    tierScore: tierScore !== null ? round3(tierScore) : null,
    nextTier,
    desc: badgeDescriptor(c),
    thumb: badgeThumb(pic),
  }
}
