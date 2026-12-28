<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal">
      <header class="modal-header">
        <h3>Import CSV</h3>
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
            v-for="order in ['day', 'month']"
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
          <input ref="fileInput" type="file" accept=".csv,text/csv" @change="onFilePick" />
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
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { listLines, readCSV } from '@/utils/csv'
import { parseFlexibleDate } from '@/utils/date'

// eslint-disable-next-line no-undef
const props = defineProps({
  // The season's dates are only a guess, so the imported ones may say more.
  canWiden: { type: Boolean, default: false },
  autoSetSeasonFromImport: { type: Boolean, default: true },
  simplifyImport: { type: Boolean, default: false },
})

// eslint-disable-next-line no-undef
const emit = defineEmits(['close', 'import-data', 'update:autoSetSeasonFromImport', 'update:simplifyImport'])

const fileInput = ref(null)
const importError = ref('')
const question = ref(null) // { text, ambiguous }: a file whose dates can be read two ways
const result = ref(null) // { added, skipped } once imported
const count = (n, what = 'score') => `${n} ${what}${n === 1 ? '' : 's'}`

const written = (date, order) =>
  parseFlexibleDate(date, order).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

function onToggleAutoSet(e) {
  emit('update:autoSetSeasonFromImport', !!e.target.checked)
}
function onToggleSimplify(e) {
  emit('update:simplifyImport', !!e.target.checked)
}

function onFilePick(e) {
  const f = e.target.files && e.target.files[0]
  if (f) readCSVFile(f)
  // Otherwise picking the same file again, once corrected, does nothing.
  e.target.value = ''
}

function onDropCSV(e) {
  const f = e.dataTransfer.files && e.dataTransfer.files[0]
  if (f) readCSVFile(f)
}

function readCSVFile(file) {
  importError.value = ''
  const reader = new FileReader()
  reader.onload = () => importText(reader.result?.toString() || '')
  reader.onerror = () => {
    importError.value = 'Unable to read file.'
  }
  reader.readAsText(file)
}

/** `order`: the user's answer to `question`. */
function importText(text, order) {
  importError.value = ''
  try {
    const { rows, skipped, ambiguous } = readCSV(text, order)
    if (ambiguous) {
      question.value = { text, ambiguous }
      return
    }
    if (rows.length === 0) {
      throw new Error('No valid rows found. Expected columns: date,y (YYYY-MM-DD, numeric y).')
    }
    const simplified = props.simplifyImport ? rows.filter((row, i) => i === 0 || row.y !== rows[i - 1].y) : rows
    // emit rows and, if caller wants, they can adjust season bounds
    emit('import-data', simplified)
    result.value = { added: new Set(simplified.map((row) => row.date)).size, skipped }
  } catch (err) {
    importError.value = err?.message || 'Failed to parse CSV.'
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
