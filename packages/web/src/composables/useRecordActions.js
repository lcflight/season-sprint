import { computed, onBeforeUnmount, ref } from 'vue'
import { buildCSV } from '@/utils/csv'
import { formatDate } from '@/utils/date'
import { useAppMode } from '@/composables/useAppMode'

/**
 * Export, import and clear: what the buttons under the graph do with every score
 * of a game mode. The import window itself is ImportModal.
 *
 * @param {{ mode: string, points: Array<{date: string, y: number}>, clearPoints: () => void }} opts
 *   points: reactive, from usePointsData, like clearPoints
 */
export function useRecordActions({ mode, points, clearPoints }) {
  const { isApp } = useAppMode()

  // Export CSV
  function exportCSV() {
    const csv = buildCSV(points)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `line-data-${mode}-${formatDate(new Date())}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const showImportModal = ref(false)

  function openImportModal() {
    showImportModal.value = true
  }

  function closeImportModal() {
    showImportModal.value = false
  }

  // Clearing deletes every record in this mode, of every season, on the server too, and
  // can't be undone. So it asks for a second tap.
  const confirmingClear = ref(false)
  let confirmTimer = null
  const clearLabel = computed(() => {
    if (!confirmingClear.value) return 'Delete all records'
    return `${isApp.value ? 'Tap' : 'Click'} again to delete all ${points.length} records`
  })
  function onClear(event) {
    if (event?.detail > 1) return // a double click isn't an answer to the question
    clearTimeout(confirmTimer)
    if (!confirmingClear.value) {
      confirmingClear.value = true
      confirmTimer = setTimeout(() => (confirmingClear.value = false), 4000)
      return
    }
    confirmingClear.value = false
    clearPoints()
  }
  onBeforeUnmount(() => clearTimeout(confirmTimer))

  return { showImportModal, openImportModal, closeImportModal, exportCSV, clearLabel, onClear }
}
