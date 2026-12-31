import { computed, reactive, ref, shallowRef, onScopeDispose, type Ref } from 'vue'
import { dateToMs, formatDate, isValidDateStr, msToDateInput } from '@/utils/date'
import { connectLiveUpdates } from '@/services/liveUpdates'
import { clearRecordsCache } from '@/services/recordsCache'
import { createScoreSync, currentUser, type ScoreSync } from '@/services/scoreSync'
import { countUse } from '@/services/usage'
import { useToday } from '@/composables/useToday'
import { dayError } from '@/utils/score'
import type { Point, ScorePoint } from '@/utils/types'
import type { BarChoice, GameMode } from '@season-sprint/shared'

/**
 * Manages the points array and everything that changes it. Changes show at once;
 * scoreSync gets them to the server.
 */
export function usePointsData({
  isSeasonValid,
  seasonStart,
  seasonEnd,
  autoSetSeasonFromImport,
  mode = 'world-tour',
  isReadOnly,
  firstDay,
  isPastSeasonDay = () => false,
  onGoal,
  onConnected,
}: {
  isSeasonValid: Ref<boolean>
  seasonStart: Ref<string>
  seasonEnd: Ref<string>
  autoSetSeasonFromImport: Ref<boolean>
  mode?: GameMode
  /** A past season is on screen. */
  isReadOnly?: Ref<boolean>
  /** Of the live season: no scores before it. '' if unknown. */
  firstDay?: Ref<string>
  /** In a season that has ended: can't be changed. */
  isPastSeasonDay?: (date: string) => boolean
  /** Another device changed this mode's goal. */
  onGoal?: (badge: string) => void
  /** Live updates (re)connected: changes may have been missed. */
  onConnected?: () => void
}) {
  // When viewing a previous (read-only) season, all mutations are inert — the
  // graph still shows that season's data, but nothing can be edited or saved.
  const canChange = () => !isReadOnly?.value && isMine()
  /** Whether the scores here are still those of whoever is signed in. */
  function isMine() {
    if (sync.user === currentUser()) return true
    loadPointsFromAPI() // somebody else signed in: what was on screen isn't theirs
    return false
  }
  // Live events carry a `mode`; ignore any that belong to a different graph.
  // Treat a missing mode as 'world-tour' for backward-compat with old payloads.
  const matchesMode = (payload?: { mode?: string }) => (payload?.mode ?? 'world-tour') === mode
  const points = reactive<ScorePoint[]>([])
  // From the start: the page waits for the seasons before it asks for the scores.
  const isLoading = ref(true)
  // True once the saved points are in: before that an empty list means nothing.
  const isLoaded = ref(false)
  const loadError = ref('')
  // Changes the server doesn't have, for UnsavedScores.vue.
  const unsaved = shallowRef<ReturnType<ScoreSync['unsaved']>>({ unsent: [], rejected: [], conflicts: [], kept: true })
  const isRetrying = ref(false)
  const isAuthenticated = ref(false)
  const liveStatus = ref<'disconnected' | 'connecting' | 'connected'>('disconnected')

  const sortedPoints = computed(() => [...points].sort((a, b) => dateToMs(a.date) - dateToMs(b.date)))

  const sortedPointsReverse = computed(() => [...points].sort((a, b) => dateToMs(b.date) - dateToMs(a.date)))

  const today = useToday()
  const todayPoint = computed(() => {
    return sortedPoints.value.find((p) => p.date === today.value) || null
  })
  const todayGain = computed(() => {
    if (!todayPoint.value) return 0
    const seasonStartMs = dateToMs(seasonStart?.value)
    const prev = [...sortedPoints.value]
      .filter((p) => p.date < today.value)
      // Points reset to (near) zero at the start of a new season, so a prior
      // point from a previous season isn't a real "previous day" to diff
      // against — without this, the first log of a new season reads as a
      // huge drop (e.g. -2400) instead of a fresh start.
      .filter((p) => !isFinite(seasonStartMs) || dateToMs(p.date) >= seasonStartMs)
      .pop()
    // In ranked the first point is the placement rank, not earned progress, so
    // when there's no prior point treat the placement as the baseline (0 gain)
    // rather than a jump from 0. World Tour genuinely starts at 0.
    const prevY = prev ? prev.y : mode === 'ranked' ? todayPoint.value.y : 0
    return Math.round((todayPoint.value.y - prevY) * 100) / 100
  })

  // The signed-in person's scores; replaced when somebody else signs in.
  let sync: ScoreSync
  function openSync() {
    const user = currentUser()
    if (sync?.user === user) return
    if (sync) {
      sync.close()
      closeLiveUpdates()
      clearRecordsCache()
      isLoaded.value = false
    }
    const mine: ScoreSync = createScoreSync({ user, mode, onChange: () => mine === sync && render() })
    sync = mine
    render()
  }

  function render() {
    const scores = sync.scores()
    const bars = sync.bars()
    const point = (date: string): ScorePoint => ({
      date,
      y: scores.get(date)!,
      ...(bars.has(date) && { bar: bars.get(date) }),
    })
    // In place, so a score being edited in a list keeps its position.
    for (let i = points.length - 1; i >= 0; i--) {
      const { date, y, bar } = points[i]
      if (!scores.has(date)) points.splice(i, 1)
      else if (scores.get(date) !== y || bars.get(date) !== bar) points[i] = point(date)
      scores.delete(date)
    }
    for (const date of scores.keys()) points.push(point(date))
    unsaved.value = sync.unsaved()

    if (sync.loaded && !isLoaded.value) {
      isLoaded.value = true
      isAuthenticated.value = true
      loadError.value = ''
      // Delay live updates until after page is fully loaded to avoid Firefox aborting
      if (document.readyState === 'complete') {
        openLiveUpdates()
      } else {
        window.addEventListener('load', () => setTimeout(openLiveUpdates, 500), { once: true })
      }
    }
  }

  let liveConnection: Awaited<ReturnType<typeof connectLiveUpdates>> | null = null
  let liveRun = 0 // tells a connection that was closed before it was handed over
  let disposed = false

  function closeLiveUpdates() {
    liveRun++
    liveConnection?.close()
    liveConnection = null
    liveStatus.value = 'disconnected'
  }

  async function openLiveUpdates() {
    if (disposed) return
    closeLiveUpdates()
    const run = liveRun
    try {
      const connection = await connectLiveUpdates({
        onStatus(s) {
          if (run !== liveRun) return
          liveStatus.value = s
          if (s !== 'connected') return
          sync.refetch() // scores saved elsewhere while we weren't listening
          onConnected?.()
        },
        onGoal(goal) {
          if (matchesMode(goal)) onGoal?.(goal.badge)
        },
        onUpsert(record) {
          if (matchesMode(record)) sync.received(record)
        },
        onDelete(payload) {
          if (matchesMode(payload)) sync.receivedDelete(payload.id)
        },
        onDeleteAll(payload) {
          if (matchesMode(payload)) sync.receivedDeleteAll()
        },
        onBulkUpsert({ records, mode: m }) {
          if (matchesMode({ mode: m }) && Array.isArray(records)) records.forEach(sync.received)
        },
      })
      if (run === liveRun) liveConnection = connection
      else connection.close()
    } catch {
      // Live updates are optional — REST still works
    }
  }

  function onOnline() {
    if (isLoaded.value) sync.flush()
    else loadPointsFromAPI()
  }
  const page = typeof window === 'undefined' ? null : window
  page?.addEventListener?.('online', onOnline)

  onScopeDispose(() => {
    disposed = true
    page?.removeEventListener?.('online', onOnline)
    closeLiveUpdates()
    sync.close()
  })

  async function loadPointsFromAPI() {
    openSync()
    const mine = sync
    isLoading.value = true
    loadError.value = ''
    try {
      const fetched = mine.refresh()
      mine.flush() // what an earlier visit couldn't send
      await fetched
    } catch (e) {
      if (mine !== sync) return
      const { signedOut } = e as { signedOut?: boolean }
      isAuthenticated.value = !signedOut
      if (signedOut) return
      loadError.value = 'Failed to load data.'
      console.error('Failed to load points from API', e)
    } finally {
      if (mine === sync) isLoading.value = false
    }
  }

  async function retryUnsaved() {
    isRetrying.value = true
    await sync.flush()
    isRetrying.value = false
  }

  async function addPointAtDate(dateStr: string, yVal: number | string) {
    if (!canChange()) return
    if (!isSeasonValid.value) return
    if (!isValidDateStr(dateStr) || dayError(dayOf(dateStr), firstDay?.value, today.value)) return
    const yNum = Number(yVal)
    if (!isFinite(yNum)) return
    await save(dateStr, yNum)
  }

  /** Scores are kept per day, written as YYYY-MM-DD. */
  const dayOf = (date: string) => msToDateInput(dateToMs(date))

  async function save(date: string, y: number) {
    const mine = sync
    await mine.set([{ date: dayOf(date), y }])
    countSaved('saved-hand', mine)
  }

  /** Unless something isn't saved: it would take more to tell what. */
  function countSaved(name: 'saved-hand' | 'saved-import', from: ScoreSync) {
    const { unsent, rejected, conflicts } = from.unsaved()
    if (!unsent.length && !rejected.length && !conflicts.length) countUse(name)
  }

  async function removePoint(index: number) {
    // The list shows its own season, so what the graph shows doesn't matter.
    if (!points[index] || isPastSeasonDay(points[index].date) || !isMine()) return
    await sync.remove(points[index].date)
  }

  async function onSaveEdit({ index, date, y }: { index: number; date: string; y: number | string }) {
    const old = points[index]
    if (isPastSeasonDay(old?.date ?? date) || !isMine()) return
    const yNum = Number(y)
    if (!isFinite(yNum)) return
    if (old?.date !== dayOf(date) && dayError(dayOf(date), firstDay?.value, today.value)) return
    if (old && old.date !== dayOf(date)) {
      const mine = sync
      await mine.move(old.date, dayOf(date), yNum)
      countSaved('saved-hand', mine)
      if (old.bar) await onSetBar({ date: dayOf(date), bar: old.bar })
    } else await save(date, yNum)
  }

  const barError = ref('')
  /** Shows or hides a day in the points-per-day graph. */
  async function onSetBar({ date, bar }: { date: string; bar: BarChoice }) {
    if (!isMine()) return
    barError.value = ''
    try {
      await sync.setBar(date, bar)
    } catch (e) {
      console.warn("Couldn't save which days the graph shows", e)
      barError.value = "Couldn't save that. Check your connection and try again."
    }
  }

  async function clearPoints() {
    if (!canChange()) return
    await sync.clear()
  }

  /** Adds the rows to the saved scores; on a day that has both, the row wins. */
  async function onImportedRows(rows: Point[]) {
    if (!canChange()) return
    if (!Array.isArray(rows) || !rows.length) return
    const mine = sync
    const saving = mine.set(rows)
    // Only while the season's own dates aren't known: scores outside those are another season's.
    if (autoSetSeasonFromImport.value && !firstDay?.value) {
      // Widen only: narrowing would hide the scores that were already there.
      const dates = [seasonStart.value, seasonEnd.value, ...rows.map((r) => r.date)].map(dateToMs).filter(isFinite)
      const min = Math.min(...dates)
      const max = Math.max(...dates)
      seasonStart.value = msToDateInput(min)
      seasonEnd.value = msToDateInput(max)
    }
    await saving
    countSaved('saved-import', mine)
  }

  async function addWinPoints(value: number | string) {
    if (!canChange()) return
    const val = Number(value)
    if (!isFinite(val)) return
    await save(formatDate(new Date()), val)
  }

  openSync()

  return {
    points,
    isLoading,
    isLoaded,
    loadError,
    isAuthenticated,
    liveStatus,
    sortedPoints,
    sortedPointsReverse,
    todayPoint,
    todayGain,
    loadPointsFromAPI,
    addPointAtDate,
    removePoint,
    onSaveEdit,
    onSetBar,
    barError,
    clearPoints,
    onImportedRows,
    addWinPoints,
    unsaved,
    isRetrying,
    retryUnsaved,
    dismissUnsaved: (problem: Parameters<ScoreSync['dismiss']>[0]) => sync.dismiss(problem),
    overwriteSaved: () => sync.overwrite(),
  }
}
