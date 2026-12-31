// Counting how Season Sprint is used (#355), the numbers on the Admin page, and the message
// about a dropped tracker.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { start } from './helpers/component'

const api = vi.hoisted(() => ({ addUse: vi.fn(), adminGetUsage: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)
const tracker = vi.hoisted(() => ({ state: null, start: vi.fn(), settle: vi.fn(), flags: { screenTracker: true } }))
vi.mock('@/tracker/trackerRuns', () => ({ settleRuns: tracker.settle }))
vi.mock('@/composables/useFlags', () => ({ useFlags: () => ({ flags: tracker.flags }) }))
vi.mock('@/composables/useScreenTracker', async () => {
  tracker.state = (await import('vue')).reactive({ status: 'idle' })
  return { useScreenTracker: () => ({ state: tracker.state, start: tracker.start, isSupported: () => true }) }
})
import { countOpened, countUse } from '@/services/usage'
import AdminUsage from '@/components/AdminUsage.vue'
import TrackerDroppedNotice from '@/components/TrackerDroppedNotice.vue'

let store, installed
const tick = () => new Promise((resolve) => setImmediate(resolve))
beforeEach(() => {
  api.addUse.mockReset().mockResolvedValue()
  api.getAuthorizationHeader.mockReset().mockResolvedValue('Bearer t')
  store = new Map()
  installed = false
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: installed }), navigator: {} })
})
afterEach(() => vi.unstubAllGlobals())

it('never throws, and counts nothing for somebody signed out', async () => {
  expect(await countUse('saved-hand')).toBe(true)
  api.addUse.mockRejectedValueOnce(new Error('down'))
  expect(await countUse('saved-hand')).toBe(false)
  api.getAuthorizationHeader.mockResolvedValueOnce(null)
  expect(await countUse('saved-hand')).toBe(false)
  expect(api.addUse).toHaveBeenCalledTimes(2)
})

it('counts an opening once a day, and again if it failed', async () => {
  api.addUse.mockRejectedValueOnce(new Error('down'))
  await countOpened()
  await countOpened()
  await countOpened()
  expect(api.addUse.mock.calls.map(([name]) => name)).toEqual(['opened-browser', 'opened-browser'])
  installed = true
  await countOpened()
  expect(api.addUse).toHaveBeenLastCalledWith('opened-installed', 'Bearer t')
  store.forEach((_, key) => store.set(key, '2026-01-01'))
  await countOpened()
  expect(api.addUse).toHaveBeenCalledTimes(4)
})

const none = Object.fromEntries(
  ['opened-installed', 'opened-browser', 'saved-tracker', 'saved-hand', 'saved-import', 'tracker-started']
    .concat(['tracker-saved', 'tracker-stopped', 'tracker-share-ended', 'tracker-closed', 'tracker-dropped'])
    .map((name) => [name, 0]),
)
async function usage() {
  const page = start(AdminUsage)
  await tick()
  const html = (await page.html()).replace(/<!--.*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  page.stop()
  return html
}

it('shows each number with its share', async () => {
  const last30 = { ...none, 'saved-tracker': 30, 'saved-hand': 10, 'tracker-started': 20, 'tracker-saved': 15 }
  Object.assign(last30, { 'tracker-stopped': 9, 'tracker-dropped': 1 })
  api.adminGetUsage.mockResolvedValue({ last30, before: none, since: '2026-12-31' })
  const html = await usage()
  expect(html).toContain('Screen tracker 30 75% 0')
  expect(html).toContain('Started 20 0')
  expect(html).toContain('Saved a score 15 75% 0')
  expect(html).toContain('Dropped 1 10% 0')
  expect(html).not.toMatch(/NaN|undefined/)
})

it('says when nothing is counted yet, or it could not load', async () => {
  api.adminGetUsage.mockResolvedValue({ last30: none, before: none, since: null })
  expect(await usage()).toContain('Nothing counted yet')
  api.adminGetUsage.mockRejectedValue(new Error('down'))
  expect(await usage()).toContain('Couldn&#39;t load')
})

it('tells that the tracker was dropped until it runs again', async () => {
  tracker.settle.mockResolvedValue(Date.now() - 60_000)
  const page = start(TrackerDroppedNotice)
  await tick()
  expect(await page.html()).toContain('stopped unexpectedly at about')
  page.vm.begin()
  expect(tracker.start).toHaveBeenCalledOnce()
  tracker.state.status = 'starting' // still there if the sharing is cancelled
  await tick()
  expect(await page.html()).toContain('stopped unexpectedly')
  tracker.state.status = 'running'
  await tick()
  expect(await page.html()).not.toContain('stopped unexpectedly')
  page.stop()
  tracker.state.status = 'idle'
})

it('says nothing without a dropped run, or without the tracker', async () => {
  for (const [at, flag] of [
    [null, true],
    [Date.now(), false],
  ]) {
    tracker.settle.mockResolvedValue(at)
    tracker.flags.screenTracker = flag
    const page = start(TrackerDroppedNotice)
    await tick()
    expect(await page.html()).not.toContain('unexpectedly')
    page.stop()
  }
})

it('asks again when admins are included, and ignores a late answer from before', async () => {
  const { nextTick, reactive } = await import('vue')
  const answers = []
  api.adminGetUsage.mockReset().mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  const props = reactive({ withAdmins: false })
  const page = start({ ...AdminUsage, setup: (_, context) => AdminUsage.setup(props, context) })
  await tick()
  props.withAdmins = true
  await nextTick()
  await tick()
  expect(api.adminGetUsage.mock.calls.map(([withAdmins]) => withAdmins)).toEqual([false, true])
  answers[1]({ since: 'with' })
  await tick()
  answers[0]({ since: 'without' })
  await tick()
  expect(page.vm.counts.since).toBe('with')
  page.stop()
})
