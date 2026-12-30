// World Tour badge reading (web tracker only): the tier number and metal of
// the badge left of the "X / 24,000" panel, and the learning that names it.
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'fs'
import path from 'path'
import { decodePng, sourceOf } from './helpers/png'
import { buildTemplates } from '@/tracker/readerTemplates'
import { readFrame } from '@/tracker/screenReader'
import {
  badgeNumber,
  badgeLabel,
  parseBadgeLabel,
  badgeSimilarity,
  DESCRIPTOR_LEN,
  THUMB_W,
  THUMB_H,
} from '@/tracker/badgeReader'
import {
  emptyMemory,
  loadMemory,
  learnKnown,
  identify,
  recordAnswer,
  resolveCapRead,
  resolvePostCapRead,
  pendingConfirmations,
  CONFIRM_RUNS,
  bankFor,
  rankedTotalFromBadge,
  rankedLabel,
  resolveRankedRead,
} from '@/tracker/badgeMemory'

const TEMPLATES = path.resolve(__dirname, '../../tracker-templates')
const FIXTURES = path.resolve(__dirname, 'fixtures/badges')
const TRACKER_FIXTURES = path.resolve(__dirname, 'fixtures/tracker')

let t
const reads = {}
beforeAll(() => {
  const files = {}
  for (const f of fs.readdirSync(TEMPLATES))
    if (f.endsWith('.pgm')) files[f] = new Uint8Array(fs.readFileSync(path.join(TEMPLATES, f)))
  t = buildTemplates(files)
  for (const name of ['wt_diamond4_6450', 'wt_diamond4_6450_1080']) {
    reads[name] = readFrame(sourceOf(decodePng(fs.readFileSync(path.join(FIXTURES, `${name}.png`)))), t, {
      chromaSafe: true,
    })
  }
  // Diamond 3, "240 / 24,000".
  reads.diamond3 = readFrame(
    sourceOf(decodePng(fs.readFileSync(path.join(TRACKER_FIXTURES, 'cb_tabyellow_240.png')))),
    t,
    { chromaSafe: true },
  )
  // Ranked Gold 2, "189 / 2,499", read without a saved score.
  reads.ranked = readFrame(sourceOf(decodePng(fs.readFileSync(path.join(TRACKER_FIXTURES, 'ranked_189.png')))), t, {
    chromaSafe: true,
  })
})

describe('badge labels', () => {
  it('numbers badges like utils/fans', () => {
    expect(badgeNumber('Bronze', 4)).toBe(1)
    expect(badgeNumber('Gold', 2)).toBe(11)
    expect(badgeNumber('Platinum', 4)).toBe(13)
    expect(badgeNumber('Emerald', 1)).toBe(24)
    expect(badgeNumber('Ruby', 1)).toBe(null)
    expect(badgeLabel(13)).toBe('Platinum 4')
    expect(parseBadgeLabel('Diamond 2')).toEqual({ metal: 'Diamond', tier: 2 })
    expect(parseBadgeLabel('Diamond 5')).toBe(null)
  })
})

describe('reading the badge from a real screen (Diamond 4, 6,450 / 24,000)', () => {
  it('reads the value, leaves the total to the badge, reads tier 4', () => {
    const r = reads.wt_diamond4_6450
    expect(r.mode).toBe('world-tour')
    expect(r.value).toBe(6450)
    expect(r.maxValue).toBe(24000)
    expect(r.total).toBe(null)
    expect(r.needsBadge).toBe(true)
    expect(r.badge.tier).toBe(4)
    expect(r.badge.nextTier).toBe(3)
    expect(r.badge.desc).toHaveLength(DESCRIPTOR_LEN)
    expect(r.badge.thumb.w).toBe(THUMB_W)
    expect(r.badge.thumb.h).toBe(THUMB_H)
  })

  it('shows the tier number in the picture (bright digit in the circle at the bottom centre)', () => {
    const { w, h, data } = reads.wt_diamond4_6450.badge.thumb
    expect(h).toBe(137)
    let bright = 0
    for (let y = Math.round(h * 0.84); y < Math.round(h * 0.96); y++) {
      for (let x = Math.round(w * 0.42); x < Math.round(w * 0.58); x++) {
        const i = (y * w + x) * 4
        if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] > 170) bright++
      }
    }
    expect(bright).toBeGreaterThan(5)
  })

  // Resized from the 1440p shot. The white "24,000" doesn't read at this size
  // (a digit-reader limit, not the badge's), but the badge does.
  it('reads the badge at 1080p too', () => {
    const r = reads.wt_diamond4_6450_1080
    expect(r.badge.tier).toBe(4)
    expect(r.badge.desc).toHaveLength(DESCRIPTOR_LEN)
  })

  it('describes the badge the same way at 1080p and 1440p', () => {
    expect(badgeSimilarity(reads.wt_diamond4_6450.badge.desc, reads.wt_diamond4_6450_1080.badge.desc)).toBeGreaterThan(
      0.95,
    )
  })
})

describe('learning and naming badges', () => {
  const diamond = () => reads.wt_diamond4_6450.badge
  // A clearly different badge: the same picture, shifted towards gold.
  const goldish = () => diamond().desc.map((v, i) => (i % 3 === 2 ? Math.max(0, v - 90) : Math.min(255, v + 20)))

  it('asks when nothing is learned', () => {
    const res = resolveCapRead({ mem: emptyMemory(), badge: diamond(), value: 6450 })
    expect(res.total).toBe(null)
    expect(res.why).toMatch(/not learned/)
  })

  it('promotes an answer given on three different runs, not three times in one', () => {
    const mem = emptyMemory()
    expect(recordAnswer(mem, diamond().desc, 'Diamond 4', 'run1').event).toBe('pending')
    expect(recordAnswer(mem, diamond().desc, 'Diamond 4', 'run1').event).toBe('pending')
    expect(pendingConfirmations(mem, diamond().desc)).toBe(1)
    expect(recordAnswer(mem, diamond().desc, 'Diamond 4', 'run2')).toEqual({ event: 'confirmed', confirmations: 2 })
    expect(identify(mem, diamond().desc).metal).toBe(null)
    expect(recordAnswer(mem, diamond().desc, 'Diamond 3', 'run3')).toEqual({
      event: 'promoted',
      confirmations: CONFIRM_RUNS,
    })
    expect(mem.pending).toHaveLength(0)
    expect(mem.metals.Diamond.source).toBe('learned')
    // Now named without asking, with the tier from the digit.
    const res = resolveCapRead({ mem, badge: diamond(), value: 6450 })
    expect(res).toMatchObject({ total: 282450, label: 'Diamond 4', source: 'template' })
  })

  it('throws a candidate away when answers disagree', () => {
    const mem = emptyMemory()
    recordAnswer(mem, diamond().desc, 'Diamond 4', 'run1')
    recordAnswer(mem, diamond().desc, 'Diamond 4', 'run2')
    expect(recordAnswer(mem, diamond().desc, 'Platinum 4', 'run3')).toEqual({ event: 'conflict', confirmations: 1 })
    expect(mem.pending).toHaveLength(1)
    expect(mem.pending[0].metal).toBe('Platinum')
  })

  it('drops a learned template the user contradicts', () => {
    const mem = emptyMemory()
    for (const run of ['a', 'b', 'c']) recordAnswer(mem, diamond().desc, 'Platinum 4', run)
    expect(mem.metals.Platinum.source).toBe('learned')
    expect(recordAnswer(mem, diamond().desc, 'Diamond 4', 'd').event).toBe('conflict')
    expect(mem.metals.Platinum).toBeUndefined()
  })

  it('learns metals from reads below 24,000 and tells them apart', () => {
    const mem = emptyMemory()
    learnKnown(mem, goldish(), 'Gold')
    expect(identify(mem, diamond().desc).confident).toBe(false) // only Gold known, and it isn't
    learnKnown(mem, diamond().desc, 'Diamond') // (stand-in for a learned one)
    const m = identify(mem, diamond().desc)
    expect(m.metal).toBe('Diamond')
    expect(m.confident).toBe(true)
    expect(identify(mem, goldish()).metal).toBe('Gold')
  })

  it('knows the same metal in a screenshot of another tier (#293)', () => {
    const mem = emptyMemory()
    for (const run of ['a', 'b', 'c']) recordAnswer(mem, diamond().desc, 'Diamond 4', run)
    const { badge, value } = reads.diamond3
    expect(resolveCapRead({ mem, badge, value })).toMatchObject({
      total: 300240,
      label: 'Diamond 3',
      source: 'template',
    })
  })

  it('reuses an answer for the rest of the run', () => {
    const answers = [{ desc: diamond().desc, label: 'Diamond 4', inRank: 6000 }]
    const res = resolveCapRead({ mem: emptyMemory(), badge: diamond(), value: 6450, answers })
    expect(res).toMatchObject({ total: 282450, label: 'Diamond 4', source: 'answer' })
    // Tier unreadable and the fans wrapped round: it's a promotion, so ask.
    const wrapped = resolveCapRead({ mem: emptyMemory(), badge: { ...diamond(), tier: null }, value: 100, answers })
    expect(wrapped.total).toBe(null)
  })

  it('asks instead of saving a total below the saved one', () => {
    const answers = [{ desc: diamond().desc, label: 'Diamond 4', inRank: 0 }]
    const res = resolveCapRead({ mem: emptyMemory(), badge: diamond(), value: 6450, anchor: 300000, answers })
    expect(res.total).toBe(null)
    expect(res.why).toMatch(/below your saved/)
  })

  it('survives a corrupt stored memory', () => {
    expect(loadMemory('{nope')).toEqual(emptyMemory())
    expect(loadMemory({ v: 1, metals: { Ruby: { desc: [] }, Gold: { desc: [1] } }, pending: [null] })).toEqual({
      v: 1,
      metals: { Gold: { desc: [1] } },
      pending: [],
      ranked: { metals: {}, pending: [] },
    })
  })
})

describe('post-match "/ 24,000" reads, placed from the saved total', () => {
  it('stays in the saved badge while the fans go up', () => {
    expect(resolvePostCapRead(7000, 186450)).toMatchObject({ total: 187000, label: 'Platinum 4' })
  })
  it('moves up a badge when the fans wrap round', () => {
    expect(resolvePostCapRead(1000, 202450)).toMatchObject({ total: 205000, label: 'Platinum 3' })
  })
  it('goes from Gold 3 into Gold 2', () => {
    expect(resolvePostCapRead(500, 122000)).toMatchObject({ total: 132500, label: 'Gold 2' })
  })
  it("won't guess from far below, or without a saved total", () => {
    expect(resolvePostCapRead(500, 50000).total).toBe(null)
    expect(resolvePostCapRead(500, null).total).toBe(null)
  })
})

describe('ranked badges (same learning, own templates)', () => {
  const gold = () => reads.ranked.badge

  it('reads the ranked badge too', () => {
    const r = reads.ranked
    expect(r.mode).toBe('ranked')
    expect(r.value).toBe(189)
    expect(r.maxValue).toBe(2499)
    expect(r.total).toBe(null) // no saved score to place it from
    expect(gold().tier).toBe(2)
    expect(gold().desc).toHaveLength(DESCRIPTOR_LEN)
  })

  it('works out the total from league + tier', () => {
    expect(rankedTotalFromBadge(189, 'Gold', 2)).toBe(25189)
    expect(rankedTotalFromBadge(0, 'Bronze', 4)).toBe(0)
    expect(rankedTotalFromBadge(2499, 'Diamond', 1)).toBe(49999)
    expect(rankedTotalFromBadge(10, 'Emerald', 1)).toBe(null) // no Emerald league
    expect(rankedTotalFromBadge(2500, 'Gold', 2)).toBe(null)
    expect(rankedLabel(25189)).toBe('Gold 2')
    expect(rankedLabel(0)).toBe('Bronze 4')
    expect(rankedLabel(49999)).toBe('Diamond 1')
  })

  it('keeps ranked templates apart from World Tour ones', () => {
    const mem = emptyMemory()
    learnKnown(bankFor(mem, 'ranked'), gold().desc, 'Gold')
    expect(mem.metals.Gold).toBeUndefined()
    expect(bankFor(mem, 'ranked').metals.Gold.source).toBe('auto')
    expect(identify(mem, gold().desc).metal).toBe(null)
  })

  it('places a read with no saved score once the league is learned', () => {
    const mem = emptyMemory()
    const bank = bankFor(mem, 'ranked')
    expect(resolveRankedRead({ bank, badge: gold(), value: 189 }).why).toMatch(/not learned/)
    for (const run of ['a', 'b', 'c']) recordAnswer(bank, gold().desc, 'Gold 2', run)
    expect(resolveRankedRead({ bank, badge: gold(), value: 189 })).toMatchObject({
      total: 25189,
      label: 'Gold 2',
      source: 'template',
    })
  })

  it("asks again rather than reuse an answer when the tier can't be read", () => {
    const answers = [{ desc: gold().desc, label: 'Gold 2', inRank: 100 }]
    const bank = emptyMemory().ranked
    expect(resolveRankedRead({ bank, badge: gold(), value: 189, answers }).total).toBe(25189)
    expect(resolveRankedRead({ bank, badge: { ...gold(), tier: null }, value: 189, answers }).total).toBe(null)
  })
})

describe("this run's answer (#251)", () => {
  const desc = (v) => Array.from({ length: 672 }, (_, i) => (i % 7 < 3 ? v : 255 - v))
  const mine = desc(200)
  const memory = (metal, d) => ({ ...emptyMemory(), metals: { [metal]: { desc: d, n: 3, source: 'learned' } } })
  const answer = (label, inRank, d = mine) => ({ desc: d, label, inRank })

  it('settles a badge whose metal is known but whose tier number is unreadable', () => {
    const badge = { desc: mine, tier: null }
    const args = { mem: memory('Platinum', mine), badge }
    expect(resolveCapRead({ ...args, value: 6450 }).why).toMatch(/tier number is unreadable/)
    const answers = [answer('Platinum 4', 6450)]
    expect(resolveCapRead({ ...args, value: 6450, answers })).toMatchObject({ label: 'Platinum 4', source: 'answer' })
    expect(resolveCapRead({ ...args, value: 9000, answers }).label).toBe('Platinum 4')
    // Lower fans mean a promotion: which one isn't known, so ask, and go by the newest answer.
    expect(resolveCapRead({ ...args, value: 100, answers }).total).toBe(null)
    answers.push(answer('Platinum 3', 100))
    expect(resolveCapRead({ ...args, value: 300, answers }).label).toBe('Platinum 3')
  })
  it('goes before a badge learned wrong, but not before a better match', () => {
    const answers = [answer('Platinum 4', 6450)]
    const almost = mine.map((v, i) => (i % 40 === 0 ? 128 : v))
    const wrong = { mem: memory('Silver', almost), badge: { desc: mine, tier: 4 }, value: 6450 }
    expect(resolveCapRead(wrong).total).toBe(null)
    expect(resolveCapRead({ ...wrong, answers }).label).toBe('Platinum 4')
    // Promoted since to a badge that looks much the same and is known.
    const next = { mem: memory('Diamond', almost), badge: { desc: almost, tier: 4 }, value: 50, answers }
    expect(resolveCapRead(next)).toMatchObject({ label: 'Diamond 4', source: 'template' })
  })
  it('in Ranked, holds without a tier number only for the same score', () => {
    const args = { bank: memory('Gold', mine), badge: { desc: mine, tier: null }, answers: [answer('Gold 2', 189)] }
    expect(resolveRankedRead({ ...args, value: 189 }).total).toBe(25189)
    expect(resolveRankedRead({ ...args, value: 400 }).total).toBe(null)
  })
})
