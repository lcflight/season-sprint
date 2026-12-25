package com.lcarthur.seasonsprint.domain

import com.lcarthur.seasonsprint.GameMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** Validates the ported rank logic matches the web/iOS source of truth (worldTourRanks.json). */
class RankTest {
    @Test
    fun unrankedBelowFirstThreshold() {
        val r = computeRank(10)
        assertEquals("Unranked", r.badge)
        assertEquals(0, r.currentFloor)
        assertEquals(25, r.nextTarget)
        assertEquals("Bronze 4", r.nextBadge)
    }

    @Test
    fun exactlyOnThresholdEarnsThatBadge() {
        val r = computeRank(25)
        assertEquals("Bronze 4", r.badge)
        assertEquals(25, r.currentFloor)
        assertEquals(50, r.nextTarget)
        assertEquals("Bronze 3", r.nextBadge)
    }

    @Test
    fun midBandReportsCurrentAndNext() {
        val r = computeRank(820) // between Platinum 3 (800) and Platinum 2 (900)
        assertEquals("Platinum 3", r.badge)
        assertEquals(800, r.currentFloor)
        assertEquals(900, r.nextTarget)
        assertEquals(80, r.toNext)
    }

    @Test
    fun atTopThereIsNoNext() {
        val r = computeRank(2400)
        assertEquals("Emerald 1", r.badge)
        assertNull(r.nextTarget)
        assertEquals(0, r.toNext)
    }

    @Test
    fun negativePointsClampToZero() {
        val r = computeRank(-50)
        assertEquals("Unranked", r.badge)
        assertEquals(0, r.points)
    }

    @Test
    fun progressFractionMidBand() {
        // 850 sits halfway between Platinum 3 (800) and Platinum 2 (900).
        assertEquals(0.5f, computeRank(850).progressFraction, 0.0001f)
    }

    @Test
    fun tierKeyMapsBadgeToColorBucket() {
        assertEquals("gold", tierKey("Gold 2"))
        assertEquals("emerald", tierKey("Emerald 1"))
        assertEquals("unranked", tierKey("Unranked"))
    }

    @Test
    fun rankedStartsAtBronze4Immediately() {
        // Unlike World Tour, Ranked's first threshold is 0 RS, so a placement of 0 is already
        // Bronze 4, not Unranked.
        val r = computeRank(0, rankedThresholds)
        assertEquals("Bronze 4", r.badge)
        assertEquals(0, r.currentFloor)
        assertEquals(2500, r.nextTarget)
    }

    @Test
    fun rankedMidBandReportsCurrentAndNext() {
        val r = computeRank(26_000, rankedThresholds) // between Gold 2 (25000) and Gold 1 (27500)
        assertEquals("Gold 2", r.badge)
        assertEquals(25000, r.currentFloor)
        assertEquals(27500, r.nextTarget)
    }

    @Test
    fun rankedAtTopThereIsNoNext() {
        val r = computeRank(47_500, rankedThresholds)
        assertEquals("Diamond 1", r.badge)
        assertNull(r.nextTarget)
    }

    @Test
    fun thresholdsForPicksTheRightTable() {
        // No season (or the live one) = fans; Season 11 and earlier = win points.
        assertSame(worldTourFansThresholds, thresholdsFor(GameMode.WorldTour))
        assertSame(worldTourFansThresholds, thresholdsFor(GameMode.WorldTour, "Season 12"))
        assertSame(worldTourFansThresholds, thresholdsFor(GameMode.WorldTour, "Season 13"))
        assertSame(worldTourThresholds, thresholdsFor(GameMode.WorldTour, "Season 11"))
        assertSame(rankedThresholds, thresholdsFor(GameMode.Ranked))
        assertSame(rankedThresholds, thresholdsFor(GameMode.Ranked, "Season 11"))
    }

    @Test
    fun fansTotalFromInGameReadout() {
        assertEquals(2_000, fansTotal(0, 4000))
        assertEquals(500, fansTotal(500, 2_000)) // unranked
        assertEquals(14_726, fansTotal(2_726, 8_000)) // Bronze 2: 12,000 + 2,726
        assertEquals(75_053, fansTotal(3_053, 18_000)) // Silver 1: 72,000 + 3,053
        assertEquals(186_450, fansTotal(6_450, 24_000, 13)) // Platinum 4: 180,000 + 6,450
        assertEquals(468_000, fansTotal(24_000, 24_000, 24))
        assertNull(fansTotal(100, 3_000)) // not a badge requirement
        assertNull(fansTotal(100, 26_000, 12)) // past the cap
        assertNull(fansTotal(9_000, 8_000)) // X > Y
    }

    @Test
    fun cappedReadoutNeedsTheBadge() {
        assertNull(fansTotal(6_450, 24_000)) // Gold 2 … Emerald 1 all show / 24,000
        assertNull(fansTotal(6_450, 24_000, 10)) // Gold 3 needs 22,000
        assertEquals(138_450, fansTotal(6_450, 24_000, 11)) // Gold 2
        assertNull(fansTotal(100, 8_000, 4)) // badge disagrees with Y
        assertEquals((11..24).toList(), fansBadgesFor(24_000))
        assertEquals(listOf(3), fansBadgesFor(8_000))
    }

    @Test
    fun requirementCapsAtGold2() {
        assertEquals(22_000, fansRequired(10)) // Gold 3
        assertEquals(24_000, fansRequired(11)) // Gold 2
        assertEquals(24_000, fansRequired(24)) // Emerald 1
        assertEquals(156_000, fansToEnter(12)) // Gold 1
        assertEquals(180_000, fansToEnter(13)) // Platinum 4
        assertEquals(444_000, fansToEnter(24)) // Emerald 1
    }

    @Test
    fun fansTableMatchesFormula() {
        assertEquals(FANS_BADGES, worldTourFansThresholds.size)
        worldTourFansThresholds.forEachIndexed { i, t ->
            assertEquals(fansToEnter(i + 1), t.points)
            if (i > 0) assertEquals(fansRequired(i), t.points - worldTourFansThresholds[i - 1].points)
        }
        assertEquals(worldTourThresholds.map { it.badge }, worldTourFansThresholds.map { it.badge })
    }

    @Test
    fun legacyGoalMovesToSameBadge() {
        assertEquals(444_000, fansGoalFromLegacy(2400)) // Emerald 1
        assertEquals(180_000, fansGoalFromLegacy(700)) // Platinum 4
        assertEquals(396_000, fansGoalFromLegacy(2000)) // Emerald 3 (badge 22), not Bronze 3
        assertNull(fansGoalFromLegacy(1234)) // custom goal
    }

    @Test
    fun firstFansTableGoalMovesToSameBadge() {
        assertEquals(444_000, fansGoalFromFirstFansTable(552_000)) // Emerald 1
        assertEquals(6_000, fansGoalFromFirstFansTable(2_000)) // Bronze 3
        assertEquals(90_000, fansGoalFromFirstFansTable(72_000)) // Gold 4
        assertNull(fansGoalFromFirstFansTable(1234)) // custom goal
    }

    @Test
    fun uncappedFansTableGoalMovesToSameBadge() {
        assertEquals(444_000, fansGoalFromUncappedFansTable(598_000)) // Emerald 1
        assertEquals(180_000, fansGoalFromUncappedFansTable(180_000)) // Platinum 4
        assertEquals(156_000, fansGoalFromUncappedFansTable(154_000)) // Gold 1
        assertNull(fansGoalFromUncappedFansTable(1234)) // custom goal
    }

    @Test
    fun zeroBasedFansTableGoalMovesToSameBadge() {
        assertEquals(2_000, fansGoalFromZeroBasedFansTable(0)) // Bronze 4
        assertEquals(180_000, fansGoalFromZeroBasedFansTable(178_000)) // Platinum 4
        assertEquals(444_000, fansGoalFromZeroBasedFansTable(442_000)) // Emerald 1
        assertNull(fansGoalFromZeroBasedFansTable(1234)) // custom goal
    }
}
