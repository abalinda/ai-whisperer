import Foundation

struct WhispererResources: Decodable, Equatable, Sendable {
    let node: String
    let route: String?
    let sampledAt: Int64
    let failure: String?
    let uptime: Double?
    let memoryTotal: Double?
    let memoryFree: Double?
    let diskTotal: Double?
    let diskFree: Double?
    let load: Double?
}

/// One owned helper for all windows. Read JSON events from its private output
/// pipe. The helper cancels the active probes when its input pipe closes.
actor WhispererWorker {
    struct Event: Decodable, Sendable {
        var snapshot: WhispererSnapshot?
        var sample: WhispererResources?
        var usage: WhispererUsage?
        var routes: [WhispererRoute]? = nil

        private enum CodingKeys: CodingKey { case snapshot, sample, usage }
    }

    private var process: Process?
    private var input: FileHandle?
    private var reader: Task<Void, Never>?

    func events(review: Bool) -> AsyncStream<Event> {
        let (stream, continuation) = AsyncStream<Event>.makeStream(bufferingPolicy: .bufferingNewest(32))
        guard let root = WhispererSnapshot.checkoutRoot else {
            continuation.finish()
            return stream
        }
        let script = URL(fileURLWithPath: root).appendingPathComponent("whisperer/bridge/bridge.mjs")
        let child = Process()
        child.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        child.arguments = ["node", script.path, "--parent"] + (review ? ["--review"] : [])
        var environment = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        environment["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        environment["CMUXTERM_REPO_ROOT"] = root
        child.environment = environment
        let commands = Pipe()
        let output = Pipe()
        child.standardInput = commands
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        do {
            try child.run()
        } catch {
            continuation.finish()
            return stream
        }
        process = child
        input = commands.fileHandleForWriting
        let pipe = output.fileHandleForReading
        reader = Task {
            defer {
                try? pipe.close()
                try? input?.close()
                input = nil
                process = nil
                reader = nil
                continuation.finish()
            }
            do {
                for try await line in pipe.bytes.lines {
                    guard !Task.isCancelled else { break }
                    guard var event = try? JSONDecoder().decode(Event.self, from: Data(line.utf8)) else { continue }
                    if event.snapshot != nil { event.routes = WhispererRoute.read() }
                    continuation.yield(event)
                }
            } catch { /* End the stream so the UI can offer Retry. */ }
        }
        return stream
    }

    func send(_ action: String, destination: WhispererRoute, force: Bool) {
        var payload: [String: Any] = ["action": action, "node": destination.node, "force": force]
        if let route = destination.route { payload["route"] = route }
        guard var data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        data.append(10)
        try? input?.write(contentsOf: data)
    }
}
