// The graph with an account behind it: goals, seasons, export, clearing and the
// drawing itself. Written before LineGraph.vue is split up; moving its code must
// not change any of this.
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
import { legacyFansToEnter, uncappedFansToEnter, zeroBasedFansToEnter } from '@/utils/fans'
import LineGraph from '@/components/LineGraph.vue'
import GraphDrawing from '@/components/GraphDrawing.vue'
import WT_RANKS from '@/data/worldTourRanks.json'
import WT_RANKS_BY_SEASON from '@/data/worldTourRanksBySeason.json'
import { start } from './helpers/component'

const season = (name, from, to) => ({ name, start: `${from}T00:00:00.000Z`, end: `${to}T00:00:00.000Z` })
const SEASONS = [
  season('Season 10', '2026-03-26', '2026-07-09'),
  season('Season 11', '2026-07-09', '2026-10-20'),
  season('PRIME TIME', '2026-10-20', '2027-02-04'), // the wiki's name for Season 12
]
// Season 11 counted World Tour points; this season counts fans.
const LAST_SEASON = { '2026-07-15': 150, '2026-08-20': 900, '2026-10-10': 1875 }
const THIS_SEASON = {
  '2026-10-28': 14000,
  '2026-11-08': 42000,
  '2026-11-20': 69000,
  '2026-12-05': 98000,
  '2026-12-25': 119000,
}
const SETTINGS = 'season-sprint:world-tour:v1'

let store
let graph
/** Open the World Tour page and wait for the scores and goal. */
async function open(props = {}) {
  graph?.stop()
  graph = start(LineGraph, {
    storageKey: 'world-tour',
    goalOptions: WT_RANKS,
    seasonGoalOptions: WT_RANKS_BY_SEASON,
    ...props,
  })
  await vi.waitFor(
    () => {
      if (!graph.vm.isLoaded || !graph.vm.goalSettled) throw new Error('still loading')
    },
    { interval: 5 },
  )
  await nextTick()
  return graph.vm
}
const goal = (vm) => vm.selectedGoal?.badge
const pick = async (vm, badge) => {
  vm.onSelectGoal(vm.activeGoalOptions.findIndex((o) => o.badge === badge))
  await nextTick()
}
const look = async (vm, key) => {
  vm.selectedSeasonKey = key
  await nextTick()
}
/** How many scores of the compared season are drawn. */
const compared = async () => (await graph.html()).split('class="overlay-point"').length - 1

beforeEach(() => {
  account.reset()
  account.give({ ...LAST_SEASON, ...THIS_SEASON })
  vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS, currentSeason: SEASONS[2] })
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
  store = new Map()
  vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
  vi.stubGlobal('document', { readyState: 'complete', hidden: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('requestAnimationFrame', (fn) => fn())
})
afterEach(() => {
  graph.stop()
  graph = null
  setAppModeForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('names the mode above the graph', async () => {
  await open({ gamemode: 'World Tour' })
  expect(await graph.html()).toMatch(/<h2 class="lg-gamemode"[^>]*>World Tour</)
})

describe('goals', () => {
  it.each([
    ['a computer', false],
    ['a phone', true],
  ])('aims at nothing until a goal is picked, on %s', async (_, phone) => {
    setAppModeForTests({ app: phone })
    const vm = await open()
    expect(goal(vm)).toBeUndefined()
    expect([vm.chartGoal, vm.showGoalLines]).toEqual([null, false])
    expect(await graph.html()).not.toContain('Required/day')
    await pick(vm, 'Emerald 1')
    expect([vm.chartGoal, vm.showGoalLines]).toEqual([444000, true])
    if (!phone) expect(await graph.html()).toContain('Required/day')
  })

  it('saves a picked goal to the account and shows it on the next visit', async () => {
    let vm = await open()
    await pick(vm, 'Platinum 4')
    expect(vm.goalWinPoints).toBe(180000)
    await vi.waitFor(() => expect(account.goals).toEqual({ 'world-tour': 'Platinum 4' }))
    store.clear() // another device
    vm = await open()
    expect([goal(vm), vm.goalWinPoints]).toEqual(['Platinum 4', 180000])
  })

  it('celebrates reaching the goal until the user returns to the graph', async () => {
    account.goals['world-tour'] = 'Gold 2'
    const vm = await open()
    expect(vm.celebrating).toBe(false)
    await vm.addWinPoints(132000)
    await nextTick()
    expect(vm.celebrating).toBe(true)
    vm.returnToGraph()
    expect(vm.celebrating).toBe(false)
  })

  it('does not celebrate picking a goal that is already passed', async () => {
    const vm = await open()
    await pick(vm, 'Silver 1')
    expect([goal(vm), vm.celebrating]).toEqual(['Silver 1', false])
  })

  // Emerald 4 is badge 21. A goal saved on an older scale keeps its badge.
  it.each([
    ['World Tour points', undefined, WT_RANKS[20].points],
    ['the first fans table', 'fans', legacyFansToEnter(21)],
    ['the second fans table', 'fans2', uncappedFansToEnter(21)],
    ['the third fans table', 'fans3', zeroBasedFansToEnter(21)],
    ['the current table', 'fans4', 372000],
  ])('keeps the badge of a goal saved on %s', async (_, goalScale, goalWinPoints) => {
    store.set(SETTINGS, JSON.stringify({ goalWinPoints, goalScale }))
    const vm = await open()
    expect([goal(vm), vm.goalWinPoints, vm.goalScale]).toEqual(['Emerald 4', 372000, 'fans4'])
    expect(account.goals['world-tour']).toBe('Emerald 4')
  })

  it.each([
    ['World Tour points', undefined, (n) => WT_RANKS[n - 1].points],
    ['the first fans table', 'fans', legacyFansToEnter],
    ['the second fans table', 'fans2', uncappedFansToEnter],
    ['the third fans table', 'fans3', zeroBasedFansToEnter],
  ])('keeps every badge saved on %s', async (_, goalScale, enter) => {
    const kept = []
    for (let n = 1; n <= WT_RANKS.length; n++) {
      account.goals = {}
      store.set(SETTINGS, JSON.stringify({ goalWinPoints: enter(n), goalScale }))
      kept.push(goal(await open()))
    }
    expect(kept).toEqual(WT_RANKS.map((r) => r.badge))
  })

  it('converts a goal once: afterwards the same number means the current table', async () => {
    // 2,000 was Emerald 3 in World Tour points, and is Bronze 4 in fans.
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 2000 }))
    expect(goal(await open())).toBe('Emerald 3')
    account.goals = {}
    store.set(SETTINGS, JSON.stringify({ ...JSON.parse(store.get(SETTINGS)), goalWinPoints: 2000 }))
    expect(goal(await open())).toBe('Bronze 4')
  })

  it('keeps an old goal when first opened between seasons, before the new one is known', async () => {
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 2400 }))
    vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS.slice(0, 2), currentSeason: null })
    expect((await open()).awaitingNewSeason).toBe(true)
    expect(account.goals).toEqual({})
    vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS, currentSeason: SEASONS[2] })
    expect(goal(await open())).toBe('Emerald 1')
  })

  it('has no goal when the saved number was never a rank', async () => {
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 1234 }))
    const vm = await open()
    expect([goal(vm), vm.chartGoal, vm.goalScale]).toEqual([undefined, null, 'fans4'])
    expect(account.goals).toEqual({})
  })

  it("shows the account's goal over one saved here on an older scale", async () => {
    account.goals['world-tour'] = 'Gold 2'
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 2400 }))
    const vm = await open()
    expect([goal(vm), vm.goalWinPoints, vm.goalScale]).toEqual(['Gold 2', 132000, 'fans4'])
    expect(account.goals['world-tour']).toBe('Gold 2')
  })

  it("doesn't convert the account's goal, whose number was another badge on an older scale", async () => {
    account.goals['world-tour'] = 'Gold 2' // 132,000, which was Gold 1 on the first fans table
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 10, goalScale: 'fans' })) // never picked one here
    const vm = await open()
    expect([goal(vm), vm.goalWinPoints]).toEqual(['Gold 2', 132000])
  })

  it('leaves goals alone in ranked, which has one table', async () => {
    const ranks = [
      { badge: 'Bronze 4', points: 0 },
      { badge: 'Bronze 3', points: 2500 },
    ]
    store.set(SETTINGS, JSON.stringify({ goalWinPoints: 2500 }))
    const vm = await open({ mode: 'ranked', goalOptions: ranks, seasonGoalOptions: {} })
    expect([goal(vm), vm.goalWinPoints, vm.goalScale]).toEqual(['Bronze 3', 2500, ''])
    expect(account.goals).toEqual({ ranked: 'Bronze 3' })
  })

  it('does not offer "Select rank…" as a goal (#241)', async () => {
    account.goals['world-tour'] = 'Platinum 4'
    await open()
    expect(await graph.html()).toMatch(/<option[^>]* disabled[^>]*>Select rank…/)
  })

  it('offers the first rank that is still ahead as the next goal (#242)', async () => {
    account.goals['world-tour'] = 'Gold 2'
    const vm = await open({ storageKey: 'next-goal' })
    await vm.addWinPoints(200000) // past Gold 1 and Platinum 4 too
    await nextTick()
    expect(vm.celebrating).toBe(true)
    const next = vm.activeGoalOptions[vm.nextGoalIndex]
    expect(next.points).toBeGreaterThan(200000)
    expect(vm.activeGoalOptions[vm.nextGoalIndex - 1].points).toBeLessThanOrEqual(200000)
    await vm.addWinPoints(444000)
    expect(vm.nextGoalIndex).toBe(-1)
  })

  it('does not celebrate a passed goal picked elsewhere while a past season was on screen (#242)', async () => {
    account.goals['world-tour'] = 'Platinum 4'
    const vm = await open({ storageKey: 'picked-meanwhile' })
    await look(vm, 'Season 11')
    vm.goalSync.receive('Silver 1')
    await look(vm, 'PRIME TIME')
    await nextTick()
    expect([goal(vm), vm.celebrating]).toEqual(['Silver 1', false])
  })

  it('follows a goal picked on another device, without celebrating one already passed', async () => {
    account.goals['world-tour'] = 'Platinum 4'
    // Its own key: another test has already returned to the graph from Silver 1.
    const vm = await open({ storageKey: 'other-device' })
    vm.goalSync.receive('Silver 1')
    await nextTick()
    expect([goal(vm), vm.celebrating]).toEqual(['Silver 1', false])
    vm.goalSync.receive('Not a rank')
    await nextTick()
    expect(goal(vm)).toBe('Silver 1')
  })

  it("comes back from a past season's goal without celebrating", async () => {
    account.goals['world-tour'] = 'Platinum 4'
    const vm = await open()
    await look(vm, 'Season 11')
    await pick(vm, 'Emerald 1') // 2,400, far below this season's total
    await look(vm, 'PRIME TIME')
    await nextTick()
    expect([goal(vm), vm.goalWinPoints, vm.celebrating]).toEqual(['Platinum 4', 180000, false])
  })
})

describe('seasons', () => {
  it('offers only seasons with scores, newest first', async () => {
    const vm = await open()
    expect(vm.seasonOptions.map((s) => s.name)).toEqual(['PRIME TIME', 'Season 11'])
    expect(vm.overlayOptions.map((s) => s.name)).toEqual(['Season 11'])
    expect([vm.viewedStart, vm.viewedEnd]).toEqual(['2026-10-20', '2027-02-03'])
    expect(vm.scaledPoints).toHaveLength(5)
  })

  it('has nothing to pick with scores in this season only', async () => {
    account.reset()
    account.give(THIS_SEASON)
    expect((await open()).seasonModuleDisabled).toBe(true)
  })

  it("shows a past season with its own ranks, read-only, and leaves the account's goal alone", async () => {
    account.goals['world-tour'] = 'Platinum 4'
    const vm = await open()
    await look(vm, 'Season 11')
    expect(vm.scaledPoints).toHaveLength(3)
    expect([vm.displayTitle, vm.activeUnit, vm.activeGoalOptions.at(-1).points]).toEqual(['Season 11', 'WP', 2400])
    expect(await graph.html()).not.toContain('today-progress') // nor today's gain (#243)
    expect(graph.emitted.findLast(([name]) => name === 'read-only')).toEqual(['read-only', true])
    await vm.addWinPoints(5)
    vm.onClear()
    vm.onClear()
    expect(account.saved()).toEqual({ ...LAST_SEASON, ...THIS_SEASON })
    await pick(vm, 'Emerald 1')
    expect(account.goals['world-tour']).toBe('Platinum 4')

    await look(vm, 'PRIME TIME')
    await nextTick()
    expect([goal(vm), vm.goalWinPoints, vm.activeUnit]).toEqual(['Platinum 4', 180000, 'fans'])
    expect(vm.scaledPoints).toHaveLength(5)
  })

  it("scales a past season to its own scores, without this season's goal", async () => {
    account.goals['world-tour'] = 'Emerald 4'
    const vm = await open()
    expect(await graph.html()).toContain('Required/day')
    await look(vm, 'Season 11')
    expect(vm.scaledPoints.at(-1).y).toBe(40) // the best score is at the top
    expect(await graph.html()).not.toMatch(/Required\/day|-- required|class="proj/)
    await pick(vm, 'Emerald 1') // unless they pick one of its own ranks
    expect(vm.scaledPoints.at(-1).y).toBeGreaterThan(40)
    expect(await graph.html()).toContain('Required/day')
  })

  it("shows the rank a past season ended on, not this season's score", async () => {
    const vm = await open()
    expect(await graph.html()).toContain('119,000 fans')
    await look(vm, 'Season 11')
    const html = await graph.html()
    expect(html).toContain('1,875 WP')
    expect(html).toContain('Diamond 1')
    expect(html).not.toContain('119,000')
  })

  it('compares with another season, never with the one on screen', async () => {
    const vm = await open()
    vm.overlaySeasonKey = 'Season 11'
    await nextTick()
    expect([await compared(), vm.scaledPoints.length]).toEqual([3, 5])
    await look(vm, 'Season 11')
    expect(vm.overlaySeasonKey).toBe('')
  })

  it('goes back to this season when the last score of the one on screen is gone', async () => {
    const vm = await open()
    await look(vm, 'Season 11')
    vm.points.splice(0, 3) // deleted on another device
    await nextTick()
    expect(vm.selectedSeasonKey).toBe('PRIME TIME')
  })

  it('stops comparing when the last score of the other season is gone', async () => {
    const vm = await open()
    vm.overlaySeasonKey = 'Season 11'
    await nextTick()
    vm.points.splice(0, 3)
    await nextTick()
    expect([vm.overlaySeasonKey, await compared(), vm.seasonModuleDisabled]).toEqual(['', 0, true])
  })

  it('can compare a past season with this one', async () => {
    const vm = await open()
    await look(vm, 'Season 11')
    expect(vm.overlayOptions.map((s) => s.name)).toEqual(['PRIME TIME'])
    vm.overlaySeasonKey = 'PRIME TIME'
    await nextTick()
    expect([vm.overlayStart, vm.overlayEnd, await compared()]).toEqual(['2026-10-20', '2027-02-03', 5])
    expect(await graph.html()).toContain('PRIME TIME (overlay, aligned by day and rank)')
  })

  it('lists the choices, marking this season', async () => {
    await open()
    const choices = [...(await graph.html()).matchAll(/<option[^>]*>([^<]*)</g)].map(([, label]) => label.trim())
    expect(choices.filter((c) => /None|Season|PRIME/.test(c))).toEqual([
      'PRIME TIME (current)',
      'Season 11',
      'None',
      'Season 11',
    ])
  })

  it('offers this season before it has any scores', async () => {
    account.reset()
    account.give(LAST_SEASON)
    const vm = await open()
    expect(vm.seasonOptions.map((s) => s.name)).toEqual(['PRIME TIME', 'Season 11'])
    expect([vm.selectedSeasonKey, vm.seasonModuleDisabled]).toEqual(['PRIME TIME', false])
  })

  it('knows the season before it asks for the scores', async () => {
    let answer
    vi.mocked(loadSeasonJson).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const opening = open()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(account.api.getRecords).not.toHaveBeenCalled()
    answer({ seasons: SEASONS, currentSeason: SEASONS[2] })
    expect((await opening).scaledPoints).toHaveLength(5)
  })

  it('always opens on this season', async () => {
    await look(await open(), 'Season 11')
    const vm = await open()
    expect([vm.selectedSeasonKey, vm.isViewingPastSeason]).toEqual(['PRIME TIME', false])
    expect(graph.emitted.filter(([name]) => name === 'read-only')).toEqual([['read-only', false]])
  })

  it("tells the page which season's ranks are on screen, and when they are known for sure", async () => {
    const vm = await open()
    await look(vm, 'Season 11')
    const told = graph.emitted.filter(([name]) => name === 'season-goals').map(([, goals]) => goals)
    expect(told.map((g) => [g.resolved, g.fans, g.thresholds.at(-1).points])).toEqual([
      [false, true, 444000],
      [true, true, 444000],
      [true, false, 2400],
    ])
  })

  it('takes its title, note and axis from the season on screen', async () => {
    const vm = await open({ headerDisclaimer: 'The old note' })
    const words = () => [vm.displayTitle, vm.activeYAxisLabel, vm.activeDisclaimer.slice(0, 16)]
    expect(words()).toEqual(['PRIME TIME', 'Total Fans', 'Season 12 onward'])
    await look(vm, 'Season 11')
    expect(words()).toEqual(['Season 11', 'Total Win Points', 'The old note'])
  })

  it("prefers the page's own title for this season", async () => {
    const vm = await open({ headerTitle: 'Our title' })
    expect(vm.displayTitle).toBe('Our title')
    await look(vm, 'Season 11')
    expect(vm.displayTitle).toBe('Season 11')
  })

  const WINDOW = { seasonStart: '2026-07-09', seasonEnd: '2026-10-20' }

  it('waits for a season nobody has listed yet, with the past ones still there to see', async () => {
    store.set(SETTINGS, JSON.stringify(WINDOW))
    vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS.slice(0, 2), currentSeason: null })
    const vm = await open()
    expect([vm.displayTitle, vm.activeGoalOptions, vm.activeUnit]).toEqual(['Upcoming season', [], 'fans'])
    expect([vm.seasonStart, vm.seasonEnd]).toEqual([WINDOW.seasonStart, WINDOW.seasonEnd])
    expect(await graph.html()).toContain('We are updating SeasonSprint to track the new season')
    expect(vm.seasonOptions.map((s) => s.name)).toEqual(['Upcoming season', 'Season 11'])

    await look(vm, 'Season 11')
    expect([vm.awaitingNewSeason, vm.scaledPoints.length, vm.activeUnit]).toEqual([false, 3, 'WP'])
    expect(vm.overlayOptions).toEqual([]) // the unknown season has no dates to line up
    expect(await graph.html()).toContain('aria-label="Line chart"')
  })

  it("keeps last visit's dates when the seasons can't be loaded", async () => {
    store.set(SETTINGS, JSON.stringify({ seasonStart: '2026-10-20', seasonEnd: '2027-02-04' }))
    vi.mocked(loadSeasonJson).mockRejectedValue(new Error('offline'))
    graph = start(LineGraph, { storageKey: 'world-tour', goalOptions: WT_RANKS, seasonGoalOptions: WT_RANKS_BY_SEASON })
    const { vm } = graph
    await vi.waitFor(() => expect(vm.isLoaded).toBe(true), { interval: 5 })
    expect([vm.viewedStart, vm.viewedEnd, vm.isViewingPastSeason]).toEqual(['2026-10-20', '2027-02-04', false])
    expect([vm.scaledPoints.length, vm.seasonOptions, vm.seasonModuleDisabled]).toEqual([5, [], true])
    expect(vm.displayTitle).toBe('Interactive Line Graph')
  })

  it('says so when the dates are the wrong way round', async () => {
    const vm = await open()
    vm.seasonStart = '2027-03-01'
    await nextTick()
    expect(await graph.html()).toContain('Season start must be before end.')
    expect(await graph.html()).not.toContain('aria-label="Line chart"')
  })
})

describe('actions', () => {
  it('exports every score as CSV', async () => {
    const vm = await open()
    let blob
    const link = { click: vi.fn() }
    vi.stubGlobal('URL', { createObjectURL: (b) => ((blob = b), 'blob:x'), revokeObjectURL: vi.fn() })
    Object.assign(document, { createElement: () => link, body: { appendChild() {}, removeChild() {} } })
    vm.exportCSV()
    expect(link).toMatchObject({ href: 'blob:x', download: 'line-data-world-tour-2026-12-26.csv' })
    expect(link.click).toHaveBeenCalledOnce()
    const lines = (await blob.text()).trim().split('\n')
    expect(lines).toEqual(['date,y', ...Object.entries({ ...LAST_SEASON, ...THIS_SEASON }).map((p) => p.join(','))])
  })

  it('asks for a second click on a computer, not a double one (#235)', async () => {
    const vm = await open()
    expect(vm.clearLabel).toBe('Delete all records')
    vm.onClear({ detail: 1 })
    vm.onClear({ detail: 2 })
    expect(vm.clearLabel).toBe('Click again to delete all 8 records')
    expect(vm.points).toHaveLength(8)
    vm.onClear({ detail: 1 })
    await vi.waitFor(() => expect(account.saved()).toEqual({}))
  })

  it('asks for a second tap on a phone, for four seconds', async () => {
    setAppModeForTests({ app: true })
    const vm = await open()
    vi.useRealTimers()
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vm.onClear()
    expect(vm.clearLabel).toBe('Tap again to delete all 8 records')
    vi.advanceTimersByTime(4000)
    expect(vm.clearLabel).toBe('Delete all records')
    vm.onClear()
    expect(vm.points).toHaveLength(8)
    vm.onClear()
    expect(vm.points).toHaveLength(0)
  })

  it('forgets the first tap when the page is left', async () => {
    setAppModeForTests({ app: true })
    const vm = await open()
    vi.useRealTimers()
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vm.onClear()
    const waiting = vi.getTimerCount()
    graph.stop()
    expect(vi.getTimerCount()).toBe(waiting - 1)
    expect(vm.points).toHaveLength(8)
  })

  it('imports into the scores already there, from its own window', async () => {
    const vm = await open()
    expect(await graph.html()).not.toContain('class="dropzone"')
    vm.openImportModal()
    expect(await graph.html()).toContain('class="dropzone"')
    await vm.onImportedRows([{ date: '2026-12-24', y: 118000 }])
    vm.closeImportModal()
    expect(await graph.html()).not.toContain('class="dropzone"')
    expect(account.saved()).toEqual({ ...LAST_SEASON, ...THIS_SEASON, '2026-12-24': 118000 })
  })

  it("keeps this season as it is when importing another season's scores (#245)", async () => {
    account.reset()
    const vm = await open()
    vm.openImportModal()
    expect(await graph.html()).not.toContain('Widen the season range')
    await vm.onImportedRows(Object.entries(LAST_SEASON).map(([date, y]) => ({ date, y })))
    await nextTick()
    expect([vm.viewedStart, vm.viewedEnd]).toEqual(['2026-10-20', '2027-02-03'])
    expect([vm.plan.total, vm.scaledPoints.length]).toEqual([0, 0])
    expect(account.saved()).toEqual(LAST_SEASON)
  })

  it('waits for the import window to close before celebrating', async () => {
    account.goals['world-tour'] = 'Gold 2'
    const vm = await open()
    vm.openImportModal()
    await vm.onImportedRows([{ date: '2026-12-26', y: 132000 }])
    await nextTick()
    expect(vm.celebrating).toBe(false)
    vm.closeImportModal()
    await nextTick()
    expect(vm.celebrating).toBe(true)
  })

  describe('buttons that can be pressed', () => {
    /** The names of the buttons under the graph that aren't greyed out. */
    const enabled = async () =>
      [...(await graph.html()).split('chart-actions')[1].matchAll(/<button([^>]*)>([^<]*)</g)]
        .filter(([, attrs]) => !/\sdisabled/.test(attrs))
        .map(([, , label]) => label.trim())

    it('all of them with scores this season', async () => {
      await open()
      expect(await enabled()).toEqual(['View points (5)', 'Export CSV', 'Import CSV', 'Delete all records'])
    })
    it('only looking and exporting in a past season', async () => {
      await look(await open(), 'Season 11')
      expect(await enabled()).toEqual(['View points (5)', 'Export CSV'])
    })
    it('only importing without scores', async () => {
      account.reset()
      await open()
      expect(await enabled()).toEqual(['Import CSV'])
    })
    it('no "View points" on a phone, which lists them on the page', async () => {
      setAppModeForTests({ app: true })
      await open()
      expect(await enabled()).toEqual(['Export CSV', 'Import CSV', 'Delete all records'])
    })
  })

  it("saves the phone keypad's score and closes it", async () => {
    setAppModeForTests({ app: true })
    const vm = await open()
    vm.adding = true
    vm.onAddFromSheet({ date: '2026-12-26', y: 132500 })
    expect(vm.adding).toBe(false)
    await vi.waitFor(() => expect(account.saved()).toMatchObject({ '2026-12-26': 132500 }))
  })
})

// Every line, dot, band and label. When the graph is meant to look different:
// pnpm --filter web run test -u
describe('the drawing', () => {
  /** One element per line, without Vue's comments and style ids. */
  async function drawing() {
    const svg = (await graph.html()).match(/<svg[^>]*aria-label="Line chart".*?<\/svg>/s)[0]
    return (
      svg
        .replace(/<!--.*?-->/gs, '')
        .replace(/ data-v-[0-9a-z-]+(="")?/g, '')
        .replace(/></g, '>\n<') + '\n'
    )
  }

  it('is unchanged', async () => {
    account.goals['world-tour'] = 'Emerald 4'
    const vm = await open()
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph.txt')
    vm.overlaySeasonKey = 'Season 11'
    await nextTick()
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-compare.txt')
    await look(vm, 'Season 11')
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-past-season.txt')
  })

  it('is unchanged on a phone', async () => {
    setAppModeForTests({ app: true })
    account.goals['world-tour'] = 'Emerald 4'
    await open()
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-phone.txt')
  })

  const settings = (chosen) => store.set(SETTINGS, JSON.stringify(chosen))

  it('is unchanged with every extra line', async () => {
    settings({ enableNavigation: true, showAveragePace: true, showDeviationWedge: true, paceEarnedStyle: 'line' })
    account.goals['world-tour'] = 'Emerald 4'
    await open()
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-extras.txt')
  })

  it('is unchanged without ranks and pace', async () => {
    settings({ showRankOverlay: false, showPaceGraph: false })
    await open()
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-plain.txt')
  })

  it('is unchanged in ranked, which starts at the placement', async () => {
    account.give({ '2026-11-02': 21000, '2026-11-20': 26500, '2026-12-20': 24000 }, 'ranked')
    account.goals.ranked = 'Platinum 4'
    const ranks = [
      { badge: 'Gold 4', points: 20000 },
      { badge: 'Platinum 4', points: 30000 },
    ]
    await open({ mode: 'ranked', goalOptions: ranks, seasonGoalOptions: {}, yAxisLabel: 'Rank Score', unit: 'RS' })
    await expect(await drawing()).toMatchFileSnapshot('snapshots/graph-ranked.txt')
  })

  it("fills the phone's screen", async () => {
    let frame = { width: 390.4, height: 512 }
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(tell) {
          this.observe = () => tell([{ contentRect: frame }])
        }
        unobserve() {}
        disconnect() {}
      },
    )
    setAppModeForTests({ app: true })
    const vm = await open()
    vm.chartFrame = {}
    await nextTick()
    expect(await drawing()).toMatch(/viewBox="0 0 390 512" width="390" height="512"/)
    expect(vm.scaledPoints.every((p) => p.x >= 24 && p.x <= 366 && p.y >= 24 && p.y <= 488)).toBe(true)
    frame = { width: 700, height: 90 } // on its side: too low to read, so the page scrolls
    vm.chartFrame = {}
    await nextTick()
    expect(await drawing()).toMatch(/viewBox="0 0 700 180"/)
  })

  it('names today on a phone, unless it would run into the ends', async () => {
    setAppModeForTests({ app: true })
    const dates = async () => [...(await drawing()).matchAll(/class="app-date"[^>]*>\s*([^<]*?)\s*</g)].map((m) => m[1])
    await look(await open(), 'Season 11')
    expect(await dates()).toEqual(['Jul 9', 'Oct 19'])
    await open()
    expect(await dates()).toEqual(['Oct 20', 'Feb 3', 'Today'])
    vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
    await open()
    expect(await dates()).toEqual(['Oct 20', 'Feb 3'])
  })

  it('blurs while loading and when the scores are out of reach', async () => {
    const vm = await open()
    expect(await drawing()).not.toContain('chart-blurred')
    vm.isLoading = true
    expect(await drawing()).toContain('chart-blurred')
    expect(await graph.html()).toContain('Loading data...')
    vm.isLoading = false
    vm.loadError = 'No connection'
    expect(await drawing()).toContain('chart-blurred')
    expect(await graph.html()).toContain('No connection')
  })

  describe('zooming and moving', () => {
    /** The graph at twice its own size on screen: 600×464, the pace graph included. */
    async function onScreen(chosen) {
      settings(chosen)
      const chart = drawn(await open())
      chart.vm.svgRef = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 928 }) }
      return chart
    }
    const drawn = ({ size, geometry, settings }) => start(GraphDrawing, { size, geometry, settings })
    const at = (clientX, clientY, more) => ({ clientX, clientY, preventDefault() {}, currentTarget: {}, ...more })

    it('zooms to the pointer, drags, and recenters', async () => {
      const { vm, html } = await onScreen({ enableNavigation: true, navSensitivity: 1 })
      expect(await html()).not.toContain('recenter-btn')
      vm.onWheel(at(600, 400, { deltaY: -10000 }))
      expect(vm.plotTransform).toBe('translate(-300, -200) scale(2)') // twice the size, the middle stays put
      vm.onPointerDown(at(600, 400, { pointerId: 1 }))
      vm.onPointerMove(at(620, 380, { pointerId: 1 }))
      vm.onPointerUp({ pointerId: 1 })
      vm.onPointerMove(at(900, 380, { pointerId: 1 })) // let go
      expect(vm.plotTransform).toBe('translate(-290, -210) scale(2)')
      expect(await html()).toContain('transform="translate(-290, -210) scale(2)"')
      expect(await html()).toContain('recenter-btn')
      vm.resetView()
      expect(vm.plotTransform).toBe('translate(0, 0) scale(1)')
    })

    it('goes faster with a higher sensitivity', async () => {
      const zoom = async (navSensitivity) => {
        const { vm } = await onScreen({ enableNavigation: true, navSensitivity })
        vm.onWheel(at(600, 400, { deltaY: -100 }))
        return Number(vm.plotTransform.match(/scale\((.*)\)/)[1])
      }
      expect(await zoom(2)).toBeGreaterThan(await zoom(1))
    })

    it('stays put unless turned on in the settings', async () => {
      const { vm, html } = await onScreen({ enableNavigation: false })
      vm.onWheel(at(600, 400, { deltaY: -10000 }))
      vm.onPointerDown(at(600, 400, { pointerId: 1 }))
      vm.onPointerMove(at(620, 380, { pointerId: 1 }))
      expect(vm.plotTransform).toBe('translate(0, 0) scale(1)')
      expect(await html()).toContain('nav-disabled')
    })
  })
})

describe('around a change of season', () => {
  const at = (day) => vi.setSystemTime(new Date(`${day}T12:00:00Z`))

  it('asks for all that is missing on the last day', async () => {
    at('2027-02-03')
    account.goals['world-tour'] = 'Platinum 4' // 180,000
    account.give({ '2027-02-02': 170000 })
    const vm = await open()
    expect([vm.plan.perDay, vm.plan.toGo]).toEqual([10000, 10000])
    await vm.addWinPoints(175000)
    await nextTick()
    expect(vm.plan.toGo).toBe(5000)
  })

  it('spreads the goal over every day of the season, the first and last included', async () => {
    account.goals['world-tour'] = 'Platinum 4'
    // 20 October to 3 February is 107 days.
    expect((await open()).requiredPerDayZero).toBeCloseTo(180000 / 107)
  })

  it('counts the days after the placement in ranked', async () => {
    account.give({ '2027-01-31': 18000 }, 'ranked')
    const vm = await open({
      mode: 'ranked',
      storageKey: 'ranked',
      seasonGoalOptions: {},
      goalOptions: [{ badge: 'Gold', points: 21000 }],
    })
    vm.onSelectGoal(0)
    await nextTick()
    // 3,000 over 1, 2 and 3 February.
    expect([vm.chartGoal, vm.requiredPerDayZero]).toEqual([21000, 1000])
  })

  describe('before the wiki has the new season', () => {
    beforeEach(() => {
      at('2027-02-06')
      vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS, currentSeason: null })
      account.give({ '2027-02-02': 420000 })
    })

    it("starts from zero, not from last season's total", async () => {
      const vm = await open()
      expect(vm.awaitingNewSeason).toBe(true)
      expect([vm.plan.total, vm.plan.startOfToday, vm.viewedStart]).toEqual([0, 0, '2027-02-04'])
      expect(graph.emitted.filter(([e]) => e === 'season-total').at(-1)).toEqual(['season-total', 0])
    })

    it('goes on from the scores saved since', async () => {
      account.give({ '2027-02-04': 500, '2027-02-05': 2600 })
      const vm = await open()
      expect([vm.plan.total, vm.plan.startOfToday]).toEqual([2600, 2600])
    })

    it('still shows last season as it was', async () => {
      const vm = await open()
      await look(vm, 'PRIME TIME')
      expect([vm.plan.total, vm.viewedEnd]).toEqual([420000, '2027-02-03'])
    })

    it("doesn't save the waiting dates as the season's", async () => {
      await open()
      expect(store.get(SETTINGS) ?? '').not.toContain('9999')
    })
  })
})
