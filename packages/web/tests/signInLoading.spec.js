// Clerk is slow, blocked, or there's no connection: say so, with a way out (#276).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SignInLoading from '@/components/SignInLoading.vue'
import { start } from './helpers/component'

let page, reload, listeners
beforeEach(() => {
  vi.useFakeTimers()
  reload = vi.fn()
  listeners = {}
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('window', {
    location: { reload },
    addEventListener: (type, fn) => (listeners[type] = fn),
    removeEventListener: (type) => delete listeners[type],
  })
})
afterEach(() => {
  page?.stop()
  page = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('waits a while before saying that sign-in could not load', async () => {
  page = start(SignInLoading)
  await vi.advanceTimersByTimeAsync(9000)
  expect(await page.html()).toContain('auth-spinner')
  await vi.advanceTimersByTimeAsync(2000)
  const html = await page.html()
  expect(html).toContain('load sign-in')
  expect(html).toContain('ad blocker')
  expect(html).toContain('Try again')
  page.vm.retry()
  expect(reload).toHaveBeenCalledTimes(1)
})

it('says so at once when offline, and tries again when the connection returns', async () => {
  navigator.onLine = false
  page = start(SignInLoading)
  expect(await page.html()).toContain('offline')
  expect(reload).not.toHaveBeenCalled()
  listeners.online()
  expect(reload).toHaveBeenCalledTimes(1)
})

it('leaves the page alone once sign-in has loaded', async () => {
  page = start(SignInLoading)
  page.stop()
  page = null
  expect(listeners).toEqual({})
  expect(vi.getTimerCount()).toBe(0)
})
