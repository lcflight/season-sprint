<template>
  <div class="rank-indicator">
    <div class="rank-header">
      <span class="rank-badge">{{ badge }}</span>
      <span class="rank-points">
        {{ currentPointsLabel }}
        <span v-if="readoutLabel" class="rank-readout">{{ readoutLabel }}</span>
      </span>
    </div>
    <div class="rank-progress">
      <div class="bar">
        <div
          class="fill"
          :class="{ achieved: goalAchieved }"
          :style="{ width: (goalAchieved ? 100 : progressPct) + '%' }"
        ></div>
      </div>
      <div class="labels" :class="{ 'labels-achieved': goalAchieved }">
        <span v-if="goalAchieved" class="goal-achieved">
          🎉 Goal reached<template v-if="goalLabel">: {{ goalLabel }}</template>
        </span>
        <template v-else>
          <span>{{ currentFloorLabel }}</span>
          <span v-if="nextTarget !== null">
            Next rank: {{ nextBadge }} at {{ nextTargetLabel }} • {{ toNextLabel }} more {{ unit }} needed
          </span>
          <span v-else>{{ unplaced ? 'Add your placement score to see it' : 'Max rank reached' }}</span>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// Generic rank indicator for reuse
// Props are formatted strings where appropriate to keep this component dumb
// about number formatting and units.
import { type PropType } from 'vue'

// eslint-disable-next-line no-undef
defineProps({
  badge: { type: String, default: '—' },
  currentPointsLabel: { type: String, default: '' },
  currentFloorLabel: { type: String, default: '' },
  nextTarget: { type: [Number, null], default: null },
  nextBadge: { type: String as PropType<string | null>, default: '' },
  nextTargetLabel: { type: String, default: '' },
  toNextLabel: { type: String, default: '' },
  unit: { type: String, default: 'WP' },
  unplaced: { type: Boolean, default: false }, // no score yet, so no rank
  progressPct: { type: Number, default: 0 },
  // When the player has reached their selected goal rank, the bar fills and a
  // celebratory label replaces the "distance to next rank" copy.
  goalAchieved: { type: Boolean, default: false },
  goalLabel: { type: String, default: '' },
  // Optional second line under the total, e.g. the in-game "In game: 1,200 / 4,000".
  readoutLabel: { type: String, default: '' },
})
</script>
