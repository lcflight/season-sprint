import type { Counted } from '@season-sprint/shared'
import { addUse, getAuthorizationHeader } from '@/services/api'
import { isInstalled } from '@/composables/useAppMode'

/**
 * Adds one to today's total of `name`, which says nothing about who it was. Never
 * throws: a missing count mustn't get in anybody's way. Resolves to whether it worked.
 */
export async function countUse(name: Counted): Promise<boolean> {
  try {
    const auth = await getAuthorizationHeader()
    if (!auth) return false
    await addUse(name, auth)
    return true
  } catch {
    return false
  }
}

/** Counts that Season Sprint was opened: once a day (UTC) in this browser. */
export async function countOpened() {
  const name = isInstalled(window) ? 'opened-installed' : 'opened-browser'
  const key = `season-sprint:counted:v1:${name}`
  const day = new Date().toISOString().slice(0, 10)
  try {
    if (localStorage.getItem(key) === day) return
    localStorage.setItem(key, day)
    if (!(await countUse(name))) localStorage.removeItem(key)
  } catch {
    // The browser blocks site data. It would count every visit, so it counts none.
  }
}
