// The screen reader's templates: what the headers, digits and tier numbers look
// like. See packages/tracker-templates for how they're made.

import { maskSum, type Mask } from './readerImage'
import type { GameMode } from '@season-sprint/shared'

/** The headers of the panels with a score. */
export type ScoreHeader = 'world_tour' | 'ranked'
export type HeaderName = ScoreHeader | 'placement'

export interface MaskTemplate extends Mask {
  /** How many of its pixels are 1. */
  sum: number
}

/** By character, "8_yellow" for another look of it: its ink, DIGIT_W x DIGIT_H. */
export type Glyphs = Record<string, Float32Array>

export interface Templates {
  /** The highlighted MODES tab. */
  modes: MaskTemplate
  headers: Partial<Record<HeaderName, MaskTemplate>>
  digits: Glyphs
  // Of the post-match panel. Empty if not installed.
  postHeaders: Partial<Record<ScoreHeader, MaskTemplate>>
  postGlyphs: Glyphs
  /** The numbers on ranked badges. */
  tiers: Glyphs
}

export const DIGIT_H = 24
export const DIGIT_W = 20

// Header template name -> server mode. null = recognised, nothing to record.
export const HEADER_MODES: Record<HeaderName, GameMode | null> = {
  world_tour: 'world-tour',
  ranked: 'ranked',
  placement: null,
}
export const POST_HEADER_MODES: Record<ScoreHeader, GameMode> = { world_tour: 'world-tour', ranked: 'ranked' }
export const POST_GLYPHS: Record<string, string> = {
  0: '0',
  1: '1',
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  slash: '/',
}

/** Parse a binary (P5) PGM. Its pixels are 0 to 255. */
export function parsePgm(bytes: ArrayBuffer | Uint8Array): Mask {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12
  const parts: string[] = []
  let i = 0
  while (parts.length < 4) {
    while (isSpace(b[i])) i++
    if (b[i] === 35) {
      // '#'
      while (i < b.length && b[i] !== 10) i++
      continue
    }
    let j = i
    while (j < b.length && !isSpace(b[j])) j++
    parts.push(String.fromCharCode(...b.subarray(i, j)))
    i = j
  }
  if (parts[0] !== 'P5') throw new Error('not a binary PGM')
  const w = Number(parts[1])
  const h = Number(parts[2])
  i += 1
  return { w, h, data: b.slice(i, i + w * h) }
}

// `sum` is added at the end of buildTemplates
const toMask = (p: Mask) => ({ w: p.w, h: p.h, data: p.data.map((v) => (v > 127 ? 1 : 0)) }) as MaskTemplate
const toFloat = (p: Mask) => Float32Array.from(p.data, (v) => v / 255)

/**
 * Build the template set from { fileName: PGM bytes } (e.g. "digit_3.pgm").
 * Missing optional files (ranked headers, post-match set) are skipped, as in
 * the Python Templates.load.
 */
export function buildTemplates(files: Record<string, ArrayBuffer | Uint8Array>): Templates {
  const get = (n: string) => (files[n] ? parsePgm(files[n]) : null)
  const modesPgm = get('modes_tab.pgm')
  if (!modesPgm) throw new Error('modes_tab.pgm missing')
  const headers: Templates['headers'] = {}
  for (const name of Object.keys(HEADER_MODES) as HeaderName[]) {
    const p = get(`header_${name}.pgm`)
    if (p) headers[name] = toMask(p)
  }
  const digits: Glyphs = {}
  for (let d = 0; d <= 9; d++) {
    const p = get(`digit_${d}.pgm`)
    if (!p) throw new Error(`digit_${d}.pgm missing`)
    digits[String(d)] = toFloat(p)
  }
  // Variants ("digit_8_yellow.pgm" -> key "8_yellow"), sorted like Python's glob.
  for (const n of Object.keys(files).sort()) {
    const m = /^digit_(\d_.+)\.pgm$/.exec(n)
    if (m) digits[m[1]] = toFloat(parsePgm(files[n]))
  }
  let postHeaders: Templates['postHeaders'] = {}
  for (const name of Object.keys(POST_HEADER_MODES) as ScoreHeader[]) {
    const p = get(`post_header_${name}.pgm`)
    if (p) postHeaders[name] = toMask(p)
  }
  const postGlyphs: Glyphs = {}
  const haveGlyphs = Object.keys(POST_GLYPHS).every((n) => files[`post_digit_${n}.pgm`])
  if (Object.keys(postHeaders).length && haveGlyphs) {
    for (const [n, ch] of Object.entries(POST_GLYPHS)) postGlyphs[ch] = toFloat(get(`post_digit_${n}.pgm`)!)
  } else {
    postHeaders = {}
  }
  // Ranked badge tier numbers; fewer than two switch tier reading off.
  const tiers: Glyphs = {}
  for (const n of ['1', '2', '3', '4']) {
    const p = get(`badge_tier_${n}.pgm`)
    if (p) tiers[n] = toFloat(p)
  }
  const modes = toMask(modesPgm)
  for (const m of [modes, ...Object.values(headers), ...Object.values(postHeaders)]) m.sum = maskSum(m)
  return { modes, headers, digits, postHeaders, postGlyphs, tiers }
}
