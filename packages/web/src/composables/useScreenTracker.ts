// In-browser screen tracker (test build, behind the "screenTracker" flag).
//
// The user shares their screen (getDisplayMedia); a worker reads THE FINALS'
// MODES tab and post-match panel from it by template matching
// (src/tracker/screenReader.ts), and confirmed changes are saved like a manual
// entry. Frames stay in the browser: only the score
// read from them is sent to the server, plus, if the user opts in, small
// pictures of their World Tour badge (see tracker/badgeSharing.ts).
//
// World Tour "X / 24,000" (Gold 2 to Emerald 1) needs the badge named: see
// tracker/badgeMemory.ts. Unknown badges raise state.badgePrompt for the card.
//
// Module-level state, so tracking keeps running when the user switches pages.

import { reactive, readonly } from 'vue'
import {
  getAuthorizationHeader,
  shareBadgeSample,
  countSharedBadgeSamples,
  deleteSharedBadgeSamples,
} from '@/services/api'
import { createScoreSync, currentUser, onSavedScores, type ScoreSync, type UnsavedScore } from '@/services/scoreSync'
import { countUse } from '@/services/usage'
import { formatDate } from '@/utils/date'
import { loadTemplateFiles } from '@/tracker/templateFiles'
import { beginRun, type TrackerRun } from '@/tracker/trackerRuns'
import { loadSeasonJson } from '@/utils/season'
import { currentSeasonStart, rankedAnchorFrom } from '@/tracker/rankedAnchor'
import { createFormatCheck } from '@/tracker/formatCheck'
import { FANS_CAP, FANS_CAP_BADGE, fansTotalFromReadout } from '@/utils/fans'
import { badgeLabel, badgeNumber, parseBadgeLabel } from '@/tracker/badgeReader'
import {
  loadMemory,
  learnKnown,
  identify,
  recordAnswer,
  forgetLearned,
  pendingConfirmations,
  fansFloor,
  lastReset,
  bankFor,
  rankedTotalFromBadge,
  rankedLabel,
  RANKED_METALS,
  type BadgeAnswer,
  type BadgeMatch,
} from '@/tracker/badgeMemory'
import {
  belowNotice,
  decide,
  liftRest,
  nothingSeen,
  worldTourLabel,
  type BelowNotice,
  type Decision,
  type Known,
  type PostNotice,
} from '@/tracker/decision'
import { shareKey, loadShareSetting, saveShareSetting, encodeThumb, buildSample } from '@/tracker/badgeSharing'
import type { FromWorker, Picture, Reading, ReadingMessage, SavedScore, ToWorker, UnknownFormat } from '@/tracker/types'
import type { GameMode, Season } from '@season-sprint/shared'

// Chrome and Edge; not in TypeScript's own list.
declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack })
  readonly readable: ReadableStream<VideoFrame>
}
declare global {
  interface Window {
    /** Development builds only. */
    __screenTracker?: { start: typeof start; stop: typeof stop; state: TrackerState }
  }
}

/** Why the last score wasn't saved, for the card. */
type Notice =
  | BelowNotice
  | PostNotice
  /** The badge was named, but its score wasn't needed. `same`: it's the saved one. */
  | { kind: 'answered'; mode: GameMode; badge: string; saved: number; same: boolean }
  /** Stopped with the badge question open. */
  | { kind: 'unnamed'; mode: GameMode; value: number; maxValue: number | null }
  /** The user said their answer was wrong: waiting for the MODES tab. */
  | { kind: 'reask'; mode: GameMode }

/** 'unsent' (still trying), 'conflict' (that day was changed elsewhere) or 'rejected'. */
type Unsaved = 'unsent' | 'conflict' | 'rejected'

/** "Which badge is this?" */
interface BadgePrompt {
  mode: GameMode
  thumb: Picture | null
  value: number
  required: number | null
  choices: string[]
  why: string
  confirmations: number
}

/** The reading behind a badge question. */
interface Question {
  reading: Reading
  match: BadgeMatch
  width: number
  height: number
  // When it was made
  day: string
  /** performance.now() */
  at: number
  /** The score saved at that time. */
  saved: SavedScore | null
}

/** An answer to one, in run `run`. */
interface Answer extends BadgeAnswer {
  mode: GameMode
  question: Question
  run: string
  /** The score it makes, null if none. */
  total?: number | null
}

/** A score given to its sync. */
interface Sending {
  mode: GameMode
  value: number
  label: string
  day: string
  /** performance.now() */
  at: number
  question: Question | null
  run: string
  failed: false | Unsaved
  /** The saved scores weren't in yet. */
  blind: boolean
}

interface TrackerState {
  status: 'idle' | 'starting' | 'running' | 'error'
  error: string
  /**
   * "stream": frames read in the worker (keeps going in background tabs).
   * "fallback": the page grabs frames on a timer (may slow in the background).
   */
  path: '' | 'stream' | 'fallback'
  /** What was shared: monitor | window | browser. */
  surface: string
  width: number
  height: number
  verdict: string
  readMs: number
  reads: number
  lastSaved: { mode: GameMode; value: number; at: number } | null
  /** Newest first. */
  log: { at: number; text: string }[]
  /**
   * How long the longest gap between reads was while this tab was hidden.
   * Answers "does it keep reading in the background?" during the test.
   */
  maxHiddenGapMs: number
  /** The display reports HDR. Windows HDR can wash out shared-screen colours. */
  hdr: boolean
  /** Last saved ranked score, used to place ranked reads (null = none saved). */
  rankedAnchor: number | null
  /**
   * Last saved World Tour total: fans never go down, and post-match
   * "/ 24,000" reads are placed from it.
   */
  worldTourAnchor: number | null
  /** For an unknown badge. */
  badgePrompt: BadgePrompt | null
  notice: Notice | null
  /** Scores the server doesn't have. */
  unsaved: Partial<Record<GameMode, { value: number; day: string; why: Unsaved }>>
  /** Modes with a badge the user named this run, which may have been a mistake. */
  answered: GameMode[]
  /**
   * Score numbers the tracker doesn't recognise, so isn't saving. Kept after
   * stopping, until the next start.
   */
  formatWarnings: Partial<Record<GameMode, UnknownFormat>>
  /** Opt-in: share badge pictures to improve badge reading. See sharingOn. */
  shareBadges: boolean
  sharedCount: number | null
}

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

const MEMORY_KEY = 'season-sprint:screen-tracker:badges:v1'
const CLIENT_VERSION = 'web'
// After a badge picture couldn't be shared, wait this long before the next try.
const SHARE_RETRY_MS = 60 * 1000
// Loading the tracker's files takes a second or two.
const LOAD_LIMIT_MS = 30 * 1000

const MODE_LABELS: Record<GameMode, string> = { 'world-tour': 'World Tour', ranked: 'Ranked' }
// Reads wait for the saved scores to arrive, but not longer than this.
const SAVED_WAIT_MS = 5000

const state = reactive<TrackerState>({
  status: 'idle',
  error: '',
  path: '',
  surface: '',
  width: 0,
  height: 0,
  verdict: '',
  readMs: 0,
  reads: 0,
  lastSaved: null,
  log: [],
  maxHiddenGapMs: 0,
  hdr: false,
  rankedAnchor: null,
  worldTourAnchor: null,
  badgePrompt: null,
  notice: null,
  unsaved: {},
  answered: [],
  formatWarnings: {},
  shareBadges: false,
  sharedCount: null,
})

/** The worker, with its messages typed. */
interface TrackerWorker extends Omit<Worker, 'postMessage' | 'onmessage'> {
  postMessage: { (message: ToWorker, transfer: Transferable[]): void; (message: ToWorker): void }
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null
}

let worker: TrackerWorker | null = null
let stream: MediaStream | null = null
let run: TrackerRun | null = null
let fallbackTimer: ReturnType<typeof setInterval> | null = null
let video: HTMLVideoElement | null = null
let lastReadAt = 0
let lastVerdictKey = ''
let heartbeatAt = 0
let heartbeatReads = 0
let sizeLogged = false
const previewListeners = new Set<(bitmap: ImageBitmap, meanLuma: number) => void>()
let snapshotWaiter: {
  promise: Promise<Blob>
  resolve: (blob: Blob) => void
  reject: (why: Error) => void
} | null = null
let formatCheck = createFormatCheck()
let anchorFetchedAt = 0
// The latest score of this season: saved, or on its way.
let savedScores: Known['saved'] = {}
// What saves each mode's scores and knows the saved ones. Not kept
// between runs, except to get a score saved after the tracker stopped.
const syncs: Partial<Record<GameMode, ScoreSync>> = {}
const sending = new Map<string, Sending>() // by "mode|day" (see save)
// A saved score that came from a wrong answer, and
// the saved one from before it, to go by until it is replaced.
let wrong: Partial<Record<GameMode, SavedScore & { instead: SavedScore | null }>> = {}
let byAnswer: Known['saved'] = {} // the last score saved, if the user had named a badge
let fetched = false // this run's first fetch is done, so the seasons are known if they can be
let seasons: Season[] = []
let seasonReset = '' // the last changeover day when the scores were fetched
let refreshing = false
let saving = Promise.resolve() // the save under way, if any
// When a read last agreed with the saved World Tour total; null if none has
// this run, so it isn't known how much was played since.
let confirmedAt: number | null = null
let seen = nothingSeen() // what earlier readings said: see tracker/decision.ts
let savedKnown = false // the fetch has finished (or failed, or taken too long)
let savedTimer: ReturnType<typeof setTimeout> | undefined

// Badges. memory persists (localStorage); the rest is per tracker run.
let memory = loadMemory(readStorage(MEMORY_KEY))
let sessionId = ''
let answers: Answer[] = [] // this run's prompt answers; see setAnswers
let skipped: Known['skipped'] = [] // badges the user skipped this run: don't ask again
let promptRead: Question | null = null // behind state.badgePrompt
let learnedAt: Known['learnedAt'] = {} // last time a known read taught a metal
let sharedKeys = new Set<string>() // "kind|mode|label" shared this run (auto/known: once each)
let shareAfter = 0 // no automatic sharing before this time, after a failure
let shareUser: string | null = null // whose choice state.shareBadges is
let shareRemembered = true // the setting is in localStorage, where other tabs can change it
let titleBefore: string | null = null

function readStorage(key: string) {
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

function log(text: string) {
  state.log.unshift({ at: Date.now(), text })
  if (state.log.length > LOG_MAX) state.log.length = LOG_MAX
}

/** The latest score saved this season, or null: a read equal to it is not saved again. */
const readLast = (mode: GameMode) => savedScores[mode]?.value ?? null

function setRankedAnchor(value: number | null) {
  state.rankedAnchor = value
  worker?.postMessage({ type: 'anchor', ranked: value })
}

/** The sync for this mode's scores, of whoever is signed in. */
function syncFor(mode: GameMode): ScoreSync {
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
function dropSync(mode: GameMode) {
  syncs[mode]?.close()
  delete syncs[mode]
  delete state.unsaved[mode]
  for (const [key, item] of sending) if (item.mode === mode) sending.delete(key)
}

/** The latest score in this mode. */
function latestScore(mode: GameMode): SavedScore | null {
  const [latest] = [...syncFor(mode).scores()].sort(([a], [b]) => (a < b ? 1 : -1))
  if (!latest) return null
  const [day, value] = latest
  const bad = wrong[mode]
  return bad?.day === day && bad.value === value ? bad.instead : { day, value }
}

/** Go by what is saved now. If somebody changed it, this run's answers may have been why. */
function takeSaved(mode: GameMode) {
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

function setAnswers(list: Answer[]) {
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
    if (seasonJson.status === 'fulfilled' && seasonJson.value?.seasons) seasons = seasonJson.value.seasons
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

const isSavedOld = () =>
  performance.now() - anchorFetchedAt > (state.notice?.kind === 'below' ? CORRECTION_REFRESH_MS : ANCHOR_REFRESH_MS)

/** Fetch the saved scores again if that was a while ago. */
function recheckSaved() {
  if (isSavedOld()) refreshRankedAnchor()
}

const today = () => formatDate(new Date())

/** Save a score read on `day`, at performance.now() `at` (both default to now). */
function save(mode: GameMode, value: number, label: string, day = today(), at = performance.now()) {
  const sync = syncFor(mode)
  const item: Sending = {
    mode,
    value,
    label,
    day,
    at,
    question: promptRead,
    run: sessionId,
    failed: false,
    blind: !sync.loaded,
  }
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
function checkSent(item: Sending) {
  const { mode, value, label, day, at, question } = item
  const key = `${mode}|${day}`
  if (sending.get(key) !== item) return // replaced by a newer one for that day
  const { unsent, conflicts, rejected } = syncs[mode]!.unsaved()
  const has = (list: UnsavedScore[]) => list.some((c) => c.date === day)
  const why = has(unsent) ? 'unsent' : has(conflicts) ? 'conflict' : has(rejected) ? 'rejected' : null
  if (why === 'conflict' && item.blind && mode === 'world-tour') {
    // The saved scores weren't in when this one was read, so that day's lower one
    // needn't be a change made since. Fans only go up.
    item.blind = false
    if (conflicts.find((c) => c.date === day)!.saved! < value) {
      saving = syncs[mode]!.set([{ date: day, y: value }]).then(() => checkSent(item))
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
  if (left) state.unsaved[mode] = { value: left.value, day: left.day, why: left.failed as Unsaved }
  else delete state.unsaved[mode]
  state.lastSaved = { mode, value, at: Date.now() }
  log(`Saved ${label}${day === today() ? '' : ` for ${day}`}: ${value.toLocaleString()}`)
  countUse('saved-tracker')
  if (item.run !== sessionId) return
  run?.saved()
  if (state.notice?.mode === mode) state.notice = null
  // Still the question from before this score: its reading is out of date now.
  if (question?.reading.mode === mode && question.at <= at && promptRead === question) {
    log('Closed the badge question: a newer score was saved')
    closePrompt()
  }
}
const WHY: Record<Unsaved, string> = {
  unsent: ' yet, trying again',
  conflict: ': that day was changed somewhere else',
  rejected: ": the server didn't accept it",
}

/** Tell the user, in the card, why a score wasn't saved. */
function showNotice(notice: Notice) {
  const old = state.notice as Record<string, unknown> | null
  const next = notice as unknown as Record<string, unknown>
  if (old && ['kind', 'mode', 'value', 'total', 'saved', 'badge'].every((k) => old[k] === next[k])) return
  state.notice = notice
  const label = MODE_LABELS[notice.mode]
  if (notice.kind === 'below') {
    log(`${label}: ${notice.total.toLocaleString()} not saved, it's below your saved ${notice.saved.toLocaleString()}`)
  } else if (notice.kind === 'post') {
    log(`${label} (post-match): couldn't place ${notice.value.toLocaleString()}, not saved`)
  }
}

function onReading({ reading: r, ms, width, height, at }: ReadingMessage) {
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

  const now = performance.now()
  const decision = decide(r, {
    now,
    today: today(),
    ready: savedKnown,
    checking: refreshing || isSavedOld(),
    saved: savedScores,
    worldTourAnchor: state.worldTourAnchor,
    confirmedAt,
    seasons,
    seasonReset,
    memory,
    answers,
    skipped,
    learnedAt,
    question: promptRead?.reading ?? null,
    seen,
  })
  seen = decision.seen
  if (decision.recheck) recheckSaved()
  if (decision.act === 'new-season') {
    seasonReset = lastReset(seasons, today())
    savedScores.ranked = null
    setRankedAnchor(null)
    refreshRankedAnchor()
    return
  }
  r.total = decision.total
  r.verdict = state.verdict = decision.verdict
  if (decision.teach) teach(r, decision.teach, now, width, height)
  if (decision.share) {
    share('auto', r, { match: decision.share.match, decidedLabel: decision.share.label, width, height })
  }
  checkFormat(r, at)
  if (decision.settles) questionSettled(r.mode!)
  carryOut(decision, r, now, width, height)

  // Without a score, log what is on screen when that changes.
  const screen = r.mode && r.total !== null ? '' : `${r.screen}|${r.header}`
  if (screen && screen !== lastVerdictKey) log(r.verdict)
  lastVerdictKey = screen
}

function carryOut(
  { act, why, match, again, notice }: Decision,
  r: Reading,
  now: number,
  width: number,
  height: number,
) {
  // Neither is null where it's used below
  const mode = r.mode!
  const total = r.total!
  if (act === 'tell') showNotice(notice!)
  else if (act === 'ask') {
    const saved = savedScores[mode] ?? null
    openPrompt({ reading: r, match: match!, width, height, day: today(), at: now, saved }, why)
    if (!again) log(`Which ${MODE_LABELS[mode]} badge is this? (${why})`)
  } else if (act === 'save' || act === 'same') {
    const label = MODE_LABELS[mode] + (r.screen === 'post' ? ' (post-match)' : '')
    if (state.notice?.mode === mode && state.notice.kind !== 'answered') state.notice = null
    if (act === 'save') return save(mode, total, label)
    if (mode === 'world-tour') confirmedAt = now
    log(`${label}: ${total.toLocaleString()} (unchanged)`)
  }
}

/** Warn while a mode's numbers aren't in a form the tracker knows. */
function checkFormat(r: Reading, at: number) {
  const mode = r.mode!
  const result = formatCheck.check(r, at)
  if (result === 'ok') delete state.formatWarnings[mode]
  else if (result === 'unknown') {
    if (!state.formatWarnings[mode]) {
      log(`${MODE_LABELS[mode]} numbers look different from what the tracker expects, so the score isn't being saved`)
    }
    state.formatWarnings[mode] = { ...r.shown } as UnknownFormat
  }
}

// ── Badges ────────────────────────────────────────────────────────────────

/** Learn what the badge of a reading that names it looks like. */
function teach(
  r: Reading,
  { metal, label }: NonNullable<Decision['teach']>,
  now: number,
  width: number,
  height: number,
) {
  const bank = bankFor(memory, r.mode!)
  learnedAt[r.mode!] = now
  const match = identify(bank, r.badge!.desc!) // before learning: an honest test of the matcher
  learnKnown(bank, r.badge!.desc, metal)
  saveMemory()
  share('known', r, { match, knownLabel: label, decidedLabel: label, width, height })
}

const answersFor = (mode: GameMode) => answers.filter((a) => a.mode === mode)

const RANKED_CHOICES = RANKED_METALS.flatMap((m) => [4, 3, 2, 1].map((t) => `${m} ${t}`))
const CAP_CHOICES = Array.from({ length: 24 - FANS_CAP_BADGE }, (_, i) => badgeLabel(FANS_CAP_BADGE + i)!)

function openPrompt(question: Question, why: string) {
  const r = question.reading
  const mode = r.mode!
  promptRead = question
  state.badgePrompt = {
    mode,
    thumb: r.badge!.thumb,
    value: r.value!,
    required: r.maxValue,
    choices: mode === 'ranked' ? RANKED_CHOICES : CAP_CHOICES,
    why,
    confirmations: pendingConfirmations(bankFor(memory, mode), r.badge!.desc!),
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
function questionSettled(mode: GameMode) {
  if (promptRead?.reading.mode !== mode) return
  log('Closed the badge question: the tracker knows the badge now')
  closePrompt()
}

/**
 * Save the score a badge question was about, under the day it was read, unless
 * a newer or higher one is saved. Works after the tracker stopped, too.
 */
async function saveAnswer(total: number, label: string, question: Question, answer: Answer) {
  const { reading: r, day, at } = question
  const mode = r.mode!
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
    showNotice({ kind: 'answered', mode, badge: label, saved: saved!.value, same: false })
  } else if (floor !== null && total < floor) showNotice(belowNotice(r, total, floor, true))
  else save(mode, total, `${MODE_LABELS[mode]} (${label})`, day, at)
}

/** The user's answer to state.badgePrompt: a label like "Platinum 4", or null to skip. */
export function answerBadgePrompt(label: string | null) {
  if (!promptRead) return
  const question = promptRead
  const { reading: r, match, width, height } = question
  const desc = r.badge!.desc!
  const mode = r.mode!
  closePrompt()
  const badge = parseBadgeLabel(label)
  if (!label || !badge) {
    skipped.push({ mode, desc })
    log("Skipped naming the badge; it won't ask again this run")
    share('prompt', r, { match, width, height })
    return
  }
  const learn = recordAnswer(bankFor(memory, mode), desc, label, sessionId)
  saveMemory()
  const answer: Answer = { mode, desc, label, inRank: r.value!, question, run: sessionId }
  setAnswers([...answers, answer])
  const { metal, tier } = badge
  if (mode === 'ranked') {
    const rs = (answer.total = rankedTotalFromBadge(r.value!, metal, tier))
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
  const total = (answer.total = fansTotalFromReadout(r.value!, FANS_CAP, badgeNumber(metal, tier)))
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
export function fixBadge(mode: GameMode) {
  const last = answersFor(mode).pop()
  if (!last || state.status !== 'running') return
  const { reading, saved: before } = last.question
  setAnswers(answers.filter((a) => a.mode !== mode))
  forgetLearned(bankFor(memory, mode), reading.badge!.desc!, last.label)
  saveMemory()
  const now = savedScores[mode]
  const from = byAnswer[mode]
  const isWrong = !!now && now.day === from?.day && now.value === from.value
  if (isWrong) {
    wrong[mode] = { day: now.day, value: now.value, instead: before }
    takeSaved(mode)
  }
  state.notice = null
  seen = liftRest(seen, mode)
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
type SampleParts = Parameters<typeof buildSample>[0]
function share(
  kind: SampleParts['kind'],
  r: Reading,
  extra: Omit<SampleParts, 'kind' | 'reading' | 'sessionId' | 'clientVersion'>,
) {
  const thumb = r.badge?.thumb
  if (!thumb || !sharingOn()) return
  const key = `${kind}|${r.mode}|${extra.decidedLabel ?? ''}`
  if (kind !== 'prompt') {
    if (sharedKeys.has(key) || performance.now() < shareAfter) return
    sharedKeys.add(key)
  }
  const sample = buildSample({ kind, reading: r, sessionId, clientVersion: CLIENT_VERSION, ...extra })
  ;(async () => {
    const auth = await getAuthorizationHeader()
    if (!auth) return
    const img = await encodeThumb(thumb)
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
export function setShareBadges(on: boolean) {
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
  clearInterval(fallbackTimer ?? undefined)
  fallbackTimer = null
  if (video) {
    video.srcObject = null
    video = null
  }
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  worker?.terminate()
  worker = null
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
  for (const mode of Object.keys(syncs) as GameMode[]) {
    if (![...sending.values()].some((item) => item.mode === mode)) dropSync(mode)
  }
  refreshing = false
  confirmedAt = null
  seen = nothingSeen()
  sessionId = '' // a fetch still under way belongs to no run now
  const unnamed = promptRead?.reading
  state.notice = unnamed
    ? { kind: 'unnamed', mode: unnamed.mode!, value: unnamed.value!, maxValue: unnamed.maxValue }
    : null
  closePrompt()
  setAnswers([])
  skipped = []
  sharedKeys = new Set()
  shareAfter = 0
  learnedAt = {}
}

export function stop() {
  finish('tracker-stopped')
}

function finish(why: Parameters<TrackerRun['end']>[0]) {
  if (state.status === 'idle') return
  run?.end(why)
  run = null
  cleanup()
  state.status = 'idle'
  log('Stopped')
}

function fail(message: string) {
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
export async function start(options: { stream?: MediaStream } = {}) {
  if (state.status === 'starting' || state.status === 'running') return
  state.status = 'starting'
  state.error = ''
  state.reads = 0
  state.maxHiddenGapMs = 0
  state.verdict = ''
  state.formatWarnings = {}
  state.notice = null
  // These are over; an unsent one is still being tried.
  for (const [mode, { why }] of Object.entries(state.unsaved)) if (why !== 'unsent') dropSync(mode as GameMode)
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
      } as DisplayMediaStreamOptions))
  } catch (err) {
    const e = err as Error | undefined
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
  track.addEventListener('ended', () => finish('tracker-share-ended'))

  try {
    const w: TrackerWorker = (worker = new Worker(new URL('../tracker/tracker.worker.ts', import.meta.url), {
      type: 'module',
    }))
    let limit: ReturnType<typeof setTimeout> | undefined
    const ready = new Promise<void>((resolve, reject) => {
      const cantLoad = () => reject(new Error("its files didn't load. Check your connection and reload this page"))
      w.onerror = cantLoad
      limit = setTimeout(cantLoad, LOAD_LIMIT_MS)
      w.onmessage = (e) => {
        if (e.data.type === 'ready') resolve()
        else if (e.data.type === 'error') reject(new Error(e.data.message))
      }
      loadTemplateFiles().then((files) => {
        if (!stopped()) w.postMessage({ type: 'init', files }, Object.values(files))
      }, reject)
    })
    await ready.finally(() => clearTimeout(limit))
  } catch (e) {
    if (!stopped()) fail(`Couldn't start the tracker: ${(e as Error)?.message || e}`)
    return
  }
  if (stopped()) return

  worker!.onerror = (e) => log(`Tracker error: ${e.message}`)

  worker!.onmessage = (e) => {
    const m = e.data
    if (m.type === 'reading') onReading(m)
    else if (m.type === 'preview') {
      for (const fn of previewListeners) fn(m.bitmap, m.meanLuma)
      if (!previewListeners.size) m.bitmap.close()
    } else if (m.type === 'snapshot') {
      snapshotWaiter?.resolve(m.blob)
      snapshotWaiter = null
    } else if (m.type === 'error') log(`Read error: ${m.message}`)
    else if (m.type === 'ended') finish('tracker-share-ended')
  }

  if (typeof MediaStreamTrackProcessor !== 'undefined') {
    const processor = new MediaStreamTrackProcessor({ track })
    worker!.postMessage({ type: 'stream', readable: processor.readable }, [processor.readable])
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
  run = beginRun()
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
export function onPreview(fn: (bitmap: ImageBitmap, meanLuma: number) => void) {
  previewListeners.add(fn)
  return () => previewListeners.delete(fn)
}

export function requestPreview() {
  worker?.postMessage({ type: 'preview' })
}

/** The next captured frame as a PNG blob, for the user to save. */
export function snapshot(): Promise<Blob> {
  if (!worker || state.status !== 'running') return Promise.reject(new Error('not running'))
  if (snapshotWaiter) return snapshotWaiter.promise
  let resolve!: (blob: Blob) => void
  let reject!: (why: Error) => void
  const promise = new Promise<Blob>((res, rej) => {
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
