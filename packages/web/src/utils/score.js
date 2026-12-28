import { MAX_WIN_POINTS, WinPointsSchema } from '@season-sprint/shared'

/** Whether this can be saved as a score: the server's own rule. An empty box ('') can't. */
export const isScore = (value) => WinPointsSchema.safeParse(value).success

/** What to say under a score box. Nothing while it's empty. */
export function scoreError(value) {
  if (value === '' || isScore(value)) return ''
  return value > MAX_WIN_POINTS ? 'That number is too big.' : 'Enter a whole number, 0 or more.'
}
