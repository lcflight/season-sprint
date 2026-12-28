// Goals on the live and past seasons, the daily target and the pace on both layouts,
// and the phone's add sheet while the scores aren't in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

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
import { setAppModeForTests, useAppMode } from '@/composables/useAppMode'
import { dailyPlan } from '@/utils/dailyPlan'
import AppAddSheet from '@/components/AppAddSheet.vue'
import AppHome from '@/components/AppHome.vue'
import LineGraph from '@/components/LineGraph.vue'
import WT_RANKS from '@/data/worldTourRanks.json'
import WT_RANKS_BY_SEASON from '@/data/worldTourRanksBySeason.json'
import { start } from './helpers/component'

const season = (name, from, to) => ({ name, start: `${from}T00:00:00.000Z`, end: `${to}T00:00:00.000Z` })
const SEASONS = [
  season('Season 10', '2026-03-26', '2026-07-09'),
  season('Season 11', '2026-07-09', '2026-10-20'),
  season('PRIME TIME', '2026-10-20', '2027-02-04'), // 107 days, the last one 3 February
]
const FANS = WT_RANKS_BY_SEASON['Season 12'].thresholds
const RANKS = [
  { badge: 'Bronze 4', points: 0 },
  { badge: 'Silver 4', points: 10000 },
  { badge: 'Gold 4', points: 20000 },
  { badge: 'Diamond 1', points: 47500 },
]
const WORLD_TOUR = { storageKey: 'world-tour', goalOptions: WT_RANKS, seasonGoalOptions: WT_RANKS_BY_SEASON }
const RANKED = { storageKey: 'ranked', mode: 'ranked', unit: 'RS', goalOptions: RANKS }

let store
let graph
const at = (day) => vi.setSystemTime(new Date(`${day}T12:00:00Z`))
async function open(props = WORLD_TOUR) {
  graph?.stop()
  graph = start(LineGraph, props)
  await vi.waitFor(
    () => {
      if (!graph.vm.goalSettled || graph.vm.isLoading) throw new Error('still loading')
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
  await nextTick()
}
const look = async (vm, key) => {
  vm.selectedSeasonKey = key
  await nextTick()
  await nextTick()
}
const text = (html) =>
  html
    .replace(/<!--.*?-->|<[^>]+>/gs, ' ')
    .replace(/\s+/g, ' ')
    .trim()
/** The words of the computer's "Required/day (today → goal)" box. */
const required = async () => text((await graph.html()).match(/Required\/day \((?:last|today).*?<\/section>/s)[0])

beforeEach(() => {
  account.reset()
  vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: SEASONS, currentSeason: SEASONS[2] })
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
  store = new Map()
  vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) })
  vi.stubGlobal('document', { readyState: 'complete', hidden: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('requestAnimationFrame', (fn) => fn())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  graph?.stop()
  graph = null
  setAppModeForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the first goal ever picked in a browser (#236)', () => {
  it.each([
    ['nothing saved', undefined],
    ['settings on the first fans table, without a goal', { goalWinPoints: 10, goalScale: 'fans' }],
    ['settings on the third fans table, without a goal', { goalWinPoints: 10, goalScale: 'fans3' }],
  ])('is the one that was picked, for every badge: %s', async (_, saved) => {
    const shown = []
    for (const { badge } of FANS) {
      store.clear()
      if (saved) store.set('season-sprint:world-tour:v1', JSON.stringify(saved))
      account.goals = {}
      const vm = await open()
      await pick(vm, badge)
      shown.push([goal(vm), vm.goalWinPoints, account.goals['world-tour']])
    }
    expect(shown).toEqual(FANS.map((r) => [r.badge, r.points, r.badge]))
  })
})

describe('goals and past seasons (#237)', () => {
  beforeEach(() => {
    account.give({ '2026-05-01': 700, '2026-10-10': 1875, '2026-12-25': 119000 })
    account.give({ '2026-05-01': 12000, '2026-10-10': 21000, '2026-12-25': 15000 }, 'ranked')
  })

  it.each([
    ['world-tour', WORLD_TOUR, 'Emerald 1'],
    ['ranked', RANKED, 'Gold 4'],
  ])("a past season's rank never becomes the goal of %s", async (mode, props, badge) => {
    let vm = await open(props)
    await look(vm, 'Season 11')
    await pick(vm, badge)
    expect(goal(vm)).toBe(badge) // it does show there
    await look(vm, 'PRIME TIME')
    expect([goal(vm), vm.chartGoal]).toEqual([undefined, null])
    await look(vm, 'Season 11')
    await pick(vm, badge)
    vm = await open(props)
    expect([goal(vm), account.goals]).toEqual([undefined, {}])
  })

  it.each([
    ['ranked', RANKED, 'Gold 4', 20000],
    ['world-tour', WORLD_TOUR, 'Bronze 4', 2000], // 2,000 was Emerald 3 in Season 11
  ])('the goal of %s stays off past seasons, and is back on return', async (mode, props, badge, points) => {
    account.goals[mode] = badge
    const vm = await open(props)
    for (const past of ['Season 11', 'Season 10']) {
      await look(vm, past)
      expect([goal(vm), vm.chartGoal, vm.showGoalLines]).toEqual([undefined, null, false])
      expect(await graph.html()).not.toMatch(/Required\/day|Goal reached/)
    }
    await look(vm, 'PRIME TIME')
    expect([goal(vm), vm.goalWinPoints, vm.chartGoal]).toEqual([badge, points, points])
  })

  it('starts every past season with nothing picked', async () => {
    const vm = await open(RANKED)
    await look(vm, 'Season 11')
    await pick(vm, 'Gold 4')
    await look(vm, 'Season 10')
    expect(goal(vm)).toBeUndefined()
  })

  it("leaves the live goal alone while a past season's rank is picked or cleared", async () => {
    account.goals.ranked = 'Diamond 1'
    const vm = await open(RANKED)
    await look(vm, 'Season 11')
    await pick(vm, 'Gold 4')
    await pick(vm, 'none')
    expect([goal(vm), vm.goalWinPoints, account.goals.ranked]).toEqual([undefined, 47500, 'Diamond 1'])
    vm.goalSync.receive('Silver 4') // changed on another device meanwhile
    await nextTick()
    expect(goal(vm)).toBeUndefined()
    await look(vm, 'PRIME TIME')
    expect(goal(vm)).toBe('Silver 4')
  })

  it("doesn't say a finished season still needs points", async () => {
    const vm = await open(RANKED)
    await look(vm, 'Season 11')
    await pick(vm, 'Diamond 1')
    expect(await required()).toMatch(/→ goal\) —$/)
    await pick(vm, 'Gold 4') // it ended on 21,000
    expect(await required()).toMatch(/→ goal\) Goal reached$/)
  })
})

describe('the daily target on a computer (#238)', () => {
  beforeEach(() => {
    account.goals['world-tour'] = 'Platinum 4' // 180,000
  })

  it("is the phone's, also after a break", async () => {
    at('2027-02-01')
    account.give({ '2026-12-15': 150000 })
    const vm = await open()
    // 30,000 over 1, 2 and 3 February.
    expect(vm.plan.perDay).toBe(10000)
    expect(await required()).toMatch(/Required\/day \(today → goal\) 10,000$/)
  })

  it('holds still while today is logged, and says what is left of it', async () => {
    at('2027-02-01')
    account.give({ '2027-01-31': 150000 })
    const vm = await open()
    await vm.addWinPoints(154000)
    expect(await required()).toMatch(/10,000 6,000 to go today$/)
    await vm.addWinPoints(161000)
    expect(await required()).toMatch(/10,000 Done for today$/)
  })

  it('asks for the rest on the last day, before and after logging', async () => {
    at('2027-02-03')
    account.give({ '2027-02-02': 170000 })
    const vm = await open()
    expect(await required()).toMatch(/→ goal\) 10,000$/)
    await vm.addWinPoints(175000)
    expect(await required()).toMatch(/→ goal\) 10,000 5,000 to go today$/)
  })

  it('is there before the first score', async () => {
    at('2026-10-20')
    await open()
    expect(await required()).toMatch(/→ goal\) 1,683$/) // 180,000 / 107, rounded up
  })

  it('says so once the goal is reached, and never goes below 0', async () => {
    account.give({ '2026-12-20': 170000, '2026-12-25': 200000 })
    const vm = await open()
    expect(await required()).toMatch(/→ goal\) Goal reached$/)
    // Normal days keep their height in the pace graph.
    expect([vm.geometry.paceRequiredData.value.at(-1).y, vm.geometry.paceYDomain.value]).toEqual([0, [0, 170000]])
  })

  it('never goes below 0 from a placement above the goal', async () => {
    account.goals.ranked = 'Silver 4'
    account.give({ '2026-12-20': 15000 }, 'ranked')
    expect((await open(RANKED)).requiredPerDayZero).toBe(0)
  })
})

describe('the average pace line (#238)', () => {
  /** Where the line ends, in points. */
  function lineEnd({ geometry }) {
    const y = Number(geometry.pathAveragePace.value.match(/L[\d.]+,([\d.-]+)$/)[1])
    const [zero, top] = [geometry.scaleY(0), geometry.scaleY(100000)]
    return ((zero - y) / (zero - top)) * 100000
  }

  it('counts the days without a score since the last one', async () => {
    at('2027-02-01')
    account.goals['world-tour'] = 'Platinum 4'
    account.give({ '2026-12-15': 150000 }) // day 56; yesterday was day 103, the end is day 106
    const vm = await open()
    expect(lineEnd(vm)).toBeCloseTo((150000 / 103) * 106, 0)
    expect(Math.abs(lineEnd(vm) - vm.plan.projected)).toBeLessThan(100)
  })

  it("doesn't count today before it is over", async () => {
    account.give({ '2026-12-25': 66000 }) // day 66
    expect(lineEnd(await open())).toBeCloseTo(106000, 0)
  })

  it('ends at the final total of a season that was left early', async () => {
    account.give({ '2026-08-28': 1000, '2026-12-25': 66000 })
    const vm = await open()
    await look(vm, 'Season 11')
    expect(lineEnd(vm)).toBeCloseTo(1000, 0)
  })
})

describe('where the pace ends (#227)', () => {
  const plan = (today, scores, more) =>
    dailyPlan({
      points: Object.entries(scores).map(([date, y]) => ({ date, y })),
      goal: 372000,
      seasonStart: '2026-10-20',
      seasonEnd: '2027-02-03',
      today,
      max: 444000,
      ...more,
    }).projected

  it('is the same before and after logging at a steady 3,000 a day', () => {
    const days = Array.from({ length: 107 }, (_, i) => new Date(Date.UTC(2026, 9, 20 + i)).toISOString().slice(0, 10))
    const scores = {}
    const seen = new Set()
    days.forEach((day, i) => {
      if (i) seen.add(plan(day, scores))
      scores[day] = 3000 * (i + 1)
      seen.add(plan(day, scores))
    })
    expect([...seen]).toEqual([321000]) // 107 × 3,000
  })

  it('says nothing before the first score or after the season', () => {
    expect(plan('2026-10-20', {})).toBe(null)
    expect(plan('2027-02-04', { '2027-02-03': 5000 })).toBe(null)
  })

  it('counts a long break', () => {
    // 150,000 over the 104 days to 31 January, for 107 days.
    expect(plan('2027-02-01', { '2026-12-15': 150000 })).toBe(154327)
  })

  it('stops at the top badge', () => {
    expect(plan('2026-10-21', { '2026-10-20': 9000 })).toBe(444000)
  })

  describe('in ranked', () => {
    const ranked = { ranked: true, max: 47500 }
    const placed = { '2026-12-20': 10000 }

    it('needs a day after the placement', () => {
      expect(plan('2026-12-20', placed, ranked)).toBe(null)
      expect(plan('2026-12-21', placed, ranked)).toBe(null)
    })

    it('is the same before and after logging at a steady 100 a day', () => {
      // 45 days from 20 December to 3 February.
      const two = { ...placed, '2026-12-21': 10100 }
      expect(plan('2026-12-21', two, ranked)).toBe(14500)
      expect(plan('2026-12-22', two, ranked)).toBe(14500)
      expect(plan('2026-12-22', { ...two, '2026-12-22': 10200 }, ranked)).toBe(14500)
    })

    it('never ends below zero or above the top', () => {
      expect(plan('2026-12-24', { ...placed, '2026-12-24': 6000 }, ranked)).toBe(0)
      expect(plan('2026-12-21', { ...placed, '2026-12-21': 12000 }, ranked)).toBe(47500)
    })
  })

  it("is held to the graph's own table, and reads well there", async () => {
    setAppModeForTests({ app: true })
    account.goals.ranked = 'Gold 4'
    account.give({ '2026-12-22': 10000, '2026-12-26': 6000 }, 'ranked')
    const vm = await open(RANKED)
    const line = () =>
      start(AppHome, { plan: vm.plan, thresholds: RANKS, goalIndex: vm.goalIndex, rankInfo: { badge: '' } }).vm.paceLine
    expect(line()).toBe('On pace for Bronze 4, 20,000 short')
    await pick(vm, 'Diamond 1')
    await vm.addWinPoints(30000)
    expect(line()).toBe('On pace for Diamond 1')
  })
})

describe('the phone add sheet before the scores are in (#267)', () => {
  const sheet = (props) => start(AppAddSheet, { fans: true, unit: 'fans', today: '2026-12-26', ...props })
  const type = (vm, digits) => [...digits].forEach(vm.press)

  it('follows the saved total until another badge is picked', () => {
    const props = reactive({
      fans: true,
      unit: 'fans',
      today: '2026-12-26',
      total: 0,
      totalKnown: true,
      startOfToday: 0,
    })
    let vm
    const parent = {
      setup: () => (vm = AppAddSheet.setup(props, { emit() {}, expose() {} })) && {},
      render: () => null,
    }
    start(parent)
    const see = () => [vm.badgeName.value, vm.hint.value]
    expect(see()).toEqual(['Unranked', '0'])
    Object.assign(props, { total: 119000, startOfToday: 119000 })
    expect(see()).toEqual(['Gold 3', '9,000'])
    type({ press: vm.press }, '1500')
    expect(vm.total.value).toBe(111500)
    vm.badge.value++
    props.total = 1000
    expect(vm.badgeName.value).toBe('Gold 2')
  })

  it("asks for the badge while the saved total isn't known, instead of guessing", async () => {
    const { vm, emitted, html } = sheet({ totalKnown: false })
    type(vm, '1500')
    vm.save()
    expect(emitted).toEqual([])
    expect(vm.note).toBe("Your saved scores haven't loaded yet. Choose your badge first.")
    expect(await html()).toMatch(/Choose your badge<\/strong>/)
    vm.badge = 10
    expect(vm.note).toBe('= 111,500 fans this season') // not "+111,500 today"
    vm.save()
    expect(emitted).toEqual([['save', { date: '2026-12-26', y: 111500 }]])
  })

  it('takes a total as it is in Ranked', () => {
    const { vm, emitted } = sheet({ fans: false, unit: 'RS', totalKnown: false })
    type(vm, '21000')
    expect(vm.note).toBe('= 21,000 RS this season')
    vm.save()
    expect(emitted).toHaveLength(1)
  })

  it("isn't offered while the scores load, and is when they can't", async () => {
    setAppModeForTests({ app: true })
    const { addLabel } = useAppMode()
    account.give({ '2026-12-25': 119000 })
    let answer
    account.api.getRecords.mockImplementationOnce(() => new Promise((_, reject) => (answer = reject)))
    const opening = open()
    await vi.waitFor(() => expect(answer).toBeTruthy(), { interval: 5 })
    expect(addLabel.value).toBe('')
    account.offline = true
    answer(new Error('offline'))
    const vm = await opening
    expect(addLabel.value).toBe("Add today's fans")
    vm.adding = true
    expect(await graph.html()).toMatch(/Choose your badge<\/strong>/)
    vm.onAddFromSheet({ date: '2026-12-26', y: 120500 })
    expect(vm.points).toEqual([{ date: '2026-12-26', y: 120500 }])
    account.offline = false
    await vm.loadPointsFromAPI()
    await vm.retryUnsaved()
    expect(account.saved()).toEqual({ '2026-12-25': 119000, '2026-12-26': 120500 })
    vm.adding = true
    expect(await graph.html()).toMatch(/Gold 3<\/strong>/)
  })
})

describe('the edges of the ranks', () => {
  const ranked = (points, goal) =>
    dailyPlan({
      points,
      goal,
      seasonStart: '2026-10-20',
      seasonEnd: '2027-02-03',
      today: '2026-12-26',
      ranked: true,
    })
  const before = { date: '2026-12-25', y: 20300 }

  it('dropping below the goal asks for no more than that', () => {
    const plan = ranked([before, { date: '2026-12-26', y: 19800 }], 20000)
    expect(plan).toMatchObject({ gained: -500, perDay: 5, toGo: 200, reached: false }) // 200 over 40 days
    expect(ranked([before, { date: '2026-12-26', y: 20100 }], 20000)).toMatchObject({ toGo: 0, reached: true })
  })
  it('an ordinary loss is still earned back the same day', () => {
    const plan = ranked(
      [
        { ...before, y: 16000 },
        { date: '2026-12-26', y: 15800 },
      ],
      20000,
    )
    expect(plan).toMatchObject({ perDay: 100, toGo: 300 })
  })

  it.each([
    ['computer', false],
    ['phone', true],
  ])('Ranked has no rank or reached goal before the first score (%s)', async (_, app) => {
    setAppModeForTests({ app })
    const vm = await open(RANKED)
    vm.onSelectGoal(0) // Bronze 4, which starts at 0
    await nextTick()
    expect([vm.plan.reached, vm.celebrating]).toEqual([false, false])
    const html = await graph.html()
    expect(html).toContain('No rank yet')
    expect(html).toContain('dd your placement score')
    expect(html).not.toMatch(/Goal reached|Max rank/)
    await vm.addPointAtDate('2026-12-26', 100)
    await nextTick()
    expect(vm.viewedRank.rankInfo.value.badge).toBe('Bronze 4')
    if (!app) expect(await graph.html()).toContain('Required/day (placement → goal)')
  })

  it('the top rank has a full bar and no next goal', async () => {
    account.give({ '2026-12-26': 444000 })
    setAppModeForTests({ app: true })
    const vm = await open(WORLD_TOUR)
    vm.onSelectGoal(FANS.length - 1)
    await nextTick()
    expect(vm.viewedRank.progressPct.value).toBe(100)
    const html = await graph.html()
    expect(html).toContain('You have the top rank,')
    expect(html).not.toContain('Next goal after')
  })
})
