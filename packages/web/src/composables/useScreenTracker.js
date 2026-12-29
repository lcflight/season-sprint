// In-browser screen tracker (test build, behind the "screenTracker" flag).
//
// The user shares their screen (getDisplayMedia); a worker reads THE FINALS'
// MODES tab and post-match panel from it by template matching
// (src/tracker/screenReader.js), and confirmed changes are saved like a manual
// entry. Frames stay in the browser: only the score
// read from them is sent to the server, plus, if the user opts in, small
// pictures of their World Tour badge (see tracker/badgeSharing.js).
//
// World Tour "X / 24,000" (Gold 2 to Emerald 1) needs the badge named: see
// tracker/badgeMemory.js. Unknown badges raise state.badgePrompt for the card.
//
// Module-level state, so tracking keeps running when the user switches pages.

import { reactive, readonly } from 'vue'
import {
  getAuthorizationHeader,
  shareBadgeSample,
  countSharedBadgeSamples,
  deleteSharedBadgeSamples,
} from '@/services/api'
import { createScoreSync, currentUser, onSavedScores } from '@/services/scoreSync'
import { addDays, formatDate } from '@/utils/date'
import { loadTemplateFiles } from '@/tracker/templateFiles'
import { loadSeasonJson } from '@/utils/season'
import { currentSeasonStart, rankedAnchorFrom } from '@/tracker/rankedAnchor'
import { createFormatCheck } from '@/tracker/formatCheck'
import { FANS_CAP, FANS_CAP_BADGE, fansBadgeName, fansReadoutFromTotal, fansTotalFromReadout } from '@/utils/fans'
import { METALS, badgeLabel, badgeNumber, badgeSimilarity, parseBadgeLabel } from '@/tracker/badgeReader'
import {
  loadMemory,
  learnKnown,
  identify,
  recordAnswer,
  resolveCapRead,
  resolvePostCapRead,
  forgetLearned,
  pendingConfirmations,
  PENDING_MATCH,
  HALF_BADGE,
  fansFloor,
  lastReset,
  bankFor,
  resolveRankedRead,
  rankedTotalFromBadge,
  rankedLabel,
  RANKED_METALS,
} from '@/tracker/badgeMemory'
import { shareKey, loadShareSetting, saveShareSetting, encodeThumb, buildSample } from '@/tracker/badgeSharing'

// Confirm rules.
const CONFIRM_READS = 2 // MODES: identical reads in a row
const POST_CONFIRM_READS = 3 // post-match: more, so a counting-up value never confirms
// The same score again, this soon after it was confirmed, is ignored.
const COOLDOWN_MS = 5 * 60 * 1000 // MODES
const POST_REST_MS = 10 * 1000 // post-match: the panel lasts ~2s
const LOG_MAX = 40
// While nothing changes, log a heartbeat this often so a tracker that is
// running but not recognising anything doesn't look frozen.
const HEARTBEAT_MS = 60 * 1000
const FALLBACK_FRAME_MS = 200
// Ranked reads are placed next to the last saved ranked score (the "anchor").
// When a read can't be placed or saved next to the saved score, re-fetch it at
// most this often, so an entry made in the app while tracking is picked up.
const ANCHOR_REFRESH_MS = 60 * 1000
// Sooner while the card is asking the user to correct a saved score.
const CORRECTION_REFRESH_MS = 15 * 1000

// Learn a metal from reads below 24,000 at most this often.
const LEARN_EVERY_MS = 30 * 1000
const MEMORY_KEY = 'season-sprint:screen-tracker:badges:v1'
const CLIENT_VERSION = 'web'
// After a badge picture couldn't be shared, wait this long before the next try.
const SHARE_RETRY_MS = 60 * 1000
// Loading the tracker's files takes a second or two.
const LOAD_LIMIT_MS = 30 * 1000

const MODE_LABELS = { 'world-tour': 'World Tour', ranked: 'Ranked' }
// Reads wait for the saved scores to arrive, but not longer than this.
const SAVED_WAIT_MS = 5000

const state = reactive({
  status: 'idle', // idle | starting | running | error
  error: '',
  // "stream": frames read in the worker (keeps going in background tabs).
  // "fallback": the page grabs frames on a timer (may slow in the background).
  path: '',
  surface: '', // what was shared: monitor | window | browser
  width: 0,
  height: 0,
  verdict: '',
  readMs: 0,
  reads: 0,
  lastSaved: null, // { mode, value, at }
  log: [], // newest first: { at, text }
  // How long the longest gap between reads was while this tab was hidden.
  // Answers "does it keep reading in the background?" during the test.
  maxHiddenGapMs: 0,
  // The display reports HDR. Windows HDR can wash out shared-screen colours.
  hdr: false,
  // Last saved ranked score, used to place ranked reads (null = none saved).
  rankedAnchor: null,
  // Last saved World Tour total: fans never go down, and post-match
  // "/ 24,000" reads are placed from it.
  worldTourAnchor: null,
  // "Which badge is this?" for an unknown badge at "/ 24,000":
  // { mode, thumb: { w, h, data }, value, required, choices, why, confirmations } or null.
  badgePrompt: null,
  // Why the last score wasn't saved, for the card: { kind, mode, … } or null.
  //   below:    { value, maxValue, total, saved, badge, answered } lower than the saved total
  //   post:     { value, maxValue, saved } post-match score that can't be placed
  //   answered: { badge, saved, same } the badge was named, but its score wasn't needed
  //   unnamed:  { value, maxValue } stopped with the badge question open
  //   reask:    {} the user said their answer was wrong: waiting for the MODES tab
  notice: null,
  // Scores the server doesn't have: mode -> { value, day, why }, why being
  // 'unsent' (still trying), 'conflict' (that day was changed elsewhere) or 'rejected'.
  unsaved: {},
  // Modes with a badge the user named this run, which may have been a mistake.
  answered: [],
  // Score numbers the tracker doesn't recognise, so isn't saving:
  // mode -> { value, maxValue }. Kept after stopping, until the next start.
  formatWarnings: {},
  // Opt-in: share badge pictures to improve badge reading.
  shareBadges: false, // see sharingOn
  sharedCount: null,
})

let worker = null
let stream = null
let fallbackTimer = null
let video = null
let lastReadAt = 0
let lastVerdictKey = ''
let heartbeatAt = 0
let heartbeatReads = 0
let sizeLogged = false
const previewListeners = new Set()
let snapshotWaiter = null
let formatCheck = createFormatCheck()
let anchorFetchedAt = 0
// mode -> latest score of this season, { day, value }: saved, or on its way.
let savedScores = {}
// mode -> the scoreSync that saves its scores and knows the saved ones. Not kept
// between runs, except to get a score saved after the tracker stopped.
const syncs = {}
const sending = new Map() // "mode|day" -> the score given to its sync (see save)
// mode -> { day, value, instead }: a saved score that came from a wrong answer, and
// the saved one from before it, to go by until it is replaced.
let wrong = {}
let byAnswer = {} // mode -> the last score saved, { day, value }, if the user had named a badge
let fetched = false // this run's first fetch is done, so the seasons are known if they can be
let seasons = []
let seasonReset = '' // the last changeover day when the scores were fetched
let refreshing = false
let saving = Promise.resolve() // the save under way, if any
// When a read last agreed with the saved World Tour total; null if none has
// this run, so it isn't known how much was played since.
let confirmedAt = null
let repeat = { reading: null, reads: 0 } // identical reads in a row
let savedKnown = false // the fetch has finished (or failed, or taken too long)
let savedTimer = null
const tracks = new Map() // "screen|mode" -> { reads, lastVal, restUntil, restTotal }

// Badges. memory persists (localStorage); the rest is per tracker run.
let memory = loadMemory(readStorage(MEMORY_KEY))
let sessionId = ''
let answers = [] // this run's prompt answers: { mode, desc, label, inRank, question }; see setAnswers
let skipped = [] // { mode, desc } the user skipped this run: don't ask again
// The reading behind state.badgePrompt, with when it was made (day, at) and the
// score saved at that time.
let promptRead = null
let learnedAt = {} // mode -> last time a known read taught a metal
let sharedKeys = new Set() // "kind|mode|label" shared this run (auto/known: once each)
let shareAfter = 0 // no automatic sharing before this time, after a failure
let shareUser = null // whose choice state.shareBadges is
let shareRemembered = true // the setting is in localStorage, where other tabs can change it
let titleBefore = null

function readStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function saveMemory() {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory))
  } catch {
    // Learning just won't survive a reload.
  }
}

function log(text) {
  state.log.unshift({ at: Date.now(), text })
  if (state.log.length > LOG_MAX) state.log.length = LOG_MAX
}

/** The latest score saved this season, or null: a read equal to it is not saved again. */
const readLast = (mode) => savedScores[mode]?.value ?? null

function setRankedAnchor(value) {
  state.rankedAnchor = value
  worker?.postMessage({ type: 'anchor', ranked: value })
}

/** The sync for this mode's scores, of whoever is signed in. */
function syncFor(mode) {
  const user = currentUser()
  if (syncs[mode] && syncs[mode].user !== user) dropSync(mode)
  if (!syncs[mode]) {
    const sync = createScoreSync({
      user,
      mode,
      onChange() {
        if (syncs[mode] !== sync) return
        if (sync.user !== currentUser()) return dropSync(mode) // not theirs to see
        if (fetched) takeSaved(mode)
        for (const item of sending.values()) if (item.mode === mode && item.failed) checkSent(item)
      },
    })
    syncs[mode] = sync
  }
  return syncs[mode]
}

/** Unsent scores stay in the browser: that user's next visit sends them. */
function dropSync(mode) {
  syncs[mode]?.close()
  delete syncs[mode]
  delete state.unsaved[mode]
  for (const [key, item] of sending) if (item.mode === mode) sending.delete(key)
}

/** The latest score in this mode, { day, value }, or null. */
function latestScore(mode) {
  const [latest] = [...syncFor(mode).scores()].sort(([a], [b]) => (a < b ? 1 : -1))
  if (!latest) return null
  const [day, value] = latest
  const bad = wrong[mode]
  return bad?.day === day && bad.value === value ? bad.instead : { day, value }
}

/** Go by what is saved now. If somebody changed it, this run's answers may have been why. */
function takeSaved(mode) {
  const latest = latestScore(mode)
  const seasonStart = currentSeasonStart(seasons, new Date(today()).getTime())
  const value = rankedAnchorFrom(latest ? [{ date: latest.day, winPoints: latest.value }] : [], seasonStart)
  const changed = value !== readLast(mode)
  savedScores[mode] = value === null ? null : latest
  if (!changed) return
  if (mode === 'ranked') setRankedAnchor(value)
  else {
    state.worldTourAnchor = value
    confirmedAt = null
  }
  const badge = value === null ? null : mode === 'ranked' ? rankedLabel(value) : worldTourLabel(value)
  setAnswers(answers.filter((a) => a.mode !== mode || a.label === badge))
}

const worldTourLabel = (total) => fansBadgeName(fansReadoutFromTotal(total).badge)

function setAnswers(list) {
  answers = list
  state.answered = [...new Set(list.map((a) => a.mode))]
}

/** Fetch the latest saved ranked score and World Tour total from this season. */
async function refreshRankedAnchor() {
  const first = !anchorFetchedAt
  anchorFetchedAt = performance.now()
  const run = sessionId
  const before = state.rankedAnchor
  refreshing = true
  try {
    const [seasonJson, ranked] = await Promise.allSettled([
      loadSeasonJson(),
      syncFor('ranked').refresh(),
      syncFor('world-tour').refresh(),
    ])
    if (run !== sessionId) return // restarted since: this may be out of date
    if (seasonJson.value?.seasons) seasons = seasonJson.value.seasons
    seasonReset = lastReset(seasons, today())
    fetched = true
    takeSaved('ranked')
    takeSaved('world-tour')
    // The server may be back: don't wait for the next try.
    for (const { mode, failed } of sending.values()) if (failed === 'unsent') syncFor(mode).flush()
    if (ranked.status === 'rejected') {
      log(`Couldn't fetch your saved ranked score: ${ranked.reason?.message || ranked.reason}`)
    } else if (first || before !== state.rankedAnchor) {
      log(
        state.rankedAnchor === null
          ? 'No ranked score saved this season yet'
          : `Ranked reads placed from your saved ${state.rankedAnchor.toLocaleString()} RS`,
      )
    }
  } finally {
    if (run === sessionId) {
      savedKnown = true
      refreshing = false
    }
  }
}

// Scores entered, changed or deleted on the page, here or on another device.
onSavedScores(({ user, mode, source, scores }) => {
  const sync = syncs[mode]
  if (state.status !== 'running' || !fetched || !sync || sync === source || sync.user !== user) return
  const mine = sync.scores()
  if (mine.size !== scores.size || [...scores].some(([day, y]) => mine.get(day) !== y)) sync.refetch()
})

/** Fetch the saved scores again if that was a while ago. True while they're on their way. */
function recheckSaved() {
  const every = state.notice?.kind === 'below' ? CORRECTION_REFRESH_MS : ANCHOR_REFRESH_MS
  if (performance.now() - anchorFetchedAt > every) refreshRankedAnchor()
  return refreshing
}

const today = () => formatDate(new Date())

/** Save a score read on `day`, at performance.now() `at` (both default to now). */
function save(mode, value, label, day = today(), at = performance.now()) {
  const sync = syncFor(mode)
  const item = { mode, value, label, day, at, question: promptRead, run: sessionId, failed: false, blind: !sync.loaded }
  sending.set(`${mode}|${day}`, item)
  delete wrong[mode]
  byAnswer[mode] = answersFor(mode).length ? { day, value } : null
  // Last season's score is no guide to this one's.
  if (day >= lastReset(seasons, today())) {
    savedScores[mode] = { day, value }
    if (mode === 'ranked') setRankedAnchor(value)
    else {
      state.worldTourAnchor = value
      confirmedAt = at
    }
  }
  saving = sync.set([{ date: day, y: value }]).then(() => checkSent(item))
}

/** Has this score been saved? Called when it was sent, and after every retry. */
function checkSent(item) {
  const { mode, value, label, day, at, question } = item
  const key = `${mode}|${day}`
  if (sending.get(key) !== item) return // replaced by a newer one for that day
  const { unsent, conflicts, rejected } = syncs[mode].unsaved()
  const has = (list) => list.some((c) => c.date === day)
  const why = has(unsent) ? 'unsent' : has(conflicts) ? 'conflict' : has(rejected) ? 'rejected' : null
  if (why === 'conflict' && item.blind && mode === 'world-tour') {
    // The saved scores weren't in when this one was read, so that day's lower one
    // needn't be a change made since. Fans only go up.
    item.blind = false
    if (conflicts.find((c) => c.date === day).saved < value) {
      saving = syncs[mode].set([{ date: day, y: value }]).then(() => checkSent(item))
      return
    }
  }
  if (why) {
    if (item.failed !== why) log(`Couldn't save ${label} ${value.toLocaleString()}${WHY[why]}`)
    item.failed = why
    state.unsaved[mode] = { value, day, why }
    return
  }
  sending.delete(key)
  // A newer score makes up for one the server refused.
  for (const [k, other] of sending) {
    if (other.mode === mode && other.failed && other.failed !== 'unsent') sending.delete(k)
  }
  const left = [...sending.values()].find((other) => other.mode === mode && other.failed)
  if (left) state.unsaved[mode] = { value: left.value, day: left.day, why: left.failed }
  else delete state.unsaved[mode]
  state.lastSaved = { mode, value, at: Date.now() }
  log(`Saved ${label}${day === today() ? '' : ` for ${day}`}: ${value.toLocaleString()}`)
  if (item.run !== sessionId) return
  if (state.notice?.mode === mode) state.notice = null
  // Still the question from before this score: its reading is out of date now.
  if (question?.reading.mode === mode && question.at <= at && promptRead === question) {
    log('Closed the badge question: a newer score was saved')
    closePrompt()
  }
}
const WHY = {
  unsent: ' yet, trying again',
  conflict: ': that day was changed somewhere else',
  rejected: ": the server didn't accept it",
}

/** Tell the user, in the card, why a score wasn't saved. */
function showNotice(notice) {
  const old = state.notice
  if (old && ['kind', 'mode', 'value', 'total', 'saved', 'badge'].every((k) => old[k] === notice[k])) return
  state.notice = notice
  const { kind, mode, saved } = notice
  const score = (notice.total ?? notice.value)?.toLocaleString()
  if (kind === 'below') log(`${MODE_LABELS[mode]}: ${score} not saved, it's below your saved ${saved.toLocaleString()}`)
  else if (kind === 'post') log(`${MODE_LABELS[mode]} (post-match): couldn't place ${score}, not saved`)
}

function belowNotice(r, total, saved, answered = false) {
  const badge = worldTourLabel(total)
  return { kind: 'below', mode: r.mode, value: r.value, maxValue: r.maxValue, total, saved, badge, answered }
}

/** The World Tour total a read can't be below, or null (see fansFloor). */
const savedFloor = () => fansFloor(savedScores['world-tour'], seasons, today())

/** Whether the saved World Tour total is from this run, today or yesterday. */
const isSavedRecent = () =>
  confirmedAt !== null || savedScores['world-tour']?.day >= formatDate(addDays(formatDate(new Date()), -1))

/** Let the next read of the MODES tab be saved, however recent the last one was. */
function liftRest(mode) {
  const tr = tracks.get(`modes|${mode}`)
  if (tr) tr.restUntil = 0
}

const sameBadge = (a, b) =>
  !a?.desc || !b?.desc
    ? !a?.desc && !b?.desc
    : ((a.tier ?? null) === null || (b.tier ?? null) === null || a.tier === b.tier) &&
      badgeSimilarity(a.desc, b.desc) >= PENDING_MATCH

function countRepeat(r) {
  const p = repeat.reading
  const same = p && ['screen', 'mode', 'value', 'maxValue'].every((k) => p[k] === r[k]) && sameBadge(p.badge, r.badge)
  repeat = { reading: r, reads: same ? repeat.reads + 1 : 1 }
}

function onReading({ reading: r, ms, width, height, at }) {
  if (document.hidden && lastReadAt) {
    state.maxHiddenGapMs = Math.max(state.maxHiddenGapMs, at - lastReadAt)
  }
  lastReadAt = at
  state.reads++
  heartbeatReads++
  if (!sizeLogged) {
    sizeLogged = true
    log(`Capturing ${width}×${height}`)
  }
  if (at - heartbeatAt >= HEARTBEAT_MS) {
    if (heartbeatAt) log(`Still watching: ${heartbeatReads} reads in the last minute. Last: ${r.verdict}`)
    heartbeatAt = at
    heartbeatReads = 0
  }
  state.readMs = Math.round(ms)
  state.width = width
  state.height = height
  state.verdict = r.verdict

  // A ranked read that couldn't be placed: maybe the saved score changed.
  if (r.mode === 'ranked' && r.total === null && r.value !== null) {
    recheckSaved()
  }

  // The season changed while tracking: this read may have been placed from last
  // season's score.
  if (r.mode === 'ranked' && lastReset(seasons, today()) > seasonReset) {
    seasonReset = lastReset(seasons, today())
    savedScores.ranked = null
    setRankedAnchor(null)
    refreshRankedAnchor()
    return
  }

  countRepeat(r)
  if (r.mode === 'world-tour') worldTourBadge(r, width, height)
  else if (r.mode === 'ranked') rankedBadge(r, width, height)
  state.verdict = r.verdict
  checkFormat(r, at)
  if (r.screen === 'modes' && r.total !== null && repeat.reads >= CONFIRM_READS) questionSettled(r.mode)

  const key = r.mode && r.total !== null ? `${r.screen}|${r.mode}` : null
  for (const [k, tr] of tracks) {
    if (k !== key) {
      tr.reads = 0
      tr.lastVal = null
    }
  }
  if (!key) {
    const vk = `${r.screen}|${r.header}`
    if (vk !== lastVerdictKey) log(r.verdict)
    lastVerdictKey = vk
    return
  }
  lastVerdictKey = ''

  if (!savedKnown) return // can't tell yet whether this score is already saved

  let tr = tracks.get(key)
  if (!tr) tracks.set(key, (tr = { reads: 0, lastVal: null, restUntil: 0, restTotal: null }))
  const post = r.screen === 'post'
  const label = MODE_LABELS[r.mode] + (post ? ' (post-match)' : '')
  const now = performance.now()
  if (now < tr.restUntil && r.total === tr.restTotal) return

  if (r.total === tr.lastVal) tr.reads++
  else {
    tr.reads = 1
    tr.lastVal = r.total
  }
  if (tr.reads < (post ? POST_CONFIRM_READS : CONFIRM_READS)) return

  tr.reads = 0
  tr.lastVal = null
  const floor = r.mode === 'world-tour' ? savedFloor() : null
  if (floor !== null && r.total < floor) {
    if (!recheckSaved()) showNotice(belowNotice(r, r.total, floor))
    return
  }
  tr.restUntil = now + (post ? POST_REST_MS : COOLDOWN_MS)
  tr.restTotal = r.total
  if (state.notice?.mode === r.mode && state.notice.kind !== 'answered') state.notice = null
  if (r.total !== readLast(r.mode)) save(r.mode, r.total, label)
  else {
    if (r.mode === 'world-tour') confirmedAt = now
    log(`${label}: ${r.total.toLocaleString()} (unchanged)`)
  }
}

/** Warn while a mode's numbers aren't in a form the tracker knows. */
function checkFormat(r, at) {
  const result = formatCheck.check(r, at)
  if (result === 'ok') delete state.formatWarnings[r.mode]
  else if (result === 'unknown') {
    if (!state.formatWarnings[r.mode]) {
      log(`${MODE_LABELS[r.mode]} numbers look different from what the tracker expects, so the score isn't being saved`)
    }
    state.formatWarnings[r.mode] = { ...r.shown }
  }
}

// ── World Tour badges ─────────────────────────────────────────────────────

/**
 * Name the badge for a World Tour read, learn from it, and fill in r.total
 * for "/ 24,000" when the badge is known; otherwise ask the user.
 */
function worldTourBadge(r, width, height) {
  const badge = r.badge
  if (r.screen === 'post' && r.needsBadge) {
    const minutes = confirmedAt === null ? null : (performance.now() - confirmedAt) / 60000
    const res = resolvePostCapRead(r.value, state.worldTourAnchor, minutes, isSavedRecent())
    if (res.total !== null) {
      r.total = res.total
      r.verdict = `${r.verdict}: ${res.label} from your saved total = ${res.total} fans this season`
    } else {
      r.verdict = `${r.verdict}: ${res.why}, not saving`
      if (!savedKnown || recheckSaved() || repeat.reads < POST_CONFIRM_READS) return
      showNotice({
        kind: 'post',
        mode: r.mode,
        value: r.value,
        maxValue: r.maxValue,
        saved: state.worldTourAnchor,
      })
      liftRest(r.mode) // the card sends them to the MODES tab
    }
    return
  }
  if (r.screen !== 'modes' || !badge?.desc) return

  if (!r.needsBadge && r.total !== null) {
    // Below 24,000 the readout names the badge: learn its metal.
    const n = fansReadoutFromTotal(r.total).badge
    if (n < 1 || n >= FANS_CAP_BADGE) return // unranked has no metal
    if (!learnNow('world-tour')) return
    const metal = METALS[Math.floor((n - 1) / 4)]
    const match = identify(memory, badge.desc) // before learning: an honest test of the matcher
    learnKnown(memory, badge.desc, metal)
    saveMemory()
    share('known', r, { match, knownLabel: badgeLabel(n), decidedLabel: badgeLabel(n), width, height })
    return
  }
  if (!r.needsBadge) return

  const res = resolveCapRead({
    mem: memory,
    badge,
    value: r.value,
    anchor: savedFloor(),
    answers: answersFor('world-tour'),
  })
  if (res.total !== null) {
    r.total = res.total
    r.verdict = `${r.verdict}: ${res.label} (${res.source === 'template' ? 'recognised' : 'your answer'}) = ${res.total} fans this season`
    if (res.source === 'template') share('auto', r, { match: res.match, decidedLabel: res.label, width, height })
    return
  }
  r.verdict = `${r.verdict}: ${res.why}`
  if (res.below) {
    if (!savedKnown || repeat.reads < CONFIRM_READS || recheckSaved()) return
    const { total, saved, answered } = res.below
    // Naming the badge can't explain less than half a badge, and asking again
    // won't change the answer.
    if (saved - total <= HALF_BADGE || answered || wasSkipped(r)) {
      questionSettled(r.mode)
      showNotice(belowNotice(r, total, saved, answered))
      return
    }
  }
  askBadge(r, res, width, height)
}

function learnNow(mode) {
  const now = performance.now()
  if (now - (learnedAt[mode] || 0) < LEARN_EVERY_MS) return false
  learnedAt[mode] = now
  return true
}

const answersFor = (mode) => answers.filter((a) => a.mode === mode)

const RANKED_MAX = 2499 // ranked "X / 2,499": RS within the tier, so the badge is needed
const RANKED_CHOICES = RANKED_METALS.flatMap((m) => [4, 3, 2, 1].map((t) => `${m} ${t}`))
const CAP_CHOICES = Array.from({ length: 24 - FANS_CAP_BADGE }, (_, i) => badgeLabel(FANS_CAP_BADGE + i))

/**
 * Ranked: the readout or the saved score gives most totals (rankedTotal).
 * Those teach the league's badge; reads it can't place (no saved score this season, or too
 * far from it) are named from the badge, or the user is asked.
 */
function rankedBadge(r, width, height) {
  const badge = r.badge
  if (r.screen !== 'modes' || !badge?.desc || r.value === null) return
  const bank = bankFor(memory, 'ranked')
  if (r.total !== null) {
    // A total whose tier matches both badges' tier numbers: a reliable label.
    if (r.tier === null || !learnNow('ranked')) return
    const label = rankedLabel(r.total)
    const match = identify(bank, badge.desc) // before learning: an honest test
    learnKnown(bank, badge.desc, label.split(' ')[0])
    saveMemory()
    share('known', r, { match, knownLabel: label, decidedLabel: label, width, height })
    return
  }
  if (r.maxValue !== RANKED_MAX) return
  const res = resolveRankedRead({ bank, badge, value: r.value, answers: answersFor('ranked') })
  if (res.total !== null) {
    r.total = res.total
    r.verdict = `${r.verdict}: ${res.label} (${res.source === 'template' ? 'recognised' : 'your answer'}) = ${res.total} RS`
    if (res.source === 'template') share('auto', r, { match: res.match, decidedLabel: res.label, width, height })
    return
  }
  r.verdict = `${r.verdict}: ${res.why}`
  askBadge(r, res, width, height)
}

const wasSkipped = (r) =>
  skipped.some((x) => x.mode === r.mode && badgeSimilarity(x.desc, r.badge.desc) >= PENDING_MATCH)

/** Ask about this reading. An open question about another one is replaced whole. */
function askBadge(r, res, width, height) {
  if (!savedKnown || repeat.reads < CONFIRM_READS || wasSkipped(r)) return
  const mode = r.mode
  const open = promptRead?.reading
  const sameQuestion = open?.mode === mode && sameBadge(open.badge, r.badge)
  if (sameQuestion && open.value === r.value) return // keeps the day it was first read
  openPrompt(
    {
      reading: r,
      match: res.match,
      width,
      height,
      day: today(),
      at: performance.now(),
      saved: savedScores[mode] ?? null,
    },
    res.why,
  )
  if (!sameQuestion) log(`Which ${MODE_LABELS[mode]} badge is this? (${res.why})`)
}

function openPrompt(question, why) {
  const r = question.reading
  promptRead = question
  state.badgePrompt = {
    mode: r.mode,
    thumb: r.badge.thumb,
    value: r.value,
    required: r.maxValue,
    choices: r.mode === 'ranked' ? RANKED_CHOICES : CAP_CHOICES,
    why,
    confirmations: pendingConfirmations(bankFor(memory, r.mode), r.badge.desc),
  }
  if (typeof document !== 'undefined' && titleBefore === null) {
    titleBefore = document.title
    document.title = `(1) Which badge? · ${titleBefore}`
  }
}

function closePrompt() {
  state.badgePrompt = null
  promptRead = null
  if (titleBefore !== null && typeof document !== 'undefined') document.title = titleBefore
  titleBefore = null
}

/** The tracker now knows the badge it asked about in this mode: drop the question. */
function questionSettled(mode) {
  if (promptRead?.reading.mode !== mode) return
  log('Closed the badge question: the tracker knows the badge now')
  closePrompt()
  liftRest(mode)
}

/**
 * Save the score a badge question was about, under the day it was read, unless
 * a newer or higher one is saved. Works after the tracker stopped, too.
 */
async function saveAnswer(total, label, question, answer) {
  const { reading: r, day, at } = question
  const { mode } = r
  await saving
  const sync = syncFor(mode)
  // It may have been changed in the app while the question was open. If the fetch
  // fails, go by what the tracker knows.
  const isKnown = await sync.refresh().then(
    () => true,
    () => false,
  )
  let saved = isKnown ? latestScore(mode) : (savedScores[mode] ?? question.saved)
  // This answer is newer than any change the fetch found.
  if (answer.run === sessionId && !answers.includes(answer)) setAnswers([...answers, answer])
  if (saved && saved.day < lastReset(seasons, day)) saved = null // an earlier season's
  const floor = mode === 'world-tour' ? fansFloor(saved, seasons, day) : null
  // Ranked scores also go down, so there any change on that day since is newer.
  const changed = mode === 'ranked' && saved?.day === day && saved.value !== question.saved?.value
  const newer = saved && (saved.day > day || changed)
  if (saved?.value === total) {
    log(`${MODE_LABELS[mode]}: ${total.toLocaleString()} (unchanged)`)
    showNotice({ kind: 'answered', mode, badge: label, saved: total, same: true })
  } else if (newer) {
    log(`${MODE_LABELS[mode]}: ${total.toLocaleString()} not saved, a newer score is`)
    showNotice({ kind: 'answered', mode, badge: label, saved: saved.value, same: false })
  } else if (floor !== null && total < floor) showNotice(belowNotice(r, total, floor, true))
  else save(mode, total, `${MODE_LABELS[mode]} (${label})`, day, at)
}

/** The user's answer to state.badgePrompt: a label like "Platinum 4", or null to skip. */
export function answerBadgePrompt(label) {
  if (!promptRead) return
  const question = promptRead
  const { reading: r, match, width, height } = question
  const desc = r.badge.desc
  const mode = r.mode
  closePrompt()
  if (!parseBadgeLabel(label)) {
    skipped.push({ mode, desc })
    log("Skipped naming the badge; it won't ask again this run")
    share('prompt', r, { match, width, height })
    return
  }
  const learn = recordAnswer(bankFor(memory, mode), desc, label, sessionId)
  saveMemory()
  const answer = { mode, desc, label, inRank: r.value, question, run: sessionId }
  setAnswers([...answers, answer])
  const { metal, tier } = parseBadgeLabel(label)
  if (mode === 'ranked') {
    const rs = (answer.total = rankedTotalFromBadge(r.value, metal, tier))
    share('prompt', r, { match, userLabel: label, decidedLabel: rs !== null ? label : null, learn, width, height })
    if (learn.event === 'promoted') log(`Learned ranked ${metal}: it'll be recognised from now on`)
    else if (learn.event === 'conflict')
      log(`That answer disagrees with an earlier one, so ranked ${metal} starts learning again`)
    if (rs === null) {
      log(`${label} isn't a ranked badge, so nothing was saved`)
      return
    }
    saveAnswer(rs, label, question, answer)
    return
  }
  const total = (answer.total = fansTotalFromReadout(r.value, FANS_CAP, badgeNumber(metal, tier)))
  share('prompt', r, { match, userLabel: label, decidedLabel: total !== null ? label : null, learn, width, height })
  if (learn.event === 'promoted') log(`Learned ${metal}: it'll be recognised from now on`)
  else if (learn.event === 'conflict')
    log(`That answer disagrees with an earlier one, so ${metal} starts learning again`)
  if (total === null) {
    log(`${label} doesn't need ${FANS_CAP.toLocaleString()} fans, so nothing was saved`)
    return
  }
  saveAnswer(total, label, question, answer)
}

/**
 * The user picked the wrong badge earlier in this run: forget it and ask again. A
 * score saved by it isn't gone by any more, and may be replaced by a lower one.
 */
export function fixBadge(mode) {
  const last = answersFor(mode).pop()
  if (!last || state.status !== 'running') return
  const { reading, saved: before } = last.question
  setAnswers(answers.filter((a) => a.mode !== mode))
  forgetLearned(bankFor(memory, mode), reading.badge.desc, last.label)
  saveMemory()
  const now = savedScores[mode]
  const from = byAnswer[mode]
  const isWrong = !!now && now.day === from?.day && now.value === from.value
  if (isWrong) {
    wrong[mode] = { day: now.day, value: now.value, instead: before }
    takeSaved(mode)
  }
  state.notice = null
  liftRest(mode)
  log(`Forgot that the ${MODE_LABELS[mode]} badge is ${last.label}`)
  // If nothing was read since, the same question can be answered right away.
  if (isWrong && now.value === last.total && now.day === last.question.day) {
    closePrompt()
    openPrompt(last.question, 'you said the last answer was wrong')
  } else showNotice({ kind: 'reask', mode })
}

/** Has whoever is signed in now turned sharing on? Another tab may have changed it since. */
function sharingOn() {
  const user = currentUser()
  if (user !== shareUser) {
    shareUser = user
    shareRemembered = true
    state.sharedCount = null
  }
  if (shareRemembered) state.shareBadges = loadShareSetting(user)
  return state.shareBadges
}
if (typeof window !== 'undefined') {
  window.addEventListener?.('storage', (e) => {
    if (e.key === shareKey(shareUser) || e.key === null) sharingOn()
  })
}

/** Send a badge sample if the user has opted in. auto/known: once per label per run. */
function share(kind, r, extra) {
  if (!r.badge?.thumb || !sharingOn()) return
  const key = `${kind}|${r.mode}|${extra.decidedLabel ?? ''}`
  if (kind !== 'prompt') {
    if (sharedKeys.has(key) || performance.now() < shareAfter) return
    sharedKeys.add(key)
  }
  const sample = buildSample({ kind, reading: r, sessionId, clientVersion: CLIENT_VERSION, ...extra })
  ;(async () => {
    const auth = await getAuthorizationHeader()
    if (!auth) return
    const img = await encodeThumb(r.badge.thumb)
    if (!sharingOn()) return sharedKeys.delete(key)
    await shareBadgeSample({ ...sample, ...img }, auth)
    if (state.sharedCount !== null) state.sharedCount++
  })().catch((e) => {
    sharedKeys.delete(key)
    shareAfter = performance.now() + SHARE_RETRY_MS
    log(`Couldn't share a badge picture: ${e?.message || e}`)
  })
}

/** Turn badge sharing on or off (remembered on this device, for this account). */
export function setShareBadges(on) {
  sharingOn() // makes it the setting of whoever is signed in now
  state.shareBadges = !!on
  shareRemembered = saveShareSetting(shareUser, state.shareBadges)
  log(on ? 'Sharing badge pictures to improve badge reading' : 'Stopped sharing badge pictures')
}

/** How many badge pictures this account has shared. */
export async function refreshSharedCount() {
  const auth = await getAuthorizationHeader()
  if (!auth) return
  state.sharedCount = (await countSharedBadgeSamples(auth)).count
}

/** Delete every badge picture this account has shared. */
export async function deleteSharedBadges() {
  const auth = await getAuthorizationHeader()
  if (!auth) throw new Error('signed out')
  const { deleted } = await deleteSharedBadgeSamples(auth)
  state.sharedCount = 0
  log(`Deleted ${deleted} shared badge picture${deleted === 1 ? '' : 's'}`)
  return deleted
}

/** Forget everything learned about badges on this device. */
export function forgetBadges() {
  memory = loadMemory(null)
  saveMemory()
  setAnswers([])
  skipped = []
  log('Forgot the badges learned on this device')
}

function cleanup() {
  clearInterval(fallbackTimer)
  fallbackTimer = null
  if (video) {
    video.srcObject = null
    video = null
  }
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  worker?.terminate()
  worker = null
  tracks.clear()
  lastReadAt = 0
  lastVerdictKey = ''
  heartbeatAt = 0
  heartbeatReads = 0
  sizeLogged = false
  snapshotWaiter?.reject(new Error('stopped'))
  snapshotWaiter = null
  anchorFetchedAt = 0
  clearTimeout(savedTimer)
  savedScores = {}
  wrong = {}
  byAnswer = {}
  fetched = false
  savedKnown = false
  // One with a score still to save goes on trying.
  for (const mode of Object.keys(syncs)) {
    if (![...sending.values()].some((item) => item.mode === mode)) dropSync(mode)
  }
  refreshing = false
  confirmedAt = null
  repeat = { reading: null, reads: 0 }
  sessionId = '' // a fetch still under way belongs to no run now
  const unnamed = promptRead?.reading
  state.notice = unnamed
    ? { kind: 'unnamed', mode: unnamed.mode, value: unnamed.value, maxValue: unnamed.maxValue }
    : null
  closePrompt()
  setAnswers([])
  skipped = []
  sharedKeys = new Set()
  shareAfter = 0
  learnedAt = {}
}

export function stop() {
  if (state.status === 'idle') return
  cleanup()
  state.status = 'idle'
  log('Stopped')
}

function fail(message) {
  cleanup()
  state.status = 'error'
  state.error = message
  log(message)
}

/** True when this browser can share a screen at all. */
export function isSupported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getDisplayMedia &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined'
  )
}

/**
 * Ask the user to share a screen and start reading it. Call from a click.
 * `options.stream` skips the share prompt and reads that stream instead
 * (development testing only, see the bottom of this file).
 */
export async function start(options = {}) {
  if (state.status === 'starting' || state.status === 'running') return
  state.status = 'starting'
  state.error = ''
  state.reads = 0
  state.maxHiddenGapMs = 0
  state.verdict = ''
  state.formatWarnings = {}
  state.notice = null
  // These are over; an unsent one is still being tried.
  for (const [mode, { why }] of Object.entries(state.unsaved)) if (why !== 'unsent') dropSync(mode)
  formatCheck = createFormatCheck()
  try {
    stream =
      options.stream ||
      (await navigator.mediaDevices.getDisplayMedia({
        // A low frame rate is plenty (reads run at most 5 times a second) and
        // keeps the capture cheap.
        video: { displaySurface: 'monitor', frameRate: { ideal: 10, max: 15 } },
        audio: false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
        monitorTypeSurfaces: 'include',
      }))
  } catch (e) {
    // Cancelling and a system that doesn't allow it (macOS) have the same name.
    if (e?.name !== 'NotAllowedError' || /system/i.test(e.message)) {
      fail(`Couldn't share the screen: ${e?.message || e}`)
      return
    }
    cleanup()
    state.status = 'idle'
    log('Screen sharing was cancelled')
    return
  }
  const mine = stream
  const stopped = () => stream !== mine // while something was loading
  const track = stream.getVideoTracks()[0]
  state.surface = track.getSettings?.().displaySurface || ''
  track.addEventListener('ended', () => stop())

  try {
    worker = new Worker(new URL('../tracker/tracker.worker.js', import.meta.url), { type: 'module' })
    let limit
    const ready = new Promise((resolve, reject) => {
      const cantLoad = () => reject(new Error("its files didn't load. Check your connection and reload this page"))
      worker.onerror = cantLoad
      limit = setTimeout(cantLoad, LOAD_LIMIT_MS)
      worker.onmessage = (e) => {
        if (e.data.type === 'ready') resolve()
        else if (e.data.type === 'error') reject(new Error(e.data.message))
      }
      loadTemplateFiles().then((files) => {
        if (!stopped()) worker.postMessage({ type: 'init', files }, Object.values(files))
      }, reject)
    })
    await ready.finally(() => clearTimeout(limit))
  } catch (e) {
    if (!stopped()) fail(`Couldn't start the tracker: ${e?.message || e}`)
    return
  }
  if (stopped()) return

  worker.onerror = (e) => log(`Tracker error: ${e.message}`)

  worker.onmessage = (e) => {
    const m = e.data
    if (m.type === 'reading') onReading(m)
    else if (m.type === 'preview') {
      for (const fn of previewListeners) fn(m.bitmap, m.meanLuma)
      if (!previewListeners.size) m.bitmap.close()
    } else if (m.type === 'snapshot') {
      snapshotWaiter?.resolve(m.blob)
      snapshotWaiter = null
    } else if (m.type === 'error') log(`Read error: ${m.message}`)
    else if (m.type === 'ended') stop()
  }

  // eslint-disable-next-line no-undef
  if (typeof MediaStreamTrackProcessor !== 'undefined') {
    // eslint-disable-next-line no-undef
    const processor = new MediaStreamTrackProcessor({ track })
    worker.postMessage({ type: 'stream', readable: processor.readable }, [processor.readable])
    state.path = 'stream'
  } else {
    video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play().catch(() => {})
    if (stopped()) return
    fallbackTimer = setInterval(async () => {
      if (!worker || !video || video.readyState < 2) return
      try {
        const bitmap = await createImageBitmap(video)
        worker?.postMessage({ type: 'frame', bitmap }, [bitmap])
      } catch {
        // Skip this frame.
      }
    }, FALLBACK_FRAME_MS)
    state.path = 'fallback'
  }
  state.status = 'running'
  state.rankedAnchor = null
  state.worldTourAnchor = null
  sessionId =
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
  memory = loadMemory(readStorage(MEMORY_KEY))
  refreshRankedAnchor()
  savedTimer = setTimeout(() => (savedKnown = true), SAVED_WAIT_MS)
  try {
    state.hdr = window.matchMedia('(dynamic-range: high)').matches
  } catch {
    state.hdr = false
  }
  log(`Watching ${state.surface || 'screen'}`)
  if (state.hdr) log('This display reports HDR. If nothing is recognised, try with HDR off')
  if (state.surface && state.surface !== 'monitor') {
    log('Tip: share your whole screen (the monitor the game is on), not a window or tab')
  }
}

/**
 * Ask for a small copy of the next captured frame. `fn(bitmap, meanLuma)` is
 * called with it; the listener owns the bitmap. Returns an unsubscribe.
 */
export function onPreview(fn) {
  previewListeners.add(fn)
  return () => previewListeners.delete(fn)
}

export function requestPreview() {
  worker?.postMessage({ type: 'preview' })
}

/** The next captured frame as a PNG blob, for the user to save. */
export function snapshot() {
  if (!worker || state.status !== 'running') return Promise.reject(new Error('not running'))
  if (snapshotWaiter) return snapshotWaiter.promise
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  snapshotWaiter = { promise, resolve, reject }
  worker.postMessage({ type: 'snapshot' })
  return promise
}

export function useScreenTracker() {
  sharingOn() // somebody else may have signed in
  return {
    state: readonly(state),
    start,
    stop,
    isSupported,
    onPreview,
    requestPreview,
    snapshot,
    answerBadgePrompt,
    fixBadge,
    setShareBadges,
    refreshSharedCount,
    deleteSharedBadges,
    forgetBadges,
  }
}

// Development builds: let a test feed in any stream, e.g. a canvas showing a
// saved screenshot: __screenTracker.start({ stream: canvas.captureStream(10) }).
if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
  window.__screenTracker = { start, stop, state }
}
