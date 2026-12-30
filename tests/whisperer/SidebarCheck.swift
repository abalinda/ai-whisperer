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
        precondition(WhispererTree.distinctLabels(["mono", "mono", "notes"]) == ["mono", "mono · 2", "notes"])
        let tree = WhispererTree(snapshot: groups, tabs: [])
        precondition(tree.machines[0].groups.count == 1)
        precondition(tree.machines[0].groups[0].rows.count == 3)
        precondition(tree.machines[1].groups[0].rows.count == 1)
        precondition(tree.filtered("  lapTOp ", needsInputOnly: true).first?.groups.first?.rows.first?.session?.id == "%3")
        precondition(tree.filtered("DEMO", needsInputOnly: false).count == 2)
        precondition(tree.filtered("session-%12", needsInputOnly: false).count == 1)
        precondition(tree.filtered("session-%12", needsInputOnly: true).isEmpty)
        let workspace = UUID()
        let shell = WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                  workspaceTitle: "My Work", title: "Shell", selected: true)
        let local = WhispererTree(snapshot: [], tabs: [shell])
        precondition(local.machines.first?.groups.first?.rows.first?.selected == true)
        var first = groups[0].sessions[0]
        first.clients = ["ttys013"]
        var second = groups[0].sessions[1]
        second.projectID = "different-path"
        let mac = WhispererSnapshot.Machine(node: "mac", label: "Mac", online: true, updatedAt: 1,
                                            sessions: [first, second, groups[0].sessions[2]])
        let attached = WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                     workspaceTitle: "My Work", title: "Editor", selected: false,
                                     link: WhispererLink(node: "mac", sessionID: first.stableID,
                                                         launchName: nil, projectGroup: first.groupKey))
        let mixed = WhispererTree(snapshot: [mac], tabs: [shell, attached])
        precondition(mixed.machines[0].groups.count == 2)
        let project = mixed.machines[0].groups[0]
        precondition(project.selected && project.rows.count == 3 && project.id == "mac:native:" + workspace.uuidString)
        precondition(project.rows[1].tab?.panelID == attached.panelID && project.rows[1].session == first)
        precondition(project.rows[2].tab == nil && project.rows[2].session?.id == "%12")
        precondition(mixed.filtered("my work", needsInputOnly: false)[0].groups[0].rows.count == 3)
        precondition(mixed.filtered("", needsInputOnly: true)[0].groups[0].rows.count == 1)
        var wrapper = shell
        wrapper.localTTY = "ttys013"
        precondition(WhispererTree(snapshot: [mac], tabs: [wrapper]).machines[0].groups[0].rows[0].session == first)
        var remote = attached
        remote.link = WhispererLink(node: "other", sessionID: nil, launchName: "session-%3", projectGroup: nil)
        let remotes = WhispererTree(snapshot: groups, tabs: [shell, remote])
        precondition(remotes.machines[1].groups.count == 1 && remotes.machines[1].groups[0].rows.count == 1)
        precondition(remotes.machines[1].groups[0].rows[0].session?.node == "other")
        precondition(remotes.machines[0].groups[0].rows.count == 1)
        let labels = WhispererTree.distinctLabels(["mono", "mono", "mono · 2"])
        precondition(Set(labels).count == labels.count)
        var moved = attached
        moved.localTTY = "ttys088"
        var switched = second
        switched.clients = ["ttys088"]
        let current = WhispererSnapshot.Machine(node: "mac", label: "Mac", online: true,
                                               updatedAt: 1, sessions: [first, switched])
        let switchedTree = WhispererTree(snapshot: [current], tabs: [moved])
        precondition(switchedTree.machines[0].groups[0].rows[0].session == switched)
        precondition(switchedTree.machines[0].groups[0].id == project.id)
        precondition(remotes.machines.allSatisfy { !$0.groups[0].canClose })
        precondition(project.canClose)
        let treeRows = tree.machines[0].groups[0]
        let twin = WhispererSession(node: first.node, id: "%99", session: first.session, title: first.title,
                                     status: first.status, harness: first.harness, project: first.project,
                                     created: first.created, pid: first.pid)
        let pair = WhispererTree.Group(id: "pair", node: first.node, title: "Pair", workspaceID: nil,
                                      rows: [.init(tab: nil, session: first), .init(tab: nil, session: twin)])
        precondition(pair.label(for: pair.rows[0]) != pair.label(for: pair.rows[1]))
        let ordered = treeRows.moved(treeRows.rows[2].id, onto: treeRows.rows[0])!
        let saved = WhispererTree(snapshot: groups, tabs: [], detachedOrder: ordered)
        precondition(saved.machines[0].groups[0].rows.map(\.id) == ordered)
        precondition(saved.machines[1].groups[0].rows[0].session?.node == "other")
        precondition(project.moved(project.rows[0].id, onto: project.rows[1]) == [project.rows[1].id, project.rows[0].id])
        precondition(project.moved(project.rows[0].id, onto: project.rows[2]) == nil)
        var otherPane = attached
        otherPane.paneKey = "split"
        let split = WhispererTree(snapshot: [mac], tabs: [shell, otherPane]).machines[0].groups[0]
        precondition(split.moved(split.rows[0].id, onto: split.rows[1]) == nil)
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
