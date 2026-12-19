// SPDX-License-Identifier: MIT
import AppKit

let app = NSApplication.shared
let delegate = App(deck: Deck(board: .local, store: .default()))
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
