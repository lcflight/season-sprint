// Template-matching reader for THE FINALS' score screens, for the in-browser
// screen tracker. A port of packages/tracker-templates/screen_reader.py: keep
// the two in step, with the same masks, thresholds and geometry. The comments
// there explain the why. (Exceptions: only this one reads ranked season totals,
// "27,710 / 29,999", and browser captures of the MODES tab; see "Lines of
// digits".) tests/screenReader.spec.js checks it against readings from the
// Python one.
//
// Two screens are read: the lobby MODES tab (World Tour / Ranked panel at the
// bottom centre) and the post-match "WORLD TOUR SCORE" panel. Ranked shows the
// season total ("27,710 / 29,999"). Earlier in Season 12 it showed RS within
// the tier ("189 / 2,499"): then the reader uses the tier number on the badges
// and the last saved ranked score (opts.rankedAnchor; see rankedTotal). Templates are binary
// masks cut from 2560x1440 screenshots (packages/tracker-templates), scaled
// by screen height since the game UI scales with vertical resolution.
//
// The reader never needs the whole frame. It asks a "source" for just the
// regions it looks at, so the browser only copies those pixels:
//
//   source = { width, height, region(x, y, w, h) -> { data, w, h } }
//
// where data is RGBA bytes (as from getImageData), w*h*4 long.

import { fansTotalFromReadout, FANS_CAP } from '@/utils/fans'
import { badgeRect, pictureRect, badgeDescriptor, badgeThumb } from './badgeReader'

export const REF_H = 1440
export const REF_W = 2560

/**
 * How much bigger the game UI is than in the 2560x1440 templates. The game
 * fits its UI to a 16:9 box: wider screens (ultrawide) scale by height, and
 * taller ones (16:10, e.g. 2560x1600) scale by width, with the extra height
 * left as space between the top- and bottom-anchored panels.
 */
export function uiScale(screenW, screenH) {
  return Math.min(screenH / REF_H, screenW / REF_W)
}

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

const GATE_MIN = 0.6
const GATE_MIN_ACCENT = 0.5
const HEADER_MIN = 0.6
const DIGIT_MIN = 0.7
const DIGIT_MARGIN = 0.04
const DIGIT_H = 24
const DIGIT_W = 20
const MIN_SCALE = 0.6
const RUN_GAP = 0.7
const SLASH_GAP_MAX = 0.8
const POST_MIN_WHITE = 0.5
const POST_WHITE_MIN = 150
const POST_INK_LO = 100
const POST_INK_SPAN = 110

// Ranked badge tier number (see TIER_* in screen_reader.py).
const TIER_DX = 267
const TIER_DY = 130
const TIER_ZONE = 30
const TIER_LUMA_MIN = 90
const TIER_INK_LO = 50
const TIER_INK_SPAN = 100
const TIER_MIN = 0.75
const TIER_MARGIN = 0.1

// Ranked (Season 12+): leagues of 10,000 RS in four tiers of 2,500, Tier 4
// lowest. See ranked_total in screen_reader.py for why the steps are capped.
export const RANKED_TIER = 2500
const RANKED_LEAGUE = 4 * RANKED_TIER
const RANKED_LEAGUES = 5
const RANKED_MAX_STEP = 2000
const RANKED_MAX_STEP_NO_TIER = 1000
const RANKED_TOP = RANKED_LEAGUES * RANKED_LEAGUE // end of Diamond 1

/**
 * Season rank score from the ranked readout. The game has shown it two ways:
 *   "27,710 / 29,999"  the season total, up to the end of the tier. Needs no
 *                      saved score; the badge tier (if read) must agree.
 *   "189 / 2,499"      RS within the tier (early Season 12; also Bronze 4 in
 *                      the other form). Placed by the tier and anchor.
 * tier: the badge tier (1-4) or null; anchor: the last saved ranked score.
 * Returns [total or null, reason].
 */
export function rankedTotal(value, maxValue, tier, anchor) {
  if (maxValue !== RANKED_TIER - 1) {
    const shown = maxValue !== null ? `${value} / ${maxValue}` : `${value} (no max)`
    const end = maxValue + 1
    if (
      maxValue === null ||
      end % RANKED_TIER !== 0 ||
      end > RANKED_TOP ||
      value < end - RANKED_TIER ||
      value > maxValue
    ) {
      return [null, `${shown} isn't a ranked tier`]
    }
    const shownTier = 4 - ((end / RANKED_TIER - 1) % 4)
    if (tier !== null && tier !== shownTier) {
      return [null, `${shown} is tier ${shownTier}, but the badge reads tier ${tier}`]
    }
    return [value, `${value} RS`]
  }
  if (anchor === null || anchor === undefined || anchor < 0) {
    return [null, 'no saved ranked score to place it from (enter it once in the app)']
  }
  const [base, step, n, limit] =
    tier !== null
      ? [(4 - tier) * RANKED_TIER + value, RANKED_LEAGUE, RANKED_LEAGUES, RANKED_MAX_STEP]
      : [value, RANKED_TIER, 4 * RANKED_LEAGUES, RANKED_MAX_STEP_NO_TIER]
  const k = Math.min(n - 1, Math.max(0, Math.floor((anchor - base + Math.floor(step / 2)) / step)))
  const total = base + k * step
  const off = Math.abs(total - anchor)
  if (off > limit) {
    return [null, `nearest fit ${total} is ${off} from the saved ${anchor} (limit ${limit}) — update it in the app`]
  }
  return [total, `${total} RS`]
}

const int = Math.trunc // Python int() on a float

// ── Templates ────────────────────────────────────────────────────────────────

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

// ── Images ───────────────────────────────────────────────────────────────────
// Masks are { w, h, data: Uint8Array (0/1) }; ink is { w, h, data: Float32Array }.

function maskSum(m) {
  let s = 0
  for (let i = 0; i < m.data.length; i++) s += m.data[i]
  return s
}

/** Sub-rectangle of an RGBA image, clamped like a numpy slice. */
function crop(img, x0, y0, x1, y1) {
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

function yellowMask(img) {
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
function cyanMask(img) {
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

function whiteMask(img, threshold = 200) {
  const n = img.w * img.h
  const out = new Uint8Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    out[i] = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) > threshold ? 1 : 0
  }
  return { w: img.w, h: img.h, data: out }
}

const clip01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

function yellowInk(img) {
  const n = img.w * img.h
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = clip01((img.data[i * 4] - img.data[i * 4 + 2] - 60) / 120)
  return { w: img.w, h: img.h, data: out }
}

function cyanInk(img) {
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

function whiteInk(img, lo = 130, span = 90) {
  const n = img.w * img.h
  const out = new Float32Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) out[i] = clip01((Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - lo) / span)
  return { w: img.w, h: img.h, data: out }
}

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]

// How strongly a pixel leans towards each accent, for chroma-safe reading.
const YELLOW_CHROMA = (d, i) => d[i] - d[i + 2] // r - b
const CYAN_CHROMA = (d, i) => d[i + 2] - d[i] // b - r

// The colours the MODES tab and the score value can be drawn in, tried in
// order: the game's default, then the colourblind settings' cyan.
const ACCENTS = [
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

// ── Template matching ────────────────────────────────────────────────────────

/** Nearest-neighbour resize of a 0/1 mask by factor s. */
export function scaleMask(mask, s) {
  const { w, h } = mask
  const nh = Math.max(1, int(h * s + 0.5))
  const nw = Math.max(1, int(w * s + 0.5))
  const xs = new Int32Array(nw)
  for (let x = 0; x < nw; x++) xs[x] = Math.min(int((x + 0.5) / s), w - 1)
  const data = new Uint8Array(nw * nh)
  let sum = 0
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(int((y + 0.5) / s), h - 1)
    for (let x = 0; x < nw; x++) {
      const v = mask.data[sy * w + xs[x]]
      data[y * nw + x] = v
      sum += v
    }
  }
  return { w: nw, h: nh, data, sum }
}

function blockMean(m, d) {
  const h = Math.floor(m.h / d)
  const w = Math.floor(m.w / d)
  const data = new Float64Array(w * h)
  const inv = 1 / (d * d)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let dy = 0; dy < d; dy++) {
        const row = (y * d + dy) * m.w + x * d
        for (let dx = 0; dx < d; dx++) s += m.data[row + dx]
      }
      data[y * w + x] = s * inv
    }
  }
  return { w, h, data }
}

/** Offset (x, y) of the highest NCC of tmpl over img (both float). */
function nccArgmax(img, tmpl) {
  const { w: W, h: H } = img
  const { w, h } = tmpl
  const ow = W - w + 1
  const oh = H - h + 1
  const n = w * h
  let tm = 0
  for (let i = 0; i < n; i++) tm += tmpl.data[i]
  tm /= n
  const t = new Float64Array(n)
  let tNorm = 0
  for (let i = 0; i < n; i++) {
    t[i] = tmpl.data[i] - tm
    tNorm += t[i] * t[i]
  }
  tNorm = Math.sqrt(tNorm)
  // Integral images for the window sums.
  const iw = W + 1
  const ii = new Float64Array(iw * (H + 1))
  const ii2 = new Float64Array(iw * (H + 1))
  for (let y = 0; y < H; y++) {
    let rs = 0
    let rs2 = 0
    for (let x = 0; x < W; x++) {
      const v = img.data[y * W + x]
      rs += v
      rs2 += v * v
      ii[(y + 1) * iw + x + 1] = ii[y * iw + x + 1] + rs
      ii2[(y + 1) * iw + x + 1] = ii2[y * iw + x + 1] + rs2
    }
  }
  let best = -Infinity
  let bx = 0
  let by = 0
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let num = 0
      for (let dy = 0; dy < h; dy++) {
        const ir = (y + dy) * W + x
        const tr = dy * w
        for (let dx = 0; dx < w; dx++) num += t[tr + dx] * img.data[ir + dx]
      }
      const a = (y + h) * iw + x + w
      const b = y * iw + x + w
      const c = (y + h) * iw + x
      const e = y * iw + x
      const s1 = ii[a] - ii[b] - ii[c] + ii[e]
      const s2 = ii2[a] - ii2[b] - ii2[c] + ii2[e]
      const den = Math.sqrt(Math.max(s2 - (s1 * s1) / n, 0)) * tNorm
      const v = den > 1e-9 ? num / den : 0
      if (v > best) {
        best = v
        bx = x
        by = y
      }
    }
  }
  return [bx, by]
}

/** NCC of a 0/1 template at (x, y) in a 0/1 mask. */
function nccAt(mask, tmpl, tStats, x, y) {
  const { w, h } = tmpl
  const n = w * h
  let sa = 0
  let sab = 0
  for (let dy = 0; dy < h; dy++) {
    const mr = (y + dy) * mask.w + x
    const tr = dy * w
    for (let dx = 0; dx < w; dx++) {
      const a = mask.data[mr + dx]
      sa += a
      sab += a * tmpl.data[tr + dx]
    }
  }
  // 0/1 values: sum of squares == sum.
  const va = sa - (sa * sa) / n
  const num = sab - (sa * tStats.sum) / n
  const den = Math.sqrt(va * tStats.var)
  return den > 1e-9 ? num / den : 0
}

/**
 * Best [x, y, score] of a 0/1 template in a 0/1 mask: coarse search on
 * d-times downsampled copies, then an exact refine within ±reach pixels.
 */
export function matchTemplate(mask, tmpl, d, reach = d) {
  const { w: W, h: H } = mask
  const { w, h } = tmpl
  if (h > H || w > W) return [0, 0, 0]
  const cm = blockMean(mask, d)
  const ct = blockMean(tmpl, d)
  let cx = 0
  let cy = 0
  if (!(ct.h < 1 || ct.w < 1 || ct.h > cm.h || ct.w > cm.w)) [cx, cy] = nccArgmax(cm, ct)
  const sum = tmpl.sum ?? maskSum(tmpl)
  const tStats = { sum, var: sum - (sum * sum) / (w * h) }
  let best = [0, 0, -1]
  const y1 = Math.min(H - h, cy * d + reach)
  const x1 = Math.min(W - w, cx * d + reach)
  for (let y = Math.max(0, cy * d - reach); y <= y1; y++) {
    for (let x = Math.max(0, cx * d - reach); x <= x1; x++) {
      const sc = nccAt(mask, tmpl, tStats, x, y)
      if (sc > best[2]) best = [x, y, sc]
    }
  }
  return best
}

// ── Glyphs ───────────────────────────────────────────────────────────────────

/** 8-connected components of a 0/1 mask, sorted left to right. */
function components(mask) {
  const { w: W, h: H, data } = mask
  const seen = new Uint8Array(W * H)
  const out = []
  for (let i = 0; i < W * H; i++) {
    if (!data[i] || seen[i]) continue
    seen[i] = 1
    const stack = [i]
    const pts = []
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -1,
      y1 = -1
    while (stack.length) {
      const p = stack.pop()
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
function glyphImage(ink, c) {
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
function normalizeGlyph(m) {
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

function ncc(a, b) {
  const n = a.length
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma
    const y = b[i] - mb
    ab += x * y
    aa += x * x
    bb += y * y
  }
  const den = Math.sqrt(aa * bb)
  return den > 1e-9 ? ab / den : 0
}

function classifyDigit(gImg, glyphs, minScore = DIGIT_MIN, margin = DIGIT_MARGIN) {
  const g = normalizeGlyph(gImg)
  const perChar = {}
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

const digitLike = (c, s) => 14 * s <= c.h && c.h <= 32 * s && c.w <= c.h

function readGlyphs(comps, ink, glyphs, requireAll = false) {
  let out = ''
  let prevX1 = null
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

const isDigits = (t) => /^[0-9]+$/.test(t)

function groupingOk(text, digitComps, allComps) {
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

function readNumber(comps, ink, digits, requireAll = false) {
  const [text, info] = readGlyphs(comps, ink, digits, requireAll)
  return text !== null ? [Number(text), info] : [null, info]
}

// ── Lines of digits ──────────────────────────────────────────────────────────
// Browser captures store colour at half resolution (4:2:0 video), which smears
// it across small glyphs, and below 1440p neighbouring digits touch. So digits
// aren't cut out one by one: the templates are drawn at the size of the text
// and slid along the line, and the row of digits that explains the picture best
// wins. Brightness is measured against the background just above and below the
// text, so map showing through the hole of a "0" doesn't count as ink. What is
// found must then sit where the game puts it: a hidden digit leaves a gap or
// moves the text off centre.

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
function drawGlyphs(glyphs, h, sub) {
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
      const px = []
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

const drawn = new WeakMap()
function glyphsAt(glyphs, h) {
  let set = drawn.get(glyphs)
  if (set?.h !== h) drawn.set(glyphs, (set = drawGlyphs(glyphs, h, h > 25 ? 1 : 2)))
  return set
}

/**
 * Ink (0-1) of the line of digits whose tops are at y0, from column x0 on: how
 * far each pixel is from the background's brightness to the text's own. "data"
 * is ink of the accent's colour, "any" of whatever colour, and "blind" marks
 * columns where text can't be told from what's behind it. Null if there is no
 * text of that colour.
 */
function lineInk(img, y0, h, x0, accent) {
  const s = h / LINE.cap
  const { w } = img
  const lum = new Float32Array(w * img.h)
  const tint = new Float32Array(w * img.h)
  const lit = []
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
  const rows = []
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

/** Glyph g drawn for position (x, y), in 1/sub pixels: { X, Y, px, energy }, px from pixel (X, Y). */
function placed(set, g, x, y) {
  const X = Math.floor(x / set.sub)
  const Y = Math.floor(y / set.sub)
  const { px, energy } = g.at[(y - Y * set.sub) * set.sub + x - X * set.sub]
  return { X, Y, px, energy }
}

const inkAt = (ink, data, x, y) => (x < 0 || x >= ink.w || y < 0 || y >= ink.h ? 0 : data[y * ink.w + x])

/**
 * The row of digits that explains the most ink, with their tops at y (in 1/sub
 * pixels): { gain, y, glyphs: [{ d, x, w }] }.
 */
function fitLine(ink, set, y, overlap = DIGIT_OVERLAP) {
  const { sub, list } = set
  const { x0 } = ink
  const n = sub * (ink.w - x0)
  const upTo = new Float64Array(ink.w + 1) // ink in the columns before x
  for (let x = 0; x < ink.w; x++) {
    upTo[x + 1] = upTo[x]
    for (let i = x; i < ink.data.length; i += ink.w) upTo[x + 1] += ink.data[i]
  }
  const best = new Float64Array(n + 1) // most explained by digits ending before i
  const last = new Array(n + 1).fill(null)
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
  const glyphs = []
  for (let i = n; i > 0;) {
    if (best[i] === best[i - 1]) i--
    else {
      glyphs.unshift(last[i])
      i = last[i].from
    }
  }
  return { gain: best[n], y, glyphs }
}

/**
 * How well each digit fits where g was found, best first: [[digit, correlation], ...].
 * Ink of any colour counts, so a white pointer over part of a yellow digit shows.
 */
function rivals(ink, set, g, y) {
  const best = {}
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
function doubt(ink, set, g, y) {
  if (ink.blind.subarray(Math.max(0, Math.floor(g.x) - 1), Math.ceil(g.x + g.w) + 1).includes(1)) {
    return `something bright beside digit '${g.d}'`
  }
  const [[d, best], [, second]] = rivals(ink, set, g, y)
  if (d === g.d && best >= LINE_MIN && best - second >= LINE_MARGIN) return null
  return `unclear digit '${g.d}' (best ${best.toFixed(2)}, next ${second.toFixed(2)})`
}

/** Pixels at 1440p between a digit and the one before it. */
const gapBefore = (glyphs, i, s) => (glyphs[i].x - glyphs[i - 1].x - glyphs[i - 1].w) / s

/** Are the gaps between these digits right for "12,345"? */
function spacedRight(glyphs, s, [lo, hi] = LINE.comma) {
  if (!glyphs.length || (glyphs.length > 1 && glyphs[0].d === '0')) return false
  return glyphs.every((g, i) => {
    if (i === 0) return true
    const gap = gapBefore(glyphs, i, s)
    return (glyphs.length - i) % 3 ? gap < lo : gap >= lo && gap < hi
  })
}

const textOf = (glyphs) => glyphs.map((g) => g.d).join('')

/** The digits at the start of `glyphs`, up to the heart or a gap. */
function firstNumber(ink, set, y, glyphs, s) {
  const end = glyphs.findIndex((g, i) => (i && gapBefore(glyphs, i, s) >= LINE.comma[1]) || doubt(ink, set, g, y))
  return end < 0 ? glyphs : glyphs.slice(0, end)
}

/**
 * "2,726 / 8,000" under a MODES header (hx, hy, tw: its place in img), the value
 * in the accent colour. Returns { value, maxValue, accent } or { why }, with
 * "shown" if there were numbers but not as they should be (see formatCheck.ts).
 */
function readModesLine(img, header, s, t) {
  const { name, x: hx, y: hy, w: tw } = header
  const middle = hx + tw / 2 + LINE.centre[name] * s
  // The widest line, "444,000 / 444,000", is 90 pixels either side of the middle.
  const left = Math.max(0, int(middle - 100 * s))
  const top = int(hy + 28 * s)
  const row = crop(img, left, top, int(middle + 100 * s), int(hy + 70 * s))
  const set = glyphsAt(t.digits, LINE.cap * s)
  const y0 = hy + LINE.top[name] * s - top
  let found = null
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
 * "5,736/8,000" under the post-match header (hx, hy, tw: its place in zone), for
 * captures: { value, maxValue } or { why }. Refuses what isn't where the game puts it.
 */
function readPostLine(zone, { x: hx, y: hy, w: tw }, s, glyphs) {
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
  const end = rest.findIndex((g, i) => i > 0 && gapBefore(rest, i, s) >= POST_LINE.comma[1])
  let max = end < 0 ? rest : rest.slice(0, end)
  while (max.length && (max.at(-1).x + max.at(-1).w + left - middle) / s > 75) max = max.slice(0, -1)
  if (!max.length) return { why: 'max not visible yet' }
  const read = `${textOf(value)}/${textOf(max)}`
  for (const g of [...value, ...max]) {
    const why = doubt(ink, set, g, y)
    if (why) return { why: `value unreadable: ${why}` }
  }
  const spaced = [value, max].every((n) => spacedRight(n, s, POST_LINE.comma))
  const beside = [gapBefore(all, at, s), gapBefore(all, at + 1, s)].every((gap) => gap < POST_LINE.slash)
  const centre = (value[0].x + max.at(-1).x + max.at(-1).w) / 2 + left
  if (!spaced || !beside || Math.abs(centre - middle) > POST_LINE.offCentre * s) {
    return {
      why: `read ${read}, but it isn't where it should be — a digit may be missing`,
    }
  }
  return { value: Number(textOf(value)), maxValue: Number(textOf(max)) }
}

/** readModesLine from exact colours, as the Python reader does it. maxValue is null if unread. */
function readModesExact(region, { x: hx, y: hy, w: tw, h: th }, s, t) {
  const row = crop(
    region,
    Math.max(0, int(hx - 40 * s)),
    int(hy + th + 2 * s),
    Math.min(region.w, int(hx + tw + 40 * s)),
    Math.min(region.h, int(hy + th + 42 * s)),
  )
  // The value is drawn in the accent colour, the "/ max" after it in white.
  let accent = null
  let yAll = []
  let ycomps = []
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
  let maxValue = null
  if (wcomps.length >= 2) {
    const [mv, mtext] = readNumber(wcomps.slice(1), whiteInk(row), t.digits)
    maxValue = mv
    if (maxValue !== null && !groupingOk(mtext, wcomps.slice(1, 1 + mtext.length), wall)) maxValue = null
  }
  return { accent: accent.name, value, maxValue }
}

// ── Screen read ──────────────────────────────────────────────────────────────

function newReading() {
  return {
    screen: '', // "modes" or "post" once a screen is recognised
    onModes: false,
    gateScore: 0,
    header: null,
    headerScores: {},
    value: null, // as shown: World Tour = fans in this badge
    maxValue: null,
    total: null, // what to record: the season total
    shown: null, // { value, maxValue } as read, kept even if refused (see formatCheck.ts)
    tier: null, // ranked: badge tier (1-4) if both badges agree
    // On MODES: the current badge, { tier, tierScore, desc, thumb } (see
    // readBadge). needsBadge: World Tour "/ 24,000", total left to the caller.
    badge: null,
    needsBadge: false,
    mode: null,
    accent: null, // colour the value was found in: "yellow", or "cyan" (colourblind settings)
    verdict: '',
  }
}

const round3 = (v) => Math.round(v * 1000) / 1000

export function finish(r, rankedAnchor) {
  r.shown = { value: r.value, maxValue: r.maxValue }
  if (r.mode === 'ranked') {
    const [total, why] = rankedTotal(r.value, r.maxValue, r.tier, rankedAnchor)
    if (total === null) {
      r.verdict = `${r.verdict} — ${why}, not saving`
      return r
    }
    r.total = total
    r.verdict = `${r.verdict} = ${why}`
    return r
  }
  if (r.mode !== 'world-tour') {
    r.total = r.value
    return r
  }
  if (r.maxValue === FANS_CAP && r.value <= FANS_CAP) {
    // Gold 2 through Emerald 1 all need 24,000: the readout alone can't say
    // which. The tracker names the badge from r.badge (MODES) or the last
    // saved total (post-match); see useScreenTracker.js.
    r.needsBadge = true
    r.verdict = `${r.verdict} — badge from Gold 2 up, identifying it`
    return r
  }
  const total = r.maxValue !== null ? fansTotalFromReadout(r.value, r.maxValue) : null
  if (total === null) {
    const shown = r.maxValue !== null ? `${r.value} / ${r.maxValue}` : `${r.value} (no max)`
    r.verdict = `${r.verdict} — ${shown} isn't a World Tour badge's fans, rejecting`
    r.value = r.maxValue = null
    return r
  }
  r.total = total
  r.verdict = `${r.verdict} = ${total} fans this season`
  return r
}

/** Tier number (1-4) on the badge whose tier circle is near (cx, cy) in img. */
function readBadgeTier(img, cx, cy, s, tiers) {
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
  let c = null
  let bestD = Infinity
  for (const k of comps) {
    const dist = Math.abs((k.x0 + k.x1) / 2 - lx) + Math.abs((k.y0 + k.y1) / 2 - ly)
    if (dist < bestD) {
      bestD = dist
      c = k
    }
  }
  const ink = { w: zone.w, h: zone.h, data: Float32Array.from(lum, (v) => clip01((v - TIER_INK_LO) / TIER_INK_SPAN)) }
  const [d, best, second] = classifyDigit(glyphImage(ink, c), tiers, TIER_MIN, TIER_MARGIN)
  return [d !== null ? Number(d) : null, best, second]
}

/**
 * Current tier from the badges either side of the ranked header (at hx, hy,
 * width tw, in img). Both must be read and agree. Returns [tier|null, text].
 */
function badgeTier(img, hx, hy, tw, s, tiers) {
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
function readBadge(img, hx, hy, tw, s, tiers) {
  const cx = hx + tw / 2
  const left = cx - TIER_DX * s
  let tier = null
  let tierScore = null
  let nextTier = null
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

export function gateZone(screenW, screenH) {
  const s = uiScale(screenW, screenH)
  return [Math.min(screenW, int(960 * s)), Math.min(screenH, int(130 * s))]
}

export function postZone(screenW, screenH) {
  const s = uiScale(screenW, screenH)
  const x0 = Math.max(0, int(screenW / 2 - 360 * s))
  const y0 = Math.max(0, int(screenH / 2 - 150 * s))
  const x1 = Math.min(screenW, int(screenW / 2 + 360 * s))
  const y1 = Math.min(screenH, int(screenH / 2 + 60 * s))
  return [x0, y0, x1 - x0, y1 - y0]
}

/** Is the MODES tab highlighted (yellow, or cyan in colourblind modes)? [onModes, score] */
function checkGate(source, t) {
  const H = source.height
  const s = uiScale(source.width, H)
  const [zw, zh] = gateZone(source.width, H)
  const zone = source.region(0, 0, zw, zh)
  const tm = scaleMask(t.modes, s)
  let best = 0
  for (const a of ACCENTS) {
    const mask = a.mask(zone)
    if (maskSum(mask) < GATE_MIN_ACCENT * t.modes.sum * s * s) continue
    const [, , score] = matchTemplate(mask, tm, Math.max(1, int(4 * s)))
    if (score >= GATE_MIN) return [true, score]
    best = Math.max(best, score)
  }
  return [false, best]
}

function bestHeader(wmask, headers, s, d, scores, reach) {
  let best = null
  for (const [name, tmpl] of Object.entries(headers)) {
    const tm = scaleMask(tmpl, s)
    const [x, y, score] = matchTemplate(wmask, tm, d, reach)
    scores[name] = round3(score)
    if (score >= HEADER_MIN && (best === null || score > best.score)) best = { name, x, y, score, w: tm.w, h: tm.h }
  }
  return best
}

/**
 * Gate -> header -> value on one frame. `opts.chromaSafe` is for video frames,
 * with half-resolution colour, at any size (see "Lines of digits"); without it
 * the reader matches the Python one exactly. `opts.rankedAnchor` is
 * the last saved ranked score, needed only for a ranked "X / 2,499" read.
 */
export function readFrame(source, t, opts = {}) {
  const r = newReading()
  const W = source.width
  const H = source.height
  const s = uiScale(W, H)
  const d = Math.max(1, int(4 * s))

  ;[r.onModes, r.gateScore] = checkGate(source, t)
  if (!r.onModes) {
    const [x0, y0, zw, zh] = postZone(W, H)
    const p = readPost(source.region(x0, y0, zw, zh), t, s, opts.rankedAnchor, opts.chromaSafe)
    if (p.screen === 'post') {
      p.gateScore = r.gateScore
      return p
    }
    r.verdict = `not on the MODES tab (tab match ${r.gateScore.toFixed(2)})`
    return r
  }
  r.screen = 'modes'

  const rx0 = Math.max(0, int(W / 2 - 640 * s))
  const rx1 = Math.min(W, int(W / 2 + 640 * s))
  const ry0 = Math.max(0, int(H - 380 * s))
  const region = source.region(rx0, ry0, rx1 - rx0, H - ry0)
  // The header is centred. For captures, look only there, which takes a third of
  // the time, and refine further: small text can throw the coarse search off.
  const nx0 = opts.chromaSafe ? Math.max(0, int(W / 2 - 200 * s) - rx0) : 0
  const wmask = whiteMask(opts.chromaSafe ? crop(region, nx0, 0, nx0 + int(400 * s), region.h) : region)

  const best = bestHeader(wmask, t.headers, s, d, r.headerScores, opts.chromaSafe ? Math.max(d, 6) : d)
  if (best === null) {
    const scores = Object.entries(r.headerScores)
      .map(([k, v]) => `${k} ${v.toFixed(2)}`)
      .join(', ')
    r.verdict = `on MODES, but no known score header (${scores})`
    return r
  }
  best.x += nx0
  const { name, x: hx, y: hy, w: tw } = best
  r.header = name
  r.mode = HEADER_MODES[name]
  if (r.mode === null) {
    r.verdict = `'${name}' panel — nothing to record`
    return r
  }
  if (s < MIN_SCALE) {
    r.verdict = `'${name}' found, but ${W}x${H} is too low to read digits (need 900p+)`
    return r
  }

  const found = opts.chromaSafe ? readModesLine(region, best, s, t) : readModesExact(region, best, s, t)
  r.accent = found.accent ?? null
  if (found.why) {
    r.shown = found.shown ?? null
    r.verdict = `'${name}' ${found.why}`
    return r
  }
  const { value, maxValue } = found
  if (maxValue !== null && value > maxValue) {
    r.verdict = `'${name}' read ${value} / ${maxValue} — current > max, rejecting`
    return r
  }
  r.value = value
  r.maxValue = maxValue
  r.verdict = `${name}: ${value}` + (maxValue !== null ? ` / ${maxValue}` : '')
  if (r.mode === 'ranked') {
    const [tier, tierInfo] = badgeTier(region, hx, hy, tw, s, t.tiers)
    r.tier = tier
    r.verdict = `${r.verdict}, ${tierInfo}`
  }
  // Both panels have the current badge on the left: its picture names the
  // league/metal where the numbers alone can't (see badgeMemory.ts).
  r.badge = readBadge(region, hx, hy, tw, s, t.tiers)
  return finish(r, opts.rankedAnchor)
}

/** readPostLine by cutting the digits out one by one, as the Python reader does it. */
function readPostExact(zone, { x: hx, y: hy, w: tw, h: th }, s, glyphs) {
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

/** Read the post-match panel from its postZone() crop. `chromaSafe`: see readFrame. */
export function readPost(zone, t, s, rankedAnchor = null, chromaSafe = false) {
  const r = newReading()
  if (!Object.keys(t.postHeaders).length) {
    r.verdict = 'post-match templates not installed'
    return r
  }
  if (s < MIN_SCALE) {
    r.verdict = 'resolution too low for the post-match panel'
    return r
  }
  const wmask = whiteMask(zone)
  const need = POST_MIN_WHITE * Math.min(...Object.values(t.postHeaders).map((m) => m.sum)) * s * s
  if (maskSum(wmask) < need) {
    r.verdict = 'no post-match panel'
    return r
  }
  const d = Math.max(1, int(4 * s))
  const best = bestHeader(wmask, t.postHeaders, s, d, r.headerScores, chromaSafe ? Math.max(d, 6) : d)
  if (best === null) {
    r.verdict = 'no post-match panel'
    return r
  }
  const { name } = best
  r.screen = 'post'
  r.header = name
  r.mode = POST_HEADER_MODES[name]

  const found = chromaSafe ? readPostLine(zone, best, s, t.postGlyphs) : readPostExact(zone, best, s, t.postGlyphs)
  if (found.why) {
    r.verdict = `post-match '${name}' ${found.why}`
    return r
  }
  const { value, maxValue } = found
  if (value > maxValue) {
    r.verdict = `post-match '${name}' read ${value} / ${maxValue} — current > max, rejecting`
    return r
  }
  r.value = value
  r.maxValue = maxValue
  r.verdict = `post-match ${name}: ${value} / ${maxValue}`
  return finish(r, rankedAnchor)
}
