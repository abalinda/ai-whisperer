import Foundation

// Minimal host and pane objects for the actual tab creation handlers. No terminal is started.
typealias PaneID = UUID
enum WhispererBridge { static let isEnabled = true }
struct TerminalPanel {
    let id = UUID()
    var whispererLink: WhispererLink? = nil
}
struct BonsplitController { var focusedPaneId: UUID? = UUID() }
final class WorkspaceSpy {
    enum Mode { case canvas, split }
    let id = UUID()
    let bonsplitController = BonsplitController()
    let owningTabManager: ManagerSpy?
    var focusedTerminalPanel: TerminalPanel? = .init()
    var focusedPanelId: UUID? { focusedTerminalPanel?.id }
    var layoutMode: Mode = .split
    var other = TerminalPanel()
    let otherPane = UUID()
    var received: UUID?
    func effectiveSelectedPanelId(inPane id: PaneID) -> UUID? { id == otherPane ? other.id : focusedPanelId }
    func paneId(forPanelId id: UUID) -> PaneID? { id == other.id ? otherPane : bonsplitController.focusedPaneId }
    func terminalPanel(for id: UUID) -> TerminalPanel? { id == other.id ? other : focusedTerminalPanel }
    var log: [String] = []
    init(_ manager: ManagerSpy) { self.owningTabManager = manager }
    func newTerminalSurface(inPane: UUID, focus: Bool? = nil, initialInput: String? = nil, inheritWorkingDirectoryFallback: Bool, workingDirectoryFallbackSourcePanelId: UUID? = nil) -> TerminalPanel? {
        received = inPane
        log.append("generic")
        return TerminalPanel()
    }
    func newBrowserSurface(inPane: UUID) -> TerminalPanel? { preconditionFailure("Not a terminal") }
    func joinNewPanelIntoCanvasPane(_ panelID: UUID, anchor: UUID) { log.append("join") }
}
final class ManagerSpy {
    var tabs: [WorkspaceSpy] = []
    var linked: [WhispererTab] = []
    func whispererTabs() -> [WhispererTab] { linked }
    var selected = 0
    var stale = 0
    func selectWorkspace(_ workspace: WorkspaceSpy) { selected += 1 }
    func showWhispererRouteError(_ target: WhispererRoute) { stale += 1 }
    func newWhispererShell(destination: WhispererRoute, in workspace: WorkspaceSpy, pane: PaneID, anchor: UUID?) -> TerminalPanel? {
        workspace.received = pane
        workspace.log.append("remote-" + destination.node)
        return TerminalPanel()
    }
}

@main
struct TabActions {
    @MainActor static func main() {
        let router = ManagerSpy()
        let w = WorkspaceSpy(router)
        router.tabs = [w]
        var failures = 0
        for mode: WorkspaceSpy.Mode in [.split, .canvas] {
            w.layoutMode = mode
            for node in ["mac", "boat", "hetzner"] {
                w.focusedTerminalPanel?.whispererLink = node == "mac" ? nil :
                    WhispererLink(node: node, sessionID: nil, launchName: "x", projectGroup: nil)
                let tab = WhispererTab(workspaceID: w.id, stableWorkspaceID: w.id, panelID: w.focusedPanelId!,
                                       workspaceTitle: "one", title: "one", selected: true, link: w.focusedTerminalPanel?.whispererLink)
                let group = WhispererTree.Group(id: "one", node: node, title: "one", workspaceID: w.id, rows: [.init(tab: tab, session: nil)])
                w.log = []
                w.newTerminalSurfaceInFocusedPane(focus: true)
                let keyboard = w.log
                w.log = []
                router.sidebar(.newTab(group))
                let sidebar = w.log
                w.log = []
                w.splitTabBar(w.bonsplitController, didRequestNewTab: "terminal", inPane: w.bonsplitController.focusedPaneId!)
                let strip = w.log
                let ok = w.received == w.bonsplitController.focusedPaneId && keyboard == sidebar && sidebar == strip &&
                    keyboard.first == (node == "mac" ? "generic" : "remote-" + node)
                if !ok { failures += 1 }
                print(ok ? "PASS" : "FAIL", mode, node, "keyboard", keyboard, "sidebar", sidebar, "strip", strip)
                w.log = []
                w.other.whispererLink = node == "boat" ? nil : WhispererLink(node: "boat", sessionID: nil, launchName: "x", projectGroup: nil)
                w.splitTabBar(w.bonsplitController, didRequestNewTab: "terminal", inPane: w.otherPane)
                let otherOK = w.received == w.otherPane && w.log.first == (node == "boat" ? "generic" : "remote-boat")
                if !otherOK { failures += 1 }
                print(otherOK ? "PASS" : "FAIL", "nonfocused", mode, node, w.log)
            }
        }
        // A poll or a client switch can invalidate the link after row layout.
        let old = WhispererTab(workspaceID: w.id, stableWorkspaceID: w.id, panelID: w.focusedPanelId!,
                                workspaceTitle: "stale", title: "stale", selected: false,
                                link: .init(node: "boat", sessionID: nil, launchName: "old", projectGroup: nil, route: "old"))
        w.focusedTerminalPanel?.whispererLink = .init(node: "boat", sessionID: nil, launchName: "new",
                                                     projectGroup: nil, route: "new")
        w.log = []
        router.selected = 0
        router.sidebar(.newTab(.init(id: "old", node: "boat", title: "old", workspaceID: w.id,
                                     rows: [.init(tab: old, session: nil)])))
        if !w.log.isEmpty || router.selected != 0 || router.stale != 1 {
            print("FAIL stale row selected a workspace or launched a terminal")
            failures += 1
        } else {
            print("PASS stale row fails visibly before workspace selection")
        }
        // Both open panes moved from a previous project to the same new directory.
        let live = (1...3).map { index in
            WhispererSession(node: "mac", id: "%\(index)", session: "demo", title: "demo",
                              status: "working", harness: "codex", project: "next", created: 1000, pid: 42)
        }
        let host = WhispererSnapshot.Machine(node: "mac", label: "Mac", online: true, updatedAt: 1000, sessions: live)
        router.linked = live.prefix(2).map { row in
            WhispererTab(workspaceID: UUID(), stableWorkspaceID: UUID(), panelID: UUID(), workspaceTitle: "Work",
                         title: "shell", selected: false, link: .init(node: "mac", sessionID: row.stableID,
                                                                     launchName: nil, projectGroup: "mac:project:old"))
        }
        for tabs in [router.linked, Array(router.linked.reversed())] {
            let session = live[2]
            let tree = WhispererTree(snapshot: [host], tabs: tabs)
            guard let group = tree.machines[0].groups.first(where: { $0.workspaceID == nil }),
                  router.offered(session, group: group) == tabs.map(\.workspaceID) else {
                print("FAIL picker lost destinations after both clients changed directories")
                failures += 1
                continue
            }
            print("PASS picker follows the current project and sidebar order")
        }
        if failures != 0 { exit(1) }
    }
}
