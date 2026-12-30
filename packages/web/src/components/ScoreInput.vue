<template>
  <div class="score-input">
    <div class="si-fields">
      <template v-if="steps.length">
        <select
          :value="index"
          aria-label="Badge"
          :style="{ color: getRankSolidColor(step.badge) }"
          @change="index = Number(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="(s, i) in steps" :key="s.badge" :value="i">{{ s.badge }}</option>
        </select>
        <input
          v-model.number="value"
          type="number"
          min="0"
          :max="step.of ?? undefined"
          step="1"
          inputmode="numeric"
          required
          aria-label="Points in this badge"
        />
        <span v-if="step.of !== null" class="si-of">/ {{ step.of.toLocaleString() }}</span>
      </template>
      <input
        v-else
        v-model.number="plain"
        type="number"
        min="0"
        step="1"
        inputmode="numeric"
        required
        aria-label="Season total"
      />
    </div>
    <p v-if="error" class="si-error" role="alert">{{ error }}</p>
    <p v-else-if="steps.length && total !== null" class="si-hint"
      >= {{ total.toLocaleString() }} {{ table.unit }} this season</p
    >
    <p v-else-if="ranked" class="si-hint">{{ ranked.badge }}, {{ progressText(ranked) }}</p>
  </div>
</template>

<script setup lang="ts">
// Takes a score as the game shows it: the badge, then the first number of "X / Y".
// Gives the season total, or something isScore() refuses while it can't be used.
// Ranked shows the season total, and seasons without a rank table have no badges: those take the total.
import { computed, ref, watch, type PropType } from 'vue'
import { badgeFromScore, badgeSteps, progressText, scoreFromBadge, type ScoreTable } from '@/utils/badgeScore'
import { getRankSolidColor } from '@/utils/rankColors'
import { isScore, scoreError } from '@/utils/score'

// eslint-disable-next-line no-undef
const props = defineProps({
  modelValue: { type: [Number, String] as PropType<number | ''>, default: '' },
  table: { type: Object as PropType<ScoreTable>, default: () => ({}) },
})
// eslint-disable-next-line no-undef
const emit = defineEmits<{ 'update:modelValue': [score: number | ''] }>()

const steps = computed(() => (props.table.ranked ? [] : badgeSteps(props.table)))
const index = ref(0)
const value = ref<number | ''>('')
const step = computed(() => steps.value[index.value] ?? steps.value[0])
const total = computed(() => scoreFromBadge(index.value, value.value as number, props.table))

function read(score: number | '') {
  const at = steps.value.length && isScore(score) ? badgeFromScore(score as number, props.table) : null
  if (at) [index.value, value.value] = [at.index, at.value]
}
read(props.modelValue)
// Changed from outside, e.g. on another device: show that.
watch(
  () => props.modelValue,
  (score) => score !== (total.value ?? '') && read(score),
)
watch([index, value], () => emit('update:modelValue', total.value ?? ''))

const plain = computed({ get: () => props.modelValue, set: (v) => emit('update:modelValue', v) })

const ranked = computed(() =>
  props.table.ranked && isScore(props.modelValue) ? badgeFromScore(props.modelValue as number, props.table) : null,
)

const error = computed(() => {
  if (!steps.value.length) return scoreError(props.modelValue)
  if (value.value === '' || total.value !== null) return ''
  const { badge, of } = step.value
  const last = index.value === steps.value.length - 1
  if (last && of !== null) return `${badge} is the top badge: enter ${of.toLocaleString()}.`
  if (of !== null && value.value > of) return `${badge} only goes up to ${of.toLocaleString()}. Pick a higher badge?`
  return scoreError(value.value)
})
</script>

<style scoped>
.score-input {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.si-fields {
  display: flex;
  align-items: center;
  gap: 8px;
}
.si-fields > * {
  box-sizing: border-box;
  min-width: 0;
}
.si-fields select {
  flex: 1 1 8em;
}
.si-fields input {
  flex: 1 1 6em;
  width: 6em;
}
.si-of {
  flex: none;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.si-hint,
.si-error {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.si-error {
  color: var(--danger, #e5484d);
}
</style>
