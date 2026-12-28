// The page before the scores are in, and when they can't be loaded (#259, #268).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const { account } = await vi.hoisted(async () => ({ account: (await import('./helpers/account')).createAccount() }))
vi.mock('@/services/api', () => account.api)
vi.mock('@/services/liveUpdates', () => ({ connectLiveUpdates: async () => ({ close() {} }) }))
vi.mock('@clerk/vue', () => ({
  useAuth: () => {
    throw new Error('no Clerk')
  },
}))
vi.mock('@/utils/season', () => ({ loadSeasonJson: vi.fn() }))
import { loadSeasonJson } from '@/utils/season'
import { setAppModeForTests } from '@/composables/useAppMode'
import LineGraph from '@/components/LineGraph.vue'
import WT_RANKS from '@/data/worldTourRanks.json'
import { start } from './helpers/component'

const SEASON = { name: 'Season 12', start: '2026-10-20T00:00:00.000Z', end: '2027-02-04T00:00:00.000Z' }
const SEASONS = { seasons: [SEASON], currentSeason: SEASON }
const HIDDEN_HOME = /<section class="app-home"[^>]*visibility:\s*hidden/

let graph, comeBack
const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve))
  await nextTick()
}
function open() {
  graph = start(LineGraph, { storageKey: 'world-tour', goalOptions: WT_RANKS })
}

beforeEach(() => {
  account.reset()
  account.give({ '2026-12-25': 119000 })
  vi.mocked(loadSeasonJson).mockResolvedValue(SEASONS)
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
  vi.stubGlobal('document', {
    readyState: 'complete',
    hidden: false,
    addEventListener: (type, fn) => (comeBack = fn),
    removeEventListener() {},
  })
  vi.stubGlobal('requestAnimationFrame', (fn) => fn())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  graph.stop()
  setAppModeForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('does not take someone for signed out while the seasons are loading', async () => {
  let answer
  vi.mocked(loadSeasonJson).mockReturnValue(new Promise((resolve) => (answer = resolve)))
  open()
  await settle()
  let html = await graph.html()
  for (const text of ['Sign in to save', 'Interactive Line Graph', 'No points logged today']) {
    expect(html).not.toContain(text)
  }
  answer(SEASONS)
  await settle()
  html = await graph.html()
  expect(html).toContain('Season 12')
  expect(html).toContain('No points logged today')
  expect(html).not.toContain('Sign in to save')
})

it('still says so to someone who is signed out', async () => {
  account.signedIn = false
  open()
  await settle()
  expect(await graph.html()).toContain('Sign in to save')
})

it('shows no numbers on the phone until the scores are in, and a way to try again', async () => {
  setAppModeForTests({ app: true })
  account.offline = true
  open()
  await settle()
  let html = await graph.html()
  expect(html).toMatch(HIDDEN_HOME)
  expect(html).toContain('Failed to load data.')
  expect(html).toContain('Try again')

  account.offline = false
  await graph.vm.reloadScores()
  await settle()
  html = await graph.html()
  expect(html).not.toMatch(HIDDEN_HOME)
  expect(html).toContain('119,000')
  expect(html).not.toContain('Try again')
})

it('tries again when the page comes back to the front', async () => {
  account.offline = true
  open()
  await settle()
  expect(graph.vm.isLoaded).toBe(false)
  account.offline = false
  document.hidden = true
  comeBack()
  await settle()
  expect(graph.vm.isLoaded).toBe(false)
  document.hidden = false
  comeBack()
  await settle()
  expect([graph.vm.isLoaded, graph.vm.loadError]).toEqual([true, ''])
})
