import { computed, reactive, ref, shallowRef, onScopeDispose } from 'vue'
import { dateToMs, formatDate, isValidDateStr, msToDateInput } from '@/utils/date'
import { connectLiveUpdates } from '@/services/liveUpdates'
import { clearRecordsCache } from '@/services/recordsCache'
import { createScoreSync, currentUser } from '@/services/scoreSync'
import { useToday } from '@/composables/useToday'
import { dayError } from '@/utils/score'

/**
 * Manages the points array and everything that changes it. Changes show at once;
 * scoreSync gets them to the server.
 *
 * @param {Object} opts
 * @param {import('vue').Ref<boolean>} opts.isSeasonValid
 * @param {import('vue').Ref<string>} opts.seasonStart
 * @param {import('vue').Ref<string>} opts.seasonEnd
 * @param {import('vue').Ref<boolean>} opts.autoSetSeasonFromImport
 * @param {import('vue').Ref<string>} [opts.firstDay]  of the live season: no scores before it. '' if unknown
 * @param {(date: string) => boolean} [opts.isPastSeasonDay]  in a season that has ended: can't be changed
 * @param {(badge: string) => void} [opts.onGoal]  another device changed this mode's goal
 * @param {() => void} [opts.onConnected]  live updates (re)connected: changes may have been missed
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
  const matchesMode = (payload) => (payload?.mode ?? 'world-tour') === mode
  const points = reactive([])
  // From the start: the page waits for the seasons before it asks for the scores.
  const isLoading = ref(true)
  // True once the saved points are in: before that an empty list means nothing.
  const isLoaded = ref(false)
  const loadError = ref('')
  // Changes the server doesn't have, for UnsavedScores.vue.
  const unsaved = shallowRef({ unsent: [], rejected: [], conflicts: [], kept: true })
  const isRetrying = ref(false)
  const isAuthenticated = ref(false)
  // 'disconnected' | 'connecting' | 'connected'
  const liveStatus = ref('disconnected')

  const sortedPoints = computed(() => [...points].sort((a, b) => dateToMs(a.date) - dateToMs(b.date)))

  const sortedPointsReverse = computed(() => [...points].sort((a, b) => dateToMs(b.date) - dateToMs(a.date)))

  const currentWinPoints = computed(() => {
    const pts = sortedPoints.value
    return pts.length ? Number(pts[pts.length - 1].y) : 0
  })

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
  let sync = null
  function openSync() {
    const user = currentUser()
    if (sync?.user === user) return
    if (sync) {
      sync.close()
      closeLiveUpdates()
      clearRecordsCache()
      isLoaded.value = false
    }
    const mine = createScoreSync({ user, mode, onChange: () => mine === sync && render() })
    sync = mine
    render()
  }

  function render() {
    const scores = sync.scores()
    const bars = sync.bars()
    const point = (date) => ({ date, y: scores.get(date), ...(bars.has(date) && { bar: bars.get(date) }) })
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

  let liveConnection = null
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
      isAuthenticated.value = !e.signedOut
      if (e.signedOut) return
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

  async function addPointAtDate(dateStr, yVal) {
    if (!canChange()) return
    if (!isSeasonValid.value) return
    if (!isValidDateStr(dateStr) || dayError(dayOf(dateStr), firstDay?.value, today.value)) return
    const yNum = Number(yVal)
    if (!isFinite(yNum)) return
    await save(dateStr, yNum)
  }

  /** Scores are kept per day, written as YYYY-MM-DD. */
  const dayOf = (date) => msToDateInput(dateToMs(date))

  function save(date, y) {
    return sync.set([{ date: dayOf(date), y }])
  }

  async function removePoint(index) {
    // The list shows its own season, so what the graph shows doesn't matter.
    if (!points[index] || isPastSeasonDay(points[index].date) || !isMine()) return
    await sync.remove(points[index].date)
  }

  async function onSaveEdit({ index, date, y }) {
    const old = points[index]
    if (isPastSeasonDay(old?.date ?? date) || !isMine()) return
    const yNum = Number(y)
    if (!isFinite(yNum)) return
    if (old?.date !== dayOf(date) && dayError(dayOf(date), firstDay?.value, today.value)) return
    if (old && old.date !== dayOf(date)) {
      await sync.move(old.date, dayOf(date), yNum)
      if (old.bar) await onSetBar({ date: dayOf(date), bar: old.bar })
    } else await save(date, yNum)
  }

  const barError = ref('')
  /** Shows or hides a day in the points-per-day graph. bar: 'shown' | 'hidden' */
  async function onSetBar({ date, bar }) {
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
  async function onImportedRows(rows) {
    if (!canChange()) return
    if (!Array.isArray(rows) || !rows.length) return
    const saving = sync.set(rows)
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
  }

  async function addWinPoints(value) {
    if (!canChange()) return
    const val = Number(value)
    if (!isFinite(val)) return
    await save(formatDate(new Date()), val)
  }

  async function incrementWinPoints(increment) {
    if (!canChange()) return
    const inc = Number(increment)
    if (!isFinite(inc)) return
    const today = formatDate(new Date())
    const todayMs = dateToMs(today)
    const idxToday = points.findIndex((p) => dateToMs(p.date) === todayMs)

    let base = 0
    if (idxToday !== -1) {
      base = Number(points[idxToday].y) || 0
    } else {
      // Only base off a point within the current season — otherwise the
      // first "+points" of a new season adds on top of last season's final
      // total instead of starting fresh from zero.
      const seasonStartMs = dateToMs(seasonStart?.value)
      let last = null
      for (const p of sortedPoints.value) {
        const ms = dateToMs(p.date)
        if (isFinite(ms) && ms <= todayMs && (!isFinite(seasonStartMs) || ms >= seasonStartMs)) {
          last = p
        }
      }
      base = last ? Number(last.y) || 0 : 0
    }

    await save(today, base + inc)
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
    currentWinPoints,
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
    incrementWinPoints,
    unsaved,
    isRetrying,
    retryUnsaved,
    dismissUnsaved: (problem) => sync.dismiss(problem),
    overwriteSaved: () => sync.overwrite(),
  }
}
