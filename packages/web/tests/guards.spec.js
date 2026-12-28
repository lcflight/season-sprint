// Opening pages: feature flags that can't be fetched (#279), pages for signed-out
// visitors (#282), unknown addresses (#283), and a tab from before an update (#284).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({ getFlags: vi.fn(), getAuthorizationHeader: vi.fn() }))
vi.mock('@/services/api', () => api)
vi.mock('@/services/clerk', () => ({ isClerkEnabled: () => true }))
const tracker = vi.hoisted(() => ({ state: { status: 'idle' } }))
vi.mock('@/composables/useScreenTracker', () => ({ useScreenTracker: () => tracker }))

const Page = { render: () => null }
const RANKED = { flags: { ranked: true }, isAdmin: false }
let router, listeners, guards, useFlags
const at = () => router.currentRoute.value.path

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  listeners = {}
  vi.stubGlobal('window', { addEventListener: (type, fn) => (listeners[type] = fn) })
  vi.stubGlobal('document', { hidden: false })
  api.getFlags.mockReset().mockResolvedValue(RANKED)
  api.getAuthorizationHeader.mockReset().mockResolvedValue('Bearer t')
  tracker.state.status = 'idle'
  guards = await import('@/router/guards')
  ;({ useFlags } = await import('@/composables/useFlags'))
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/world-tour', component: Page },
      { path: '/ranked', component: Page, meta: { flag: 'ranked' } },
      { path: '/admin', component: Page, meta: { admin: true } },
      { path: '/settings', component: () => load() },
    ],
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
let load = async () => Page

describe('pages behind a flag', () => {
  beforeEach(() => guards.guardPages(router))

  it('opens them for the people they are for', async () => {
    await router.push('/ranked')
    expect(at()).toBe('/ranked')
    await router.push('/admin')
    expect(at()).toBe('/world-tour')
  })

  it('stays on Ranked when the flags cannot be fetched, and tries again by itself', async () => {
    api.getFlags.mockRejectedValueOnce(new Error('HTTP 500')).mockRejectedValueOnce(new Error('HTTP 500'))
    await router.push('/ranked')
    const { flags, loaded } = useFlags()
    expect([at(), loaded.value]).toEqual(['/ranked', false])
    await vi.advanceTimersByTimeAsync(2000)
    expect(loaded.value).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect([at(), loaded.value, flags.ranked]).toEqual(['/ranked', true, true])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves Ranked if it turns out not to be on', async () => {
    api.getFlags.mockRejectedValueOnce(new Error('HTTP 500')).mockResolvedValue({ flags: { ranked: false } })
    await router.push('/ranked')
    await vi.advanceTimersByTimeAsync(2000)
    expect(at()).toBe('/world-tour')
  })

  it('stops trying after a few times, until the user comes back', async () => {
    api.getFlags.mockRejectedValue(new Error('offline'))
    await router.push('/ranked')
    await vi.advanceTimersByTimeAsync(600_000)
    expect(api.getFlags).toHaveBeenCalledTimes(5)
    api.getFlags.mockResolvedValue(RANKED)
    listeners.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(useFlags().flags.ranked).toBe(true)
    listeners.focus() // nothing wrong any more
    expect(api.getFlags).toHaveBeenCalledTimes(6)
  })

  it('lets a signed-out visitor stay, and decides once they have signed in', async () => {
    api.getAuthorizationHeader.mockResolvedValue(null)
    await router.push('/ranked')
    expect(at()).toBe('/ranked')
    api.getAuthorizationHeader.mockResolvedValue('Bearer t')
    api.getFlags.mockResolvedValue({ flags: {}, isAdmin: false })
    await useFlags().loadFlags()
    await vi.advanceTimersByTimeAsync(0)
    expect(at()).toBe('/world-tour')
  })
})

describe('a tab from before an update', () => {
  let win, stored
  const missing = Object.assign(new Error('Loading chunk 12 failed.'), { name: 'ChunkLoadError' })
  beforeEach(async () => {
    stored = new Map()
    win = {
      navigator: { onLine: true },
      sessionStorage: {
        getItem: (k) => stored.get(k) ?? null,
        setItem: (k, v) => stored.set(k, v),
        removeItem: (k) => stored.delete(k),
      },
      location: { assign: vi.fn() },
      confirm: vi.fn(),
    }
    guards.reloadAfterUpdate(router, win)
    await router.push('/world-tour')
    load = async () => {
      throw missing
    }
  })
  const open = () => router.push('/settings?tab=keys').catch(() => {})

  it('loads the new version at the page that was asked for, once', async () => {
    await open()
    expect(win.location.assign.mock.calls).toEqual([['/settings?tab=keys']])
    await open() // still not there after loading again
    expect(win.location.assign).toHaveBeenCalledTimes(1)
    await router.push('/ranked') // works, so the next update may do it again
    await open()
    expect(win.location.assign).toHaveBeenCalledTimes(2)
  })
  it('does nothing when offline, for other errors, or if it could go on forever', async () => {
    win.navigator.onLine = false
    await open()
    win.navigator.onLine = true
    load = async () => {
      throw new TypeError('x is not a function')
    }
    await open()
    load = async () => {
      throw missing
    }
    win.sessionStorage.getItem = () => {
      throw new Error('blocked')
    }
    await open()
    expect(win.location.assign).not.toHaveBeenCalled()
  })
  it('asks first while the screen tracker is running', async () => {
    tracker.state.status = 'running'
    win.confirm.mockReturnValue(false)
    await open()
    expect(win.location.assign).not.toHaveBeenCalled()
    win.confirm.mockReturnValue(true)
    await open()
    expect(win.location.assign).toHaveBeenCalledTimes(1)
  })
})
