<template>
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
    :class="{ 'nav-disabled': !enableNavigation, 'chart-blurred': blurred }"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="onPointerUp"
  >
    <defs>
      <clipPath id="plot-clip">
        <rect :x="padding" :y="padding" :width="width - padding * 2" :height="height - padding * 2" />
      </clipPath>
    </defs>

    <!-- Axes -->
    <g v-if="!isApp" class="axes">
      <!-- X axis -->
      <line :x1="padding" :y1="height - padding" :x2="width - padding" :y2="height - padding" />
      <!-- Y axis -->
      <line :x1="padding" :y1="padding" :x2="padding" :y2="height - padding" />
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
          >
            {{ band.tier }}
          </text>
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
            <line :x1="tick.x" :x2="tick.x" :y1="padding" :y2="height - padding" />
          </template>
        </g>

        <!-- App layout: name the goal on the graph -->
        <g v-if="isApp && goalBadge" class="app-goal">
          <line :x1="padding" :x2="width - padding" :y1="scaleY(goalWinPoints)" :y2="scaleY(goalWinPoints)" />
          <!-- prettier-ignore -->
          <text :x="padding" :y="scaleY(goalWinPoints) + 16">Goal: {{ goalBadge }}</text>
        </g>

        <!-- Projection Lines -->
        <path v-if="showGoalLines && pathGoalFromZero" :d="pathGoalFromZero" class="proj proj-total" />
        <path v-if="showGoalLines && pathGoalFromLast" :d="pathGoalFromLast" class="proj proj-from-last" />
        <path
          v-if="showAveragePace && showDeviationWedge && pathDeviationWedge"
          :d="pathDeviationWedge"
          class="deviation-wedge"
        />
        <path v-if="showAveragePace && pathAveragePace" :d="pathAveragePace" class="proj proj-average-pace" />

        <!-- Ranked: flat baseline from season start to the placement point -->
        <path v-if="placementBaselinePath" :d="placementBaselinePath" class="placement-baseline" />

        <!-- Previous-season overlay (aligned by day-of-season) -->
        <path v-if="overlayPathD" :d="overlayPathD" class="overlay-line" />
        <g v-for="(p, idx) in overlayScaledPoints" :key="'ov-' + idx" class="overlay-point">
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
      <line class="pace-axis" :x1="padding" :y1="paceBottom" :x2="width - padding" :y2="paceBottom" />
      <line class="pace-axis" :x1="padding" :y1="paceTop" :x2="padding" :y2="paceBottom" />
      <!-- Pace grid (vertical ticks) -->
      <g class="grid">
        <template v-for="(tick, i) in xTicks" :key="`pv-${i}`">
          <line :x1="tick.x" :x2="tick.x" :y1="paceTop" :y2="paceBottom" />
        </template>
      </g>
      <!-- Zero reference line: above = net gain, below = net loss -->
      <line class="pace-zero-line" :x1="padding" :x2="width - padding" :y1="paceScaleY(0)" :y2="paceScaleY(0)" />
      <text class="pace-zero-label" :x="padding + 2" :y="paceScaleY(0) - 3">0</text>
      <!-- Required pace line -->
      <path v-if="paceRequiredPath" :d="paceRequiredPath" class="pace-line pace-line-required" />
      <line
        v-if="scaledPaceRequired.length"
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
      >{{ fans ? "Fans" : "Pts" }} / Day</text>
      <!-- Pace legend -->
      <text v-if="hasGoal" class="pace-legend" :x="width - padding - 4" :y="paceTop + 10" text-anchor="end">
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
      >
        {{ yAxisLabel }}
      </text>
      <text class="axis-label" :x="width / 2" :y="svgHeight - 4" text-anchor="middle">Season Timeline</text>
    </template>
    <template v-else>
      <text v-for="t in appDates" :key="t.key" class="app-date" :x="t.x" :y="svgHeight - 6" :text-anchor="t.anchor">
        {{ t.label }}
      </text>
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
</template>

<script setup>
// The graph itself: ranks, goal and projection lines, scores, the compared season and
// the pace graph below them, with zooming and moving. It only draws: what to show is
// worked out in LineGraph, and it sits in LineGraph's chart-wrapper.
import { computed } from 'vue'
import { useAppMode } from '@/composables/useAppMode'
import { usePanZoom } from '@/composables/usePanZoom'
import { dateToMs } from '@/utils/date'
import { getRankSolidColor } from '@/utils/rankColors'

// eslint-disable-next-line no-undef
const props = defineProps({
  // These three are objects of refs, the same ones for as long as the graph is open.
  size: { type: Object, required: true }, // from useChartSize
  geometry: { type: Object, required: true }, // from useChartGeometry
  settings: { type: Object, required: true }, // from useGraphSettings, only read here
  // YYYY-MM-DD: the season on screen, and today
  start: { type: String, default: '' },
  end: { type: String, default: '' },
  today: { type: String, default: '' },
  goalBadge: { type: String, default: '' },
  hasGoal: { type: Boolean, default: false },
  showGoalLines: { type: Boolean, default: false },
  yAxisLabel: { type: String, default: '' },
  fans: { type: Boolean, default: false },
  // While loading, or when the scores couldn't be loaded.
  blurred: { type: Boolean, default: false },
})

const { isApp } = useAppMode()
// Unpacking these loses nothing: what comes out are refs.
/* eslint-disable vue/no-setup-props-destructure */
const { width, height, padding, plotHeight, svgHeight, axisLabelX, paceTop, paceBottom, paceHeight } = props.size
const {
  goalWinPoints,
  navSensitivity,
  enableNavigation,
  showRankOverlay,
  showAveragePace,
  showDeviationWedge,
  showPaceGraph,
  paceEarnedStyle,
} = props.settings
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
} = props.geometry
/* eslint-enable vue/no-setup-props-destructure */

const shortDate = (dateStr) =>
  new Date(dateToMs(dateStr)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const appDates = computed(() => {
  const left = padding.value
  const right = width.value - padding.value
  const span = dateToMs(props.end) - dateToMs(props.start)
  const x = left + ((dateToMs(props.today) - dateToMs(props.start)) / span) * (right - left)
  const out = [
    { key: 'start', x: left, anchor: 'start', label: shortDate(props.start) },
    { key: 'end', x: right, anchor: 'end', label: shortDate(props.end) },
  ]
  // Leave "Today" out where it would run into either end.
  if (x > left + 64 && x < right - 64) out.push({ key: 'today', x, anchor: 'middle', label: 'Today' })
  return out
})

const { svgRef, plotTransform, isOutOfDefault, resetView, onWheel, onPointerDown, onPointerMove, onPointerUp } =
  usePanZoom({ width, height, padding, svgHeight }, enableNavigation, navSensitivity)
</script>

<style scoped src="./GraphDrawing.css"></style>
