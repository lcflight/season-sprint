import { watch } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'
import { useFlags } from '@/composables/useFlags'
import { useScreenTracker } from '@/composables/useScreenTracker'

const HOME = '/world-tour'
const RELOADED_KEY = 'season-sprint:reloaded-for-update'

/**
 * Whether this person may see a page. Yes while that isn't known: signed out (App.vue
 * shows the sign-in page there) or the flags couldn't be fetched. The server checks
 * every request anyway.
 */
function isAllowed({ meta }: RouteLocationNormalized): boolean {
  const { flags, isAdmin, loaded } = useFlags()
  if (!loaded.value) return true
  return !(meta.admin && !isAdmin.value) && !(meta.flag && !flags[meta.flag])
}

/** Keeps pages behind a feature flag, and those for admins, to the people they're for. */
export function guardPages(router: Router) {
  const { flags, isAdmin, loaded, loadFlags } = useFlags()
  router.beforeEach(async (to) => {
    // Idempotent: shares one in-flight request.
    if ((to.meta.flag || to.meta.admin) && !loaded.value) await loadFlags()
    return isAllowed(to) || HOME
  })
  // They may only turn up, or change, once the page is open.
  watch([loaded, isAdmin, () => ({ ...flags })], () => {
    if (!isAllowed(router.currentRoute.value)) router.replace(HOME)
  })
}

const isMissingFile = (e: { name?: string; code?: string; message?: string } | null) =>
  /ChunkLoadError|CSS_CHUNK_LOAD_FAILED/.test(`${e?.name} ${e?.code}`) ||
  // The same from the browser itself, with import().
  /dynamically imported module|importing a module script|preload css/i.test(String(e?.message))

/**
 * After an update the files of the version this tab has open are gone, so pages that
 * weren't loaded yet can't be. Loads the new version at the page that was asked for:
 * once, in case that isn't what's wrong.
 */
export function reloadAfterUpdate(router: Router, win: Window = window) {
  router.onError((error, to) => {
    if (!isMissingFile(error) || win.navigator.onLine === false) return
    try {
      if (win.sessionStorage.getItem(RELOADED_KEY)) return
      if (
        useScreenTracker().state.status === 'running' &&
        !win.confirm('Season Sprint was updated. Reload to open this page? That stops the screen tracker.')
      )
        return
      win.sessionStorage.setItem(RELOADED_KEY, '1')
    } catch {
      return // can't tell whether it has reloaded already
    }
    win.location.assign(router.resolve(to.fullPath).href)
  })
  router.afterEach((_to, _from, failure) => {
    if (failure) return
    try {
      win.sessionStorage.removeItem(RELOADED_KEY)
    } catch {
      // Not there either, then.
    }
  })
}
