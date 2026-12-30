// What the screen tracker has learned about World Tour badges, and how it names
// the badge behind an "X / 24,000" readout. Pure functions over a plain object
// (kept in localStorage by useScreenTracker.js), so they can be tested.
//
// The functions below take a Bank: the memory itself for World Tour,
// memory.ranked for Ranked (see bankFor).
//
// Learning:
//   - "auto": below 24,000 the readout names the badge, so Bronze, Silver and
//     Gold (4 and 3) teach their metal without asking.
//   - "learned": at 24,000 an unknown badge prompts the user. An answer starts
//     a pending candidate; the same answer for a matching badge on CONFIRM_RUNS
//     different tracker runs promotes it to a template. A different answer for
//     it throws it away (a misclick, or two badges that looked alike) and
//     starts again. Until then each run asks once and reuses the answer.

import { FANS_CAP, FANS_CAP_BADGE, fansTotalFromReadout, fansReadoutFromTotal } from '@/utils/fans'
import { serverDay } from '@/utils/date'
import {
  badgeSimilarity,
  badgeNumber,
  badgeLabel,
  parseBadgeLabel,
  matchMetal,
  METALS,
  type MetalMatch,
} from './badgeReader'
import type { BadgeRead, Descriptor, Metal, SavedScore } from './types'
import type { GameMode, Season } from '@season-sprint/shared'

/** What a metal looks like, from `n` reads or runs. For `source`, see Learning above. */
interface Template {
  desc: Descriptor
  n: number
  source: 'auto' | 'learned'
}

/** A badge the user has named, not yet on enough runs (`sessions`). */
interface Candidate {
  id: string
  metal: Metal
  desc: Descriptor
  sessions: string[]
  createdAt: number
}

export interface Bank {
  metals: Partial<Record<Metal, Template>>
  pending: Candidate[]
}

/** World Tour's bank, and Ranked's: the same learning, but its badges look different. */
export interface BadgeMemory extends Bank {
  v: 1
  ranked: Bank
}

/** What a badge looks like, and whether that's sure. */
export interface BadgeMatch extends MetalMatch {
  confident: boolean
  source: Template['source'] | 'none'
}

/** The user's answer for a badge. */
export interface BadgeAnswer {
  desc: Descriptor
  label: string
  /** The score in the badge when they gave it. */
  inRank: number
}

/** What an answer taught: see recordAnswer. */
export interface Learned {
  event: 'none' | 'pending' | 'confirmed' | 'promoted' | 'conflict'
  confirmations: number
}

interface NamedRead {
  total: number
  label: string
  source: 'answer' | 'template'
  match: BadgeMatch
  why: ''
}

interface UnnamedRead {
  total: null
  label: null
  source: null
  match: BadgeMatch
  /** The reason to ask the user. */
  why: string
  /** The badge is known, but its total is below the saved one. `answered`: named by the user this run. */
  below?: { total: number; saved: number; answered: boolean }
}

/** The total behind a read that needs its badge, or why there is none. */
export type ResolvedRead = NamedRead | UnnamedRead

export const MATCH_MIN = 0.9 // a template this similar names the metal…
export const MATCH_MARGIN = 0.03 // …if no other metal is this close
export const PENDING_MATCH = 0.9 // an answer is about the same badge as a pending one
export const CONFIRM_RUNS = 3

// Half a badge from Gold 2 up. One wrong digit in the thousands or hundreds puts
// a saved total less than this out, so a bigger jump to "the next badge" may
// just as well be a saved total that is too high.
export const HALF_BADGE = FANS_CAP / 2
// The most fans one World Tour match can plausibly give, and the least time one
// takes. Neither is published: a recorded match gave about 180 fans, so this
// leaves room for a tournament win with bonuses many times over.
const MATCH_FANS_MAX = 3000
const MATCH_MINUTES = 10
const AUTO_WEIGHT_MAX = 20 // auto templates follow slow drift (lighting, HDR)
const PENDING_MAX = 12

export function emptyMemory(): BadgeMemory {
  return { v: 1, metals: {}, pending: [], ranked: { metals: {}, pending: [] } }
}

/** The template bank for a mode: Ranked badges look different from World Tour's. */
export function bankFor(mem: BadgeMemory, mode: GameMode): Bank {
  if (mode !== 'ranked') return mem
  if (!mem.ranked) mem.ranked = { metals: {}, pending: [] }
  return mem.ranked
}

function loadBank(b: Partial<Bank> | undefined): Bank {
  const metals: Bank['metals'] = {}
  for (const [k, t] of Object.entries(b?.metals || {}) as [Metal, Template][]) {
    if (METALS.includes(k) && Array.isArray(t?.desc)) metals[k] = t
  }
  const pending = Array.isArray(b?.pending)
    ? b.pending.filter((p) => METALS.includes(p?.metal) && Array.isArray(p.desc))
    : []
  return { metals, pending }
}

/** A stored memory, or an empty one if it's missing or malformed. */
export function loadMemory(raw: unknown): BadgeMemory {
  try {
    const m = (typeof raw === 'string' ? JSON.parse(raw) : raw) as BadgeMemory | null
    if (!m || m.v !== 1 || typeof m.metals !== 'object' || !Array.isArray(m.pending)) return emptyMemory()
    return { v: 1, ...loadBank(m), ranked: loadBank(m.ranked) }
  } catch {
    return emptyMemory()
  }
}

const blend = (a: Descriptor, b: Descriptor, wb: number): Descriptor =>
  a.map((v, i) => Math.round(v * (1 - wb) + b[i] * wb))

/** Learn a metal from a read whose badge the readout itself gives. */
export function learnKnown<B extends Bank>(mem: B, desc: Descriptor | null, metal: Metal): B {
  if (!desc || !METALS.includes(metal)) return mem
  const t = mem.metals[metal]
  if (!t || t.desc.length !== desc.length) {
    mem.metals[metal] = { desc: [...desc], n: 1, source: 'auto' }
  } else if (t.source === 'auto') {
    const n = Math.min(t.n + 1, AUTO_WEIGHT_MAX)
    mem.metals[metal] = { desc: blend(t.desc, desc, 1 / n), n, source: 'auto' }
  }
  return mem
}

/** Template match plus whether it's sure. */
export function identify(mem: Bank, desc: Descriptor): BadgeMatch {
  const m = matchMetal(desc, mem.metals)
  const confident = m.metal !== null && m.score >= MATCH_MIN && m.score - m.secondScore >= MATCH_MARGIN
  return { ...m, confident, source: m.metal ? mem.metals[m.metal]!.source : 'none' }
}

function nearest<T extends { desc: Descriptor }>(list: T[], desc: Descriptor | null, key = (x: T) => x.desc): T | null {
  let best: T | null = null
  let bestScore = PENDING_MATCH
  for (const x of list) {
    const sc = badgeSimilarity(desc, key(x))
    if (sc >= bestScore) {
      best = x
      bestScore = sc
    }
  }
  return best
}

/**
 * Record the user's answer for a badge. Returns { event, confirmations }:
 * "none" (a template already knew it), "pending" (new candidate, or the same
 * run again), "confirmed" (another run agreed), "promoted" (now a template),
 * "conflict" (contradicted a candidate or learned template: it was dropped).
 */
export function recordAnswer(
  mem: Bank,
  desc: Descriptor | null,
  label: string,
  sessionId: string,
  now = Date.now(),
): Learned {
  const parsed = parseBadgeLabel(label)
  if (!desc || !parsed) return { event: 'none', confirmations: 0 }
  const { metal } = parsed

  const own = mem.metals[metal]
  if (own && badgeSimilarity(desc, own.desc) >= MATCH_MIN) return { event: 'none', confirmations: 0 }

  let event: Learned['event'] | null = null
  // A learned template for another metal that claims this badge was wrong.
  const m = identify(mem, desc)
  if (m.confident && m.metal !== metal && mem.metals[m.metal!]!.source === 'learned') {
    delete mem.metals[m.metal!]
    event = 'conflict'
  }

  const p = nearest(mem.pending, desc)
  if (p && p.metal === metal) {
    if (!p.sessions.includes(sessionId)) {
      p.sessions.push(sessionId)
      p.desc = blend(p.desc, desc, 1 / p.sessions.length)
      if (p.sessions.length >= CONFIRM_RUNS) {
        mem.metals[metal] = { desc: p.desc, n: p.sessions.length, source: 'learned' }
        mem.pending = mem.pending.filter((x) => x !== p)
        return { event: 'promoted', confirmations: p.sessions.length }
      }
      return { event: event || 'confirmed', confirmations: p.sessions.length }
    }
    return { event: event || 'pending', confirmations: p.sessions.length }
  }
  if (p) {
    mem.pending = mem.pending.filter((x) => x !== p)
    event = 'conflict'
  }
  mem.pending.push({
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    metal,
    desc: [...desc],
    sessions: [sessionId],
    createdAt: now,
  })
  if (mem.pending.length > PENDING_MAX) mem.pending.shift()
  return { event: event || 'pending', confirmations: 1 }
}

/** The user takes back an answer: unlearn the metal if this badge was learned as it. */
export function forgetLearned(mem: Bank, desc: Descriptor, label: string) {
  const { metal } = parseBadgeLabel(label)!
  const own = mem.metals[metal]
  if (own?.source === 'learned' && badgeSimilarity(desc, own.desc) >= MATCH_MIN) delete mem.metals[metal]
}

/** Confirmations so far for the pending candidate this badge matches (0 if none). */
export function pendingConfirmations(mem: Bank, desc: Descriptor): number {
  return nearest(mem.pending, desc)?.sessions.length ?? 0
}

/**
 * The last day on or before `day` that scores started over: a season's start, or
 * its end while the next one isn't listed yet. '' if none is known.
 */
export function lastReset(seasons: Pick<Season, 'start' | 'end'>[] | null | undefined, day: string): string {
  const days = (seasons || []).flatMap((s) => [serverDay(s.start!), serverDay(s.end!)])
  return days.reduce((last, d) => (d && d <= day && d > last ? d : last), '')
}

/**
 * The World Tour total a read on `day` can't be below, from the latest saved
 * score (or null): fans never go down within a season. Null if
 * there is none, or if it may be last season's, as on the changeover day itself.
 */
export function fansFloor(
  saved: SavedScore | null | undefined,
  seasons: Pick<Season, 'start' | 'end'>[] | null | undefined,
  day: string,
): number | null {
  return saved && saved.day > lastReset(seasons, day) ? saved.value : null
}

/**
 * This run's answer for the badge on screen, or null. A learned badge only goes
 * first if it looks more like it: a wrong one must not outdo the user, but after a
 * promotion the last answer must not outdo a badge the tracker knows.
 */
function answerFor(answers: BadgeAnswer[], badge: BadgeRead, match: BadgeMatch) {
  const best = nearest(answers, badge.desc)
  if (!best) return null
  const { metal } = parseBadgeLabel(best.label)!
  const known = match.confident && match.score > badgeSimilarity(badge.desc, best.desc)
  if (known && (metal !== match.metal || (badge.tier ?? null) !== null)) return null
  // Pictures leave the tier number out, so of the same metal the newest answer counts.
  return answers.findLast(
    (x) => parseBadgeLabel(x.label)!.metal === metal && badgeSimilarity(badge.desc, x.desc) >= PENDING_MATCH,
  )
}

/**
 * Name the badge behind a MODES "X / 24,000" read.
 *   anchor: last saved World Tour total (fans never go down), or null
 *   answers: this run's prompt answers
 */
export function resolveCapRead({
  mem,
  badge,
  value,
  anchor = null,
  answers = [],
}: {
  mem: Bank
  badge: BadgeRead | null
  value: number
  anchor?: number | null
  answers?: BadgeAnswer[]
}): ResolvedRead {
  const match: BadgeMatch = badge?.desc
    ? identify(mem, badge.desc)
    : { metal: null, score: 0, secondMetal: null, secondScore: 0, confident: false, source: 'none' }
  const fail = (why: string): UnnamedRead => ({ total: null, label: null, source: null, match, why })
  if (!badge?.desc) return fail('no badge picture')

  const place = (metal: Metal, tier: number, source: NamedRead['source']): ResolvedRead => {
    const n = badgeNumber(metal, tier)
    if (n === null || n < FANS_CAP_BADGE) return fail(`${metal} ${tier} doesn't need ${FANS_CAP.toLocaleString()}`)
    const total = fansTotalFromReadout(value, FANS_CAP, n)
    if (total === null) return fail('readout out of range')
    if (anchor !== null && total < anchor) {
      return {
        ...fail(`${badgeLabel(n)} would be ${total.toLocaleString()}, below your saved ${anchor.toLocaleString()}`),
        below: { total, saved: anchor, answered: nearest(answers, badge.desc) !== null },
      }
    }
    return { total, label: badgeLabel(n)!, source, match, why: '' }
  }

  const a = answerFor(answers, badge, match)
  if (a) {
    const was = parseBadgeLabel(a.label)!
    // Same badge as answered unless the tier number says otherwise; without a
    // tier read, only while the fans haven't wrapped round (a promotion).
    const tier = badge.tier ?? (value >= a.inRank ? was.tier : null)
    if (tier === null) return fail('tier number unreadable since your answer')
    return place(was.metal, tier, 'answer')
  }
  if (match.confident) {
    if ((badge.tier ?? null) === null) return fail(`looks ${match.metal}, but the tier number is unreadable`)
    return place(match.metal!, badge.tier!, 'template')
  }
  return fail(
    match.metal
      ? `not sure of the metal (${match.metal} ${match.score.toFixed(2)}${match.secondMetal ? `, ${match.secondMetal} ${match.secondScore.toFixed(2)}` : ''})`
      : 'badge not learned yet',
  )
}

/**
 * Season total for a post-match "X / 24,000" read, from the last saved total
 * (the post-match screen shows no badge). The badge is the saved one's, or the
 * next if the fans wrapped round; anything further is too far to guess.
 *
 * Wrapped-round fans mean either a promotion or a saved total that is too high,
 * so the gain has to be believable: `minutes` since a read last agreed with the
 * saved total limits how many matches fit in between (null: not known, say from
 * before this run), and never more than half a badge. Gold 3 -> Gold 2 needs no
 * such check: "/ 24,000" itself proves the promotion.
 *
 * `recent` is false if the saved total is from days ago: any number of badges may
 * have been gained without the app, and nothing on this screen would show it.
 */
export function resolvePostCapRead(
  value: number,
  anchor: number | null | undefined,
  minutes: number | null = null,
  recent = true,
): { total: number; label: string; why: '' } | { total: null; why: string } {
  if (anchor === null || anchor === undefined) return { total: null, why: 'no saved World Tour total to place it from' }
  if (!recent) return { total: null, why: `your saved ${anchor.toLocaleString()} is too old to tell the badge` }
  const a = fansReadoutFromTotal(anchor)
  let n
  if (a.badge >= FANS_CAP_BADGE) n = value >= a.inRank ? a.badge : a.badge + 1
  else if (a.badge === FANS_CAP_BADGE - 1)
    n = FANS_CAP_BADGE // Gold 3 -> Gold 2
  else return { total: null, why: `saved total ${anchor.toLocaleString()} is below Gold 3` }
  const total = fansTotalFromReadout(value, FANS_CAP, n)
  if (total === null) return { total: null, why: 'past Emerald 1' }
  if (total < anchor || total - anchor > FANS_CAP) {
    return { total: null, why: `doesn't fit your saved ${anchor.toLocaleString()}` }
  }
  if (n > a.badge && a.badge >= FANS_CAP_BADGE) {
    const matches = minutes === null ? Infinity : 1 + Math.floor(minutes / MATCH_MINUTES)
    if (total - anchor > Math.min(HALF_BADGE, matches * MATCH_FANS_MAX)) {
      return { total: null, why: `too far above your saved ${anchor.toLocaleString()} to be sure of the badge` }
    }
  }
  return { total, label: badgeLabel(n)!, why: '' }
}

// ── Ranked ────────────────────────────────────────────────────────────────
// Leagues Bronze … Diamond span 10,000 RS in four tiers of 2,500 (Tier 4
// lowest); the MODES panel shows RS within the tier ("189 / 2,499"). With the
// metal (league) and tier from the badge, the total needs no saved score.

export const RANKED_METALS = METALS.slice(0, 5)
const RANKED_LEAGUE = 10000
const RANKED_TIER = 2500

/** Season rank score from the badge, or null if it isn't a ranked badge. */
export function rankedTotalFromBadge(value: number, metal: Metal, tier: number): number | null {
  const league = RANKED_METALS.indexOf(metal)
  if (league < 0 || !(tier >= 1 && tier <= 4) || !(value >= 0 && value < RANKED_TIER)) return null
  return league * RANKED_LEAGUE + (4 - tier) * RANKED_TIER + value
}

/** "Gold 2" for a ranked total. */
export function rankedLabel(total: number): string {
  const league = Math.min(RANKED_METALS.length - 1, Math.floor(total / RANKED_LEAGUE))
  const tier = 4 - Math.min(3, Math.floor((total - league * RANKED_LEAGUE) / RANKED_TIER))
  return `${RANKED_METALS[league]} ${tier}`
}

/**
 * Name the badge behind a ranked read that the saved score couldn't place.
 */
export function resolveRankedRead({
  bank,
  badge,
  value,
  answers = [],
}: {
  bank: Bank
  badge: BadgeRead | null
  value: number
  answers?: BadgeAnswer[]
}): ResolvedRead {
  const match: BadgeMatch = badge?.desc
    ? identify(bank, badge.desc)
    : { metal: null, score: 0, secondMetal: null, secondScore: 0, confident: false, source: 'none' }
  const fail = (why: string): UnnamedRead => ({ total: null, label: null, source: null, match, why })
  if (!badge?.desc) return fail('no badge picture')
  const place = (metal: Metal, tier: number, source: NamedRead['source']): ResolvedRead => {
    const total = rankedTotalFromBadge(value, metal, tier)
    if (total === null) return fail(`${metal} ${tier} isn't a ranked badge`)
    return { total, label: `${metal} ${tier}`, source, match, why: '' }
  }
  const a = answerFor(answers, badge, match)
  if (a) {
    const was = parseBadgeLabel(a.label)!
    // Ranked score goes down as well as up, so without a readable tier the answer
    // only holds for the score it was given for.
    const tier = badge.tier ?? (value === a.inRank ? was.tier : null)
    if (tier === null) return fail('tier number unreadable since your answer')
    return place(was.metal, tier, 'answer')
  }
  if (match.confident) {
    if ((badge.tier ?? null) === null) return fail(`looks ${match.metal}, but the tier number is unreadable`)
    return place(match.metal!, badge.tier!, 'template')
  }
  return fail(
    match.metal
      ? `not sure of the league (${match.metal} ${match.score.toFixed(2)}${match.secondMetal ? `, ${match.secondMetal} ${match.secondScore.toFixed(2)}` : ''})`
      : 'ranked badge not learned yet',
  )
}
