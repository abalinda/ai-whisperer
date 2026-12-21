// swiftc Sources/Whisperer/WhispererSession.swift tests/whisperer/SidebarCheck.swift -o /tmp/whisperer-sidebar-check
import Foundation

@main
struct SidebarCheck {
    static func main() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        func row(_ node: String, _ id: String, _ status: String, _ created: Int) -> [String: Any] {
            ["node": node, "id": id, "session": "session-\(id)", "title": "",
             "status": status, "harness": "codex", "project": "demo", "created": created, "pid": 17]
        }
        func fixture(_ status: String) throws -> Data {
            let local = [row("mac", "%12", "working", 3000), row("mac", "%3", status, 3000),
                         row("mac", "%8", "done", 1000), row("mac", "%3", status, 3000),
                         row("other", "%5", "working", 3000), row("mac", "%bad", "working", 3000)]
            let remote = [row("other", "%3", "working", 3000)]
            let machines: [[String: Any]] = [
                ["node": "mac", "label": "Laptop", "online": true, "updatedAt": 100000, "sessions": local],
                ["node": "other", "label": "Office", "online": true, "updatedAt": 90000, "sessions": remote]
            ]
            return try JSONSerialization.data(withJSONObject: ["version": 1, "updatedAt": 100000, "machines": machines])
        }
        try fixture("needs-you").write(to: file)
        guard let snapshot = WhispererSnapshot.read(from: file) else { fatalError("Invalid test fixture") }
        let groups = snapshot.availableMachines(at: 101_000)
        precondition(groups.map(\.node) == ["mac", "other"])
        precondition(groups[0].sessions.map(\.id) == ["%8", "%3", "%12"])
        precondition(groups[0].sessions[0].displayTitle == "session-%8")
        precondition(groups[0].sessions[1].stableID != groups[1].sessions[0].stableID)
        precondition(groups[0].filtered("  lapTOp ", needsInputOnly: true).map(\.id) == ["%3"])
        precondition(groups[0].filtered("DEMO", needsInputOnly: false).count == 3)
        precondition(groups[0].filtered("session-%12", needsInputOnly: false).count == 1)
        precondition(groups[0].filtered("session-%12", needsInputOnly: true).isEmpty)
        let partial = snapshot.availableMachines(at: 122_000)
        precondition(partial[0].online && !partial[1].online && partial[1].sessions.isEmpty)
        precondition(snapshot.availableMachines(at: 130_001).allSatisfy { !$0.online && $0.sessions.isEmpty })
        try fixture("done").write(to: file)
        let changed = WhispererSnapshot.read(from: file)?.availableMachines(at: 101_000)
        precondition(changed?[0].sessions.map(\.stableID) == groups[0].sessions.map(\.stableID))
        try Data("invalid".utf8).write(to: file)
        precondition(WhispererSnapshot.read(from: file) == nil)
        print("Sidebar checks passed: stable ordering, filtering, identity, malformed and stale snapshots.")
    }
}
