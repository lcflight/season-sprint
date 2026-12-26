import Foundation

/// A live record event from the stream. Event names + payloads mirror the server's
/// broadcast (UserStream.ts / broadcast.ts).
enum RecordEvent: Sendable {
    case upsert(APIRecord)
    /// `mode` is missing/nil for `"world-tour"`, matching the server's broadcast payload.
    case delete(id: String, mode: String?)
    case deleteAll(mode: String?)
    case bulkUpsert([APIRecord], mode: String?)
    /// The goal rank was changed, on this device or another.
    case goal(badge: String, mode: String)
}

/// Live-link state for the connection indicator.
/// `disconnected` means there is no link at all (indicator hidden).
enum LiveStatus: Sendable {
    case disconnected
    case connecting
    case connected
}

/// Connects to the server's live stream over a **WebSocket** (`GET /me/stream`, upgraded)
/// and reconnects with a fresh stream token on drop. Replaces the old SSE client — the
/// Durable Object terminates the socket with the Hibernation API.
///
/// Messages are JSON `{ "event": ..., "data": ... }`.
@MainActor
final class SSEClient {
    private var loopTask: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?

    /// Fired for each record event.
    var onEvent: ((RecordEvent) -> Void)?
    /// Fired as the live link transitions between disconnected/connecting/connected.
    var onStatusChange: ((LiveStatus) -> Void)?

    func start() {
        guard loopTask == nil else { return }
        loopTask = Task { await self.runLoop() }
    }

    func stop() {
        loopTask?.cancel()
        loopTask = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        onStatusChange?(.disconnected)
    }

    private func runLoop() async {
        while !Task.isCancelled {
            // Attempting a link: indicator shows the connecting state.
            onStatusChange?(.connecting)
            guard let token = try? await APIClient.getStreamToken(),
                  let url = makeURL(token: token) else {
                try? await Task.sleep(for: .seconds(5))
                continue
            }

            let ws = URLSession.shared.webSocketTask(with: url)
            socket = ws
            ws.resume()
            // Confirm the connection is actually established (not just resumed) with a
            // ping round-trip, so the indicator lights up at launch rather than
            // waiting for the first data event. The server auto-pongs.
            ws.sendPing { [weak self] error in
                guard error == nil else { return }
                Task { @MainActor in self?.onStatusChange?(.connected) }
            }
            let ping = startPing(ws)

            do {
                try await receiveLoop(ws)
            } catch {
                // dropped; fall through to reconnect
            }

            ping.cancel()
            ws.cancel(with: .goingAway, reason: nil)
            socket = nil

            if Task.isCancelled { break }
            // Back to connecting while we wait to retry.
            onStatusChange?(.connecting)
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private func receiveLoop(_ ws: URLSessionWebSocketTask) async throws {
        var announcedLive = false
        while !Task.isCancelled {
            let message = try await ws.receive()
            if !announcedLive {
                announcedLive = true
                onStatusChange?(.connected)
            }
            switch message {
            case .string(let text):
                handle(text)
            case .data(let data):
                if let text = String(data: data, encoding: .utf8) { handle(text) }
            @unknown default:
                break
            }
        }
    }

    /// Protocol-level ping keeps the socket warm; the runtime auto-pongs.
    private func startPing(_ ws: URLSessionWebSocketTask) -> Task<Void, Never> {
        Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(25))
                if Task.isCancelled { break }
                ws.sendPing { _ in }
            }
        }
    }

    private func makeURL(token: String) -> URL? {
        guard var comps = URLComponents(
            url: Config.serverURL.appendingPathComponent("me/stream"),
            resolvingAgainstBaseURL: false
        ) else { return nil }
        comps.scheme = "wss"
        comps.queryItems = [URLQueryItem(name: "token", value: token)]
        return comps.url
    }

    private struct Envelope: Decodable {
        let event: String
    }

    private func handle(_ text: String) {
        let bytes = Data(text.utf8)
        guard let envelope = try? JSONDecoder().decode(Envelope.self, from: bytes) else {
            return // e.g. an unexpected "pong" or malformed frame
        }
        // Decode the nested `data` payload per event type.
        switch envelope.event {
        case "record:upsert":
            struct P: Decodable { let data: APIRecord }
            if let p = try? JSONDecoder().decode(P.self, from: bytes) {
                onEvent?(.upsert(p.data))
            }
        case "record:delete":
            struct Inner: Decodable { let id: String; let mode: String? }
            struct P: Decodable { let data: Inner }
            if let p = try? JSONDecoder().decode(P.self, from: bytes) {
                onEvent?(.delete(id: p.data.id, mode: p.data.mode))
            }
        case "record:delete-all":
            struct Inner: Decodable { let mode: String? }
            struct P: Decodable { let data: Inner }
            let mode = (try? JSONDecoder().decode(P.self, from: bytes))?.data.mode
            onEvent?(.deleteAll(mode: mode))
        case "record:bulk-upsert":
            struct Inner: Decodable { let records: [APIRecord]; let mode: String? }
            struct P: Decodable { let data: Inner }
            if let p = try? JSONDecoder().decode(P.self, from: bytes) {
                onEvent?(.bulkUpsert(p.data.records, mode: p.data.mode))
            }
        case "goal:update":
            struct Inner: Decodable { let badge: String; let mode: String }
            struct P: Decodable { let data: Inner }
            if let p = try? JSONDecoder().decode(P.self, from: bytes) {
                onEvent?(.goal(badge: p.data.badge, mode: p.data.mode))
            }
        default:
            break
        }
    }
}
