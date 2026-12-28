// The tracker skips a score that is already saved. "Already saved" must come
// from the server: a point the user deleted has to be saved again.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { upsertRecord, getRecords } = vi.hoisted(() => ({ upsertRecord: vi.fn(), getRecords: vi.fn() }))
vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => 'Bearer t',
  getRecords,
  upsertRecord,
  shareBadgeSample: vi.fn(),
  countSharedBadgeSamples: vi.fn(),
  deleteSharedBadgeSamples: vi.fn(),
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: async () => ({}) }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: async () => ({ seasons: [] }) }))

const TOTAL = 75053
let worker
let server // saved World Tour records
let tracker

beforeEach(async () => {
  server = []
  const store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  })
  vi.stubGlobal(
    'MediaStreamTrackProcessor',
    class {
      readable = {}
    },
  )
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        worker = this
      }
      postMessage(m) {
        if (m.type === 'init') setTimeout(() => this.onmessage({ data: { type: 'ready' } }))
      }
      terminate() {}
    },
  )
  getRecords.mockReset().mockImplementation(async (auth, mode) => (mode === 'world-tour' ? [...server] : []))
  upsertRecord.mockReset().mockImplementation(async (date, winPoints) => {
    const record = { id: 'a', date: `${date}T00:00:00.000Z`, winPoints }
    server = [record]
    return { record }
  })
  tracker = await import('@/composables/useScreenTracker')
  vi.stubGlobal('document', { hidden: false, title: '' })
})
afterEach(() => {
  tracker.stop()
  vi.unstubAllGlobals()
})

let at = 0
function show(times = 2) {
  for (let i = 0; i < times; i++) {
    const reading = {
      screen: 'modes',
      header: 'world_tour',
      mode: 'world-tour',
      value: 3053,
      maxValue: 18000,
      tier: null,
      total: TOTAL,
      needsBadge: false,
      badge: null,
      shown: { value: 3053, maxValue: 18000 },
      verdict: 'world_tour: 3053 / 18000',
    }
    worker.onmessage({ data: { type: 'reading', ms: 1, width: 2560, height: 1440, at: ++at, reading } })
  }
}
async function start() {
  const track = { getSettings: () => ({}), addEventListener() {}, stop() {} }
  await tracker.start({ stream: { getVideoTracks: () => [track], getTracks: () => [track] } })
}
const settle = () => new Promise((r) => setTimeout(r, 20))
const logged = (text) => tracker.useScreenTracker().state.log.some((l) => l.text.includes(text))

it('saves the same score again after its point was deleted', async () => {
  await start()
  await settle()
  show()
  await vi.waitFor(() => expect(upsertRecord).toHaveBeenCalledTimes(1))
  await settle()
  tracker.stop()

  server = [] // deleted in the app
  await start()
  show() // straight away, before the saved scores have arrived
  await settle()
  show()
  await vi.waitFor(() => expect(upsertRecord).toHaveBeenCalledTimes(2))
  expect(upsertRecord.mock.calls[1][1]).toBe(TOTAL)
})

it('leaves a score alone while it is still saved', async () => {
  server = [{ id: 'a', date: '2026-12-25T00:00:00.000Z', winPoints: TOTAL }]
  await start()
  show()
  await settle()
  show()
  await settle()
  expect(upsertRecord).not.toHaveBeenCalled()
  expect(logged('unchanged')).toBe(true)
})

it('still saves when the saved scores cannot be fetched', async () => {
  getRecords.mockRejectedValue(new Error('offline'))
  await start()
  await settle()
  show()
  await vi.waitFor(() => expect(upsertRecord).toHaveBeenCalledTimes(1))
})

it('ignores a slow answer from a run that was stopped', async () => {
  let answer
  getRecords.mockImplementation((auth, mode) =>
    mode === 'world-tour' ? new Promise((r) => (answer = r)) : Promise.resolve([]),
  )
  await start()
  await settle()
  const old = answer
  tracker.stop()
  old([{ id: 'a', date: '2026-12-25T00:00:00.000Z', winPoints: TOTAL }]) // since deleted
  await settle()
  await start()
  await settle()
  answer([])
  await settle()
  show()
  await vi.waitFor(() => expect(upsertRecord).toHaveBeenCalledTimes(1))
})
