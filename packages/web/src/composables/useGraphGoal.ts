import { computed, ref, watch, type Ref } from 'vue'
import { useGoalSync } from '@/composables/useGoalSync'
import { NO_GOAL, type GoalScale } from '@/composables/useGraphSettings'
import { legacyFansToEnter, uncappedFansToEnter, zeroBasedFansToEnter } from '@/utils/fans'
import type { SeasonGoals } from '@/utils/seasonGoals'
import type { Threshold } from '@/utils/types'
import type { GameMode } from '@season-sprint/shared'

/**
 * The goal rank of one graph: picking it, showing the account's, and moving goals
 * saved on an older scale to today's.
 *
 * goalWinPoints, goalScale and selectedGoalIndex are the live season's goal: the saved
 * settings (refs, from useGraphSettings), and this changes them. A rank picked in a
 * past season is only for looking, so it's kept apart and never saved.
 */
export function useGraphGoal({
  mode,
  seasonGoals,
  firstGoalOptions,
  currentSeasonKey,
  selectedSeasonKey,
  isViewingPastSeason,
  goalWinPoints,
  goalScale,
  selectedGoalIndex,
  onPicked,
}: {
  mode: GameMode
  /** Ranks of the season on screen. */
  seasonGoals: Ref<SeasonGoals>
  /** The ranks from before seasons had their own (World Tour points). */
  firstGoalOptions: () => Threshold[]
  /** '' until loaded. */
  currentSeasonKey: Ref<string>
  /** The season on screen. */
  selectedSeasonKey: Ref<string>
  isViewingPastSeason: Ref<boolean>
  goalWinPoints: Ref<number>
  goalScale: Ref<GoalScale>
  selectedGoalIndex: Ref<number>
  /** A goal was chosen just now, here or on another device, not loaded with the page. */
  onPicked: () => void
}) {
  const activeGoalOptions = computed(() => seasonGoals.value.thresholds)
  const pastGoalIndex = ref(-1)
  // The rank picked in the season on screen.
  const goalIndex = computed(() => (isViewingPastSeason.value ? pastGoalIndex.value : selectedGoalIndex.value))
  const selectedGoal = computed(() => activeGoalOptions.value[goalIndex.value] || null)

  // The goal the chart is drawn for: null unless it's one of the ranks of the
  // season on screen. Before a goal is picked the saved number is only a placeholder.
  const chartGoal = computed(() => {
    if (selectedGoal.value) return Number(selectedGoal.value.points)
    return activeGoalOptions.value.length ? null : goalWinPoints.value
  })

  watch(selectedSeasonKey, () => (pastGoalIndex.value = -1))

  // The goal belongs to the account, so every device shows the same one.
  const goalSync = useGoalSync({
    mode,
    ready: computed(() => !!currentSeasonKey.value && !isViewingPastSeason.value && activeGoalOptions.value.length > 0),
    localBadge: () =>
      activeGoalOptions.value.find((o) => Number(o.points) === Number(goalWinPoints.value))?.badge || '',
    show(badge, { live }) {
      const idx = activeGoalOptions.value.findIndex((o) => o.badge === badge)
      if (idx >= 0) showGoal(idx, live)
    },
    forget() {
      goalWinPoints.value = NO_GOAL
      selectedGoalIndex.value = -1
      pastGoalIndex.value = -1
    },
  })

  function setGoalWinPoints(val: number | string) {
    const num = Number(val)
    if (Number.isFinite(num)) {
      goalWinPoints.value = num
    }
  }

  function getGoalWinPoints() {
    return goalWinPoints.value
  }

  function applySelectedGoal() {
    const idx = Number(selectedGoalIndex.value)
    if (idx >= 0 && idx < activeGoalOptions.value.length) {
      const pts = Number(activeGoalOptions.value[idx]?.points)
      if (Number.isFinite(pts)) {
        goalWinPoints.value = pts
        // This is on the current table: nothing to migrate (see the goalScale watch).
        if (seasonGoals.value.fans) goalScale.value = 'fans4'
      }
    }
  }

  /** `picked`: chosen just now, here or on another device, not loaded with the page. */
  function showGoal(idx: number, picked: boolean) {
    selectedGoalIndex.value = Number(idx)
    applySelectedGoal()
    if (picked) onPicked()
  }

  function onSelectGoal(idx: number) {
    // A past season's ranks aren't what the account is aiming for.
    if (isViewingPastSeason.value) {
      pastGoalIndex.value = Number(idx)
      return
    }
    showGoal(idx, true)
    if (selectedGoal.value) goalSync.pick(selectedGoal.value.badge)
  }

  // Keep selectedGoalIndex in sync with goalWinPoints and provided options
  watch(
    [activeGoalOptions, goalWinPoints, isViewingPastSeason],
    () => {
      if (isViewingPastSeason.value) return
      // First time on a fans season (Season 12+): a goal saved on an older
      // scale moves to the same badge. "" = World Tour win points (e.g.
      // "Emerald 1" = 2,400 WP); "fans" = the first fans table, which had every
      // badge one requirement too low; "fans2" = the second, which kept growing
      // past Gold 2 instead of capping at 24,000; "fans3" = the third, which
      // left out the 2,000 fans Bronze 4 takes. Done once, keyed on the saved
      // scale, since a number alone is ambiguous (2,000 is Emerald 3 in points
      // but Bronze 3 on the first fans table).
      if (seasonGoals.value.fans && goalScale.value !== 'fans4') {
        const from = goalScale.value
        goalScale.value = 'fans4'
        const goal = Number(goalWinPoints.value)
        let old: Threshold | null | undefined = null
        const tables: Partial<Record<GoalScale, (n: number) => number>> = {
          fans: legacyFansToEnter,
          fans2: uncappedFansToEnter,
          fans3: zeroBasedFansToEnter,
        }
        const enter = tables[from]
        if (enter) {
          const n = activeGoalOptions.value.findIndex((_, i) => enter(i + 1) === goal)
          old = n >= 0 ? activeGoalOptions.value[n] : null
        } else {
          old = firstGoalOptions().find((o) => Number(o.points) === goal)
        }
        const same = old ? activeGoalOptions.value.find((o) => o.badge === old.badge) : null
        if (same && Number(same.points) !== Number(goalWinPoints.value)) {
          goalWinPoints.value = Number(same.points)
          return // the watch re-runs with the new goal
        }
      }
      if (activeGoalOptions.value.length) {
        const idx = activeGoalOptions.value.findIndex((o) => Number(o.points) === Number(goalWinPoints.value))
        selectedGoalIndex.value = idx
      } else {
        selectedGoalIndex.value = -1
      }
    },
    { deep: true },
  )

  return {
    goalSync,
    goalSettled: goalSync.settled,
    goalIndex,
    selectedGoal,
    chartGoal,
    onSelectGoal,
    setGoalWinPoints,
    getGoalWinPoints,
  }
}
