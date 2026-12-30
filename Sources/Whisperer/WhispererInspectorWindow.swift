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
        let window = NSPanel(contentRect: .zero, styleMask: [.titled, .closable, .utilityWindow, .nonactivatingPanel],
                             backing: .buffered, defer: false)
        window.identifier = NSUserInterfaceItemIdentifier("cmux.whispererInspector")
        window.becomesKeyOnlyIfNeeded = true
        window.isFloatingPanel = true
        window.hidesOnDeactivate = true
        let view: NSView
        if let node {
            // The initial panel only has a progress indicator. Fit the returned
            // statistics or error without requiring the user to resize it.
            let content = WhispererMachineDetails(node: node)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { [weak window] size in
                    guard let window, size.width > 0, size.height > 0, window.contentView?.frame.size != size else { return }
                    window.setContentSize(size)
                }
            view = NSHostingView(rootView: content)
        } else {
            view = NSHostingView(rootView: WhispererUsageView())
        }
        window.setContentSize(view.fittingSize)
        window.title = node == nil ? WhispererUsageView.title : WhispererMachineDetails.title
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.delegate = self
        panel = window
        window.center()
        window.orderFront(nil)
    }

    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSPanel else { return }
        window.contentView = nil
        if panel === window { panel = nil }
    }
}
