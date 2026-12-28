<template>
  <section class="app-points" aria-labelledby="app-points-title">
    <h2 id="app-points-title" class="app-group-title">Records</h2>
    <p v-if="!points.length" class="ap-empty">No records yet. Points you add show up here.</p>
    <ul v-else class="ap-list">
      <li v-for="pt in sortedPointsReverse" :key="pt.date">
        <form v-if="editing === pt.date" class="ap-edit" @submit.prevent="save(pt)">
          <div class="ap-fields">
            <input v-model="editDate" type="date" required aria-label="Date" />
            <input
              v-model.number="editY"
              type="number"
              min="0"
              step="1"
              inputmode="numeric"
              required
              aria-label="Season total"
            />
          </div>
          <p v-if="scoreError(editY)" class="ap-error" role="alert">{{ scoreError(editY) }}</p>
          <div class="ap-fields">
            <button type="submit" class="btn-primary" :disabled="!canSave">Save</button>
            <button type="button" class="btn-ghost" @click="editing = ''">Cancel</button>
            <button type="button" class="btn-danger" @click="remove(pt)">Delete</button>
          </div>
          <template v-if="hiddenDays.has(pt.date)">
            <button type="button" class="btn-ghost" @click="toggleBar(pt.date)">
              {{ hiddenDays.get(pt.date) ? 'Show in points per day' : 'Leave out of points per day' }}
            </button>
            <p class="ap-hint">For the points-per-day graph on a computer. The score itself stays.</p>
            <p v-if="barError" class="ap-error" role="alert">{{ barError }}</p>
          </template>
        </form>
        <button v-else type="button" class="ap-row" :disabled="readOnly" @click="open(pt)">
          <span>{{ label(pt.date) }}</span>
          <span class="ap-value">{{ Number(pt.y).toLocaleString() }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup>
// The Log tab's record list: tap a row to edit or delete it. The browser layout
// uses PointsModal; both emit the same events.
import { computed, ref, watch } from 'vue'
import { isValidDateStr } from '@/utils/date'
import { isScore, scoreError } from '@/utils/score'

// eslint-disable-next-line no-undef
const props = defineProps({
  points: { type: Array, required: true },
  sortedPointsReverse: { type: Array, required: true },
  readOnly: { type: Boolean, default: false },
  // The viewed season's days and what they earned (buildEarnedDays): these have a bar.
  earnedDays: { type: Array, default: () => [] },
  barError: { type: String, default: '' },
})
// eslint-disable-next-line no-undef
const emit = defineEmits(['save-edit', 'remove-point', 'set-bar'])

const hiddenDays = computed(() => new Map(props.earnedDays.filter((d) => d.y).map((d) => [d.date, d.hidden])))
const toggleBar = (date) => emit('set-bar', { date, bar: hiddenDays.value.get(date) ? 'shown' : 'hidden' })

const editing = ref('')
const editDate = ref('')
const editY = ref(0)
const canSave = computed(() => isValidDateStr(editDate.value) && isScore(editY.value))

// Another device can change this score while the form is open. Follow it, unless
// another number was typed here, and close the form if the score is gone.
watch(
  () => props.points.find((p) => p.date === editing.value)?.y,
  (y, before) => {
    if (y === undefined) editing.value = ''
    else if (editY.value === before) editY.value = y
  },
)

// Dates are plain YYYY-MM-DD days, so format them in UTC to avoid shifting a day.
const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
function label(date) {
  const d = new Date(`${date}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? date : dayFormat.format(d)
}

const indexOf = (pt) => props.points.findIndex((p) => p.date === pt.date && p.y === pt.y)

function open(pt) {
  editing.value = pt.date
  editDate.value = pt.date
  editY.value = pt.y
}
function save(pt) {
  if (!canSave.value) return
  emit('save-edit', { index: indexOf(pt), date: editDate.value, y: editY.value })
  editing.value = ''
}
function remove(pt) {
  emit('remove-point', indexOf(pt))
  editing.value = ''
}
</script>

<style scoped>
.ap-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-radius: 14px;
  background: var(--surface);
  overflow: hidden;
}
.ap-list li + li {
  border-top: 1px solid color-mix(in oklab, var(--text) 9%, var(--surface));
}
.ap-row {
  width: 100%;
  min-height: 48px;
  justify-content: space-between;
  padding: 0 14px;
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--text);
  font-size: 16px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
}
.ap-row:disabled {
  opacity: 1;
}
.ap-value {
  color: var(--text-strong);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.ap-edit {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 12px 14px;
}
.ap-fields {
  display: flex;
  gap: 8px;
}
.ap-fields > * {
  box-sizing: border-box;
  width: 0;
  padding-inline: 8px;
  flex: 1 1 0;
  min-width: 0;
}
.ap-error {
  margin: 0;
  font-size: 14px;
  color: var(--danger, #e5484d);
}
.ap-hint {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.ap-empty {
  margin: 0;
  padding: 14px;
  border-radius: 14px;
  background: var(--surface);
  color: var(--muted);
}
</style>
