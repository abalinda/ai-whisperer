import Foundation

// Minimal host and pane objects for the actual tab creation handlers. No terminal is started.
typealias PaneID = UUID
typealias TabID = UUID
@MainActor final class WhispererBridge {
    static let isEnabled = true
    static let shared = WhispererBridge()
    var machines: [WhispererSnapshot.Machine] = []
}
@MainActor struct AppDelegate {
    static var shared: AppDelegate? { nil }
    func liveWorkspaceIdentityTabManagers(preferredTabManager: ManagerSpy) -> [ManagerSpy] { [preferredTabManager] }
    func windowId(for manager: ManagerSpy) -> UUID? { nil }
    func focusMainWindow(windowId: UUID) -> Bool { false }
}
struct TerminalPanel {
    let id = UUID()
    var whispererLink: WhispererLink? = nil
}
struct BonsplitController { var focusedPaneId: UUID? = UUID() }
@MainActor final class WorkspaceSpy {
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
    func panelIdFromSurfaceId(_ id: TabID) -> UUID? { id == other.id || id == focusedPanelId ? id : nil }
    func insertionIndexToRight(of id: TabID, inPane pane: PaneID) -> Int { id == other.id && pane == otherPane ? 2 : 1 }
    func reorderSurface(panelId: UUID, toIndex index: Int) -> Bool { log.append("index-" + String(index)); return true }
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
@MainActor final class ManagerSpy {
    var focused: UUID?
    func performWhispererAction(_ action: WhispererAction) {
        if case .focus(let tab) = action { focused = tab.panelID }
    }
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
                let clickedNode = node == "boat" ? "mac" : (node == "mac" ? "hetzner" : "boat")
                w.other.whispererLink = clickedNode == "mac" ? nil : WhispererLink(node: clickedNode, sessionID: nil, launchName: "x", projectGroup: nil)
                w.splitTabBar(w.bonsplitController, didRequestNewTab: "terminal", inPane: w.otherPane)
                let otherOK = w.received == w.otherPane && w.log.first == (clickedNode == "mac" ? "generic" : "remote-" + clickedNode)
                if !otherOK { failures += 1 }
                print(otherOK ? "PASS" : "FAIL", "nonfocused", mode, node, w.log)
                let clicked = w.log
                w.log = []
                w.createTerminalToRight(of: w.other.id, inPane: w.otherPane)
                let rightOK = w.received == w.otherPane && w.log == clicked + ["index-2"]
                if !rightOK { failures += 1 }
                print(rightOK ? "PASS" : "FAIL", "right of anchor", mode, node, w.log)
            }
        }
        w.log = []
        w.createTerminalToRight(of: UUID(), inPane: w.otherPane)
        w.createTerminalToRight(of: w.other.id, inPane: w.bonsplitController.focusedPaneId!)
        if !w.log.isEmpty {
            print("FAIL removed or moved tab opened a terminal")
            failures += 1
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
        // A launched shell can split before the next host poll. Neither pane
        // alone identifies the tab until the full host snapshot is unambiguous.
        let split = ["%1", "%2"].map {
            WhispererSession(node: "boat", id: $0, session: "shell-12345678", title: "busy",
                              status: "working", harness: "codex", project: "p", created: 1000, pid: 42, route: "a")
        }
        let opening = WhispererTab(workspaceID: w.id, stableWorkspaceID: w.id, panelID: w.other.id,
                                   workspaceTitle: "remote", title: "shell", selected: false,
                                   link: .init(node: "boat", sessionID: nil, launchName: split[0].session,
                                               projectGroup: nil, route: "a"))
        router.linked = [opening]
        WhispererBridge.shared.machines = [.init(node: "boat", label: "boat.dev", online: true, updatedAt: 1000,
                                                  sessions: split, route: "a")]
        if router.focusWhispererClient(split[0]) || router.focusWhispererClient(split[1]) || router.focused != nil {
            failures += 1
            print("FAIL a split shell cannot be identified by launch name alone")
        }
        WhispererBridge.shared.machines[0].sessions = [split[1]]
        let recognized = router.focusWhispererClient(split[1]) && router.focused == opening.panelID
        let stale = router.focusWhispererClient(split[0])
        if !recognized || stale { failures += 1 }
        print(recognized && !stale ? "PASS" : "FAIL", "focus only the unique current pane")
        var moved = live[1]
        moved.clients = ["ttys000"]
        var original = router.linked[0]
        original.link = .init(node: "mac", sessionID: live[0].stableID, launchName: nil, projectGroup: nil)
        original.localTTY = "ttys000"
        router.linked = [original]
        WhispererBridge.shared.machines = [.init(node: "mac", label: "Mac", online: true, updatedAt: 1000,
                                                  sessions: [live[0], moved])]
        let followedTTY = !router.focusWhispererClient(live[0]) && router.focusWhispererClient(moved)
        if !followedTTY { failures += 1 }
        print(followedTTY ? "PASS" : "FAIL", "current local client overrides the old pane ID")
        if failures != 0 { exit(1) }
    }
}
