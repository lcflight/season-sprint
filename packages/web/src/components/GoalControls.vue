<template>
  <div class="quick-actions">
    <template v-if="Array.isArray(goalOptions) && goalOptions.length">
      <label>
        Goal rank
        <select :value="selectedGoalIndex" @change="onSelectChange">
          <!-- Only for before there is a goal: it can be changed, not removed. -->
          <option :value="-1" disabled>Select rank…</option>
          <option v-for="(opt, i) in reversedGoalOptions" :key="opt.badge || i" :value="opt.originalIndex">
            {{ opt.badge }} ({{ Number(opt.points).toLocaleString() }} {{ unit }})
          </option>
        </select>
      </label>
      <RankIndicator
        :badge="rankInfo.badge"
        :current-points-label="pointsLabel"
        :current-floor-label="floorLabel"
        :next-target="rankInfo.nextTarget"
        :next-badge="rankInfo.nextBadge"
        :next-target-label="nextTargetLabel"
        :to-next-label="toNextLabel"
        :unit="unit"
        :unplaced="!!rankInfo.unplaced"
        :progress-pct="progressPct"
        :goal-achieved="goalAchieved"
        :goal-label="goalLabel"
        :readout-label="readoutLabel"
      />
    </template>
    <template v-else>
      <label>
        Goal {{ unit.toLowerCase() }}
        <input :value="goalWinPoints" @input="onNumericInput" type="number" step="any" />
      </label>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue'
import RankIndicator from '@/components/RankIndicator.vue'
import type { RankInfo } from '@/composables/useRankInfo'
import type { Threshold } from '@/utils/types'

// eslint-disable-next-line no-undef
const props = defineProps({
  goalOptions: { type: Array as PropType<Threshold[]>, default: () => [] },
  selectedGoalIndex: { type: Number, default: -1 },
  goalWinPoints: { type: Number, default: 0 },
  rankInfo: {
    type: Object as PropType<RankInfo>,
    default: () => ({ badge: '—', currentFloor: 0, nextTarget: null, nextBadge: null }),
  },
  currentWinPoints: { type: Number, default: 0 },
  toNext: { type: Number, default: 0 },
  progressPct: { type: Number, default: 0 },
  unit: { type: String, default: 'WP' },
  // Season 12+ World Tour: also show the in-game "X / Y" for the current badge.
  fans: { type: Boolean, default: false },
})

// eslint-disable-next-line no-undef
const emit = defineEmits<{ 'select-goal': [index: number]; 'set-goal-win-points': [points: number] }>()

const onSelectChange = (e: Event) => {
  emit('select-goal', Number((e.target as HTMLSelectElement).value))
}

const onNumericInput = (e: Event) => {
  const val = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(val)) emit('set-goal-win-points', val)
}

const reversedGoalOptions = computed(() =>
  [...props.goalOptions].map((opt, i) => ({ ...opt, originalIndex: i })).reverse(),
)

// The selected goal rank (if any). Used to celebrate reaching the goal rather
// than silently rolling the progress bar over toward the next rank up.
const selectedGoal = computed(() => {
  const idx = Number(props.selectedGoalIndex)
  if (Array.isArray(props.goalOptions) && idx >= 0 && idx < props.goalOptions.length) {
    return props.goalOptions[idx]
  }
  return null
})

const goalAchieved = computed(() => {
  const goal = Number(selectedGoal.value?.points)
  return Number.isFinite(goal) && !props.rankInfo.unplaced && Number(props.currentWinPoints) >= goal
})

const goalLabel = computed(() => selectedGoal.value?.badge || '')

const pointsLabel = computed(
  () => `${props.currentWinPoints?.toLocaleString?.() || props.currentWinPoints} ${props.unit}`,
)
const floorLabel = computed(
  () => `${props.rankInfo.currentFloor?.toLocaleString?.() || props.rankInfo.currentFloor} ${props.unit}`,
)
const nextTargetLabel = computed(
  () => `${props.rankInfo.nextTarget?.toLocaleString?.() || props.rankInfo.nextTarget} ${props.unit}`,
)
// What the game shows: fans since entering this badge / fans the badge needs.
const readoutLabel = computed(() => {
  const { currentFloor, nextTarget } = props.rankInfo
  if (!props.fans || nextTarget === null || nextTarget === undefined) return ''
  const inRank = Math.max(0, Math.floor(Number(props.currentWinPoints) || 0) - currentFloor)
  return `In game: ${inRank.toLocaleString()} / ${(nextTarget - currentFloor).toLocaleString()}`
})
const toNextLabel = computed(() => `${props.toNext?.toLocaleString?.() || props.toNext}`)
</script>

<style scoped>
.quick-actions {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

@media (max-width: 480px) {
  .quick-actions {
    flex-direction: column;
    align-items: stretch;
  }
  .quick-actions label {
    width: 100%;
  }
  .quick-actions select,
  .quick-actions input {
    width: 100%;
  }
}
</style>
