import { computed, watch } from 'vue'
import { seasonsWithDataKeys } from '@/utils/chart'

/**
 * The seasons a player can choose to see or compare with: the ones they have scores in.
 * Goes back to the live season, or to no comparison, when a choice is no longer offered.
 *
 * The refs are from useViewedSeason, and this changes selectedSeasonKey and overlaySeasonKey.
 *
 * @param {object} opts
 * @param {Array<{date: string}>} opts.points  every score, reactive
 * @param {import('vue').Ref<Array>} opts.seasons  oldest first
 * @param {import('vue').Ref<string>} opts.currentSeasonKey  '' until loaded
 * @param {import('vue').Ref<string>} opts.selectedSeasonKey
 * @param {import('vue').Ref<string>} opts.overlaySeasonKey
 */
export function useSeasonPicker({ points, seasons, currentSeasonKey, selectedSeasonKey, overlaySeasonKey }) {
  // Which seasons the user actually has logged data in (≥1 point in the season's
  // date window). Drives the picker so we never offer a previous season that
  // would render an empty graph.
  const dataSeasonKeys = computed(() => seasonsWithDataKeys(points, seasons.value))

  // Previous seasons (not the live one) the user has data for. When this is
  // empty there's nothing to explore yet, so the whole module is disabled.
  const pastSeasonsWithData = computed(() =>
    seasons.value.filter((s) => s.key !== currentSeasonKey.value && dataSeasonKeys.value.has(s.key)),
  )
  const seasonModuleDisabled = computed(() => pastSeasonsWithData.value.length === 0)
  const seasonDisabledMessage = 'Log points across more than the current season to unlock historical comparisons.'

  // Season picker option lists (newest first). The current season is always
  // selectable; past seasons appear only once they have data.
  const seasonsDesc = computed(() => [...seasons.value].reverse())
  const seasonOptions = computed(() =>
    seasonsDesc.value.filter((s) => s.key === currentSeasonKey.value || dataSeasonKeys.value.has(s.key)),
  )
  const overlayOptions = computed(() =>
    seasonsDesc.value.filter(
      (s) => !s.upcoming && s.key !== selectedSeasonKey.value && dataSeasonKeys.value.has(s.key),
    ),
  )

  // Keep selection/overlay valid if the available options change (e.g. data
  // loads in): fall back to the current season / no overlay.
  watch(seasonOptions, (opts) => {
    if (selectedSeasonKey.value && currentSeasonKey.value && !opts.some((s) => s.key === selectedSeasonKey.value)) {
      selectedSeasonKey.value = currentSeasonKey.value
    }
  })
  watch(overlayOptions, (opts) => {
    if (overlaySeasonKey.value && !opts.some((s) => s.key === overlaySeasonKey.value)) {
      overlaySeasonKey.value = ''
    }
  })

  return { seasonOptions, overlayOptions, seasonModuleDisabled, seasonDisabledMessage }
}
