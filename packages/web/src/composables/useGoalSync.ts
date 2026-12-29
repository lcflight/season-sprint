import { ref, watch, type Ref } from 'vue'
import { getAuthorizationHeader, getGoals, setGoal } from '@/services/api'
import { currentUser } from '@/services/scoreSync'
import { loadStateWithKey, saveStateWithKey } from '@/utils/storage'
import type { GameMode } from '@season-sprint/shared'

/**
 * Keeps one mode's goal rank the same on every device the user signs in on. The
 * account's goal wins; a goal that only this browser knows (from before goals
 * were synced) is sent up if the account has none.
 *
 * A pick shows at once and is remembered as unsent until the server has it, so
 * one made offline is sent next time instead of being undone.
 *
 * Browsers are shared, so an unsent pick is kept per user, and the goal this
 * browser has saved is dropped when somebody else signs in.
 */
export function useGoalSync({
  mode,
  ready,
  localBadge,
  show,
  forget,
}: {
  mode: GameMode
  /** The live season's ranks are on screen; the goal is (re)shown whenever this turns true. */
  ready: Ref<boolean>
  /** The goal this browser has saved, or ''. */
  localBadge: () => string
  /** `live`: it was just changed on another device, rather than loaded with the page. */
  show: (badge: string, info: { live: boolean }) => void
  /** Drop the goal this browser has saved: it's somebody else's. */
  forget: () => void
}) {
  const ownerKey = `season-sprint:${mode}:goal-owner:v1`
  const unsentKey = () => `season-sprint:${mode}:goal-unsent:v1:${user}`
  let user = currentUser() // null if we can't tell
  let unsent = ((user && loadStateWithKey(unsentKey())) || '') as string
  let badge = unsent
  let sending = false
  let isNews = false // `badge` was changed on another device, and hasn't been shown yet
  let changes = 0 // tells an answer that's been overtaken by a newer goal
  // True once the account's goal is known, or couldn't be fetched.
  const settled = ref(false)

  function setUnsent(v: string) {
    unsent = v
    if (user) saveStateWithKey(unsentKey(), v)
  }

  /** Makes sure the goal here is that of whoever is signed in now. `picked`: they just chose it. */
  function checkUser({ picked = false } = {}) {
    const now = currentUser()
    if (now !== user) {
      user = now
      unsent = ((user && loadStateWithKey(unsentKey())) || '') as string
      badge = unsent
      isNews = false
      changes++
    }
    if (!user) return
    // No owner: saved before owners were, so it's taken to be this user's.
    const owner = loadStateWithKey(ownerKey)
    if (owner === user) return
    saveStateWithKey(ownerKey, user)
    if (!owner || picked) return
    forget()
    if (badge && ready.value) show(badge, { live: false })
  }

  async function send() {
    if (sending) return
    sending = true
    try {
      while (unsent) {
        const sent = unsent
        const by = user
        const auth = await getAuthorizationHeader()
        if (!auth) return
        if (by !== currentUser()) return // signed out meanwhile: theirs waits for them
        await setGoal(mode, sent, auth)
        if (by === user && unsent === sent) setUnsent('')
      }
    } catch (e) {
      console.warn("Couldn't save the goal; it will be sent next time", e)
    } finally {
      sending = false
    }
  }

  function pick(next: string) {
    checkUser({ picked: true })
    changes++
    badge = next
    setUnsent(next)
    return send()
  }

  /** The account's goal, from the server or changed on another device. */
  function receive(next: string) {
    if (unsent || !next) return // this browser's newer pick is on its way
    changes++
    if (next === badge) return
    badge = next
    if (ready.value) show(badge, { live: settled.value })
    else isNews = settled.value
  }

  async function sync() {
    checkUser()
    try {
      if (unsent) return await send()
      const before = changes
      const auth = await getAuthorizationHeader()
      if (!auth) return
      const saved = (await getGoals(auth))?.[mode]
      if (changes !== before) return
      if (saved) receive(saved)
      else if (user && ready.value && localBadge()) await pick(localBadge())
    } catch (e) {
      console.warn("Couldn't fetch the goal", e)
    } finally {
      settled.value = true
    }
  }

  watch(ready, (r) => {
    if (!r || !badge) return
    show(badge, { live: isNews })
    isNews = false
  })

  return { settled, pick, receive, sync }
}
