import { ref } from 'vue'
import { buildCSV } from '@/utils/csv'
import { formatDate } from '@/utils/date'
import type { Point } from '@/utils/types'
import type { GameMode } from '@season-sprint/shared'

/**
 * Export, import and clear: what the buttons under the graph do with every score
 * of a game mode. The windows themselves are ImportModal
 * and DeleteAllModal.
 * `points` and `clearPoints` are from usePointsData.
 */
export function useRecordActions({
  mode,
  points,
  clearPoints,
}: {
  mode: GameMode
  points: Point[]
  clearPoints: () => void
}) {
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
  // can't be undone. So DeleteAllModal asks first.
  const showDeleteModal = ref(false)
  function deleteAll() {
    showDeleteModal.value = false
    clearPoints()
  }

  return { showImportModal, openImportModal, closeImportModal, exportCSV, showDeleteModal, deleteAll }
}
