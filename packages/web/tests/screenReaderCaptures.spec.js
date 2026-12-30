// The screen reader on browser captures that aren't a clean 2560x1440 picture:
// smaller screens, other brightness, a mouse pointer over the number (#288, #289).
// The pictures are made here from the 1440p screenshots in fixtures/tracker, as
// there are no real 1080p ones.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { buildTemplates } from '@/tracker/readerTemplates'
import { readFrame } from '@/tracker/screenReader'
import { decodePng, sourceOf } from './helpers/png'

// Reads hundreds of pictures; GitHub's computers need about as long as the usual 5 seconds.
vi.setConfig({ testTimeout: 30_000 })

const TEMPLATES = path.resolve(__dirname, '../../tracker-templates')
const FIXTURES = path.resolve(__dirname, 'fixtures')

let templates
beforeAll(() => {
  const files = {}
  for (const n of fs.readdirSync(TEMPLATES)) {
    if (n.endsWith('.pgm')) files[n] = new Uint8Array(fs.readFileSync(path.join(TEMPLATES, n)))
  }
  templates = buildTemplates(files)
})

const load = (name) => decodePng(fs.readFileSync(path.join(FIXTURES, `${name}.png`)))
const read = (source) => readFrame(source, templates, { chromaSafe: true, rankedAnchor: 24800 })
const numbers = (r) => `${r.value} / ${r.maxValue}`
const accepted = (r) => r.total !== null || r.needsBadge

/**
 * The picture as a browser captures it: resized by `scale` (each pixel averages
 * what's under it, moved by dx, dy source pixels), its brightness changed by
 * `tone`, and its colour at half resolution (4:2:0 video). Only the regions the
 * reader asks for are made.
 */
function capture(img, { scale = 1, dx = 0, dy = 0, tone = (v) => v } = {}) {
  const lut = Uint8ClampedArray.from({ length: 256 }, (_, v) => tone(v))
  // For output pixel i along one side: the source pixels under it and their shares.
  const under = (i, max, d) => {
    const a = Math.max(0, i / scale - d)
    const b = Math.min(max, (i + 1) / scale - d)
    const out = []
    for (let k = Math.floor(a); k < b; k++) out.push([k, (Math.min(b, k + 1) - Math.max(a, k)) / (b - a)])
    return out
  }
  return {
    width: Math.round(img.w * scale),
    height: Math.round(img.h * scale),
    region(x0, y0, w, h) {
      const data = new Uint8ClampedArray(w * h * 4)
      const xs = Array.from({ length: w }, (_, x) => under(x0 + x, img.w, dx))
      for (let y = 0; y < h; y++) {
        const rows = under(y0 + y, img.h, dy)
        for (let x = 0; x < w; x++) {
          const v = [0, 0, 0]
          for (const [sy, wy] of rows) {
            for (const [sx, wx] of xs[x]) {
              for (let c = 0; c < 3; c++) v[c] += lut[img.data[(sy * img.w + sx) * 4 + c]] * wx * wy
            }
          }
          data.set(v, (y * w + x) * 4)
        }
      }
      return { w, h, data: halfColour(data, w, h, x0 % 2, y0 % 2) }
    },
  }
}

/** Gives each 2x2 block (starting at an even pixel of the screen) one colour, keeping each pixel's brightness. */
function halfColour(data, w, h, oddX, oddY) {
  const luma = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  const out = new Uint8ClampedArray(data.length)
  for (let y = -oddY; y < h; y += 2) {
    for (let x = -oddX; x < w; x += 2) {
      const at = []
      for (const [i, j] of [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ]) {
        if (i >= 0 && i < w && j >= 0 && j < h) at.push((j * w + i) * 4)
      }
      for (let c = 0; c < 3; c++) {
        const mean = at.reduce((sum, i) => sum + data[i + c] - luma(i), 0) / at.length
        for (const i of at) out[i + c] = luma(i) + mean
      }
    }
  }
  return out
}

/** Fills a box; the picture is changed. */
function fill(img, x0, y0, x1, y1, [r, g, b]) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data.set([r, g, b], (y * img.w + x) * 4)
  return img
}

/** An arrow pointer with its tip at (x, y): white with a black edge, or the other way round. */
function pointer(img, x, y, size = 1, dark = false) {
  for (let j = 0; j < 19 * size; j++) {
    const width = Math.min(j / size, 12, 24 - j / size) * size
    for (let i = 0; i <= width; i++) {
      const edge = i < size || i > width - size
      img.data.fill(edge === dark ? 255 : 0, ((y + j) * img.w + x + i) * 4, ((y + j) * img.w + x + i) * 4 + 3)
    }
  }
  return img
}

const SCREENS = {
  'tracker/modes_2726': '2726 / 8000',
  'tracker/modes_4051': '4051 / 8000',
  'tracker/modes_5736': '5736 / 8000',
  'tracker/modes_6998': '6998 / 8000',
  'badges/wt_diamond4_6450': '6450 / 24000',
  'tracker/cb_tabyellow_240': '240 / 24000',
  'tracker/ranked_189': '189 / 2499',
  'tracker/ranked_27710': '27710 / 29999',
}

describe('at 1920x1080', () => {
  for (const [name, want] of Object.entries(SCREENS)) {
    it(`${name} reads ${want}`, () => {
      const img = load(name)
      for (const [dx, dy] of [
        [0, 0],
        [0.7, 1.3],
      ]) {
        const r = read(capture(img, { scale: 0.75, dx, dy }))
        expect(numbers(r)).toBe(want)
        expect(accepted(r)).toBe(true)
      }
    })
  }
})

describe('the post-match panel (#291)', () => {
  const POST = { 'tracker/post_5736': '5736 / 8000', 'tracker/post_countup_5556': '5556 / 8000' }
  const spots = [
    [0, 0],
    [0.3, 0.4],
    [0.7, 1.3],
    [1.6, 1.7],
  ]
  it.each([1440, 1200, 1080])('is read at %ip', (height) => {
    for (const [name, want] of Object.entries(POST)) {
      const img = load(name)
      for (const [dx, dy] of spots) {
        expect(numbers(read(capture(img, { scale: height / 1440, dx, dy }))), name).toBe(want)
      }
    }
  })
  it.each([1440, 1080, 960])('is never read wrong at %ip with a pointer on it or a digit hidden', (height) => {
    const clean = load('tracker/post_5736')
    let right = 0
    const check = (img, what) => {
      const r = read(capture(img, { scale: height / 1440 }))
      if (!accepted(r)) return
      expect(numbers(r), what).toBe('5736 / 8000')
      right++
    }
    for (let x = 1170; x < 1345; x += 9) {
      const copy = () => ({ ...clean, data: clean.data.slice() })
      check(pointer(copy(), x, 698 + (x % 5) * 6, 1 + (x % 2), x % 3 === 0), `pointer at ${x}`)
      check(fill(copy(), x, 700, x + 12, 734, [70, 4, 10]), `hidden from ${x}`)
    }
    if (height > 1000) expect(right).toBeGreaterThan(0)
  })
})

describe('with another brightness', () => {
  const tones = {
    '5% brighter': (v) => v * 1.05,
    '20% brighter': (v) => v * 1.2,
    'a higher gamma': (v) => 255 * (v / 255) ** 0.8,
    'washed out': (v) => v * 0.8 + 40,
    '10% darker': (v) => v * 0.9,
  }
  for (const [label, fn] of Object.entries(tones)) {
    it(`${label}: 0 stays 0, 5 stays 5 and 6 stays 6`, () => {
      for (const name of ['tracker/modes_4051', 'tracker/modes_6998', 'badges/wt_diamond4_6450']) {
        expect(numbers(read(capture(load(name), { tone: fn })))).toBe(SCREENS[name])
      }
    })
  }
})

describe('with part of the number covered', () => {
  // Where the text is in the screenshot, and the map's colour around it.
  const MAP = [62, 84, 112]

  it('refuses a number whose first digit is hidden', () => {
    // 240 -> 40, 2,726 -> 726 and 27,710 -> 7,710
    for (const [name, x0, x1] of [
      ['tracker/cb_tabyellow_240', 1186, 1200],
      ['tracker/modes_2726', 1184, 1203],
      ['tracker/ranked_27710', 1195, 1208],
    ]) {
      const r = read(capture(fill(load(name), x0, 1222, x1, 1254, MAP)))
      expect(r.verdict).toMatch(/may be missing/)
      expect(accepted(r)).toBe(false)
    }
  })

  it('refuses a number with a digit hidden in the middle, and says why', () => {
    for (const [name, x] of [
      ['tracker/modes_2726', 1210],
      ['tracker/ranked_27710', 1211],
    ]) {
      const r = read(capture(fill(load(name), x, 1222, x + 15, 1254, MAP)))
      expect(r.verdict).toMatch(/read \d+, but its commas/)
      expect(accepted(r)).toBe(false)
      // Not "undefined / undefined": the card would warn about those numbers.
      expect(r.shown).toBe(null)
    }
  })

  it('refuses a max whose first digit is hidden', () => {
    // 24,000 -> 4,000
    const r = read(capture(fill(load('tracker/cb_tabyellow_240'), 1250, 1222, 1263, 1254, MAP)))
    expect(accepted(r)).toBe(false)
  })

  it('never takes a wrong number with a pointer resting on it', () => {
    let right = 0
    for (const name of [
      'tracker/cb_tabyellow_240_yuv420',
      'tracker/modes_2726_yuv420',
      'tracker/ranked_27710_yuv420',
    ]) {
      const clean = load(name)
      const want = SCREENS[name.replace('_yuv420', '')]
      for (let x = 1176; x < 1330; x += 7) {
        const img = { ...clean, data: clean.data.slice() }
        const r = read(sourceOf(pointer(img, x, 1218 + (x % 5) * 6, 1 + (x % 2), x % 3 === 0)))
        if (!accepted(r)) continue
        expect(numbers(r), `${name}, pointer at ${x}`).toBe(want)
        right++
      }
    }
    expect(right).toBeGreaterThan(0)
  })

  it('refuses a post-match number with something bright over its first digit', () => {
    // 5,736 -> 736
    const covered = fill(load('tracker/post_5736'), 1174, 702, 1208, 730, [250, 250, 250])
    const r = read(capture(covered))
    expect(r.screen).toBe('post')
    expect(accepted(r)).toBe(false)
  })

  it('still reports numbers it refuses for their place, so a changed layout is noticed', () => {
    const r = read(capture(fill(load('tracker/cb_tabyellow_240'), 1186, 1222, 1200, 1254, MAP)))
    expect(r.shown).toEqual({ value: 40, maxValue: 24000 })
    expect(r.value).toBe(null)
  })
})
