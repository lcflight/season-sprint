import { computed, ref } from 'vue'

// The app layout (fixed top bar, bottom action bar, one scrolling pane) is used when
// Season Sprint runs installed AND the window is phone-sized. A browser tab, or
// a wide installed window on a computer, keeps the normal page layout.
const INSTALLED_QUERY = '(display-mode: standalone), (display-mode: fullscreen)'
// The height clause keeps a phone in landscape (wider than 820px) in the app layout.
const PHONE_QUERY = '(max-width: 820px), (max-height: 500px)'

// Module-level singletons (same pattern as useFlags): the shell, its bottom bar
// and the mode views all share them.
const isApp = ref(false)
type View = 'home' | 'records'
// "home" (daily target + graph) or "records". App.vue sets it from the URL, so
// the phone's own back gesture leaves Records.
const activeView = ref<View>('home')
// The add sheet, opened from the bottom bar and rendered by LineGraph, which
// owns the data and says whether adding is possible and what to call it.
const adding = ref(false)
const addLabel = ref('')

export function shouldUseAppLayout({ installed, phoneSized }: { installed: boolean; phoneSized: boolean }): boolean {
  return !!installed && !!phoneSized
}

/** Opened as an installed app instead of in a browser tab. */
export function isInstalled(win: Window): boolean {
  return (
    !!win.matchMedia?.(INSTALLED_QUERY).matches ||
    // iOS Home Screen apps on versions without display-mode.
    (win.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true
  )
}

/** Start following the display mode. Call once, before the app mounts. */
export function initAppMode(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win?.matchMedia) return
  const installedMq = win.matchMedia(INSTALLED_QUERY)
  const phoneMq = win.matchMedia(PHONE_QUERY)
  // Development builds only: "?app" shows the app layout in a normal browser.
  const forced = process.env.NODE_ENV !== 'production' && new URLSearchParams(win.location?.search || '').has('app')

  const update = () => {
    isApp.value = shouldUseAppLayout({
      installed: forced || isInstalled(win),
      phoneSized: phoneMq.matches,
    })
    win.document.documentElement.classList.toggle('app-mode', isApp.value)
  }
  for (const mq of [installedMq, phoneMq]) mq.addEventListener?.('change', update)
  update()
}

function setView(view: unknown) {
  activeView.value = view === 'records' ? 'records' : 'home'
  adding.value = false
}

/** Whether content belonging to `view` is on screen. Always true outside the app layout. */
function inView(view: View) {
  return !isApp.value || activeView.value === view
}

export function useAppMode() {
  return {
    isApp: computed(() => isApp.value),
    activeView: computed(() => activeView.value),
    setView,
    inView,
    adding,
    addLabel,
  }
}

/** Test-only: put the singletons into a known state. */
export function setAppModeForTests({ app = false, view = 'home' }: { app?: boolean; view?: View } = {}) {
  isApp.value = app
  activeView.value = view
  adding.value = false
  addLabel.value = ''
}
