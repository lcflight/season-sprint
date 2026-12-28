import { onScopeDispose, watch } from 'vue'

/**
 * Lets the phone's Back close a sheet instead of leaving the page (or the app). An open
 * sheet gets an entry in the browser's history, for the same address; Back takes it
 * away. Closed in another way, the sheet removes the entry itself.
 *
 * @param {import('vue').Ref<boolean>} isOpen
 * @param {() => void} close
 */
export function useBackCloses(isOpen, close) {
  if (typeof window === 'undefined') return
  let stopListening = () => {}
  function onBack() {
    stopListening()
    close()
  }
  watch(isOpen, (open) => {
    if (open) {
      // The router keeps its own things in the state, and needs them on the way back.
      window.history.pushState({ ...window.history.state, sheet: true }, '')
      window.addEventListener('popstate', onBack)
      stopListening = () => window.removeEventListener('popstate', onBack)
    } else {
      stopListening()
      // Not after Back, or when the page was left with the sheet open: it's gone by then.
      if (window.history.state?.sheet) window.history.back()
    }
  })
  onScopeDispose(() => stopListening())
}
