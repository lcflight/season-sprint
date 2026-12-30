<template>
  <ModalDialog aria-labelledby="points-title" @close="$emit('close')">
    <header class="modal-header">
      <h3 id="points-title">Points</h3>
      <label v-if="seasonOptions.length > 1" class="season-pick">
        Season
        <select
          :value="season"
          aria-label="Season"
          @change="$emit('update:season', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="o in seasonOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
    </header>
    <section class="modal-body">
      <p v-if="barError" class="edit-error" role="alert">{{ barError }}</p>
      <p v-if="readOnly" class="muted">This season has ended, so its scores can't be changed.</p>
      <p v-if="!sortedPointsReverse.length" class="muted">No points yet.</p>
      <ul class="points-ul" v-else>
        <li v-for="pt in sortedPointsReverse" :key="pt.date">
          <template v-if="editing === pt.date">
            <div class="edit-row">
              <label>
                date
                <input v-model="editDate" type="date" :min="minDate" :max="today" required />
              </label>
              <ScoreInput v-model="editY" :table="table" />
            </div>
            <div class="row-actions">
              <button class="btn-primary" @click="onSaveEdit" :disabled="!canSaveEdit"> save </button>
              <button class="btn-ghost" @click="cancelEdit">cancel</button>
            </div>
            <p v-if="dateError" class="edit-error" role="alert">{{ dateError }}</p>
          </template>
          <template v-else>
            <span class="score">
              <span class="muted">{{ dayLabel(pt.date) }}</span>
              <ScoreText :y="pt.y" :table="table" />
              <span v-if="hiddenDays.get(pt.date)" class="muted">◇ not in points per day</span>
            </span>
            <div class="row-actions">
              <button
                v-if="hiddenDays.has(pt.date)"
                class="btn-ghost"
                title="Whether this day is drawn in the points-per-day graph. The score itself stays."
                @click="toggleBar(pt.date)"
              >
                {{ hiddenDays.get(pt.date) ? 'show bar' : 'hide bar' }}
              </button>
              <template v-if="!readOnly">
                <button class="btn-primary" @click="openEdit(getOriginalIndex(pt))"> edit </button>
                <button class="btn-ghost" @click="$emit('remove-point', getOriginalIndex(pt))"> remove </button>
              </template>
            </div>
          </template>
        </li>
      </ul>
    </section>
    <footer class="modal-footer">
      <button @click="$emit('close')">Close</button>
    </footer>
  </ModalDialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, type PropType } from 'vue'
import ModalDialog from '@/components/modals/ModalDialog.vue'
import { dayLabel, isValidDateStr } from '@/utils/date'
import { dayError, isScore } from '@/utils/score'
import ScoreInput from '@/components/ScoreInput.vue'
import ScoreText from '@/components/ScoreText.vue'
import type { ScoreTable } from '@/utils/badgeScore'
import type { EarnedDay } from '@/utils/chart'
import type { PickerOption, Point } from '@/utils/types'
import type { BarChoice } from '@season-sprint/shared'

// eslint-disable-next-line no-undef
const props = defineProps({
  points: { type: Array as PropType<Point[]>, required: true }, // all of them: events give a score's place in here
  sortedPointsReverse: { type: Array as PropType<Point[]>, required: true }, // the ones to list, newest first
  // The listed season's ranks (see utils/badgeScore), and the days a score can be saved on.
  table: { type: Object as PropType<ScoreTable>, default: () => ({}) },
  minDate: { type: String, default: '' },
  today: { type: String, default: '' },
  // What can be listed, and what is.
  seasonOptions: { type: Array as PropType<PickerOption[]>, default: () => [] },
  season: { type: String, default: '' },
  // A past season: edit and remove are hidden.
  readOnly: { type: Boolean, default: false },
  // The viewed season's days and what they earned (buildEarnedDays): these have a bar.
  earnedDays: { type: Array as PropType<EarnedDay[]>, default: () => [] },
  barError: { type: String, default: '' },
})

// eslint-disable-next-line no-undef
const emit = defineEmits<{
  close: []
  'update:season': [key: string]
  'save-edit': [edit: { index: number; date: string; y: number }]
  'remove-point': [index: number]
  'set-bar': [choice: { date: string; bar: BarChoice }]
}>()

const hiddenDays = computed(() => new Map(props.earnedDays.filter((d) => d.y).map((d) => [d.date, d.hidden])))
const toggleBar = (date: string) => emit('set-bar', { date, bar: hiddenDays.value.get(date) ? 'shown' : 'hidden' })

// The date of the score being edited: its place in the list can change meanwhile.
const editing = ref('')
const editDate = ref('')
const editY = ref(0)

// A score that's already on such a day can stay there.
const dateError = computed(() =>
  editDate.value === editing.value ? '' : dayError(editDate.value, props.minDate, props.today),
)
const canSaveEdit = computed(() => isValidDateStr(editDate.value) && !dateError.value && isScore(editY.value))
// Another season is listed now: its rows and ranks aren't the ones being edited.
watch([() => props.season, () => props.readOnly], () => (editing.value = ''))

// Another device can change this score while the form is open. Follow it, unless
// another number was typed here, and close the form if the score is gone.
watch(
  () => props.points.find((p) => p.date === editing.value)?.y,
  (y, before) => {
    if (y === undefined) editing.value = ''
    else if (editY.value === before) editY.value = y
  },
)

function getOriginalIndex(point: Point) {
  return props.points.findIndex((p) => p.date === point.date && p.y === point.y)
}

function openEdit(index: number) {
  const p = props.points[index]
  editing.value = p.date
  editDate.value = p.date
  editY.value = p.y
}

function onSaveEdit() {
  if (!canSaveEdit.value) return
  const index = props.points.findIndex((p) => p.date === editing.value)
  if (index !== -1) emit('save-edit', { index, date: editDate.value, y: editY.value })
  editing.value = ''
}

function cancelEdit() {
  editing.value = ''
}
</script>

<style scoped>
.modal-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.season-pick {
  display: flex;
  align-items: center;
  gap: 8px;
}
.score {
  display: grid;
  gap: 2px;
}
.score .muted {
  font-size: 13px;
}
.edit-row {
  flex-wrap: wrap;
  align-items: flex-start;
}
.edit-error {
  width: 100%;
  margin: 0;
  font-size: 13px;
  color: var(--danger, #e5484d);
}
</style>
