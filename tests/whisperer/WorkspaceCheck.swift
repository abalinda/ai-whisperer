import Foundation

@main
struct WorkspaceCheck {
    static func main() {
        var failures = 0
        func check(_ condition: Bool, _ message: String) {
            if !condition {
                failures += 1
                print("FAIL \(message)")
            } else {
                print("PASS \(message)")
            }
        }
        let machines = ["mac", "boat", "hetzner"].map { node in
            WhispererSnapshot.Machine(node: node, label: node == "boat" ? "boat.dev" : node.capitalized,
                                       online: node == "hetzner", updatedAt: 1000, sessions: [])
        }
        let empty = WhispererTree(snapshot: machines, tabs: [])
        for host in machines {
            check(empty.filtered(host.label, needsInputOnly: false).map(\.id) == [host.node],
                  "ordinary search keeps the empty \(host.label) header")
            check(empty.filtered(host.label, needsInputOnly: true).isEmpty, "attention stays strict for \(host.node)")
        }
        let a = UUID(), b = UUID()
        let rows = (1...3).map { i in
            WhispererSession(node: "mac", id: "%\(i)", session: "task-\(i)", title: "Shell",
                              status: i == 2 ? "working" : "needs-you", harness: "codex",
                              project: "demo", created: 1000, pid: 42)
        }
        let host = WhispererSnapshot.Machine(node: "mac", label: "Mac", online: true, updatedAt: 1000, sessions: rows)
        func client(_ id: UUID, _ row: WhispererSession, _ pane: String = "1") -> WhispererTab {
            WhispererTab(workspaceID: id, stableWorkspaceID: id, panelID: UUID(), workspaceTitle: id == a ? "A" : "B",
                         title: "Shell", selected: id == a,
                         link: WhispererLink(node: row.node, sessionID: row.stableID, launchName: nil, projectGroup: row.groupKey),
                         paneKey: pane)
        }
        let first = client(a, rows[0]), second = client(b, rows[1])
        let original = WhispererTree(snapshot: [host], tabs: [first, second]).machines[0]
        let swapped = WhispererTree(snapshot: [host], tabs: [second, first]).machines[0]
        check(original.groups[0].id == swapped.groups[1].id, "workspace expansion follows a stable workspace")
        for machine in [original, swapped] {
            check(machine.groups.first { $0.rows.contains { $0.session == rows[2] } }?.workspaceID == nil,
                  "ambiguous project stays detached after a reorder")
        }
        let duplicate = WhispererTree(snapshot: [host], tabs: [first, client(a, rows[0], "2"), client(b, rows[0])])
        check(duplicate.machines[0].attention == 2, "two waiting panes with four destinations count once each")
        check(duplicate.machines[0].groups[0].attention == 1, "a workspace counts one waiting pane once")
        var local = first, other = client(a, rows[1], "2")
        local.link = nil
        other.link = nil
        let split = WhispererTree(snapshot: [], tabs: [local, other]).machines[0].groups[0]
        check(split.label(for: split.rows[0]) != split.label(for: split.rows[1]), "unlinked split tabs have distinct labels")
        for saved in [[String](), rows.map(\.stableID)] {
            let tree = WhispererTree(snapshot: [host], tabs: [], detachedOrder: saved)
            let shown = tree.filtered("", needsInputOnly: true)[0].groups[0]
            let moved = shown.moved(rows[2].stableID, onto: shown.rows[0])
            check(moved == [rows[2], rows[0], rows[1]].map(\.stableID),
                  "a filtered move preserves the hidden neighbor with \(saved.count) prior ranks")
        }
        if failures > 0 { exit(1) }
    }
}
