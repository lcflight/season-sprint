import { computed, ref } from 'vue'
import { buildEarnedDays, seasonsWithDataKeys } from '@/utils/chart'
import { dateToMs } from '@/utils/date'
import { resolveSeasonGoals } from '@/utils/seasonGoals'

/** The choice for scores that aren't in any season. */
export const OTHER_DATES = '__other__'

/**
 * The list of saved scores, one season at a time. Which one is chosen here, not on the
 * graph. Past seasons can only be looked at.
 *
 * @param {object} opts
 * @param {object} opts.props  LineGraph's: goalOptions, seasonGoalOptions, unit, mode
 * @param {import('vue').Ref<Array<{date: string, y: number}>>} opts.sortedPoints  every score, oldest first
 * @param {import('vue').Ref<Array>} opts.seasons  from useSeasons, oldest first
 * @param {import('vue').Ref<string>} opts.currentSeasonKey  '' until loaded: then all scores are listed
 */
export function useScoreList({ props, sortedPoints, seasons, currentSeasonKey }) {
  const picked = ref('')
  const within = (p, s) => dateToMs(p.date) >= s.startMs && dateToMs(p.date) <= s.endMs
  const others = computed(() =>
    currentSeasonKey.value ? sortedPoints.value.filter((p) => !seasons.value.some((s) => within(p, s))) : [],
  )

  const listOptions = computed(() => {
    const withScores = seasonsWithDataKeys(sortedPoints.value, seasons.value)
    const options = [...seasons.value]
      .reverse()
      .filter((s) => s.key === currentSeasonKey.value || withScores.has(s.key))
      .map((s) => ({ value: s.key, label: s.key === currentSeasonKey.value ? `${s.name} (current)` : s.name }))
    return others.value.length ? [...options, { value: OTHER_DATES, label: 'Other dates' }] : options
  })
  /** Set it to show another season; '' is the current one. */
  const listSeason = computed({
    get: () => (listOptions.value.some((o) => o.value === picked.value) ? picked.value : currentSeasonKey.value),
    set: (key) => (picked.value = key),
  })

  const season = computed(() => seasons.value.find((s) => s.key === listSeason.value))
  const scoresIn = (s) => (s ? sortedPoints.value.filter((p) => within(p, s)) : sortedPoints.value)
  const listed = computed(() => (listSeason.value === OTHER_DATES ? others.value : scoresIn(season.value)))
  const listScores = computed(() => [...listed.value].reverse())
  const currentCount = computed(() => scoresIn(seasons.value.find((s) => s.key === currentSeasonKey.value)).length)
  const listReadOnly = computed(() => ![currentSeasonKey.value, OTHER_DATES].includes(listSeason.value))

  /** The ranks of the season that's listed: see utils/badgeScore. */
  const listTable = computed(() => {
    if (listSeason.value === OTHER_DATES) return { thresholds: [], unit: '' }
    const { thresholds, fans, unit } = resolveSeasonGoals({
      bySeason: props.seasonGoalOptions,
      seasonKey: listSeason.value,
      seasons: seasons.value,
      fallback: props.goalOptions,
      upcoming: !!season.value?.upcoming,
    })
    return { thresholds, fans, ranked: props.mode === 'ranked', unit: unit || props.unit }
  })

  /** Which of the listed days have a bar in the points-per-day graph. */
  const listEarnedDays = computed(() => {
    const first = listed.value[0]
    if (!first || !season.value || season.value.upcoming) return []
    // As in useChartGeometry: Ranked counts from the placement score.
    return props.mode === 'ranked'
      ? buildEarnedDays(listed.value, first.y, dateToMs(first.date))
      : buildEarnedDays(listed.value, 0, season.value.startMs)
  })

  /** Whether a day is in a season that has ended: those scores stay as they are. */
  const isPastSeasonDay = (date) =>
    seasons.value.some((s) => s.key !== currentSeasonKey.value && !s.upcoming && within({ date }, s))

  return {
    listOptions,
    listSeason,
    listScores,
    listTable,
    listReadOnly,
    listEarnedDays,
    currentCount,
    otherCount: computed(() => others.value.length),
    isPastSeasonDay,
  }
}
