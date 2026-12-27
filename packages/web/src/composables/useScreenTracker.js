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
  getRecords,
  upsertRecord,
  shareBadgeSample,
  countSharedBadgeSamples,
  deleteSharedBadgeSamples,
} from '@/services/api'
import { formatDate } from '@/utils/date'
import { loadTemplateFiles } from '@/tracker/templateFiles'
import { loadSeasonJson } from '@/utils/season'
import { currentSeasonStart, rankedAnchorFrom } from '@/tracker/rankedAnchor'
import { createFormatCheck } from '@/tracker/formatCheck'
import { FANS_CAP, FANS_CAP_BADGE, fansReadoutFromTotal, fansTotalFromReadout } from '@/utils/fans'
import { METALS, badgeLabel, badgeNumber, badgeSimilarity, parseBadgeLabel } from '@/tracker/badgeReader'
import {
  loadMemory,
  learnKnown,
  identify,
  recordAnswer,
  resolveCapRead,
  resolvePostCapRead,
  pendingConfirmations,
  PENDING_MATCH,
  bankFor,
  resolveRankedRead,
  rankedTotalFromBadge,
  rankedLabel,
  RANKED_METALS,
} from '@/tracker/badgeMemory'
import { loadShareSetting, saveShareSetting, encodeThumb, buildSample } from '@/tracker/badgeSharing'

// Confirm rules.
const CONFIRM_READS = 2 // MODES: identical reads in a row
const POST_CONFIRM_READS = 3 // post-match: more, so a counting-up value never confirms
const COOLDOWN_MS = 5 * 60 * 1000 // MODES: rest per mode after a confirmed read
const POST_REST_MS = 10 * 1000 // post-match: the panel lasts ~2s
const LOG_MAX = 40
// While nothing changes, log a heartbeat this often so a tracker that is
// running but not recognising anything doesn't look frozen.
const HEARTBEAT_MS = 60 * 1000
const FALLBACK_FRAME_MS = 200
// Ranked reads are placed next to the last saved ranked score (the "anchor").
// When a ranked read can't be placed, re-fetch it at most this often, so an
// entry made in the app while tracking is picked up.
const ANCHOR_REFRESH_MS = 60 * 1000

// Learn a metal from reads below 24,000 at most this often.
const LEARN_EVERY_MS = 30 * 1000
const MEMORY_KEY = 'season-sprint:screen-tracker:badges:v1'
const CLIENT_VERSION = 'web'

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
  // Score numbers the tracker doesn't recognise, so isn't saving:
  // mode -> { value, maxValue }. Kept after stopping, until the next start.
  formatWarnings: {},
  // Opt-in: share badge pictures to improve badge reading.
  shareBadges: loadShareSetting(),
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
// mode -> latest saved score. Fetched on every start, never kept between runs:
// the user may have deleted or edited that point in the meantime.
let savedScores = {}
let savedKnown = false // the fetch has finished (or failed, or taken too long)
let savedTimer = null
const tracks = new Map() // "screen|mode" -> { reads, lastVal, restUntil }

// Badges. memory persists (localStorage); the rest is per tracker run.
let memory = loadMemory(readStorage(MEMORY_KEY))
let sessionId = ''
let answers = [] // this run's prompt answers: { mode, desc, label, inRank }
let skipped = [] // { mode, desc } the user skipped this run: don't ask again
let promptRead = null // the reading behind state.badgePrompt
let learnedAt = {} // mode -> last time a known read taught a metal
let sharedKeys = new Set() // "kind|label" shared this run (auto/known: once each)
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
const readLast = (mode) => savedScores[mode] ?? null

function setRankedAnchor(value) {
  state.rankedAnchor = value
  worker?.postMessage({ type: 'anchor', ranked: value })
}

/** Fetch the latest saved ranked score and World Tour total from this season. */
async function refreshRankedAnchor() {
  const first = !anchorFetchedAt
  anchorFetchedAt = performance.now()
  const run = sessionId
  try {
    const auth = await getAuthorizationHeader()
    if (!auth) return
    const [records, wtRecords, seasonJson] = await Promise.all([
      getRecords(auth, 'ranked'),
      getRecords(auth, 'world-tour').catch(() => null),
      loadSeasonJson().catch(() => null),
    ])
    if (run !== sessionId) return // restarted since: this may be out of date
    const seasonStart = currentSeasonStart(seasonJson?.seasons, new Date(formatDate(new Date())).getTime())
    if (wtRecords) savedScores['world-tour'] = state.worldTourAnchor = rankedAnchorFrom(wtRecords, seasonStart)
    const latest = rankedAnchorFrom(records, seasonStart)
    savedScores.ranked = latest
    if (first || latest !== state.rankedAnchor) {
      setRankedAnchor(latest)
      log(
        latest === null
          ? 'No ranked score saved this season yet'
          : `Ranked reads placed from your saved ${latest.toLocaleString()} RS`,
      )
    }
  } catch (e) {
    log(`Couldn't fetch your saved ranked score: ${e?.message || e}`)
  } finally {
    if (run === sessionId) savedKnown = true
  }
}

async function save(mode, value, label) {
  try {
    const auth = await getAuthorizationHeader()
    if (!auth) throw new Error('signed out')
    await upsertRecord(formatDate(new Date()), value, auth, mode)
    savedScores[mode] = value
    if (mode === 'ranked') setRankedAnchor(value)
    else state.worldTourAnchor = value
    state.lastSaved = { mode, value, at: Date.now() }
    log(`Saved ${label}: ${value.toLocaleString()}`)
  } catch (e) {
    log(`Couldn't save ${label} ${value.toLocaleString()}: ${e?.message || e}`)
  }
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
  if (
    r.mode === 'ranked' &&
    r.total === null &&
    r.value !== null &&
    performance.now() - anchorFetchedAt > ANCHOR_REFRESH_MS
  ) {
    refreshRankedAnchor()
  }

  if (r.mode === 'world-tour') worldTourBadge(r, width, height)
  else if (r.mode === 'ranked') rankedBadge(r, width, height)
  state.verdict = r.verdict
  checkFormat(r, at)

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
  if (!tr) tracks.set(key, (tr = { reads: 0, lastVal: null, restUntil: 0 }))
  const post = r.screen === 'post'
  const label = MODE_LABELS[r.mode] + (post ? ' (post-match)' : '')
  const now = performance.now()
  if (now < tr.restUntil) return

  if (r.total === tr.lastVal) tr.reads++
  else {
    tr.reads = 1
    tr.lastVal = r.total
  }
  if (tr.reads < (post ? POST_CONFIRM_READS : CONFIRM_READS)) return

  tr.restUntil = now + (post ? POST_REST_MS : COOLDOWN_MS)
  tr.reads = 0
  tr.lastVal = null
  if (r.total !== readLast(r.mode)) save(r.mode, r.total, label)
  else log(`${label}: ${r.total.toLocaleString()} (unchanged)`)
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
    const res = resolvePostCapRead(r.value, state.worldTourAnchor)
    if (res.total !== null) {
      r.total = res.total
      r.verdict = `${r.verdict}: ${res.label} from your saved total = ${res.total} fans this season`
    } else {
      r.verdict = `${r.verdict}: ${res.why}, not saving`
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
    anchor: state.worldTourAnchor,
    answers: answersFor('world-tour'),
  })
  if (res.total !== null) {
    r.total = res.total
    r.verdict = `${r.verdict}: ${res.label} (${res.source === 'template' ? 'recognised' : 'your answer'}) = ${res.total} fans this season`
    if (res.source === 'template') share('auto', r, { match: res.match, decidedLabel: res.label, width, height })
    return
  }
  r.verdict = `${r.verdict}: ${res.why}`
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

function askBadge(r, res, width, height) {
  if (state.badgePrompt) {
    // Keep the open question's numbers current.
    promptRead = { ...promptRead, reading: r }
    state.badgePrompt = { ...state.badgePrompt, value: r.value }
    return
  }
  const mode = r.mode
  if (skipped.some((x) => x.mode === mode && badgeSimilarity(x.desc, r.badge.desc) >= PENDING_MATCH)) return
  promptRead = { reading: r, match: res.match, width, height }
  state.badgePrompt = {
    mode,
    thumb: r.badge.thumb,
    value: r.value,
    required: r.maxValue,
    choices: mode === 'ranked' ? RANKED_CHOICES : CAP_CHOICES,
    why: res.why,
    confirmations: pendingConfirmations(bankFor(memory, mode), r.badge.desc),
  }
  log(`Which ${MODE_LABELS[mode]} badge is this? (${res.why})`)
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

/** The user's answer to state.badgePrompt: a label like "Platinum 4", or null to skip. */
export function answerBadgePrompt(label) {
  if (!promptRead) return
  const { reading: r, match, width, height } = promptRead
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
  answers.push({ mode, desc, label, inRank: r.value })
  const { metal, tier } = parseBadgeLabel(label)
  if (mode === 'ranked') {
    const rs = rankedTotalFromBadge(r.value, metal, tier)
    share('prompt', r, { match, userLabel: label, decidedLabel: rs !== null ? label : null, learn, width, height })
    if (learn.event === 'promoted') log(`Learned ranked ${metal}: it'll be recognised from now on`)
    else if (learn.event === 'conflict')
      log(`That answer disagrees with an earlier one, so ranked ${metal} starts learning again`)
    if (rs === null) {
      log(`${label} isn't a ranked badge, so nothing was saved`)
      return
    }
    if (rs !== readLast('ranked')) save('ranked', rs, `Ranked (${label})`)
    else log(`Ranked: ${rs.toLocaleString()} (unchanged)`)
    return
  }
  const total = fansTotalFromReadout(r.value, FANS_CAP, badgeNumber(metal, tier))
  share('prompt', r, { match, userLabel: label, decidedLabel: total !== null ? label : null, learn, width, height })
  if (learn.event === 'promoted') log(`Learned ${metal}: it'll be recognised from now on`)
  else if (learn.event === 'conflict')
    log(`That answer disagrees with an earlier one, so ${metal} starts learning again`)
  if (total === null) {
    log(`${label} doesn't need ${FANS_CAP.toLocaleString()} fans, so nothing was saved`)
    return
  }
  if (total !== readLast('world-tour')) save('world-tour', total, `World Tour (${label})`)
  else log(`World Tour: ${total.toLocaleString()} (unchanged)`)
}

/** Send a badge sample if the user has opted in. auto/known: once per label per run. */
function share(kind, r, extra) {
  if (!state.shareBadges || !r.badge?.thumb) return
  const key = `${kind}|${extra.decidedLabel ?? ''}`
  if (kind !== 'prompt') {
    if (sharedKeys.has(key)) return
    sharedKeys.add(key)
  }
  const sample = buildSample({ kind, reading: r, sessionId, clientVersion: CLIENT_VERSION, ...extra })
  ;(async () => {
    const auth = await getAuthorizationHeader()
    if (!auth) return
    const img = await encodeThumb(r.badge.thumb)
    await shareBadgeSample({ ...sample, ...img }, auth)
    if (state.sharedCount !== null) state.sharedCount++
  })().catch((e) => {
    sharedKeys.delete(key)
    log(`Couldn't share a badge picture: ${e?.message || e}`)
  })
}

/** Turn badge sharing on or off (remembered on this device). */
export function setShareBadges(on) {
  state.shareBadges = !!on
  saveShareSetting(state.shareBadges)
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
  answers = []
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
  savedKnown = false
  sessionId = '' // a fetch still under way belongs to no run now
  closePrompt()
  answers = []
  skipped = []
  sharedKeys = new Set()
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
    cleanup()
    state.status = 'idle'
    log(
      e?.name === 'NotAllowedError' ? 'Screen sharing was cancelled' : `Couldn't share the screen: ${e?.message || e}`,
    )
    return
  }
  const track = stream.getVideoTracks()[0]
  state.surface = track.getSettings?.().displaySurface || ''
  track.addEventListener('ended', () => stop())

  try {
    worker = new Worker(new URL('../tracker/tracker.worker.js', import.meta.url))
    const files = await loadTemplateFiles()
    const ready = new Promise((resolve, reject) => {
      worker.onmessage = (e) => {
        if (e.data.type === 'ready') resolve()
        else if (e.data.type === 'error') reject(new Error(e.data.message))
      }
    })
    worker.postMessage({ type: 'init', files }, Object.values(files))
    await ready
  } catch (e) {
    fail(`Couldn't start the tracker: ${e?.message || e}`)
    return
  }
  if (!stream) return // stopped while loading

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
  return {
    state: readonly(state),
    start,
    stop,
    isSupported,
    onPreview,
    requestPreview,
    snapshot,
    answerBadgePrompt,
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
