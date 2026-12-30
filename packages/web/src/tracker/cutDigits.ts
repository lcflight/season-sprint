// Reads numbers from exact colours, as the Python reader does it: the digits are
// cut out one by one and compared with the templates. For what a browser
// captures, see digitLine.ts.

import { ACCENTS, crop, int, maskSum, whiteInk, whiteMask, type Accent, type Ink, type Mask } from './readerImage'
import { DIGIT_H, DIGIT_W, type Glyphs, type Templates } from './readerTemplates'
import { ncc } from './templateMatch'
import type { HeaderPlace, Picture, ScoreRead } from './types'

/** Pixels that touch each other, and where they are. */
interface Component {
  x0: number
  y0: number
  x1: number
  y1: number
  w: number
  h: number
  /** Which pixels of this rectangle are part of it. */
  mask: Uint8Array
}

const DIGIT_MIN = 0.7
const DIGIT_MARGIN = 0.04
const RUN_GAP = 0.7
const SLASH_GAP_MAX = 0.8
const POST_WHITE_MIN = 150
const POST_INK_LO = 100
const POST_INK_SPAN = 110

/** 8-connected components of a 0/1 mask, sorted left to right. */
export function components(mask: Mask): Component[] {
  const { w: W, h: H, data } = mask
  const seen = new Uint8Array(W * H)
  const out: Component[] = []
  for (let i = 0; i < W * H; i++) {
    if (!data[i] || seen[i]) continue
    seen[i] = 1
    const stack = [i]
    const pts: number[] = []
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -1,
      y1 = -1
    while (stack.length) {
      const p = stack.pop()!
      pts.push(p)
      const y = (p / W) | 0
      const x = p - y * W
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let ny = y - 1; ny <= y + 1; ny++) {
        if (ny < 0 || ny >= H) continue
        for (let nx = x - 1; nx <= x + 1; nx++) {
          if (nx < 0 || nx >= W) continue
          const q = ny * W + nx
          if (data[q] && !seen[q]) {
            seen[q] = 1
            stack.push(q)
          }
        }
      }
    }
    x1 += 1
    y1 += 1
    const cw = x1 - x0
    const m = new Uint8Array(cw * (y1 - y0))
    for (const p of pts) {
      const y = (p / W) | 0
      m[(y - y0) * cw + (p - y * W - x0)] = 1
    }
    out.push({ x0, y0, x1, y1, w: cw, h: y1 - y0, mask: m })
  }
  out.sort((a, b) => a.x0 - b.x0) // stable, like Python's sort
  return out
}

/** Soft ink in a component's bbox, limited to the component grown by 1px. */
export function glyphImage(ink: Ink, c: Component): Ink {
  const { w, h } = c
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 0
      for (let dy = -1; dy <= 1 && !on; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < w && c.mask[yy * w + xx]) {
            on = 1
            break
          }
        }
      }
      if (on) out[y * w + x] = ink.data[(c.y0 + y) * ink.w + c.x0 + x]
    }
  }
  return { w, h, data: out }
}

/** Scale a glyph to DIGIT_H tall and centre it on a DIGIT_H x DIGIT_W canvas. */
function normalizeGlyph(m: Ink): Float32Array {
  const { w, h } = m
  const nw = Math.min(DIGIT_W, Math.max(1, int((w * DIGIT_H) / h + 0.5)))
  const off = Math.floor((DIGIT_W - nw) / 2)
  const out = new Float32Array(DIGIT_H * DIGIT_W)
  const sub = [0.125, 0.375, 0.625, 0.875]
  const sx = new Int32Array(4)
  const sy = new Int32Array(4)
  for (let oy = 0; oy < DIGIT_H; oy++) {
    for (let k = 0; k < 4; k++) sy[k] = Math.min(int(((oy + sub[k]) * h) / DIGIT_H), h - 1)
    for (let ox = 0; ox < nw; ox++) {
      for (let k = 0; k < 4; k++) sx[k] = Math.min(int(((ox + sub[k]) * w) / nw), w - 1)
      let s = 0
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) s += m.data[sy[a] * w + sx[b]]
      out[oy * DIGIT_W + ox + off] = s / 16
    }
  }
  return out
}

export function classifyDigit(
  gImg: Ink,
  glyphs: Glyphs,
  minScore = DIGIT_MIN,
  margin = DIGIT_MARGIN,
): [digit: string | null, best: number, second: number] {
  const g = normalizeGlyph(gImg)
  const perChar: Record<string, number> = {}
  for (const [key, t] of Object.entries(glyphs)) {
    const sc = ncc(g, t)
    if (sc > (perChar[key[0]] ?? -2)) perChar[key[0]] = sc
  }
  const scores = Object.entries(perChar).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))
  const [d, best] = scores[0]
  const second = scores[1][1]
  if (best < minScore || best - second < margin) return [null, best, second]
  return [d, best, second]
}

const digitLike = (c: Component, s: number) => 14 * s <= c.h && c.h <= 32 * s && c.w <= c.h

/** The text, and the same again or why it can't be read. */
function readGlyphs(comps: Component[], ink: Ink, glyphs: Glyphs, requireAll = false): [string | null, string] {
  let out = ''
  let prevX1: number | null = null
  const firstH = comps.length ? comps[0].h : 0
  let used = 0
  for (const c of comps) {
    if (prevX1 !== null && c.x0 - prevX1 > c.h * RUN_GAP) break
    if (Math.abs(c.h - firstH) > firstH * 0.15) break
    const [d, best, second] = classifyDigit(glyphImage(ink, c), glyphs)
    if (d === null) {
      return [null, `unrecognised glyph #${out.length + 1} (best ${best.toFixed(2)}, next ${second.toFixed(2)})`]
    }
    out += d
    prevX1 = c.x1
    used++
  }
  if (!out) return [null, 'no digits']
  if (requireAll && used < comps.length) return [null, `gap after '${out}' — a glyph may be missing`]
  return [out, out]
}

const isDigits = (t: string) => /^[0-9]+$/.test(t)

function groupingOk(text: string, digitComps: Component[], allComps: Component[]): boolean {
  if (!isDigits(text) || text.length !== digitComps.length) return false
  if (text.length > 1 && text[0] === '0') return false
  const h = Math.max(...digitComps.map((c) => c.h))
  const base = Math.max(...digitComps.map((c) => c.y1))
  const lo = digitComps[0].x0 - h
  const hi = digitComps[digitComps.length - 1].x0 + 3
  const commas = allComps
    .filter((c) => {
      const cx = (c.x0 + c.x1) / 2
      return c.h < 0.6 * h && Math.abs(c.y1 - base) < 0.4 * h && lo <= cx && cx <= hi
    })
    .map((c) => (c.x0 + c.x1) / 2)
  const right = commas.map((cx) => digitComps.filter((d) => (d.x0 + d.x1) / 2 > cx).length).sort((a, b) => a - b)
  return right.every((v, i) => v === 3 * (i + 1)) && right.length === Math.floor((text.length - 1) / 3)
}

function readNumber(comps: Component[], ink: Ink, digits: Glyphs, requireAll = false): [number | null, string] {
  const [text, info] = readGlyphs(comps, ink, digits, requireAll)
  return text !== null ? [Number(text), info] : [null, info]
}

/** readModesLine from exact colours, as the Python reader does it. maxValue is null if unread. */
export function readModesExact(
  region: Picture,
  { x: hx, y: hy, w: tw, h: th }: HeaderPlace,
  s: number,
  t: Templates,
): ScoreRead {
  const row = crop(
    region,
    Math.max(0, int(hx - 40 * s)),
    int(hy + th + 2 * s),
    Math.min(region.w, int(hx + tw + 40 * s)),
    Math.min(region.h, int(hy + th + 42 * s)),
  )
  // The value is drawn in the accent colour, the "/ max" after it in white.
  let accent: Accent | null = null
  let yAll: Component[] = []
  let ycomps: Component[] = []
  for (const a of ACCENTS) {
    yAll = components(a.mask(row))
    ycomps = yAll.filter((c) => digitLike(c, s))
    if (ycomps.length) {
      accent = a
      break
    }
  }
  if (!accent) {
    return { why: 'header found, but no yellow or cyan value under it' }
  }
  const yInk = accent.ink(row)
  const [value, info] = readNumber(ycomps, yInk, t.digits, true)
  if (value === null) {
    return { accent: accent.name, why: `value unreadable: ${info}` }
  }
  if (!groupingOk(info, ycomps, yAll)) {
    return { accent: accent.name, why: `read ${info}, but its commas don't fit — a digit may be missing` }
  }

  const lastX1 = ycomps[ycomps.length - 1].x1
  const wall = components(whiteMask(row))
  const wcomps = wall.filter((c) => c.x0 >= lastX1 && digitLike(c, s))
  if (wcomps.length && wcomps[0].x0 - lastX1 > SLASH_GAP_MAX * ycomps[0].h) {
    return { accent: accent.name, why: `read ${info}, but the '/' is too far after it — a digit may be missing` }
  }
  let maxValue: number | null = null
  if (wcomps.length >= 2) {
    const [mv, mtext] = readNumber(wcomps.slice(1), whiteInk(row), t.digits)
    maxValue = mv
    if (maxValue !== null && !groupingOk(mtext, wcomps.slice(1, 1 + mtext.length), wall)) maxValue = null
  }
  return { accent: accent.name, value, maxValue }
}

/** readPostLine by cutting the digits out one by one, as the Python reader does it. */
export function readPostExact(
  zone: Picture,
  { x: hx, y: hy, w: tw, h: th }: HeaderPlace,
  s: number,
  glyphs: Glyphs,
): ScoreRead<number> {
  const row = crop(
    zone,
    Math.max(0, int(hx - 60 * s)),
    int(hy + th + 2 * s),
    Math.min(zone.w, int(hx + tw + 60 * s)),
    Math.min(zone.h, int(hy + th + 50 * s)),
  )
  const wall = components(whiteMask(row, POST_WHITE_MIN))
  const comps = wall.filter((c) => digitLike(c, s))
  if (!comps.length) {
    return { why: 'value not visible yet' }
  }
  // A covered first digit, or two that touch, isn't in comps but is still bright
  // (specks don't count: a digit has 80 pixels or more at 1440p).
  const first = comps[0]
  const unused = wall.some(
    (c) =>
      !comps.includes(c) &&
      c.x0 < first.x0 &&
      c.x1 > first.x0 - 1.2 * first.h &&
      maskSum({ data: c.mask }) > 12 * s * s,
  )
  if (unused) {
    return { why: `value has something bright beside it — a digit may be missing` }
  }
  const [text, info] = readGlyphs(comps, whiteInk(row, POST_INK_LO, POST_INK_SPAN), glyphs)
  if (text === null) {
    return { why: `value unreadable: ${info}` }
  }
  const at = text.indexOf('/')
  const cur = at < 0 ? text : text.slice(0, at)
  const mx = at < 0 ? '' : text.slice(at + 1)
  if (at < 0 || !isDigits(cur) || !isDigits(mx)) {
    return { why: `value malformed: '${text}'` }
  }
  const k = cur.length
  if (!(groupingOk(cur, comps.slice(0, k), wall) && groupingOk(mx, comps.slice(k + 1, k + 1 + mx.length), wall))) {
    return { why: `read ${text}, but its commas don't fit — a digit may be missing` }
  }
  return { value: Number(cur), maxValue: Number(mx) }
}
