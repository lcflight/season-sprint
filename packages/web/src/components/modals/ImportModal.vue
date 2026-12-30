<template>
  <ModalDialog aria-labelledby="import-title" @close="emit('close')">
    <header class="modal-header">
      <h3 id="import-title">Import CSV</h3>
    </header>
    <section v-if="result" class="modal-body" role="status">
      <p>
        <strong
          >{{ count(result.added) }} imported{{
            result.skipped.length ? `, ${count(result.skipped.length, 'line')} skipped` : ''
          }}.</strong
        >
      </p>
      <p v-if="result.skipped.length"> There's no score, or no real date, on {{ listLines(result.skipped) }}. </p>
    </section>
    <section v-else-if="question" class="modal-body">
      <p>
        <strong>Which date is {{ question.ambiguous }}?</strong>
        The file doesn't show whether the day or the month comes first. Nothing is imported yet.
      </p>
      <div class="order-choices">
        <button
          v-for="order in ['day', 'month'] as const"
          :key="order"
          type="button"
          @click="importText(question.text, order)"
        >
          {{ written(question.ambiguous, order) }}
        </button>
      </div>
      <p v-if="importError" class="error" role="alert">{{ importError }}</p>
    </section>
    <section v-else class="modal-body">
      <p
        >Provide a CSV with columns: <strong>date,y</strong> (y = points, whole numbers only). Supported date formats
        include YYYY-MM-DD, YYYY/MM/DD, MM/DD/YYYY, DD/MM/YYYY, and names like 5 Jan 2025. Header row is optional.
        Delimiters supported: comma, semicolon, colon, or tab.</p
      >
      <p>Imported points are added to the ones you have. If a date is in both, the file's points are used.</p>
      <pre class="example">
date,y
2025-03-01,2
2025-03-07,5
2025-03-15,7
</pre>
      <div class="dropzone" @dragover.prevent @dragenter.prevent @drop.prevent="onDropCSV">
        <p>Drag and drop a CSV file here</p>
        <p>or</p>
        <input type="file" accept=".csv,text/csv" @change="onFilePick" />
      </div>
      <label v-if="canWiden" class="import-options">
        <input type="checkbox" :checked="autoSetSeasonFromImport" @change="onToggleAutoSet" />
        Widen the season range to fit the imported dates
      </label>
      <label class="import-options">
        <input type="checkbox" :checked="simplifyImport" @change="onToggleSimplify" />
        Simplify consecutive duplicates
      </label>
      <div class="import-hint"
        >If enabled, consecutive rows with the same y value are collapsed into a single point (keeps the first, skips
        the rest).</div
      >
      <p v-if="importError" class="error" role="alert">{{ importError }}</p>
    </section>
    <footer class="modal-footer">
      <button @click="emit('close')">{{ result ? 'Done' : 'Cancel' }}</button>
    </footer>
  </ModalDialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import ModalDialog from '@/components/modals/ModalDialog.vue'
import { listLines, readCSV } from '@/utils/csv'
import { parseFlexibleDate, type DateOrder } from '@/utils/date'
import type { Point } from '@/utils/types'

// eslint-disable-next-line no-undef
const props = defineProps({
  // The season's dates are only a guess, so the imported ones may say more.
  canWiden: { type: Boolean, default: false },
  autoSetSeasonFromImport: { type: Boolean, default: true },
  simplifyImport: { type: Boolean, default: false },
})

// eslint-disable-next-line no-undef
const emit = defineEmits<{
  close: []
  'import-data': [rows: Point[]]
  'update:autoSetSeasonFromImport': [on: boolean]
  'update:simplifyImport': [on: boolean]
}>()

const importError = ref('')
const question = ref<{ text: string; ambiguous: string } | null>(null) // a file whose dates can be read two ways
const result = ref<{ added: number; skipped: number[] } | null>(null) // once imported
const count = (n: number, what = 'score') => `${n} ${what}${n === 1 ? '' : 's'}`

const written = (date: string, order: DateOrder) =>
  parseFlexibleDate(date, order).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

function onToggleAutoSet(e: Event) {
  emit('update:autoSetSeasonFromImport', !!(e.target as HTMLInputElement).checked)
}
function onToggleSimplify(e: Event) {
  emit('update:simplifyImport', !!(e.target as HTMLInputElement).checked)
}

function onFilePick(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files && input.files[0]
  if (f) readCSVFile(f)
  // Otherwise picking the same file again, once corrected, does nothing.
  input.value = ''
}

function onDropCSV(e: DragEvent) {
  const f = e.dataTransfer?.files[0]
  if (f) readCSVFile(f)
}

function readCSVFile(file: File) {
  importError.value = ''
  const reader = new FileReader()
  reader.onload = () => importText(reader.result?.toString() || '')
  reader.onerror = () => {
    importError.value = 'Unable to read file.'
  }
  reader.readAsText(file)
}

/** `order`: the user's answer to `question`. */
function importText(text: string, order?: DateOrder) {
  importError.value = ''
  try {
    const read = readCSV(text, order)
    if ('ambiguous' in read) {
      question.value = { text, ambiguous: read.ambiguous }
      return
    }
    const { rows, skipped } = read
    if (rows.length === 0) {
      throw new Error('No valid rows found. Expected columns: date,y (YYYY-MM-DD, numeric y).')
    }
    const simplified = props.simplifyImport ? rows.filter((row, i) => i === 0 || row.y !== rows[i - 1].y) : rows
    // emit rows and, if caller wants, they can adjust season bounds
    emit('import-data', simplified)
    result.value = { added: new Set(simplified.map((row) => row.date)).size, skipped }
  } catch (err) {
    importError.value = (err as Error | null)?.message || 'Failed to parse CSV.'
  }
}
</script>

<style scoped>
.dropzone {
  border: 2px dashed color-mix(in oklab, var(--primary) 35%, var(--surface));
  border-radius: 10px;
  padding: 16px;
  text-align: center;
  color: var(--muted);
  margin: 8px 0 12px;
}

.example {
  background: color-mix(in oklab, var(--surface) 85%, black);
  border: 1px solid color-mix(in oklab, var(--primary) 16%, var(--surface));
  padding: 8px;
  overflow: auto;
}

.import-options {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.import-hint {
  color: var(--muted);
  font-size: 12px;
  margin: 6px 0 0;
}

.error {
  color: #ff6b6b;
  margin: 4px 0 8px;
}
.order-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
