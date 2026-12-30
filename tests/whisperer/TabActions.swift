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
    var log: [String] = []
    init(_ manager: ManagerSpy) { self.owningTabManager = manager }
    func newTerminalSurface(inPane: UUID, focus: Bool? = nil, initialInput: String? = nil, inheritWorkingDirectoryFallback: Bool) -> TerminalPanel? {
        log.append("generic")
        return TerminalPanel()
    }
    func newBrowserSurface(inPane: UUID) -> TerminalPanel? { preconditionFailure("Not a terminal") }
    func joinNewPanelIntoCanvasPane(_ panelID: UUID, anchor: UUID) { log.append("join") }
}
final class ManagerSpy {
    var tabs: [WorkspaceSpy] = []
    func selectWorkspace(_ workspace: WorkspaceSpy) { }
    func newWhispererShell(node: String, in workspace: WorkspaceSpy) -> TerminalPanel? {
        workspace.log.append("remote-" + node)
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
                let group = WhispererTree.Group(id: "one", node: node, title: "one", workspaceID: w.id, rows: [])
                w.log = []
                w.newTerminalSurfaceInFocusedPane(focus: true)
                let keyboard = w.log
                w.log = []
                router.sidebar(.newTab(group))
                let sidebar = w.log
                w.log = []
                w.splitTabBar(w.bonsplitController, didRequestNewTab: "terminal", inPane: w.bonsplitController.focusedPaneId!)
                let strip = w.log
                let ok = keyboard == sidebar && sidebar == strip &&
                    keyboard.first == (node == "mac" ? "generic" : "remote-" + node)
                if !ok { failures += 1 }
                print(ok ? "PASS" : "FAIL", mode, node, "keyboard", keyboard, "sidebar", sidebar, "strip", strip)
            }
        }
        if failures != 0 { exit(1) }
    }
}
