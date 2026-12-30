// The screen reader's templates: what the headers, digits and tier numbers look
// like. See packages/tracker-templates for how they're made.

import { maskSum } from './readerImage'

export const DIGIT_H = 24
export const DIGIT_W = 20

// Header template name -> server mode. null = recognised, nothing to record.
export const HEADER_MODES = { world_tour: 'world-tour', ranked: 'ranked', placement: null }
export const POST_HEADER_MODES = { world_tour: 'world-tour', ranked: 'ranked' }
export const POST_GLYPHS = {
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

/** Parse a binary (P5) PGM into { w, h, data: Uint8Array }. */
export function parsePgm(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12
  const parts = []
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

const toMask = (p) => ({ w: p.w, h: p.h, data: p.data.map((v) => (v > 127 ? 1 : 0)) })
const toFloat = (p) => Float32Array.from(p.data, (v) => v / 255)

/**
 * Build the template set from { fileName: PGM bytes } (e.g. "digit_3.pgm").
 * Missing optional files (ranked headers, post-match set) are skipped, as in
 * the Python Templates.load.
 */
export function buildTemplates(files) {
  const get = (n) => (files[n] ? parsePgm(files[n]) : null)
  const modesPgm = get('modes_tab.pgm')
  if (!modesPgm) throw new Error('modes_tab.pgm missing')
  const headers = {}
  for (const name of Object.keys(HEADER_MODES)) {
    const p = get(`header_${name}.pgm`)
    if (p) headers[name] = toMask(p)
  }
  const digits = {}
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
  let postHeaders = {}
  for (const name of Object.keys(POST_HEADER_MODES)) {
    const p = get(`post_header_${name}.pgm`)
    if (p) postHeaders[name] = toMask(p)
  }
  let postGlyphs = {}
  const haveGlyphs = Object.keys(POST_GLYPHS).every((n) => files[`post_digit_${n}.pgm`])
  if (Object.keys(postHeaders).length && haveGlyphs) {
    for (const [n, ch] of Object.entries(POST_GLYPHS)) postGlyphs[ch] = toFloat(get(`post_digit_${n}.pgm`))
  } else {
    postHeaders = {}
  }
  // Ranked badge tier numbers; fewer than two switch tier reading off.
  const tiers = {}
  for (const n of ['1', '2', '3', '4']) {
    const p = get(`badge_tier_${n}.pgm`)
    if (p) tiers[n] = toFloat(p)
  }
  const modes = toMask(modesPgm)
  for (const m of [modes, ...Object.values(headers), ...Object.values(postHeaders)]) m.sum = maskSum(m)
  return { modes, headers, digits, postHeaders, postGlyphs, tiers }
}
