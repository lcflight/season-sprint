// Reads numbers from browser captures.
//
// Those store colour at half resolution (4:2:0 video), which smears
// it across small glyphs, and below 1440p neighbouring digits touch. So digits
// aren't cut out one by one: the templates are drawn at the size of the text
// and slid along the line, and the row of digits that explains the picture best
// wins. Brightness is measured against the background just above and below the
// text, so map showing through the hole of a "0" doesn't count as ink. What is
// found must then sit where the game puts it: a hidden digit leaves a gap or
// moves the text off centre.

import { ACCENTS, clip01, crop, int, luma, type Accent, type Ink } from './readerImage'
import { DIGIT_H, DIGIT_W, type Glyphs, type ScoreHeader, type Templates } from './readerTemplates'
import { ncc } from './templateMatch'
import type { HeaderPlace, Picture, ScoreRead } from './types'

/** A glyph drawn at one offset. */
interface Stamp {
  /** x, y and ink of each pixel that counts, one after the other. */
  px: Float32Array
  /** The sum of its squared ink. */
  energy: number
}

/** The glyphs drawn `h` pixels tall. */
interface GlyphSet {
  h: number
  /** Drawn at every 1/sub pixel. */
  sub: number
  /** `at` has the sub * sub offsets, row by row. */
  list: { d: string; w: number; at: Stamp[] }[]
}

interface LineInk extends Ink {
  /** The column it starts at. */
  x0: number
  /** Ink of whatever colour; `data` has that of the accent's. */
  any: Float32Array
  /** 1 for columns where text can't be told from what's behind it. */
  blind: Uint8Array
}

interface LineDigit {
  d: string
  x: number
  w: number
}

interface LineFit {
  /** How much ink it explains. */
  gain: number
  /** The digits' tops, in 1/sub pixels. */
  y: number
  glyphs: LineDigit[]
}

// Sizes in pixels at 1440p, measured on the screenshots in the tests. top: from
// the header's top to the digits; cap: digit height; comma: the gaps between
// digits that hold a comma (no comma is less, a hidden digit is more); slash:
// from the value to the max, past the "/" (28.9 to 31, and a hidden digit adds
// 7 or more); centre: middle of the numbers from the middle of the header (a
// heart follows the World Tour numbers), give or take 0.8, where a hidden digit
// at either end moves it by 3.5 or more.
const LINE = {
  top: { world_tour: 37.5, ranked: 36.5 },
  cap: 20.5,
  comma: [3.4, 10],
  slash: [26.5, 33],
  centre: { world_tour: -18.9, ranked: 0 },
  offCentre: 2,
}
// The same for the post-match panel's "5,736/8,000", from its header's top and middle.
// The slash is read like a digit there, `slash` pixels at most from the ones beside it.
const POST_LINE = { overlap: 0, top: 51.3, cap: 19.6, comma: [5.8, 11], slash: 5, centre: -30.8, offCentre: 2 }
// Italic digits reach under the next one by up to this share of their width.
const DIGIT_OVERLAP = 0.27
// Text must be brighter than the map behind it by this share of its brightness:
// yellow over the palest islands is by 0.22, or 0.16 in a washed-out picture.
const LINE_CONTRAST = 0.1
// Below this share of a digit's own ink, a match is background.
const LINE_MIN_GAIN = 0.4
// Final check of each digit: its correlation with the template, and the lead
// over the next best digit.
const LINE_MIN = 0.8
const LINE_MARGIN = 0.04

/** The digit templates drawn `h` pixels tall, at every 1/sub pixel offset. */
function drawGlyphs(glyphs: Glyphs, h: number, sub: number): GlyphSet {
  const k = DIGIT_H / h
  const list = Object.entries(glyphs).map(([key, t]) => {
    let c0 = DIGIT_W
    let c1 = 0
    t.forEach((v, i) => {
      if (v < 0.5) return
      c0 = Math.min(c0, i % DIGIT_W)
      c1 = Math.max(c1, (i % DIGIT_W) + 1)
    })
    // Two pixels of room around the glyph: one for the offset, one for its edge.
    const gw = Math.ceil((c1 - c0) / k) + 4
    const gh = Math.ceil(h) + 4
    const at = Array.from({ length: sub * sub }, (_, p) => {
      const m = new Float32Array(gw * gh)
      for (let i = 0; i < m.length * 16; i++) {
        const x = ((i >> 4) % gw) + ((i & 3) + 0.5) / 4 - 2 - (p % sub) / sub
        const y = Math.floor((i >> 4) / gw) + (((i >> 2) & 3) + 0.5) / 4 - 2 - Math.floor(p / sub) / sub
        const tx = Math.floor(x * k + c0)
        const ty = Math.floor(y * k)
        if (tx >= 0 && tx < DIGIT_W && ty >= 0 && ty < DIGIT_H) m[i >> 4] += t[ty * DIGIT_W + tx] / 16
      }
      // Only the glyph and the pixels touching it count, not its neighbours.
      const px: number[] = []
      let energy = 0
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          let near = 0
          for (let yy = Math.max(0, y - 1); yy <= Math.min(gh - 1, y + 1); yy++) {
            for (let xx = Math.max(0, x - 1); xx <= Math.min(gw - 1, x + 1); xx++)
              near = Math.max(near, m[yy * gw + xx])
          }
          if (near > 0.3) px.push(x - 2, y - 2, m[y * gw + x])
          energy += m[y * gw + x] ** 2
        }
      }
      return { px: Float32Array.from(px), energy }
    })
    return { d: key[0], w: (c1 - c0) / k, at }
  })
  return { h, sub, list }
}

const drawn = new WeakMap<Glyphs, GlyphSet>()
function glyphsAt(glyphs: Glyphs, h: number): GlyphSet {
  let set = drawn.get(glyphs)
  if (set?.h !== h) drawn.set(glyphs, (set = drawGlyphs(glyphs, h, h > 25 ? 1 : 2)))
  return set
}

/**
 * Ink (0-1) of the line of digits whose tops are at y0, from column x0 on: how
 * far each pixel is from the background's brightness to the text's own. Null if
 * there is no text of the accent's colour.
 */
function lineInk(img: Picture, y0: number, h: number, x0: number, accent: Accent | null): LineInk | null {
  const s = h / LINE.cap
  const { w } = img
  const lum = new Float32Array(w * img.h)
  const tint = new Float32Array(w * img.h)
  const lit: number[] = []
  for (let y = 0; y < img.h; y++) {
    for (let x = x0; x < w; x++) {
      const i = y * w + x
      lum[i] = luma(img.data, i * 4)
      tint[i] = accent ? clip01(accent.chroma(img.data, i * 4) / accent.fullChroma) : 1
      if (tint[i] > 0.7 && y >= y0 && y < y0 + h) lit.push(lum[i])
    }
  }
  // The text's brightness is that of its brightest strokes, about half a digit.
  const enough = Math.round(40 * s * s)
  if (lit.length <= enough) return null
  const full = Float32Array.from(lit).sort()[lit.length - 1 - enough]
  // Rows between the header and the digits, and between the commas and the bar.
  const rows: number[] = []
  for (let y = 0; y < img.h; y++) {
    const d = (y - y0) / s
    if ((d >= -8 && d < -3) || (d >= 26 && d < 32)) rows.push(y)
  }
  const reach = Math.round(6 * s)
  const blind = new Uint8Array(w)
  const data = new Float32Array(w * img.h)
  const any = new Float32Array(w * img.h)
  for (let x = x0; x < w; x++) {
    const a = Math.max(x0, x - reach)
    const b = Math.min(w, x + reach + 1)
    const near = new Float32Array(rows.length * (b - a))
    rows.forEach((y, k) => near.set(lum.subarray(y * w + a, y * w + b), k * (b - a)))
    near.sort()
    // The brighter part of the background (the map is dotted and has islands).
    const back = Math.max(0.6 * full, near[Math.floor(near.length * 0.75)] ?? 0)
    // No telling text from background here (a pointer's outline, for one).
    if (full - back < LINE_CONTRAST * full) {
      blind[x] = 1
      continue
    }
    for (let i = x; i < data.length; i += w) {
      any[i] = clip01((lum[i] - back) / (full - back))
      data[i] = any[i] * tint[i]
    }
  }
  return { w, h: img.h, x0, data, any, blind }
}

/** Glyph g drawn for position (x, y), in 1/sub pixels: its `px` count from pixel (X, Y). */
function placed(set: GlyphSet, g: GlyphSet['list'][number], x: number, y: number) {
  const X = Math.floor(x / set.sub)
  const Y = Math.floor(y / set.sub)
  const { px, energy } = g.at[(y - Y * set.sub) * set.sub + x - X * set.sub]
  return { X, Y, px, energy }
}

const inkAt = (ink: LineInk, data: Float32Array, x: number, y: number) =>
  x < 0 || x >= ink.w || y < 0 || y >= ink.h ? 0 : data[y * ink.w + x]

/** The row of digits that explains the most ink, with their tops at y (in 1/sub pixels). */
function fitLine(ink: LineInk, set: GlyphSet, y: number, overlap = DIGIT_OVERLAP): LineFit {
  const { sub, list } = set
  const { x0 } = ink
  const n = sub * (ink.w - x0)
  const upTo = new Float64Array(ink.w + 1) // ink in the columns before x
  for (let x = 0; x < ink.w; x++) {
    upTo[x + 1] = upTo[x]
    for (let i = x; i < ink.data.length; i += ink.w) upTo[x + 1] += ink.data[i]
  }
  const best = new Float64Array(n + 1) // most explained by digits ending before i
  const last = new Array<(LineDigit & { from: number }) | null>(n + 1).fill(null)
  for (let i = 1; i <= n; i++) {
    best[i] = best[i - 1]
    for (const g of list) {
      const from = i - Math.round(sub * g.w * (1 - overlap))
      if (from < 0) continue
      const { X, Y, px, energy } = placed(set, g, from + x0 * sub, y)
      // Too little ink here for this digit to reach LINE_MIN_GAIN.
      const inked = upTo[Math.min(ink.w, X + Math.ceil(g.w) + 3)] - upTo[Math.max(0, X - 2)]
      if (inked < ((1 + LINE_MIN_GAIN) / 2) * energy) continue
      let gain = 0
      for (let q = 0; q < px.length; q += 3) {
        const v = px[q + 2]
        if (v) gain += v * (2 * inkAt(ink, ink.data, X + px[q], Y + px[q + 1]) - v)
      }
      if (gain < LINE_MIN_GAIN * energy || best[from] + gain <= best[i]) continue
      best[i] = best[from] + gain
      last[i] = { d: g.d, x: x0 + from / sub, w: g.w, from }
    }
  }
  const glyphs: LineDigit[] = []
  for (let i = n; i > 0;) {
    if (best[i] === best[i - 1]) i--
    else {
      glyphs.unshift(last[i]!)
      i = last[i]!.from
    }
  }
  return { gain: best[n], y, glyphs }
}

/**
 * How well each digit fits where g was found, best first: its digit and correlation.
 * Ink of any colour counts, so a white pointer over part of a yellow digit shows.
 */
function rivals(ink: LineInk, set: GlyphSet, g: LineDigit, y: number): [string, number][] {
  const best: Record<string, number> = {}
  for (const t of set.list) {
    if (t.d === '/') continue // part of a 7; where it stands tells it apart
    const x = Math.round((g.x + (g.w - t.w) / 2) * set.sub)
    for (let k = 0; k < 15; k++) {
      const { X, Y, px } = placed(set, t, x - 2 + (k % 5), y - 1 + Math.floor(k / 5))
      const a = new Float32Array(px.length / 3)
      const b = new Float32Array(px.length / 3)
      for (let q = 0; q < a.length; q++) {
        a[q] = inkAt(ink, ink.any, X + px[q * 3], Y + px[q * 3 + 1])
        b[q] = px[q * 3 + 2]
      }
      best[t.d] = Math.max(best[t.d] ?? -1, ncc(a, b))
    }
  }
  return Object.entries(best).sort((a, b) => b[1] - a[1])
}

/** Why the glyph isn't clearly the digit it was taken for, or null. */
function doubt(ink: LineInk, set: GlyphSet, g: LineDigit, y: number): string | null {
  if (ink.blind.subarray(Math.max(0, Math.floor(g.x) - 1), Math.ceil(g.x + g.w) + 1).includes(1)) {
    return `something bright beside digit '${g.d}'`
  }
  const [[d, best], [, second]] = rivals(ink, set, g, y)
  if (d === g.d && best >= LINE_MIN && best - second >= LINE_MARGIN) return null
  return `unclear digit '${g.d}' (best ${best.toFixed(2)}, next ${second.toFixed(2)})`
}

/** Pixels at 1440p between a digit and the one before it. */
const gapBefore = (glyphs: LineDigit[], i: number, s: number) => (glyphs[i].x - glyphs[i - 1].x - glyphs[i - 1].w) / s

/** Are the gaps between these digits right for "12,345"? */
function spacedRight(glyphs: LineDigit[], s: number, [lo, hi] = LINE.comma): boolean {
  if (!glyphs.length || (glyphs.length > 1 && glyphs[0].d === '0')) return false
  return glyphs.every((_g, i) => {
    if (i === 0) return true
    const gap = gapBefore(glyphs, i, s)
    return (glyphs.length - i) % 3 ? gap < lo : gap >= lo && gap < hi
  })
}

const textOf = (glyphs: LineDigit[]) => glyphs.map((g) => g.d).join('')

/** The digits at the start of `glyphs`, up to the heart or a gap. */
function firstNumber(ink: LineInk, set: GlyphSet, y: number, glyphs: LineDigit[], s: number): LineDigit[] {
  const end = glyphs.findIndex((g, i) => (i && gapBefore(glyphs, i, s) >= LINE.comma[1]) || doubt(ink, set, g, y))
  return end < 0 ? glyphs : glyphs.slice(0, end)
}

/**
 * "2,726 / 8,000" under a MODES header, the value in the accent colour.
 */
export function readModesLine(img: Picture, header: HeaderPlace<ScoreHeader>, s: number, t: Templates): ScoreRead {
  const { name, x: hx, y: hy, w: tw } = header
  const middle = hx + tw / 2 + LINE.centre[name] * s
  // The widest line, "444,000 / 444,000", is 90 pixels either side of the middle.
  const left = Math.max(0, int(middle - 100 * s))
  const top = int(hy + 28 * s)
  const row = crop(img, left, top, int(middle + 100 * s), int(hy + 70 * s))
  const set = glyphsAt(t.digits, LINE.cap * s)
  const y0 = hy + LINE.top[name] * s - top
  let found: (LineFit & { ink: LineInk; accent: string }) | null = null
  for (const accent of ACCENTS) {
    const ink = lineInk(row, y0, set.h, 0, accent)
    if (!ink) continue
    // The header is placed to the pixel, and not always the right one.
    const steps = [0, -1, 1, -2, 2].map((d) => fitLine(ink, set, Math.round(y0 * set.sub) + d))
    const fit = steps.reduce((a, b) => (b.gain > a.gain ? b : a))
    if (!fit.glyphs.length) continue
    found = { ...fit, ink, accent: accent.name }
    break
  }
  if (!found) return { why: 'header found, but no yellow or cyan value under it' }
  const { accent, glyphs, ink, y } = found
  const value = textOf(glyphs)
  for (const g of glyphs) {
    const why = doubt(ink, set, g, y)
    if (why) return { accent, why: `value unreadable: ${why}` }
  }
  if (!spacedRight(glyphs, s)) {
    return { accent, why: `read ${value}, but its commas don't fit — a digit may be missing` }
  }
  const last = glyphs[glyphs.length - 1]
  const end = last.x + last.w
  const from = Math.min(row.w, Math.round(end + (LINE.slash[0] - 3) * s))
  const white = lineInk(row, y0, set.h, from, null)
  const max = white ? firstNumber(white, set, y, fitLine(white, set, y).glyphs, s) : []
  if (!spacedRight(max, s)) {
    const shown = { value: Number(value), maxValue: null }
    return { accent, shown, why: `read ${value}, but the max after it is unreadable` }
  }
  const lastMax = max[max.length - 1]
  const centre = (glyphs[0].x + lastMax.x + lastMax.w) / 2 + left
  const slash = (max[0].x - end) / s
  if (slash < LINE.slash[0] || slash > LINE.slash[1] || Math.abs(centre - middle) > LINE.offCentre * s) {
    const shown = { value: Number(value), maxValue: Number(textOf(max)) }
    return {
      accent,
      shown,
      why: `read ${value} / ${textOf(max)}, but it isn't where it should be — a digit may be missing`,
    }
  }
  return { accent, value: Number(value), maxValue: Number(textOf(max)) }
}

/**
 * "5,736/8,000" under the post-match header, for captures. Refuses what isn't where the game puts it.
 */
export function readPostLine(
  zone: Picture,
  { x: hx, y: hy, w: tw }: HeaderPlace,
  s: number,
  glyphs: Glyphs,
): ScoreRead<number> {
  const middle = hx + tw / 2 + POST_LINE.centre * s
  // Up to the heart, which starts 5 pixels after the last digit.
  const left = Math.max(0, int(middle - 110 * s))
  const top = int(hy + 40 * s)
  const row = crop(zone, left, top, int(middle + 110 * s), int(hy + 86 * s))
  const set = glyphsAt(glyphs, POST_LINE.cap * s)
  const y0 = hy + POST_LINE.top * s - top
  const ink = lineInk(row, y0, set.h, 0, null)
  if (!ink) return { why: 'value not visible yet' }
  const steps = [0, -1, 1, -2, 2].map((d) => fitLine(ink, set, Math.round(y0 * set.sub) + d, POST_LINE.overlap))
  const { y, glyphs: all } = steps.reduce((a, b) => (b.gain > a.gain ? b : a))
  const at = all.findIndex((g) => g.d === '/')
  if (at < 1) return { why: all.length ? `value malformed: '${textOf(all)}'` : 'value not visible yet' }
  const value = all.slice(0, at)
  const rest = all.slice(at + 1)
  // The max ends at the heart, which can look like a digit.
  const end = rest.findIndex((_g, i) => i > 0 && gapBefore(rest, i, s) >= POST_LINE.comma[1])
  let max = end < 0 ? rest : rest.slice(0, end)
  while (max.length && (max.at(-1)!.x + max.at(-1)!.w + left - middle) / s > 75) max = max.slice(0, -1)
  if (!max.length) return { why: 'max not visible yet' }
  const read = `${textOf(value)}/${textOf(max)}`
  for (const g of [...value, ...max]) {
    const why = doubt(ink, set, g, y)
    if (why) return { why: `value unreadable: ${why}` }
  }
  const spaced = [value, max].every((n) => spacedRight(n, s, POST_LINE.comma))
  const beside = [gapBefore(all, at, s), gapBefore(all, at + 1, s)].every((gap) => gap < POST_LINE.slash)
  const centre = (value[0].x + max.at(-1)!.x + max.at(-1)!.w) / 2 + left
  if (!spaced || !beside || Math.abs(centre - middle) > POST_LINE.offCentre * s) {
    return {
      why: `read ${read}, but it isn't where it should be — a digit may be missing`,
    }
  }
  return { value: Number(textOf(value)), maxValue: Number(textOf(max)) }
}
