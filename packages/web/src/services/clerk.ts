import { useUser } from '@clerk/vue'

const w = typeof window !== 'undefined' ? window : undefined

/**
 * Whether the Clerk auth plugin is active in this environment. Mirrors the
 * mounting condition in main.js: Clerk is skipped when there's no publishable
 * key, or on localhost with a live key (a test key should be used locally).
 * When disabled the app runs in dev-auth mode and isn't gated behind sign-in.
 */
export function isClerkEnabled(): boolean {
  const key = process.env.VUE_APP_CLERK_PUBLISHABLE_KEY
  const host = w?.location?.hostname
  const isLocalDevHost = host === 'localhost' || host === '127.0.0.1'
  const isLiveClerkKey = typeof key === 'string' && key.startsWith('pk_live_')
  return Boolean(key) && !(isLocalDevHost && isLiveClerkKey)
}

type RawUser = NonNullable<ReturnType<typeof useUser>['user']['value']>

export interface AppUser {
  id: string
  email: string | null
  username: string | null
  firstName: string | null
  lastName: string | null
  imageUrl: string | null
  _raw: RawUser
}

/**
 * Normalizes a Clerk user into a lightweight POJO for app-wide use.
 */
function normalizeUser(u: RawUser | null | undefined): AppUser | null {
  if (!u) return null
  const primaryEmail = u.primaryEmailAddress?.emailAddress ?? u.emailAddresses?.[0]?.emailAddress ?? null

  return {
    id: u.id,
    email: primaryEmail,
    username: u.username ?? null,
    firstName: u.firstName ?? null,
    lastName: u.lastName ?? null,
    imageUrl: u.imageUrl ?? null,
    // Keep the raw user available if you need additional fields
    _raw: u,
  }
}

async function waitForClerk(timeoutMs = 8000): Promise<Window['Clerk'] | undefined> {
  const start = Date.now()
  return new Promise((resolve) => {
    const check = () => {
      const clerk = w?.Clerk
      if (clerk && (clerk.loaded === true || clerk.user || clerk.session)) {
        resolve(clerk)
        return
      }
      if (timeoutMs && timeoutMs > 0 && Date.now() - start > timeoutMs) {
        resolve(undefined)
        return
      }
      setTimeout(check, 50)
    }
    check()
  })
}

/**
 * Returns the current Clerk user immediately if available; otherwise null.
 * Useful when you don't want to wait for Clerk to finish loading.
 */
export function getClerkUserSync(): AppUser | null {
  try {
    const { isLoaded, isSignedIn, user } = useUser()
    if (isLoaded?.value && isSignedIn?.value && user?.value) {
      return normalizeUser(user.value)
    }
  } catch {
    // Using Clerk composable outside of component setup; fall back to window.Clerk
  }
  const clerkUser = w?.Clerk?.user
  return clerkUser ? normalizeUser(clerkUser) : null
}

/**
 * Resolves with the current Clerk user once Clerk has loaded.
 * If the user is signed out, resolves to null.
 */
export async function getClerkUser(
  options: {
    /** If false and Clerk isn't loaded yet, return null immediately. */
    waitForLoad?: boolean
    /** Maximum time to wait before resolving null. Set to 0 to wait indefinitely. */
    timeoutMs?: number
  } = {},
): Promise<AppUser | null> {
  const { waitForLoad = true, timeoutMs = 8000 } = options

  // Try via composable first (works within component setup)
  try {
    const { isLoaded, isSignedIn, user } = useUser()
    if (isLoaded?.value) {
      return isSignedIn?.value ? normalizeUser(user?.value) : null
    }
    if (!waitForLoad) return null

    // Wait reactively for composable to load
    return await new Promise((resolve) => {
      const start = Date.now()
      const check = () => {
        if (isLoaded?.value) {
          resolve(isSignedIn?.value ? normalizeUser(user?.value) : null)
          return
        }
        if (timeoutMs && timeoutMs > 0 && Date.now() - start > timeoutMs) {
          resolve(null)
          return
        }
        setTimeout(check, 50)
      }
      check()
    })
  } catch {
    // Probably outside component setup; fall back to window.Clerk
  }

  if (!waitForLoad) {
    return w?.Clerk?.user ? normalizeUser(w.Clerk.user) : null
  }

  await waitForClerk(timeoutMs)
  return w?.Clerk?.user ? normalizeUser(w.Clerk.user) : null
}

/**
 * Convenience helper to fetch a Clerk session token (JWT) for API calls.
 * Works both inside and outside of component setup.
 */
export async function getAuthToken(getTokenOptions?: { skipCache?: boolean }): Promise<string | null> {
  // window.Clerk is there before it knows who is signed in, so wait for that too.
  const clerk = await waitForClerk(8000)
  const session = clerk?.session
  if (session && typeof session.getToken === 'function') {
    return await session.getToken(getTokenOptions)
  }
  return null
}
