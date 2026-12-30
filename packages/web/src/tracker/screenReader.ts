// Template-matching reader for THE FINALS' score screens, for the in-browser
// screen tracker. A port of packages/tracker-templates/screen_reader.py: keep
// the two in step, with the same masks, thresholds and geometry. The comments
// there explain the why. (Exceptions: only this one reads ranked season totals,
// "27,710 / 29,999", and browser captures; see digitLine.ts.)
// tests/screenReader.spec.js checks it against readings from the Python one.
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
// regions it looks at, so the browser only copies those pixels.

import { badgeTier, readBadge } from './badgeTier'
import { readModesExact, readPostExact } from './cutDigits'
import { readModesLine, readPostLine } from './digitLine'
import { ACCENTS, crop, int, maskSum, round3, whiteMask, type Mask } from './readerImage'
import {
  HEADER_MODES,
  POST_HEADER_MODES,
  type HeaderName,
  type MaskTemplate,
  type ScoreHeader,
  type Templates,
} from './readerTemplates'
import { finish } from './seasonTotal'
import { matchTemplate, scaleMask } from './templateMatch'
import type { HeaderPlace, Picture, Reading } from './types'

/** A frame of the screen, of which only the regions asked for are copied. */
export interface FrameSource {
  width: number
  height: number
  region: (x: number, y: number, w: number, h: number) => Picture
}

export const REF_H = 1440
export const REF_W = 2560

/**
 * How much bigger the game UI is than in the 2560x1440 templates. The game
 * fits its UI to a 16:9 box: wider screens (ultrawide) scale by height, and
 * taller ones (16:10, e.g. 2560x1600) scale by width, with the extra height
 * left as space between the top- and bottom-anchored panels.
 */
export function uiScale(screenW: number, screenH: number): number {
  return Math.min(screenH / REF_H, screenW / REF_W)
}

const GATE_MIN = 0.6
const GATE_MIN_ACCENT = 0.5
const HEADER_MIN = 0.6
const MIN_SCALE = 0.6
const POST_MIN_WHITE = 0.5
function newReading(): Reading {
  return {
    screen: '',
    onModes: false,
    gateScore: 0,
    header: null,
    headerScores: {},
    value: null,
    maxValue: null,
    total: null,
    shown: null,
    tier: null,
    badge: null,
    needsBadge: false,
    mode: null,
    accent: null,
    verdict: '',
  }
}

export function gateZone(screenW: number, screenH: number): [w: number, h: number] {
  const s = uiScale(screenW, screenH)
  return [Math.min(screenW, int(960 * s)), Math.min(screenH, int(130 * s))]
}

export function postZone(screenW: number, screenH: number): [x: number, y: number, w: number, h: number] {
  const s = uiScale(screenW, screenH)
  const x0 = Math.max(0, int(screenW / 2 - 360 * s))
  const y0 = Math.max(0, int(screenH / 2 - 150 * s))
  const x1 = Math.min(screenW, int(screenW / 2 + 360 * s))
  const y1 = Math.min(screenH, int(screenH / 2 + 60 * s))
  return [x0, y0, x1 - x0, y1 - y0]
}

/** Is the MODES tab highlighted (yellow, or cyan in colourblind modes)? */
function checkGate(source: FrameSource, t: Templates): [onModes: boolean, score: number] {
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

/** The header that's on screen. The scores of all go into `scores`. */
function bestHeader<N extends HeaderName>(
  wmask: Mask,
  headers: Partial<Record<N, MaskTemplate>>,
  s: number,
  d: number,
  scores: Record<string, number>,
  reach: number,
): HeaderPlace<N> | null {
  let best: HeaderPlace<N> | null = null
  for (const [name, tmpl] of Object.entries(headers) as [N, MaskTemplate][]) {
    const tm = scaleMask(tmpl, s)
    const [x, y, score] = matchTemplate(wmask, tm, d, reach)
    scores[name] = round3(score)
    if (score >= HEADER_MIN && (best === null || score > best.score)) best = { name, x, y, score, w: tm.w, h: tm.h }
  }
  return best
}

/**
 * Gate -> header -> value on one frame. `opts.chromaSafe` is for video frames,
 * with half-resolution colour, at any size (see digitLine.ts); without it
 * the reader matches the Python one exactly. `opts.rankedAnchor` is
 * the last saved ranked score, needed only for a ranked "X / 2,499" read.
 */
export function readFrame(
  source: FrameSource,
  t: Templates,
  opts: { chromaSafe?: boolean; rankedAnchor?: number | null } = {},
): Reading {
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

  const found = opts.chromaSafe
    ? readModesLine(region, best as HeaderPlace<ScoreHeader>, s, t)
    : readModesExact(region, best, s, t)
  r.accent = found.accent ?? null
  if (found.why !== undefined) {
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

/** Read the post-match panel from its postZone() crop. `chromaSafe`: see readFrame. */
export function readPost(
  zone: Picture,
  t: Templates,
  s: number,
  rankedAnchor: number | null = null,
  chromaSafe = false,
): Reading {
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
  if (found.why !== undefined) {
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
