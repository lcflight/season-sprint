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
  <!-- What's pointed at. Lower right of the main graph, above the pace graph. -->
  <div v-if="readout" class="readout" :style="readoutPlace">
    <span class="ro-day">{{ readout.season ? `${readout.season}, ` : '' }}{{ dayLabel(readout.date) }}</span>
    <ScoreText :y="readout.y" :table="readout.table" />
    <span v-if="readout.earned" class="ro-day">{{ readout.earned }}</span>
  </div>
  <svg
    ref="svgRef"
    :viewBox="`0 0 ${width} ${svgHeight}`"
    :width="width"
    :height="svgHeight"
    role="img"
    aria-label="Line chart"
    :class="{ 'nav-disabled': !enableNavigation, 'chart-blurred': blurred }"
    @wheel="onWheel"
    @pointerdown="(pointAt($event), onPointerDown($event))"
    @pointermove="(pointAt($event), onPointerMove($event))"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="(leave($event), onPointerUp($event))"
  >
    <defs>
      <clipPath id="plot-clip">
        <!-- A little wider than the plot, so a dot on its edge isn't cut in half -->
        <rect :x="padding - 4" :y="padding - 4" :width="width - padding * 2 + 8" :height="height - padding * 2 + 8" />
      </clipPath>
      <clipPath id="pace-clip">
        <!-- The same for half a bar -->
        <rect :x="padding - 7" :y="paceTop" :width="width - padding * 2 + 14" :height="paceHeight" />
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
            v-for="band in rankLabels"
            :key="'label-' + band.tier"
            :x="width - padding - 4"
            :y="band.y"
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
        <circle v-if="readout" class="pointed-at" :cx="readout.x" :cy="readout.dotY" r="7" />
      </g>
    </g>

    <!-- Pace graph area -->
    <g v-if="showPaceGraph && !isApp" class="pace-area">
      <!-- Pace axes -->
      <line class="pace-axis" :x1="padding" :y1="paceBottom" :x2="width - padding" :y2="paceBottom" />
      <line class="pace-axis" :x1="padding" :y1="paceTop" :x2="padding" :y2="paceBottom" />
      <!-- Pace grid (vertical ticks) -->
      <g class="grid" clip-path="url(#pace-clip)">
        <template v-for="(tick, i) in xTicks" :key="`pv-${i}`">
          <line :x1="zoomX(tick.x)" :x2="zoomX(tick.x)" :y1="paceTop" :y2="paceBottom" />
        </template>
      </g>
      <!-- Zero reference line: above = net gain, below = net loss -->
      <line class="pace-zero-line" :x1="padding" :x2="width - padding" :y1="paceScaleY(0)" :y2="paceScaleY(0)" />
      <text class="pace-zero-label" :x="padding + 2" :y="paceScaleY(0) - 3">0</text>
      <!-- Moves sideways with the zoomed plot above, so the days stay under each other -->
      <g clip-path="url(#pace-clip)">
        <!-- Required pace line, level from the last score on -->
        <path v-if="requiredLine" :d="requiredLine" class="pace-line pace-line-required" />
        <!-- Points earned per day: bars (default) or line -->
        <template v-if="paceEarnedStyle === 'bars'">
          <rect
            v-for="(b, i) in scaledPaceEarnedBars"
            :key="'peb-' + i"
            class="pace-bar-earned"
            :class="{ 'is-pointed-at': b.date === ownDay }"
            :x="zoomX(b.x)"
            :y="b.y"
            :width="b.width * zoomScale"
            :height="b.height"
          />
        </template>
        <template v-else>
          <path v-if="earnedLine" :d="earnedLine" class="pace-line pace-line-earned" />
          <g v-for="(p, i) in scaledPaceEarned" :key="'ppe-' + i" class="pace-point pace-point-earned">
            <circle :cx="zoomX(p.x)" :cy="p.y" r="2.5" />
          </g>
        </template>
        <!-- Days that are left out -->
        <path
          v-for="d in scaledHiddenDays"
          :key="'hidden-' + d.date"
          class="pace-hidden-day"
          :class="{ 'is-pointed-at': d.date === ownDay }"
          :d="`M${zoomX(d.x)},${d.y - 4} l4,4 l-4,4 l-4,-4 Z`"
        />
      </g>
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
      <text
        v-if="scaledHiddenDays.length"
        class="pace-legend"
        :x="width - padding - 4"
        :y="paceTop + 34"
        text-anchor="end"
      >
        <tspan class="pace-legend-required">◇ left out</tspan>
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

<script setup lang="ts">
// The graph itself: ranks, goal and projection lines, scores, the compared season and
// the pace graph below them, with zooming and moving. It only draws: what to show is
// worked out in LineGraph, and it sits in LineGraph's chart-wrapper.
import { computed, ref, type PropType } from 'vue'
import ScoreText from '@/components/ScoreText.vue'
import { useAppMode } from '@/composables/useAppMode'
import { usePanZoom } from '@/composables/usePanZoom'
import { buildPathD, type EarnedDay, type XY } from '@/utils/chart'
import { dateToMs, dayLabel, msToDateInput } from '@/utils/date'
import { getRankSolidColor } from '@/utils/rankColors'
import type { ChartGeometry } from '@/composables/useChartGeometry'
import type { ChartSize } from '@/composables/useChartSize'
import type { GraphSettings } from '@/composables/useGraphSettings'
import type { ScoreTable } from '@/utils/badgeScore'

// eslint-disable-next-line no-undef
const props = defineProps({
  // These three are objects of refs, the same ones for as long as the graph is open.
  size: { type: Object as PropType<ChartSize>, required: true },
  geometry: { type: Object as PropType<ChartGeometry>, required: true },
  settings: { type: Object as PropType<GraphSettings>, required: true }, // only read here
  // YYYY-MM-DD: the season on screen, and today
  start: { type: String, default: '' },
  end: { type: String, default: '' },
  today: { type: String, default: '' },
  goalBadge: { type: String, default: '' },
  hasGoal: { type: Boolean, default: false },
  showGoalLines: { type: Boolean, default: false },
  yAxisLabel: { type: String, default: '' },
  fans: { type: Boolean, default: false },
  // The ranks of the season on screen and of the compared one, for the readout.
  table: { type: Object as PropType<ScoreTable>, default: () => ({}) },
  overlayTable: { type: Object as PropType<ScoreTable>, default: () => ({}) },
  overlayName: { type: String, default: '' },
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
  scaledHiddenDays,
  sortedPointsInSeason,
  earnedDays,
  overlayMapped,
} = props.geometry
/* eslint-enable vue/no-setup-props-destructure */

const shortDate = (dateStr: string) =>
  new Date(dateToMs(dateStr)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const {
  svgRef,
  zoomScale,
  plotTransform,
  zoomX,
  zoomY,
  unzoomX,
  svgPointFromEvent,
  isOutOfDefault,
  resetView,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
} = usePanZoom({ width, height, padding, svgHeight }, enableNavigation, navSensitivity)

const appDates = computed(() => {
  const left = padding.value
  const right = width.value - padding.value
  const span = dateToMs(props.end) - dateToMs(props.start)
  const x = zoomX(left + ((dateToMs(props.today) - dateToMs(props.start)) / span) * (right - left))
  // The day at the edge: not the season's first or last one when zoomed in.
  const dateAt = (edge: number) =>
    shortDate(msToDateInput(Math.round(dateToMs(props.start) + ((unzoomX(edge) - left) / (right - left)) * span)))
  const out = [
    { key: 'start', x: left, anchor: 'start', label: dateAt(left) },
    { key: 'end', x: right, anchor: 'end', label: dateAt(right) },
  ]
  // Leave "Today" out where it would run into either end.
  if (x > left + 64 && x < right - 64) out.push({ key: 'today', x, anchor: 'middle', label: 'Today' })
  return out
})

const zoomedLine = (scaled: XY[]) => buildPathD(scaled.map((p) => ({ x: zoomX(p.x), y: p.y })))
const earnedLine = computed(() => zoomedLine(scaledPaceEarned.value))
const requiredLine = computed(() => {
  const last = scaledPaceRequired.value.at(-1)
  return last ? zoomedLine([...scaledPaceRequired.value, { x: width.value - padding.value, y: last.y }]) : ''
})

// Each rank's name, at the top of the part of its band that's on the graph. None in a
// sliver too thin to hold it.
const rankLabels = computed(() => {
  const line = isApp.value ? 17 : 14
  return rankBands.value.flatMap((band) => {
    const top = Math.max(scaleY(band.ceil), padding.value)
    return scaleY(band.floor) - top < line ? [] : [{ ...band, y: top + line - 2 }]
  })
})

// ── The dot or bar that's pointed at ──
const REACH = 30 // how far beside it still counts, in the drawing's units
/** `compared`: in the compared season. */
const pointed = ref<{ date: string; compared: boolean } | null>(null)

interface Dot extends XY {
  date: string
  /** Its place among its season's scores. */
  i: number
  compared: boolean
}
const dots = computed<Dot[]>(() => [
  ...scaledPoints.value.map((p, i) => ({ ...p, date: sortedPointsInSeason.value[i].date, i, compared: false })),
  ...overlayScaledPoints.value.map((p, i) => ({ ...p, date: overlayMapped.value[i].score.date, i, compared: true })),
])
function pointAt(evt: PointerEvent) {
  const { x, y } = svgPointFromEvent(evt)
  const inBars = y > height.value - padding.value
  let nearest: Dot | null = null
  let least = Infinity
  for (const dot of dots.value) {
    if (inBars && dot.compared) continue // those have no bars
    const beside = Math.abs(zoomX(dot.x) - x)
    // Mostly the day counts; the height tells two lines apart.
    const off = beside + (inBars ? 0 : Math.abs(zoomY(dot.y) - y) / 4)
    if (beside <= REACH && off < least) [nearest, least] = [dot, off]
  }
  pointed.value = nearest && { date: nearest.date, compared: nearest.compared }
}
// A finger always leaves: what was tapped stays until the next tap.
const leave = (evt: PointerEvent) => evt.pointerType !== 'touch' && (pointed.value = null)

const ownDay = computed(() => (pointed.value && !pointed.value.compared ? pointed.value.date : ''))
interface Readout {
  // Where the dot is
  x: number
  dotY: number
  date: string
  /** The score. */
  y: number
  table: ScoreTable
  /** The compared season's name. */
  season?: string
  earned?: string
}
const readout = computed<Readout | null>(() => {
  const at = pointed.value
  const dot = at && dots.value.find((d) => d.date === at.date && d.compared === at.compared)
  if (!dot) return null
  const place = { x: dot.x, dotY: dot.y, date: dot.date }
  if (dot.compared) {
    return { ...place, y: overlayMapped.value[dot.i].score.y, season: props.overlayName, table: props.overlayTable }
  }
  // The ranked placement is where counting starts, not something earned.
  const isPlacement = props.table.ranked && dot.i === 0
  const earned = isPlacement ? 'Placement' : earnedText(earnedDays.value[dot.i])
  return { ...place, y: sortedPointsInSeason.value[dot.i].y, earned, table: props.table }
})
function earnedText({ y, since, hidden }: EarnedDay) {
  const amount = `${y >= 0 ? '+' : ''}${y.toLocaleString()}`
  const when = since ? `since ${shortDate(since)}` : 'that day'
  return `${amount} ${when}${hidden && showPaceGraph.value && !isApp.value ? ', bar left out' : ''}`
}
// In percent: the drawing is scaled to the page.
const readoutPlace = computed(() => ({
  right: `${((padding.value + 6) / width.value) * 100}%`,
  bottom: `${((svgHeight.value - height.value + padding.value + 6) / svgHeight.value) * 100}%`,
}))
</script>

<style scoped src="./GraphDrawing.css"></style>
