import Foundation

@MainActor final class TerminalPanel {
    enum Health { case live, shellExited }
    let id = UUID()
    var surface: TerminalPanel { self }
    var renderHealth = Health.live
    var isClosingPanel = false
    var whispererLink: WhispererLink?
}

@main @MainActor
struct HelperCheck {
    static let suite = "whisperer-fixture-" + UUID().uuidString
    static let defaults = UserDefaults(suiteName: suite)!

    static func main() async throws {
        defer { defaults.removePersistentDomain(forName: suite) }
        let currentRoot = CommandLine.arguments[1]
        let worker = WhispererWorker()
        var results: [String] = []
        for await event in await worker.events(review: true) {
            if let result = event.sample?.node { results.append(result) }
        }
        guard results == ["current"] else {
            print("FAIL the review helper came from an inherited checkout")
            exit(1)
        }
        let target = URL(fileURLWithPath: currentRoot)
        let config = target.appendingPathComponent("machines.json")
        let row = WhispererSession(node: "mac", id: "%7", session: "demo", title: "demo",
                                   status: "running", harness: "shell", project: "test", created: 9000, pid: 8)
        guard let command = WhispererAttach.command(for: row, configURL: config, now: 123456),
              command.contains(currentRoot + "/whisperer/bridge/launch.mjs") && command.contains("--review") else {
            print("FAIL the launcher came from an inherited checkout")
            exit(1)
        }
        print("PASS the bundled checkout controls probe, provider working directory and attachment")
        let file = WhispererSnapshot.fileURL
        guard file.path.hasPrefix(currentRoot + "/.config/whisperer-review/") else { exit(1) }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let aliases = file.deletingLastPathComponent().appendingPathComponent("machines.json")
        try Data(#"{"hetzner":"before"}"#.utf8).write(to: aliases)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let raw = try String(contentsOf: target.appendingPathComponent("sessions.json"), encoding: .utf8)
            .replacingOccurrences(of: "123456", with: String(now))
            .replacingOccurrences(of: #""pid":8"#, with: #""pid":8,"evidence":"aaaaaaaaaaaaaaaaaaaaaaaa""#)
        try raw.write(to: file, atomically: true, encoding: .utf8)
        guard let live = WhispererSnapshot.read()?.availableMachines(at: now).first?.sessions.first else { exit(1) }
        let surface = UUID()
        WhispererBridge.remember(live, for: surface)
        guard WhispererBridge.restore(surface) != nil else { print("FAIL initial verified reconnect"); exit(1) }
        // No panel was installed. A cancelled or failed launch must be retryable.
        guard WhispererBridge.restore(surface) != nil else {
            print("FAIL failed panel creation prevents reconnect for the rest of the app lifetime")
            exit(1)
        }
        print("PASS an unclaimed connection can be retried")
        var failures = 0
        let panel = TerminalPanel()
        panel.bindWhispererSession(WhispererBridge.restore(surface)!.link)
        guard WhispererBridge.restore(surface) == nil else { print("FAIL duplicate client"); exit(1) }
        panel.close()
        withExtendedLifetime(panel) {
            if WhispererBridge.restore(surface) == nil {
                print("FAIL retained closed panel blocked a reconnect")
                failures += 1
            } else {
                print("PASS a closed panel releases the connection before deallocation")
            }
        }

        // A second window may restore after the helper published 'connecting'.
        // Only the immediately preceding, fresh and verified machine can wait.
        func duringProbe(_ failure: String, lastSuccess: Int64) throws -> Bool {
            let pending = """
            {"version":1,"updatedAt":\(now),"machines":[{"node":"mac","label":"Mac","online":false,
             "updatedAt":0,"failure":"\(failure)","lastAttempt":\(now),"lastSuccess":\(lastSuccess),"sessions":[]}]}
            """
            try pending.write(to: file, atomically: true, encoding: .utf8)
            guard WhispererAttach.command(for: live) == nil else {
                print("FAIL manual attachment accepted a pending probe")
                exit(1)
            }
            return WhispererBridge.restore(surface) != nil
        }
        let queued = try duringProbe("connecting", lastSuccess: now)
        let superseded = try duringProbe("connecting", lastSuccess: now - 1)
        let failed = try duringProbe("auth", lastSuccess: now)
        if !queued || superseded || failed {
            print("FAIL restore of a previously verified pane during the first probe", queued, superseded, failed)
            failures += 1
        } else {
            print("PASS restore can queue a verified pane only during its first probe")
        }
        try raw.write(to: file, atomically: true, encoding: .utf8)
        // One popover and one palette inspector share a sample. The helper
        // reports a route change between the first request and its response.
        let fake = #"""
        import fs from 'node:fs'
        import { createInterface } from 'node:readline'
        const file = process.env.CMUXTERM_REPO_ROOT + '/.config/whisperer-review/machines.json'
        let requests = 0
        createInterface({ input: process.stdin }).on('line', line => {
            const command = JSON.parse(line)
            if (command.action !== 'sample') return
            if (++requests === 1) {
                fs.writeFileSync(file, JSON.stringify({ hetzner: 'after' }))
                console.log(JSON.stringify({ snapshot: { version: 1, updatedAt: Date.now(), machines: [] } }))
            } else {
                console.log(JSON.stringify({ sample: { node: command.node, route: command.route, sampledAt: requests } }))
            }
        })
        """#
        try fake.write(to: target.appendingPathComponent("whisperer/bridge/bridge.mjs"), atomically: true, encoding: .utf8)
        let bridge = WhispererBridge.shared
        let ids = [UUID(), UUID()]
        guard let first = bridge.destinations.first(where: { $0.node == "hetzner" }) else { exit(1) }
        for id in ids { bridge.inspect(first, id: id) }
        for _ in 0..<150 where bridge.destinations.contains(first) { try await Task.sleep(for: .milliseconds(20)) }
        guard let next = bridge.destinations.first(where: { $0.node == "hetzner" }), next != first else {
            print("FAIL missing route rotation")
            exit(1)
        }
        for id in ids {
            bridge.dismiss(first, id: id)
            bridge.inspect(next, id: id)
        }
        for _ in 0..<100 where bridge.samples[next.node] == nil { try await Task.sleep(for: .milliseconds(20)) }
        let sample = bridge.samples[next.node]
        if sample?.route != next.route || sample?.sampledAt != 2 {
            print("FAIL two inspectors did not refresh the new route")
            failures += 1
        } else {
            print("PASS two inspectors share a new sample after the route changes")
        }
        for id in ids { bridge.dismiss(next, id: id) }
        if failures > 0 { exit(1) }
    }
}
