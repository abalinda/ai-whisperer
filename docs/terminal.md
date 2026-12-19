# Interactive terminal

On desktop, focus the terminal and type directly. Each visible terminal uses its own xterm.js emulator, WebSocket and tmux control client. The focused pane receives keystrokes, including Ctrl-C, Ctrl-K and pasted text. On mobile, Chat and the snapshot terminal still work without downloading the emulator.

On Mac, **⌘Return** inserts a new line in drafts, Chat and prompts. A terminal must have bracketed paste enabled to receive a literal line break. Otherwise use **⌘L** for a local draft. **⌘←** and **⌘→** send Ctrl-A and Ctrl-E. **⌘↑** and **⌘↓** scroll to the top and bottom of the terminal buffer.

**⌘Delete** clears the current input line in shells with standard line editing. Deck sends Ctrl-E followed by Ctrl-U to the focused terminal. Programs with custom key bindings can interpret those keys differently.

**⌘F** searches the focused terminal’s scrollback. Use Enter or Shift+Enter to cycle through results and Escape to close. **⌘=**, **⌘−** and **⌘0** adjust or reset text size across panes. Option+Left and Option+Right send the usual shell word movements. Option+Delete sends Ctrl-W. Use **⌘C** on selected text and **⌘V** to paste plain text.

Command-click or Control-click an HTTP(S) URL to open it. In the native app, clicking a local path with the same modifier reveals an existing item under your home directory in Finder. Remote and browser paths copy to the clipboard.

For long remote prompts, **⌘L** opens a local draft so each keystroke appears immediately. Escape hides the draft. See [terminal latency measurements](latency.md) for the host results.

## Host requirements

- Use the updated server on each machine, with Node 22+ and tmux 3.3 or later. The integration tests cover tmux 3.4 and 3.8a.
- If using a reverse proxy, preserve the original Host and Origin headers and forward WebSocket upgrade requests for `/api/terminal` and `/api/voice`, including any board path prefix. Keep the board private.
- Deploy `workspace-store.mjs`, `terminal.mjs`, `vendor/ws/` and all files in `public/` with the server. No npm install or public CDN is needed for the terminal.
- The primary app uses its login cookie. A peer requires a permitted origin and its own bearer token, sent in the initial WebSocket message. The server periodically rechecks authorization and closes idle broken connections.

## Behavior and limitations

Opening a pane restores its current screen and up to 400 rows of scrollback. Subsequent output comes from tmux control mode. The emulator keeps up to 5,000 lines while connected. A resize or reconnect reconstructs the screen from tmux. In full-screen applications some transient styling can differ until the next redraw.

Deck attaches without selecting a different tmux window. During a window, sidebar or split resize, Deck sends the available columns and rows to tmux with `refresh-client -C`. With the default `latest` policy, a shared terminal can reflow for other attached clients too. Deck leaves the host’s window sizing policy intact. If a manual size or another client keeps the grid wider, Deck scales it to keep the last column visible. Use the session menu to release a manual width. Deck splits display independent existing tmux panes. They do not restructure the host's tmux layout.

Keys go directly to the selected tmux pane. They bypass the line composer and act immediately, including at interactive prompts. Terminal input is disabled while reconnecting. Input is never replayed automatically. After a disconnect, check the current prompt before retrying. Changes to the target pane or enabling tmux input synchronization block direct terminal input. Detaching a Deck client leaves the process running under normal tmux settings.

For unavailable or older servers, Deck falls back to terminal snapshots. Check the peer server version, login, proxy WebSocket support, and tmux installation if the connection does not recover.

## Vendored libraries

- `public/xterm.js`, `public/xterm.css`, `public/xterm.LICENSE` come from `@xterm/xterm@6.0.0` (MIT), using `lib/xterm.js`, `css/xterm.css` and `LICENSE` from the npm archive.
- `vendor/ws/` contains the CommonJS server and client from `ws@8.23.4` (MIT). The archive files are `index.js`, `lib/`, `package.json` and `LICENSE`.

Run `node --test test/terminal.test.mjs` to verify the socket protocol, authentication, and a temporary isolated tmux server. The last test skips when a suitable tmux is unavailable.
