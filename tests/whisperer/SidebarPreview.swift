// swiftc -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk Sources/Whisperer/Whisperer{Session,Sidebar}.swift tests/whisperer/SidebarPreview.swift -o /tmp/sidebar-preview
// /tmp/sidebar-preview /tmp/sidebar.png dark 285
import AppKit
import SwiftUI

@main
struct SidebarPreview {
    static let sample: [WhispererSnapshot.Machine] = {
        func machine(_ name: String, _ rows: [(String, String, String, String)]) -> WhispererSnapshot.Machine {
            let node = name == "boat.dev" ? "boat" : name.lowercased()
            let sessions = rows.enumerated().map { index, row in
                WhispererSession(node: node, id: "%\(index)", session: row.0, title: row.0, status: row.1,
                                 harness: row.2, project: row.3, created: Int64(index + 1), pid: 42)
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
        let workspace = UUID()
        let row = sample[0].sessions[0]
        let tabs = [WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                 workspaceTitle: row.project, title: row.title, selected: true,
                                 link: WhispererLink(node: row.node, sessionID: row.stableID,
                                                     launchName: nil, projectGroup: row.groupKey)),
                    WhispererTab(workspaceID: workspace, stableWorkspaceID: workspace, panelID: UUID(),
                                 workspaceTitle: row.project, title: "Terminal", selected: false)]
        let view = WhispererSidebar(tabs: tabs, onAction: { _ in }, onClose: {}, previewMachines: sample)
            .frame(width: CGFloat(width), height: 590)
            .background(Color(nsColor: .windowBackgroundColor))
            .environment(\.colorScheme, dark ? .dark : .light)
        // NSHostingView captures the AppKit-backed text field and segmented control.
        let host = NSHostingView(rootView: view)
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
        try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
        checkFocusedTabMove(in: window)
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
            return WhispererSidebar(tabs: [sibling, focused], onAction: { _ in }, onClose: {})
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
