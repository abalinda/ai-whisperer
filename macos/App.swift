// SPDX-License-Identifier: MIT
import AppKit
import WebKit

@MainActor
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private let deck: Deck
    private let hotKeys = HotKeys()
    private var hotKeyItem: NSMenuItem!
    private let disabledKey = "DisableGlobalHotKeys"
    private var talking = false
    private var titleObserver: NSKeyValueObservation?
    private var reconnectTimer: Timer?
    private var retries = 0
    private lazy var retry = NSButton(title: "Reconnect to Deck", target: self, action: #selector(reload))

    init(deck: Deck) {
        self.deck = deck
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenus()
        let size = NSSize(width: 1220, height: 820)
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Whisperer Deck"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.collectionBehavior = [.moveToActiveSpace, .fullScreenPrimary]
        window.contentMinSize = NSSize(width: 520, height: 340)
        window.center()
        window.setFrameAutosaveName("DeckWorkspace")
        window.contentView = deck.view
        deck.view.underPageBackgroundColor = .windowBackgroundColor
        deck.onFailure = { [weak self] in self?.offline() }
        deck.onLoad = { [weak self] in self?.connected() }
        titleObserver = deck.view.observe(\.title, options: [.new]) { view, _ in
            MainActor.assumeIsolated {
                // The web app prefixes the document title with the count of outstanding questions.
                let number = (view.title ?? "").firstMatch(of: #/^\(([0-9]+)\) /#)?.1
                NSApp.dockTile.badgeLabel = number.map(String.init)
            }
        }
        hotKeys.onKey = { [weak self] key, down in self?.pressed(key, down: down) }
        if !UserDefaults.standard.bool(forKey: disabledKey) { enableHotKeys() }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(cancelVoice),
            name: NSWorkspace.willSleepNotification, object: nil)
        showDeck()
        deck.load()
    }

    private func offline() {
        cancelVoice()
        NSApp.dockTile.badgeLabel = nil
        let message = NSTextField(labelWithString: "Can’t reach the local Deck server at 127.0.0.1:7777")
        message.font = .preferredFont(forTextStyle: .headline)
        let stack = NSStackView(views: [message, retry])
        stack.orientation = .vertical
        stack.spacing = 14
        let background = NSView(frame: window.contentView!.bounds)
        background.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: background.centerXAnchor),
                                     stack.centerYAnchor.constraint(equalTo: background.centerYAnchor)])
        window.contentView = background
        window.makeFirstResponder(retry)
        reconnectTimer?.invalidate()
        reconnectTimer = Timer.scheduledTimer(timeInterval: min(30, pow(2, Double(retries))), target: self,
                                               selector: #selector(reload), userInfo: nil, repeats: false)
        retries = min(retries + 1, 5)
    }

    private func connected() {
        reconnectTimer?.invalidate()
        retries = 0
        if window.contentView !== deck.view { window.contentView = deck.view }
        window.makeFirstResponder(deck.view)
    }

    @objc private func reload() {
        cancelVoice()
        reconnectTimer?.invalidate()
        if deck.ready { deck.view.reloadFromOrigin() }
        else if !deck.view.isLoading { deck.load() }
    }

    @objc private func showDeck() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(deck.ready ? deck.view : retry)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showDeck()
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        cancelVoice()
        NSApp.hide(nil)
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        cancelVoice()
        hotKeys.stop()
    }

    func applicationDidResignActive(_ notification: Notification) { cancelVoice() }
    func applicationWillHide(_ notification: Notification) { cancelVoice() }

    @objc private func cancelVoice() {
        if talking { deck.send("voice-cancel") }
        talking = false
    }

    private func pressed(_ key: HotKeys.Key, down: Bool) {
        if key == .toggle {
            if down {
                if NSApp.isActive && window.isKeyWindow { NSApp.hide(nil) }
                else { showDeck() }
            }
        } else if down {
            showDeck()
            guard deck.ready else { NSSound.beep(); return }
            talking = true
            deck.send("voice-start")
        } else if talking {
            talking = false
            deck.send("voice-stop")
        }
    }

    private func enableHotKeys() {
        let registered = hotKeys.start()
        hotKeyItem.state = registered ? .on : .off
        hotKeyItem.title = registered ? "Enable Global Shortcuts" : "Retry Global Shortcuts (Unavailable)"
    }

    @objc private func toggleHotKeys() {
        if hotKeyItem.state == .on {
            cancelVoice()
            hotKeys.stop()
            hotKeyItem.state = .off
            UserDefaults.standard.set(true, forKey: disabledKey)
        } else {
            enableHotKeys()
            UserDefaults.standard.removeObject(forKey: disabledKey)
        }
    }

    @objc private func command(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String else { return }
        guard deck.ready else { NSSound.beep(); return }
        deck.send(action)
    }

    // xterm paints selection on the terminal grid. It isn't a native text selection.
    @objc private func selectContent(_ sender: NSMenuItem) {
        guard deck.ready, deck.board.permits(deck.view.url) else { return }
        deck.view.evaluateJavaScript("window.DeckTerminal?.selectAll?.()") { result, _ in
            if result as? Bool != true {
                NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: sender)
            }
        }
    }

    @objc private func copySelection(_ sender: NSMenuItem) {
        guard deck.ready, deck.board.permits(deck.view.url) else { return }
        deck.view.evaluateJavaScript("window.DeckTerminal?.selection?.()") { value, _ in
            guard let text = value as? String, !text.isEmpty else {
                NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: sender)
                return
            }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }
    }

    func buildMenus() {
        let main = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let item = main.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            item.submenu = menu
            return menu
        }
        func commandItem(_ menu: NSMenu, _ title: String, _ action: String, _ key: String,
                         _ mask: NSEvent.ModifierFlags = .command) {
            let item = menu.addItem(withTitle: title, action: #selector(command(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = mask
            item.representedObject = action
            item.target = self
        }

        let app = submenu("Whisperer Deck")
        app.addItem(withTitle: "About Whisperer Deck", action: #selector(NSApp.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        commandItem(app, "Settings…", "settings", ",")
        app.addItem(.separator())
        hotKeyItem = app.addItem(withTitle: "Enable Global Shortcuts", action: #selector(toggleHotKeys), keyEquivalent: "")
        hotKeyItem.target = self
        app.addItem(withTitle: "Show or hide    ⌃⌥Space", action: nil, keyEquivalent: "")
        app.addItem(withTitle: "Hold to talk    ⌃⌥V", action: nil, keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Whisperer Deck", action: #selector(NSApp.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Whisperer Deck", action: #selector(NSApp.terminate(_:)), keyEquivalent: "q")

        let workspace = submenu("Workspace")
        commandItem(workspace, "New Workspace", "new-workspace", "n")
        commandItem(workspace, "Rename Workspace", "rename-workspace", "R", [.command, .shift])
        commandItem(workspace, "Previous Workspace", "previous-workspace", "[", [.command, .control])
        commandItem(workspace, "Next Workspace", "next-workspace", "]", [.command, .control])
        for i in 1...9 { commandItem(workspace, "Workspace \(i)", "workspace-\(i)", String(i)) }

        let session = submenu("Session")
        commandItem(session, "New Session", "new", "t")
        commandItem(session, "Search Sessions", "search", "k")
        commandItem(session, "Close Session", "close", "w")
        commandItem(session, "Reopen Closed Session", "reopen", "T", [.command, .shift])
        commandItem(session, "Session History", "history", "H", [.command, .shift])
        session.addItem(.separator())
        commandItem(session, "Previous Session", "previous", "{", [.command, .shift])
        commandItem(session, "Next Session", "next", "}", [.command, .shift])
        for i in 1...9 { commandItem(session, "Tab \(i)", "tab-\(i)", String(i), .control) }

        let edit = submenu("Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(copySelection(_:)), keyEquivalent: "c").target = self
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(selectContent(_:)), keyEquivalent: "a").target = self
        edit.addItem(.separator())
        commandItem(edit, "Toggle Local Draft", "draft", "l")
        commandItem(edit, "Insert New Line", "insert-newline", "\r")
        commandItem(edit, "Find in Terminal", "terminal-find", "f")
        commandItem(edit, "Find Next", "terminal-find-next", "g")
        commandItem(edit, "Find Previous", "terminal-find-previous", "G", [.command, .shift])

        let view = submenu("View")
        commandItem(view, "Larger Terminal Text", "terminal-zoom-in", "=")
        commandItem(view, "Smaller Terminal Text", "terminal-zoom-out", "-")
        commandItem(view, "Reset Terminal Text", "terminal-zoom-reset", "0")
        view.addItem(.separator())
        commandItem(view, "Toggle Terminal and Chat", "toggle-mode", "j")
        view.addItem(.separator())
        commandItem(view, "Split Right", "split-right", "d")
        commandItem(view, "Split Down", "split-down", "D", [.command, .shift])
        commandItem(view, "Focus Next Pane", "focus-next-pane", "]")
        commandItem(view, "Remove Split", "unsplit", "w", [.command, .option])
        view.addItem(.separator())
        view.addItem(withTitle: "Reload Deck", action: #selector(reload), keyEquivalent: "r").target = self
        view.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
            .keyEquivalentModifierMask = [.command, .control]

        let windows = submenu("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "Show Whisperer Deck", action: #selector(showDeck), keyEquivalent: "").target = self
        NSApp.windowsMenu = windows
        NSApp.mainMenu = main
    }
}
