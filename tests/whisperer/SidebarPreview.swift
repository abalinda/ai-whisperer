// Built by whisperer/check.sh against the real SwiftUI components.
import AppKit
import SwiftUI

// Intercept only the window ordering calls in this standalone test binary.
// The production inspector still initializes and lays out a real AppKit panel.
@MainActor
@objc(WhispererTestInspectorPanel)
final class NSPanel: AppKit.NSPanel {
    static weak var ordered: NSPanel?
    static var requestedKey = false
    override func orderFront(_ sender: Any?) { Self.ordered = self }
    override func makeKeyAndOrderFront(_ sender: Any?) {
        Self.requestedKey = true
        Self.ordered = self
    }
}

@main
struct SidebarPreview {
    static let sample: [WhispererSnapshot.Machine] = {
        func machine(_ name: String, _ rows: [(String, String, String, String)]) -> WhispererSnapshot.Machine {
            let node = name == "boat.dev" ? "boat" : name.lowercased()
            let sessions = rows.enumerated().map { index, row in
                WhispererSession(node: node, id: "%\(index)", session: row.0, title: row.0, status: row.1,
                                 harness: row.2, project: row.3, created: Int64(index + 1) * 1000, pid: 42)
            }
            return .init(node: node, label: name, online: !rows.isEmpty, updatedAt: 1_000, sessions: sessions)
        }
        return [
            machine("Mac", [
                ("Sidebar layout", "working", "codex", "Whisperer"),
                ("Photo uploads", "needs-you", "claude", "Whisperer"),
                ("Theme switch", "done", "agy", "Design"),
            ]),
            machine("boat.dev", [
                ("Session sync", "done", "codex", "Backend"),
                ("Notifications", "running", "claude", "Backend"),

            ]),
            machine("Hetzner", []),
        ]
    }()

    @MainActor
    static func main() throws {
        guard CommandLine.arguments.count == 4, ["dark", "light"].contains(CommandLine.arguments[2]),
              let width = Int(CommandLine.arguments[3]), (160...800).contains(width) else {
            fatalError("Usage: sidebar-preview <file.png> dark|light <width>")
        }
        let dark = CommandLine.arguments[2] == "dark"
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        app.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        WhispererInspectorWindow.shared.show(node: "boat")
        guard let inspector = NSPanel.ordered, !NSPanel.requestedKey,
              inspector.becomesKeyOnlyIfNeeded, inspector.styleMask.contains(.nonactivatingPanel) else {
            print("FAIL opening a machine inspector requests terminal focus")
            exit(1)
        }
        guard cmuxWindowShouldOwnCloseShortcut(inspector) else {
            print("FAIL the inspector cannot own its close shortcut")
            exit(1)
        }
        inspector.close()
        print("PASS machine inspection leaves terminal focus in place and owns close when key")
        let workspace = UUID()
        let row = sample[0].sessions[0]
        let tabs = [WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                 workspaceTitle: row.project, title: row.title, selected: true,
                                 link: WhispererLink(node: row.node, sessionID: row.stableID,
                                                     launchName: nil, projectGroup: row.groupKey),
                                 paneKey: "left", paneNumber: 1, tabDigit: 1, workspaceDigit: 1, pinned: true),
                    WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                 workspaceTitle: row.project, title: "Terminal", selected: false,
                                 paneKey: "right", paneNumber: 2, workspaceDigit: 1, pinned: true)]
        let view = VStack(spacing: 0) {
            WhispererModeBar(machines: .constant(true), pinned: true, pin: {})
            WhispererSidebar(tabs: tabs, onAction: { _ in }, machines: sample, preview: true)
        }
        .frame(width: CGFloat(width), height: 630)
        let output = URL(fileURLWithPath: CommandLine.arguments[1])
        let window = try render(view, to: output, dark: dark)
        checkFocusedTabMove(in: window)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let stats = try JSONDecoder().decode(WhispererResources.self, from: Data("""
            {"node":"boat","sampledAt":\(now - 3500),"load":1.24,"uptime":410000,"memoryTotal":16000000000,
            "memoryFree":4800000000,"diskTotal":120000000000,"diskFree":82000000000}
            """.utf8))
        var boat = sample[1]
        boat.lastAttempt = now - 8600
        boat.lastSuccess = now - 7900
        let suffix = output.deletingPathExtension()
        _ = try render(WhispererMachineDetails(node: "boat", preview: boat, sample: stats),
                       to: suffix.appendingPathExtension("machine.png"), dark: dark)
        var unavailable = sample[2]
        unavailable.failure = "auth"
        unavailable.lastAttempt = now - 9000
        unavailable.lastSuccess = now - 860000
        let failed = try JSONDecoder().decode(WhispererResources.self, from: Data("""
            {"node":"hetzner","sampledAt":\(now - 3400),"failure":"auth"}
            """.utf8))
        _ = try render(WhispererMachineDetails(node: "hetzner", preview: unavailable, sample: failed),
                       to: suffix.appendingPathExtension("offline.png"), dark: dark)
        let readings = try JSONDecoder().decode([String: WhispererUsage].self, from: Data("""
            {
            "codex":{"host":"mac","provider":"codex","source":"codex","ordinaryUsageAllowed":false,"updatedAt":\(now),
                "groups":[{"spendControlReached":true,"creditBalance":"0","buckets":[
                {"id":"primary","minutes":300,"remainingFraction":0.9,"resetAt":\(now+3400000)}]}]},
            "claude":{"host":"mac","provider":"claude","source":"claude","updatedAt":\(now),
                "groups":[{"buckets":[{"id":"week","name":"all models","remainingFraction":0.64,"resetLabel":"Fri 10am"},
                {"id":"week","name":"Fable","remainingFraction":0.003}]}]},
            "agy":{"host":"mac","provider":"agy","source":"agy","updatedAt":\(now - 91000),
                "groups":[{"name":"Gemini","buckets":[{"id":"gemini-weekly","minutes":10080,"remainingCount":14,"limitCount":60}]}]}
            }
            """.utf8))
        _ = try render(WhispererUsageView(preview: readings), to: suffix.appendingPathExtension("usage.png"), dark: dark)
    }

    @MainActor
    static func render(_ view: some View, to output: URL, dark: Bool) throws -> NSWindow {
        let host = NSHostingView(rootView: view.background(Color(nsColor: .windowBackgroundColor))
            .environment(\.colorScheme, dark ? .dark : .light))
        let window = NSWindow(contentRect: CGRect(origin: .zero, size: host.fittingSize),
                              styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        guard let bitmap = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
            fatalError("Could not allocate the preview bitmap")
        }
        host.cacheDisplay(in: host.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]) else {
            fatalError("Could not encode the preview bitmap")
        }
        try png.write(to: output)
        return window
    }

    @MainActor
    private static func checkFocusedTabMove(in window: NSWindow) {
        let suite = "whisperer-test-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let panel = UUID(), source = UUID(), destination = UUID()
        let sibling = WhispererTab(workspaceID: source, stableWorkspaceID: source, panelID: UUID(),
                                   workspaceTitle: "Source", title: "Shell", selected: false)
        func sidebar(_ workspace: UUID) -> some View {
            let focused = WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: panel,
                                       workspaceTitle: "Work", title: "Editor", selected: true)
            return WhispererSidebar(tabs: [sibling, focused], onAction: { _ in }, machines: [])
                .defaultAppStorage(defaults)
                .frame(width: 260, height: 500)
        }

        let host = NSHostingView(rootView: sidebar(source))
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        func isExpanded(_ id: UUID) -> Bool {
            defaults.string(forKey: "whisperer.openWorkspaces")?.contains(id.uuidString) == true
        }
        precondition(isExpanded(source), "Source must be visible before moving the tab")
        host.rootView = sidebar(destination)
        host.layoutSubtreeIfNeeded()
        precondition(isExpanded(destination), "Moving the focused tab must reveal its new workspace")
        print("Focused tab move reveals the new workspace")
    }
}
