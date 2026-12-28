<template>
  <div class="modal-backdrop" @click.self="$emit('close')">
    <div class="modal">
      <header class="modal-header">
        <h3>Points</h3>
      </header>
      <section class="modal-body">
        <p v-if="!points.length" class="muted">No points yet.</p>
        <ul class="points-ul" v-else>
          <li v-for="pt in sortedPointsReverse" :key="pt.date">
            <template v-if="editing === pt.date">
              <div class="edit-row">
                <label>
                  date
                  <input v-model="editDate" type="date" required />
                </label>
                <label>
                  points
                  <input v-model.number="editY" type="number" min="0" step="1" inputmode="numeric" required />
                </label>
              </div>
              <div class="row-actions">
                <button class="btn-primary" @click="onSaveEdit" :disabled="!canSaveEdit"> save </button>
                <button class="btn-ghost" @click="cancelEdit">cancel</button>
              </div>
              <p v-if="scoreError(editY)" class="edit-error" role="alert">{{ scoreError(editY) }}</p>
            </template>
            <template v-else>
              <span>({{ pt.date }} , {{ pt.y }} pts)</span>
              <div class="row-actions" v-if="!readOnly">
                <button class="btn-primary" @click="openEdit(getOriginalIndex(pt))"> edit </button>
                <button class="btn-ghost" @click="$emit('remove-point', getOriginalIndex(pt))"> remove </button>
              </div>
            </template>
          </li>
        </ul>
      </section>
      <footer class="modal-footer">
        <button @click="$emit('close')">Close</button>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { isValidDateStr } from '@/utils/date'
import { isScore, scoreError } from '@/utils/score'

// eslint-disable-next-line no-undef
const props = defineProps({
  points: { type: Array, required: true },
  sortedPointsReverse: { type: Array, required: true },
  // When true (viewing a past season), the list is view-only: edit/remove hidden.
  readOnly: { type: Boolean, default: false },
})

// eslint-disable-next-line no-undef
const emit = defineEmits(['close', 'save-edit', 'remove-point'])

// The date of the score being edited: its place in the list can change meanwhile.
const editing = ref('')
const editDate = ref('')
const editY = ref(0)

const canSaveEdit = computed(() => isValidDateStr(editDate.value) && isScore(editY.value))

// Another device can change this score while the form is open. Follow it, unless
// another number was typed here, and close the form if the score is gone.
watch(
  () => props.points.find((p) => p.date === editing.value)?.y,
  (y, before) => {
    if (y === undefined) editing.value = ''
    else if (editY.value === before) editY.value = y
  },
)

function getOriginalIndex(point) {
  return props.points.findIndex((p) => p.date === point.date && p.y === point.y)
}

function openEdit(index) {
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
.edit-error {
  width: 100%;
  margin: 0;
  font-size: 13px;
  color: var(--danger, #e5484d);
}
</style>
