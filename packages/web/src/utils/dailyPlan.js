import { dateToMs } from "@/utils/date";

const DAY = 24 * 60 * 60 * 1000;
const daysBetween = (fromMs, toMs) => Math.round((toMs - fromMs) / DAY);

/**
 * What the app's main screen says about today: how much to earn per day to
 * reach the goal, how much of that is done, and where the current pace ends.
 *
 * The daily target is worked out from the total at the START of today, over the
 * days left including today, so it holds still while you log during the day.
 *
 * @param {{ points: Array<{date: string, y: number}>, goal: number|null,
 *   seasonStart: string, seasonEnd: string, today: string, ranked?: boolean }} opts
 */
export function dailyPlan({ points, goal, seasonStart, seasonEnd, today, ranked = false }) {
  const startMs = dateToMs(seasonStart);
  const endMs = dateToMs(seasonEnd);
  const todayMs = dateToMs(today);
  const inSeason = points
    .map((p) => ({ ms: dateToMs(p.date), y: Number(p.y) || 0 }))
    .filter((p) => p.ms >= startMs && p.ms <= endMs)
    .sort((a, b) => a.ms - b.ms);
  const last = inSeason[inSeason.length - 1];
  const total = last ? last.y : 0;

  // World Tour starts every season at 0; ranked starts at the placement score,
  // which is the first record.
  const base = ranked && inSeason.length ? inSeason[0] : { ms: startMs, y: 0 };
  const before = inSeason.filter((p) => p.ms < todayMs).pop();
  const startOfToday = before ? before.y : base.y;
  const loggedToday = inSeason.some((p) => p.ms === todayMs);
  const gained = loggedToday ? total - startOfToday : 0;

  const hasGoal = Number.isFinite(goal);
  const daysLeft = Math.max(1, daysBetween(todayMs, endMs) + 1);
  const perDay = hasGoal ? Math.max(0, Math.ceil((goal - startOfToday) / daysLeft)) : 0;

  // Average since the season (or placement) began, idle days included.
  const daysPlayed = daysBetween(base.ms, todayMs);
  const projected =
    last && daysPlayed >= 1 && todayMs <= endMs
      ? Math.round(total + ((total - base.y) / daysPlayed) * daysBetween(todayMs, endMs))
      : null;

  return {
    total,
    startOfToday,
    gained,
    perDay,
    toGo: Math.max(0, perDay - gained),
    reached: hasGoal && total >= goal,
    projected,
  };
}
