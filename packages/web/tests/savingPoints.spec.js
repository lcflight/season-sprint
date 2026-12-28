// Every way a score is added, changed or removed: what the page shows and what
// the server ends up with.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const { account, live } = await vi.hoisted(async () => ({
  account: (await import('./helpers/account')).createAccount(),
  live: { close: null },
}))
vi.mock('@/services/api', () => account.api)
vi.mock('@/services/liveUpdates', () => ({
  connectLiveUpdates: async (handlers) => Object.assign(live, handlers, { close: vi.fn() }),
}))
import { usePointsData } from '@/composables/usePointsData'
import { clearRecordsCache, primeRecords } from '@/services/recordsCache'

const SAVED = { '2026-11-20': 69000, '2026-12-05': 98000, '2026-12-25': 119000 }
let scope

/** The page, opened: `shown()` is what it has on the graph. */
async function open({ mode = 'world-tour', ...options } = {}) {
  scope = effectScope()
  const opts = {
    isSeasonValid: ref(true),
    seasonStart: ref('2026-10-20'),
    seasonEnd: ref('2027-02-04'),
    autoSetSeasonFromImport: ref(false),
    isReadOnly: ref(false),
    ...options,
  }
  const data = scope.run(() => usePointsData({ mode, ...opts }))
  await data.loadPointsFromAPI()
  await vi.waitFor(() => {}) // live updates connect just after
  const shown = () => Object.fromEntries(data.sortedPoints.value.map((p) => [p.date, p.y]))
  const at = (date) => data.points.findIndex((p) => p.date === date)
  return { ...data, ...opts, shown, at }
}

beforeEach(() => {
  account.reset()
  clearRecordsCache()
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] })
  vi.stubGlobal('document', { readyState: 'complete' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('loading', () => {
  it("shows this mode's saved scores", async () => {
    account.give(SAVED)
    account.give({ '2026-12-20': 21000 }, 'ranked')
    const page = await open()
    expect(page.shown()).toEqual(SAVED)
    expect(page.currentWinPoints.value).toBe(119000)
    expect(page.sortedPointsReverse.value[0].date).toBe('2026-12-25')
    expect([page.isLoaded.value, page.isAuthenticated.value, page.isLoading.value]).toEqual([true, true, false])
  })

  it('uses the scores the first-visit check already fetched', async () => {
    primeRecords('world-tour', [{ id: 'a', date: '2026-12-25T00:00:00.000Z', winPoints: 5 }])
    expect((await open()).shown()).toEqual({ '2026-12-25': 5 })
    expect(account.api.getRecords).not.toHaveBeenCalled()
  })

  it('asks for nothing when signed out', async () => {
    account.signedIn = false
    const page = await open()
    expect([page.isAuthenticated.value, page.isLoaded.value]).toEqual([false, false])
    expect(account.api.getRecords).not.toHaveBeenCalled()
  })

  it('says so when the server cannot be reached', async () => {
    account.offline = true
    const page = await open()
    expect(page.loadError.value).toContain('Failed to load data')
    expect([page.isLoaded.value, page.isLoading.value]).toEqual([false, false])
  })
})

describe('changing scores', () => {
  beforeEach(() => account.give(SAVED))

  it("adds today's score, and replaces it the second time", async () => {
    const page = await open()
    await page.addWinPoints(132500)
    expect(page.todayGain.value).toBe(13500)
    await page.addWinPoints('132900')
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-26': 132900 })
    expect(account.saved()).toEqual(page.shown())
  })

  it('adds to the last score', async () => {
    const page = await open()
    await page.incrementWinPoints(1000)
    await page.incrementWinPoints(500)
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-26': 120500 })
    expect(page.shown()).toEqual(account.saved())
  })

  it('adds or replaces the score of another day', async () => {
    const page = await open()
    await page.addPointAtDate('2026-12-15', 110000)
    await page.addPointAtDate('2026-12-05', 99000)
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-05': 99000, '2026-12-15': 110000 })
    expect(account.saved()).toEqual(page.shown())
  })

  it('ignores what is not a score or a date', async () => {
    const page = await open()
    await page.addWinPoints('abc')
    await page.incrementWinPoints(NaN)
    await page.addPointAtDate('2026-12-15', 'abc')
    await page.addPointAtDate('someday', 5)
    await page.onSaveEdit({ index: 0, date: '2026-11-20', y: 'abc' })
    await page.onImportedRows([])
    page.isSeasonValid.value = false
    await page.addPointAtDate('2026-12-15', 5)
    expect(page.shown()).toEqual(SAVED)
    expect(account.saved()).toEqual(SAVED)
  })

  it("edits a score's value", async () => {
    const page = await open()
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-25', y: 120000 })
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-25': 120000 })
    expect(account.saved()).toEqual(page.shown())
  })

  it("moves a score to another day, replacing that day's score", async () => {
    const page = await open()
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-24', y: 119000 })
    expect(page.shown()).toEqual({ '2026-11-20': 69000, '2026-12-05': 98000, '2026-12-24': 119000 })
    expect(account.saved()).toEqual(page.shown())
    await page.onSaveEdit({ index: page.at('2026-12-24'), date: '2026-12-05', y: 97000 })
    expect(page.points).toHaveLength(2)
    expect(page.shown()).toEqual({ '2026-11-20': 69000, '2026-12-05': 97000 })
    expect(account.saved()).toEqual(page.shown())
    await page.removePoint(page.at('2026-12-05'))
    expect(account.saved()).toEqual({ '2026-11-20': 69000 })
  })

  it('does not delete the old day when the new one could not be saved', async () => {
    const page = await open()
    account.api.upsertRecord.mockRejectedValueOnce(new Error('offline'))
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-24', y: 119000 })
    expect(account.saved()).toEqual(SAVED)
  })

  it('removes a saved score, and one added a moment ago', async () => {
    const page = await open()
    await page.addWinPoints(132500)
    await page.removePoint(page.at('2026-12-26'))
    await page.removePoint(page.at('2026-12-05'))
    expect(page.shown()).toEqual({ '2026-11-20': 69000, '2026-12-25': 119000 })
    expect(account.saved()).toEqual(page.shown())
  })

  it.each([
    ['world-tour', 'ranked'],
    ['ranked', 'world-tour'],
  ])('clears %s and leaves %s alone', async (mode, other) => {
    account.reset()
    account.give(SAVED, mode)
    account.give({ '2026-12-20': 21000 }, other)
    const page = await open({ mode })
    await page.clearPoints()
    expect(page.shown()).toEqual({})
    expect(account.saved(mode)).toEqual({})
    expect(account.saved(other)).toEqual({ '2026-12-20': 21000 })
  })

  it('adds imported rows to the saved scores; the file wins on a day in both', async () => {
    const page = await open()
    await page.onImportedRows([
      { date: '2026-12-05', y: 98500 },
      { date: '2026-12-10', y: 100000 },
      { date: '2026-12-10', y: 101000 },
    ])
    expect(page.points).toHaveLength(4)
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-05': 98500, '2026-12-10': 101000 })
    expect(account.saved()).toEqual(page.shown())
    expect(page.seasonStart.value).toBe('2026-10-20')
    await page.removePoint(page.at('2026-12-10')) // an imported score can be removed
    expect(account.saved()).not.toHaveProperty('2026-12-10')
  })

  it('can widen a season whose dates are not known to fit the imported rows, but never narrows it', async () => {
    const page = await open({ autoSetSeasonFromImport: ref(true) })
    await page.onImportedRows([
      { date: '2026-12-10', y: 2 },
      { date: '2026-12-01', y: 1 },
    ])
    expect([page.seasonStart.value, page.seasonEnd.value]).toEqual(['2026-10-20', '2027-02-04'])
    await page.onImportedRows([{ date: '2026-10-01', y: 1 }])
    expect([page.seasonStart.value, page.seasonEnd.value]).toEqual(['2026-10-01', '2027-02-04'])
  })

  it('saves to the mode on screen', async () => {
    const page = await open({ mode: 'ranked' })
    await page.addWinPoints(22600)
    await page.onImportedRows([{ date: '2026-12-01', y: 18000 }])
    expect(account.saved('ranked')).toEqual({ '2026-12-01': 18000, '2026-12-26': 22600 })
    expect(account.saved()).toEqual(SAVED)
  })

  it('changes nothing while looking at a past season', async () => {
    const page = await open({ isReadOnly: ref(true), isPastSeasonDay: () => true })
    await page.addWinPoints(1)
    await page.incrementWinPoints(1)
    await page.addPointAtDate('2026-12-15', 1)
    await page.onSaveEdit({ index: 0, date: '2026-11-20', y: 1 })
    await page.removePoint(0)
    await page.clearPoints()
    await page.onImportedRows([{ date: '2026-12-15', y: 1 }])
    expect(page.shown()).toEqual(SAVED)
    expect(account.saved()).toEqual(SAVED)
  })

  it("changes this season's scores from the list while the graph shows a past one", async () => {
    const page = await open({ isReadOnly: ref(true), isPastSeasonDay: (date) => date < '2026-10-20' })
    await page.onSaveEdit({ index: page.at('2026-12-05'), date: '2026-12-05', y: 99000 })
    await page.removePoint(page.at('2026-11-20'))
    expect(account.saved()).toEqual({ '2026-12-05': 99000, '2026-12-25': 119000 })
  })

  it("doesn't save on a day that hasn't come, or before the season", async () => {
    const page = await open({ firstDay: ref('2026-10-20') })
    for (const date of ['2026-12-27', '2027-01-26', '2026-10-19']) {
      await page.addPointAtDate(date, 5)
      await page.onSaveEdit({ index: 0, date, y: 5 })
    }
    expect(account.saved()).toEqual(SAVED)
    await page.addPointAtDate('2026-10-20', 5) // its first day
    expect(account.saved()).toEqual({ ...SAVED, '2026-10-20': 5 })
  })

  it('can correct a score that was already on such a day', async () => {
    account.give({ '2027-01-26': 70000 })
    const page = await open({ firstDay: ref('2026-10-20') })
    await page.onSaveEdit({ index: page.at('2027-01-26'), date: '2027-01-26', y: 71000 })
    expect(account.saved()['2027-01-26']).toBe(71000)
    await page.onSaveEdit({ index: page.at('2027-01-26'), date: '2026-12-26', y: 71000 })
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-26': 71000 })
  })

  it('keeps a new score on screen when the server cannot be reached', async () => {
    const page = await open()
    account.offline = true
    await page.addWinPoints(132500)
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-26': 132500 })
    expect(account.saved()).toEqual(SAVED)
  })
})

describe('changes made on another device', () => {
  it('shows them, in this mode only', async () => {
    account.give(SAVED)
    const onGoal = vi.fn()
    const page = await open({ onGoal })
    const record = (date, winPoints, more) => ({
      id: date,
      date: `${date}T00:00:00.000Z`,
      winPoints,
      mode: 'world-tour',
      ...more,
    })

    live.onUpsert(record('2026-12-26', 130000))
    live.onUpsert(record('2026-12-25', 118000))
    live.onUpsert(record('2026-12-24', 5, { mode: 'ranked' }))
    live.onBulkUpsert({ records: [record('2026-12-10', 100000)], mode: 'world-tour' })
    expect(page.shown()).toEqual({ ...SAVED, '2026-12-10': 100000, '2026-12-25': 118000, '2026-12-26': 130000 })

    live.onDelete({ id: '2026-12-26', mode: 'world-tour' })
    expect(page.shown()).not.toHaveProperty('2026-12-26')
    live.onDeleteAll({ mode: 'ranked' })
    expect(page.points).toHaveLength(4)
    live.onDeleteAll({ mode: 'world-tour' })
    expect(page.points).toHaveLength(0)

    live.onGoal({ mode: 'ranked', badge: 'Gold 1' })
    live.onGoal({ mode: 'world-tour', badge: 'Gold 2' })
    expect(onGoal.mock.calls).toEqual([['Gold 2']])
  })

  it('stops listening when the page closes', async () => {
    const page = await open()
    live.onStatus('connected')
    expect(page.liveStatus.value).toBe('connected')
    scope.stop()
    expect(live.close).toHaveBeenCalled()
    expect(page.liveStatus.value).toBe('disconnected')
  })
})
