import { reactive, ref } from 'vue'
import { getFlags, getAuthorizationHeader } from '@/services/api'
import { isClerkEnabled } from '@/services/clerk'

// Module-level singleton so every component shares one resolved flag set.
const flags = reactive<Record<string, boolean>>({})
const isAdmin = ref(false)
// True once these are the flags of whoever is signed in. While it's false nobody is, or
// they couldn't be fetched, and an empty set of flags means nothing.
const loaded = ref(false)
let inflight: Promise<void> | null = null

// After a failure: a few more tries, and then whenever the user comes back.
const RETRY_MS = [2000, 5000, 15_000, 30_000]
let failures = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined

// Local-only convenience: in dev-auth mode (no Clerk) on a development build,
// treat the dev user as an admin with every feature flag on, so the Ranked and
// Admin tabs are testable without touching the DB. Never applies to a
// production build (NODE_ENV === 'production'), even if Clerk is misconfigured.
const DEV_FLAG_OVERRIDE = !isClerkEnabled() && process.env.NODE_ENV !== 'production'

function applyDevOverride() {
  if (!DEV_FLAG_OVERRIDE) return
  isAdmin.value = true
  // Turn on any flags the server reported, plus known UI-gated flags.
  for (const k of Object.keys(flags)) flags[k] = true
  flags.ranked = true
  flags.screenTracker = true
}

// Apply immediately so the very first render already reflects dev access,
// without waiting for loadFlags to run.
applyDevOverride()
if (DEV_FLAG_OVERRIDE) loaded.value = true

/**
 * Fetch the current user's resolved flags + admin status from the server.
 * Clears them when unauthenticated. Safe to call repeatedly;
 * concurrent calls share a single in-flight request.
 */
async function loadFlags(): Promise<void> {
  // In dev-auth mode everything is granted locally — skip the server entirely
  // so the tabs appear instantly instead of after a slow/timing-out request.
  if (DEV_FLAG_OVERRIDE) {
    applyDevOverride()
    loaded.value = true
    return
  }
  if (inflight) return inflight
  clearTimeout(retryTimer)
  inflight = (async () => {
    let succeeded = false
    try {
      const authHeader = await getAuthorizationHeader()
      if (!authHeader) {
        // Signed out — clear any previously loaded state.
        for (const k of Object.keys(flags)) delete flags[k]
        isAdmin.value = false
        failures = 0
        return
      }
      const data = await getFlags(authHeader)
      const next = data?.flags || {}
      for (const k of Object.keys(flags)) {
        if (!(k in next)) delete flags[k]
      }
      Object.assign(flags, next)
      isAdmin.value = Boolean(data?.isAdmin)
      succeeded = true
      failures = 0
    } catch (e) {
      console.warn('Failed to load feature flags', e)
      // Fail closed: never preserve stale admin/feature access on error, and
      // leave `loaded` false so route guards retry instead of trusting state.
      for (const k of Object.keys(flags)) delete flags[k]
      isAdmin.value = false
      if (failures < RETRY_MS.length) retryTimer = setTimeout(loadFlags, RETRY_MS[failures])
      failures++
    } finally {
      loaded.value = succeeded
      inflight = null
    }
  })()
  return inflight
}

function onReturn() {
  if (failures && !document.hidden) loadFlags()
}
if (typeof window !== 'undefined') {
  for (const event of ['focus', 'online']) window.addEventListener?.(event, onReturn)
}

export function useFlags() {
  return { flags, isAdmin, loaded, loadFlags }
}
