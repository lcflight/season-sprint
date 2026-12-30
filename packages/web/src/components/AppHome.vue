<template>
  <section class="app-home">
    <div>
      <h1 v-if="readOnly || !goal" class="ah-number"
        >{{ fmt(plan.total) }} <small>{{ unit }}</small></h1
      >
      <h1 v-else-if="plan.reached" class="ah-number ah-reached">Goal reached</h1>
      <h1 v-else class="ah-number">{{ fmt(plan.perDay) }} <small>a day</small></h1>

      <p v-if="readOnly" class="ah-goal">Final total, {{ seasonName }}</p>
      <p v-else class="ah-goal">
        <template v-if="goal">{{ goalLead }}&nbsp;</template>
        <AppPicker
          :model-value="goal ? String(goalIndex) : ''"
          :options="goalChoices"
          label="Goal rank"
          placeholder="Choose a goal"
          @update:model-value="$emit('select-goal', Number($event))"
        >
          <strong>{{ goal ? goal.badge : 'Choose a goal for a daily target' }}</strong>
        </AppPicker>
      </p>

      <template v-if="!readOnly && goal && !plan.reached">
        <div class="ah-bar" aria-hidden="true"><div :style="{ width: todayPct + '%' }"></div></div>
        <p class="ah-row">
          <span>{{ plan.gained < 0 ? '' : '+' }}{{ fmt(plan.gained) }} today</span>
          <span>{{ plan.toGo > 0 ? `${fmt(plan.toGo)} to go` : 'Done for today' }}</span>
        </p>
      </template>
    </div>

    <div :style="{ '--tier': tierColor }">
      <p class="ah-row ah-badge">
        <strong>{{ rankInfo.badge }}</strong>
        <span>{{ readout }}</span>
      </p>
      <div class="ah-bar ah-badge-bar" aria-hidden="true"><div :style="{ width: progressPct + '%' }"></div></div>
    </div>

    <p v-if="paceLine" class="ah-pace">{{ paceLine }}</p>
  </section>
</template>

<script setup lang="ts">
// Top of the app layout's main screen, above the graph: the daily target,
// today's progress towards it, the current badge and where the pace leads.
import { computed, type PropType } from 'vue'
import AppPicker from '@/components/AppPicker.vue'
import { getRankSolidColor } from '@/utils/rankColors'
import type { RankInfo } from '@/composables/useRankInfo'
import type { DailyPlan } from '@/utils/dailyPlan'
import type { Threshold } from '@/utils/types'

// eslint-disable-next-line no-undef
const props = defineProps({
  plan: { type: Object as PropType<DailyPlan>, required: true },
  thresholds: { type: Array as PropType<Threshold[]>, default: () => [] },
  goalIndex: { type: Number, default: -1 },
  rankInfo: { type: Object as PropType<RankInfo>, required: true },
  progressPct: { type: Number, default: 0 },
  unit: { type: String, default: '' },
  seasonName: { type: String, default: '' },
  readOnly: { type: Boolean, default: false },
  // Fans seasons show "fans in this badge / fans it needs", as the game does.
  fans: { type: Boolean, default: false },
})
// eslint-disable-next-line no-undef
defineEmits<{ 'select-goal': [index: number] }>()

const fmt = (n: number) => (Number(n) || 0).toLocaleString()
const goal = computed(() => props.thresholds[props.goalIndex] || null)
const isTopGoal = computed(() => props.goalIndex === props.thresholds.length - 1)
const goalLead = computed(() => {
  if (!props.plan.reached) return `${props.unit} needed for`
  return isTopGoal.value ? 'You have the top rank,' : 'Next goal after'
})
const goalChoices = computed(() =>
  props.thresholds.map((t, i) => ({ value: String(i), label: `${t.badge} (${fmt(t.points)})` })).reverse(),
)
const todayPct = computed(() => Math.max(0, Math.min(100, (props.plan.gained / Math.max(1, props.plan.perDay)) * 100)))
const tierColor = computed(() => getRankSolidColor(props.rankInfo.badge))
const readout = computed(() => {
  const { currentFloor, nextTarget } = props.rankInfo
  if (props.rankInfo.unplaced) return 'Add your placement score'
  if (nextTarget === null) return 'Max rank'
  if (!props.fans) return `${fmt(props.plan.total)} / ${fmt(nextTarget)}`
  return `${fmt(props.plan.total - currentFloor)} / ${fmt(nextTarget - currentFloor)}`
})
const paceLine = computed(() => {
  const end = props.plan.projected
  if (props.readOnly || end === null || !goal.value || props.plan.reached) return ''
  const gap = Number(goal.value.points) - end
  if (gap === 0) return `On pace for ${goal.value.badge}`
  if (gap < 0) return `On pace for ${goal.value.badge}, ${fmt(-gap)} to spare`
  const finish = props.thresholds.filter((t) => Number(t.points) <= end).pop()
  return `On pace for ${finish ? finish.badge : 'no badge yet'}, ${fmt(gap)} short`
})
</script>

<style scoped>
.app-home {
  display: flex;
  flex-direction: column;
  gap: clamp(12px, 2.4vh, 24px);
  font-variant-numeric: tabular-nums;
}
.app-home p {
  margin: 0;
}
.ah-number {
  margin: 0;
  font-size: clamp(52px, 19vw, 76px);
  line-height: 0.95;
  font-weight: 800;
  letter-spacing: -0.04em;
  text-transform: none;
}
.ah-number small {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0;
}
.ah-reached {
  font-size: clamp(36px, 12vw, 48px);
}
.app-home .ah-goal {
  margin-top: 10px;
  font-size: 17px;
  color: color-mix(in oklab, var(--text) 85%, var(--muted));
}
.ah-goal strong {
  color: var(--text-strong);
}
.ah-bar {
  height: 14px;
  margin: 14px 0 8px;
  border-radius: 99px;
  background: color-mix(in oklab, var(--text) 13%, var(--bg));
  overflow: hidden;
}
.ah-bar > div {
  height: 100%;
  border-radius: inherit;
  background: var(--primary);
}
.ah-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-strong);
}
.ah-badge strong {
  font-size: 20px;
  font-weight: 800;
  color: var(--tier);
}
.ah-badge-bar {
  height: 8px;
  margin: 8px 0 0;
}
.ah-badge-bar > div {
  background: var(--tier);
}
.ah-pace {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-strong);
}
</style>
