// What the tracker does with a reading, asked directly: see tracker/decision.ts. How it
// carries that out is in the trackerSaving, trackerNotice and other tracker specs.
import { describe, expect, it } from 'vitest'
import { COOLDOWN_MS, LEARN_EVERY_MS, POST_REST_MS, decide, nothingSeen } from '@/tracker/decision'
import { emptyMemory } from '@/tracker/badgeMemory'

const GOLD = Array(672).fill(200)
const PLAT = Array(672).fill(120)
const SEASONS = [
  { start: '2026-07-09T00:00:00.000Z', end: '2026-10-20T00:00:00.000Z' },
  { start: '2026-10-20T00:00:00.000Z', end: '2027-02-04T00:00:00.000Z' },
]
const TODAY = '2026-12-26'
const saved = (value, day = TODAY) => ({ 'world-tour': { day, value } })
const known = (more = {}) => ({
  now: 1_000_000,
  today: TODAY,
  ready: true,
  checking: false,
  saved: {},
  worldTourAnchor: more.saved?.['world-tour']?.value ?? null,
  confirmedAt: null,
  seasons: SEASONS,
  seasonReset: '2026-10-20',
  memory: emptyMemory(),
  answers: [],
  skipped: [],
  learnedAt: {},
  question: null,
  seen: nothingSeen(),
  ...more,
})
const knowing = (metals) => {
  const learn = (bank) =>
    Object.fromEntries(Object.entries(bank).map(([metal, desc]) => [metal, { desc, n: 3, source: 'learned' }]))
  const { ranked = {}, ...worldTour } = metals
  return { ...emptyMemory(), metals: learn(worldTour), ranked: { metals: learn(ranked), pending: [] } }
}

const reading = (more) => ({ tier: null, total: null, needsBadge: false, badge: null, verdict: 'read', ...more })
const worldTour = (more) => reading({ header: 'world_tour', mode: 'world-tour', ...more })
/** "9,000 / 22,000": Gold 3, 119,000 fans. */
const low = (screen = 'modes', value = 9000, more = {}) =>
  worldTour({ screen, value, maxValue: 22000, total: 110000 + value, ...more })
/** "X / 24,000" on the MODES tab, and after a match. */
const cap = (value, desc = GOLD, tier = 2) =>
  worldTour({ screen: 'modes', value, maxValue: 24000, needsBadge: true, badge: { tier, desc } })
const post = (value) => worldTour({ screen: 'post', value, maxValue: 24000, needsBadge: true })
const ranked = (value, more = {}) =>
  reading({
    screen: 'modes',
    header: 'ranked',
    mode: 'ranked',
    value,
    maxValue: 2499,
    badge: { tier: 2, desc: GOLD },
    ...more,
  })
const blank = reading({ screen: '', header: null, mode: null, value: null, maxValue: null })

/** The same reading so many times in a row; the last answer. */
function read(r, times, k = known()) {
  let answer = { seen: k.seen }
  for (let i = 0; i < times; i++) answer = decide(r, { ...k, seen: answer.seen })
  return answer
}
const frozen = (x) => {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) Object.values(Object.freeze(x)).forEach(frozen)
  return x
}

it('changes nothing it is given', () => {
  const k = known({ memory: knowing({ Gold: GOLD }), saved: saved(119000) })
  for (const r of [
    low(),
    low('post'),
    cap(500),
    post(500),
    ranked(189),
    ranked(189, { total: 25189, tier: 2 }),
    blank,
  ]) {
    expect(() => read(frozen(r), 4, frozen(k))).not.toThrow()
  }
})

describe('a total', () => {
  it('is saved after two reads of the MODES tab, or three after a match', () => {
    expect(read(low(), 1)).toMatchObject({ act: 'wait', why: 'not confirmed yet' })
    expect(read(low(), 2)).toMatchObject({ act: 'save', total: 119000 })
    expect(read(low('post'), 2).act).toBe('wait')
    expect(read(low('post'), 3)).toMatchObject({ act: 'save', total: 119000 })
  })
  it('has to be the same in a row', () => {
    const { seen } = read(low(), 1)
    for (const other of [low('modes', 9500), low('post'), blank]) {
      const after = decide(other, known({ seen }))
      expect(decide(low(), known({ seen: after.seen })).act).toBe('wait')
    }
  })
  it('is not saved again', () => {
    expect(read(low(), 2, known({ saved: saved(119000) })).act).toBe('same')
  })
  it('waits for the saved scores', () => {
    const early = read(low(), 5, known({ ready: false }))
    expect(early.act).toBe('wait')
    expect(read(low(), 1, known({ seen: early.seen })).act).toBe('wait') // starts counting now
  })
  it('is left alone for a while once confirmed, but another one is not', () => {
    for (const [screen, rest, times] of [
      ['modes', COOLDOWN_MS, 2],
      ['post', POST_REST_MS, 3],
    ]) {
      const k = known()
      const { seen } = read(low(screen), times, k)
      expect(read(low(screen), 5, { ...k, seen, now: k.now + rest - 1 }).act).toBe('ignore')
      expect(read(low(screen), times, { ...k, seen, now: k.now + rest }).act).toBe('save')
      expect(read(low(screen, 9500), times, { ...k, seen, now: k.now + 1 }).act).toBe('save')
    }
  })
  it('below the saved one is told, once the saved one has been checked', () => {
    const k = known({ saved: saved(120000) })
    expect(read(low(), 2, { ...k, checking: true })).toMatchObject({ act: 'wait', recheck: true })
    expect(read(low(), 2, k)).toMatchObject({
      act: 'tell',
      recheck: true,
      notice: { kind: 'below', total: 119000, saved: 120000, badge: 'Gold 3', answered: false },
    })
  })
  it('may be lower than a score from last season, or on the day it changed', () => {
    expect(read(low(), 2, known({ saved: saved(400000, '2026-10-19') })).act).toBe('save')
    expect(read(low(), 2, known({ saved: saved(400000, '2026-10-20') })).act).toBe('save')
    expect(read(low(), 2, known({ saved: saved(400000, '2026-10-21') })).act).toBe('tell')
  })
  it('may go down in ranked', () => {
    const k = known({ saved: { ranked: { day: TODAY, value: 26000 } } })
    expect(read(ranked(189, { total: 25189, tier: 2 }), 2, k).act).toBe('save')
  })
})

describe('"X / 24,000" on the MODES tab', () => {
  it('asks which badge it is, once it was read twice', () => {
    expect(read(cap(500), 1)).toMatchObject({ act: 'wait', total: null })
    expect(read(cap(500), 2)).toMatchObject({ act: 'ask', why: 'badge not learned yet', again: false })
    expect(read(cap(500), 2, known({ ready: false })).act).toBe('wait')
  })
  it('asks once, but again when the score has changed', () => {
    const k = known({ question: cap(500) })
    expect(read(cap(500), 2, k)).toMatchObject({ act: 'wait', why: 'already asked' })
    expect(read(cap(900), 2, k)).toMatchObject({ act: 'ask', again: true })
    expect(read(cap(500, PLAT, 4), 2, k)).toMatchObject({ act: 'ask', again: false })
  })
  it('does not ask about a badge the user skipped', () => {
    const k = known({ skipped: [{ mode: 'world-tour', desc: GOLD }] })
    expect(read(cap(500), 2, k).act).toBe('ignore')
    expect(read(ranked(189), 2, k).act).toBe('ask')
  })
  it('saves the score of a badge it recognises, and closes the question', () => {
    const k = known({ memory: knowing({ Gold: GOLD }), question: cap(500) })
    expect(read(cap(500), 1, k)).toMatchObject({ act: 'wait', settles: false, share: { label: 'Gold 2' } })
    expect(read(cap(500), 2, k)).toMatchObject({ act: 'save', total: 132500, settles: true })
  })
  it('goes by the answer of this run', () => {
    const answers = [{ mode: 'world-tour', desc: GOLD, label: 'Gold 2', inRank: 500 }]
    expect(read(cap(500), 2, known({ answers }))).toMatchObject({ act: 'save', total: 132500, share: null })
  })
  it('saves right after the question was answered, although it was just confirmed', () => {
    const k = known({ memory: knowing({ Gold: GOLD }) })
    const { seen } = read(cap(500), 2, k)
    expect(read(cap(500), 2, { ...k, seen }).act).toBe('ignore')
    expect(read(cap(500), 2, { ...k, seen, question: cap(500) }).act).toBe('save')
  })
  it('below the saved total: tells if naming the badge cannot explain it, and asks if it can', () => {
    const memory = knowing({ Gold: GOLD })
    const below = (value, more) => read(cap(500), 2, known({ memory, saved: saved(value), ...more }))
    expect(below(132500 + 12000)).toMatchObject({
      act: 'tell',
      settles: true,
      notice: { kind: 'below', total: 132500 },
    })
    expect(below(132500 + 12001).act).toBe('ask')
    expect(below(200000, { checking: true })).toMatchObject({ act: 'wait', recheck: true })
    expect(below(200000, { skipped: [{ mode: 'world-tour', desc: GOLD }] }).act).toBe('tell')
    const answers = [{ mode: 'world-tour', desc: GOLD, label: 'Gold 2', inRank: 500 }]
    expect(below(200000, { answers, memory: emptyMemory() })).toMatchObject({ act: 'tell', notice: { answered: true } })
  })
})

describe('"X / 24,000" after a match', () => {
  it('is placed from the saved total', () => {
    expect(read(post(900), 3, known({ saved: saved(132500) }))).toMatchObject({ act: 'save', total: 132900 })
  })
  it('sends the user to the MODES tab if that is too old, and lets the next read there be saved', () => {
    const memory = knowing({ Gold: GOLD })
    const { seen } = read(cap(500), 2, known({ memory }))
    const k = known({ memory, seen, saved: saved(132500, '2026-12-24') })
    expect(read(post(900), 2, k)).toMatchObject({ act: 'wait', recheck: true })
    expect(read(post(900), 3, { ...k, checking: true }).act).toBe('wait')
    const told = read(post(900), 3, k)
    expect(told).toMatchObject({ act: 'tell', notice: { kind: 'post', value: 900, saved: 132500 } })
    expect(read(cap(500), 2, { ...k, seen: told.seen }).act).toBe('same')
  })
  it('trusts yesterday, and an older total that a read agreed with', () => {
    expect(read(post(900), 3, known({ saved: saved(132500, '2026-12-25') })).act).toBe('save')
    expect(read(post(900), 3, known({ saved: saved(132500, '2026-12-24'), confirmedAt: 1 })).act).toBe('save')
  })
})

describe('ranked', () => {
  it('looks at the saved score again when it cannot place a read, and asks', () => {
    expect(read(ranked(189), 2)).toMatchObject({ act: 'ask', recheck: true })
    expect(read(ranked(3000, { maxValue: 4998 }), 2)).toMatchObject({ act: 'ignore', recheck: true })
  })
  it('saves the score of a league it recognises, apart from World Tour metals', () => {
    const memory = knowing({ ranked: { Gold: GOLD } })
    expect(read(ranked(189), 2, known({ memory }))).toMatchObject({ act: 'save', total: 25189 })
    expect(read(ranked(189), 2, known({ memory: knowing({ Gold: GOLD }) })).act).toBe('ask')
  })
  it('starts over when the season changed, and World Tour does not', () => {
    const k = known({ seasonReset: '2026-07-09' })
    expect(read(ranked(189, { total: 25189, tier: 2 }), 2, k)).toMatchObject({ act: 'new-season', seen: k.seen })
    expect(read(low(), 2, k).act).toBe('save')
  })
})

describe('learning a badge from a read that names it', () => {
  const badge = { tier: 3, desc: GOLD }
  it('World Tour below 24,000, and ranked when the tiers agree', () => {
    expect(read(low('modes', 9000, { badge }), 1).teach).toEqual({ metal: 'Gold', label: 'Gold 3' })
    expect(read(ranked(189, { total: 25189, tier: 2 }), 1).teach).toEqual({ metal: 'Gold', label: 'Gold 2' })
    expect(read(ranked(189, { total: 25189, tier: null }), 1).teach).toBeUndefined()
  })
  it('not from an unranked badge, or too often', () => {
    const unranked = worldTour({ screen: 'modes', value: 500, maxValue: 2000, total: 500, badge })
    expect(read(unranked, 1).teach).toBeUndefined()
    const k = known({ learnedAt: { 'world-tour': known().now - LEARN_EVERY_MS + 1 } })
    expect(read(low('modes', 9000, { badge }), 1, k).teach).toBeUndefined()
    expect(read(low('modes', 9000, { badge }), 1, { ...k, now: k.now + 1 }).teach).toBeDefined()
  })
})
