import { ref } from 'vue'
import {
  cancelAccountDeletion,
  getAccountDeletion,
  getAuthorizationHeader,
  scheduleAccountDeletion,
} from '@/services/api'
import { isClerkEnabled } from '@/services/clerk'
import { currentUser } from '@/services/scoreSync'
import type { AccountDeletionAnswer } from '@season-sprint/shared'
import { loadStateWithKey, saveStateWithKey } from '@/utils/storage'

/**
 * Whether the account is going to be deleted, and when. The server does that by itself
 * (see routes/accountDeletion.ts), so this browser remembers the date: once it has
 * passed, what is kept here for that account can go too.
 */

// When the account of whoever is signed in is deleted, or null. Shared by every component.
const deleteAfter = ref<string | null>(null)
// Whether deletions are paused, so it can be cancelled even after its date.
const paused = ref(false)

const DATES_KEY = 'season-sprint:account-deletion:v1' // { user: date }
const HOUR_MS = 60 * 60 * 1000
// The server deletes every 6 hours and may have to try again.
const SURELY_GONE_MS = 24 * HOUR_MS

const readDates = () => (loadStateWithKey(DATES_KEY) || {}) as Record<string, string>
function remember(user: string, date: string | null) {
  const dates = readDates()
  if ((dates[user] ?? null) === date) return
  if (date) dates[user] = date
  else delete dates[user]
  saveStateWithKey(DATES_KEY, dates)
}

/** Removes what this browser keeps for an account. */
function forget(user: string) {
  try {
    for (const key of Object.keys(localStorage)) {
      // Unsent scores and goals, and choices: these all end with whose they are.
      if (key.endsWith(`:${user}`) || key.endsWith(`.${user}`)) localStorage.removeItem(key)
    }
    for (const mode of ['world-tour', 'ranked']) {
      const ownerKey = `season-sprint:${mode}:goal-owner:v1`
      if (loadStateWithKey(ownerKey) !== user) continue
      localStorage.removeItem(ownerKey)
      localStorage.removeItem(`season-sprint:${mode}:v1`) // the graph's settings, with the goal
    }
  } catch {
    // The browser blocks it; then nothing is kept either.
  }
}

/** Forgets accounts that are deleted by now. */
function forgetDeleted() {
  // Offline, Clerk can't say who is signed in. It could be them.
  if (isClerkEnabled() && !window.Clerk?.loaded) return
  for (const [user, date] of Object.entries(readDates())) {
    if (user === currentUser() || !(Date.now() - Date.parse(date) > SURELY_GONE_MS)) continue
    forget(user)
    remember(user, null)
  }
}

let checkedAt = -Infinity
let latest = 0 // tells an answer that has been overtaken

/** Asks the server. Call it when somebody signs in or out, too. */
async function load() {
  const mine = ++latest
  checkedAt = Date.now()
  const auth = await getAuthorizationHeader().catch(() => null)
  if (mine !== latest) return
  const user = currentUser()
  forgetDeleted()
  deleteAfter.value = (user && readDates()[user]) || null // until the server answers
  paused.value = false
  if (!auth || !user) return
  try {
    const answer = await getAccountDeletion(auth)
    if (mine === latest && user === currentUser()) show(user, answer)
  } catch (e) {
    console.warn("Couldn't check whether the account is going to be deleted", e)
  }
}

function show(user: string, answer: AccountDeletionAnswer) {
  deleteAfter.value = answer.deleteAfter
  paused.value = !!answer.paused
  remember(user, answer.deleteAfter)
}

/** Runs a request that changes it, for whoever is signed in now. */
async function change(request: (auth: string) => Promise<AccountDeletionAnswer>, { fresh = false } = {}) {
  // Fetched now, not when the page opened: it's only good for about a minute.
  const auth = await getAuthorizationHeader({ fresh })
  const user = currentUser()
  if (!auth || !user) throw Object.assign(new Error('Not signed in'), { status: 401 })
  latest++
  const answer = await request(auth)
  latest++
  if (user === currentUser()) show(user, answer)
}

// fresh: an older token doesn't say yet that they just confirmed that it's them.
const schedule = (reason: string) => change((auth) => scheduleAccountDeletion(reason, auth), { fresh: true })
const cancel = () => change((auth) => cancelAccountDeletion(auth))

if (typeof window !== 'undefined') {
  // It may have been changed on another device, or in another tab.
  window.addEventListener?.('focus', () => {
    if (Date.now() - checkedAt > HOUR_MS) load()
  })
  window.addEventListener?.('storage', (e) => {
    const user = currentUser()
    if (e.key === DATES_KEY && user) deleteAfter.value = readDates()[user] ?? null
  })
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' })
export const deletionTime = (date: string) => dateFormat.format(new Date(date))

export function useAccountDeletion() {
  return { deleteAfter, paused, load, schedule, cancel }
}
