<template>
  <div class="line-graph">
    <header v-if="!isApp" class="lg-header">
      <h2 v-if="gamemode" class="lg-gamemode">{{ gamemode }}</h2>
      <h2 class="lg-season-title">
        {{ displayTitle || '\u00a0' }}
        <span v-if="isViewingPastSeason" class="readonly-badge">read-only</span>
      </h2>
      <div v-if="activeDisclaimer" class="lg-disclaimer">
        {{ activeDisclaimer }}
      </div>
    </header>

    <div v-if="seasonsMissing" class="status-banner auth-banner" role="alert">
      Couldn't load the season dates, so some of your scores may not show here. They're still saved.
      <button type="button" @click="reloadSeasons">Try again</button>
    </div>
    <p v-if="endIsEstimated" v-show="inView('home')" class="lg-disclaimer season-end-note">
      This season's end date isn't announced yet, so it's estimated here.
    </p>

    <!-- Season picker + previous-season overlay. Teleported into the aside
         (under the points controls) when a target is provided; rendered inline
         otherwise. State stays here — only the DOM moves. -->
    <Teleport v-if="teleportControls" :to="seasonControlsTo">
      <SeasonControls
        :seasons="seasons"
        :season-options="seasonOptions"
        :overlay-options="overlayOptions"
        :current-season-key="currentSeasonKey"
        :selected="selectedSeasonKey"
        :overlay="overlaySeasonKey"
        :overlay-season="overlaySeason"
        :by-rank="overlayGoals.thresholds !== activeGoalOptions"
        :disabled="seasonModuleDisabled"
        :disabled-message="seasonDisabledMessage"
        @update:selected="selectedSeasonKey = $event"
        @update:overlay="overlaySeasonKey = $event"
      />
    </Teleport>
    <SeasonControls
      v-else-if="!seasonControlsTo"
      :seasons="seasons"
      :season-options="seasonOptions"
      :overlay-options="overlayOptions"
      :current-season-key="currentSeasonKey"
      :selected="selectedSeasonKey"
      :overlay="overlaySeasonKey"
      :overlay-season="overlaySeason"
      :by-rank="overlayGoals.thresholds !== activeGoalOptions"
      :disabled="seasonModuleDisabled"
      :disabled-message="seasonDisabledMessage"
      @update:selected="selectedSeasonKey = $event"
      @update:overlay="overlaySeasonKey = $event"
    />

    <div v-if="!isAuthenticated && !isLoading" class="status-banner auth-banner">
      Sign in to save and sync your data.
    </div>
    <UnsavedScores
      v-bind="unsaved"
      :retrying="isRetrying"
      @retry="retryUnsaved"
      @overwrite="overwriteSaved"
      @dismiss="dismissUnsaved"
    />

    <div v-if="isViewingPastSeason && isAuthenticated && !scaledPoints.length && !isLoading" class="status-banner">
      No data logged for {{ selectedSeason && selectedSeason.name }}.
    </div>

    <!-- Unified status: goal/progress + required pace. Today's gain and live DB
         status are overlaid in the graph corners (see chart-wrapper below). -->
    <section v-if="!isApp" class="lg-status">
      <div class="controls" v-if="showGoalControl && !awaitingNewSeason">
        <GoalControls
          :goal-options="activeGoalOptions"
          :selected-goal-index="goalIndex"
          :goal-win-points="goalWinPoints"
          :rank-info="viewedRank.rankInfo.value"
          :current-win-points="plan.total"
          :to-next="viewedRank.toNext.value"
          :progress-pct="viewedRank.progressPct.value"
          :unit="activeUnit"
          :fans="seasonGoals.fans"
          @select-goal="onSelectGoal"
          @set-goal-win-points="setGoalWinPoints"
        />
      </div>

      <StatsPanel
        v-if="isSeasonValid && !showPlaceholder && chartGoal !== null"
        :required-per-day-zero="requiredPerDayZero"
        :from-placement="mode === 'ranked' && plan.placed"
        :plan="plan"
        :is-from-last-defined="isFromLastDefined"
      />
    </section>

    <AppHome
      v-if="isApp && !showPlaceholder"
      v-show="inView('home')"
      :plan="plan"
      :thresholds="activeGoalOptions"
      :goal-index="goalIndex"
      :rank-info="viewedRank.rankInfo.value"
      :progress-pct="viewedRank.progressPct.value"
      :unit="activeUnit"
      :season-name="displayTitle"
      :read-only="isViewingPastSeason"
      :fans="!!seasonGoals.fans"
      :style="isLoaded ? null : { visibility: 'hidden' }"
      @select-goal="onSelectGoal"
    />
    <AppAddSheet
      v-if="isApp && adding"
      :fans="!!seasonGoals.fans"
      :unit="activeUnit"
      :total="plan.total"
      :total-known="isLoaded && !seasonsMissing"
      :start-of-today="plan.startOfToday"
      :today="todayKey"
      :min-date="firstDay"
      @save="onAddFromSheet"
      @close="adding = false"
    />

    <!-- Custom content below stats -->
    <slot name="below-stats"></slot>

    <!-- Import Modal -->
    <ImportModal
      v-if="showImportModal"
      :can-widen="!firstDay"
      :auto-set-season-from-import="autoSetSeasonFromImport"
      :simplify-import="simplifyImport"
      @update:autoSetSeasonFromImport="(v) => (autoSetSeasonFromImport = v)"
      @update:simplifyImport="(v) => (simplifyImport = v)"
      @import-data="onImportedRows"
      @close="closeImportModal"
    />

    <DeleteAllModal
      v-if="showDeleteModal"
      :count="points.length"
      :mode="mode"
      @confirm="deleteAll"
      @close="showDeleteModal = false"
    />

    <!-- Points Modal -->
    <PointsModal
      v-if="showPointsModal"
      v-model:season="listSeason"
      :season-options="listOptions"
      :points="points"
      :sorted-points-reverse="listScores"
      :table="listTable"
      :min-date="firstDay"
      :today="todayKey"
      :read-only="listReadOnly"
      :earned-days="listEarnedDays"
      :bar-error="barError"
      @save-edit="onSaveEdit"
      @set-bar="onSetBar"
      @remove-point="removePoint"
      @close="closePointsModal"
    />

    <!-- Empty frame + notice instead of the chart when (a) the "maintenance"
         feature flag is on for this user, or (b) we're past the end of every
         season the server knows about and the new one hasn't been picked up
         yet (plotting new-season points against last season's window would
         show wrong numbers). -->
    <div v-if="showPlaceholder" v-show="inView('home')" class="chart-wrapper awaiting-season">
      <svg
        :viewBox="`0 0 ${width} ${height}`"
        :width="width"
        :height="height"
        role="img"
        aria-label="Empty chart"
        class="nav-disabled"
      >
        <g class="axes">
          <line :x1="padding" :y1="height - padding" :x2="width - padding" :y2="height - padding" />
          <line :x1="padding" :y1="padding" :x2="padding" :y2="height - padding" />
        </g>
      </svg>
      <div class="chart-overlay">
        <p class="chart-overlay-text awaiting-season-text">{{ placeholderMessage }}</p>
      </div>
    </div>

    <p v-if="!isSeasonValid && !showPlaceholder" class="error">Season start must be before end.</p>

    <div v-if="isSeasonValid && !showPlaceholder" v-show="inView('home')" ref="chartFrame" class="chart-wrapper">
      <!-- In-graph overlays: today's gain (top-left), live DB status (top-right) -->
      <div v-if="!isApp" class="graph-overlay">
        <div v-if="isLoaded && !isViewingPastSeason" class="today-progress">
          <template v-if="todayPoint">
            <span class="today-label">Today</span>
            <span class="today-value" :class="{ 'today-loss': todayGain < 0 }"
              >{{ todayGain >= 0 ? '+' : '' }}{{ todayGain.toLocaleString() }}
              {{ seasonGoals.fans ? 'fans' : 'pts' }}</span
            >
          </template>
          <template v-else>
            <span class="today-label">No points logged today</span>
          </template>
        </div>
        <div
          v-if="liveStatus !== 'disconnected'"
          class="live-indicator"
          :class="`live-${liveStatus}`"
          :title="liveStatus === 'connected' ? 'Connected to live updates' : 'Connecting to live updates…'"
        >
          <svg
            class="live-db"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <ellipse cx="12" cy="5" rx="8" ry="3" />
            <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
            <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
          </svg>
        </div>
      </div>
      <GraphDrawing
        :size="size"
        :geometry="geometry"
        :settings="settings"
        :start="viewedStart"
        :end="viewedEnd"
        :today="todayKey"
        :goal-badge="selectedGoal && !isViewingPastSeason ? selectedGoal.badge : ''"
        :has-goal="chartGoal !== null"
        :show-goal-lines="showGoalLines"
        :y-axis-label="activeYAxisLabel"
        :fans="seasonGoals.fans"
        :table="{ ...seasonGoals, ranked: mode === 'ranked', unit: activeUnit }"
        :overlay-table="{ ...overlayGoals, ranked: mode === 'ranked', unit: overlayGoals.unit || unit }"
        :overlay-name="overlaySeason ? overlaySeason.name : ''"
        :blurred="!!(isLoading || loadError)"
      />
      <div v-if="isLoading || loadError" class="chart-overlay">
        <span v-if="isLoading" class="chart-overlay-text">Loading data...</span>
        <div v-if="loadError" class="chart-overlay-text chart-overlay-error" role="alert">
          {{ loadError }}
          <button type="button" @click="reloadScores">Try again</button>
        </div>
      </div>
      <GoalSlam
        v-if="celebrating && selectedGoal"
        :badge="selectedGoal.badge"
        :total="plan.total"
        :unit="activeUnit"
        :season-label="seasonLabel"
        :next-badge="activeGoalOptions[nextGoalIndex]?.badge"
        @return="returnToGraph"
        @next-goal="onSelectGoal(nextGoalIndex)"
      />
    </div>

    <AppPointsList
      v-if="isApp"
      v-show="inView('records')"
      :key="listSeason"
      :title="listSeason === OTHER_DATES ? 'Records on other dates' : 'Records'"
      :points="points"
      :sorted-points-reverse="listScores"
      :table="listTable"
      :min-date="firstDay"
      :today="todayKey"
      :read-only="listReadOnly"
      :earned-days="listEarnedDays"
      :bar-error="barError"
      @save-edit="onSaveEdit"
      @set-bar="onSetBar"
      @remove-point="removePoint"
    />
    <button
      v-if="isApp && (otherCount || listSeason === OTHER_DATES)"
      v-show="inView('records')"
      type="button"
      class="btn-ghost"
      @click="listSeason = listSeason === OTHER_DATES ? selectedSeasonKey : OTHER_DATES"
    >
      {{ listSeason === OTHER_DATES ? 'Back to the season' : `Records on other dates (${otherCount})` }}
    </button>

    <div v-show="inView('records')" class="chart-actions">
      <div class="action-group">
        <button v-if="!isApp" @click="openPointsModal" :disabled="points.length === 0">
          View points ({{ currentCount }})
        </button>
        <button @click="exportCSV" :disabled="points.length === 0"> Export CSV </button>
        <button @click="openImportModal" :disabled="!isAuthenticated || isViewingPastSeason"> Import CSV </button>
        <button
          class="btn-danger"
          @click="showDeleteModal = true"
          :disabled="points.length === 0 || !isAuthenticated || isViewingPastSeason"
        >
          Delete all records
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, onBeforeUnmount, onMounted, nextTick } from 'vue'
import { useAuth } from '@clerk/vue'
import { seasonOrdinal } from '@/utils/seasonGoals'
import { useRankInfo } from '@/composables/useRankInfo'
import { useGraphSettings } from '@/composables/useGraphSettings'
import { useViewedSeason } from '@/composables/useViewedSeason'
import { useSeasonPicker } from '@/composables/useSeasonPicker'
import { useToday } from '@/composables/useToday'
import { useFlags } from '@/composables/useFlags'
import { dailyPlan } from '@/utils/dailyPlan'
import { useAppMode } from '@/composables/useAppMode'
import { useBackCloses } from '@/composables/useBackCloses'
import { useGoalCelebration } from '@/composables/useGoalCelebration'
import { useGraphGoal } from '@/composables/useGraphGoal'
import { useChartSize } from '@/composables/useChartSize'
import { usePointsData } from '@/composables/usePointsData'
import { useRecordActions } from '@/composables/useRecordActions'
import { OTHER_DATES, useScoreList } from '@/composables/useScoreList'
import { useChartGeometry } from '@/composables/useChartGeometry'
import GraphDrawing from '@/components/GraphDrawing.vue'
import GoalControls from '@/components/GoalControls.vue'
import GoalSlam from '@/components/GoalSlam.vue'
import AppHome from '@/components/AppHome.vue'
import AppAddSheet from '@/components/AppAddSheet.vue'
import AppPointsList from '@/components/AppPointsList.vue'
import StatsPanel from '@/components/StatsPanel.vue'
import UnsavedScores from '@/components/UnsavedScores.vue'
import SeasonControls from '@/components/SeasonControls.vue'
import DeleteAllModal from '@/components/modals/DeleteAllModal.vue'
import ImportModal from '@/components/modals/ImportModal.vue'
import PointsModal from '@/components/modals/PointsModal.vue'

// eslint-disable-next-line no-undef
const emit = defineEmits(['win-points', 'read-only', 'season-goals', 'season-total', 'first-day'])

// eslint-disable-next-line no-undef
const props = defineProps({
  storageKey: { type: String, default: '' },
  // Name of the game mode, shown above the season.
  gamemode: { type: String, default: '' },
  showGoalControl: { type: Boolean, default: true },
  // Optional list of rank thresholds to show a dropdown instead of raw numeric input
  // Expected shape: [{ badge: string, points: number }, ...]
  goalOptions: { type: Array, default: () => [] },
  // Per-season overrides of goalOptions, keyed by season name ("Season 12"):
  // { thresholds: [{ badge, points }], note?: string }. Seasons not listed
  // use goalOptions; `note` replaces headerDisclaimer for that season.
  seasonGoalOptions: { type: Object, default: () => ({}) },
  headerDisclaimer: { type: String, default: '' },
  headerTitle: { type: String, default: '' },
  // Which game mode's data this graph reads/writes. Keeps World Tour and
  // Ranked records in separate buckets on the server.
  mode: { type: String, default: 'world-tour' },
  // Y-axis label and progress unit (e.g. "Rank Score" / "RS" for Ranked).
  yAxisLabel: { type: String, default: 'Total Win Points' },
  unit: { type: String, default: 'WP' },
  // CSS selector of an element (in the aside) to teleport the season controls
  // into. When empty, the controls render inline under the header.
  seasonControlsTo: { type: String, default: '' },
})

// Config
const { isApp, inView, adding, addLabel } = useAppMode()

const today = new Date()

// Settings (persisted to localStorage)
const settings = useGraphSettings(props.storageKey)
const {
  seasonStart,
  seasonEnd,
  seasonTitle,
  goalWinPoints,
  goalScale,
  selectedGoalIndex,
  autoSetSeasonFromImport,
  simplifyImport,
  loadSettings,
} = settings

const size = useChartSize(settings)
const { chartFrame, width, height, padding } = size

// The season on screen and the one it's compared with (see useViewedSeason).
const {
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
  firstDay,
  overlayStart,
  overlayEnd,
  overlayGoals,
  endIsEstimated,
  seasonsMissing,
  isSeasonUnknown,
  isSeasonValid,
  displayTitle,
  openCurrentSeason,
} = useViewedSeason({ props, seasonStart, seasonEnd, seasonTitle })

// The teleport target (in the aside) is rendered by the parent and may not
// exist until after this component mounts, so gate the Teleport on a post-mount
// flag to avoid "failed to locate target" warnings.
const controlsMounted = ref(false)
const teleportControls = computed(() => !!props.seasonControlsTo && controlsMounted.value)

// "maintenance" feature flag: toggled from the Admin page, globally or per
// user. While on, the chart is replaced by a stand-by notice.
const { flags } = useFlags()
const underMaintenance = computed(() => !!flags.maintenance)
const showPlaceholder = computed(() => underMaintenance.value || awaitingNewSeason.value)
const placeholderMessage = computed(() =>
  underMaintenance.value
    ? 'Please stand by. SeasonSprint is under maintenance. Reach out if the issue persists.'
    : 'Please stand by. We are updating SeasonSprint to track the new season. Reach out if the issue persists.',
)

// Lets the page swap its side panels (e.g. fans entry) for the season on screen.
// `resolved` is false until the season list has loaded: before that the
// table is only the fallback, not the real season's.
watch([seasonGoals, currentSeasonKey], ([v, key]) => emit('season-goals', { ...v, resolved: !!key }), {
  immediate: true,
})

// Points data (API-backed CRUD)
const {
  points,
  isLoading,
  isLoaded,
  loadError,
  isAuthenticated,
  liveStatus,
  sortedPoints,
  currentWinPoints,
  todayPoint,
  todayGain,
  loadPointsFromAPI,
  addPointAtDate,
  removePoint,
  onSaveEdit,
  onSetBar,
  barError,
  clearPoints,
  onImportedRows,
  addWinPoints,
  incrementWinPoints,
  unsaved,
  isRetrying,
  retryUnsaved,
  dismissUnsaved,
  overwriteSaved,
} = usePointsData({
  isSeasonValid,
  seasonStart,
  seasonEnd,
  autoSetSeasonFromImport,
  mode: props.mode,
  isReadOnly: isViewingPastSeason,
  firstDay,
  isPastSeasonDay: (date) => isPastSeasonDay(date),
  onGoal: (badge) => goalSync.receive(badge),
  onConnected: () => goalSync.sync(),
})

// The seasons to choose from: the ones with scores.
const { seasonOptions, overlayOptions, seasonModuleDisabled, seasonDisabledMessage } = useSeasonPicker({
  points,
  seasons,
  currentSeasonKey,
  selectedSeasonKey,
  overlaySeasonKey,
})

// The list of saved scores: in a window with its own season choice, or on the phone's
// Log tab, where it follows the season on screen.
const {
  listOptions,
  listSeason,
  listScores,
  listTable,
  listReadOnly,
  listEarnedDays,
  currentCount,
  otherCount,
  isPastSeasonDay,
} = useScoreList({ props, sortedPoints, seasons, currentSeasonKey })
watch(selectedSeasonKey, (key) => isApp.value && (listSeason.value = key))

watch(isViewingPastSeason, (v) => emit('read-only', v), { immediate: true })
watch(firstDay, (v) => emit('first-day', v), { immediate: true })

// The goal: picking it, keeping it the same on every device (see useGraphGoal).
const { goalSync, goalSettled, goalIndex, selectedGoal, chartGoal, onSelectGoal, setGoalWinPoints, getGoalWinPoints } =
  useGraphGoal({
    mode: props.mode,
    seasonGoals,
    firstGoalOptions: () => props.goalOptions,
    currentSeasonKey,
    selectedSeasonKey,
    isViewingPastSeason,
    goalWinPoints,
    goalScale,
    selectedGoalIndex,
    // Picking a goal that's already passed isn't reaching it.
    onPicked: () => plan.value.reached && returnToGraph(),
  })

// The buttons under the graph
const showPointsModal = ref(false)
const { showImportModal, openImportModal, closeImportModal, exportCSV, showDeleteModal, deleteAll } = useRecordActions({
  mode: props.mode,
  points,
  clearPoints,
})

useBackCloses(
  computed(() => isApp.value && (adding.value || showImportModal.value || showDeleteModal.value)),
  () => {
    adding.value = false
    closeImportModal()
    showDeleteModal.value = false
  },
)

// Chart geometry (domains, scales, line/projection paths, pace sub-graph data).
// Pure reactive derivations — see useChartGeometry.
const geometry = useChartGeometry({
  ...size,
  today,
  todayKey: () => todayKey.value,
  mode: props.mode,
  goalOptions: () => activeGoalOptions.value,
  seasonStart: viewedStart,
  seasonEnd: viewedEnd,
  goalWinPoints: chartGoal,
  isSeasonValid,
  points,
  sortedPoints,
  overlayStart,
  overlayEnd,
  overlayOptions: () => overlayGoals.value.thresholds,
})
const { scaledPoints, requiredPerDayZero, isFromLastDefined } = geometry

// ── App layout: main screen ──
const todayKey = useToday()
const pageHidden = ref(typeof document !== 'undefined' && document.hidden)

// A page can stay open for days, so a season may start or end meanwhile.
const reloadSeasons = () => openCurrentSeason(isEntering)
watch(todayKey, reloadSeasons)
function onVisibility() {
  pageHidden.value = document.hidden
  if (document.hidden) return
  if (isSeasonUnknown.value) reloadSeasons()
  if (loadError.value) reloadScores()
}
const reloadScores = () => Promise.all([loadPointsFromAPI(), goalSync.sync()])
onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisibility))

/** The user is typing a score, or has a sheet or list of scores open. */
function isEntering() {
  const field = document.activeElement
  const isTyping = !!field?.matches?.('input[type=number], input[type=date]') && field.value !== ''
  return isTyping || adding.value || showPointsModal.value || showImportModal.value || showDeleteModal.value
}

const plan = computed(() =>
  dailyPlan({
    points,
    goal: selectedGoal.value ? Number(selectedGoal.value.points) : null,
    seasonStart: viewedStart.value,
    seasonEnd: viewedEnd.value,
    today: todayKey.value,
    ranked: props.mode === 'ranked',
    max: activeGoalOptions.value.at(-1)?.points,
  }),
)
watch(
  () => plan.value.total,
  (v) => emit('season-total', v),
  { immediate: true },
)

// ── Goal reached: the badge slam covers the graph until the user returns to it ──
const seasonLabel = computed(() => {
  const n = seasonOrdinal(seasons.value, currentSeasonKey.value)
  return n === null ? '' : `S${n}`
})
const { celebrating, returnToGraph } = useGoalCelebration({
  storageKey: props.storageKey || props.mode,
  goalKey: computed(() =>
    isLoaded.value &&
    goalSettled.value &&
    currentSeasonKey.value &&
    !isViewingPastSeason.value &&
    !showPlaceholder.value &&
    selectedGoal.value
      ? `${currentSeasonKey.value}|${selectedGoal.value.badge}`
      : '',
  ),
  reached: computed(() => plan.value.reached),
  visible: computed(
    () => !pageHidden.value && inView('home') && !adding.value && !showPointsModal.value && !showImportModal.value,
  ),
})
// The first rank that's still ahead: a big jump or an import can pass several. -1: none.
const nextGoalIndex = computed(() => activeGoalOptions.value.findIndex((o) => Number(o.points) > plan.value.total))
// Without a goal these lines would head for zero, and a finished season has
// nothing left to aim for.
const showGoalLines = computed(
  () => (!isApp.value && chartGoal.value !== null) || (!!selectedGoal.value && !isViewingPastSeason.value),
)
// Rank at the total of the season on screen.
const viewedRank = useRankInfo(
  computed(() => plan.value.total),
  activeGoalOptions,
  computed(() => props.mode === 'ranked' && !plan.value.placed),
)

watch(
  () =>
    isAuthenticated.value && !isViewingPastSeason.value
      ? `Add today's ${seasonGoals.value.fans ? 'fans' : 'points'}`
      : '',
  (label) => (addLabel.value = label),
  { immediate: true },
)
onBeforeUnmount(() => {
  addLabel.value = ''
  adding.value = false
})
function onAddFromSheet({ date, y }) {
  adding.value = false
  addPointAtDate(date, y)
}

function openPointsModal() {
  listSeason.value = currentSeasonKey.value
  showPointsModal.value = true
}

function closePointsModal() {
  showPointsModal.value = false
}

// (Removed per design) newDate is managed by parent when adding custom points.

// Expose imperative helpers to parent components
// eslint-disable-next-line no-undef
defineExpose({
  addWinPoints,
  incrementWinPoints,
  addPointAtDate,
  setGoalWinPoints,
  getGoalWinPoints,
})

watch(
  points,
  () => {
    emit('win-points', currentWinPoints.value)
  },
  { deep: true },
)

// Also emit when loaded and when points potentially change via import or initial state
watch(currentWinPoints, (v) => emit('win-points', v))

onMounted(async () => {
  loadSettings()
  await openCurrentSeason()
  // Wait for the full tree (incl. the aside teleport target) to render before
  // enabling the teleport.
  await nextTick()
  controlsMounted.value = true
  // Load points from D1
  await reloadScores()
  // Emit initial after load tick
  requestAnimationFrame(() => emit('win-points', currentWinPoints.value))
})

// Re-load data when Clerk auth state changes (e.g. user signs in after mount, or
// somebody else does)
try {
  const { userId } = useAuth()
  let shown = userId.value
  watch(userId, (id) => {
    if (id && (id !== shown || !isAuthenticated.value)) {
      shown = id
      reloadScores()
    }
  })
} catch (_) {
  // Clerk not available (e.g. dev mode)
}
</script>

<style scoped src="./LineGraph.css"></style>
