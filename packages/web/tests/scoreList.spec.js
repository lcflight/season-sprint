// The list of saved scores: one season at a time, with that season's ranks.
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { OTHER_DATES, useScoreList } from '@/composables/useScoreList'
import { dateToMs } from '@/utils/date'
import { dayError } from '@/utils/score'

const season = (key, start, end) => ({ key, name: key, start, end, startMs: dateToMs(start), endMs: dateToMs(end) })
const SEASONS = [season('Season 11', '2026-07-01', '2026-10-19'), season('Season 12', '2026-10-20', '2027-02-04')]
const OLD = [{ badge: 'Bronze 4', points: 25 }]
const NEW = [{ badge: 'Bronze 4', points: 2000 }]
const POINTS = [
  { date: '2026-01-05', y: 7 }, // before every season here
  { date: '2026-08-01', y: 100 },
  { date: '2026-08-02', y: 150 },
  { date: '2026-10-20', y: 1000 },
  { date: '2026-12-01', y: 9000 },
]
function open({ points = POINTS, seasons = SEASONS, current = 'Season 12', mode = 'world-tour' } = {}) {
  const props = {
    mode,
    unit: 'WP',
    goalOptions: OLD,
    seasonGoalOptions: { 'Season 12': { thresholds: NEW, fans: true, unit: 'fans' } },
  }
  const refs = { sortedPoints: ref(points), seasons: ref(seasons), currentSeasonKey: ref(current) }
  return { ...refs, list: useScoreList({ props, ...refs }) }
}
const scores = (list) => list.listScores.value.map((p) => p.y)

it('opens with the current season, newest first', () => {
  const { list } = open()
  expect(scores(list)).toEqual([9000, 1000])
  expect(list.currentCount.value).toBe(2)
  expect(list.listReadOnly.value).toBe(false)
  expect(list.listTable.value).toEqual({ thresholds: NEW, fans: true, ranked: false, unit: 'fans' })
  expect(list.listOptions.value.map((o) => o.label)).toEqual(['Season 12 (current)', 'Season 11', 'Other dates'])
})

it('shows another season with its own ranks, only to look at', () => {
  const { list } = open()
  list.listSeason.value = 'Season 11'
  expect(scores(list)).toEqual([150, 100])
  expect(list.listReadOnly.value).toBe(true)
  expect(list.listTable.value).toMatchObject({ thresholds: OLD, fans: false, unit: 'WP' })
  expect(list.listEarnedDays.value.map((d) => d.y)).toEqual([100, 50])
  expect(list.currentCount.value).toBe(2)
})

it('keeps scores outside every season in reach', () => {
  const { list, sortedPoints } = open()
  list.listSeason.value = OTHER_DATES
  expect(scores(list)).toEqual([7])
  expect(list.listReadOnly.value).toBe(false)
  expect(list.listTable.value.thresholds).toEqual([])
  sortedPoints.value = POINTS.slice(1) // removed: back to the current season
  expect(list.listSeason.value).toBe('Season 12')
  expect(list.listOptions.value.map((o) => o.value)).toEqual(['Season 12', 'Season 11'])
})

it('lists everything while the seasons are unknown', () => {
  const { list } = open({ seasons: [], current: '' })
  expect(scores(list)).toHaveLength(5)
  expect(list.listReadOnly.value).toBe(false)
  expect(list.listOptions.value).toEqual([])
})

it('counts Ranked from the placement score', () => {
  const { list } = open({ mode: 'ranked' })
  expect(list.listEarnedDays.value.map((d) => d.y)).toEqual([0, 8000])
  expect(list.listTable.value.ranked).toBe(true)
})

it('knows the days of seasons that have ended', () => {
  const { list } = open()
  expect(['2026-08-01', '2026-10-19', '2026-10-20', '2026-01-05'].map(list.isPastSeasonDay)).toEqual([
    true,
    true,
    false,
    false,
  ])
})

describe('dayError', () => {
  it.each([
    ['2026-10-20', ''],
    ['2026-12-27', ''],
    ['2026-12-28', "That day hasn't come yet."],
    ['2026-10-19', 'That day is before this season started.'],
    ['', ''],
  ])('%s: "%s"', (day, error) => expect(dayError(day, '2026-10-20', '2026-12-27')).toBe(error))
  it('allows any past day while the season is unknown', () => expect(dayError('2020-01-01', '', '2026-12-27')).toBe(''))
})
