import { getCurrentScope, onScopeDispose, ref } from 'vue'
import { formatDate } from '@/utils/date'

const MINUTE = 60 * 1000

// One for the whole app, so everything on screen changes day at the same moment.
const today = ref('')
let users = 0
let timer: ReturnType<typeof setTimeout> | undefined

function check() {
  const now = new Date()
  today.value = formatDate(now)
  clearTimeout(timer)
  // At midnight, but looking every minute: a computer that slept, or whose clock
  // or time zone was changed, would be late for a timer set for midnight.
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  timer = setTimeout(check, Math.min(MINUTE, Math.max(1, midnight.getTime() - now.getTime())))
}

/** Today's date here (YYYY-MM-DD, a ref), also when the page stays open past midnight. */
export function useToday() {
  if (typeof document === 'undefined' || !getCurrentScope()) {
    today.value = formatDate(new Date())
    return today
  }
  const page = document
  if (!users++) page.addEventListener?.('visibilitychange', check)
  check()
  onScopeDispose(() => {
    if (--users) return
    page.removeEventListener?.('visibilitychange', check)
    clearTimeout(timer)
  })
  return today
}
