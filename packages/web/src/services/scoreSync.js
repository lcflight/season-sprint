import {
  getRecords,
  upsertRecord,
  deleteRecord,
  deleteAllRecords,
  bulkUpsertRecords,
  setRecordBar,
  getAuthorizationHeader,
} from '@/services/api'
import { getClerkUserSync, isClerkEnabled } from '@/services/clerk'
import { takeRecords } from '@/services/recordsCache'
import { isValidDateStr } from '@/utils/date'
import { within } from '@/utils/within'

const ANSWER_MS = 20_000
const BULK_ROWS = 100
const RETRY_MS = 5000
const MAX_RETRY_MS = 5 * 60_000
// How long the live connection may still deliver the echo of our own save.
const ECHO_MS = 10_000

/** Whose scores these are. null if we can't tell; without Clerk there is one dev user. */
export function currentUser() {
  return isClerkEnabled() ? (getClerkUserSync()?.id ?? null) : 'dev'
}

/** The server answered that it won't take this, so sending it again is no use. */
const isRefused = (e) => e?.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)

// Told when one of these hears of saved scores, so another in this tab can catch up.
const listeners = new Set()

/**
 * Calls fn({ user, mode, source, scores }) when a createScoreSync, `source`, has news
 * of what the server has: scores is day -> score. Returns an unsubscribe.
 */
export function onSavedScores(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// One queue at a time, also when a page is left and opened again mid-save.
let line = Promise.resolve()

/**
 * One person's scores in one mode: what the server has, and the changes on their
 * way to it. Those are kept in the browser until the server has them.
 *
 * A change is the score a day should get (null: none), so a later change to the
 * same day replaces it. One that couldn't be sent right away is only sent if the
 * day still has the score it had when the change was made (`base`); otherwise it
 * was changed on another device since, and the person decides.
 *
 * @param {object} opts
 * @param {string|null} opts.user  from currentUser()
 * @param {string} opts.mode
 * @param {() => void} opts.onChange  the scores or the state of a change changed
 */
export function createScoreSync({ user, mode, onChange }) {
  const key = `season-sprint:${mode}:unsent-scores:v1:${user}`
  const saved = new Map() // day -> { id, y, bar }
  // day -> { y, base, tried, old, movedTo, cleared, alone, problem }
  //   base     undefined if the saved scores weren't in yet
  //   tried    scores we sent that may have arrived, though no answer did
  //   old      it has failed or was left from an earlier visit: check `base` first
  //   movedTo  this day's score moves to that day, so it only goes once that is saved
  //   cleared  removed by "delete all"
  //   problem  'rejected' | 'conflict': not sent and not on screen
  const changes = new Map()
  let loaded = false
  let kept = true
  let failing = false
  let failures = 0
  let retryTimer = null
  let closed = false
  let running = null
  let fetching = null
  let replay = null
  let stale = false
  let sentAt = -Infinity

  // ── Kept in the browser ──
  function readStored() {
    try {
      return (user && JSON.parse(localStorage.getItem(key))) || {}
    } catch {
      return {}
    }
  }
  /** Other tabs keep their changes here too, so only touch what is ours: `mine`, [day, change] pairs. */
  function store(mine) {
    if (!user) return void (kept = false)
    try {
      const all = readStored()
      for (const [day, c] of mine) {
        if (changes.has(day)) all[day] = changes.get(day)
        else if (all[day]?.y === c.y) delete all[day]
      }
      if (Object.keys(all).length) localStorage.setItem(key, JSON.stringify(all))
      else localStorage.removeItem?.(key)
      kept = true
    } catch {
      kept = false
    }
  }
  for (const [day, c] of Object.entries(readStored())) {
    if (isValidDateStr(day) && (c?.y === null || Number.isFinite(c?.y))) {
      changes.set(day, { ...c, tried: Array.isArray(c.tried) ? c.tried : [], old: true })
    }
  }

  const waiting = () => [...changes].filter(([, c]) => !c.problem)
  const savedScore = (day) => saved.get(day)?.y ?? null

  // ── What the server has ──
  /** Makes a change to `saved`, again on top of the answer if the scores are being fetched. */
  function apply(fn) {
    fn()
    replay?.push(fn)
  }
  function put(record) {
    const day = String(record.date).slice(0, 10)
    for (const [d, s] of saved) if (s.id === record.id && d !== day) saved.delete(d)
    saved.set(day, { id: record.id, y: record.winPoints, bar: record.bar ?? null })
  }

  function tell() {
    const scores = new Map([...saved].map(([day, s]) => [day, s.y]))
    for (const fn of listeners) fn({ user, mode, source: api, scores })
  }

  /** Runs a request as `user`. The token is theirs, or the request isn't made. */
  async function call(request) {
    for (const fresh of [false, true]) {
      const auth = currentUser() === user ? await within(ANSWER_MS, getAuthorizationHeader({ fresh })) : null
      if (!auth || currentUser() !== user) throw Object.assign(new Error('Not signed in'), { signedOut: true })
      try {
        return await within(ANSWER_MS, request(auth))
      } catch (e) {
        if (e?.status !== 401 || fresh) throw e
      }
    }
  }

  async function fetchSaved() {
    const since = (replay = [])
    try {
      const records = takeRecords(mode) ?? (await call((auth) => getRecords(auth, mode)))
      saved.clear()
      records.forEach(put)
      since.forEach((fn) => fn())
      loaded = true
    } finally {
      replay = null
    }
    tell()
    onChange()
  }
  const refresh = () => (fetching ??= fetchSaved().finally(() => (fetching = null)))

  // ── Sending ──
  function setProblem(day, problem) {
    const hit = [...changes].filter(([d, c]) => d === day || c.movedTo === day)
    for (const [, c] of hit) c.problem = problem
    store(hit)
  }
  /** Sorts out changes that waited: already saved, still fine to send, or overtaken. */
  function checkOld() {
    const old = waiting().filter(([, c]) => c.old)
    for (const [day, c] of old) {
      const now = savedScore(day)
      if (now === c.y) changes.delete(day)
      else if (now !== (c.base ?? null) && !c.tried.includes(now)) setProblem(day, 'conflict')
      else c.old = false
    }
    store(old)
  }

  async function send(batch, request) {
    for (const [, c] of batch) if (!c.tried.includes(c.y)) c.tried.push(c.y)
    sentAt = Date.now()
    let answer
    try {
      answer = await call(request)
    } catch (e) {
      if (!isRefused(e)) throw e
      // One bad row fails the whole batch: find it by sending them one by one.
      if (batch.length > 1 && !batch[0][1].cleared) batch.forEach(([, c]) => (c.alone = true))
      // Unless it was changed again in the meantime: that one still gets its turn.
      else batch.forEach(([day, c]) => changes.get(day) === c && setProblem(day, 'rejected'))
      return
    }
    sentAt = Date.now()
    done(batch, (day) => answer.records.find((r) => String(r.date).startsWith(day)))
  }
  /** The server has this batch. */
  function done(batch, recordOf) {
    for (const [day, sent] of batch) {
      const record = sent.y === null ? null : recordOf(day)
      apply(() => (record ? put(record) : saved.delete(day)))
      const now = changes.get(day)
      if (now === sent) changes.delete(day)
      else if (now) Object.assign(now, { base: sent.y, tried: [] })
    }
    store(batch)
    tell()
  }

  function sendNext() {
    const list = waiting()
    const cleared = list.filter(([, c]) => c.cleared)
    const clearedDays = new Set(cleared.map(([day]) => day))
    if (cleared.length && [...saved.keys()].every((day) => clearedDays.has(day))) {
      return send(cleared, (auth) => deleteAllRecords(auth, mode))
    }
    // Scores before removals, so a failed move can't lose the score.
    const scores = list.filter(([, c]) => c.y !== null)
    const together = scores.filter(([, c]) => !c.alone).slice(0, BULK_ROWS)
    if (together.length > 1) {
      const rows = together.map(([date, c]) => ({ date, winPoints: c.y }))
      return send(together, (auth) => bulkUpsertRecords(rows, auth, mode))
    }
    const [day, c] = scores[0] ?? list[0]
    if (c.y !== null) {
      return send([[day, c]], async (auth) => ({ records: [(await upsertRecord(day, c.y, auth, mode)).record] }))
    }
    const id = saved.get(day)?.id
    if (!id) return done([[day, c]])
    return send([[day, c]], (auth) =>
      deleteRecord(id, auth).catch((e) => {
        if (e?.status !== 404) throw e // 404: already gone
      }),
    )
  }

  async function run() {
    clearTimeout(retryTimer)
    try {
      while (stale || waiting().length) {
        if (stale || waiting().some(([, c]) => c.old)) {
          // An answer already on its way may be from before what we missed.
          if (stale) await fetching?.catch(() => {})
          stale = false
          try {
            await refresh()
          } catch (e) {
            stale = true
            throw e
          }
          checkOld()
        } else {
          await sendNext()
        }
        onChange()
      }
      failing = false
      failures = 0
    } catch (e) {
      console.warn("Couldn't reach the server; unsent scores are kept", e)
      failing = true
      for (const c of changes.values()) c.old = true
      if (!closed) {
        const wait = Math.min(RETRY_MS * 2 ** failures++, MAX_RETRY_MS)
        retryTimer = setTimeout(flush, wait * (0.75 + Math.random() / 2))
      }
    } finally {
      running = null
    }
    onChange()
  }

  /** Sends what is waiting. Resolves once it's all sent, or couldn't be. */
  function flush() {
    if (!running) {
      running = line.then(run)
      line = running.catch(() => {})
    }
    return running
  }
  /** Fetches the scores again, keeping changes on their way. */
  function refetch() {
    stale = true
    return flush()
  }

  // ── Changes made here ──
  function change(day, y, more) {
    const before = changes.get(day)
    if (before?.problem) forget([day])
    const next =
      before && !before.problem
        ? { y, base: before.base, tried: [...before.tried, before.y], old: before.old }
        : { y, base: loaded ? savedScore(day) : undefined, tried: [], old: false }
    changes.set(day, { ...next, ...more })
  }
  function commit() {
    store(changes)
    onChange()
    return flush()
  }
  /** Drops these changes, and the removals that went with them. */
  function forget(days) {
    const gone = [...changes].filter(([day, c]) => days.includes(day) || days.includes(c.movedTo))
    for (const [day] of gone) changes.delete(day)
    store(gone)
  }

  const api = {
    user,
    get loaded() {
      return loaded
    },
    refresh,
    refetch,
    flush,

    set(scores) {
      for (const { date, y } of scores) change(date, y)
      return commit()
    },
    remove(day) {
      for (const c of changes.values()) if (c.movedTo === day) delete c.movedTo
      change(day, null)
      return commit()
    },
    move(from, to, y) {
      change(to, y)
      for (const c of changes.values()) if (c.movedTo === from) c.movedTo = to
      change(from, null, { movedTo: to })
      return commit()
    },
    /**
     * Shows or hides a day's bar in the points-per-day graph: 'shown' | 'hidden'.
     * Rejects, and puts it back, if that couldn't be saved.
     */
    async setBar(day, bar) {
      if (!saved.has(day)) await flush() // a score that is still on its way
      const { id, bar: before } = saved.get(day) ?? {}
      if (!id) throw new Error("That day's score isn't saved yet")
      const set = (value) => {
        apply(() => {
          for (const s of saved.values()) if (s.id === id) s.bar = value
        })
        onChange()
      }
      set(bar)
      try {
        await call((auth) => setRecordBar(id, bar, auth))
      } catch (e) {
        if (saved.get(day)?.bar === bar) set(before)
        throw e
      }
    },
    clear() {
      const days = new Set([...saved.keys(), ...waiting().map(([day]) => day)])
      for (const day of days) change(day, null, { cleared: true })
      return commit()
    },

    /** What to show: day -> score. */
    scores() {
      const all = new Map([...saved].map(([day, s]) => [day, s.y]))
      for (const [day, c] of waiting()) {
        if (c.y === null) all.delete(day)
        else all.set(day, c.y)
      }
      return all
    },
    /** day -> 'shown' | 'hidden', for the days where that was chosen. */
    bars: () => new Map([...saved].filter(([, s]) => s.bar).map(([day, s]) => [day, s.bar])),
    /** Changes that aren't saved, for UnsavedScores.vue. */
    unsaved() {
      const list = (problem) =>
        [...changes]
          .filter(([, c]) => c.problem === problem && !(problem && changes.get(c.movedTo)?.problem === problem))
          .map(([date, c]) => ({ date, y: c.y, saved: savedScore(date) }))
      return { unsent: failing ? list(undefined) : [], rejected: list('rejected'), conflicts: list('conflict'), kept }
    },
    dismiss(problem) {
      forget([...changes].filter(([, c]) => c.problem === problem).map(([day]) => day))
      onChange()
    },
    /** Send the changes that were overtaken after all. */
    overwrite() {
      for (const [day, c] of changes) {
        if (c.problem !== 'conflict') continue
        Object.assign(c, { problem: undefined, base: savedScore(day), tried: [], old: false })
      }
      return commit()
    },

    // ── Changes that arrive over the live connection ──
    received(record) {
      const day = String(record.date).slice(0, 10)
      const same = saved.get(day)?.id === record.id && savedScore(day) === record.winPoints
      // Perhaps the late echo of a save we have since replaced: ask, don't guess.
      if (!same && !changes.has(day) && Date.now() - sentAt < ECHO_MS) return void refetch()
      // Someone else's score while ours is on its way: which came last?
      if (changes.has(day) && changes.get(day).y !== record.winPoints) stale = true
      apply(() => put(record))
      tell()
      onChange()
    },
    receivedDelete(id) {
      apply(() => {
        for (const [day, s] of saved) if (s.id === id) saved.delete(day)
      })
      tell()
      onChange()
    },
    receivedDeleteAll() {
      if (saved.size && Date.now() - sentAt < ECHO_MS) return void refetch()
      apply(() => saved.clear())
      tell()
      onChange()
    },

    close() {
      closed = true
      clearTimeout(retryTimer)
    },
  }
  return api
}
