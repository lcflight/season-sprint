import { afterEach, describe, expect, it } from 'vitest'
import { createSSRApp, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { initAppMode, setAppModeForTests, useAppMode } from '@/composables/useAppMode'
import { usePanZoom } from '@/composables/usePanZoom'
import AppHome from '@/components/AppHome.vue'
import AppAddSheet from '@/components/AppAddSheet.vue'
import { dailyPlan } from '@/utils/dailyPlan'
import AppPointsList from '@/components/AppPointsList.vue'
import LineGraph from '@/components/LineGraph.vue'

function fakeWindow({ installed = false, phone = true, iosStandalone, search = '' } = {}) {
  const queries = []
  const classes = new Set()
  return {
    classes,
    location: { search },
    navigator: { standalone: iosStandalone },
    document: { documentElement: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } },
    matchMedia(q) {
      const mq = {
        matches: q.includes('display-mode') ? installed : phone,
        addEventListener: (_, fn) => (mq.fire = fn),
      }
      queries.push(mq)
      return mq
    },
    queries,
  }
}

afterEach(() => setAppModeForTests())

describe('app layout detection', () => {
  const { isApp } = useAppMode()
  it.each([
    ['a phone browser tab', {}, false],
    ['installed on a phone', { installed: true }, true],
    ['an iOS Home Screen app without display-mode', { iosStandalone: true }, true],
    ['installed on a wide computer window', { installed: true, phone: false }, false],
  ])('%s', (_, opts, expected) => {
    const win = fakeWindow(opts)
    initAppMode(win)
    expect(isApp.value).toBe(expected)
    expect(win.classes.has('app-mode')).toBe(expected)
  })

  it('follows the window being resized', () => {
    const win = fakeWindow({ installed: true, phone: false })
    initAppMode(win)
    win.queries[1].matches = true
    win.queries[1].fire()
    expect(isApp.value).toBe(true)
  })
})

describe('screens', () => {
  it('shows everything outside the app layout and one screen inside it', () => {
    const { inView, setView, activeView } = useAppMode()
    expect(inView('records')).toBe(true)
    setAppModeForTests({ app: true })
    expect([inView('home'), inView('records')]).toEqual([true, false])
    setView('records')
    expect(activeView.value).toBe('records')
    setView(undefined)
    expect(activeView.value).toBe('home')
  })

  it('LineGraph only adds the app pieces in the app layout', async () => {
    const render = () => renderToString(createSSRApp(LineGraph, { mode: 'world-tour' }))
    const browser = await render()
    expect(browser).toContain('View points')
    expect(browser).not.toContain('app-home')
    expect(browser).toContain('viewBox="0 0 600 464"')
    expect(browser).toContain('Season Timeline')
    setAppModeForTests({ app: true })
    const app = await render()
    expect(app).not.toContain('View points')
    expect(app).toContain('app-home')
    expect(app).toContain('app-points')
  })
})

describe('dailyPlan', () => {
  const season = { seasonStart: '2026-12-05', seasonEnd: '2027-02-08', today: '2026-12-25', goal: 250000 }
  const thu = { date: '2026-12-24', y: 73450 }
  const fri = { date: '2026-12-25', y: 76050 }

  it("holds the target still while today's score goes up", () => {
    const morning = dailyPlan({ ...season, points: [thu] })
    const evening = dailyPlan({ ...season, points: [fri, thu] })
    // 176,550 to earn over the 46 days left, today included.
    expect(morning.perDay).toBe(3839)
    expect(evening.perDay).toBe(3839)
    expect([morning.gained, morning.toGo]).toEqual([0, 3839])
    expect([evening.gained, evening.toGo]).toEqual([2600, 1239])
  })
  it("projects the average so far to the season's end", () => {
    expect(dailyPlan({ ...season, points: [thu, fri] }).projected).toBe(Math.round(76050 + (76050 / 20) * 45))
  })
  it("ignores last season's records", () => {
    const p = dailyPlan({ ...season, points: [{ date: '2026-12-01', y: 9000 }] })
    expect([p.total, p.gained, p.projected]).toEqual([0, 0, null])
  })
  it('counts ranked from the placement score, and shows losses', () => {
    const placed = dailyPlan({ ...season, ranked: true, goal: 30000, points: [{ date: '2026-12-25', y: 12500 }] })
    expect(placed.gained).toBe(0)
    const lost = dailyPlan({
      ...season,
      ranked: true,
      goal: 30000,
      points: [
        { date: '2026-12-24', y: 13000 },
        { date: '2026-12-25', y: 12800 },
      ],
    })
    expect(lost.gained).toBe(-200)
    expect(lost.toGo).toBe(lost.perDay + 200)
  })
  it('works on the last day and once the goal is reached', () => {
    expect(dailyPlan({ ...season, today: '2027-02-08', points: [thu] }).perDay).toBe(176550)
    expect(dailyPlan({ ...season, goal: 70000, points: [thu] })).toMatchObject({ reached: true, perDay: 0, toGo: 0 })
  })
})

describe('AppHome', () => {
  const thresholds = [
    { badge: 'Silver 1', points: 70000 },
    { badge: 'Platinum 2', points: 226000 },
    { badge: 'Platinum 1', points: 250000 },
  ]
  const plan = {
    total: 76050,
    startOfToday: 73450,
    gained: 2600,
    perDay: 3839,
    toGo: 1239,
    reached: false,
    projected: 247163,
  }
  const rankInfo = { badge: 'Silver 1', currentFloor: 72000, nextTarget: 90000, nextBadge: 'Gold 4' }
  const render = (props) =>
    renderToString(
      createSSRApp(AppHome, { plan, thresholds, goalIndex: 2, rankInfo, unit: 'fans', fans: true, ...props }),
    )
  it('leads with the required fans per day', async () => {
    const html = await render()
    expect(html).toMatch(/<h1[^>]*>3,839 <small[^>]*>a day/)
    expect(html).toContain('1,239 to go')
    expect(html).toContain('4,050 / 18,000')
    expect(html).toContain('On pace for Platinum 2, 2,837 short')
  })
  it('asks for a goal when there is none', async () => {
    const html = await render({ goalIndex: -1 })
    expect(html).toContain('Choose a goal for a daily target')
    expect(html).not.toContain('a day')
  })
  it('celebrates a reached goal and shows past seasons as final', async () => {
    expect(await render({ plan: { ...plan, reached: true } })).toContain('Goal reached')
    expect(await render({ readOnly: true, seasonName: 'Season 11' })).toContain('Final total, Season 11')
  })
})

describe('AppAddSheet', () => {
  it('already knows the badge on fans seasons, and asks for the total otherwise', async () => {
    const render = (p) => renderToString(createSSRApp(AppAddSheet, { total: 76050, today: '2026-12-25', ...p }))
    const fans = await render({ fans: true })
    expect(fans).toContain('Silver 1')
    expect(fans).toContain('18,000')
    expect(await render({ fans: true, total: 500 })).toContain('Unranked')
    expect(await render({ fans: true, total: 444000 })).toMatch(/Emerald 1.*\/ 444,000/s)
    expect(await render({ unit: 'RS' })).not.toContain('Silver 1')
  })
})

describe('AppPointsList', () => {
  it('shows the logged day, not the day before in western time zones', async () => {
    const pts = [{ date: '2026-12-25', y: 1234 }]
    const html = await renderToString(createSSRApp(AppPointsList, { points: pts, sortedPointsReverse: pts }))
    expect(html).toContain('25')
    expect(html).toContain('1,234')
  })
})

describe('usePanZoom with changing dimensions', () => {
  it('clamps against the current size', () => {
    const width = ref(600)
    const pz = usePanZoom({ width, height: 400, padding: 40 }, ref(true), ref(1))
    pz.svgRef.value = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 400 }) }
    width.value = 300
    // Far right edge: zooming there pins the right side of the new, narrower plot.
    pz.onWheel({ deltaY: -10000, clientX: 300, clientY: 200, preventDefault() {} })
    expect(pz.zoomScale.value).toBe(2)
    expect(pz.translate.x).toBe(-260)
  })
})
