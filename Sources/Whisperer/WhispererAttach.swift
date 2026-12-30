import Foundation

/// Validate before opening a native panel. The launcher revalidates immediately
/// before the terminal starts, then checks the pane on the destination itself.
enum WhispererAttach {
    static func command(for row: WhispererSession, configURL: URL = WhispererRoute.configURL,
                        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> String? {
        let destination = WhispererRoute(node: row.node, route: row.route)
        guard row.isValid, let machine = destination.verified(configURL: configURL, now: now),
              let current = machine.sessions.first(where: { $0.identity == row.identity }),
              current.evidence == row.evidence else { return nil }
        return launch(["attach", destination.node, destination.route ?? "local", row.stableID, row.evidence ?? "unknown"])
    }

    static func shell(destination: WhispererRoute, name: String, configURL: URL = WhispererRoute.configURL,
                      now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> String? {
        guard let key = destination.route,
              name.range(of: #"\Ashell-[0-9a-f]{8}\z"#, options: .regularExpression) != nil,
              destination.verified(configURL: configURL, now: now) != nil else { return nil }
        return launch(["shell", destination.node, key, name])
    }

    private static func launch(_ arguments: [String]) -> String? {
        guard let root = ProcessInfo.processInfo.environment["CMUXTERM_REPO_ROOT"], root.hasPrefix("/") else { return nil }
        let script = URL(fileURLWithPath: root).appendingPathComponent("whisperer/bridge/launch.mjs").path
        guard FileManager.default.fileExists(atPath: script) else { return nil }
        let review = WhispererSnapshot.review ? ["--review"] : []
        let command = (["node", script] + review + arguments).map(quoted).joined(separator: " ")
        let path = #"export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH""#
        return "/bin/sh -c " + quoted(path + "\nexec " + command)
    }

    private static func quoted(_ value: String) -> String {
        "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }
}
