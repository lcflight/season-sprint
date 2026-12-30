// What to do with a reading of the game's screen: save its score, ask which badge it
// is, tell the user why it isn't saved, wait, or ignore it. Nothing happens in here:
// useScreenTracker.js gathers what is known, and carries the answer out.

import { FANS_CAP_BADGE, fansBadgeName, fansReadoutFromTotal } from '@/utils/fans'
import { addDays, formatDate } from '@/utils/date'
import { METALS, badgeLabel, badgeSimilarity } from '@/tracker/badgeReader'
import {
  HALF_BADGE,
  PENDING_MATCH,
  bankFor,
  fansFloor,
  lastReset,
  rankedLabel,
  resolveCapRead,
  resolvePostCapRead,
  resolveRankedRead,
  type BadgeAnswer,
  type BadgeMatch,
  type BadgeMemory,
  type ResolvedRead,
} from '@/tracker/badgeMemory'
import type { BadgeRead, Descriptor, Metal, Reading, SavedScore } from '@/tracker/types'
import type { GameMode, Season } from '@season-sprint/shared'

export const CONFIRM_READS = 2 // MODES: identical reads in a row
export const POST_CONFIRM_READS = 3 // post-match: more, so a counting-up value never confirms
// The same score again, this soon after it was confirmed, is ignored.
export const COOLDOWN_MS = 5 * 60 * 1000 // MODES
export const POST_REST_MS = 10 * 1000 // post-match: the panel lasts ~2s
// Learn a metal from reads that name their badge at most this often.
export const LEARN_EVERY_MS = 30 * 1000

const RANKED_MAX = 2499 // ranked "X / 2,499": RS within the tier, so the badge is needed

/** The same total in a row, and until when a total that was confirmed is left alone. */
interface Track {
  reads: number
  lastVal: number | null
  restUntil: number
  restTotal: number | null
}

/** What `decide` remembers of earlier readings. */
export interface Seen {
  /** Identical readings in a row. */
  repeat: { reading: Reading | null; reads: number }
  /** By "screen|mode". */
  tracks: Record<string, Track>
}

/** A read is below the saved score, so it isn't saved. `answered`: the user named its badge. */
export interface BelowNotice {
  kind: 'below'
  mode: GameMode
  value: number
  maxValue: number | null
  total: number
  saved: number
  badge: string
  answered: boolean
}

/** A read from after a match can't be placed from the saved score. */
export interface PostNotice {
  kind: 'post'
  mode: GameMode
  value: number
  maxValue: number | null
  saved: number | null
}

/** What is known when a reading comes in. */
export interface Known {
  /** performance.now() */
  now: number
  /** The local day. */
  today: string
  /** The saved scores have been fetched, or that failed or took too long. */
  ready: boolean
  /** Fetching them again would take a moment: they're out of date, or on their way. */
  checking: boolean
  /** The latest score of this season. */
  saved: Partial<Record<GameMode, SavedScore | null>>
  /** The saved total that post-match reads are placed from. */
  worldTourAnchor: number | null
  /** When a read last agreed with that total (`now`), null if none has. */
  confirmedAt: number | null
  seasons: Season[]
  /** The last changeover day when the scores were fetched. */
  seasonReset: string
  memory: BadgeMemory
  /** The user's answers this run. */
  answers: (BadgeAnswer & { mode: GameMode })[]
  /** Badges the user didn't want to name. */
  skipped: { mode: GameMode; desc: Descriptor }[]
  /** When a badge was last learned. */
  learnedAt: Partial<Record<GameMode, number>>
  /** The reading the user is being asked about. */
  question: Reading | null
  /** From the last decision, or nothingSeen(). */
  seen: Seen
}

export interface Decision {
  /**
   * 'save'        save `total`
   * 'same'        `total` is the saved score
   * 'ask'         which badge is this? `match`, and `again` if it's about the same badge
   * 'tell'        show `notice`
   * 'wait'        a later reading may decide
   * 'ignore'
   * 'new-season'  forget the saved ranked score and fetch it again
   */
  act: 'save' | 'same' | 'ask' | 'tell' | 'wait' | 'ignore' | 'new-season'
  /** The reason. */
  why: string
  // Of the reading, now that its badge may be known
  total: number | null
  verdict: string
  match?: BadgeMatch
  again?: boolean
  notice?: BelowNotice | PostNotice
  /** Fetch the saved scores again if that was a while ago. */
  recheck: boolean
  /** The badge question in this mode has its answer. */
  settles?: boolean
  /** The next read of the MODES tab can be saved again. */
  liftsRest?: boolean
  /** This badge can be learned. */
  teach?: { metal: Metal; label: string }
  /** This badge was recognised. */
  share?: { match: BadgeMatch; label: string } | null
  /** For the next decision. */
  seen: Seen
}

/** What one part of the decision has to say. */
type Part = Partial<Omit<Decision, 'seen'>>

export const nothingSeen = (): Seen => ({ repeat: { reading: null, reads: 0 }, tracks: {} })

/** Let the next read of the MODES tab be saved, however recent the last one was. */
export function liftRest(seen: Seen, mode: GameMode): Seen {
  const key = `modes|${mode}`
  const track = seen.tracks[key]
  return track ? { ...seen, tracks: { ...seen.tracks, [key]: { ...track, restUntil: 0 } } } : seen
}

export const worldTourLabel = (total: number) => fansBadgeName(fansReadoutFromTotal(total).badge)

export function belowNotice(r: Reading, total: number, saved: number, answered = false): BelowNotice {
  const badge = worldTourLabel(total)
  return { kind: 'below', mode: r.mode!, value: r.value!, maxValue: r.maxValue, total, saved, badge, answered }
}

const sameBadge = (a: BadgeRead | null, b: BadgeRead | null) =>
  !a?.desc || !b?.desc
    ? !a?.desc && !b?.desc
    : ((a.tier ?? null) === null || (b.tier ?? null) === null || a.tier === b.tier) &&
      badgeSimilarity(a.desc, b.desc) >= PENDING_MATCH

function countRepeat({ reading: p, reads }: Seen['repeat'], r: Reading): Seen['repeat'] {
  const same =
    p && (['screen', 'mode', 'value', 'maxValue'] as const).every((k) => p[k] === r[k]) && sameBadge(p.badge, r.badge)
  return { reading: r, reads: same ? reads + 1 : 1 }
}

const answersFor = (known: Known, mode: GameMode) => known.answers.filter((a) => a.mode === mode)

const wasSkipped = (r: Reading, known: Known) =>
  known.skipped.some((x) => x.mode === r.mode && badgeSimilarity(x.desc, r.badge!.desc) >= PENDING_MATCH)

const mayLearn = (known: Known, mode: GameMode) => known.now - (known.learnedAt[mode] || 0) >= LEARN_EVERY_MS

/** The World Tour total a read can't be below, or null (see fansFloor). */
const savedFloor = (known: Known) => fansFloor(known.saved['world-tour'], known.seasons, known.today)

/** Whether the saved World Tour total is from this run, today or yesterday. */
const isSavedRecent = ({ confirmedAt, saved, today }: Known) =>
  confirmedAt !== null || (saved['world-tour']?.day ?? '') >= formatDate(addDays(today, -1))

/** Ask about this reading. An open question about another one is replaced whole. */
function ask(r: Reading, res: ResolvedRead, known: Known, reads: number): Part {
  if (!known.ready) return { act: 'wait', why: "the saved scores aren't in yet" }
  if (reads < CONFIRM_READS) return { act: 'wait', why: 'not confirmed yet' }
  if (wasSkipped(r, known)) return { act: 'ignore', why: 'you skipped naming this badge' }
  const open = known.question
  const again = open?.mode === r.mode && sameBadge(open.badge, r.badge)
  // An open question keeps the day it was first read.
  if (again && open.value === r.value) return { act: 'wait', why: 'already asked' }
  return { act: 'ask', why: res.why, match: res.match, again }
}

/** The badge is known: what that says, and whether to share its picture. */
function named(r: Reading, res: ResolvedRead & { total: number }, unit: string): Part {
  const { total, label, source, match } = res
  const how = source === 'template' ? 'recognised' : 'your answer'
  return {
    total,
    verdict: `${r.verdict}: ${label} (${how}) = ${total} ${unit}`,
    share: source === 'template' ? { match, label } : null,
  }
}

/** World Tour "X / 24,000" after a match, which shows no badge: placed from the saved total. */
function postCapRead(r: Reading, known: Known, reads: number): Part {
  const { now, confirmedAt, worldTourAnchor: saved } = known
  const minutes = confirmedAt === null ? null : (now - confirmedAt) / 60000
  const res = resolvePostCapRead(r.value!, saved, minutes, isSavedRecent(known))
  if (res.total !== null) {
    return {
      total: res.total,
      verdict: `${r.verdict}: ${res.label} from your saved total = ${res.total} fans this season`,
    }
  }
  const verdict = `${r.verdict}: ${res.why}, not saving`
  if (!known.ready) return { verdict, act: 'wait', why: "the saved scores aren't in yet" }
  if (known.checking) return { verdict, recheck: true, act: 'wait', why: 'checking the saved score' }
  if (reads < POST_CONFIRM_READS) return { verdict, recheck: true, act: 'wait', why: 'not confirmed yet' }
  const notice: PostNotice = { kind: 'post', mode: r.mode!, value: r.value!, maxValue: r.maxValue, saved }
  // The notice sends them to the MODES tab.
  return { verdict, recheck: true, act: 'tell', why: res.why, notice, liftsRest: true }
}

/** World Tour "X / 24,000" on the MODES tab: any badge from Gold 2 up. */
function capRead(r: Reading, known: Known, reads: number): Part {
  const res = resolveCapRead({
    mem: known.memory,
    badge: r.badge,
    value: r.value!,
    anchor: savedFloor(known),
    answers: answersFor(known, 'world-tour'),
  })
  if (res.total !== null) return named(r, res, 'fans this season')
  const verdict = `${r.verdict}: ${res.why}`
  if (!res.below) return { verdict, ...ask(r, res, known, reads) }
  if (!known.ready) return { verdict, act: 'wait', why: "the saved scores aren't in yet" }
  if (reads < CONFIRM_READS) return { verdict, act: 'wait', why: 'not confirmed yet' }
  if (known.checking) return { verdict, recheck: true, act: 'wait', why: 'checking the saved score' }
  const { total, saved, answered } = res.below
  // Naming the badge can't explain less than half a badge, and asking again
  // won't change the answer.
  if (saved - total <= HALF_BADGE || answered || wasSkipped(r, known)) {
    const notice = belowNotice(r, total, saved, answered)
    return { verdict, recheck: true, act: 'tell', why: res.why, notice, settles: true }
  }
  return { verdict, recheck: true, ...ask(r, res, known, reads) }
}

/** Name the badge of a World Tour read where the total depends on it, or learn from one that names itself. */
function worldTourBadge(r: Reading, known: Known, reads: number): Part {
  if (r.screen === 'post' && r.needsBadge) return postCapRead(r, known, reads)
  if (r.screen !== 'modes' || !r.badge?.desc) return {}
  if (r.needsBadge) return capRead(r, known, reads)
  if (r.total === null) return {}
  // Below 24,000 the readout names the badge: learn its metal.
  const n = fansReadoutFromTotal(r.total).badge
  if (n < 1 || n >= FANS_CAP_BADGE || !mayLearn(known, 'world-tour')) return {} // unranked has no metal
  return { teach: { metal: METALS[Math.floor((n - 1) / 4)], label: badgeLabel(n)! } }
}

/**
 * Ranked: the readout or the saved score gives most totals (rankedTotal).
 * Those teach the league's badge; reads it can't place (no saved score this season, or too
 * far from it) are named from the badge, or the user is asked.
 */
function rankedBadge(r: Reading, known: Known, reads: number): Part {
  if (r.screen !== 'modes' || !r.badge?.desc || r.value === null) return {}
  if (r.total !== null) {
    // A total whose tier matches both badges' tier numbers: a reliable label.
    if (r.tier === null || !mayLearn(known, 'ranked')) return {}
    const label = rankedLabel(r.total)
    return { teach: { metal: label.split(' ')[0] as Metal, label } }
  }
  if (r.maxValue !== RANKED_MAX) return {}
  const bank = bankFor(known.memory, 'ranked')
  const res = resolveRankedRead({ bank, badge: r.badge, value: r.value, answers: answersFor(known, 'ranked') })
  if (res.total !== null) return named(r, res, 'RS')
  return { verdict: `${r.verdict}: ${res.why}`, ...ask(r, res, known, reads) }
}

/** What to do with a known total. `track`: this screen and mode's, from nothingSeen(). */
function placeTotal(r: Reading, total: number, known: Known, track: Track): Part & { track: Track } {
  const post = r.screen === 'post'
  if (known.now < track.restUntil && total === track.restTotal) {
    return { track, act: 'ignore', why: 'confirmed a moment ago' }
  }
  const reads = total === track.lastVal ? track.reads + 1 : 1
  if (reads < (post ? POST_CONFIRM_READS : CONFIRM_READS)) {
    return { track: { ...track, reads, lastVal: total }, act: 'wait', why: 'not confirmed yet' }
  }
  const counted = { ...track, reads: 0, lastVal: null }
  const floor = r.mode === 'world-tour' ? savedFloor(known) : null
  if (floor !== null && total < floor) {
    if (known.checking) return { track: counted, recheck: true, act: 'wait', why: 'checking the saved score' }
    const notice = belowNotice(r, total, floor)
    return { track: counted, recheck: true, act: 'tell', why: 'below the saved score', notice }
  }
  const rested = { ...counted, restUntil: known.now + (post ? POST_REST_MS : COOLDOWN_MS), restTotal: total }
  if (total === (known.saved[r.mode!]?.value ?? null)) return { track: rested, act: 'same', why: 'already saved' }
  return { track: rested, act: 'save', why: 'a new score' }
}

/** What to do with reading `r`, which isn't changed. */
export function decide(r: Reading, known: Known): Decision {
  const base: Pick<Decision, 'act' | 'why' | 'total' | 'verdict'> = {
    act: 'ignore',
    why: 'no score on screen',
    total: r.total,
    verdict: r.verdict,
  }
  // A ranked read that couldn't be placed: maybe the saved score changed.
  const recheck = r.mode === 'ranked' && r.total === null && r.value !== null
  // The season changed while tracking: this read may have been placed from last
  // season's score.
  if (r.mode === 'ranked' && lastReset(known.seasons, known.today) > known.seasonReset) {
    return { ...base, recheck, act: 'new-season', why: 'a new season started', seen: known.seen }
  }

  const repeat = countRepeat(known.seen.repeat, r)
  const badge = { 'world-tour': worldTourBadge, ranked: rankedBadge }[r.mode!]?.(r, known, repeat.reads)
  const answer: Omit<Decision, 'seen'> = { ...base, recheck, ...badge }
  const { total } = answer
  answer.settles = !!answer.settles || (r.screen === 'modes' && total !== null && repeat.reads >= CONFIRM_READS)

  // Only identical totals in a row count: any other reading starts the others again.
  const key = r.mode && total !== null ? `${r.screen}|${r.mode}` : null
  const tracks = Object.fromEntries(
    Object.entries(known.seen.tracks).map(([k, track]) => [
      k,
      k === key ? track : { ...track, reads: 0, lastVal: null },
    ]),
  )
  let seen: Seen = { repeat, tracks }
  if (answer.liftsRest || (answer.settles && known.question?.mode === r.mode)) seen = liftRest(seen, r.mode!)
  if (!key) return { ...answer, seen }
  // It can't tell yet whether this score is already saved.
  if (!known.ready) return { ...answer, act: 'wait', why: "the saved scores aren't in yet", seen }

  const fresh: Track = { reads: 0, lastVal: null, restUntil: 0, restTotal: null }
  const { track, ...placed } = placeTotal(r, total!, known, seen.tracks[key] ?? fresh)
  return { ...answer, ...placed, seen: { ...seen, tracks: { ...seen.tracks, [key]: track } } }
}
