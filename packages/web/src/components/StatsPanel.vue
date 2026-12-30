<template>
  <div class="stats">
    <div class="stat stat-zero">
      <div class="stat-label">Required/day ({{ fromPlacement ? 'placement' : 'zero' }} → goal)</div>
      <div class="sample-row" aria-hidden="true">
        <span class="sample-line sample-zero"></span>
      </div>
      <div class="stat-value">{{ fmt(Math.ceil(requiredPerDayZero)) }}</div>
    </div>
    <div class="stat stat-from-last" :class="{ active: isFromLastDefined }">
      <div class="stat-label">Required/day (today → goal)</div>
      <div class="sample-row" aria-hidden="true">
        <span class="sample-line sample-from-last" :class="{ inactive: !isFromLastDefined }"></span>
      </div>
      <div class="stat-value">
        <template v-if="plan.reached">Goal reached</template>
        <template v-else-if="plan.over">—</template>
        <template v-else>{{ fmt(plan.perDay) }}</template>
      </div>
      <div v-if="plan.gained && !plan.reached" class="stat-note">
        {{ plan.toGo > 0 ? `${fmt(plan.toGo)} to go today` : 'Done for today' }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { type PropType } from 'vue'
import type { DailyPlan } from '@/utils/dailyPlan'

// eslint-disable-next-line no-undef
defineProps({
  requiredPerDayZero: { type: Number, required: true },
  plan: { type: Object as PropType<DailyPlan>, required: true },
  fromPlacement: { type: Boolean, default: false }, // Ranked: that's where counting starts
  // Whether the graph has the line from the last score to the goal, sampled here.
  isFromLastDefined: { type: Boolean, required: true },
})
const fmt = (n: number) => n.toLocaleString()
</script>

<style scoped>
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  margin: 8px 0 12px;
}

.stat {
  position: relative;
  border: none;
  border-radius: 10px;
  padding: 12px;
  background: color-mix(in oklab, var(--surface) 85%, black);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
}

/* Secondary dashed outlines to visually match projection lines */
.stat-zero::after,
.stat-from-last::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}

/* Zero → goal matches .proj but toned down */
.stat-zero::after {
  border: 1.5px dashed color-mix(in oklab, var(--primary) 28%, var(--surface));
  opacity: 0.7;
}

/* Last → goal matches .proj-from-last but toned down */
.stat-from-last::after {
  border: 1.5px dashed color-mix(in oklab, var(--success) 55%, var(--surface));
  opacity: 0.7;
}
.stat-from-last:not(.active)::after {
  opacity: 0.35;
}

.stat-label {
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 4px;
}

.stat-value {
  font-size: 24px;
  font-weight: 800;
  color: var(--text-strong);
  text-shadow: 0 0 20px color-mix(in oklab, var(--primary) 35%, transparent);
}
.stat-note {
  margin-top: 4px;
  font-size: 12px;
  color: var(--muted);
}
.sample-row {
  margin: 6px 0 4px;
}
.sample-line {
  display: block;
  width: 100%;
  height: 0;
  border-top-style: dashed;
  border-top-width: 3px; /* match graph line thickness more closely */
  border-radius: 999px;
  opacity: 0.8;
}
.sample-zero {
  border-top-color: color-mix(in oklab, var(--primary) 45%, #9ca3af); /* same as .proj */
}
.sample-from-last {
  border-top-color: var(--success); /* same as .proj-from-last */
}
.sample-from-last.inactive {
  opacity: 0.4;
}

@media (max-width: 480px) {
  .stats {
    grid-template-columns: 1fr 1fr;
  }
  .stat {
    padding: 8px;
  }
  .stat-label {
    font-size: 11px;
  }
  .stat-value {
    font-size: 20px;
  }
}
</style>
