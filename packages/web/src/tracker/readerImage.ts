// The screen reader's pictures: cutting them out, and finding the colours the
// game writes in.

import type { Picture } from './types'

/** Which pixels have a colour: 0 or 1 each. */
export interface Mask {
  w: number
  h: number
  data: Uint8Array
}

/** How much of a colour each pixel has, 0 to 1. */
export interface Ink {
  w: number
  h: number
  data: Float32Array
}

export const int = Math.trunc // Python int() on a float
export const round3 = (v: number) => Math.round(v * 1000) / 1000

export function maskSum(m: Pick<Mask, 'data'>): number {
  let s = 0
  for (let i = 0; i < m.data.length; i++) s += m.data[i]
  return s
}

/** Sub-rectangle of an RGBA image, clamped like a numpy slice. */
export function crop(img: Picture, x0: number, y0: number, x1: number, y1: number): Picture {
  x0 = Math.max(0, x0)
  y0 = Math.max(0, y0)
  x1 = Math.min(img.w, x1)
  y1 = Math.min(img.h, y1)
  const w = Math.max(0, x1 - x0)
  const h = Math.max(0, y1 - y0)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * img.w + x0) * 4
    data.set(img.data.subarray(from, from + w * 4), y * w * 4)
  }
  return { w, h, data }
}

function yellowMask(img: Picture): Mask {
  const n = img.w * img.h
  const out = new Uint8Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    const r = d[i * 4],
      g = d[i * 4 + 1],
      b = d[i * 4 + 2]
    out[i] = r > 190 && g > 130 && b < 110 && r - b > 110 ? 1 : 0
  }
  return { w: img.w, h: img.h, data: out }
}

// Colourblind settings recolour the accent the reader looks for: the score
// value turns pale cyan (~198,244,255) and, under some settings, so does the
// MODES tab. The panel behind the value is blue-grey (b - r ~ 50), so cyan is
// told apart from it by brightness and from white text by b - r.
function cyanMask(img: Picture): Mask {
  const n = img.w * img.h
  const out = new Uint8Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    const r = d[i * 4],
      g = d[i * 4 + 1],
      b = d[i * 4 + 2]
    out[i] = g > 200 && b > 220 && b - r > 30 && g - r > 20 ? 1 : 0
  }
  return { w: img.w, h: img.h, data: out }
}

export function whiteMask(img: Picture, threshold = 200): Mask {
  const n = img.w * img.h
  const out = new Uint8Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    out[i] = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) > threshold ? 1 : 0
  }
  return { w: img.w, h: img.h, data: out }
}

export const clip01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function yellowInk(img: Picture): Ink {
  const n = img.w * img.h
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = clip01((img.data[i * 4] - img.data[i * 4 + 2] - 60) / 120)
  return { w: img.w, h: img.h, data: out }
}

function cyanInk(img: Picture): Ink {
  const n = img.w * img.h
  const out = new Float32Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    const r = d[i * 4],
      g = d[i * 4 + 1],
      b = d[i * 4 + 2]
    out[i] = clip01((Math.min(g, b) - 150) / 70) * clip01((b - r - 10) / 35)
  }
  return { w: img.w, h: img.h, data: out }
}

export function whiteInk(img: Picture, lo = 130, span = 90): Ink {
  const n = img.w * img.h
  const out = new Float32Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) out[i] = clip01((Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - lo) / span)
  return { w: img.w, h: img.h, data: out }
}

export const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]

// How strongly a pixel leans towards each accent, for chroma-safe reading.
const YELLOW_CHROMA = (d: Uint8ClampedArray, i: number) => d[i] - d[i + 2] // r - b
const CYAN_CHROMA = (d: Uint8ClampedArray, i: number) => d[i + 2] - d[i] // b - r

export interface Accent {
  name: string
  mask: (img: Picture) => Mask
  ink: (img: Picture) => Ink
  /** How strongly the pixel at `i` leans towards it, `fullChroma` at most. */
  chroma: (d: Uint8ClampedArray, i: number) => number
  fullChroma: number
}

// The colours the MODES tab and the score value can be drawn in, tried in
// order: the game's default, then the colourblind settings' cyan.
export const ACCENTS: Accent[] = [
  {
    name: 'yellow',
    mask: yellowMask,
    ink: yellowInk,
    chroma: YELLOW_CHROMA,
    fullChroma: 80,
  },
  {
    name: 'cyan',
    mask: cyanMask,
    ink: cyanInk,
    chroma: CYAN_CHROMA,
    fullChroma: 40,
  },
]
