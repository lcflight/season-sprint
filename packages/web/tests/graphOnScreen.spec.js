// The graph's own elements: that the right one is measured, and that the mouse reaches
// the code that zooms. What is drawn is checked in lineGraph.spec.js.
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
vi.mock('@/utils/season', () => ({ loadSeasonJson: vi.fn(async () => ({ seasons: [], currentSeason: null })) }))
import { setAppModeForTests } from '@/composables/useAppMode'
import LineGraph from '@/components/LineGraph.vue'
import { show } from './helpers/screen'

let page
let watched // the elements whose size is followed: Map(element -> tell its size)
const settings = {}
async function open() {
  page = show(LineGraph, { storageKey: 'world-tour' })
  await vi.waitFor(() => expect(requestAnimationFrame).toHaveBeenCalled(), { interval: 5 }) // the scores are in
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
