import Foundation

/// A rank threshold: reach `points` to earn `badge`.
struct Threshold: Sendable, Equatable {
    let badge: String
    let points: Int
}

/// The rank/RS threshold table for a mode in a season (a `/seasons` name like "Season 12").
/// World Tour switched from win points to fans in Season 12; nil or an unknown name means
/// the live season, which is always a fans season now.
func thresholds(for mode: GameMode, seasonKey: String? = nil) -> [Threshold] {
    switch mode {
    case .worldTour: return usesFans(seasonKey: seasonKey) ? worldTourFansThresholds : worldTourThresholds
    case .ranked: return rankedThresholds
    }
}

// MARK: Fans (World Tour, Season 12+). Ported from packages/web/src/utils/fans.js.
//
// The game shows "X / Y": fans since entering the current badge / fans that badge needs.
// Badge n (Bronze 4 = 1 … Emerald 1 = 24) needs 2,000·(n+1) (Bronze 2 = 8,000, Silver 1 =
// 18,000 in game) until that reaches 24,000 at Gold 2; every badge from Gold 2 to
// Emerald 2 needs 24,000. Emerald 1 is the end: it shows the total, 444,000 / 444,000. Below Gold 2, Y identifies the badge; at "/ 24,000" the badge must be picked.
// Bronze 4 itself takes 2,000, so a season starts unranked: badge 0 here, "X / 2,000".
// Records store the season total: fansToEnter(n) + X.

let firstFansSeason = 12
let fansStep = 2000
let fansBadges = 24
/// The most a badge ever needs, and the first badge that needs it (Gold 2).
let fansCap = 24000
let fansCapBadge = fansCap / fansStep - 1

/// "Season 12" -> 12; nil for names without a trailing number.
func seasonNumber(_ name: String?) -> Int? {
    guard let name, let match = name.range(of: #"\d+\s*$"#, options: .regularExpression) else { return nil }
    return Int(name[match].trimmingCharacters(in: .whitespaces))
}

/// Whether World Tour counts fans in this season. nil/unknown = the live season = fans.
func usesFans(seasonKey: String?) -> Bool {
    guard let n = seasonNumber(seasonKey) else { return true }
    return n >= firstFansSeason
}

/// Fans badge n (1-based; 0 = unranked) needs to progress.
func fansRequired(_ n: Int) -> Int {
    n == fansBadges ? fansToEnter(n) : min(fansStep * (n + 1), fansCap)
}

/// Season-total fans at the moment you enter badge n (1-based; 0 = unranked).
func fansToEnter(_ n: Int) -> Int {
    if n <= fansCapBadge { return fansStep / 2 * n * (n + 1) }
    return fansToEnter(fansCapBadge) + fansCap * (n - fansCapBadge)
}

/// Where the third fans table (Dec 2026) put badge n: it left out the 2,000 fans Bronze 4
/// takes. Only used to move goals saved on it.
func zeroBasedFansToEnter(_ n: Int) -> Int { fansToEnter(n) - fansStep }

/// Where the second fans table (Oct–Dec 2026) put badge n: it kept adding 2,000 per badge
/// past Gold 2. Only used to move goals saved on it.
func uncappedFansToEnter(_ n: Int) -> Int { fansStep / 2 * (n - 1) * (n + 2) }

/// Where the first fans table (before Oct 2026's fix) put badge n: every badge one
/// requirement too low. Only used to move goals saved on it.
func legacyFansToEnter(_ n: Int) -> Int { fansStep / 2 * n * (n - 1) }

/// The badges (1-based; 0 = unranked) whose requirement is `required`: one below the cap, 13 at it.
func fansBadges(forRequired required: Int) -> [Int] {
    guard required > 0, required % fansStep == 0 else { return [] }
    if required == fansCap { return Array(fansCapBadge..<fansBadges) }
    if required == fansToEnter(fansBadges) { return [fansBadges] }
    let n = required / fansStep - 1
    return n >= 0 && n < fansCapBadge ? [n] : []
}

/// Season-total fans from the in-game "X / Y" readout, or nil if it isn't a real badge.
/// At "/ 24,000" pass the badge (1-based); without it the readout is ambiguous (nil).
func fansTotal(inRank: Int, required: Int, badge: Int? = nil) -> Int? {
    guard inRank >= 0, inRank <= required else { return nil }
    let options = fansBadges(forRequired: required)
    let n: Int
    if let badge {
        guard options.contains(badge) else { return nil }
        n = badge
    } else {
        guard options.count == 1 else { return nil }
        n = options[0]
    }
    // Finished: "444,000 / 444,000" is already the season total.
    if n == fansBadges { return inRank == required ? inRank : nil }
    return fansToEnter(n) + inRank
}

/// Derived rank state for a given points total against a threshold table.
/// Ported from packages/web/src/composables/useRankInfo.js.
struct RankInfo: Sendable, Equatable {
    let badge: String
    let currentFloor: Int
    let nextTarget: Int?
    let nextBadge: String?
    let points: Int

    /// Points remaining to reach the next rank (0 if already at the top).
    var toNext: Int {
        guard let nextTarget else { return 0 }
        return max(0, nextTarget - points)
    }

    /// Progress through the current band, 0...1 (floor -> next target).
    var progressFraction: Double {
        let floor = Double(currentFloor)
        let ceil = Double(nextTarget ?? currentFloor)
        let span = max(1, ceil - floor)
        let clamped = min(ceil, max(floor, Double(points)))
        return (clamped - floor) / span
    }
}

/// Walk an ascending threshold table; current badge is the highest threshold <= points.
/// Mirrors the loop in useRankInfo.js exactly.
func computeRank(points: Int, thresholds: [Threshold]) -> RankInfo {
    let wp = max(0, points)
    var prevBadge = "Unranked"
    var prevPoints = 0
    for t in thresholds {
        if wp < t.points {
            return RankInfo(
                badge: prevBadge,
                currentFloor: prevPoints,
                nextTarget: t.points,
                nextBadge: t.badge,
                points: wp
            )
        }
        prevBadge = t.badge
        prevPoints = t.points
    }
    return RankInfo(
        badge: prevBadge,
        currentFloor: prevPoints,
        nextTarget: nil,
        nextBadge: nil,
        points: wp
    )
}

/// A World Tour goal saved on the old win-points scale, moved to the same badge's fans
/// threshold; nil if `goal` isn't an old badge threshold (a custom goal). Callers run it
/// once, keyed on a saved scale marker: the number alone is ambiguous (2,000 is Emerald 3
/// in points but Bronze 3 in fans).
func fansGoal(fromLegacy goal: Int) -> Int? {
    guard let old = worldTourThresholds.first(where: { $0.points == goal }) else { return nil }
    return worldTourFansThresholds.first(where: { $0.badge == old.badge })?.points
}

/// A World Tour goal saved on the first fans table, moved to the same badge on the current
/// one; nil if `goal` isn't one of its badge thresholds (a custom goal).
func fansGoal(fromFirstFansTable goal: Int) -> Int? {
    guard let i = (1...fansBadges).first(where: { legacyFansToEnter($0) == goal }) else { return nil }
    return worldTourFansThresholds[i - 1].points
}

/// A World Tour goal saved on the second (uncapped) fans table, moved to the same badge on
/// the current one; nil if `goal` isn't one of its badge thresholds (a custom goal).
func fansGoal(fromUncappedFansTable goal: Int) -> Int? {
    guard let i = (1...fansBadges).first(where: { uncappedFansToEnter($0) == goal }) else { return nil }
    return worldTourFansThresholds[i - 1].points
}

/// A World Tour goal saved on the third fans table (Bronze 4 at 0), moved to the same badge
/// on the current one; nil if `goal` isn't one of its badge thresholds (a custom goal).
func fansGoal(fromZeroBasedFansTable goal: Int) -> Int? {
    guard let i = (1...fansBadges).first(where: { zeroBasedFansToEnter($0) == goal }) else { return nil }
    return worldTourFansThresholds[i - 1].points
}

/// World Tour rank thresholds for Season 11 and earlier (win points), verbatim from
/// packages/web/src/data/worldTourRanks.json.
let worldTourThresholds: [Threshold] = [
    Threshold(badge: "Bronze 4", points: 25),
    Threshold(badge: "Bronze 3", points: 50),
    Threshold(badge: "Bronze 2", points: 75),
    Threshold(badge: "Bronze 1", points: 100),
    Threshold(badge: "Silver 4", points: 150),
    Threshold(badge: "Silver 3", points: 200),
    Threshold(badge: "Silver 2", points: 250),
    Threshold(badge: "Silver 1", points: 300),
    Threshold(badge: "Gold 4", points: 375),
    Threshold(badge: "Gold 3", points: 450),
    Threshold(badge: "Gold 2", points: 525),
    Threshold(badge: "Gold 1", points: 600),
    Threshold(badge: "Platinum 4", points: 700),
    Threshold(badge: "Platinum 3", points: 800),
    Threshold(badge: "Platinum 2", points: 900),
    Threshold(badge: "Platinum 1", points: 1000),
    Threshold(badge: "Diamond 4", points: 1150),
    Threshold(badge: "Diamond 3", points: 1300),
    Threshold(badge: "Diamond 2", points: 1450),
    Threshold(badge: "Diamond 1", points: 1600),
    Threshold(badge: "Emerald 4", points: 1800),
    Threshold(badge: "Emerald 3", points: 2000),
    Threshold(badge: "Emerald 2", points: 2200),
    Threshold(badge: "Emerald 1", points: 2400),
]

/// World Tour fans thresholds for Season 12 onward (season total to enter each badge),
/// verbatim from packages/web/src/data/worldTourRanksBySeason.json ("Season 12").
let worldTourFansThresholds: [Threshold] = [
    Threshold(badge: "Bronze 4", points: 2000),
    Threshold(badge: "Bronze 3", points: 6000),
    Threshold(badge: "Bronze 2", points: 12000),
    Threshold(badge: "Bronze 1", points: 20000),
    Threshold(badge: "Silver 4", points: 30000),
    Threshold(badge: "Silver 3", points: 42000),
    Threshold(badge: "Silver 2", points: 56000),
    Threshold(badge: "Silver 1", points: 72000),
    Threshold(badge: "Gold 4", points: 90000),
    Threshold(badge: "Gold 3", points: 110000),
    Threshold(badge: "Gold 2", points: 132000),
    Threshold(badge: "Gold 1", points: 156000),
    Threshold(badge: "Platinum 4", points: 180000),
    Threshold(badge: "Platinum 3", points: 204000),
    Threshold(badge: "Platinum 2", points: 228000),
    Threshold(badge: "Platinum 1", points: 252000),
    Threshold(badge: "Diamond 4", points: 276000),
    Threshold(badge: "Diamond 3", points: 300000),
    Threshold(badge: "Diamond 2", points: 324000),
    Threshold(badge: "Diamond 1", points: 348000),
    Threshold(badge: "Emerald 4", points: 372000),
    Threshold(badge: "Emerald 3", points: 396000),
    Threshold(badge: "Emerald 2", points: 420000),
    Threshold(badge: "Emerald 1", points: 444000),
]

/// Ranked RS thresholds, verbatim from packages/web/src/views/Ranked.vue (RANKED_THRESHOLDS).
/// Bronze (0 -> 7,500), Silver (10,000 -> 17,500), Gold (20,000 -> 27,500), Platinum
/// (30,000 -> 37,500), Diamond (40,000 -> 47,500). Ruby = Top 500, not threshold-based.
let rankedThresholds: [Threshold] = [
    Threshold(badge: "Bronze 4", points: 0),
    Threshold(badge: "Bronze 3", points: 2500),
    Threshold(badge: "Bronze 2", points: 5000),
    Threshold(badge: "Bronze 1", points: 7500),
    Threshold(badge: "Silver 4", points: 10000),
    Threshold(badge: "Silver 3", points: 12500),
    Threshold(badge: "Silver 2", points: 15000),
    Threshold(badge: "Silver 1", points: 17500),
    Threshold(badge: "Gold 4", points: 20000),
    Threshold(badge: "Gold 3", points: 22500),
    Threshold(badge: "Gold 2", points: 25000),
    Threshold(badge: "Gold 1", points: 27500),
    Threshold(badge: "Platinum 4", points: 30000),
    Threshold(badge: "Platinum 3", points: 32500),
    Threshold(badge: "Platinum 2", points: 35000),
    Threshold(badge: "Platinum 1", points: 37500),
    Threshold(badge: "Diamond 4", points: 40000),
    Threshold(badge: "Diamond 3", points: 42500),
    Threshold(badge: "Diamond 2", points: 45000),
    Threshold(badge: "Diamond 1", points: 47500),
]

/// Tier accent color for a badge string (e.g. "Gold 2" -> gold). Used by the UI.
func tierColorName(for badge: String) -> String {
    let tier = badge.split(separator: " ").first.map(String.init) ?? badge
    switch tier {
    case "Bronze": return "bronze"
    case "Silver": return "silver"
    case "Gold": return "gold"
    case "Platinum": return "platinum"
    case "Diamond": return "diamond"
    case "Emerald": return "emerald"
    default: return "unranked"
    }
}
