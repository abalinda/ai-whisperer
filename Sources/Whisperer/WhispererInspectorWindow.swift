import AppKit
import SwiftUI

/// Command palette inspectors remain reachable with a hidden sidebar.
@MainActor
final class WhispererInspectorWindow: NSObject, NSWindowDelegate {
    static let shared = WhispererInspectorWindow()
    private var panel: NSPanel?

    func show(node: String?) {
        WhispererBridge.shared.startIfNeeded()
        panel?.close()
        let view: NSView
        if let node {
            view = NSHostingView(rootView: WhispererMachineDetails(node: node))
        } else {
            view = NSHostingView(rootView: WhispererUsageView())
        }
        let window = NSPanel(contentRect: NSRect(origin: .zero, size: view.fittingSize),
                             styleMask: [.titled, .closable, .utilityWindow], backing: .buffered, defer: false)
        window.title = node == nil ? WhispererUsageView.title : WhispererMachineDetails.title
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.delegate = self
        panel = window
        window.center()
        window.makeKeyAndOrderFront(nil)
    }

    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSPanel else { return }
        window.contentView = nil
        if panel === window { panel = nil }
    }
}
