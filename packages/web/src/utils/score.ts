import { MAX_WIN_POINTS, WinPointsSchema } from '@season-sprint/shared'

/** Whether this can be saved as a score: the server's own rule. An empty box ('') can't. */
export const isScore = (value: unknown): boolean => WinPointsSchema.safeParse(value).success

/** Why a score can't be saved on this day, or ''. Days are YYYY-MM-DD; without firstDay any past day is fine. */
export function dayError(date: string, firstDay?: string | null, today?: string | null): string {
  if (!date) return ''
  if (today && date > today) return "That day hasn't come yet."
  return firstDay && date < firstDay ? 'That day is before this season started.' : ''
}

/** What to say under a score box. Nothing while it's empty. */
export function scoreError(value: number | ''): string {
  if (value === '' || isScore(value)) return ''
  return value > MAX_WIN_POINTS ? 'That number is too big.' : 'Enter a whole number, 0 or more.'
}
