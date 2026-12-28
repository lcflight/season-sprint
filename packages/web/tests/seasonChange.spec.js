// The days around the next season change, 4 February 2027, on a page that stays open
// and one that is opened then, with the wiki on time or not (#223, #224, #226).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import WT_RANKS_BY_SEASON from '@/data/worldTourRanksBySeason.json'
import { start } from './helpers/component'

const season = (name, from, to) => ({
  name,
  start: `${from}T00:00:00.000Z`,
  end: to && `${to}T00:00:00.000Z`,
})
const S11 = season('Season 11', '2026-07-09', '2026-10-20')
const S12 = season('PRIME TIME', '2026-10-20', '2027-02-04')
const S13 = season('Season 13', '2027-02-04', '2027-05-20')
const S13_OPEN = season('Season 13', '2027-02-04', null)
const UPCOMING = 'Upcoming season'

let graph
let listeners
/** What the server answers. Its currentSeason is always the old one: it may be out of date. */
const wiki = (...seasons) => vi.mocked(loadSeasonJson).mockResolvedValue({ seasons, currentSeason: S12 })
const at = (local) => vi.setSystemTime(new Date(local))
/** Let everything that can happen now, happen. */
const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve))
  await nextTick()
}
async function comeBack(local) {
  if (local) at(local)
  listeners.forEach((f) => f())
  await settle()
}
async function open() {
  graph?.stop()
  graph = start(LineGraph, {
    storageKey: 'world-tour',
    goalOptions: WT_RANKS,
    seasonGoalOptions: WT_RANKS_BY_SEASON,
  })
  await settle()
  expect(graph.vm.isLoaded).toBe(true)
  return graph.vm
}
const shown = (vm) => [vm.displayTitle, vm.plan.total]
const html = async () => (await graph.html()).replaceAll('&#39;', "'")
const told = (name) => graph.emitted.filter(([n]) => n === name).map(([, v]) => v)

beforeEach(() => {
  account.reset()
  account.give({ '2026-10-10': 1875, '2027-02-01': 396000, '2027-02-03': 420000 })
  vi.useFakeTimers({ now: new Date('2027-02-03T12:00:00'), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const store = new Map()
  listeners = new Set()
  vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
  vi.stubGlobal('document', {
    readyState: 'complete',
    hidden: false,
    activeElement: null,
    addEventListener: (name, f) => listeners.add(f),
    removeEventListener: (name, f) => listeners.delete(f),
  })
  vi.stubGlobal('requestAnimationFrame', (fn) => fn())
  wiki(S11, S12, S13)
})
afterEach(() => {
  graph?.stop()
  graph = null
  setAppModeForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  process.env.TZ = 'UTC'
})

describe.each(['Pacific/Honolulu', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo', 'Pacific/Auckland'])(
  'in %s',
  (zone) => {
    beforeEach(() => {
      process.env.TZ = zone
      at('2027-02-03T23:59:00')
    })
    const midnight = async () => {
      await vi.advanceTimersByTimeAsync(60_000)
      await settle()
    }

    it('a page left open moves to the new season at midnight', async () => {
      const vm = await open()
      expect([...shown(vm), vm.viewedEnd]).toEqual(['PRIME TIME', 420000, '2027-02-03'])
      await midnight()
      expect([...shown(vm), vm.viewedStart, vm.viewedEnd]).toEqual(['Season 13', 0, '2027-02-04', '2027-05-19'])
      await vm.addWinPoints(5000)
      await nextTick()
      expect([vm.plan.total, vm.todayGain, vm.scaledPoints.length]).toEqual([5000, 5000, 1])
    })

    it('waits for a late wiki, and shows the season when it comes', async () => {
      wiki(S11, S12)
      const vm = await open()
      await midnight()
      expect([...shown(vm), vm.awaitingNewSeason]).toEqual([UPCOMING, 0, true])
      await vm.addWinPoints(5000)
      expect(vm.plan.total).toBe(5000)
      wiki(S11, S12, S13)
      await comeBack('2027-02-04T18:00:00')
      expect([...shown(vm), vm.isViewingPastSeason]).toEqual(['Season 13', 5000, false])
    })

    it('shows a season without an end date, and its real end once known', async () => {
      wiki(S11, S12, S13_OPEN)
      const vm = await open()
      expect(vm.endIsEstimated).toBe(false)
      await midnight()
      expect([...shown(vm), vm.viewedEnd]).toEqual(['Season 13', 0, '2027-05-19'])
      expect(await html()).toContain("This season's end date isn't announced yet")
      wiki(S11, S12, season('Season 13', '2027-02-04', '2027-06-10'))
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
      await settle()
      expect([vm.viewedEnd, vm.endIsEstimated]).toEqual(['2027-06-09', false])
    })

    it('opened on the first day, shows the new season', async () => {
      at('2027-02-04T00:01:00')
      expect(shown(await open())).toEqual(['Season 13', 0])
      wiki(S11, S12)
      expect(shown(await open())).toEqual([UPCOMING, 0])
      wiki(S11, S12, S13_OPEN)
      expect(shown(await open())).toEqual(['Season 13', 0])
    })
  },
)

describe('the live season', () => {
  it("isn't a finished one that the server still calls current", async () => {
    wiki(S11, S12)
    at('2027-02-06T12:00:00')
    const vm = await open()
    expect([...shown(vm), vm.showPlaceholder]).toEqual([UPCOMING, 0, true])
    expect(await html()).not.toContain('Goal fans') // no ranks yet, so no goal either (#243)
    expect(await html()).not.toContain('type="number"')
  })

  it("isn't one that hasn't started, in a gap between two", async () => {
    wiki(S11, S12, season('Season 13', '2027-02-11', '2027-05-20'))
    account.give({ '2027-02-06': 425000 })
    at('2027-02-06T12:00:00')
    const vm = await open()
    expect([...shown(vm), vm.showPlaceholder]).toEqual([UPCOMING, 425000, true])
    expect(vm.seasonOptions.map((s) => s.name)).toEqual([UPCOMING, 'PRIME TIME', 'Season 11'])
    await comeBack('2027-02-11T00:00:00')
    expect([...shown(vm), vm.viewedStart]).toEqual(['Season 13', 0, '2027-02-11'])
    // The scores from the gap are in neither season.
    expect(vm.seasonOptions.map((s) => s.name)).toEqual(['Season 13', 'PRIME TIME', 'Season 11'])
  })

  it('goes on while its end is unknown, until the next one starts', async () => {
    wiki(S11, S12, S13_OPEN)
    at('2027-07-01T12:00:00')
    const vm = await open()
    expect([vm.displayTitle, vm.viewedEnd]).toEqual(['Season 13', '2027-07-07'])
    wiki(S11, S12, S13_OPEN, season('Season 14', '2027-07-02', '2027-10-01'))
    await comeBack('2027-07-02T12:00:00')
    expect(vm.displayTitle).toBe('Season 14')
    expect(vm.seasons.map((s) => s.end)).toEqual(['2026-10-19', '2027-02-03', '2027-07-01', '2027-09-30'])
  })

  it('is never one that ends before it starts', async () => {
    wiki(S11, S12, season('Season 13', '2027-01-01', '2001-04-01'))
    expect((await open()).displayTitle).toBe('PRIME TIME')
  })
})

describe('when the season changes', () => {
  it('nobody is told that the live season is a past one, not even for a moment', async () => {
    // The page would take the form away, with what was typed in it.
    await open()
    await comeBack('2027-02-04T09:00:00')
    expect(graph.vm.displayTitle).toBe('Season 13')
    expect(told('read-only')).toEqual([false])
  })

  it('a past season stays on screen', async () => {
    const vm = await open()
    vm.selectedSeasonKey = 'Season 11'
    await nextTick()
    await comeBack('2027-02-04T09:00:00')
    expect([...shown(vm), vm.isViewingPastSeason]).toEqual(['Season 11', 1875, true])
    vm.selectedSeasonKey = vm.currentSeasonKey
    await nextTick()
    expect([...shown(vm), vm.viewedStart]).toEqual(['Season 13', 0, '2027-02-04'])
  })

  const field = (value) => ({ value, matches: (css) => css.includes('input[type=number]') })
  it.each([
    ['typing', () => (document.activeElement = field('123')), () => (document.activeElement = null)],
    ['using the add sheet', (vm) => (vm.adding = true), (vm) => (vm.adding = false)],
    ['going through the scores', (vm) => (vm.showPointsModal = true), (vm) => (vm.showPointsModal = false)],
    ['importing a file', (vm) => (vm.showImportModal = true), (vm) => (vm.showImportModal = false)],
  ])('somebody who is %s can finish first', async (_, begin, finish) => {
    const vm = await open()
    begin(vm)
    await comeBack('2027-02-04T09:00:00')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect([...shown(vm), vm.isViewingPastSeason]).toEqual(['PRIME TIME', 420000, false])
    finish(vm)
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    expect(shown(vm)).toEqual(['Season 13', 0])
  })

  it("an empty field that has the cursor doesn't hold it up", async () => {
    const vm = await open()
    document.activeElement = field('')
    await comeBack('2027-02-04T09:00:00')
    expect(vm.displayTitle).toBe('Season 13')
  })

  it('a failed load leaves everything as it is', async () => {
    const vm = await open()
    vi.mocked(loadSeasonJson).mockRejectedValue(new Error('offline'))
    await comeBack('2027-02-04T09:00:00')
    expect([...shown(vm), vm.seasonsMissing]).toEqual(['PRIME TIME', 420000, false])
  })

  it('a closed page asks nothing more', async () => {
    const vm = await open()
    vm.adding = true
    await comeBack('2027-02-04T09:00:00')
    graph.stop()
    await vi.advanceTimersByTimeAsync(2000)
    expect([vi.getTimerCount(), listeners.size]).toEqual([0, 0])
  })
})

it('asks the server once a day at most while the season is known', async () => {
  await open()
  const before = vi.mocked(loadSeasonJson).mock.calls.length
  for (let i = 0; i < 5; i++) await comeBack()
  expect(vi.mocked(loadSeasonJson).mock.calls.length).toBe(before)
})

describe('without any season list', () => {
  beforeEach(() => {
    vi.mocked(loadSeasonJson).mockRejectedValue(new Error('offline'))
  })
  const message = "Couldn't load the season dates"

  it("the phone's add sheet asks for the badge, as the total isn't known", async () => {
    setAppModeForTests({ app: true })
    const vm = await open()
    vm.adding = true
    expect(await html()).toContain("Your saved scores haven't loaded yet. Choose your badge first.")
  })

  it.each([
    ['a computer', false],
    ['a phone', true],
  ])('says so, and takes scores as this season counts them, on %s', async (_, app) => {
    setAppModeForTests({ app })
    const vm = await open()
    expect(await html()).toContain(message)
    expect([vm.seasonGoals.fans, vm.isViewingPastSeason, vm.currentSeasonKey]).toEqual([true, false, ''])
  })

  it('recovers with the button, or when the page is looked at again', async () => {
    for (const retry of [(vm) => vm.reloadSeasons(), () => comeBack()]) {
      vi.mocked(loadSeasonJson).mockRejectedValue(new Error('offline'))
      const vm = await open()
      wiki(S11, S12, S13)
      await retry(vm)
      await settle()
      expect(shown(vm)).toEqual(['PRIME TIME', 420000])
      expect(await html()).not.toContain(message)
    }
  })
})
