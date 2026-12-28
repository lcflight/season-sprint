<template>
  <div class="modal-backdrop" @click.self="$emit('close')">
    <div
      ref="dialog"
      class="modal add-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Add your score"
      tabindex="-1"
      @keydown="onKey"
    >
      <label class="as-date">
        Saving for
        <input v-model="date" type="date" :min="minDate" :max="today" />
      </label>

      <div v-if="fans" class="as-badge">
        <button type="button" aria-label="Lower badge" :disabled="!badge" @click="badge--">‹</button>
        <strong v-if="totalKnown" :style="{ color: getRankSolidColor(badgeName) }">{{ badgeName }}</strong>
        <!-- Without the saved total any badge is as likely: pick it from a list. -->
        <span v-else>
          <AppPicker
            :model-value="badge === null ? '' : String(badge)"
            :options="badgeChoices"
            label="Your current badge"
            placeholder="Choose your badge"
            @update:model-value="badge = Number($event)"
          >
            <strong :style="badge === null ? null : { color: getRankSolidColor(badgeName) }">{{
              badge === null ? 'Choose your badge' : badgeName
            }}</strong>
          </AppPicker>
        </span>
        <button
          type="button"
          aria-label="Higher badge"
          :disabled="badge === null || badge >= FANS_BADGES"
          @click="badge++"
          >›</button
        >
      </div>

      <p class="as-entry" aria-live="polite">
        <span :class="{ 'is-hint': entry === '' }">{{ entry === '' ? hint : fmt(entry) }}</span>
        <small v-if="fans && badge !== null">&nbsp;/ {{ fmt(needed) }}</small>
        <small v-else>&nbsp;{{ unit }}</small>
      </p>
      <p class="as-note">{{ note }}</p>

      <div class="as-keys">
        <button v-for="k in 9" :key="k" type="button" @click="press(String(k))">{{ k }}</button>
        <span></span>
        <button type="button" @click="press('0')">0</button>
        <button type="button" class="as-del" aria-label="Delete digit" @click="erase">
          <svg
            viewBox="0 0 24 24"
            width="28"
            height="28"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M9 5h11v14H9l-6-7zM12.5 9.5l4 5M16.5 9.5l-4 5" />
          </svg>
        </button>
      </div>
      <button type="button" class="btn-primary as-save" :disabled="!canSave" @click="save">Save</button>
    </div>
  </div>
</template>

<script setup>
// Number pad for logging a score. On fans seasons the current badge is already
// known, so only the first number of the game's "X / Y" has to be typed.
import { computed, onMounted, ref } from 'vue'
import AppPicker from '@/components/AppPicker.vue'
import { FANS_BADGES, fansBadgeName, fansReadoutFromTotal, fansRequired, fansTotalFromReadout } from '@/utils/fans'
import { getRankSolidColor } from '@/utils/rankColors'
import { dayError } from '@/utils/score'

// eslint-disable-next-line no-undef
const props = defineProps({
  fans: { type: Boolean, default: false },
  unit: { type: String, default: '' },
  total: { type: Number, default: 0 }, // saved season total
  // False while the saved scores aren't in, e.g. offline: `total` means nothing then.
  totalKnown: { type: Boolean, default: true },
  startOfToday: { type: Number, default: 0 },
  today: { type: String, required: true }, // YYYY-MM-DD
  minDate: { type: String, default: '' },
})
// eslint-disable-next-line no-undef
const emit = defineEmits(['save', 'close'])

const fmt = (n) => Number(n).toLocaleString()
const date = ref(props.today)
// Follows the saved badge until the user picks another; null if there's none to go by.
const saved = computed(() => (props.totalKnown ? fansReadoutFromTotal(props.total) : { badge: null, inRank: 0 }))
const picked = ref(null)
const badge = computed({
  get: () => picked.value ?? saved.value.badge,
  set: (n) => (picked.value = n),
})
const badgeChoices = Array.from({ length: FANS_BADGES + 1 }, (_, n) => ({
  value: String(n),
  label: fansBadgeName(n),
})).reverse()
const entry = ref('')
const dialog = ref(null)

const badgeName = computed(() => fansBadgeName(badge.value))
const needed = computed(() => fansRequired(badge.value))
const hint = computed(() =>
  props.fans ? fmt(badge.value === saved.value.badge ? saved.value.inRank : 0) : fmt(props.total),
)

const total = computed(() => {
  if (entry.value === '') return null
  if (!props.fans) return Number(entry.value)
  if (badge.value === null) return null
  return fansTotalFromReadout(Number(entry.value), needed.value, badge.value)
})
const dateError = computed(() => dayError(date.value, props.minDate, props.today))
const canSave = computed(() => total.value !== null && !!date.value && !dateError.value)
const note = computed(() => {
  if (dateError.value) return dateError.value
  if (props.fans && badge.value === null) return "Your saved scores haven't loaded yet. Choose your badge first."
  if (entry.value === '')
    return props.fans ? 'Type the first number from the World Tour panel.' : 'Type your current total.'
  if (total.value === null && badge.value === FANS_BADGES)
    return `${badgeName.value} is the top badge: enter ${fmt(needed.value)}.`
  if (total.value === null) return `${badgeName.value} only needs ${fmt(needed.value)}. Ranked up? Tap ›`
  if (date.value !== props.today || !props.totalKnown) return `= ${fmt(total.value)} ${props.unit} this season`
  const gain = total.value - props.startOfToday
  // Fans never go down, so a lower total nearly always means a new badge.
  if (props.fans && gain < 0) return "That's below yesterday's total. Ranked up? Tap ›"
  return `= ${fmt(total.value)} this season, ${gain < 0 ? '' : '+'}${fmt(gain)} today`
})

function press(d) {
  if (entry.value.length < 6) entry.value = (entry.value + d).replace(/^0+(?=\d)/, '')
}
function erase() {
  entry.value = entry.value.slice(0, -1)
}
function save() {
  if (canSave.value) emit('save', { date: date.value, y: total.value })
}
function onKey(e) {
  if (e.key === 'Escape') return emit('close')
  if (e.target?.tagName === 'INPUT') return
  if (/^\d$/.test(e.key)) press(e.key)
  else if (e.key === 'Backspace') erase()
}
onMounted(() => dialog.value?.focus())
</script>

<style scoped>
.add-sheet {
  gap: 10px;
  padding: 14px 16px calc(16px + env(safe-area-inset-bottom));
  overflow-y: auto;
  outline: none;
}
.add-sheet p {
  margin: 0;
  text-align: center;
}
.as-date {
  justify-content: center;
  font-size: 15px;
}
.as-date input {
  width: auto;
  border: 0;
  background: none;
  color: var(--text-strong);
  font-weight: 700;
  color-scheme: dark;
}
.as-badge {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 52px;
  align-items: center;
  text-align: center;
  font-size: 18px;
}
.as-badge button {
  font-size: 24px;
}
.as-entry {
  font-variant-numeric: tabular-nums;
  line-height: 1.05;
}
.as-entry span {
  font-size: 48px;
  font-weight: 800;
  color: var(--text-strong);
}
.as-entry .is-hint {
  color: color-mix(in oklab, var(--muted) 75%, var(--surface));
}
.as-entry small {
  font-size: 22px;
  font-weight: 600;
  color: var(--muted);
}
.as-note {
  min-height: 1.4em;
  font-size: 14px;
  line-height: 1.4;
}
.as-keys {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.as-keys button,
.as-badge button {
  min-height: 48px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: color-mix(in oklab, var(--text) 10%, var(--surface));
}
.as-keys button {
  font-size: 23px;
  font-weight: 600;
}
.as-keys .as-del {
  background: none;
}
.as-save {
  min-height: 54px;
  border-radius: 14px;
  box-shadow: none;
  font-size: 18px;
  letter-spacing: 0;
  text-transform: none;
}
/* A phone on its side: entry on the left, keys on the right. */
@media (max-height: 500px) and (orientation: landscape) {
  .add-sheet {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 24px;
    align-items: center;
  }
  .add-sheet > * {
    grid-column: 1;
  }
  .add-sheet .as-keys {
    grid-area: 1 / 2 / span 5;
  }
}
</style>
