// World Tour badge reading for the web screen tracker.
//
// From Gold 2 up every badge needs 24,000 fans, so "X / 24,000" doesn't say
// which badge you're on. The badge left of the panel does: its tier number
// (1-4, the circle at the bottom, read with the ranked tier digits) and its
// metal (the colour of the frame). The metal is matched against templates the
// tracker learns on the user's own machine (see badgeMemory.ts): Bronze, Silver
// and Gold from reads below 24,000, where the readout names the badge, and the
// rest from the user's answers to a "which badge is this?" prompt.
//
// The badges sit where the ranked ones do: TIER_DX either side of the score
// header's centre. Geometry is at 2560x1440 and scales like everything else.

import type { Descriptor, Metal, Picture } from './types'

export const METALS: readonly Metal[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Emerald']

// Badge crop, relative to the header's top and the badge's centre line.
export const BADGE_HALF_W = 72
export const BADGE_TOP = -38 // above the header's top
export const BADGE_H = 150 // stops above the tier circle (one template per metal)
// The picture shown and shared reaches further down, to include the tier
// number, so the user (and a reviewer) can see the whole badge.
export const PICTURE_H = 206
// Descriptor: the crop averaged down to GRID x GRID cells, keeping the
// diamond-shaped frame and dropping the corners (map background) and the
// centre (the season text, "S12", which changes every season).
export const GRID = 18
const CENTRE_U = 0.55
const CENTRE_V = 0.3
// Picture kept for the prompt and (opt-in) sharing.
export const THUMB_W = 96
export const THUMB_H = Math.round((THUMB_W * PICTURE_H) / (2 * BADGE_HALF_W)) // 137

const CELL_MASK = (() => {
  const m = []
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const u = ((gx + 0.5) / GRID) * 2 - 1
      const v = ((gy + 0.5) / GRID) * 2 - 1
      const inDiamond = Math.abs(u) + Math.abs(v) <= 1
      const inCentre = Math.abs(u) < CENTRE_U && Math.abs(v) < CENTRE_V
      m.push(inDiamond && !inCentre)
    }
  }
  return m
})()
export const DESCRIPTOR_LEN = CELL_MASK.filter(Boolean).length * 3

/** 1-based badge number (Bronze 4 = 1 … Emerald 1 = 24) from metal + tier. */
export function badgeNumber(metal: Metal, tier: number): number | null {
  const i = METALS.indexOf(metal)
  if (i < 0 || !(tier >= 1 && tier <= 4)) return null
  return i * 4 + (5 - tier)
}

/** "Platinum 4" for badge n. */
export function badgeLabel(n: number): string | null {
  if (!(n >= 1 && n <= 24)) return null
  return `${METALS[Math.floor((n - 1) / 4)]} ${4 - ((n - 1) % 4)}`
}

/** { metal, tier } from "Platinum 4". */
export function parseBadgeLabel(label: string | null | undefined): { metal: Metal; tier: number } | null {
  const m = /^(\w+) ([1-4])$/.exec(label || '')
  if (!m || !METALS.includes(m[1] as Metal)) return null
  return { metal: m[1] as Metal, tier: Number(m[2]) }
}

/** Box-average an RGBA image down to w x h RGB floats (row-major, 3 per cell). */
function boxDown(img: Picture, w: number, h: number) {
  const out = new Float32Array(w * h * 3)
  for (let gy = 0; gy < h; gy++) {
    const y0 = Math.floor((gy * img.h) / h)
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * img.h) / h))
    for (let gx = 0; gx < w; gx++) {
      const x0 = Math.floor((gx * img.w) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * img.w) / w))
      let r = 0,
        g = 0,
        b = 0,
        n = 0
      for (let y = y0; y < y1 && y < img.h; y++) {
        let i = (y * img.w + x0) * 4
        for (let x = x0; x < x1 && x < img.w; x++, i += 4) {
          r += img.data[i]
          g += img.data[i + 1]
          b += img.data[i + 2]
          n++
        }
      }
      const o = (gy * w + gx) * 3
      out[o] = n ? r / n : 0
      out[o + 1] = n ? g / n : 0
      out[o + 2] = n ? b / n : 0
    }
  }
  return out
}

type Rect = [x0: number, y0: number, x1: number, y1: number]

/** Badge crop rectangle in the region's coordinates. */
export function badgeRect(badgeCx: number, headerTop: number, s: number): Rect {
  return [
    Math.round(badgeCx - BADGE_HALF_W * s),
    Math.round(headerTop + BADGE_TOP * s),
    Math.round(badgeCx + BADGE_HALF_W * s),
    Math.round(headerTop + (BADGE_TOP + BADGE_H) * s),
  ]
}

/** Picture rectangle: the badge crop plus the tier number below it. */
export function pictureRect(badgeCx: number, headerTop: number, s: number): Rect {
  const [x0, y0, x1] = badgeRect(badgeCx, headerTop, s)
  return [x0, y0, x1, Math.round(headerTop + (BADGE_TOP + PICTURE_H) * s)]
}

/** Descriptor (plain array of RGB values, 0-255) of a badge crop. */
export function badgeDescriptor(img: Picture): Descriptor {
  const cells = boxDown(img, GRID, GRID)
  const out: Descriptor = []
  for (let i = 0; i < CELL_MASK.length; i++) {
    if (!CELL_MASK[i]) continue
    out.push(Math.round(cells[i * 3]), Math.round(cells[i * 3 + 1]), Math.round(cells[i * 3 + 2]))
  }
  return out
}

/** A small RGBA copy of the crop, for the prompt and sharing. */
export function badgeThumb(img: Picture): Picture {
  const rgb = boxDown(img, THUMB_W, THUMB_H)
  const data = new Uint8ClampedArray(THUMB_W * THUMB_H * 4)
  for (let i = 0; i < THUMB_W * THUMB_H; i++) {
    data[i * 4] = rgb[i * 3]
    data[i * 4 + 1] = rgb[i * 3 + 1]
    data[i * 4 + 2] = rgb[i * 3 + 2]
    data[i * 4 + 3] = 255
  }
  return { w: THUMB_W, h: THUMB_H, data }
}

/** 1 = identical, ~0.6 = a different metal (mean absolute RGB difference). */
export function badgeSimilarity(a: Descriptor | null | undefined, b: Descriptor | null | undefined): number {
  if (!a || !b || a.length !== b.length || !a.length) return 0
  let d = 0
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i])
  return 1 - d / a.length / 128
}

/** The metal a badge looks most like, and the next. Null without templates. */
export interface MetalMatch {
  metal: Metal | null
  score: number
  secondMetal: Metal | null
  secondScore: number
}

/** Best metal for a descriptor against templates. */
export function matchMetal(desc: Descriptor, metals: Partial<Record<Metal, { desc: Descriptor }>>): MetalMatch {
  let best: MetalMatch = { metal: null, score: 0, secondMetal: null, secondScore: 0 }
  for (const [metal, t] of Object.entries(metals || {}) as [Metal, { desc: Descriptor }][]) {
    const score = badgeSimilarity(desc, t.desc)
    if (score > best.score) {
      best = { metal, score, secondMetal: best.metal, secondScore: best.score }
    } else if (score > best.secondScore) {
      best.secondMetal = metal
      best.secondScore = score
    }
  }
  return best
}
