// "?track" in the URL (e.g. from a Steam launch option) asks the app to offer
// starting the screen tracker in a centre popup. Without it, nothing shows.
//
// The param is read once, as early as possible (before the router's
// redirects can drop it), removed from the address bar so a reload or a
// bookmark doesn't ask again, and remembered for a few minutes in
// sessionStorage so it survives signing in first.

export const TRACK_PARAM = 'track'
const KEY = 'season-sprint:tracker-launch'
const TTL_MS = 10 * 60 * 1000

/** True if `search` (location.search) asks for the tracker prompt. */
export function wantsTracker(search: string): boolean {
  const p = new URLSearchParams(search || '')
  if (!p.has(TRACK_PARAM)) return false
  const v = (p.get(TRACK_PARAM) || '').toLowerCase()
  return !['0', 'false', 'no', 'off'].includes(v)
}

/** `href` without the param (other params and the hash kept). */
export function withoutTrackParam(href: string): string {
  const u = new URL(href)
  u.searchParams.delete(TRACK_PARAM)
  return u.pathname + (u.searchParams.toString() ? `?${u.searchParams}` : '') + u.hash
}

/**
 * Read and strip the param from the current page. Call once at startup.
 * Returns whether a prompt is pending (from this URL or a recent one).
 */
export function captureTrackerLaunch(
  win: Window | null = typeof window !== 'undefined' ? window : null,
  now = Date.now(),
): boolean {
  if (!win) return false
  try {
    if (wantsTracker(win.location.search)) {
      win.sessionStorage.setItem(KEY, String(now))
      win.history.replaceState(win.history.state, '', withoutTrackParam(win.location.href))
    }
  } catch {
    // Storage or history unavailable: the prompt just won't survive a sign-in.
  }
  return trackerLaunchPending(win, now)
}

export function trackerLaunchPending(
  win: Window | null = typeof window !== 'undefined' ? window : null,
  now = Date.now(),
): boolean {
  try {
    const at = Number(win?.sessionStorage.getItem(KEY))
    return !!at && now - at < TTL_MS
  } catch {
    return false
  }
}

/** The prompt was answered (or can't be shown): don't show it again. */
export function clearTrackerLaunch(win: Window | null = typeof window !== 'undefined' ? window : null) {
  try {
    win?.sessionStorage.removeItem(KEY)
  } catch {
    // Nothing to clear.
  }
}
