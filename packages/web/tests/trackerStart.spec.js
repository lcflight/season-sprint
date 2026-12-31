// Starting the tracker when something goes wrong (#255), and sharing badge pictures (#253, #254).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

const api = vi.hoisted(() => ({ share: vi.fn(), remove: vi.fn(), files: null, encode: null }))
vi.mock('@/services/api', () => ({
  getAuthorizationHeader: async () => 'Bearer t',
  getRecords: async () => [],
  upsertRecord: async () => ({}),
  shareBadgeSample: api.share,
  countSharedBadgeSamples: async () => ({ count: 2 }),
  deleteSharedBadgeSamples: api.remove,
}))
vi.mock('@/tracker/templateFiles', () => ({ loadTemplateFiles: () => api.files }))
vi.mock('@/utils/season', () => ({ loadSeasonJson: async () => ({ seasons: [] }) }))
vi.mock('@/tracker/badgeSharing', async (original) => ({ ...(await original()), encodeThumb: () => api.encode }))

const user = vi.hoisted(() => ({ id: 'dev' }))
vi.mock('@/services/scoreSync', async (original) => ({ ...(await original()), currentUser: () => user.id }))

const SHARE = 'season-sprint:screen-tracker:share-badges:dev'
let store, worker, answer, tracker, clock, track, onStorage
beforeEach(async () => {
  vi.resetModules()
  clock = 100000
  user.id = 'dev'
  store = new Map()
  answer = (w) => w.onmessage({ data: { type: 'ready' } })
  api.files = Promise.resolve({})
  api.encode = Promise.resolve({ image: 'x', imageType: 'image/webp' })
  api.share.mockReset().mockResolvedValue({})
  api.remove.mockReset().mockResolvedValue({ deleted: 2 })
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  })
  vi.stubGlobal('window', {
    location: { origin: 'https://example.test' },
    addEventListener: (type, fn) => type === 'storage' && (onStorage = fn),
    matchMedia: () => ({ matches: false }),
  })
  vi.stubGlobal('document', { hidden: false, title: '' })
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
        if (m.type === 'init') setTimeout(() => answer(this))
      }
      terminate() {}
    },
  )
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  track = { getSettings: () => ({}), addEventListener: (e, fn) => (track.end = fn), stop: vi.fn() }
})
afterEach(() => {
  tracker?.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const stream = () => ({ getVideoTracks: () => [track], getTracks: () => [track] })
const settle = () => new Promise((r) => setTimeout(r, 15))
async function load() {
  tracker = await import('@/composables/useScreenTracker')
  return tracker.useScreenTracker().state
}
const refuse = (name, message) =>
  vi.stubGlobal('navigator', {
    userAgent: '',
    mediaDevices: { getDisplayMedia: () => Promise.reject(Object.assign(new Error(message), { name })) },
  })

describe('starting', () => {
  it('says why the screen could not be shared, unless it was cancelled', async () => {
    const state = await load()
    for (const [name, message] of [
      ['NotReadableError', 'Could not start video source'],
      ['NotAllowedError', 'Permission denied by system'],
    ]) {
      refuse(name, message)
      await tracker.start()
      expect([state.status, state.error]).toEqual(['error', `Couldn't share the screen: ${message}`])
    }
    refuse('NotAllowedError', 'Permission denied')
    await tracker.start()
    expect([state.status, state.error]).toEqual(['idle', ''])
  })
  it('just stops when sharing ends while loading', async () => {
    const state = await load()
    let loaded
    api.files = new Promise((r) => (loaded = r))
    const run = tracker.start({ stream: stream() })
    track.end()
    loaded({})
    expect([state.status, state.error]).toEqual(['idle', ''])
    // Another start isn't disturbed by the first one.
    api.files = Promise.resolve({})
    await tracker.start({ stream: stream() })
    expect(state.status).toBe('running')
    worker.onerror({ message: 'late' })
    expect(state.status).toBe('running')
    void run
  })
  it("stops sharing and says so when its files don't load", async () => {
    const state = await load()
    answer = (w) => w.onerror({})
    await tracker.start({ stream: stream() })
    expect(state.error).toMatch(/files didn't load.*reload this page/)
    expect(track.stop).toHaveBeenCalled()
  })
  it('gives up when nothing answers', async () => {
    const state = await load()
    vi.useFakeTimers()
    api.files = new Promise(() => {})
    const run = tracker.start({ stream: stream() })
    await vi.advanceTimersByTimeAsync(29000)
    expect(state.status).toBe('starting')
    await vi.advanceTimersByTimeAsync(2000)
    await run
    expect(state.status).toBe('error')
  })
})

describe('sharing badge pictures', () => {
  /** A World Tour score that names its badge, 31 seconds after the last (it learns every 30). */
  async function read(mode = 'world-tour') {
    const numbers = mode === 'ranked' ? [20100, 22499, 20100] : [500, 20000, 68500]
    const [value, maxValue, total] = numbers
    const reading = { screen: 'modes', header: mode, mode, value, maxValue, total, tier: 4, needsBadge: false }
    reading.shown = { value, maxValue }
    reading.badge = { tier: 4, desc: Array(672).fill(9), thumb: { w: 1, h: 1, data: [0, 0, 0, 0] } }
    clock += 31000
    worker.onmessage({ data: { type: 'reading', ms: 1, width: 1, height: 1, at: clock, reading } })
    await settle()
  }
  async function sharing() {
    store.set(SHARE, '1')
    const state = await load()
    await tracker.start({ stream: stream() })
    await settle()
    return state
  }

  it('stops when it is turned off in another tab', async () => {
    const state = await sharing()
    store.delete(SHARE)
    await read()
    expect(api.share).not.toHaveBeenCalled()
    expect(state.shareBadges).toBe(false)
    store.set(SHARE, '1')
    onStorage({ key: SHARE })
    expect(state.shareBadges).toBe(true)
  })
  it('is off for the next account in the same browser (#277)', async () => {
    const state = await sharing()
    expect(state.shareBadges).toBe(true)
    user.id = 'ben'
    tracker.useScreenTracker()
    expect(state.shareBadges).toBe(false)
    await read()
    expect(api.share).not.toHaveBeenCalled()
    tracker.setShareBadges(true)
    expect([...store.keys()].filter((k) => k.includes('share-badges'))).toEqual([SHARE, SHARE.replace('dev', 'ben')])
  })
  it('ignores the setting from when it was not kept per account', async () => {
    store.set('season-sprint:screen-tracker:share-badges', '1')
    expect((await load()).shareBadges).toBe(false)
  })
  it('stops even when it is turned off while a picture is being made', async () => {
    await sharing()
    let made
    api.encode = new Promise((r) => (made = r))
    await read()
    store.delete(SHARE)
    made({})
    await settle()
    expect(api.share).not.toHaveBeenCalled()
  })
  it('waits a minute after a failure, then shares it', async () => {
    const state = await sharing()
    api.share.mockRejectedValueOnce(new Error('HTTP 500'))
    await read()
    await read()
    expect(api.share).toHaveBeenCalledTimes(1)
    expect(state.log.filter((l) => l.text.includes("Couldn't share"))).toHaveLength(1)
    await read()
    await read()
    expect(api.share).toHaveBeenCalledTimes(2)
  })
  it('shares the same badge once in each mode', async () => {
    await sharing()
    await tracker.useScreenTracker() // same run
    for (const mode of ['world-tour', 'ranked', 'world-tour', 'ranked']) await read(mode)
    expect(api.share.mock.calls.map(([s]) => s.mode)).toEqual(['world-tour', 'ranked'])
  })
  it("says when shared pictures couldn't be deleted", async () => {
    vi.stubGlobal('navigator', { userAgent: '' })
    await load()
    const { start } = await import('./helpers/component')
    const { default: Card } = await import('@/components/ScreenTrackerCard.vue')
    const card = start(Card)
    api.remove.mockRejectedValueOnce(new Error('offline'))
    await card.vm.deleteShared()
    expect(await card.html()).toContain('still shared. Try again.')
    await card.vm.deleteShared()
    expect(await card.html()).not.toContain('still shared')
    card.stop()
  })
})

it('asks about a badge on every page (#256)', async () => {
  await load()
  const { default: Prompt } = await import('@/components/TrackerBadgePrompt.vue')
  expect(await renderToString(createSSRApp(Prompt))).not.toContain('dialog')
  const body = await import('fs').then((fs) => fs.readFileSync(`${__dirname}/../src/components/AppBody.vue`, 'utf8'))
  expect(body).toMatch(/<router-view \/>\s+<TrackerLaunchPrompt \/>\s+<TrackerBadgePrompt \/>/)
})

it('loads when the browser blocks site data (#285)', async () => {
  vi.stubGlobal('localStorage', undefined)
  Object.defineProperty(global, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Access is denied for this document')
    },
  })
  const state = await load()
  expect(state.shareBadges).toBe(false)
  tracker.setShareBadges(true)
  tracker.useScreenTracker()
  expect(state.shareBadges).toBe(true) // for this page only
})

it('counts how a run ended: by the player, or as the sharing ended (#355)', async () => {
  const ends = []
  vi.doMock('@/tracker/trackerRuns', () => ({ beginRun: () => ({ saved() {}, end: (why) => ends.push(why) }) }))
  try {
    const state = await load()
    await tracker.start({ stream: stream() })
    expect(state.status).toBe('running')
    tracker.stop()
    tracker.stop()
    await tracker.start({ stream: stream() })
    track.end()
    expect(ends).toEqual(['tracker-stopped', 'tracker-share-ended'])
  } finally {
    vi.doUnmock('@/tracker/trackerRuns')
  }
})
