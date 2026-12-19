// SPDX-License-Identifier: MIT
import AppKit
import WebKit

func check(_ condition: Bool, _ message: String) {
    if !condition {
        print("FAIL: \(message)")
        exit(1)
    }
}

for path in ["", "/", "/index.html", "/#p=primary%3A%251", "/#settings"] {
    check(Board.local.permits(URL(string: "http://127.0.0.1:7777" + path)), "rejected board path \(path)")
}
for blocked in ["http://localhost:7777/", "http://127.0.0.1:7777/api/pane",
                "http://127.0.0.1:7778/", "https://127.0.0.1:7777/",
                "http://127.0.0.1:7777@example.org/", "http://someone@127.0.0.1:7777/",
                "file:///index.html", "data:text/html,test"] {
    check(!Board.local.permits(URL(string: blocked)), "accepted \(blocked)")
}
print("Origin checks passed")
check(FinderLink.localFile("~/../") == nil, "path escaped the user's home")
for invalid in ["/etc/hosts", "file:///etc/hosts", "https://invalid.example", "src/main.swift", "~/test\nfile"] {
    check(FinderLink.localFile(invalid) == nil, "accepted non-local link")
}
let project = FileManager.default.currentDirectoryPath
if project.hasPrefix(FileManager.default.homeDirectoryForCurrentUser.path + "/") {
    check(FinderLink.localFile(project + "/macos/Deck.swift") != nil, "local file path")
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let fixture = Board(url: URL(string: CommandLine.arguments[1])!)
let deck = Deck(board: fixture, store: .nonPersistent())
let delegate = App(deck: deck)
delegate.buildMenus()
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 700),
                      styleMask: [.titled], backing: .buffered, defer: false)
window.contentView = deck.view
deck.onFailure = { check(false, "load failed") }
deck.onLoad = {
    Task { @MainActor in
        do {
            let features = try await deck.view.evaluateJavaScript("""
                [window.__DECK_MAC__ === true, window.isSecureContext, !!navigator.mediaDevices?.getUserMedia,
                 !!window.MediaRecorder, !!window.WebSocket, !!window.AudioContext, !!window.ResizeObserver]
                """)
            check(features as? [Bool] == Array(repeating: true, count: 7), "missing WebKit feature \(String(describing: features))")
            for action in ["close", "reopen", "voice-start", "voice-stop"] { deck.send(action) }
            let keys: [(String, NSEvent.ModifierFlags, UInt16, String)] = [
                (",", .command, 43, "settings"),
                ("\r", .command, 36, "insert-newline"),
                ("f", .command, 3, "terminal-find"),
                ("g", .command, 5, "terminal-find-next"),
                ("G", [.command, .shift], 5, "terminal-find-previous"),
                ("=", .command, 24, "terminal-zoom-in"),
                ("-", .command, 27, "terminal-zoom-out"),
                ("0", .command, 29, "terminal-zoom-reset"),
                ("n", .command, 45, "new-workspace"),
                ("t", .command, 17, "new"),
                ("1", .command, 18, "workspace-1"),
                ("2", .control, 19, "tab-2"),
                ("w", .command, 13, "close"),
                ("T", [.command, .shift], 17, "reopen"),
                ("D", [.command, .shift], 2, "split-down"),
                ("]", .command, 30, "focus-next-pane"),
                ("}", [.command, .shift], 30, "next"),
                ("{", [.command, .shift], 33, "previous")
            ]
            for (key, modifiers, keyCode, action) in keys {
                let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers,
                                             timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: 0,
                                             context: nil, characters: key, charactersIgnoringModifiers: key,
                                             isARepeat: false, keyCode: keyCode)!
                check(app.mainMenu!.performKeyEquivalent(with: event), "shortcut for \(action)")
            }
            let events = try await deck.view.evaluateJavaScript("window.actions")
            check(events as? [String] == ["close", "reopen", "voice-start", "voice-stop"] + keys.map { $0.3 }, "commands \(String(describing: events))")
            _ = try await deck.view.evaluateJavaScript("window.location.hash = 'p=primary%3A%251'; true")
            try await Task.sleep(for: .milliseconds(100))
            check(deck.view.url?.fragment != nil, "hash navigation")
            _ = try await deck.view.evaluateJavaScript("window.location.href = 'http://127.0.0.1:1/'; true")
            try await Task.sleep(for: .milliseconds(250))
            check(fixture.permits(deck.view.url) && deck.ready, "did not block off-origin navigation")
            print("Isolated WKWebView checks passed")
            exit(0)
        } catch {
            check(false, "WebKit error \(error)")
        }
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 12) { check(false, "timed out") }
deck.load()
app.run()
