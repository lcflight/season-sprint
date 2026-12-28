// The phone's add sheet: Back (#271) and a double tap on Save (#272).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/world-tour' }), useRouter: () => ({}) }))
import AppActionBar from '@/components/AppActionBar.vue'
import { useBackCloses } from '@/composables/useBackCloses'
import { setAppModeForTests, useAppMode } from '@/composables/useAppMode'
import { start } from './helpers/component'

let entries, listeners, scope, isOpen, close
beforeEach(() => {
  entries = [{ position: 0, back: null }]
  listeners = new Set()
  vi.stubGlobal('window', {
    history: {
      get state() {
        return entries.at(-1)
      },
      pushState: (state) => entries.push(state),
      back: vi.fn(() => {
        entries.pop()
        for (const fn of [...listeners]) fn()
      }),
    },
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  })
  isOpen = ref(false)
  close = vi.fn(() => (isOpen.value = false))
  scope = effectScope()
  scope.run(() => useBackCloses(isOpen, close))
})
afterEach(() => {
  scope.stop()
  setAppModeForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const set = async (open) => {
  isOpen.value = open
  await nextTick()
}

it('closes on Back, and leaves the page where it was', async () => {
  await set(true)
  expect(entries).toEqual([
    { position: 0, back: null },
    { position: 0, back: null, sheet: true },
  ])
  window.history.back() // the phone's
  await nextTick()
  expect([isOpen.value, entries.length, listeners.size]).toEqual([false, 1, 0])
  expect(window.history.back).toHaveBeenCalledTimes(1)
})

it('leaves no extra Back behind when it is closed in another way', async () => {
  for (let i = 0; i < 2; i++) {
    await set(true)
    await set(false)
    expect(entries).toEqual([{ position: 0, back: null }])
  }
  expect(close).not.toHaveBeenCalled()
})

it('does not go back from a page that was opened meanwhile', async () => {
  await set(true)
  entries.push({ position: 1 })
  await set(false)
  expect(entries.at(-1)).toEqual({ position: 1 })
})

it('does not open again from the second tap on Save', () => {
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const { adding } = useAppMode()
  const bar = start(AppActionBar)
  bar.vm.add()
  expect(adding.value).toBe(true)
  adding.value = false
  now += 200
  bar.vm.add()
  expect(adding.value).toBe(false)
  now += 400
  bar.vm.add()
  expect(adding.value).toBe(true)
  bar.stop()
})
