<template>
  <div class="line-graph">
    <header v-if="!isApp" class="lg-header">
      <h2 v-if="gamemode" class="lg-gamemode">{{ gamemode }}</h2>
      <h2 class="lg-season-title">
        {{ displayTitle }}
        <span v-if="isViewingPastSeason" class="readonly-badge">read-only</span>
      </h2>
      <div v-if="activeDisclaimer" class="lg-disclaimer">
        {{ activeDisclaimer }}
      </div>
    </header>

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
      :disabled="seasonModuleDisabled"
      :disabled-message="seasonDisabledMessage"
      @update:selected="selectedSeasonKey = $event"
      @update:overlay="overlaySeasonKey = $event"
    />

    <div v-if="!isAuthenticated && !isLoading" class="status-banner auth-banner">
      Sign in to save and sync your data.
    </div>

    <div
      v-if="isViewingPastSeason && isAuthenticated && !scaledPoints.length && !isLoading"
      class="status-banner"
    >
      No data logged for {{ selectedSeason && selectedSeason.name }}.
    </div>

    <!-- Unified status: goal/progress + required pace. Today's gain and live DB
         status are overlaid in the graph corners (see chart-wrapper below). -->
    <section v-if="!isApp" class="lg-status">
      <div class="controls" v-if="showGoalControl">
        <GoalControls
          :goal-options="activeGoalOptions"
          :selected-goal-index="selectedGoalIndex"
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
        :required-per-day-from-last="requiredPerDayFromLast"
        :is-from-last-defined="isFromLastDefined"
      />
    </section>

    <AppHome
      v-if="isApp && !showPlaceholder"
      v-show="inView('home')"
      :plan="plan"
      :thresholds="activeGoalOptions"
      :goal-index="selectedGoalIndex"
      :rank-info="viewedRank.rankInfo.value"
      :progress-pct="viewedRank.progressPct.value"
      :unit="activeUnit"
      :season-name="displayTitle"
      :read-only="isViewingPastSeason"
      :fans="!!seasonGoals.fans"
      @select-goal="onSelectGoal"
    />
    <AppAddSheet
      v-if="isApp && adding"
      :fans="!!seasonGoals.fans"
      :unit="activeUnit"
      :total="plan.total"
      :start-of-today="plan.startOfToday"
      :today="todayKey"
      :min-date="viewedStart"
      @save="onAddFromSheet"
      @close="adding = false"
    />

    <!-- Custom content below stats -->
    <slot name="below-stats"></slot>

    <!-- Import Modal -->
    <ImportModal
      v-if="showImportModal"
      :auto-set-season-from-import="autoSetSeasonFromImport"
      :simplify-import="simplifyImport"
      @update:autoSetSeasonFromImport="(v) => (autoSetSeasonFromImport = v)"
      @update:simplifyImport="(v) => (simplifyImport = v)"
      @import-data="onImportedRows"
      @close="closeImportModal"
    />


    <!-- Points Modal -->
    <PointsModal
      v-if="showPointsModal"
      :points="points"
      :sorted-points-reverse="sortedPointsReverse"
      :read-only="isViewingPastSeason"
      @save-edit="onSaveEdit"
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

    <div
      v-if="isSeasonValid && !showPlaceholder"
      v-show="inView('home')"
      ref="chartFrame"
      class="chart-wrapper"
    >
      <!-- In-graph overlays: today's gain (top-left), live DB status (top-right) -->
      <div v-if="!isApp" class="graph-overlay">
        <div class="today-progress">
          <template v-if="todayPoint">
            <span class="today-label">Today</span>
            <span class="today-value" :class="{ 'today-loss': todayGain < 0 }"
              >{{ todayGain >= 0 ? "+" : "" }}{{ todayGain.toLocaleString() }} {{ seasonGoals.fans ? "fans" : "pts" }}</span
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
          :title="
            liveStatus === 'connected'
              ? 'Connected to live updates'
              : 'Connecting to live updates…'
          "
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
      <button
        v-if="isOutOfDefault"
        class="recenter-btn"
        @click="resetView"
        title="Recenter view"
        aria-label="Recenter view"
      >
        Recenter
      </button>
      <svg
        ref="svgRef"
        :viewBox="`0 0 ${width} ${svgHeight}`"
        :width="width"
        :height="svgHeight"
        role="img"
        aria-label="Line chart"
        :class="{ 'nav-disabled': !enableNavigation, 'chart-blurred': isLoading || loadError }"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @pointerleave="onPointerUp"
      >
        <defs>
          <clipPath id="plot-clip">
            <rect
              :x="padding"
              :y="padding"
              :width="width - padding * 2"
              :height="height - padding * 2"
            />
          </clipPath>
        </defs>

        <!-- Axes -->
        <g v-if="!isApp" class="axes">
          <!-- X axis -->
          <line
            :x1="padding"
            :y1="height - padding"
            :x2="width - padding"
            :y2="height - padding"
          />
          <!-- Y axis -->
          <line
            :x1="padding"
            :y1="padding"
            :x2="padding"
            :y2="height - padding"
          />
        </g>

        <!-- Plot content (pan/zoom) -->
        <g clip-path="url(#plot-clip)">
        <g :transform="plotTransform">
          <!-- Rank threshold overlay -->
          <g v-if="showRankOverlay && rankBands.length" class="rank-overlay">
            <rect
              v-for="(band, i) in rankBands"
              :key="'band-' + i"
              :x="padding"
              :width="width - padding * 2"
              :y="scaleY(band.ceil)"
              :height="Math.max(0, scaleY(band.floor) - scaleY(band.ceil))"
              :fill="band.fill"
            />
            <line
              v-for="(band, i) in rankBands"
              :key="'thresh-' + i"
              :x1="padding"
              :x2="width - padding"
              :y1="scaleY(band.ceil)"
              :y2="scaleY(band.ceil)"
              :stroke="band.stroke"
              stroke-width="0.5"
              stroke-dasharray="3 3"
            />
            <text
              v-for="(band, i) in rankBands"
              :key="'label-' + i"
              :x="width - padding - 4"
              :y="scaleY(band.ceil) + 12"
              class="rank-label"
              text-anchor="end"
              :fill="isApp ? getRankSolidColor(band.tier) : band.stroke"
            >{{ band.tier }}</text>
          </g>

          <!-- Grid lines -->
          <g class="grid">
            <template v-if="!showRankOverlay || !rankBands.length">
              <line
                v-for="t in 4"
                :key="`h-${t}`"
                :x1="padding"
                :x2="width - padding"
                :y1="padding + t * (plotHeight / 5)"
                :y2="padding + t * (plotHeight / 5)"
              />
            </template>
            <template v-for="(tick, i) in xTicks" :key="`v-${i}`">
              <line
                :x1="tick.x"
                :x2="tick.x"
                :y1="padding"
                :y2="height - padding"
              />
            </template>
          </g>

          <!-- App layout: name the goal on the graph -->
          <g v-if="isApp && activeGoalOptions[selectedGoalIndex]" class="app-goal">
            <line :x1="padding" :x2="width - padding" :y1="scaleY(goalWinPoints)" :y2="scaleY(goalWinPoints)" />
            <!-- prettier-ignore -->
            <text :x="padding" :y="scaleY(goalWinPoints) + 16">Goal: {{ activeGoalOptions[selectedGoalIndex].badge }}</text>
          </g>

          <!-- Projection Lines -->
          <path
            v-if="showGoalLines && pathGoalFromZero"
            :d="pathGoalFromZero"
            class="proj proj-total"
          />
          <path
            v-if="showGoalLines && pathGoalFromLast"
            :d="pathGoalFromLast"
            class="proj proj-from-last"
          />
          <path
            v-if="showAveragePace && showDeviationWedge && pathDeviationWedge"
            :d="pathDeviationWedge"
            class="deviation-wedge"
          />
          <path
            v-if="showAveragePace && pathAveragePace"
            :d="pathAveragePace"
            class="proj proj-average-pace"
          />

          <!-- Ranked: flat baseline from season start to the placement point -->
          <path
            v-if="placementBaselinePath"
            :d="placementBaselinePath"
            class="placement-baseline"
          />

          <!-- Previous-season overlay (aligned by day-of-season) -->
          <path v-if="overlayPathD" :d="overlayPathD" class="overlay-line" />
          <g
            v-for="(p, idx) in overlayScaledPoints"
            :key="'ov-' + idx"
            class="overlay-point"
          >
            <circle :cx="p.x" :cy="p.y" r="2.5" />
          </g>

          <!-- Path -->
          <path v-if="pathD" :d="pathD" class="line" />

          <!-- Points -->
          <g v-for="(p, idx) in scaledPoints" :key="idx" class="point">
            <circle :cx="p.x" :cy="p.y" r="3" />
          </g>

        </g>
        </g>

        <!-- Pace graph area -->
        <g v-if="showPaceGraph && !isApp" class="pace-area">
          <!-- Pace axes -->
          <line class="pace-axis"
            :x1="padding" :y1="paceBottom"
            :x2="width - padding" :y2="paceBottom"
          />
          <line class="pace-axis"
            :x1="padding" :y1="paceTop"
            :x2="padding" :y2="paceBottom"
          />
          <!-- Pace grid (vertical ticks) -->
          <g class="grid">
            <template v-for="(tick, i) in xTicks" :key="`pv-${i}`">
              <line :x1="tick.x" :x2="tick.x" :y1="paceTop" :y2="paceBottom" />
            </template>
          </g>
          <!-- Zero reference line: above = net gain, below = net loss -->
          <line
            class="pace-zero-line"
            :x1="padding" :x2="width - padding"
            :y1="paceScaleY(0)" :y2="paceScaleY(0)"
          />
          <text
            class="pace-zero-label"
            :x="padding + 2" :y="paceScaleY(0) - 3"
          >0</text>
          <!-- Required pace line -->
          <path v-if="paceRequiredPath" :d="paceRequiredPath" class="pace-line pace-line-required" />
          <line v-if="scaledPaceRequired.length"
            class="pace-line pace-line-required"
            :x1="scaledPaceRequired[scaledPaceRequired.length - 1].x"
            :y1="scaledPaceRequired[scaledPaceRequired.length - 1].y"
            :x2="width - padding"
            :y2="scaledPaceRequired[scaledPaceRequired.length - 1].y"
          />
          <!-- Points earned per day: bars (default) or line -->
          <template v-if="paceEarnedStyle === 'bars'">
            <rect
              v-for="(b, i) in scaledPaceEarnedBars"
              :key="'peb-' + i"
              class="pace-bar-earned"
              :x="b.x"
              :y="b.y"
              :width="b.width"
              :height="b.height"
            />
          </template>
          <template v-else>
            <path v-if="paceEarnedPath" :d="paceEarnedPath" class="pace-line pace-line-earned" />
            <g v-for="(p, i) in scaledPaceEarned" :key="'ppe-' + i" class="pace-point pace-point-earned">
              <circle :cx="p.x" :cy="p.y" r="2.5" />
            </g>
          </template>
          <!-- Pace Y axis label -->
          <!-- prettier-ignore -->
          <text
            class="axis-label"
            :x="axisLabelX"
            :y="paceTop + paceHeight / 2"
            text-anchor="middle"
            :transform="`rotate(-90 ${axisLabelX} ${paceTop + paceHeight / 2})`"
          >{{ seasonGoals.fans ? "Fans" : "Pts" }} / Day</text>
          <!-- Pace legend -->
          <text v-if="chartGoal !== null" class="pace-legend" :x="width - padding - 4" :y="paceTop + 10" text-anchor="end">
            <tspan class="pace-legend-required">-- required</tspan>
          </text>
          <text class="pace-legend" :x="width - padding - 4" :y="paceTop + 22" text-anchor="end">
            <tspan class="pace-legend-earned">{{ paceEarnedStyle === 'bars' ? '▮ earned' : '-- earned' }}</tspan>
          </text>
        </g>

        <!-- Axis labels -->
        <template v-if="!isApp">
          <text
            class="axis-label"
            :x="axisLabelX"
            :y="height / 2"
            text-anchor="middle"
            :transform="`rotate(-90 ${axisLabelX} ${height / 2})`"
          >{{ activeYAxisLabel }}</text>
          <text
            class="axis-label"
            :x="width / 2"
            :y="svgHeight - 4"
            text-anchor="middle"
          >Season Timeline</text>
        </template>
        <template v-else>
          <text v-for="t in appDates" :key="t.key" class="app-date" :x="t.x" :y="svgHeight - 6" :text-anchor="t.anchor">{{ t.label }}</text>
        </template>

        <!-- Transparent overlay for better hit area -->
        <rect
          class="interaction-overlay"
          :x="padding"
          :y="padding"
          :width="width - padding * 2"
          :height="height - padding * 2"
        />
      </svg>
      <div v-if="isLoading || loadError" class="chart-overlay">
        <span v-if="isLoading" class="chart-overlay-text">Loading data...</span>
        <span v-if="loadError" class="chart-overlay-text chart-overlay-error">{{ loadError }}</span>
      </div>
      <GoalSlam
        v-if="celebrating && selectedGoal"
        :badge="selectedGoal.badge"
        :total="plan.total"
        :unit="activeUnit"
        :season-label="seasonLabel"
        :next-badge="activeGoalOptions[selectedGoalIndex + 1]?.badge"
        @return="returnToGraph"
        @next-goal="onSelectGoal(selectedGoalIndex + 1)"
      />
    </div>

    <AppPointsList
      v-if="isApp"
      v-show="inView('records')"
      :points="points"
      :sorted-points-reverse="sortedPointsReverse"
      :read-only="isViewingPastSeason"
      @save-edit="onSaveEdit"
      @remove-point="removePoint"
    />

    <div v-show="inView('records')" class="chart-actions">
      <div class="action-group">
        <button v-if="!isApp" @click="openPointsModal" :disabled="points.length === 0">
          View points ({{ points.length }})
        </button>
        <button @click="exportCSV" :disabled="points.length === 0">
          Export CSV
        </button>
        <button
          @click="openImportModal"
          :disabled="!isAuthenticated || isViewingPastSeason"
        >
          Import CSV
        </button>
        <button
          class="btn-danger"
          @click="onClear"
          :disabled="points.length === 0 || !isAuthenticated || isViewingPastSeason"
        >
          {{ clearLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, onBeforeUnmount, onMounted, nextTick } from "vue";
import { useAuth } from "@clerk/vue";
import {
  dateToMs,
  formatDate,
} from "@/utils/date";
import { buildCSV } from "@/utils/csv";
import { seasonsWithDataKeys } from "@/utils/chart";
import { resolveSeasonGoals, seasonOrdinal } from "@/utils/seasonGoals";
import { useRankInfo } from "@/composables/useRankInfo";
import { usePanZoom } from "@/composables/usePanZoom";
import { useGraphSettings } from "@/composables/useGraphSettings";
import { useSeasons } from "@/composables/useSeasons";
import { useFlags } from "@/composables/useFlags";
import { dailyPlan } from "@/utils/dailyPlan";
import { getRankSolidColor } from "@/utils/rankColors";
import { useAppMode } from "@/composables/useAppMode";
import { useGoalCelebration } from "@/composables/useGoalCelebration";
import { useGoalSync } from "@/composables/useGoalSync";
import { useElementSize } from "@/composables/useElementSize";
import { usePointsData } from "@/composables/usePointsData";
import { useChartGeometry } from "@/composables/useChartGeometry";
import GoalControls from "@/components/GoalControls.vue";
import GoalSlam from "@/components/GoalSlam.vue";
import AppHome from "@/components/AppHome.vue";
import AppAddSheet from "@/components/AppAddSheet.vue";
import AppPointsList from "@/components/AppPointsList.vue";
import StatsPanel from "@/components/StatsPanel.vue";
import SeasonControls from "@/components/SeasonControls.vue";
import ImportModal from "@/components/modals/ImportModal.vue";
import PointsModal from "@/components/modals/PointsModal.vue";
import { legacyFansToEnter, uncappedFansToEnter, zeroBasedFansToEnter } from "@/utils/fans";

// eslint-disable-next-line no-undef
const emit = defineEmits(["win-points", "read-only", "season-goals", "season-total"]);

// eslint-disable-next-line no-undef
const props = defineProps({
  storageKey: { type: String, default: "" },
  // Name of the game mode, shown above the season.
  gamemode: { type: String, default: "" },
  showGoalControl: { type: Boolean, default: true },
  // Optional list of rank thresholds to show a dropdown instead of raw numeric input
  // Expected shape: [{ badge: string, points: number }, ...]
  goalOptions: { type: Array, default: () => [] },
  // Per-season overrides of goalOptions, keyed by season name ("Season 12"):
  // { thresholds: [{ badge, points }], note?: string }. Seasons not listed
  // use goalOptions; `note` replaces headerDisclaimer for that season.
  seasonGoalOptions: { type: Object, default: () => ({}) },
  headerDisclaimer: { type: String, default: "" },
  headerTitle: { type: String, default: "" },
  // Which game mode's data this graph reads/writes. Keeps World Tour and
  // Ranked records in separate buckets on the server.
  mode: { type: String, default: "world-tour" },
  // Y-axis label and progress unit (e.g. "Rank Score" / "RS" for Ranked).
  yAxisLabel: { type: String, default: "Total Win Points" },
  unit: { type: String, default: "WP" },
  // CSS selector of an element (in the aside) to teleport the season controls
  // into. When empty, the controls render inline under the header.
  seasonControlsTo: { type: String, default: "" },
});

// Config
const { isApp, inView, adding, addLabel } = useAppMode();
const paceGap = 12;
const paceHeight = 70;
const pacePadY = 6;

// Browser layout: a fixed 600×400 drawing that the svg scales to fit. App
// layout: drawn at the frame's real pixel size, so it fills the tab and text
// and strokes keep their size on a phone.
const chartFrame = ref(null);
const frame = useElementSize(chartFrame);
const isFitted = computed(() => isApp.value && frame.width > 0);
const padding = computed(() => (isApp.value ? 24 : 40));
const width = computed(() => (isFitted.value ? frame.width : 600));
// How much the pace graph (below the main plot) adds to the svg's height; the
// 22 leaves room for the "Season Timeline" label.
const paceExtra = computed(() => paceGap + paceHeight + 22 - padding.value);
const height = computed(() => (isFitted.value ? Math.max(180, frame.height) : 400));
const plotHeight = computed(() => height.value - padding.value * 2);
const axisLabelX = computed(() => padding.value - 18);
const paceTop = computed(() => height.value - padding.value + paceGap);
const paceBottom = computed(() => paceTop.value + paceHeight);

const today = new Date();

// Settings (persisted to localStorage)
const {
  seasonStart,
  seasonEnd,
  seasonTitle,
  goalWinPoints,
  goalScale,
  selectedGoalIndex,
  autoSetSeasonFromImport,
  simplifyImport,
  navSensitivity,
  enableNavigation,
  showRankOverlay,
  showAveragePace,
  showDeviationWedge,
  showPaceGraph,
  paceEarnedStyle,
  loadSettings,
} = useGraphSettings(props.storageKey);

const svgHeight = computed(() => height.value + (showPaceGraph.value && !isApp.value ? paceExtra.value : 0));

// Season list (current + historical) for the picker and overlay.
const { seasons, currentSeasonKey, load: loadSeasons } = useSeasons();

// Which season the graph is centered on, and which (if any) is overlaid for
// comparison. Not persisted — the graph always opens on the live season.
const selectedSeasonKey = ref("");
const overlaySeasonKey = ref("");

// The teleport target (in the aside) is rendered by the parent and may not
// exist until after this component mounts, so gate the Teleport on a post-mount
// flag to avoid "failed to locate target" warnings.
const controlsMounted = ref(false);
const teleportControls = computed(
  () => !!props.seasonControlsTo && controlsMounted.value
);

const currentSeason = computed(
  () => seasons.value.find((s) => s.key === currentSeasonKey.value) || null
);
const selectedSeason = computed(
  () => seasons.value.find((s) => s.key === selectedSeasonKey.value) || null
);
const overlaySeason = computed(
  () => seasons.value.find((s) => s.key === overlaySeasonKey.value) || null
);

// True when looking at any season other than the live one — the graph becomes
// read-only (a historical look-back, not an editable log).
const isViewingPastSeason = computed(
  () =>
    !!selectedSeasonKey.value &&
    !!currentSeasonKey.value &&
    selectedSeasonKey.value !== currentSeasonKey.value
);

// True while the new season hasn't been picked up by the server yet (see
// useSeasons): the live view shows an empty placeholder instead of a chart.
const awaitingNewSeason = computed(
  () => !!currentSeason.value?.upcoming && !isViewingPastSeason.value
);

// "maintenance" feature flag: toggled from the Admin page, globally or per
// user. While on, the chart is replaced by a stand-by notice.
const { flags } = useFlags();
const underMaintenance = computed(() => !!flags.maintenance);
const showPlaceholder = computed(
  () => underMaintenance.value || awaitingNewSeason.value
);
const placeholderMessage = computed(() =>
  underMaintenance.value
    ? "Please stand by. SeasonSprint is under maintenance. Reach out if the issue persists."
    : "Please stand by. We are updating SeasonSprint to track the new season. Reach out if the issue persists."
);

// Rank thresholds for the season on screen. Thresholds can change between
// seasons (Season 12 rescaled World Tour), so a season listed in
// seasonGoalOptions uses its own table; any other season uses goalOptions.
// The upcoming-season placeholder has no known thresholds.
const viewedSeasonKey = computed(() =>
  isViewingPastSeason.value ? selectedSeasonKey.value : currentSeasonKey.value
);
const seasonGoals = computed(() =>
  resolveSeasonGoals({
    bySeason: props.seasonGoalOptions,
    seasonKey: viewedSeasonKey.value,
    fallback: props.goalOptions,
    fallbackNote: props.headerDisclaimer,
    upcoming: !!currentSeason.value?.upcoming && !isViewingPastSeason.value,
  })
);
const activeGoalOptions = computed(() => seasonGoals.value.thresholds);
const activeDisclaimer = computed(() => seasonGoals.value.note);
// A season entry can rename the unit (Season 12+ World Tour counts fans).
const activeUnit = computed(() => seasonGoals.value.unit || props.unit);
const activeYAxisLabel = computed(
  () => seasonGoals.value.yAxisLabel || props.yAxisLabel
);
// Lets the page swap its side panels (e.g. fans entry) for the season on screen.
// `resolved` is false until the season list has loaded: before that the
// table is only the fallback, not the real season's.
watch(
  [seasonGoals, currentSeasonKey],
  ([v, key]) => emit("season-goals", { ...v, resolved: !!key }),
  { immediate: true }
);

// The window the chart actually renders. For the live season this is the
// persisted seasonStart/seasonEnd (unchanged behavior); for a past season it's
// that season's fixed window.
const viewedStart = computed(() =>
  isViewingPastSeason.value && selectedSeason.value
    ? selectedSeason.value.start
    : seasonStart.value
);
const viewedEnd = computed(() =>
  isViewingPastSeason.value && selectedSeason.value
    ? selectedSeason.value.end
    : seasonEnd.value
);
const overlayStart = computed(() =>
  overlaySeason.value ? overlaySeason.value.start : null
);
const overlayEnd = computed(() =>
  overlaySeason.value ? overlaySeason.value.end : null
);

// Which seasons the user actually has logged data in (≥1 point in the season's
// date window). Drives the picker so we never offer a previous season that
// would render an empty graph.
const dataSeasonKeys = computed(() => seasonsWithDataKeys(points, seasons.value));

// Previous seasons (not the live one) the user has data for. When this is
// empty there's nothing to explore yet, so the whole module is disabled.
const pastSeasonsWithData = computed(() =>
  seasons.value.filter(
    (s) => s.key !== currentSeasonKey.value && dataSeasonKeys.value.has(s.key)
  )
);
const seasonModuleDisabled = computed(() => pastSeasonsWithData.value.length === 0);
const seasonDisabledMessage =
  "Log points across more than the current season to unlock historical comparisons.";

// Season picker option lists (newest first). The current season is always
// selectable; past seasons appear only once they have data.
const seasonsDesc = computed(() => [...seasons.value].reverse());
const seasonOptions = computed(() =>
  seasonsDesc.value.filter(
    (s) => s.key === currentSeasonKey.value || dataSeasonKeys.value.has(s.key)
  )
);
const overlayOptions = computed(() =>
  seasonsDesc.value.filter(
    (s) =>
      !s.upcoming &&
      s.key !== selectedSeasonKey.value &&
      dataSeasonKeys.value.has(s.key)
  )
);

const displayTitle = computed(() => {
  if (isViewingPastSeason.value && selectedSeason.value)
    return selectedSeason.value.name;
  if (awaitingNewSeason.value) return currentSeason.value.name;
  return props.headerTitle || seasonTitle.value || "Interactive Line Graph";
});

// Domains
const isSeasonValid = computed(
  () =>
    viewedStart.value &&
    viewedEnd.value &&
    dateToMs(viewedStart.value) < dateToMs(viewedEnd.value)
);

// Clear an overlay that collides with the newly selected season (can't overlay
// a season on itself).
watch(selectedSeasonKey, (key) => {
  if (overlaySeasonKey.value === key) overlaySeasonKey.value = "";
});

// Keep selection/overlay valid if the available options change (e.g. data
// loads in): fall back to the current season / no overlay.
watch(seasonOptions, (opts) => {
  if (
    selectedSeasonKey.value &&
    currentSeasonKey.value &&
    !opts.some((s) => s.key === selectedSeasonKey.value)
  ) {
    selectedSeasonKey.value = currentSeasonKey.value;
  }
});
watch(overlayOptions, (opts) => {
  if (
    overlaySeasonKey.value &&
    !opts.some((s) => s.key === overlaySeasonKey.value)
  ) {
    overlaySeasonKey.value = "";
  }
});

watch(isViewingPastSeason, (v) => emit("read-only", v), { immediate: true });

// Points data (API-backed CRUD)
const {
  points,
  isLoading,
  isLoaded,
  loadError,
  isAuthenticated,
  liveStatus,
  sortedPoints,
  sortedPointsReverse,
  currentWinPoints,
  todayPoint,
  todayGain,
  loadPointsFromAPI,
  addPointAtDate,
  removePoint,
  onSaveEdit,
  clearPoints,
  onImportedRows,
  addWinPoints,
  incrementWinPoints,
} = usePointsData({ isSeasonValid, seasonStart, seasonEnd, autoSetSeasonFromImport, mode: props.mode, isReadOnly: isViewingPastSeason,
  onGoal: (badge) => goalSync.receive(badge),
  onConnected: () => goalSync.sync(),
});

// The goal the chart is drawn for: null unless it's one of the ranks of the
// season on screen. Before a goal is picked the saved number is only a
// placeholder, and this season's goal means nothing in a past one, which may
// even count something else (win points, not fans).
const chartGoal = computed(() =>
  activeGoalOptions.value.length && !activeGoalOptions.value[selectedGoalIndex.value] ? null : goalWinPoints.value
);

// Modal state
const showImportModal = ref(false);
const showPointsModal = ref(false);

// Chart geometry (domains, scales, line/projection paths, pace sub-graph data).
// Pure reactive derivations — see useChartGeometry.
const {
  scaleY,
  rankBands,
  scaledPoints,
  pathD,
  overlayScaledPoints,
  overlayPathD,
  placementBaselinePath,
  pathGoalFromZero,
  pathGoalFromLast,
  pathAveragePace,
  pathDeviationWedge,
  xTicks,
  paceScaleY,
  scaledPaceRequired,
  scaledPaceEarned,
  scaledPaceEarnedBars,
  paceRequiredPath,
  paceEarnedPath,
  requiredPerDayZero,
  isFromLastDefined,
  requiredPerDayFromLast,
} = useChartGeometry({
  width,
  height,
  padding,
  paceTop,
  paceHeight,
  pacePadY,
  today,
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
});

// ── App layout: main screen ──
// An installed app can stay open for days, so re-read the date when it returns
// to the foreground.
const todayKey = ref(formatDate(new Date()));
const pageHidden = ref(typeof document !== "undefined" && document.hidden);
function refreshToday() {
  pageHidden.value = document.hidden;
  if (!document.hidden) todayKey.value = formatDate(new Date());
}
onMounted(() => document.addEventListener("visibilitychange", refreshToday));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", refreshToday));

const plan = computed(() =>
  dailyPlan({
    points,
    goal: activeGoalOptions.value[selectedGoalIndex.value] ? Number(goalWinPoints.value) : null,
    seasonStart: viewedStart.value,
    seasonEnd: viewedEnd.value,
    today: todayKey.value,
    ranked: props.mode === "ranked",
  })
);
watch(() => plan.value.total, (v) => emit("season-total", v), { immediate: true });

// ── The goal belongs to the account, so every device shows the same one ──
const goalSync = useGoalSync({
  mode: props.mode,
  ready: computed(
    () => !!currentSeasonKey.value && !isViewingPastSeason.value && activeGoalOptions.value.length > 0
  ),
  localBadge: () =>
    activeGoalOptions.value.find((o) => Number(o.points) === Number(goalWinPoints.value))?.badge || "",
  show(badge, { live }) {
    const idx = activeGoalOptions.value.findIndex((o) => o.badge === badge);
    if (idx < 0) return;
    // This is on the current table: nothing to migrate (see the goalScale watch).
    if (seasonGoals.value.fans) goalScale.value = "fans4";
    showGoal(idx, live);
  },
});
const { settled: goalSettled } = goalSync;

// ── Goal reached: the badge slam covers the graph until the user returns to it ──
const selectedGoal = computed(() => activeGoalOptions.value[selectedGoalIndex.value] || null);
const seasonLabel = computed(() => {
  const n = seasonOrdinal(seasons.value, currentSeasonKey.value);
  return n === null ? "" : `S${n}`;
});
const { celebrating, returnToGraph } = useGoalCelebration({
  storageKey: props.storageKey || props.mode,
  goalKey: computed(() =>
    isLoaded.value && goalSettled.value && currentSeasonKey.value && !isViewingPastSeason.value && !showPlaceholder.value && selectedGoal.value
      ? `${currentSeasonKey.value}|${selectedGoal.value.badge}`
      : ""
  ),
  reached: computed(() => plan.value.reached),
  visible: computed(
    () => !pageHidden.value && inView("home") && !adding.value && !showPointsModal.value && !showImportModal.value
  ),
});
// Without a goal these lines would head for zero, and a finished season has
// nothing left to aim for.
const showGoalLines = computed(
  () => (!isApp.value && chartGoal.value !== null) || (!!activeGoalOptions.value[selectedGoalIndex.value] && !isViewingPastSeason.value)
);
// Rank at the total of the season on screen.
const viewedRank = useRankInfo(computed(() => plan.value.total), activeGoalOptions);

const shortDate = (dateStr) =>
  new Date(dateToMs(dateStr)).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const appDates = computed(() => {
  const left = padding.value;
  const right = width.value - padding.value;
  const span = dateToMs(viewedEnd.value) - dateToMs(viewedStart.value);
  const x = left + ((dateToMs(todayKey.value) - dateToMs(viewedStart.value)) / span) * (right - left);
  const out = [
    { key: "start", x: left, anchor: "start", label: shortDate(viewedStart.value) },
    { key: "end", x: right, anchor: "end", label: shortDate(viewedEnd.value) },
  ];
  // Leave "Today" out where it would run into either end.
  if (x > left + 64 && x < right - 64) out.push({ key: "today", x, anchor: "middle", label: "Today" });
  return out;
});

watch(
  () =>
    isAuthenticated.value && !isViewingPastSeason.value
      ? `Add today's ${seasonGoals.value.fans ? "fans" : "points"}`
      : "",
  (label) => (addLabel.value = label),
  { immediate: true }
);
onBeforeUnmount(() => {
  addLabel.value = "";
  adding.value = false;
});
function onAddFromSheet({ date, y }) {
  adding.value = false;
  addPointAtDate(date, y);
}

// Pan/Zoom
const {
  svgRef,
  plotTransform,
  isOutOfDefault,
  resetView,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
} = usePanZoom({ width, height, padding }, enableNavigation, navSensitivity);

// Actions
function setGoalWinPoints(val) {
  const num = Number(val);
  if (Number.isFinite(num)) {
    goalWinPoints.value = num;
  }
}

function getGoalWinPoints() {
  return goalWinPoints.value;
}

function applySelectedGoal() {
  const idx = Number(selectedGoalIndex.value);
  if (
    idx >= 0 &&
    idx < activeGoalOptions.value.length
  ) {
    const pts = Number(activeGoalOptions.value[idx]?.points);
    if (Number.isFinite(pts)) {
      goalWinPoints.value = pts;
    }
  }
}

/** `picked`: chosen just now, here or on another device, not loaded with the page. */
function showGoal(idx, picked) {
  selectedGoalIndex.value = Number(idx);
  applySelectedGoal();
  // Picking a goal that's already passed isn't reaching it.
  if (picked && plan.value.reached) returnToGraph();
}

function onSelectGoal(idx) {
  showGoal(idx, true);
  // A past season's ranks aren't what the account is aiming for.
  if (selectedGoal.value && !isViewingPastSeason.value) goalSync.pick(selectedGoal.value.badge);
}

// Export CSV
function exportCSV() {
  const csv = buildCSV(points);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `line-data-${formatDate(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function openImportModal() {
  showImportModal.value = true;
}

function closeImportModal() {
  showImportModal.value = false;
}

function openPointsModal() {
  showPointsModal.value = true;
}

function closePointsModal() {
  showPointsModal.value = false;
}

// Clearing deletes every record in this mode, on the server too. On a phone the
// button is easy to hit by accident, so the app layout asks for a second tap.
const confirmingClear = ref(false);
let confirmTimer = null;
const clearLabel = computed(() => {
  if (!isApp.value) return "Clear";
  return confirmingClear.value
    ? `Tap again to delete all ${points.length} records`
    : "Delete all records";
});
function onClear() {
  clearTimeout(confirmTimer);
  if (isApp.value && !confirmingClear.value) {
    confirmingClear.value = true;
    confirmTimer = setTimeout(() => (confirmingClear.value = false), 4000);
    return;
  }
  confirmingClear.value = false;
  clearPoints();
}
onBeforeUnmount(() => clearTimeout(confirmTimer));

// (Removed per design) newDate is managed by parent when adding custom points.

// Expose imperative helpers to parent components
// eslint-disable-next-line no-undef
defineExpose({
  addWinPoints,
  incrementWinPoints,
  addPointAtDate,
  setGoalWinPoints,
  getGoalWinPoints,
});

// Keep selectedGoalIndex in sync with goalWinPoints and provided options
watch(
  [activeGoalOptions, goalWinPoints],
  () => {
    // First time on a fans season (Season 12+): a goal saved on an older
    // scale moves to the same badge. "" = World Tour win points (e.g.
    // "Emerald 1" = 2,400 WP); "fans" = the first fans table, which had every
    // badge one requirement too low; "fans2" = the second, which kept growing
    // past Gold 2 instead of capping at 24,000; "fans3" = the third, which
    // left out the 2,000 fans Bronze 4 takes. Done once, keyed on the saved
    // scale, since a number alone is ambiguous (2,000 is Emerald 3 in points
    // but Bronze 3 on the first fans table).
    if (seasonGoals.value.fans && !isViewingPastSeason.value && goalScale.value !== "fans4") {
      const from = goalScale.value;
      goalScale.value = "fans4";
      const goal = Number(goalWinPoints.value);
      let old = null;
      const enter = { fans: legacyFansToEnter, fans2: uncappedFansToEnter, fans3: zeroBasedFansToEnter }[from];
      if (enter) {
        const n = activeGoalOptions.value.findIndex((_, i) => enter(i + 1) === goal);
        old = n >= 0 ? activeGoalOptions.value[n] : null;
      } else {
        old = props.goalOptions.find((o) => Number(o.points) === goal);
      }
      const same = old ? activeGoalOptions.value.find((o) => o.badge === old.badge) : null;
      if (same && Number(same.points) !== Number(goalWinPoints.value)) {
        goalWinPoints.value = Number(same.points);
        return; // the watch re-runs with the new goal
      }
    }
    if (activeGoalOptions.value.length) {
      const idx = activeGoalOptions.value.findIndex(
        (o) => Number(o.points) === Number(goalWinPoints.value)
      );
      selectedGoalIndex.value = idx;
    } else {
      selectedGoalIndex.value = -1;
    }
  },
  { deep: true }
);
watch(
  points,
  () => {
    emit("win-points", currentWinPoints.value);
  },
  { deep: true }
);

// Also emit when loaded and when points potentially change via import or initial state
watch(currentWinPoints, (v) => emit("win-points", v));

onMounted(async () => {
  loadSettings();
  try {
    await loadSeasons();
    // Default the live season's window to the current season (unchanged
    // behavior) and open the picker on it.
    const cur = currentSeason.value;
    // The upcoming-season placeholder has no dates — keep the persisted window.
    if (cur && !cur.upcoming) {
      seasonStart.value = cur.start;
      seasonEnd.value = cur.end;
      seasonTitle.value = cur.name;
    }
    selectedSeasonKey.value = currentSeasonKey.value;
  } catch (e) {
    // If fetch fails (e.g., CORS), keep existing defaults/state
  }
  // Wait for the full tree (incl. the aside teleport target) to render before
  // enabling the teleport.
  await nextTick();
  controlsMounted.value = true;
  // Load points from D1
  await Promise.all([loadPointsFromAPI(), goalSync.sync()]);
  // Emit initial after load tick
  requestAnimationFrame(() => emit("win-points", currentWinPoints.value));
});

// Re-load data when Clerk auth state changes (e.g. user signs in after mount)
try {
  const { isSignedIn } = useAuth();
  watch(isSignedIn, (signedIn) => {
    if (signedIn && !isAuthenticated.value) {
      loadPointsFromAPI();
      goalSync.sync();
    }
  });
} catch (_) {
  // Clerk not available (e.g. dev mode)
}

</script>

<style scoped src="./LineGraph.css"></style>
