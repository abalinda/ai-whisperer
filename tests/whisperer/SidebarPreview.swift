// swiftc -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk Sources/Whisperer/Whisperer{Session,Sidebar}.swift tests/whisperer/SidebarPreview.swift -o /tmp/sidebar-preview
// /tmp/sidebar-preview /tmp/sidebar.png dark 285
import AppKit
import SwiftUI

@main
struct SidebarPreview {
    static let sample: [WhispererSnapshot.Machine] = {
        func machine(_ name: String, _ rows: [(String, String, String, String)]) -> WhispererSnapshot.Machine {
            let sessions = rows.enumerated().map { index, row in
                WhispererSession(node: name, id: "%\(index)", session: row.0, title: row.0, status: row.1,
                                 harness: row.2, project: row.3, created: Int64(index + 1), pid: 42)
            }
            return .init(node: name, label: name, online: !rows.isEmpty, updatedAt: 1_000, sessions: sessions)
        }
        return [
            machine("Mac", [
                ("sidebar-layout", "working", "codex", "desktop"),
                ("review-photo-uploads", "needs-you", "claude", "mobile"),
                ("theme-switch", "done", "agy", "design"),
            ]),
            machine("Development", [
                ("session-sync", "needs-you", "codex", "server"),
                ("test-notifications", "running", "claude", "companion"),
                ("diagnostics", "shell", "shell", "tools"),
            ]),
            machine("Office", []),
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
        let view = WhispererSidebar(onOpen: { _ in }, onClose: {}, previewMachines: sample)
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
    }
}
