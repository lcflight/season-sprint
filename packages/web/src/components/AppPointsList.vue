<template>
  <section class="app-points" aria-labelledby="app-points-title">
    <h2 id="app-points-title" class="app-group-title">{{ title }}</h2>
    <p v-if="readOnly" class="ap-hint">This season has ended, so its scores can't be changed.</p>
    <p v-if="!sortedPointsReverse.length" class="ap-empty">No records yet. Points you add show up here.</p>
    <ul v-else class="ap-list">
      <li v-for="pt in sortedPointsReverse" :key="pt.date">
        <form v-if="editing === pt.date" class="ap-edit" @submit.prevent="save(pt)">
          <div class="ap-fields">
            <input v-model="editDate" type="date" :min="minDate" :max="today" required aria-label="Date" />
          </div>
          <ScoreInput v-model="editY" :table="table" />
          <p v-if="dateError" class="ap-error" role="alert">{{ dateError }}</p>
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
          <span>{{ dayLabel(pt.date) }}</span>
          <ScoreText class="ap-value" :y="pt.y" :table="table" />
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
// The Log tab's record list: tap a row to edit or delete it. The browser layout
// uses PointsModal; both emit the same events.
import { computed, ref, watch, type PropType } from 'vue'
import { dayLabel, isValidDateStr } from '@/utils/date'
import { dayError, isScore } from '@/utils/score'
import ScoreInput from '@/components/ScoreInput.vue'
import ScoreText from '@/components/ScoreText.vue'
import type { ScoreTable } from '@/utils/badgeScore'
import type { EarnedDay } from '@/utils/chart'
import type { Point } from '@/utils/types'
import type { BarChoice } from '@season-sprint/shared'

// eslint-disable-next-line no-undef
const props = defineProps({
  points: { type: Array as PropType<Point[]>, required: true }, // all of them: events give a score's place in here
  sortedPointsReverse: { type: Array as PropType<Point[]>, required: true }, // the ones to list, newest first
  // The listed season's ranks (see utils/badgeScore), and the days a score can be saved on.
  table: { type: Object as PropType<ScoreTable>, default: () => ({}) },
  minDate: { type: String, default: '' },
  today: { type: String, default: '' },
  title: { type: String, default: 'Records' },
  readOnly: { type: Boolean, default: false }, // a past season
  // The viewed season's days and what they earned (buildEarnedDays): these have a bar.
  earnedDays: { type: Array as PropType<EarnedDay[]>, default: () => [] },
  barError: { type: String, default: '' },
})
// eslint-disable-next-line no-undef
const emit = defineEmits<{
  'save-edit': [edit: { index: number; date: string; y: number }]
  'remove-point': [index: number]
  'set-bar': [choice: { date: string; bar: BarChoice }]
}>()

const hiddenDays = computed(() => new Map(props.earnedDays.filter((d) => d.y).map((d) => [d.date, d.hidden])))
const toggleBar = (date: string) => emit('set-bar', { date, bar: hiddenDays.value.get(date) ? 'shown' : 'hidden' })

const editing = ref('')
const editDate = ref('')
const editY = ref(0)
// A score that's already on such a day can stay there.
const dateError = computed(() =>
  editDate.value === editing.value ? '' : dayError(editDate.value, props.minDate, props.today),
)
const canSave = computed(() => isValidDateStr(editDate.value) && !dateError.value && isScore(editY.value))
// A past season is listed now: nothing here can be saved.
watch(
  () => props.readOnly,
  () => (editing.value = ''),
)

// Another device can change this score while the form is open. Follow it, unless
// another number was typed here, and close the form if the score is gone.
watch(
  () => props.points.find((p) => p.date === editing.value)?.y,
  (y, before) => {
    if (y === undefined) editing.value = ''
    else if (editY.value === before) editY.value = y
  },
)

const indexOf = (pt: Point) => props.points.findIndex((p) => p.date === pt.date && p.y === pt.y)

function open(pt: Point) {
  editing.value = pt.date
  editDate.value = pt.date
  editY.value = pt.y
}
function save(pt: Point) {
  if (!canSave.value) return
  emit('save-edit', { index: indexOf(pt), date: editDate.value, y: editY.value })
  editing.value = ''
}
function remove(pt: Point) {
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
  gap: 12px;
  padding: 6px 14px;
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
.ap-row > :first-child {
  flex: none;
}
.ap-value {
  justify-content: flex-end;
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
  margin: 0 0 6px;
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
