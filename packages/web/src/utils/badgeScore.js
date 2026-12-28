// A season total as the game shows it, "Gold 3, 9,000 / 22,000", and back. Works from the
// season's own rank table, so also for World Tour before it counted fans. Ranked shows the
// season total itself: "Gold 1, 27,710 / 29,999".
//
// A table: { thresholds: [{ badge, points }], fans?, ranked? }, lowest badge first.
// Without thresholds there are no badges, and scores are plain totals.
import { isScore } from '@/utils/score'

/** Every badge from the bottom: { badge, from, of }. `of`: the "Y" of the game's "X / Y"; null: no end. */
export function badgeSteps({ thresholds = [], fans = false }) {
  if (!thresholds.length) return []
  const steps = thresholds.map((t) => ({ badge: t.badge, from: Number(t.points) }))
  if (steps[0].from > 0) steps.unshift({ badge: 'Unranked', from: 0 })
  return steps.map((s, i) => {
    const next = steps[i + 1]
    // The top badge shows the season total in fans seasons ("444,000 / 444,000").
    if (!next) return { ...s, of: fans ? s.from : null }
    return { ...s, of: next.from - s.from }
  })
}

const isFinished = (steps, i, { fans }) => !!fans && i === steps.length - 1

/** Where a total is: { index, badge, value, of }, `index` in badgeSteps. null without badges. */
export function badgeFromScore(total, table) {
  const steps = badgeSteps(table)
  if (!steps.length) return null
  const y = Math.max(0, Math.floor(Number(total) || 0))
  const index = steps.findLastIndex((s) => y >= s.from)
  const { badge, from, of } = steps[index]
  // Up to the last score that is still in the badge.
  if (table.ranked) return { index, badge, value: y, of: of === null ? null : from + of - 1 }
  return { index, badge, value: isFinished(steps, index, table) ? of : y - from, of }
}

/** The season total for the number shown in a badge, or null if it doesn't fit that badge. Not for Ranked. */
export function scoreFromBadge(index, value, table) {
  const steps = badgeSteps(table)
  const step = steps[index]
  if (!step || !isScore(value)) return null
  if (isFinished(steps, index, table)) return value === step.of ? value : null
  if (step.of !== null && value > step.of) return null
  return isScore(step.from + value) ? step.from + value : null
}

/** "9,000 / 22,000" */
export const progressText = ({ value, of }) =>
  of === null ? value.toLocaleString() : `${value.toLocaleString()} / ${of.toLocaleString()}`

/**
 * The score at the same place in another season's ranks: halfway Gold 2 is halfway Gold 2,
 * whether a season counted fans or win points. As it is when a table is missing.
 */
export function sameRankScore(score, from, to) {
  const [mine, theirs] = [badgeSteps({ thresholds: from }), badgeSteps({ thresholds: to })]
  if (from === to || !mine.length || !theirs.length) return score
  const i = mine.findLastIndex((s) => score >= s.from)
  const step = mine[i]
  const j = theirs.findIndex((s) => s.badge === step.badge)
  // A rank the other season doesn't have: above all of it.
  if (j < 0) return theirs.at(-1).from
  const { from: start, of } = theirs[j]
  return step.of === null || of === null ? start : start + ((score - step.from) / step.of) * of
}
