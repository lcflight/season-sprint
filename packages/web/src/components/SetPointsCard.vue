<template>
  <!-- novalidate: the hints below say what is wrong. -->
  <form class="custom-point" novalidate @submit.prevent="submit">
    <div class="cp-header">{{ title }}</div>
    <div class="cp-row">
      <label class="toggle-row">
        <input type="checkbox" v-model="useCustomDate" />
        <span class="toggle-text">Use custom date</span>
      </label>
    </div>
    <div class="cp-row" v-if="useCustomDate">
      <input type="date" v-model="customDate" :min="minDate" :max="today" aria-label="Date" />
    </div>
    <p v-if="dateError" class="cp-hint cp-error" role="alert">{{ dateError }}</p>
    <!-- Fans (Season 12+ World Tour): the badge first, then the first number of
         the game's "X / Y". The badge says what Y is. -->
    <template v-if="fans">
      <div class="cp-row cp-badge">
        <button type="button" aria-label="Lower badge" :disabled="badge <= 0" @click="picked = badge - 1">‹</button>
        <select
          v-model="badge"
          aria-label="Your current badge"
          :style="{ color: getRankSolidColor(fansBadgeName(badge)) }"
        >
          <option v-for="n in FANS_BADGES + 1" :key="n" :value="n - 1">{{ fansBadgeName(n - 1) }}</option>
        </select>
        <button type="button" aria-label="Higher badge" :disabled="badge >= FANS_BADGES" @click="picked = badge + 1"
          >›</button
        >
      </div>
      <div class="cp-row">
        <input
          type="number"
          min="0"
          :max="needed"
          step="1"
          inputmode="numeric"
          v-model.number="fansInRank"
          :placeholder="String(badge === saved.badge ? saved.inRank : 0)"
          aria-label="Fans in this badge"
        />
        <span class="cp-slash">/ {{ needed.toLocaleString() }}</span>
      </div>
    </template>
    <div class="cp-row" v-else>
      <input
        type="number"
        min="0"
        step="1"
        inputmode="numeric"
        v-model.number="customY"
        :placeholder="total ? String(total) : 'points'"
        aria-label="Season total"
      />
    </div>
    <p
      class="cp-hint"
      :class="{ 'cp-error': (fans ? fansInRank : customY) !== '' && value === null }"
      aria-live="polite"
      >{{ fans ? hint : scoreError(customY) }}</p
    >
    <div class="cp-row">
      <button
        type="submit"
        class="btn-primary"
        :disabled="value === null || (useCustomDate && (!customDate || !!dateError))"
      >
        {{ useCustomDate ? 'Add' : 'Add for today' }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FANS_BADGES, fansBadgeName, fansReadoutFromTotal, fansRequired, fansTotalFromReadout } from '@/utils/fans'
import { getRankSolidColor } from '@/utils/rankColors'
import { dayError, isScore, scoreError } from '@/utils/score'
import { useToday } from '@/composables/useToday'

// eslint-disable-next-line no-undef
const props = defineProps({
  title: { type: String, default: 'Set points' },
  // Season 12+ World Tour: take the badge and fans in it, store the season total.
  fans: { type: Boolean, default: false },
  total: { type: Number, default: 0 }, // saved season total
  minDate: { type: String, default: '' }, // the season's first day
})

// eslint-disable-next-line no-undef
const emit = defineEmits<{ 'add-at-date': [score: { date: string; y: number }]; 'add-today': [score: { y: number }] }>()

const useCustomDate = ref(false)
const today = useToday()
const customDate = ref(today.value)
// Unless the user has it open or picked another.
watch(today, (now, before) => {
  if (!useCustomDate.value && customDate.value === before) customDate.value = now
})
const dateError = computed(() => (useCustomDate.value ? dayError(customDate.value, props.minDate, today.value) : ''))
const customY = ref<number | ''>('')
const fansInRank = ref<number | ''>('')

// Starts on the saved badge and follows it until the user picks another.
const saved = computed(() => fansReadoutFromTotal(props.total))
const picked = ref<number | null>(null)
const badge = computed({
  get: () => picked.value ?? saved.value.badge,
  set: (n: number) => (picked.value = n),
})
const needed = computed(() => fansRequired(badge.value))
const fansTotal = computed(() =>
  fansInRank.value === '' ? null : fansTotalFromReadout(fansInRank.value, needed.value, badge.value),
)
const hint = computed(() => {
  const name = fansBadgeName(badge.value)
  const need = needed.value.toLocaleString()
  if (fansInRank.value === '') return 'Pick your badge, then type the first number from the World Tour panel.'
  if (fansTotal.value === null) {
    if (badge.value === FANS_BADGES) return `${name} is the top badge: enter ${need}.`
    return fansInRank.value > needed.value
      ? `${name} only needs ${need}. Ranked up? Pick your new badge.`
      : 'Enter a whole number, 0 or more.'
  }
  // Fans never go down, so a lower total nearly always means a new badge.
  if (!useCustomDate.value && fansTotal.value < props.total)
    return "That's below your saved total. Ranked up? Pick your new badge."
  return `= ${fansTotal.value.toLocaleString()} fans this season`
})

// The season total to save, or null when the input isn't usable yet.
const value = computed(() => {
  if (props.fans) return fansTotal.value
  return isScore(customY.value) ? (customY.value as number) : null
})

function submit() {
  if (value.value === null) return
  if (useCustomDate.value) {
    if (!customDate.value || dateError.value) return
    emit('add-at-date', { date: customDate.value, y: value.value })
  } else {
    emit('add-today', { y: value.value })
  }
  fansInRank.value = ''
  customY.value = ''
  picked.value = null
}
</script>

<style scoped>
.custom-point {
  border: 1px solid color-mix(in oklab, var(--primary) 18%, var(--surface));
  border-radius: 12px;
  padding: 12px;
  background: color-mix(in oklab, var(--surface) 90%, #000);
}
.cp-header {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  font-weight: 900;
  margin-bottom: 6px;
}
.cp-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
  flex-wrap: wrap;
}
.cp-row input[type='date'],
.cp-row input[type='number'],
.cp-row select {
  flex: 1 1 110px;
  min-width: 0;
}
.cp-badge {
  flex-wrap: nowrap;
}
.cp-badge select {
  font-weight: 800;
  text-align: center;
}
.cp-badge option {
  color: var(--text);
}
.cp-badge button {
  flex: none;
  width: 36px;
  height: 36px;
  padding: 0;
  font-size: 20px;
}
.cp-slash {
  color: var(--muted);
  font-weight: 800;
}
.cp-hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.4;
}
.cp-hint.cp-error {
  color: var(--danger, #e5484d);
}
.cp-row .btn-primary {
  height: 32px;
  padding: 6px 10px;
  line-height: 1;
}

@media (max-width: 480px) {
  .cp-row .btn-primary {
    height: 44px;
    flex: 1 1 100%;
  }
}
</style>
