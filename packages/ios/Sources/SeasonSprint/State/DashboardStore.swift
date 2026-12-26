import Foundation
import Observation

/// Loads the user's records, computes dashboard-derived values, and merges live SSE
/// updates. Aggregation semantics match packages/web/src/composables/usePointsData.js:
/// records are *cumulative* season totals, so "current points" is the latest-dated record
/// for `mode` — independent of which season is being *viewed* (only the chart/pace look back).
@MainActor
@Observable
final class DashboardStore {
    let mode: GameMode

    private(set) var points: [Point] = []
    private(set) var isLoading = false
    /// True once the first load attempt has finished (success or failure).
    private(set) var hasLoaded = false
    private(set) var errorMessage: String?
    private(set) var liveStatus: LiveStatus = .disconnected

    /// The live/current season window (unaffected by `viewedSeasonKey`).
    private(set) var season: Season?
    /// The full `/seasons` list, same for every mode.
    private(set) var seasonOptionsAll: [SeasonOption] = []
    /// Raw season name the server reports as current (matches a `SeasonOption.key`).
    private(set) var currentSeasonKey: String?
    /// nil = viewing the live/current season.
    private(set) var viewedSeasonKey: String?
    private(set) var overlaySeasonKey: String?

    /// Custom goal override; nil means "use the default (next rank target)".
    private var goalOverride: Int?

    private let defaults = UserDefaults.standard
    private var goalKey: String { "goal.\(mode.prefsSuffix)" }
    /// Scale of the saved World Tour goal: unset = old win points, "fans" = the first fans
    /// table, "fans2" = the second (no 24,000 cap past Gold 2), "fans3" = the third
    /// (Bronze 4 at 0), "fans4" = the current one.
    private var goalScaleKey: String { "\(goalKey).scale" }

    private let sse = SSEClient()

    /// A World Tour goal saved on `scale`, moved to the same badge on the current fans table.
    private func movedGoal(_ goal: Int, fromScale scale: String?) -> Int? {
        switch scale {
        case "fans": return fansGoal(fromFirstFansTable: goal)
        case "fans2": return fansGoal(fromUncappedFansTable: goal)
        case "fans3": return fansGoal(fromZeroBasedFansTable: goal)
        default: return fansGoal(fromLegacy: goal)
        }
    }

    init(mode: GameMode) {
        self.mode = mode
        if defaults.object(forKey: goalKey) != nil {
            goalOverride = defaults.integer(forKey: goalKey)
        }
        // A goal saved on an older scale moves to the same badge on the fans table, once.
        let scale = defaults.string(forKey: goalScaleKey)
        if mode == .worldTour, scale != "fans4" {
            if let old = goalOverride, let moved = movedGoal(old, fromScale: scale) {
                goalOverride = moved
                defaults.set(moved, forKey: goalKey)
            }
            defaults.set("fans4", forKey: goalScaleKey)
        }

        sse.onEvent = { [weak self] event in
            self?.apply(event)
        }
        // Drive the indicator from the real socket state, not optimistically.
        sse.onStatusChange = { [weak self] status in
            self?.liveStatus = status
            // Changes made while the link was down weren't announced.
            if status == .connected { Task { await self?.syncGoal() } }
        }
    }

    // MARK: Derived values

    var sortedPoints: [Point] {
        points.sorted { $0.date < $1.date }
    }

    /// Latest-dated record's win points (the season total so far) — always the live total.
    var currentPoints: Int {
        sortedPoints.last?.winPoints ?? 0
    }

    /// The live season's table: rank, goal and the rank reference use the live total.
    var thresholds: [Threshold] { SeasonSprint.thresholds(for: mode, seasonKey: currentSeasonKey) }

    /// The viewed season's table, for the chart's rank bands (Season 11 and earlier
    /// counted World Tour win points, not fans).
    var viewedThresholds: [Threshold] {
        SeasonSprint.thresholds(for: mode, seasonKey: viewedSeasonKey ?? currentSeasonKey)
    }

    /// World Tour counts fans in the live season (Season 12+).
    var usesFansEntry: Bool { mode == .worldTour && usesFans(seasonKey: currentSeasonKey) }

    var rank: RankInfo {
        computeRank(points: currentPoints, thresholds: thresholds)
    }

    /// Points gained today = today's total minus the most recent prior day's total,
    /// restricted to the live season — points reset to (near) zero at season start, so a
    /// point from a previous season isn't a real "yesterday" to diff against (it would
    /// otherwise read as a huge drop, e.g. -2400, on the first log of a new season). In
    /// Ranked, a today-entry with no in-season prior point is the placement itself, not
    /// earned progress, so it reads as 0 gain rather than a jump from 0 (World Tour
    /// genuinely starts at 0).
    var todayGain: Int? {
        let today = DateKey.today()
        let sorted = sortedPoints
        guard let todayPoint = sorted.first(where: { $0.day == today }) else { return nil }
        let seasonStart = season?.start
        let prev = sorted.last(where: { point in
            point.day < today && (seasonStart == nil || point.date >= seasonStart!)
        })
        let prevValue = prev?.winPoints ?? (mode == .ranked ? todayPoint.winPoints : 0)
        return todayPoint.winPoints - prevValue
    }

    /// The goal: a custom override, else the next rank target (or the current floor
    /// if already at the top).
    var goal: Int {
        get { goalOverride ?? defaultGoal }
        set {
            saveGoal(newValue)
            goalChanges += 1
            // The account keeps a rank. A custom number stays on this device.
            unsentGoal = thresholds.first { $0.points == newValue }?.badge
            Task { await sendGoal() }
        }
    }

    private func saveGoal(_ points: Int) {
        goalOverride = points
        defaults.set(points, forKey: goalKey)
    }

    // MARK: Goal sync (mirrors useGoalSync.js)

    /// A picked goal rank the server doesn't have yet; kept so one made offline isn't lost.
    private var unsentGoal: String? {
        get { defaults.string(forKey: "\(goalKey).unsent") }
        set { defaults.set(newValue, forKey: "\(goalKey).unsent") }
    }
    private var isSendingGoal = false
    /// Tells an answer that has been overtaken by a newer goal.
    private var goalChanges = 0

    private func sendGoal() async {
        guard !isSendingGoal else { return }
        isSendingGoal = true
        defer { isSendingGoal = false }
        while let badge = unsentGoal {
            guard (try? await APIClient.setGoal(mode: mode, badge: badge)) != nil else { return }
            if unsentGoal == badge { unsentGoal = nil }
        }
    }

    /// Show a goal the account has, unless this device's newer pick is on its way.
    private func receiveGoal(_ badge: String) {
        guard unsentGoal == nil, let match = thresholds.first(where: { $0.badge == badge }) else { return }
        goalChanges += 1
        saveGoal(match.points)
    }

    /// Take the account's goal; if it has none, give it the rank picked on this device.
    private func syncGoal() async {
        if unsentGoal != nil { return await sendGoal() }
        let before = goalChanges
        do {
            let saved = try await APIClient.getGoal(mode: mode)
            guard goalChanges == before else { return }
            let local = goalOverride.map { points in thresholds.first { $0.points == points }?.badge }
            switch (saved, local) {
            case (_, .some(.none)): break // a custom number, set on this device
            case (.some(let badge), _): receiveGoal(badge)
            case (.none, .some(.some(let badge))):
                unsentGoal = badge
                await sendGoal()
            case (.none, .none): break
            }
        } catch {
            // Keep the goal this device has; the next load tries again.
        }
    }

    /// Whether the user has set an explicit goal.
    var hasCustomGoal: Bool { goalOverride != nil }

    private var defaultGoal: Int {
        rank.nextTarget ?? max(1, rank.currentFloor)
    }

    private var dataSeasonKeys: Set<String> {
        seasonsWithDataKeys(points: points, seasons: seasonOptionsAll)
    }

    /// Season picker entries, newest first: the current season, plus any past season with data.
    var seasonOptions: [SeasonOption] {
        seasonOptionsAll
            .sorted { $0.season.start > $1.season.start }
            .filter { $0.key == currentSeasonKey || dataSeasonKeys.contains($0.key) }
    }

    /// Compare-overlay entries, newest first: any season with data, excluding the viewed one.
    var overlayOptions: [SeasonOption] {
        let viewed = viewedSeasonKey ?? currentSeasonKey
        return seasonOptionsAll
            .sorted { $0.season.start > $1.season.start }
            .filter { $0.key != viewed && dataSeasonKeys.contains($0.key) }
    }

    /// True once there's at least one past season with data — otherwise the picker has
    /// nothing to offer.
    var seasonModuleDisabled: Bool {
        !seasonOptionsAll.contains { $0.key != currentSeasonKey && dataSeasonKeys.contains($0.key) }
    }

    var viewedSeason: Season? {
        if let viewedSeasonKey, let match = seasonOptionsAll.first(where: { $0.key == viewedSeasonKey }) {
            return match.season
        }
        return season
    }

    /// Read-only: looking at any season other than the live one.
    var isViewingPastSeason: Bool {
        viewedSeasonKey != nil && currentSeasonKey != nil && viewedSeasonKey != currentSeasonKey
    }

    var overlaySeason: Season? {
        guard let overlaySeasonKey else { return nil }
        return seasonOptionsAll.first { $0.key == overlaySeasonKey }?.season
    }

    /// Points that fall within the *viewed* season window (all points if no season known).
    var seasonPoints: [Point] {
        guard let viewedSeason else { return points }
        return points.filter { $0.date >= viewedSeason.start && $0.date <= viewedSeason.end }
    }

    /// The compare season's points, re-mapped onto the viewed season's day-of-season axis.
    var overlayPoints: [OverlayPoint] {
        guard let overlaySeason, let viewedSeason else { return [] }
        let overlayRecords = points.filter { $0.date >= overlaySeason.start && $0.date <= overlaySeason.end }
        return mapOverlayByDayOfSeason(
            overlayPoints: overlayRecords,
            overlaySeasonStart: overlaySeason.start,
            viewedSeasonStart: viewedSeason.start,
            viewedSeasonEnd: viewedSeason.end
        )
    }

    var paceBaseline: PaceBaseline? {
        guard let viewedSeason else { return nil }
        return SeasonSprint.paceBaseline(for: mode, sortedSeasonPoints: seasonPoints.sorted { $0.date < $1.date }, seasonStart: viewedSeason.start)
    }

    var pace: PaceStats? {
        guard let viewedSeason else { return nil }
        return computePace(goal: goal, seasonPoints: seasonPoints, start: viewedSeason.start, end: viewedSeason.end, baseline: paceBaseline)
    }

    // MARK: Loading

    func load() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false; hasLoaded = true }

        // Seasons are public + best-effort; don't let their failure block records.
        if let payload = try? await APIClient.getAllSeasons() {
            seasonOptionsAll = SeasonSprint.seasonOptions(from: payload.seasons)
            season = payload.currentSeason
            currentSeasonKey = payload.currentSeason?.name
        }
        Task { await syncGoal() }

        do {
            let records = try await APIClient.getRecords(mode: mode)
            points = records.map(Point.init(record:))
            startLive()
        } catch APIError.notAuthenticated {
            errorMessage = nil // signed out; the auth gate handles this
        } catch {
            errorMessage = "Couldn't load your data. Pull to refresh."
        }
    }

    private func startLive() {
        // start() is idempotent; isLive is now driven by the socket via onLiveChange.
        sse.start()
    }

    /// Resume the live-update connection (call when this mode becomes the active tab).
    func resumeLive() {
        sse.start()
    }

    /// Pause the live-update connection (call when this mode is backgrounded, to avoid a
    /// dangling socket for a mode the user isn't looking at).
    func pauseLive() {
        sse.stop()
    }

    func stop() {
        sse.stop()
        liveStatus = .disconnected
    }

    /// View a past season read-only, or pass nil to return to the live season.
    func viewSeason(_ key: String?) {
        viewedSeasonKey = key
        if overlaySeasonKey == key {
            overlaySeasonKey = nil
        }
    }

    func setOverlaySeason(_ key: String?) {
        overlaySeasonKey = key
    }

    // MARK: Live event merge (mirrors upsertPoint in usePointsData.js)

    /// Whether a live event (missing `mode` means `"world-tour"`) belongs to this store's mode.
    private func matchesMode(_ raw: String?) -> Bool {
        let eventMode: GameMode = raw == GameMode.ranked.wireValue ? .ranked : .worldTour
        return eventMode == mode
    }

    private func apply(_ event: RecordEvent) {
        switch event {
        case .upsert(let r):
            guard matchesMode(r.mode) else { return }
            upsert(r)
        case .delete(let id, let mode):
            guard matchesMode(mode) else { return }
            points.removeAll { $0.remoteId == id }
        case .deleteAll(let mode):
            guard matchesMode(mode) else { return }
            points.removeAll()
        case .bulkUpsert(let records, let mode):
            guard matchesMode(mode) else { return }
            records.forEach(upsert)
        case .goal(let badge, let mode):
            guard matchesMode(mode) else { return }
            receiveGoal(badge)
        }
    }

    // MARK: Writes

    private(set) var isWriting = false

    /// Add or overwrite the record for a day (`POST /me/records`). No-op while read-only.
    func addOrSet(date: String, winPoints: Int) async {
        guard !isViewingPastSeason else { return }
        isWriting = true
        defer { isWriting = false }
        do {
            let record = try await APIClient.upsertRecord(date: date, winPoints: winPoints, mode: mode)
            upsert(record)
        } catch {
            errorMessage = "Couldn't save that point."
        }
    }

    /// Edit an existing record in place (`PUT /me/records/:id`). Handles a date change by
    /// dropping the old day entry once the server confirms. No-op while read-only.
    func updatePoint(_ point: Point, date: String, winPoints: Int) async {
        guard !isViewingPastSeason else { return }
        isWriting = true
        defer { isWriting = false }
        do {
            let updated = try await APIClient.updateRecord(id: point.remoteId, date: date, winPoints: winPoints)
            if point.day != String(updated.date.prefix(10)) {
                points.removeAll { $0.remoteId == point.remoteId }
            }
            upsert(updated)
        } catch {
            errorMessage = "Couldn't update that point."
            await load()
        }
    }

    /// Delete a record (`DELETE /me/records/:id`), optimistically removing it locally.
    /// No-op while read-only.
    func deletePoint(_ point: Point) async {
        guard !isViewingPastSeason else { return }
        points.removeAll { $0.remoteId == point.remoteId }
        do {
            try await APIClient.deleteRecord(id: point.remoteId)
        } catch {
            errorMessage = "Couldn't delete that point."
            await load()
        }
    }

    private func upsert(_ record: APIRecord) {
        let point = Point(record: record)
        if let idx = points.firstIndex(where: { $0.remoteId == point.remoteId || $0.day == point.day }) {
            points[idx] = point
        } else {
            points.append(point)
        }
    }
}
