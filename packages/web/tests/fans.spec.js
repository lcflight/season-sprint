import { describe, it, expect } from 'vitest'
import {
  fansTotalFromReadout,
  fansReadoutFromTotal,
  fansToEnter,
  fansRequired,
  fansBadgesFor,
  legacyFansToEnter,
  uncappedFansToEnter,
  zeroBasedFansToEnter,
  fansBadgeName,
  FANS_BADGE_NAMES,
  FANS_CAP_BADGE,
} from '@/utils/fans'

describe('fans math', () => {
  it('requirement grows by 2,000 per badge, from 4,000, capped at 24,000 from Gold 2', () => {
    expect(fansRequired(1)).toBe(4000) // Bronze 4
    expect(fansRequired(3)).toBe(8000) // Bronze 2, as in game
    expect(fansRequired(8)).toBe(18000) // Silver 1, as in game
    expect(fansRequired(10)).toBe(22000) // Gold 3
    expect(fansRequired(11)).toBe(24000) // Gold 2
    expect(fansRequired(12)).toBe(24000) // Gold 1, as in game
    expect(fansRequired(13)).toBe(24000) // Platinum 4, as in game
    expect(fansRequired(23)).toBe(24000) // Emerald 2
    expect(fansRequired(24)).toBe(444000) // Emerald 1: finished, as in game
    expect(FANS_BADGE_NAMES[FANS_CAP_BADGE - 1]).toBe('Gold 2')
  })

  it('season total to enter a badge', () => {
    // The wiki's "Total Fans" column.
    expect(fansToEnter(0)).toBe(0) // unranked
    expect(fansToEnter(1)).toBe(2000) // Bronze 4
    expect(fansToEnter(2)).toBe(6000) // Bronze 3
    expect(fansToEnter(5)).toBe(30000) // Silver 4
    expect(fansToEnter(9)).toBe(90000) // Gold 4
    expect(fansToEnter(11)).toBe(132000) // Gold 2
    expect(fansToEnter(12)).toBe(156000) // Gold 1
    expect(fansToEnter(13)).toBe(180000) // Platinum 4
    expect(fansToEnter(24)).toBe(444000) // Emerald 1
  })

  it('names every badge', () => {
    expect(FANS_BADGE_NAMES).toHaveLength(24)
    expect(FANS_BADGE_NAMES[0]).toBe('Bronze 4')
    expect(FANS_BADGE_NAMES[12]).toBe('Platinum 4')
    expect(FANS_BADGE_NAMES[23]).toBe('Emerald 1')
    expect(fansBadgeName(0)).toBe('Unranked')
    expect(fansBadgeName(24)).toBe('Emerald 1')
  })

  it('lists the badges a requirement can mean', () => {
    expect(fansBadgesFor(2000)).toEqual([0]) // unranked
    expect(fansBadgesFor(8000)).toEqual([3])
    expect(fansBadgesFor(22000)).toEqual([10])
    expect(fansBadgesFor(24000)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23])
    expect(fansBadgesFor(444000)).toEqual([24])
    expect(fansBadgesFor(26000)).toEqual([])
    expect(fansBadgesFor(3000)).toEqual([])
  })

  it('turns the in-game "X / Y" into a season total', () => {
    expect(fansTotalFromReadout(0, 4000)).toBe(2000)
    expect(fansTotalFromReadout(500, 2000)).toBe(500) // unranked
    expect(fansTotalFromReadout(2726, 8000)).toBe(14726) // Bronze 2: 12,000 + 2,726
    expect(fansTotalFromReadout(3053, 18000)).toBe(75053) // Silver 1: 72,000 + 3,053
    expect(fansTotalFromReadout(6450, 24000, 13)).toBe(186450) // Platinum 4: 180,000 + 6,450
    expect(fansTotalFromReadout(24000, 24000, 23)).toBe(444000) // Emerald 2 filled
    expect(fansTotalFromReadout(444000, 444000)).toBe(444000) // Emerald 1, finished
    expect(fansTotalFromReadout(443999, 444000)).toBe(null)
    expect(fansTotalFromReadout(100, 24000, 24)).toBe(null) // nothing past Emerald 1
  })

  it('needs the badge at "/ 24,000"', () => {
    expect(fansTotalFromReadout(6450, 24000)).toBe(null)
    expect(fansTotalFromReadout(6450, 24000, 10)).toBe(null) // Gold 3 needs 22,000
    expect(fansTotalFromReadout(6450, 24000, 11)).toBe(138450) // Gold 2
    expect(fansTotalFromReadout(6450, 24000, '11')).toBe(138450)
    expect(fansTotalFromReadout(100, 8000, 4)).toBe(null) // badge disagrees with Y
    expect(fansTotalFromReadout(100, 8000, 3)).toBe(12100)
  })

  it('rejects readouts that are not a real badge', () => {
    expect(fansTotalFromReadout(100, 3000)).toBe(null) // not a multiple of 2,000
    expect(fansTotalFromReadout(100, 26000, 12)).toBe(null) // past the cap
    expect(fansTotalFromReadout(100, 0)).toBe(null)
    expect(fansTotalFromReadout(9000, 8000)).toBe(null) // X > Y
    expect(fansTotalFromReadout(-1, 4000)).toBe(null)
    expect(fansTotalFromReadout(1.5, 4000)).toBe(null)
  })

  it('round-trips through the readout', () => {
    for (const total of [
      0, 1999, 2000, 5999, 6000, 14726, 75053, 131999, 132000, 155999, 156000, 186450, 443999, 444000,
    ]) {
      const { inRank, required, badge } = fansReadoutFromTotal(total)
      expect(fansTotalFromReadout(inRank, required, badge)).toBe(total)
    }
    expect(fansReadoutFromTotal(444000)).toEqual({ inRank: 444000, required: 444000, badge: 24 })
    expect(fansReadoutFromTotal(500)).toEqual({ inRank: 500, required: 2000, badge: 0 })
    expect(fansReadoutFromTotal(75053)).toEqual({ inRank: 3053, required: 18000, badge: 8 })
    expect(fansReadoutFromTotal(186450)).toEqual({ inRank: 6450, required: 24000, badge: 13 })
  })

  it('keeps the older tables for moving old goals', () => {
    expect(legacyFansToEnter(2)).toBe(2000)
    expect(legacyFansToEnter(24)).toBe(552000)
    expect(zeroBasedFansToEnter(1)).toBe(0)
    expect(zeroBasedFansToEnter(24)).toBe(442000)
    expect(uncappedFansToEnter(12)).toBe(154000)
    expect(uncappedFansToEnter(13)).toBe(180000)
    expect(uncappedFansToEnter(24)).toBe(598000)
  })
})
