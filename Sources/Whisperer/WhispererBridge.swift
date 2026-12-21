import Foundation

@MainActor
final class WhispererBridge {
    static let shared = WhispererBridge()
    nonisolated static let isEnabled = Bundle.main.bundleIdentifier == "com.cmuxterm.app.debug.whisperer"
    private var child: Process?

    // Only the tagged local build has a source checkout. Keep one probe for
    // all windows. The pipe closes with the app, including on an abrupt exit.
    func startIfNeeded() {
        guard child?.isRunning != true,
              Self.isEnabled,
              let root = ProcessInfo.processInfo.environment["CMUXTERM_REPO_ROOT"] else { return }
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
