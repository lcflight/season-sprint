import { computed, ref, watch } from 'vue'
import { useSeasons } from '@/composables/useSeasons'
import { dateToMs, msToDateInput } from '@/utils/date'
import { resolveSeasonGoals } from '@/utils/seasonGoals'

/**
 * The season one graph shows, and the one it's compared with: their dates, and the
 * ranks, units and title of the one on screen. Which seasons can be chosen depends on
 * the scores: see useSeasonPicker.
 *
 * seasonStart, seasonEnd and seasonTitle are the saved settings (refs, from
 * useGraphSettings), and openCurrentSeason changes them.
 *
 * @param {object} opts
 * @param {object} opts.props  LineGraph's: goalOptions, seasonGoalOptions, headerTitle,
 *        headerDisclaimer, unit, yAxisLabel
 * @param {import('vue').Ref<string>} opts.seasonStart
 * @param {import('vue').Ref<string>} opts.seasonEnd
 * @param {import('vue').Ref<string>} opts.seasonTitle
 */
export function useViewedSeason({ props, seasonStart, seasonEnd, seasonTitle }) {
  // Season list (current + historical) for the picker and overlay.
  const { seasons, currentSeasonKey, load: loadSeasons } = useSeasons()

  // Which season the graph is centered on, and which (if any) is overlaid for
  // comparison. Not persisted — the graph always opens on the live season.
  const selectedSeasonKey = ref('')
  const overlaySeasonKey = ref('')

  const currentSeason = computed(() => seasons.value.find((s) => s.key === currentSeasonKey.value) || null)
  const selectedSeason = computed(() => seasons.value.find((s) => s.key === selectedSeasonKey.value) || null)
  const overlaySeason = computed(() => seasons.value.find((s) => s.key === overlaySeasonKey.value) || null)

  // True when looking at any season other than the live one — the graph becomes
  // read-only (a historical look-back, not an editable log).
  const isViewingPastSeason = computed(
    () => !!selectedSeasonKey.value && !!currentSeasonKey.value && selectedSeasonKey.value !== currentSeasonKey.value,
  )

  // True while the new season hasn't been picked up by the server yet (see
  // useSeasons): the live view shows an empty placeholder instead of a chart.
  const awaitingNewSeason = computed(() => !!currentSeason.value?.upcoming && !isViewingPastSeason.value)

  // Rank thresholds for the season on screen. Thresholds can change between
  // seasons (Season 12 rescaled World Tour), so a season listed in
  // seasonGoalOptions uses its own table; any other season uses goalOptions.
  // The upcoming-season placeholder has no known thresholds.
  const viewedSeasonKey = computed(() => (isViewingPastSeason.value ? selectedSeasonKey.value : currentSeasonKey.value))
  const seasonGoals = computed(() =>
    resolveSeasonGoals({
      bySeason: props.seasonGoalOptions,
      seasonKey: viewedSeasonKey.value,
      fallback: props.goalOptions,
      fallbackNote: props.headerDisclaimer,
      upcoming: !!currentSeason.value?.upcoming && !isViewingPastSeason.value,
    }),
  )
  const activeGoalOptions = computed(() => seasonGoals.value.thresholds)
  const activeDisclaimer = computed(() => seasonGoals.value.note)
  // A season entry can rename the unit (Season 12+ World Tour counts fans).
  const activeUnit = computed(() => seasonGoals.value.unit || props.unit)
  const activeYAxisLabel = computed(() => seasonGoals.value.yAxisLabel || props.yAxisLabel)

  // The window the chart actually renders. For the live season this is the
  // persisted seasonStart/seasonEnd (unchanged behavior); for a past season it's
  // that season's fixed window. While waiting for a new season it's everything
  // since the last one ended, so last season's total isn't taken for this one's.
  const viewedStart = computed(() => {
    if (isViewingPastSeason.value && selectedSeason.value) return selectedSeason.value.start
    return awaitingNewSeason.value ? msToDateInput(currentSeason.value.startMs) : seasonStart.value
  })
  const viewedEnd = computed(() => {
    if (isViewingPastSeason.value && selectedSeason.value) return selectedSeason.value.end
    return awaitingNewSeason.value ? '9999-12-31' : seasonEnd.value
  })
  const overlayStart = computed(() => (overlaySeason.value ? overlaySeason.value.start : null))
  const overlayEnd = computed(() => (overlaySeason.value ? overlaySeason.value.end : null))
  const isSeasonValid = computed(
    () => viewedStart.value && viewedEnd.value && dateToMs(viewedStart.value) < dateToMs(viewedEnd.value),
  )

  const displayTitle = computed(() => {
    if (isViewingPastSeason.value && selectedSeason.value) return selectedSeason.value.name
    if (awaitingNewSeason.value) return currentSeason.value.name
    return props.headerTitle || seasonTitle.value || 'Interactive Line Graph'
  })

  // Clear an overlay that collides with the newly selected season (can't overlay
  // a season on itself).
  watch(selectedSeasonKey, (key) => {
    if (overlaySeasonKey.value === key) overlaySeasonKey.value = ''
  })

  /** Load the seasons and show the live one. */
  async function openCurrentSeason() {
    try {
      await loadSeasons()
      // Default the live season's window to the current season (unchanged
      // behavior) and open the picker on it.
      const cur = currentSeason.value
      // The upcoming-season placeholder has no dates — keep the persisted window.
      if (cur && !cur.upcoming) {
        seasonStart.value = cur.start
        seasonEnd.value = cur.end
        seasonTitle.value = cur.name
      }
      selectedSeasonKey.value = currentSeasonKey.value
    } catch (e) {
      // If fetch fails (e.g., CORS), keep existing defaults/state
    }
  }

  return {
    seasons,
    currentSeasonKey,
    selectedSeasonKey,
    overlaySeasonKey,
    selectedSeason,
    overlaySeason,
    isViewingPastSeason,
    awaitingNewSeason,
    seasonGoals,
    activeGoalOptions,
    activeDisclaimer,
    activeUnit,
    activeYAxisLabel,
    viewedStart,
    viewedEnd,
    overlayStart,
    overlayEnd,
    isSeasonValid,
    displayTitle,
    openCurrentSeason,
  }
}
