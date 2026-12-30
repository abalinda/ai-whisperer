import Foundation
import Observation

/// Window-independent live view of the helper. The native workspace list and
/// the Machines view use the same routes, status and manual usage readings.
@MainActor @Observable
final class WhispererBridge {
    static let shared = WhispererBridge()
    nonisolated static let isEnabled = Bundle.main.bundleIdentifier == "com.cmuxterm.app.debug.whisperer" || WhispererSnapshot.review
    private let worker = WhispererWorker()
    private(set) var destinations: [WhispererRoute] = [.local]
    private(set) var machines: [WhispererSnapshot.Machine] = []
    private(set) var samples: [String: WhispererResources] = [:]
    private(set) var usage: [String: WhispererUsage] = [:]
    private(set) var pendingUsage = Set<String>()
    private(set) var stopped = false
    private(set) var configurationInvalid = false
    var resumePaused = false

    @ObservationIgnored private var stream: Task<Void, Never>?
    @ObservationIgnored private var expiry: Task<Void, Never>?
    @ObservationIgnored private var snapshot: WhispererSnapshot?
    @ObservationIgnored private var beforeFirstProbe: WhispererSnapshot?
    @ObservationIgnored private var connected = false
    @ObservationIgnored private var requests: [(String, WhispererRoute, Bool)] = []
    @ObservationIgnored private var inspectors: [String: Set<UUID>] = [:]
    @ObservationIgnored private var clients: [UUID: @MainActor () -> WhispererLink?] = [:]

    private init() {
        guard Self.isEnabled else { return }
        // Additional windows can begin restoration after the worker has
        // replaced the previous snapshot with its pending first probes.
        beforeFirstProbe = WhispererSnapshot.read()
        destinations = WhispererRoute.read()
        updateMachines()
    }

    func startIfNeeded() {
        guard Self.isEnabled, stream == nil else { return }
        stopped = false
        stream = Task {
            let events = await worker.events(review: WhispererSnapshot.review)
            connected = true
            for (action, destination, force) in requests {
                await worker.send(action, destination: destination, force: force)
            }
            requests.removeAll()
            for await event in events {
                if let snapshot = event.snapshot, let routes = event.routes {
                    destinations = routes
                    configurationInvalid = snapshot.configurationInvalid == true
                    self.snapshot = snapshot
                    if !snapshot.machines.contains(where: { $0.failure == "connecting" }) {
                        beforeFirstProbe = nil
                    }
                    updateMachines()
                }
                if let data = event.sample {
                    let target = WhispererRoute(node: data.node, route: data.route)
                    if inspectors[target.id] != nil, destinations.contains(target) {
                        samples[data.node] = data
                    }
                }
                if let reading = event.usage, reading.host == "mac" {
                    usage[reading.provider] = reading
                    pendingUsage.remove(reading.provider)
                }
            }
            stopped = true
            beforeFirstProbe = nil
            connected = false
            pendingUsage.removeAll()
            samples.removeAll()
            stream = nil
            updateMachines()
        }
    }

    private func updateMachines() {
        expiry?.cancel()
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let next = WhispererRoute.roster(routes: destinations, snapshot: snapshot, now: now)
        machines = next.map { machine in
            guard stopped else { return machine }
            var expired = machine
            expired.online = false
            expired.sessions = []
            expired.failure = "bridge"
            return expired
        }
        guard !stopped, let oldest = machines.map(\.updatedAt).filter({ $0 > now - 30_000 && $0 <= now }).min() else { return }
        // Expire a silent helper even when it never writes another snapshot.
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(oldest + 30_000 - now)) } catch { return }
            self?.updateMachines()
        }
    }

    func checkAfterWake() {
        updateMachines()
        for destination in destinations { send("retry", destination) }
    }

    private func send(_ action: String, _ destination: WhispererRoute, force: Bool = false) {
        startIfNeeded()
        if !connected { requests.append((action, destination, force)); return }
        Task { await worker.send(action, destination: destination, force: force) }
    }

    func refreshUsage(force: Bool = false) {
        guard pendingUsage.isEmpty else { return }
        pendingUsage = ["codex", "claude", "agy"]
        send("usage", .local, force: force)
    }

    func inspect(_ destination: WhispererRoute, id: UUID) {
        // A popover and a panel can change routes in separate callbacks.
        // Owners of the previous route must not suppress the next sample.
        let first = inspectors[destination.id] == nil
        inspectors[destination.id, default: []].insert(id)
        if first && destinations.contains(destination) {
            samples.removeValue(forKey: destination.node)
            send("sample", destination)
        }
    }

    func dismiss(_ destination: WhispererRoute, id: UUID) {
        guard inspectors[destination.id]?.remove(id) != nil,
              inspectors[destination.id]?.isEmpty == true else { return }
        inspectors.removeValue(forKey: destination.id)
        send("cancel", destination)
    }

    func retry(_ destination: WhispererRoute) {
        send("retry", destination)
        samples.removeValue(forKey: destination.node)
        if inspectors[destination.id] != nil { send("sample", destination) }
    }

    static func remember(_ row: WhispererSession, for surface: UUID) {
        guard row.isValid, let data = try? JSONEncoder().encode(WhispererBinding(row)) else { return }
        let defaults = UserDefaults.standard
        defaults.set(data, forKey: "whisperer.binding." + surface.uuidString)
        defaults.set(data, forKey: "whisperer.last." + row.node + ":" + row.id)
        defaults.removeObject(forKey: "whisperer.pane." + surface.uuidString)
    }

    static func previous(_ row: WhispererSession) -> WhispererBinding? {
        guard let data = UserDefaults.standard.data(forKey: "whisperer.last." + row.node + ":" + row.id) else { return nil }
        return try? JSONDecoder().decode(WhispererBinding.self, from: data)
    }

    static func hasBinding(_ surface: UUID?) -> Bool {
        guard isEnabled, let id = surface?.uuidString else { return false }
        return UserDefaults.standard.data(forKey: "whisperer.binding." + id) != nil ||
            UserDefaults.standard.string(forKey: "whisperer.pane." + id) != nil
    }

    // Only a live panel can own a connection. Computing a command is not a
    // claim, since the panel may never open or may be closed and reopened.
    static func trackClient(_ id: UUID, link: @escaping @MainActor () -> WhispererLink?) {
        shared.clients = shared.clients.filter { $0.value() != nil }
        shared.clients[id] = link
    }

    // Never reconstruct a command for a stale/offline pane or replay saved SSH
    // text. Manual selection in Machines can review a changed checkout.
    static func restore(_ surface: UUID?) -> (command: String, link: WhispererLink)? {
        guard hasBinding(surface), let surface else { return nil }
        guard let data = UserDefaults.standard.data(forKey: "whisperer.binding." + surface.uuidString),
              let binding = try? JSONDecoder().decode(WhispererBinding.self, from: data),
              let (row, command) = WhispererAttach.resume(binding, beforeFirstProbe: shared.beforeFirstProbe),
              !shared.clients.values.contains(where: { $0()?.matches(row) == true }) else {
            shared.resumePaused = true
            return nil
        }
        return (command, WhispererLink(node: row.node, sessionID: row.stableID, launchName: nil,
                                       projectGroup: row.groupKey, route: row.route, evidence: row.evidence))
    }
}
