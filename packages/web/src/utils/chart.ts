// Chart math utilities (pure)
import { addDays, dateToMs, msToDateInput } from './date'
import type { Point, ScorePoint } from './types'

/** Lowest and highest value. */
export type Domain = [number, number]
/** A place in the drawing. */
export interface XY {
  x: number
  y: number
}
/** Where a line starts: see buildAveragePacePath. */
interface Baseline {
  ms: number
  y: number
}
type ScaleX = (date: string) => number
type ScaleY = (y: number) => number

export const MS_PER_DAY = 86400000

export function calcXDomain(
  seasonStart: string | null | undefined,
  seasonEnd: string | null | undefined,
  today = new Date(),
): Domain {
  const startMs = dateToMs(seasonStart || today)
  const endMs = dateToMs(seasonEnd || new Date(today.getTime() + MS_PER_DAY))
  return startMs === endMs ? [startMs - MS_PER_DAY, endMs + MS_PER_DAY] : [startMs, endMs]
}

export function calcYDomain(points: Point[], goalWinPoints?: number | null): Domain {
  // Lower bound fixed at 0, upper bound is the maximum across data points and goal
  const ys = points.length ? points.map((p) => p.y) : []
  if (Number.isFinite(goalWinPoints)) ys.push(goalWinPoints!)
  const max = ys.length ? Math.max(0, ...ys) : 1
  const min = 0
  // Ensure non-zero height
  const upper = max === min ? 1 : max
  return [min, upper]
}

// Y-domain for the pace sub-graph. Always includes 0 so the zero reference line
// is meaningful, and allows a negative floor so ranked RS losses (negative
// earned/required values) render below the line instead of clipping off-bottom.
export function calcPaceYDomain(allY: number[]): Domain {
  if (!allY.length) return [0, 1]
  const max = Math.max(0, ...allY)
  const min = Math.min(0, ...allY)
  return max === min ? [min, min + 1] : [min, max]
}

export function roundTidy(n: number): number {
  if (!isFinite(n)) return 0
  const absn = Math.abs(n)
  if (absn === 0) return 0
  const pow = Math.pow(10, Math.floor(Math.log10(absn)))
  return Math.round(n / pow) * pow
}

export function scaleXFactory(xDomain: Domain, width: number, padding: number): ScaleX {
  const plotWidth = width - padding * 2
  return (dateStr) => {
    const [min, max] = xDomain
    const x = dateToMs(dateStr)
    const t = (x - min) / (max - min)
    return padding + Math.min(Math.max(t, 0), 1) * plotWidth
  }
}

export function scaleYFactory(yDomain: Domain, height: number, padding: number): ScaleY {
  const plotHeight = height - padding * 2
  return (y) => {
    const [min, max] = yDomain
    return padding + (1 - (y - min) / (max - min)) * plotHeight
  }
}

export function buildPathD(pointsScaled: XY[]): string {
  if (pointsScaled.length < 2) return ''
  return pointsScaled.reduce((d, p, i) => d + `${i === 0 ? 'M' : ' L'}${p.x},${p.y}`, '')
}

// `baseline` is the anchor the pace line is drawn from: { ms, y }. For World
// Tour it is season start at 0 points; for ranked it is the placement point
// (first recorded point) so the line measures gains *since placement* rather
// than from 0. Defaults preserve the original season-start/zero behavior.
// `activeShare` slows the pace down for the days without a score since the last
// one: the share of the time so far that came before it.
export function buildAveragePacePath(
  pointsInSeason: Point[],
  seasonStartMs: number,
  seasonEndMs: number,
  scaleX: ScaleX,
  scaleY: ScaleY,
  baseline: Baseline | null = { ms: seasonStartMs, y: 0 },
  activeShare = 1,
): string {
  if (!pointsInSeason.length) return ''

  const baseMs = baseline?.ms ?? seasonStartMs
  const baseY = baseline?.y ?? 0

  // Convert points to (dayOffset, yOffset) pairs relative to the baseline
  // anchor, plus the anchor itself at the origin (0, 0). A point that coincides
  // with the anchor (e.g. the ranked placement point) is skipped — the synthetic
  // origin already represents it, so it must not be counted twice.
  const pts = [{ x: 0, y: 0 }]
  for (const p of pointsInSeason) {
    const day = (dateToMs(p.date) - baseMs) / MS_PER_DAY
    const yOff = p.y - baseY
    if (day === 0 && yOff === 0) continue
    pts.push({ x: day, y: yOff })
  }

  // Through-origin least-squares regression: y = slope * x
  // Anchors the line at the baseline. slope = Σ(x·y) / Σ(x²)
  let sumXX = 0,
    sumXY = 0
  for (const p of pts) {
    sumXX += p.x * p.x
    sumXY += p.x * p.y
  }
  if (sumXX === 0) return ''

  const slope = (sumXY / sumXX) * activeShare
  const totalDays = (seasonEndMs - baseMs) / MS_PER_DAY
  const yAtEnd = baseY + slope * totalDays

  const startDateStr = msToDateInput(baseMs)
  const endDateStr = msToDateInput(seasonEndMs)
  const x1 = scaleX(startDateStr)
  const y1 = scaleY(baseY)
  const x2 = scaleX(endDateStr)
  const [end] = lineDownToZero(x1, baseY, x2, yAtEnd)
  return `M${x1},${y1} L${end.x},${scaleY(end.y)}`
}

/** Where a line from (x1, y1) to (x2, y2) goes if it can't drop below 0: its corners after the start. */
function lineDownToZero(x1: number, y1: number, x2: number, y2: number): XY[] {
  if (y2 >= 0) return [{ x: x2, y: y2 }]
  const x = x1 + (x2 - x1) * (y1 / (y1 - y2))
  return [
    { x, y: 0 },
    { x: x2, y: 0 },
  ]
}

// See buildAveragePacePath for `baseline` and `activeShare`. The wedge is anchored at the same
// point so its uncertainty band fans out from the baseline, not from 0.
export function buildDeviationWedgePath(
  pointsInSeason: Point[],
  seasonStartMs: number,
  seasonEndMs: number,
  scaleX: ScaleX,
  scaleY: ScaleY,
  baseline: Baseline | null = { ms: seasonStartMs, y: 0 },
  activeShare = 1,
): string {
  if (pointsInSeason.length < 2) return ''

  const baseMs = baseline?.ms ?? seasonStartMs
  const baseY = baseline?.y ?? 0

  // Convert to (dayOffset, yOffset) relative to the baseline, plus origin. The
  // point coinciding with the anchor (e.g. the ranked placement point) is
  // skipped: it is the regression anchor, not a variance-bearing sample, so
  // counting it would inflate the sample size and shrink the wedge.
  const pts = [{ x: 0, y: 0 }]
  for (const p of pointsInSeason) {
    const day = (dateToMs(p.date) - baseMs) / MS_PER_DAY
    const yOff = p.y - baseY
    if (day === 0 && yOff === 0) continue
    pts.push({ x: day, y: yOff })
  }

  // Through-origin regression: slope = Σ(x·y) / Σ(x²)
  let sumXX = 0,
    sumXY = 0
  for (const p of pts) {
    sumXX += p.x * p.x
    sumXY += p.x * p.y
  }
  if (sumXX === 0) return ''
  const slope = sumXY / sumXX

  // Sample standard deviation of residuals (exclude synthetic origin, use N-1)
  const dataPoints = pts.slice(1) // exclude (0,0) origin
  let sumResidualSq = 0
  for (const p of dataPoints) {
    const residual = p.y - slope * p.x
    sumResidualSq += residual * residual
  }
  const n = dataPoints.length
  const stdDev = n > 1 ? Math.sqrt(sumResidualSq / (n - 1)) : Math.sqrt(sumResidualSq)

  // Scale uncertainty inversely with sample size — fewer points = wider band.
  // Approximates t-distribution critical value for small samples.
  const tFactor = n <= 2 ? 4.303 : n <= 3 ? 3.182 : n <= 5 ? 2.776 : n <= 10 ? 2.228 : 1.96

  const totalDays = (seasonEndMs - baseMs) / MS_PER_DAY
  const startDateStr = msToDateInput(baseMs)
  const endDateStr = msToDateInput(seasonEndMs)
  const x1 = scaleX(startDateStr)
  const x2 = scaleX(endDateStr)

  // Minimum deviation floor: with few points, even if residuals are tiny,
  // the band should reflect low confidence. Floor is a percentage of the
  // projected endpoint that shrinks as data grows.
  // TODO: make this logic smarter
  const projected = slope * activeShare * totalDays
  const projectedMag = Math.abs(projected)
  const minDeviation = n <= 3 ? projectedMag * 0.3 : n <= 6 ? projectedMag * 0.15 : projectedMag * 0.05
  const deviation = Math.max(stdDev * tFactor, minDeviation)
  const yUpperEnd = baseY + projected + deviation
  const yLowerEnd = baseY + projected - deviation

  // Polygon: baseline anchor → upper end → lower end → anchor → close
  const upper = lineDownToZero(x1, baseY, x2, yUpperEnd)
  const lower = lineDownToZero(x1, baseY, x2, yLowerEnd).reverse()
  const corners = [...upper, ...lower].map((p) => `L${p.x},${scaleY(p.y)}`).join(' ')
  const y0 = scaleY(baseY)

  return `M${x1},${y0} ${corners} L${x1},${y0} Z`
}

// Required points/day to reach the goal from a baseline anchor by season end,
// i.e. the slope of the baseline→goal projection. World Tour anchors at
// (seasonStart, 0); ranked anchors at the placement point.
export function requiredPerDayFromBaseline(
  goalWinPoints: number,
  baselineY: number,
  baselineMs: number,
  seasonEndMs: number,
): number {
  const days = Math.max(1, Math.round((seasonEndMs - baselineMs) / MS_PER_DAY))
  return (goalWinPoints - baselineY) / days
}

// 0 once the goal is passed.
export function buildRequiredPaceData(sortedPoints: Point[], goalWinPoints: number, seasonEndMs: number): Point[] {
  const out: Point[] = []
  for (const p of sortedPoints) {
    const daysRemaining = (seasonEndMs - dateToMs(p.date)) / MS_PER_DAY
    if (daysRemaining <= 0) continue
    out.push({ date: p.date, y: Math.max(0, (goalWinPoints - p.y) / daysRemaining) })
  }
  return out
}

// `baselineY` is the value the first point is measured against. Defaults to 0
// (World Tour starts at 0). In ranked, pass the placement value so the
// placement day shows 0 earned rather than the full placement total.
export function buildPointsEarnedData(sortedPoints: Point[], baselineY = 0): Point[] {
  let prev = baselineY
  return sortedPoints.map((p) => {
    const delta = p.y - prev
    prev = p.y
    return { date: p.date, y: delta }
  })
}

const CATCH_UP_TIMES = 4
const CATCH_UP_MIN_OTHERS = 3
const median = (sorted: number[]) => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2

/** What a score earned. */
export interface EarnedDay extends Point {
  /** The score before it, if days are missing in between; else ''. */
  since: string
  hidden: boolean
}

/**
 * What each score earned (see buildPointsEarnedData), and whether to leave it out of
 * the points-per-day graph. The person's own choice (`bar` on the point) decides; else
 * a catch-up is left out: days without a score came before it, and it is far above
 * what their other scores usually earn.
 *
 * @param baselineY  see buildPointsEarnedData
 * @param startMs  the first day scores count from: a late first score is a catch-up too
 */
export function buildEarnedDays(sortedPoints: ScorePoint[], baselineY = 0, startMs = NaN): EarnedDay[] {
  const earned = buildPointsEarnedData(sortedPoints, baselineY)
  const sizes = earned.map((e) => Math.abs(e.y))
  return earned.map((e, i) => {
    const before = i ? sortedPoints[i - 1].date : ''
    // On the first day itself nothing is missing yet.
    const nextDay = before ? addDays(before, 1).getTime() : startMs
    const missed = dateToMs(e.date) > nextDay
    const others = sizes.filter((size, j) => j !== i && size > 0).sort((a, b) => a - b)
    const isCatchUp = missed && others.length >= CATCH_UP_MIN_OTHERS && sizes[i] > CATCH_UP_TIMES * median(others)
    const { bar } = sortedPoints[i]
    return { ...e, since: missed ? before || msToDateInput(startMs) : '', hidden: bar ? bar === 'hidden' : isCatchUp }
  })
}

// Keys of the seasons the user has at least one point inside, where each
// season is { key, startMs, endMs } and the window is inclusive. Used to gate
// the season picker so we never offer a previous season with no data.
export function seasonsWithDataKeys(
  points: Point[],
  seasons: { key: string; startMs: number; endMs: number }[],
): Set<string> {
  const keys = new Set<string>()
  for (const s of seasons) {
    const has = points.some((p) => {
      const ms = dateToMs(p.date)
      return isFinite(ms) && ms >= s.startMs && ms <= s.endMs
    })
    if (has) keys.add(s.key)
  }
  return keys
}

// Re-maps a previous season's points onto the viewed season's x-axis by
// day-of-season, so day 0 of each season lines up (e.g. "where was I on day 12
// last season vs this one"). Returns raw { date, y } pairs, with the score they
// come from as `score`, which the caller scales with the viewed season's scaleX/scaleY. Points whose elapsed day falls past
// the viewed season's end are dropped rather than clamped to the right edge.
export function mapOverlayByDayOfSeason<P extends Point>(
  overlayPoints: P[],
  overlayStartMs: number,
  viewedStartMs: number,
  viewedEndMs: number,
): (Point & { score: P })[] {
  const out: (Point & { score: P })[] = []
  if (!isFinite(overlayStartMs) || !isFinite(viewedStartMs)) return out
  for (const p of overlayPoints) {
    const ms = dateToMs(p.date)
    if (!isFinite(ms)) continue
    // Whole days, not hours: a season has a 23 or 25 hour day when the clocks change.
    const day = Math.round((ms - overlayStartMs) / MS_PER_DAY)
    const mappedMs = addDays(new Date(viewedStartMs), day).getTime()
    if (isFinite(viewedEndMs) && mappedMs > viewedEndMs) continue
    out.push({ date: msToDateInput(mappedMs), y: p.y, score: p })
  }
  return out
}

export function buildXTicks(xDomain: Domain, width: number, padding: number, n = 4): { x: number; label: string }[] {
  const plotWidth = width - padding * 2
  const [min, max] = xDomain
  const out: { x: number; label: string }[] = []
  for (let i = 0; i <= n; i++) {
    const ms = min + (i / n) * (max - min)
    const x = padding + (i / n) * plotWidth
    out.push({ x, label: msToDateInput(ms) })
  }
  return out
}
