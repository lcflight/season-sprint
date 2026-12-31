// How runs of the screen tracker end, also when the page couldn't say so (#355).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const count = vi.hoisted(() => vi.fn())
vi.mock('@/services/usage', () => ({ countUse: count }))

let store, held, page, runs
/** Another page, or this one after a reload: same browser, nothing in memory. */
async function newPage() {
  vi.resetModules()
  page = {}
  vi.stubGlobal('window', {
    addEventListener: (type, fn) => (page[type] = fn),
    removeEventListener: (type) => delete page[type],
  })
  runs = await import('@/tracker/trackerRuns')
}
/** The browser kills the page: its locks go, and nobody is told. */
const kill = () => held.clear()
const settle = () => vi.advanceTimersByTimeAsync(5)
const counted = () => count.mock.calls.map(([name]) => name)
const notes = () => Object.keys(store)

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-31T20:00:00Z') })
  count.mockReset().mockResolvedValue(true)
  held = new Set()
  store = {}
  Object.defineProperties(store, {
    getItem: { value: (k) => store[k] ?? null },
    setItem: { value: (k, v) => void (store[k] = String(v)), configurable: true },
    removeItem: { value: (k) => void delete store[k] },
  })
  vi.stubGlobal('localStorage', store)
  vi.stubGlobal('navigator', {
    locks: {
      async request(name, fn) {
        await null
        held.add(name)
        try {
          return await fn()
        } finally {
          held.delete(name)
        }
      },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
    },
  })
  await newPage()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('counts a run that is stopped, once, and that it saved a score, once', async () => {
  const run = runs.beginRun()
  await settle()
  run.saved()
  run.saved()
  run.end('tracker-stopped')
  run.end('tracker-share-ended') // the worker says so too
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-saved', 'tracker-stopped'])
  expect(notes()).toEqual([])
  expect(await runs.settleRuns()).toBeNull()
})

it('finds a dropped run on the next visit, and tells when it was last seen, once', async () => {
  runs.beginRun()
  await vi.advanceTimersByTimeAsync(10 * 60_000 + 10_000)
  kill()
  vi.clearAllTimers()
  vi.setSystemTime(new Date('2027-01-02T20:00:00Z'))
  await newPage()
  expect(new Date(await runs.settleRuns()).toISOString()).toBe('2026-12-31T20:10:00.000Z')
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-dropped'])
  expect(await runs.settleRuns()).toBeNull()
  await settle()
  expect(count).toHaveBeenCalledTimes(2)
})

it('knows a closed tab from a dropped one', async () => {
  runs.beginRun()
  await settle()
  page.pagehide()
  kill()
  vi.clearAllTimers()
  await newPage()
  expect(await runs.settleRuns()).toBeNull()
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-closed'])
})

it('goes on when the page was only put aside', async () => {
  const run = runs.beginRun()
  await settle()
  page.pagehide()
  page.pageshow()
  await runs.settleRuns()
  run.end('tracker-share-ended')
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-share-ended'])
})

it('leaves a run in another tab alone, and says nothing while the tracker runs again', async () => {
  runs.beginRun()
  await settle()
  kill()
  vi.clearAllTimers()
  await newPage()
  runs.beginRun()
  await settle()
  await newPage()
  expect(await runs.settleRuns()).toBeNull()
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-started', 'tracker-dropped'])
  expect(notes()).toHaveLength(1)
})

it('tries again on the next visit what could not be counted, without telling twice', async () => {
  runs.beginRun()
  await settle()
  kill()
  vi.clearAllTimers()
  count.mockResolvedValue(false)
  await newPage()
  expect(await runs.settleRuns()).not.toBeNull()
  await settle()
  expect(notes()).toHaveLength(1)
  count.mockReset().mockResolvedValue(true)
  await newPage()
  expect(await runs.settleRuns()).toBeNull()
  await settle()
  expect(counted()).toEqual(['tracker-dropped'])
  expect(notes()).toEqual([])
})

it('only tells of the last 7 days, and forgets after 30', async () => {
  for (const [days, names] of [
    [8, ['tracker-started', 'tracker-dropped']],
    [31, ['tracker-started']],
  ]) {
    count.mockClear()
    runs.beginRun()
    await settle()
    kill()
    const later = Date.now() + days * 86_400_000
    vi.clearAllTimers() // this also turns the clock back
    vi.setSystemTime(later)
    await newPage()
    expect(await runs.settleRuns()).toBeNull()
    await settle()
    expect(counted()).toEqual(names)
    expect(notes()).toEqual([])
  }
})

it('never gets in the way of the tracker: without storage, locks or a window', async () => {
  Object.defineProperty(store, 'setItem', {
    value: () => {
      throw new Error('blocked')
    },
  })
  let run = runs.beginRun()
  await settle()
  run.end('tracker-stopped')
  await settle()
  expect(counted()).toEqual(['tracker-started', 'tracker-stopped'])

  vi.stubGlobal('navigator', {})
  vi.stubGlobal('window', undefined)
  run = runs.beginRun()
  run.end('tracker-stopped')
  expect(await runs.settleRuns()).toBeNull()
  expect(count).toHaveBeenCalledTimes(4)
})
