import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import vectors from '@/data/domainVectors.json'
import thresholds from '@/data/worldTourRanks.json'
import { useRankInfo } from '@/composables/useRankInfo'
import { requiredPerDayFromBaseline, MS_PER_DAY } from '@/utils/chart'

/** Known answers for the World Tour rank and pace maths. */

describe('rank math golden vectors (web useRankInfo)', () => {
  it('has vectors to check', () => {
    expect(vectors.rank.length).toBeGreaterThan(0)
  })

  for (const v of vectors.rank) {
    it(`points=${v.points} → ${v.badge}`, () => {
      const { rankInfo, toNext, progressPct } = useRankInfo(ref(v.points), ref(thresholds))
      expect(rankInfo.value.badge).toBe(v.badge)
      expect(rankInfo.value.currentFloor).toBe(v.currentFloor)
      expect(rankInfo.value.nextTarget).toBe(v.nextTarget)
      expect(rankInfo.value.nextBadge).toBe(v.nextBadge)
      expect(toNext.value).toBe(v.toNext)
      // web reports 0..100; the canonical fraction is 0..1
      expect(progressPct.value / 100).toBeCloseTo(v.progressFraction, 6)
    })
  }
})

describe('required-per-day math golden vectors (web chart.js)', () => {
  it('has vectors to check', () => {
    expect(vectors.requiredPerDay.length).toBeGreaterThan(0)
  })

  for (const v of vectors.requiredPerDay) {
    it(`goal=${v.goal} baseline=${v.baselineY} over ${v.days}d → ${v.expected}/day`, () => {
      const endMs = v.days * MS_PER_DAY // baselineMs = 0
      expect(requiredPerDayFromBaseline(v.goal, v.baselineY, 0, endMs)).toBeCloseTo(
        v.expected,
        6
      )
    })
  }
})
