import Foundation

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
        final class Panel {
            var link: WhispererLink?
        }
        var panel: Panel? = Panel()
        panel?.link = WhispererBridge.restore(surface)?.link
        WhispererBridge.trackClient(UUID()) { [weak panel] in panel?.link }
        guard WhispererBridge.restore(surface) == nil else { print("FAIL duplicate client"); exit(1) }
        panel = nil
        guard WhispererBridge.restore(surface) != nil else { print("FAIL reconnect after close"); exit(1) }
        print("PASS a live panel blocks a duplicate and closing it permits a later reconnect")
    }
}
