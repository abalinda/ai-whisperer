import Foundation

@MainActor
final class WhispererBridge {
    static let shared = WhispererBridge()
    nonisolated static let isEnabled = Bundle.main.bundleIdentifier == "com.cmuxterm.app.debug.whisperer"
    static let destinations: [(node: String, label: String, symbol: String)] = {
        let file = WhispererSnapshot.fileURL.deletingLastPathComponent().appendingPathComponent("machines.json")
        let config = (try? JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))) ?? [:]
        var entries = [("mac", "Mac", "laptopcomputer")]
        if config["boat"] != nil { entries.append(("boat", "boat.dev", "server.rack")) }
        if config["hetzner"] != nil { entries.append(("hetzner", "Hetzner", "server.rack")) }
        return entries
    }()
    private var child: Process?

    // Only store the validated pane identity. A restored command is regenerated
    // from the current machine configuration and checked on the target host.
    static func remember(_ id: String, for surface: UUID) {
        UserDefaults.standard.set(id, forKey: "whisperer.pane." + surface.uuidString)
    }

    private static let previousMachines = WhispererSnapshot.read()?.machines ?? []

    // A failed last poll has no rows. Recover only a previously bound remote
    // identity. The destination rechecks PID, creation time and pane before attach.
    nonisolated static func restoreRow(_ id: String, machines: [WhispererSnapshot.Machine]) -> WhispererSession? {
        let fields = id.components(separatedBy: ":")
        guard fields.count == 4,
              let machine = machines.first(where: { $0.node == fields[0] }) else { return nil }
        if let row = machine.sessions.first(where: { $0.stableID == id }) { return row }
        guard !machine.online, machine.node == "hetzner" || machine.node == "boat",
              let pid = Int(fields[1]), pid > 0,
              let created = Int64(fields[3]), created > 0, created.isMultiple(of: 1000),
              fields[2].range(of: #"\A%[0-9]{1,10}\z"#, options: .regularExpression) != nil else { return nil }
        let row = WhispererSession(node: machine.node, id: fields[2], session: "", title: "",
                                   status: "running", harness: "shell", project: "", created: created, pid: pid)
        return row.stableID == id ? row : nil
    }

    static func restore(_ surface: UUID?) -> (command: String, link: WhispererLink)? {
        guard isEnabled, let surface else { return nil }
        let key = "whisperer.pane." + surface.uuidString
        guard let id = UserDefaults.standard.string(forKey: key),
              let row = restoreRow(id, machines: previousMachines),
              let command = WhispererAttach.command(for: row) else { return nil }
        return (command, WhispererLink(node: row.node, sessionID: row.stableID,
                                       launchName: nil, projectGroup: row.session.isEmpty ? nil : row.groupKey))
    }

    // Only the tagged local build has a source checkout. Keep one probe for
    // all windows. The pipe closes with the app, including on an abrupt exit.
    func startIfNeeded() {
        guard child?.isRunning != true,
              Self.isEnabled,
              let root = ProcessInfo.processInfo.environment["CMUXTERM_REPO_ROOT"] else { return }
        _ = Self.previousMachines
        let script = URL(fileURLWithPath: root).appendingPathComponent("whisperer/bridge/bridge.mjs")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["node", script.path, "--parent"]
        var environment = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        environment["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        process.environment = environment
        process.standardInput = Pipe()
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            child = process
        } catch {
            child = nil
        }
    }
}
