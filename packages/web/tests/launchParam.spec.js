import { describe, it, expect } from 'vitest'
import {
  wantsTracker,
  withoutTrackParam,
  captureTrackerLaunch,
  trackerLaunchPending,
  clearTrackerLaunch,
} from '@/tracker/launchParam'

function fakeWindow(href) {
  const store = new Map()
  const win = {
    location: new URL(href),
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    history: {
      state: null,
      replaceState: (_s, _t, url) => {
        win.location = new URL(url, win.location.origin)
      },
    },
  }
  return win
}

describe('tracker launch param', () => {
  it('recognises ?track in its forms', () => {
    expect(wantsTracker('?track')).toBe(true)
    expect(wantsTracker('?track=1')).toBe(true)
    expect(wantsTracker('?a=b&track=yes')).toBe(true)
    expect(wantsTracker('?track=0')).toBe(false)
    expect(wantsTracker('?tracking=1')).toBe(false)
    expect(wantsTracker('')).toBe(false)
  })

  it('strips only the param', () => {
    expect(withoutTrackParam('https://x.test/world-tour?track&a=1#h')).toBe('/world-tour?a=1#h')
    expect(withoutTrackParam('https://x.test/?track=1')).toBe('/')
  })

  it('captures, strips the URL and stays pending until cleared or stale', () => {
    const win = fakeWindow('https://app.test/?track')
    expect(captureTrackerLaunch(win, 1000)).toBe(true)
    expect(win.location.search).toBe('')
    expect(trackerLaunchPending(win, 1000 + 9 * 60 * 1000)).toBe(true) // survives a sign-in
    expect(trackerLaunchPending(win, 1000 + 11 * 60 * 1000)).toBe(false)
    clearTrackerLaunch(win)
    expect(trackerLaunchPending(win, 2000)).toBe(false)
  })

  it('does nothing on a normal visit', () => {
    const win = fakeWindow('https://app.test/world-tour')
    expect(captureTrackerLaunch(win, 1000)).toBe(false)
    expect(win.location.pathname).toBe('/world-tour')
  })
})
