import { describe, it, expect } from 'vitest'
import {
  calcXDomain,
  calcYDomain,
  calcPaceYDomain,
  scaleXFactory,
  scaleYFactory,
  buildPathD,
  buildXTicks,
  buildAveragePacePath,
  buildDeviationWedgePath,
  buildEarnedDays,
  buildPointsEarnedData,
  buildRequiredPaceData,
  requiredPerDayFromBaseline,
} from '@/utils/chart'
import { dateToMs } from '@/utils/date'

const width = 600
const height = 360
const padding = 40

describe('chart utils', () => {
  it('calculates domains', () => {
    const today = '2025-01-01'
    const end = '2025-01-31'
    const xDomain = calcXDomain(today, end, new Date(2025, 0, 1))
    expect(xDomain[1] - xDomain[0]).toBeGreaterThan(0)

    const yDomain = calcYDomain([{ y: 1 }, { y: 5 }], 10)
    expect(yDomain[1]).toBeGreaterThan(yDomain[0])
  })

  it('scales points and builds path', () => {
    const xDomain = calcXDomain('2025-01-01', '2025-01-03', new Date(2025, 0, 1))
    const yDomain = [0, 10]
    const sx = scaleXFactory(xDomain, width, padding)
    const sy = scaleYFactory(yDomain, height, padding)
    const pts = [
      { x: sx('2025-01-01'), y: sy(0) },
      { x: sx('2025-01-02'), y: sy(5) },
      { x: sx('2025-01-03'), y: sy(10) },
    ]
    const d = buildPathD(pts)
    expect(d.startsWith('M')).toBe(true)
  })

  it('builds ticks', () => {
    const xDomain = calcXDomain('2025-01-01', '2025-01-05', new Date(2025, 0, 1))
    const ticks = buildXTicks(xDomain, width, padding, 4)
    expect(ticks.length).toBe(5)
  })
})

describe('calcPaceYDomain', () => {
  it('returns [0, 1] with no data', () => {
    expect(calcPaceYDomain([])).toEqual([0, 1])
  })

  it('keeps the floor at 0 for all-positive values (World Tour)', () => {
    expect(calcPaceYDomain([10, 40, 25])).toEqual([0, 40])
  })

  it('drops below 0 when values are negative (ranked RS loss)', () => {
    // Earned losses must render below the zero line, not clip off the bottom
    expect(calcPaceYDomain([-30, 50, -10])).toEqual([-30, 50])
  })

  it('keeps 0 in view when every value is negative', () => {
    expect(calcPaceYDomain([-5, -20])).toEqual([-20, 0])
  })

  it('avoids a zero-height domain when all values are 0', () => {
    expect(calcPaceYDomain([0, 0])).toEqual([0, 1])
  })
})

describe('buildAveragePacePath', () => {
  const seasonStart = '2025-01-01'
  const seasonEnd = '2025-01-11'
  const seasonStartMs = dateToMs(seasonStart)
  const seasonEndMs = dateToMs(seasonEnd)
  const xDomain = calcXDomain(seasonStart, seasonEnd, new Date(2025, 0, 1))
  const scaleX = scaleXFactory(xDomain, width, padding)
  const scaleY = scaleYFactory([0, 100], height, padding)

  it('returns empty string when no in-season points exist', () => {
    const result = buildAveragePacePath([], seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toBe('')
  })

  it('returns valid SVG path string', () => {
    const points = [
      { date: '2025-01-03', y: 20 },
      { date: '2025-01-06', y: 50 },
    ]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toMatch(/^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+$/)
  })

  it('computes best-fit line through origin and points', () => {
    // Points perfectly on y = 10x line (day 0 = season start)
    // (0,0) origin, (2,20), (5,50) → perfect fit, slope = 10
    // At day 10 (season end): y = 100
    const points = [
      { date: '2025-01-03', y: 20 }, // day 2
      { date: '2025-01-06', y: 50 }, // day 5
    ]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    const x1 = scaleX(seasonStart)
    const y1 = scaleY(0)
    expect(result).toContain(`M${x1},${y1}`)

    const x2 = scaleX(seasonEnd)
    const y2 = scaleY(100)
    expect(result).toContain(`L${x2},${y2}`)
  })

  it('weights toward steep early growth even with a plateau', () => {
    // Fast growth days 1-3 (10 pts/day), then plateau at day 8
    // Points: (0,0), (1,10), (2,20), (3,30), (8,35)
    // Regression slope should be pulled toward the cluster of steep points,
    // producing a higher projection than simple endpoint average (35/8 = 4.375)
    const points = [
      { date: '2025-01-02', y: 10 },
      { date: '2025-01-03', y: 20 },
      { date: '2025-01-04', y: 30 },
      { date: '2025-01-09', y: 35 },
    ]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    // Simple average would give 35/8*10 = 43.75 at season end
    // Regression should give a higher value due to steep early cluster
    const simpleProjected = (35 / 8) * 10
    // Extract projected y from the path
    const match = result.match(/L[\d.]+,([\d.]+)$/)
    const projectedY = parseFloat(match[1])
    // scaleY inverts: lower pixel = higher value
    const simpleY = scaleY(simpleProjected)
    expect(projectedY).toBeLessThan(simpleY) // less pixels = higher points
  })

  it('always starts at y=0 at season start even with non-zero intercept data', () => {
    // Points that would produce a non-zero intercept in full regression:
    // (1, 50), (2, 60) — intercept would be ~40 with full regression
    // With through-origin regression, line must start at (seasonStart, 0)
    const points = [
      { date: '2025-01-02', y: 50 },
      { date: '2025-01-03', y: 60 },
    ]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    const x1 = scaleX(seasonStart)
    const y1 = scaleY(0)
    expect(result).toContain(`M${x1},${y1}`)
  })

  it('with a single point, slope equals point_y / days_from_start', () => {
    // Only point: day 5 = 50 pts. With origin (0,0), best-fit through
    // two points is slope = 50/5 = 10. At day 10: y = 100
    const points = [{ date: '2025-01-06', y: 50 }]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    const x2 = scaleX(seasonEnd)
    const y2 = scaleY(100)
    expect(result).toContain(`L${x2},${y2}`)
  })
})

describe('buildDeviationWedgePath', () => {
  const seasonStart = '2025-01-01'
  const seasonEnd = '2025-01-11'
  const seasonStartMs = dateToMs(seasonStart)
  const seasonEndMs = dateToMs(seasonEnd)
  const xDomain = calcXDomain(seasonStart, seasonEnd, new Date(2025, 0, 1))
  const scaleX = scaleXFactory(xDomain, width, padding)
  const scaleY = scaleYFactory([0, 200], height, padding)

  it('returns empty string with 0 points', () => {
    const result = buildDeviationWedgePath([], seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toBe('')
  })

  it('returns empty string with only 1 point (need variance)', () => {
    const points = [{ date: '2025-01-06', y: 50 }]
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toBe('')
  })

  it('returns valid SVG polygon path (closed with Z)', () => {
    const points = [
      { date: '2025-01-03', y: 30 },
      { date: '2025-01-06', y: 40 },
      { date: '2025-01-09', y: 90 },
    ]
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toMatch(/^M[\d.]+,[\d.]+.*Z$/)
  })

  it('wedge starts at origin (both edges meet at season start y=0)', () => {
    const points = [
      { date: '2025-01-03', y: 30 },
      { date: '2025-01-06', y: 40 },
      { date: '2025-01-09', y: 90 },
    ]
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    const x1 = scaleX(seasonStart)
    const y1 = scaleY(0)
    // Path starts at origin
    expect(result).toMatch(new RegExp(`^M${x1},${y1}`))
    // Path returns to origin before closing
    expect(result).toContain(`L${x1},${y1}`)
  })

  it('with perfectly linear data and few points, wedge still has width (low confidence)', () => {
    // Even with zero residuals, few points means low confidence →
    // minimum deviation floor keeps the band open
    const points = [
      { date: '2025-01-03', y: 20 }, // day 2
      { date: '2025-01-06', y: 50 }, // day 5
      { date: '2025-01-11', y: 100 }, // day 10
    ]
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result).toMatch(/^M[\d.]+,[\d.]+.*Z$/)

    // Upper and lower at season end should differ (band is open)
    const x2 = scaleX(seasonEnd)
    const endMatches = result.match(new RegExp(`${x2.toFixed(0)}[\\d.]*,([\\d.]+)`, 'g')) ?? []
    expect(endMatches.length).toBeGreaterThanOrEqual(2)
    const yVals = endMatches.map((m) => parseFloat(m.split(',')[1]))
    expect(Math.abs(yVals[0] - yVals[1])).toBeGreaterThan(0)
  })

  it('lower bound never goes below 0', () => {
    const points = [
      { date: '2025-01-02', y: 50 },
      { date: '2025-01-06', y: 5 },
      { date: '2025-01-10', y: 80 },
    ]
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)

    // scaleY(0) is the max pixel y (bottom of chart). No point should exceed it.
    const maxPixelY = scaleY(0)
    const coords = result.match(/[\d.]+,[\d.]+/g)
    for (const coord of coords) {
      const pixelY = parseFloat(coord.split(',')[1])
      expect(pixelY).toBeLessThanOrEqual(maxPixelY + 0.01)
    }
  })
})

describe('buildPointsEarnedData', () => {
  it('returns empty array for empty input', () => {
    expect(buildPointsEarnedData([])).toEqual([])
  })

  it('single point has delta from implicit 0', () => {
    const points = [{ date: '2025-01-05', y: 30 }]
    const result = buildPointsEarnedData(points)
    expect(result).toEqual([{ date: '2025-01-05', y: 30 }])
  })

  it('computes deltas for multiple ascending points', () => {
    const points = [
      { date: '2025-01-01', y: 10 },
      { date: '2025-01-03', y: 25 },
      { date: '2025-01-05', y: 50 },
    ]
    const result = buildPointsEarnedData(points)
    expect(result).toEqual([
      { date: '2025-01-01', y: 10 },
      { date: '2025-01-03', y: 15 },
      { date: '2025-01-05', y: 25 },
    ])
  })

  it('handles flat segments (zero delta)', () => {
    const points = [
      { date: '2025-01-01', y: 10 },
      { date: '2025-01-02', y: 10 },
    ]
    const result = buildPointsEarnedData(points)
    expect(result).toEqual([
      { date: '2025-01-01', y: 10 },
      { date: '2025-01-02', y: 0 },
    ])
  })

  it('handles decrease (negative delta)', () => {
    const points = [
      { date: '2025-01-01', y: 50 },
      { date: '2025-01-02', y: 40 },
    ]
    const result = buildPointsEarnedData(points)
    expect(result).toEqual([
      { date: '2025-01-01', y: 50 },
      { date: '2025-01-02', y: -10 },
    ])
  })

  it('measures the first point against a non-zero baseline (ranked placement)', () => {
    // Placement at 20000; the placement day earns nothing, gains accrue after.
    const points = [
      { date: '2025-01-01', y: 20000 }, // placement
      { date: '2025-01-03', y: 20500 },
      { date: '2025-01-05', y: 21200 },
    ]
    const result = buildPointsEarnedData(points, 20000)
    expect(result).toEqual([
      { date: '2025-01-01', y: 0 },
      { date: '2025-01-03', y: 500 },
      { date: '2025-01-05', y: 700 },
    ])
  })
})

describe('buildEarnedDays', () => {
  const START = new Date('2026-12-01T00:00:00').getTime()
  const days = (...rows) => rows.map(([n, y, bar]) => ({ date: `2026-12-${String(n).padStart(2, '0')}`, y, bar }))
  const hidden = (points, base = 0, start = START) =>
    buildEarnedDays(points, base, start)
      .filter((d) => d.hidden)
      .map((d) => d.date.slice(-2))
  const STEADY = [[1, 1000], [2, 2000], [3, 3000], [4, 4200]] // prettier-ignore

  it('leaves out a catch-up, with what it earned and since when', () => {
    const out = buildEarnedDays(days(...STEADY, [20, 50000], [21, 51000]), 0, START)
    expect(out.filter((d) => d.hidden)).toEqual([{ date: '2026-12-20', y: 45800, since: '2026-12-04', hidden: true }])
    expect(out.map((d) => d.y)).toEqual([1000, 1000, 1000, 1200, 45800, 1000]) // the real amounts
  })
  it('keeps a big day that no days are missing before', () => {
    expect(hidden(days(...STEADY, [5, 50000]))).toEqual([])
  })
  it('keeps an ordinary gain after missing days', () => {
    expect(hidden(days(...STEADY, [8, 7000]))).toEqual([])
  })
  it("doesn't guess with too few other scores", () => {
    expect(hidden(days([1, 1000], [2, 2000], [20, 50000]))).toEqual([])
  })
  it('leaves out a late first score, but not one on the first day', () => {
    const more = [[21, 91000], [22, 92000], [23, 93000]] // prettier-ignore
    expect(hidden(days([20, 90000], ...more))).toEqual(['20'])
    expect(hidden(days([1, 90000], [2, 91000], [3, 92000], [4, 93000]))).toEqual([])
  })
  it('never leaves out the ranked placement, and does leave out a big loss', () => {
    const points = days([10, 20000], [11, 20100], [12, 20200], [13, 20300], [25, 9000])
    expect(hidden(points, 20000, new Date('2026-12-10T00:00:00').getTime())).toEqual(['25'])
  })
  it("follows the person's own choice", () => {
    expect(hidden(days(...STEADY, [20, 50000, 'shown']))).toEqual([])
    expect(hidden(days([1, 1000], [2, 2000, 'hidden']))).toEqual(['02'])
  })
})

describe('an average pace that falls to 0', () => {
  const scaleX = (d) => new Date(d).getUTCDate()
  const scaleY = (y) => y // points, so a corner reads as [day, points]
  const [from, to] = ['2025-01-01', '2025-01-31'].map((d) => new Date(`${d}T00:00:00`).getTime())
  const points = [
    { date: '2025-01-01', y: 1000 },
    { date: '2025-01-05', y: 700 },
    { date: '2025-01-09', y: 420 },
  ]
  const args = [points, from, to, scaleX, scaleY, { ms: from, y: 1000 }]
  const corners = (d) => d.match(/-?[\d.]+,-?[\d.]+/g).map((c) => c.split(',').map(Number))

  it('stops there, inside its band', () => {
    const [, end] = corners(buildAveragePacePath(...args))
    expect(end[1]).toBe(0)
    expect(end[0]).toBeGreaterThan(9)
    expect(end[0]).toBeLessThan(31)
    const band = corners(buildDeviationWedgePath(...args))
    expect(Math.min(...band.map(([, y]) => y))).toBe(0)
    const lowerReachesZero = Math.min(...band.filter(([, y]) => y === 0).map(([x]) => x))
    expect(lowerReachesZero).toBeLessThan(end[0])
  })
})

describe('ranked placement baseline', () => {
  const seasonStart = '2025-01-01'
  const seasonEnd = '2025-01-11'
  const seasonStartMs = dateToMs(seasonStart)
  const seasonEndMs = dateToMs(seasonEnd)
  const xDomain = calcXDomain(seasonStart, seasonEnd, new Date(2025, 0, 1))
  const scaleX = scaleXFactory(xDomain, width, padding)
  // Wide y-domain to cover ranked RS values
  const scaleY = scaleYFactory([0, 30000], height, padding)

  it('average pace line is anchored at the placement point, not (start, 0)', () => {
    // Placement 20000 on day 2, then +500/day. Baseline = placement point.
    const points = [
      { date: '2025-01-03', y: 20000 }, // day 2 — placement
      { date: '2025-01-05', y: 21000 }, // day 4
      { date: '2025-01-07', y: 22000 }, // day 6
    ]
    const baseline = { ms: dateToMs('2025-01-03'), y: 20000 }
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    // Line should START at the placement point (day 2, 20000), not (start, 0)
    const x1 = scaleX('2025-01-03')
    const y1 = scaleY(20000)
    expect(result.startsWith(`M${x1},${y1}`)).toBe(true)
    // ...and NOT at season start / zero
    expect(result.startsWith(`M${scaleX(seasonStart)},${scaleY(0)}`)).toBe(false)
  })

  it('without a baseline it still anchors at (start, 0) — World Tour unchanged', () => {
    const points = [
      { date: '2025-01-03', y: 20000 },
      { date: '2025-01-05', y: 21000 },
    ]
    const result = buildAveragePacePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY)
    expect(result.startsWith(`M${scaleX(seasonStart)},${scaleY(0)}`)).toBe(true)
  })

  it('deviation wedge fans out from the placement point', () => {
    const points = [
      { date: '2025-01-03', y: 20000 },
      { date: '2025-01-05', y: 21000 },
      { date: '2025-01-07', y: 22000 },
    ]
    const baseline = { ms: dateToMs('2025-01-03'), y: 20000 }
    const result = buildDeviationWedgePath(points, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    // Both wedge edges meet at the placement point (day 2, 20000)
    const x1 = scaleX('2025-01-03')
    const y0 = scaleY(20000)
    expect(result.startsWith(`M${x1},${y0}`)).toBe(true)
    expect(result.trimEnd().endsWith(`L${x1},${y0} Z`)).toBe(true)
  })

  it('treats the placement point as the anchor only, not a counted sample', () => {
    // The placement point coincides with the baseline. Whether or not it appears
    // in the input, the wedge must be identical — it's the anchor, not a sample.
    // (If it were double-counted, the extra zero-residual point would inflate n
    // and shrink the band.)
    const baseline = { ms: dateToMs('2025-01-03'), y: 20000 }
    const withPlacement = [
      { date: '2025-01-03', y: 20000 }, // placement == baseline
      { date: '2025-01-05', y: 21000 },
      { date: '2025-01-07', y: 22000 },
    ]
    const withoutPlacement = [
      { date: '2025-01-05', y: 21000 },
      { date: '2025-01-07', y: 22000 },
    ]
    const a = buildDeviationWedgePath(withPlacement, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    const b = buildDeviationWedgePath(withoutPlacement, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    expect(a).toBe(b)
    // Same invariance holds for the average-pace line.
    const pa = buildAveragePacePath(withPlacement, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    const pb = buildAveragePacePath(withoutPlacement, seasonStartMs, seasonEndMs, scaleX, scaleY, baseline)
    expect(pa).toBe(pb)
  })

  it('required/day from baseline matches the placement→goal slope (and 0→goal for World Tour)', () => {
    const goal = 30000
    // World Tour: baseline (seasonStart, 0) over the 10-day season → goal / 10
    const wt = requiredPerDayFromBaseline(goal, 0, seasonStartMs, seasonEndMs)
    expect(wt).toBe(goal / 10)

    // Ranked: placement 20000 on day 2 → (30000 - 20000) over the 8 days left
    const placementMs = dateToMs('2025-01-03')
    const ranked = requiredPerDayFromBaseline(goal, 20000, placementMs, seasonEndMs)
    expect(ranked).toBe((30000 - 20000) / 8)
  })

  it('required/day clamps the day count to at least 1', () => {
    // Baseline at season end → 0 days left, must not divide by zero
    const result = requiredPerDayFromBaseline(30000, 20000, seasonEndMs, seasonEndMs)
    expect(result).toBe(30000 - 20000)
    expect(Number.isFinite(result)).toBe(true)
  })
})

describe('buildRequiredPaceData', () => {
  // Season: 2025-01-01 to 2025-04-11 (100 days)
  const seasonEnd = '2025-04-11'
  const seasonEndMs = dateToMs(seasonEnd)

  it('returns empty array for empty input', () => {
    expect(buildRequiredPaceData([], 1000, seasonEndMs)).toEqual([])
  })

  it('matches the example: 100 days left, cumulative=10, goal=1000 => 9.9', () => {
    // 2025-01-01 is 100 days before 2025-04-11
    const points = [{ date: '2025-01-01', y: 10 }]
    const result = buildRequiredPaceData(points, 1000, seasonEndMs)
    expect(result.length).toBe(1)
    expect(result[0].date).toBe('2025-01-01')
    expect(result[0].y).toBeCloseTo(9.9, 1)
  })

  it('required pace decreases as player catches up', () => {
    const points = [
      { date: '2025-01-01', y: 10 }, // 100 days left, need 990 => 9.9/day
      { date: '2025-01-11', y: 200 }, // 90 days left, need 800 => ~8.89/day
    ]
    const result = buildRequiredPaceData(points, 1000, seasonEndMs)
    expect(result.length).toBe(2)
    expect(result[1].y).toBeLessThan(result[0].y)
  })

  it('excludes points at or past season end (daysRemaining <= 0)', () => {
    const points = [
      { date: '2025-01-01', y: 10 },
      { date: '2025-04-11', y: 500 }, // exactly season end
    ]
    const result = buildRequiredPaceData(points, 1000, seasonEndMs)
    expect(result.length).toBe(1)
    expect(result[0].date).toBe('2025-01-01')
  })

  it('asks for nothing more when the goal is already exceeded', () => {
    const points = [{ date: '2025-01-01', y: 1500 }]
    const result = buildRequiredPaceData(points, 1000, seasonEndMs)
    expect(result).toEqual([{ date: '2025-01-01', y: 0 }])
  })
})
