<template>
  <span class="score-text">
    <template v-if="at">
      <strong :style="{ color: getRankSolidColor(at.badge) }">{{ at.badge }}</strong>
      <span class="st-value">{{ progressText(at) }}</span>
    </template>
    <span v-else class="st-value">{{ Number(y).toLocaleString() }} {{ table.unit }}</span>
  </span>
</template>

<script setup lang="ts">
// A score as the game shows it: "Gold 3  9,000 / 22,000".
import { computed, type PropType } from 'vue'
import { badgeFromScore, progressText, type ScoreTable } from '@/utils/badgeScore'
import { getRankSolidColor } from '@/utils/rankColors'

// eslint-disable-next-line no-undef
const props = defineProps({
  y: { type: Number, required: true },
  table: { type: Object as PropType<ScoreTable>, default: () => ({}) },
})
const at = computed(() => badgeFromScore(props.y, props.table))
</script>

<style scoped>
.score-text {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
}
.st-value {
  color: var(--text-strong);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
</style>
