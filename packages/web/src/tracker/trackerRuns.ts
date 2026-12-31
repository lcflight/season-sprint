// How runs of the screen tracker end. A page that the browser kills or that crashes can't
// say so. So a run leaves a note in the browser while it lasts, and holds a lock, which
// goes away with the page. A note without an ending or a lock is from a run that was
// dropped; the next visit finds it. A crash of the whole computer looks the same.
import type { Counted } from '@season-sprint/shared'
import { countUse } from '@/services/usage'

const PREFIX = 'season-sprint:tracker-run:v1:'
const SEEN_MS = 30_000
const DAY_MS = 24 * 60 * 60 * 1000
const COUNT_FOR_MS = 30 * DAY_MS // one that couldn't be sent by then isn't any more
const TELL_FOR_MS = 7 * DAY_MS

type Ending = Counted & ('tracker-stopped' | 'tracker-share-ended' | 'tracker-closed' | 'tracker-dropped')
interface Note {
  /** When it was last known to run. */
  seen: number
  end?: Ending
}

function read(key: string): Note | null {
  try {
    const note = JSON.parse(localStorage.getItem(key)!) as Note | null
    return Number.isFinite(note?.seen) ? note : null
  } catch {
    return null
  }
}
/** Whether it could be written: the browser may block it. */
function write(key: string, note: Note) {
  try {
    localStorage.setItem(key, JSON.stringify(note))
    return true
  } catch {
    return false
  }
}
const locks = () => (typeof navigator === 'undefined' ? undefined : navigator.locks)

export interface TrackerRun {
  /** It saved a score. */
  saved(): void
  end(why: 'tracker-stopped' | 'tracker-share-ended'): void
}

/** Call when the tracker starts reading. */
export function beginRun(): TrackerRun {
  const key = `${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`
  let noted = false
  let over = false
  let hasSaved = false
  let letGo = () => {}
  countUse('tracker-started')

  const seen = (end?: Ending) => {
    if (noted) write(key, { seen: Date.now(), end })
  }
  locks()
    ?.request(key, () => {
      // Only with the lock, or another tab could take it for a dropped one.
      if (over || !(noted = write(key, { seen: Date.now() }))) return
      return new Promise<void>((resolve) => (letGo = resolve))
    })
    .catch(() => {})
  const timer = setInterval(seen, SEEN_MS)
  const onHide = () => seen('tracker-closed')
  const onShow = () => seen() // it was only put aside
  const page = typeof window === 'undefined' ? null : window
  page?.addEventListener?.('pagehide', onHide)
  page?.addEventListener?.('pageshow', onShow)

  return {
    saved() {
      if (hasSaved) return
      hasSaved = true
      countUse('tracker-saved')
    },
    end(why) {
      if (over) return
      over = true
      clearInterval(timer)
      page?.removeEventListener?.('pagehide', onHide)
      page?.removeEventListener?.('pageshow', onShow)
      seen(why)
      letGo()
      if (noted) settleRuns()
      else countUse(why)
    },
  }
}

/**
 * Counts the runs that are over. Resolves to when a dropped one was last seen, once, if
 * its owner should hear of it: null if there is none, it's long ago or the tracker is
 * running again.
 */
export async function settleRuns(): Promise<number | null> {
  try {
    // One tab at a time, so none is counted twice.
    return (await locks()?.request('season-sprint:tracker-runs', settle)) ?? null
  } catch {
    return null
  }
}

async function settle(): Promise<number | null> {
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX))
  // After the keys: a run that starts now has its lock before its note.
  const held = new Set((await navigator.locks.query()).held?.map((lock) => lock.name))
  let dropped: number | null = null
  let running = false
  const over: [string, Ending][] = []
  for (const key of keys) {
    const note = read(key)
    if (note && !note.end && held.has(key)) {
      running = true
      continue
    }
    if (!note || Date.now() - note.seen > COUNT_FOR_MS) {
      localStorage.removeItem(key)
      continue
    }
    if (!note.end) {
      note.end = 'tracker-dropped'
      write(key, note)
      if (Date.now() - note.seen < TELL_FOR_MS) dropped = Math.max(dropped ?? 0, note.seen)
    }
    over.push([key, note.end])
  }
  // Doesn't wait for the server; what can't be counted now is tried on the next visit.
  sending = sending.then(async () => {
    for (const [key, end] of over) {
      if (read(key) && (await countUse(end))) localStorage.removeItem(key)
    }
  })
  return running ? null : dropped
}
let sending: Promise<void> = Promise.resolve()
