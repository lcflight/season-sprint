// The graph's own elements: that the right one is measured, and that the mouse reaches
// the code that zooms. What is drawn is checked in lineGraph.spec.js.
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
vi.mock('@/utils/season', () => ({ loadSeasonJson: vi.fn(async () => ({ seasons: [], currentSeason: null })) }))
import { setAppModeForTests } from '@/composables/useAppMode'
import LineGraph from '@/components/LineGraph.vue'
import WT_RANKS from '@/data/worldTourRanks.json'
import WT_RANKS_BY_SEASON from '@/data/worldTourRanksBySeason.json'
import { loadSeasonJson } from '@/utils/season'
import { show } from './helpers/screen'

let page
let watched // the elements whose size is followed: Map(element -> tell its size)
const settings = {}
async function open(props) {
  page = show(LineGraph, {
    storageKey: 'world-tour',
    goalOptions: WT_RANKS,
    seasonGoalOptions: WT_RANKS_BY_SEASON,
    ...props,
  })
  await vi.waitFor(() => expect(account.api.getRecords).toHaveBeenCalled(), { interval: 5 })
  await new Promise((resolve) => setImmediate(resolve)) // the scores are in
  await nextTick()
}
const named = (name) => (el) => [el.attrs.class].flat().includes(name)
const chart = () => page.find((el) => el.attrs['aria-label'] === 'Line chart')
const recenter = () => page.find(named('recenter-btn'))
/** Where the zoomed part of the chart is: { x, y, scale }. */
const view = () => {
  const plot = page.find((el) => /^translate/.test(el.attrs.transform), chart())
  const [x, y, scale] = plot.attrs.transform.match(/-?[\d.]+/g).map(Number)
  return { x, y, scale }
}

beforeEach(() => {
  account.reset()
  watched = new Map()
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(settings), setItem() {} })
  vi.stubGlobal('document', { readyState: 'complete', hidden: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell) {
        this.observe = (el) => watched.set(el, (width, height) => tell([{ contentRect: { width, height } }]))
        this.unobserve = (el) => watched.delete(el)
        this.disconnect = () => watched.clear()
      }
    },
  )
})
afterEach(() => {
  page.stop()
  setAppModeForTests()
  delete settings.enableNavigation
  vi.unstubAllGlobals()
})

it("is drawn at the size of the phone's frame, and follows it", async () => {
  setAppModeForTests({ app: true })
  await open()
  const [[frame, resize]] = watched
  expect(watched.size).toBe(1)
  expect(named('chart-wrapper')(frame)).toBe(true)
  expect(page.find((el) => el === chart(), frame)).toBeTruthy()
  resize(390, 512)
  await nextTick()
  expect(chart().attrs.viewBox).toBe('0 0 390 512')
  resize(844, 260) // turned on its side
  await nextTick()
  expect(chart().attrs.viewBox).toBe('0 0 844 260')
})

/** The chart at twice its own size on screen. */
async function openZoomable() {
  settings.enableNavigation = true
  await open()
  const [, , width, height] = chart().attrs.viewBox.split(' ')
  chart().getBoundingClientRect = () => ({ left: 0, top: 0, width: width * 2, height: height * 2 })
}

it('zooms where the mouse is, moves with it, and recenters with the button', async () => {
  await openZoomable()
  expect(recenter()).toBeUndefined()

  chart().fire('wheel', { clientX: 700, clientY: 500, deltaY: -300 })
  await nextTick()
  const { x, y, scale } = view()
  expect(scale).toBeGreaterThan(1.2)
  // What was under the mouse (350, 250 in the drawing) still is.
  expect(x + 350 * scale).toBeCloseTo(350)
  expect(y + 250 * scale).toBeCloseTo(250)

  chart().fire('pointerdown', { pointerId: 1, clientX: 700, clientY: 500 })
  chart().fire('pointermove', { pointerId: 1, clientX: 720, clientY: 490 })
  chart().fire('pointerup', { pointerId: 1 })
  await nextTick()
  expect(view().x - x).toBeCloseTo(10)
  expect(view().y - y).toBeCloseTo(-5)

  recenter().fire('click')
  await nextTick()
  expect(view()).toEqual({ x: 0, y: 0, scale: 1 })
  expect(recenter()).toBeUndefined()
})

it('zooms between two fingers', async () => {
  await openZoomable()
  const finger = (event, pointerId, clientX) => chart().fire(event, { pointerId, clientX, clientY: 500 })
  finger('pointerdown', 1, 600)
  finger('pointerdown', 2, 800)
  finger('pointermove', 2, 800)
  finger('pointermove', 1, 500) // half as far apart again, now around 650
  await nextTick()
  const { x, y, scale } = view()
  expect(scale).toBeCloseTo(1.5)
  expect(x + 325 * scale).toBeCloseTo(325)
  expect(y + 250 * scale).toBeCloseTo(250)
})

it("goes on from the finger that's left after a pinch", async () => {
  await openZoomable()
  const finger = (event, pointerId, clientX) => chart().fire(event, { pointerId, clientX, clientY: 500 })
  finger('pointerdown', 1, 600)
  finger('pointerdown', 2, 800)
  finger('pointermove', 2, 800)
  finger('pointermove', 1, 500)
  await nextTick()
  const { x, y } = view()
  finger('pointerup', 2)
  finger('pointermove', 1, 502)
  await nextTick()
  expect(view().x - x).toBeCloseTo(1)
  expect(view().y).toBeCloseTo(y)
})

it('stays in its frame when the phone is turned, with the dates of what is on screen', async () => {
  setAppModeForTests({ app: true })
  settings.enableNavigation = true
  await open()
  const [[, resize]] = watched
  resize(390, 512)
  await nextTick()
  chart().getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 512 })
  const dates = () => {
    const found = []
    page.find((el) => (named('app-date')(el) && found.push(el.children.map((c) => c.text).join('')), false))
    return found
  }
  const before = dates()
  chart().fire('wheel', { clientX: 366, clientY: 480, deltaY: -2000 }) // into the bottom right corner
  await nextTick()
  expect(view().scale).toBe(2)
  expect(dates()[0]).not.toBe(before[0]) // halfway the season now
  expect(dates()[1]).toBe(before[1])

  resize(844, 260)
  await nextTick()
  const { x, y } = view()
  const [left, right, top, bottom] = [x + 24 * 2, x + 820 * 2, y + 24 * 2, y + 236 * 2]
  expect(left).toBeLessThanOrEqual(24)
  expect(right).toBeGreaterThanOrEqual(820)
  expect(top).toBeLessThanOrEqual(24)
  expect(bottom).toBeGreaterThanOrEqual(236)
})

describe('pointing at the graph', () => {
  const season = (name, from, to) => ({ name, start: `${from}T00:00:00.000Z`, end: `${to}T00:00:00.000Z` })
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
    vi.mocked(loadSeasonJson).mockResolvedValue({
      seasons: [season('Season 11', '2026-07-09', '2026-10-20'), season('Season 12', '2026-10-20', '2027-02-04')],
    })
    account.give({
      '2026-08-20': 550,
      '2026-12-01': 3000,
      '2026-12-02': 6000,
      '2026-12-10': 119000,
      '2026-12-11': 122000,
    })
    account.give({ '2026-12-12': 124000 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(loadSeasonJson).mockResolvedValue({ seasons: [], currentSeason: null })
  })
  const words = (el) => el.text + el.children.map(words).join(' ')
  const readout = () => {
    const el = page.find(named('readout'))
    return el && words(el).replace(/\s+/g, ' ').trim()
  }
  const all = (name) => {
    const found = []
    page.find((el) => (named(name)(el) && found.push(el), false))
    return found
  }
  const point = async (x, y, event = 'pointermove', more = {}) => {
    const [, , width, height] = chart().attrs.viewBox.split(' ').map(Number)
    chart().getBoundingClientRect = () => ({ left: 0, top: 0, width, height })
    chart().fire(event, { pointerId: 1, clientX: x, clientY: y, ...more })
    await nextTick()
  }
  const at = (el) => [Number(el.attrs.cx), Number(el.attrs.cy)]
  const dot = (n) => at(all('point')[n].children[0])

  it('says the day, the badge and what was earned', async () => {
    await open()
    expect(readout()).toBeUndefined()
    await point(...dot(3))
    expect(readout()).toBe('Fri, Dec 11, 2026 Gold 3 12,000 / 22,000 +3,000 that day')
    expect(at(page.find(named('pointed-at')))).toEqual(dot(3))
    await point(dot(2)[0] - 2, 420) // among the bars, where this day is left out
    expect(readout()).toBe('Thu, Dec 10, 2026 Gold 3 9,000 / 22,000 +113,000 since Dec 2, bar left out')
    await point(60, 200) // nothing near
    expect(readout()).toBeUndefined()
  })

  it('goes away with the mouse, but stays after a tap', async () => {
    await open()
    await point(...dot(0))
    await point(0, 0, 'pointerleave', { pointerType: 'mouse' })
    expect(readout()).toBeUndefined()
    await point(...dot(0), 'pointerdown', { pointerType: 'touch' })
    await point(0, 0, 'pointerleave', { pointerType: 'touch' })
    expect(readout()).toContain('Dec 1, 2026 Bronze 4 1,000 / 4,000')
  })

  it('names the compared season, with its own day and ranks', async () => {
    await open()
    const compare = page.find((el) => el.tag === 'select' && el.children.some((o) => words(o).trim() === 'None'))
    compare.fire('change', { target: { value: 'Season 11' } })
    await nextTick()
    await point(...at(all('overlay-point')[0].children[0]))
    expect(readout()).toBe('Season 11, Thu, Aug 20, 2026 Gold 2 25 / 75')
  })
})
