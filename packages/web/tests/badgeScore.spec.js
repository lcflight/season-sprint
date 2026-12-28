// A season total as the badge and points the game shows, and back.
import { describe, expect, it } from 'vitest'
import { badgeFromScore, badgeSteps, progressText, sameRankScore, scoreFromBadge } from '@/utils/badgeScore'
import { fansBadgeName, fansReadoutFromTotal, fansTotalFromReadout } from '@/utils/fans'
import ScoreInput from '@/components/ScoreInput.vue'
import { start } from './helpers/component'
import WIN_POINTS from '@/data/worldTourRanks.json'
import BY_SEASON from '@/data/worldTourRanksBySeason.json'

const FANS = BY_SEASON['Season 12']
const RANKED = {
  ranked: true,
  thresholds: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'].flatMap((metal, m) =>
    [4, 3, 2, 1].map((tier, i) => ({ badge: `${metal} ${tier}`, points: m * 10000 + i * 2500 })),
  ),
}
const shown = (total, table) => {
  const at = badgeFromScore(total, table)
  return `${at.badge} ${progressText(at)}`
}

it('shows fans as the game does, the same as the fans forms', () => {
  expect(shown(0, FANS)).toBe('Unranked 0 / 2,000')
  expect(shown(119000, FANS)).toBe('Gold 3 9,000 / 22,000')
  expect(shown(444000, FANS)).toBe('Emerald 1 444,000 / 444,000')
  for (let total = 0; total <= 444000; total += 500) {
    const { badge, inRank, required } = fansReadoutFromTotal(total)
    expect(shown(total, FANS)).toBe(`${fansBadgeName(badge)} ${progressText({ value: inRank, of: required })}`)
    expect(scoreFromBadge(badge, inRank, FANS)).toBe(fansTotalFromReadout(inRank, required, badge))
  }
})

it('shows ranked as the game does: the season total, up to the end of the badge', () => {
  expect(shown(0, RANKED)).toBe('Bronze 4 0 / 2,499')
  expect(shown(22689, RANKED)).toBe('Gold 3 22,689 / 24,999')
  expect(shown(27710, RANKED)).toBe('Gold 1 27,710 / 29,999') // tracker/ranked_27710.png
  expect(shown(51234, RANKED)).toBe('Diamond 1 51,234') // the top one has no end
})

it.each([
  ['fans', FANS, 444000],
  ['win points', { thresholds: WIN_POINTS }, 3000],
])('gives back every total it shows (%s)', (_, table, max) => {
  for (let total = 0; total <= max; total += Math.ceil(max / 700)) {
    const { index, value } = badgeFromScore(total, table)
    expect(scoreFromBadge(index, value, table)).toBe(total)
  }
})

it('ranked scores are typed as the season total, and the badge follows', async () => {
  const input = start(ScoreInput, { modelValue: 27710, table: RANKED })
  const html = await input.html()
  expect(html).toContain('aria-label="Season total"')
  expect(html).toContain('Gold 1, 27,710 / 29,999')
  expect(html).not.toContain('<select')
  input.vm.plain = 31000
  expect(input.emitted).toEqual([['update:modelValue', 31000]])
  input.stop()
})

describe("a number that doesn't fit", () => {
  it.each([
    ['', null],
    [-1, null],
    [5.5, null],
    [22000, 132000],
    [22001, null],
  ])('Gold 3 with %s', (value, total) => {
    expect(scoreFromBadge(10, value, FANS)).toBe(total)
  })
  it('the top fans badge takes only its total', () => {
    expect(scoreFromBadge(24, 443999, FANS)).toBeNull()
    expect(scoreFromBadge(24, 444000, FANS)).toBe(444000)
  })
  it('there are no badges without a table', () => {
    expect(badgeSteps({})).toEqual([])
    expect(badgeFromScore(100, {})).toBeNull()
    expect(scoreFromBadge(0, 100, {})).toBeNull()
  })
})

describe('sameRankScore', () => {
  const same = (y) => sameRankScore(y, WIN_POINTS, FANS.thresholds)
  it('puts a score at the same place in the same rank', () => {
    for (const { badge, points } of FANS.thresholds) {
      expect(same(WIN_POINTS.find((t) => t.badge === badge).points)).toBe(points)
    }
    expect(same(0)).toBe(0)
    // Gold 2 took 525 to 600 win points; it takes 132,000 to 156,000 fans.
    expect(same(562.5)).toBe(144000)
    expect(same(99999)).toBe(444000)
  })
  it('goes back the other way', () => {
    for (const y of [10, 480, 1234, 2300]) expect(sameRankScore(same(y), FANS.thresholds, WIN_POINTS)).toBeCloseTo(y)
  })
  it('leaves scores alone with the same ranks, or none', () => {
    expect(sameRankScore(500, WIN_POINTS, WIN_POINTS)).toBe(500)
    expect(sameRankScore(500, WIN_POINTS, [])).toBe(500)
    expect(sameRankScore(500, [], WIN_POINTS)).toBe(500)
  })
})
