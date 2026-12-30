// A season total as the game shows it, "Gold 3, 9,000 / 22,000", and back. Works from the
// season's own rank table, so also for World Tour before it counted fans. Ranked shows the
// season total itself: "Gold 1, 27,710 / 29,999".
//
import { isScore } from '@/utils/score'
import type { Threshold } from './types'

export interface RankTable {
  /** Lowest badge first. Without any there are no badges, and scores are plain totals. */
  thresholds?: Threshold[]
  fans?: boolean
  ranked?: boolean
}

/** What a list or input of scores needs to show them as the game does. */
export interface ScoreTable extends RankTable {
  unit?: string
}

export interface BadgeStep {
  badge: string
  from: number
  /** The "Y" of the game's "X / Y"; null: no end. */
  of: number | null
}

/** Where a total is: `index` in badgeSteps, and `value` of `of` in that badge. */
export interface BadgePlace {
  index: number
  badge: string
  value: number
  of: number | null
}

/** Every badge from the bottom. */
export function badgeSteps({ thresholds = [], fans = false }: RankTable): BadgeStep[] {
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

const isFinished = (steps: BadgeStep[], i: number, { fans }: RankTable) => !!fans && i === steps.length - 1

/** Where a total is. null without badges. */
export function badgeFromScore(total: number, table: RankTable): BadgePlace | null {
  const steps = badgeSteps(table)
  if (!steps.length) return null
  const y = Math.max(0, Math.floor(Number(total) || 0))
  const index = steps.findLastIndex((s) => y >= s.from)
  const { badge, from, of } = steps[index]
  // Up to the last score that is still in the badge.
  if (table.ranked) return { index, badge, value: y, of: of === null ? null : from + of - 1 }
  return { index, badge, value: isFinished(steps, index, table) ? of! : y - from, of }
}

/** The season total for the number shown in a badge, or null if it doesn't fit that badge. Not for Ranked. */
export function scoreFromBadge(index: number, value: number, table: RankTable): number | null {
  const steps = badgeSteps(table)
  const step = steps[index]
  if (!step || !isScore(value)) return null
  if (isFinished(steps, index, table)) return value === step.of ? value : null
  if (step.of !== null && value > step.of) return null
  return isScore(step.from + value) ? step.from + value : null
}

/** "9,000 / 22,000" */
export const progressText = ({ value, of }: Pick<BadgePlace, 'value' | 'of'>): string =>
  of === null ? value.toLocaleString() : `${value.toLocaleString()} / ${of.toLocaleString()}`

/**
 * The score at the same place in another season's ranks: halfway Gold 2 is halfway Gold 2,
 * whether a season counted fans or win points. As it is when a table is missing.
 */
export function sameRankScore(score: number, from?: Threshold[], to?: Threshold[]): number {
  const [mine, theirs] = [badgeSteps({ thresholds: from }), badgeSteps({ thresholds: to })]
  if (from === to || !mine.length || !theirs.length) return score
  const i = mine.findLastIndex((s) => score >= s.from)
  const step = mine[i]
  const j = theirs.findIndex((s) => s.badge === step.badge)
  // A rank the other season doesn't have: above all of it.
  if (j < 0) return theirs.at(-1)!.from
  const { from: start, of } = theirs[j]
  return step.of === null || of === null ? start : start + ((score - step.from) / step.of) * of
}
