import { clamp, dateToMs } from '@/utils/date'
import type { Point } from './types'

interface DailyPlanOptions {
  points: Point[]
  goal: number | null
  seasonStart: string
  seasonEnd: string
  today: string
  ranked?: boolean
  /** The top of the rank table. */
  max?: number
}

const DAY = 24 * 60 * 60 * 1000
const daysBetween = (fromMs: number, toMs: number) => Math.round((toMs - fromMs) / DAY)

/**
 * What the app's main screen says about today: how much to earn per day to
 * reach the goal, how much of that is done, and where the current pace ends.
 *
 * The daily target is worked out from the total at the START of today, over the
 * days left including today, so it holds still while you log during the day.
 */
export function dailyPlan({
  points,
  goal,
  seasonStart,
  seasonEnd,
  today,
  ranked = false,
  max = Infinity,
}: DailyPlanOptions) {
  const startMs = dateToMs(seasonStart)
  const endMs = dateToMs(seasonEnd)
  const todayMs = dateToMs(today)
  const inSeason = points
    .map((p) => ({ ms: dateToMs(p.date), y: Number(p.y) || 0 }))
    .filter((p) => p.ms >= startMs && p.ms <= endMs)
    .sort((a, b) => a.ms - b.ms)
  const last = inSeason[inSeason.length - 1]
  const total = last ? last.y : 0

  // World Tour starts every season at 0; ranked starts at the placement score,
  // which is the first record.
  const base = ranked && inSeason.length ? inSeason[0] : { ms: startMs, y: 0 }
  const before = inSeason.filter((p) => p.ms < todayMs).pop()
  const startOfToday = before ? before.y : base.y
  const loggedToday = inSeason.some((p) => p.ms === todayMs)
  const gained = loggedToday ? total - startOfToday : 0

  // TypeScript can't tell that this makes `goal` a number: hence the `goal!` below.
  const hasGoal = Number.isFinite(goal)
  const daysLeft = Math.max(1, daysBetween(todayMs, endMs) + 1)
  // Dropped below the goal today (Ranked): there is something to earn again.
  const from = startOfToday >= goal! && total < goal! ? total : startOfToday
  const perDay = hasGoal ? Math.max(0, Math.ceil((goal! - from) / daysLeft)) : 0

  // Average since the season (or placement) began, idle days included. Today only
  // counts once it has a score. The placement's own day never does: that score is
  // what the climb starts from.
  const days = daysBetween(base.ms, endMs) + (ranked ? 0 : 1)
  const daysPlayed = days - daysLeft + (loggedToday ? 1 : 0)
  const projected =
    last && daysPlayed >= 1 && todayMs <= endMs
      ? clamp(Math.round(base.y + ((total - base.y) / daysPlayed) * days), 0, max)
      : null

  return {
    total,
    startOfToday,
    gained,
    perDay,
    // Never more than what the goal itself still takes.
    toGo: hasGoal ? Math.max(0, Math.min(perDay - gained, goal! - total)) : 0,
    // A goal of 0 (Bronze 4 in Ranked) isn't reached without a score.
    reached: hasGoal && !!last && total >= goal!,
    placed: !!last,
    projected,
    over: todayMs > endMs,
  }
}

export type DailyPlan = ReturnType<typeof dailyPlan>
