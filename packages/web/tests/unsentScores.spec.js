// Scores on a bad connection: nothing that isn't saved looks saved, nothing is
// lost, and nothing newer is overwritten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const { account, live, clerk } = await vi.hoisted(async () => ({
  account: (await import('./helpers/account')).createAccount(),
  live: {},
  clerk: { user: null },
}))
vi.mock('@/services/api', () => account.api)
const countUse = vi.hoisted(() => vi.fn())
vi.mock('@/services/usage', () => ({ countUse }))
vi.mock('@/services/liveUpdates', () => ({
  connectLiveUpdates: async (handlers) => Object.assign(live, handlers, { close: vi.fn() }),
}))
vi.mock('@/services/clerk', () => ({ isClerkEnabled: () => true, getClerkUserSync: () => clerk.user }))
import { usePointsData } from '@/composables/usePointsData'
import { clearRecordsCache } from '@/services/recordsCache'

const SAVED = { '2026-11-20': 69000, '2026-12-05': 98000, '2026-12-25': 119000 }
const TODAY = '2026-12-26'
const real = {}
let scopes
let store
let listeners

/** The page, opened, like a reload when it was open before. */
async function open({ mode = 'world-tour', wait = true } = {}) {
  const scope = effectScope()
  scopes.push(scope)
  const page = scope.run(() =>
    usePointsData({
      mode,
      isSeasonValid: ref(true),
      seasonStart: ref('2026-10-20'),
      seasonEnd: ref('2027-02-04'),
      autoSetSeasonFromImport: ref(false),
    }),
  )
  const loading = page.loadPointsFromAPI()
  const opened = {
    ...page,
    loading,
    shown: () => Object.fromEntries(page.sortedPoints.value.map((p) => [p.date, p.y])),
    at: (date) => page.points.findIndex((p) => p.date === date),
    unsent: () => page.unsaved.value.unsent.map((c) => c.date).sort(),
    leave: () => scope.stop(),
  }
  if (wait) {
    await loading
    await settle()
  }
  return opened
}
function fakeTimers() {
  vi.useRealTimers()
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 12) })
}
const settle = () => new Promise((r) => setTimeout(r, 5))
const reload = async (page, options) => (page.leave(), open(options))
const kept = () => [...store.keys()].filter((k) => k.includes('unsent-scores'))
const calls = (name) => account.api[name].mock.calls.length
const refuse = (status) => async () => {
  throw Object.assign(new Error(`no: ${status}`), { status })
}
/** The next call of this kind reaches the server, but its answer waits for release(). */
function slowAnswer(name) {
  let release
  const answered = new Promise((r) => (release = r))
  account.api[name].mockImplementationOnce(async (...args) => {
    const answer = await real[name](...args)
    await answered
    return answer
  })
  return release
}
/** The next call of this kind only reaches the server on release(). */
function slowRequest(name) {
  let release
  const sent = new Promise((r) => (release = r))
  account.api[name].mockImplementationOnce(async (...args) => {
    await sent
    return real[name](...args)
  })
  return release
}
const record = (date, winPoints, id = account.records.find((r) => r.date.startsWith(date))?.id ?? date) => ({
  id,
  date: `${date}T00:00:00.000Z`,
  winPoints,
  mode: 'world-tour',
})

for (const name of ['getRecords', 'upsertRecord', 'bulkUpsertRecords', 'deleteRecord', 'deleteAllRecords']) {
  real[name] = account.api[name].getMockImplementation()
}
beforeEach(() => {
  account.reset()
  account.give(SAVED)
  clearRecordsCache()
  clerk.user = { id: 'user_A' }
  scopes = []
  store = new Map()
  listeners = {}
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] })
  vi.stubGlobal('document', { readyState: 'complete' })
  vi.stubGlobal('window', {
    addEventListener: (name, fn) => (listeners[name] = fn),
    removeEventListener: (name) => delete listeners[name],
  })
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  scopes.forEach((s) => s.stop())
  vi.useRealTimers()
  await settle()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const name in real) account.api[name].mockReset().mockImplementation(real[name])
  account.api.getAuthorizationHeader.mockReset().mockImplementation(async () => (account.signedIn ? 'Bearer t' : null))
})

describe('a change that could not be sent (#210)', () => {
  const ways = {
    'an added score': [(p) => p.addWinPoints(132500), [TODAY], { ...SAVED, [TODAY]: 132500 }],
    'an edit': [
      (p) => p.onSaveEdit({ index: p.at('2026-12-25'), date: '2026-12-25', y: 120000 }),
      ['2026-12-25'],
      { ...SAVED, '2026-12-25': 120000 },
    ],
    'a move to another day': [
      (p) => p.onSaveEdit({ index: p.at('2026-12-25'), date: '2026-12-24', y: 119000 }),
      ['2026-12-24', '2026-12-25'],
      { '2026-11-20': 69000, '2026-12-05': 98000, '2026-12-24': 119000 },
    ],
    'a removal': [
      (p) => p.removePoint(p.at('2026-12-25')),
      ['2026-12-25'],
      { '2026-11-20': 69000, '2026-12-05': 98000 },
    ],
    'delete all': [(p) => p.clearPoints(), Object.keys(SAVED), {}],
    'an import': [
      (p) =>
        p.onImportedRows([
          { date: '2026-12-05', y: 98500 },
          { date: '2026-12-10', y: 100000 },
        ]),
      ['2026-12-05', '2026-12-10'],
      { ...SAVED, '2026-12-05': 98500, '2026-12-10': 100000 },
    ],
  }
  const each = Object.entries(ways).map(([name, way]) => [name, ...way])

  it.each(each)('%s stays on screen, marked, and is sent on the next visit', async (_, change, days, result) => {
    let page = await open()
    account.offline = true
    await change(page)
    expect(page.shown()).toEqual(result)
    expect(page.unsent()).toEqual(days)
    expect(page.unsaved.value.kept).toBe(true)
    expect(account.saved()).toEqual(SAVED)

    page = await reload(page) // still offline
    expect(page.unsent()).toEqual(days)
    account.offline = false
    page = await reload(page)
    expect(account.saved()).toEqual(result)
    expect(page.shown()).toEqual(result)
    expect(page.unsent()).toEqual([])
    expect(kept()).toEqual([])
  })

  it.each([
    ['live updates reconnect', () => live.onStatus('connected')],
    ['the browser comes back online', () => listeners.online()],
    ['Retry is pressed', (page) => page.retryUnsaved()],
  ])('is sent when %s', async (_, happen) => {
    const page = await open()
    account.offline = true
    await page.addWinPoints(132500)
    account.offline = false
    await happen(page)
    await settle()
    expect(account.saved()[TODAY]).toBe(132500)
    expect(page.unsent()).toEqual([])
  })

  it('is tried again by itself after a server error, but not once the page is left', async () => {
    const page = await open()
    fakeTimers()
    account.api.upsertRecord.mockImplementation(refuse(503))
    page.addWinPoints(132500)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(page.unsent()).toEqual([TODAY])
    const tries = calls('upsertRecord')
    expect(tries).toBeGreaterThan(2)
    expect(tries).toBeLessThan(7)
    account.api.upsertRecord.mockImplementation(real.upsertRecord)
    await vi.advanceTimersByTimeAsync(101_000) // the next try is at most 80 s later, give or take a quarter
    expect(account.saved()[TODAY]).toBe(132500)
    account.offline = true
    page.addWinPoints(132600)
    await vi.advanceTimersByTimeAsync(10)
    page.leave()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is not shown as unsaved while it is simply on its way', async () => {
    const page = await open()
    const release = slowAnswer('upsertRecord')
    const adding = page.addWinPoints(132500)
    await settle()
    expect(page.shown()[TODAY]).toBe(132500)
    expect(page.unsent()).toEqual([])
    release()
    await adding
  })

  it('says to keep the page open when the browser cannot store it', async () => {
    const page = await open()
    vi.stubGlobal('localStorage', undefined)
    account.offline = true
    await page.addWinPoints(132500)
    expect(page.unsent()).toEqual([TODAY])
    expect(page.unsaved.value.kept).toBe(false)
  })

  it('loads the page itself when the browser comes back online', async () => {
    account.offline = true
    const page = await open()
    expect(page.loadError.value).not.toBe('')
    account.offline = false
    listeners.online()
    await settle()
    expect(page.shown()).toEqual(SAVED)
    expect(page.loadError.value).toBe('')
  })

  it('sends a removal even if the save before it seemed to fail', async () => {
    const page = await open()
    account.api.upsertRecord.mockImplementationOnce(async (...args) => {
      await real.upsertRecord(...args)
      throw new Error('connection lost')
    })
    await page.addWinPoints(132500)
    account.offline = true
    await page.removePoint(page.at(TODAY))
    account.offline = false
    await page.retryUnsaved()
    expect(account.saved()).toEqual(SAVED)
    expect(page.shown()).toEqual(SAVED)
  })

  it('deletes the old day of a failed move once the score is saved again', async () => {
    const page = await open()
    account.api.upsertRecord.mockRejectedValueOnce(new Error('offline'))
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-24', y: 119000 })
    await page.onSaveEdit({ index: page.at('2026-12-24'), date: '2026-12-24', y: 119000 })
    expect(Object.keys(account.saved())).toEqual(['2026-11-20', '2026-12-05', '2026-12-24'])
    expect(page.shown()).toEqual(account.saved())
  })

  it('ignores stored data that makes no sense', async () => {
    store.set('season-sprint:world-tour:unsent-scores:v1:user_A', '{"x":{"y":1},"2026-12-26":{"y":"5"},"2026-12-01":3}')
    expect((await open()).shown()).toEqual(SAVED)
    store.set('season-sprint:world-tour:unsent-scores:v1:user_A', 'nonsense')
    expect((await open()).shown()).toEqual(SAVED)
    expect(account.saved()).toEqual(SAVED)
  })
})

describe('whose changes they are', () => {
  async function unsentByA() {
    const page = await open()
    account.offline = true
    await page.addWinPoints(132500)
    return page
  }

  it("does not show or send them for somebody else, and still has them for their owner's next visit", async () => {
    let page = await unsentByA()
    account.offline = false
    clerk.user = { id: 'user_B' }
    page = await reload(page)
    expect(page.shown()).toEqual(SAVED)
    expect(account.saved()).toEqual(SAVED)
    clerk.user = { id: 'user_A' }
    await reload(page)
    expect(account.saved()[TODAY]).toBe(132500)
  })

  it('does not send them when the account changes with the page open', async () => {
    const page = await unsentByA()
    account.offline = false
    clerk.user = { id: 'user_B' }
    listeners.online()
    await settle()
    expect(account.saved()).toEqual(SAVED)
    await page.loadPointsFromAPI() // LineGraph does this on a new user id
    expect(page.shown()).toEqual(SAVED)
    expect(page.unsent()).toEqual([])
  })

  it('does not send them when the account changes while the token is fetched', async () => {
    const page = await open()
    account.api.getAuthorizationHeader.mockImplementationOnce(async () => {
      clerk.user = { id: 'user_B' }
      return 'Bearer b'
    })
    await page.addWinPoints(132500)
    expect(calls('upsertRecord')).toBe(0)
  })

  it("does not apply a click on one person's scores to the next person's", async () => {
    const page = await open()
    clerk.user = { id: 'user_B' }
    await page.removePoint(0)
    await page.clearPoints()
    expect(account.saved()).toEqual(SAVED)
  })

  it('keeps the modes apart', async () => {
    const page = await unsentByA()
    account.offline = false
    const ranked = await reload(page, { mode: 'ranked' })
    expect(ranked.shown()).toEqual({})
    expect(account.saved('ranked')).toEqual({})
    expect(account.saved()).toEqual(SAVED)
  })

  it('stores nothing when it is not known who is signed in', async () => {
    clerk.user = null
    const page = await unsentByA()
    expect(page.unsent()).toEqual([TODAY])
    expect(page.unsaved.value.kept).toBe(false)
    expect(store.size).toBe(0)
  })

  it('never stores a token', async () => {
    await unsentByA()
    expect([...store.values()].join()).not.toContain('Bearer')
  })
})

describe('a change the server refuses', () => {
  it('is not sent again, and the saved score comes back', async () => {
    let page = await open()
    account.api.upsertRecord.mockImplementation(refuse(400))
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-25', y: 1.5 })
    expect(page.shown()).toEqual(SAVED)
    expect(page.unsaved.value).toMatchObject({ unsent: [], rejected: [{ date: '2026-12-25', y: 1.5 }] })
    page = await reload(page)
    expect(calls('upsertRecord')).toBe(1)
    expect(page.unsaved.value.rejected).toHaveLength(1)
    page.dismissUnsaved('rejected')
    expect(page.unsaved.value.rejected).toEqual([])
    expect(kept()).toEqual([])
  })

  it.each([401, 408, 429, 500])('but a %d is', async (status) => {
    const page = await open()
    account.api.upsertRecord.mockImplementation(refuse(status))
    await page.addWinPoints(132500)
    expect(page.unsent()).toEqual([TODAY])
    expect(page.shown()[TODAY]).toBe(132500)
  })

  it('keeps the old day of a move that was refused', async () => {
    const page = await open()
    account.api.upsertRecord.mockImplementation(refuse(400))
    await page.onSaveEdit({ index: page.at('2026-12-25'), date: '2026-12-24', y: -1 })
    expect(page.shown()).toEqual(SAVED)
    expect(account.saved()).toEqual(SAVED)
    expect(page.unsaved.value.rejected.map((c) => c.date)).toEqual(['2026-12-24'])
    account.api.upsertRecord.mockImplementation(real.upsertRecord)
    await page.addPointAtDate('2026-12-24', 118000) // a fresh try: just that score
    expect(page.unsaved.value.rejected).toEqual([])
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-24': 118000 })
  })

  it('does not hold back the good rows of an import', async () => {
    const page = await open()
    const good = (y) => y >= 0
    account.api.bulkUpsertRecords.mockImplementation((rows, ...rest) =>
      rows.every((r) => good(r.winPoints)) ? real.bulkUpsertRecords(rows, ...rest) : refuse(400)(),
    )
    account.api.upsertRecord.mockImplementation((date, y, ...rest) =>
      good(y) ? real.upsertRecord(date, y, ...rest) : refuse(400)(),
    )
    await page.onImportedRows([
      { date: '2026-12-10', y: 100000 },
      { date: '2026-12-11', y: -5 },
      { date: '2026-12-12', y: 102000 },
    ])
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-10': 100000, '2026-12-12': 102000 })
    expect(page.shown()).toEqual(account.saved())
    expect(page.unsaved.value.rejected.map((c) => c.date)).toEqual(['2026-12-11'])
  })

  it('does not blame the correction made while the wrong one was refused', async () => {
    const page = await open()
    let answer
    account.api.upsertRecord.mockImplementationOnce(async () => {
      await new Promise((r) => (answer = r))
      return refuse(400)()
    })
    page.addWinPoints(1.5)
    await settle()
    const second = page.addWinPoints(132500)
    answer()
    await second
    expect(account.saved()[TODAY]).toBe(132500)
    expect(page.unsaved.value.rejected).toEqual([])
  })

  it('counts a score that is already gone as removed', async () => {
    const page = await open()
    account.api.deleteRecord.mockImplementation(refuse(404))
    await page.removePoint(page.at('2026-12-25'))
    expect(page.shown()).not.toHaveProperty('2026-12-25')
    expect(page.unsaved.value.rejected).toEqual([])
  })

  it('gets a fresh token after a 401', async () => {
    const page = await open()
    account.api.upsertRecord.mockImplementationOnce(refuse(401))
    await page.addWinPoints(132500)
    expect(account.saved()[TODAY]).toBe(132500)
    expect(account.api.getAuthorizationHeader).toHaveBeenLastCalledWith({ fresh: true })
    expect(page.unsent()).toEqual([])
  })
})

describe('an old change and a newer score from another device', () => {
  it('keeps the newer score, says so, and lets the person choose', async () => {
    const page = await open()
    account.offline = true
    await page.addWinPoints(132500)
    account.offline = false
    account.give({ [TODAY]: 140000 })
    await page.retryUnsaved()
    expect(account.saved()[TODAY]).toBe(140000)
    expect(page.shown()[TODAY]).toBe(140000)
    expect(page.unsaved.value.conflicts).toEqual([{ date: TODAY, y: 132500, saved: 140000 }])
    await page.overwriteSaved()
    expect(account.saved()[TODAY]).toBe(132500)
    expect(page.unsaved.value.conflicts).toEqual([])
  })

  it('keeps it for good when the person says so', async () => {
    let page = await open()
    account.offline = true
    await page.addWinPoints(132500)
    account.offline = false
    account.give({ [TODAY]: 140000 })
    page = await reload(page)
    page.dismissUnsaved('conflict')
    page = await reload(page)
    expect(page.shown()[TODAY]).toBe(140000)
    expect(page.unsaved.value.conflicts).toEqual([])
  })

  it('delete all only deletes what was on screen', async () => {
    let page = await open()
    account.offline = true
    await page.clearPoints()
    account.offline = false
    account.give({ '2026-12-25': 125000, [TODAY]: 140000 })
    page = await reload(page)
    expect(account.saved()).toEqual({ '2026-12-25': 125000, [TODAY]: 140000 })
    expect(page.shown()).toEqual(account.saved())
    expect(page.unsaved.value.conflicts).toEqual([{ date: '2026-12-25', y: null, saved: 125000 }])
    expect(calls('deleteAllRecords')).toBe(1) // the first try
  })

  it('is no conflict when our own save had arrived after all', async () => {
    const page = await open()
    account.api.upsertRecord.mockImplementationOnce(async (...args) => {
      await real.upsertRecord(...args)
      throw new Error('connection lost')
    })
    await page.addWinPoints(132500)
    account.offline = true
    await page.addWinPoints(132900)
    account.offline = false
    await page.retryUnsaved()
    expect(account.saved()[TODAY]).toBe(132900)
    expect(page.unsaved.value.conflicts).toEqual([])
  })
})

describe('quick changes (#216)', () => {
  it('removes a score that was still being saved', async () => {
    const page = await open()
    const release = slowAnswer('upsertRecord')
    page.addWinPoints(132500)
    await settle()
    const removing = page.removePoint(page.at(TODAY))
    live.onUpsert(record(TODAY, 132500)) // the echo of the save
    expect(page.shown()).toEqual(SAVED)
    release()
    await removing
    expect(account.saved()).toEqual(SAVED)
    expect(page.shown()).toEqual(SAVED)
  })

  it('moves a score that was still being saved', async () => {
    const page = await open()
    const release = slowAnswer('upsertRecord')
    page.addWinPoints(132500)
    await settle()
    const moving = page.onSaveEdit({ index: page.at(TODAY), date: '2026-12-24', y: 132500 })
    release()
    await moving
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-24': 132500 })
    expect(page.shown()).toEqual(account.saved())
  })

  it('ends on the last of two quick saves', async () => {
    const page = await open()
    const release = slowRequest('upsertRecord')
    page.addWinPoints(120000)
    await settle()
    const second = page.addWinPoints(132500)
    expect(page.shown()[TODAY]).toBe(132500)
    await settle()
    release()
    await second
    await settle()
    expect(account.saved()[TODAY]).toBe(132500)
    expect(page.shown()[TODAY]).toBe(132500)
  })

  it('keeps a score added while the page was loading, and saves it straight away', async () => {
    const release = slowAnswer('getRecords')
    const page = await open({ wait: false })
    await settle()
    await page.addWinPoints(132500)
    expect(account.saved()[TODAY]).toBe(132500)
    release()
    await page.loading
    expect(page.shown()).toEqual({ ...SAVED, [TODAY]: 132500 })
  })

  it('keeps the order when the page is left and opened again', async () => {
    let page = await open()
    const release = slowRequest('upsertRecord')
    page.addWinPoints(120000)
    await settle()
    page = await reload(page)
    const second = page.addWinPoints(132500)
    await settle()
    release()
    await second
    await settle()
    expect(account.saved()[TODAY]).toBe(132500)
  })

  it('does not wait forever for an answer', async () => {
    const page = await open()
    fakeTimers()
    account.api.upsertRecord.mockImplementationOnce(() => new Promise(() => {}))
    page.addWinPoints(120000)
    await vi.advanceTimersByTimeAsync(1000)
    page.addPointAtDate('2026-12-24', 118000)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(page.unsent()).toEqual(['2026-12-24', TODAY])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(account.saved()).toEqual({ ...SAVED, '2026-12-24': 118000, [TODAY]: 120000 })
    expect(page.unsent()).toEqual([])
  })
})

describe('live updates (#213)', () => {
  it('fetches missed scores once when reconnected, without a loading state', async () => {
    const page = await open()
    const before = calls('getRecords')
    account.give({ [TODAY]: 140000 })
    account.records = account.records.filter((r) => !r.date.startsWith('2026-12-05'))
    live.onStatus('connected')
    expect(page.isLoading.value).toBe(false)
    expect(page.shown()).toEqual(SAVED)
    await settle()
    expect(page.shown()).toEqual({ '2026-11-20': 69000, '2026-12-25': 119000, [TODAY]: 140000 })
    expect(calls('getRecords')).toBe(before + 1)
  })

  it('keeps a change that is on its way when reconnected', async () => {
    const page = await open()
    const release = slowRequest('upsertRecord')
    const adding = page.addWinPoints(132500)
    await settle()
    live.onStatus('connected')
    await settle()
    expect(page.shown()[TODAY]).toBe(132500)
    release()
    await adding
    expect(page.shown()).toEqual({ ...SAVED, [TODAY]: 132500 })
  })

  it('tries again when that fetch fails', async () => {
    const page = await open()
    fakeTimers()
    account.give({ [TODAY]: 140000 })
    account.api.getRecords.mockRejectedValueOnce(new Error('offline'))
    live.onStatus('connected')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(page.shown()[TODAY]).toBe(140000)
  })

  it('is not fooled by late echoes of our own saves', async () => {
    const page = await open()
    await page.addWinPoints(120000)
    await page.addWinPoints(132500)
    live.onUpsert(record(TODAY, 120000))
    expect(page.shown()[TODAY]).toBe(132500)
    await settle()
    expect(page.shown()[TODAY]).toBe(132500)

    await page.clearPoints()
    await page.addWinPoints(1000)
    live.onDeleteAll({ mode: 'world-tour' })
    live.onUpsert(record('2026-12-25', 119000))
    await settle()
    expect(page.shown()).toEqual({ [TODAY]: 1000 })
  })

  it('keeps an event that arrives while the scores are being fetched', async () => {
    const page = await open()
    const release = slowAnswer('getRecords')
    live.onStatus('connected')
    await settle()
    account.give({ [TODAY]: 140000 })
    live.onUpsert(record(TODAY, 140000)) // e.g. saved by the screen tracker
    release()
    await settle()
    expect(page.shown()[TODAY]).toBe(140000)
  })
})

describe('counting how scores are saved (#355)', () => {
  it('counts one for each time by hand and one for an import', async () => {
    const page = await open()
    countUse.mockClear()
    await page.addWinPoints(132500)
    await page.onSaveEdit({ index: page.at(TODAY), date: TODAY, y: 132600 })
    await page.onImportedRows([
      { date: '2026-12-01', y: 100 },
      { date: '2026-12-02', y: 200 },
    ])
    await page.removePoint(page.at('2026-12-01'))
    expect(countUse.mock.calls).toEqual([['saved-hand'], ['saved-hand'], ['saved-import']])
  })

  it('counts nothing that is not saved', async () => {
    const page = await open()
    countUse.mockClear()
    account.offline = true
    await page.addWinPoints(132500)
    expect(countUse).not.toHaveBeenCalled()
  })
})
