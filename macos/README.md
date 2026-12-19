# Whisperer Deck for macOS

The AppKit app opens the Mac board in a persistent WebKit window. The server remains a separate process and must serve Deck at `http://127.0.0.1:7777/`. Use the same local board passcode as in a browser. The app stores its own cookies, peers, drafts and workspace state, so the first launch requires a fresh sign-in. Add other machines in Settings.

## Build and install

Requires macOS 13 or newer and Command Line Tools with Swift 6. From the repo root, run:

```sh
./macos/build.sh
./macos/test.sh
mkdir -p "$HOME/Applications"
ditto "local/Whisperer Deck.app" "$HOME/Applications/Whisperer Deck.app"
open "$HOME/Applications/Whisperer Deck.app"
```

Quit an older copy before updating it. The build is local to the Mac's architecture. By default the script signs the app ad hoc for local use. Set `DECK_SIGN_IDENTITY` to a signing identity for a consistent signature across builds. Ad hoc rebuilds can cause macOS to ask again for permission. The test runs an isolated local web fixture in a hidden window. It checks navigation restrictions, WebKit capabilities and shortcut delivery without registering global shortcuts or requesting the microphone.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Show or hide from another app | Control + Option + Space |
| Bring Deck forward and talk | Hold Control + Option + V |
| New workspace with a shell | Command + N |
| Select workspace | Command + 1 through 9 |
| Previous or next workspace | Control + Command + [ or ] |
| Rename workspace | Command + Shift + R |
| Open a shell tab in the current workspace and focused pane | Command + T |
| Close tab | Command + W |
| Reopen last closed tab | Command + Shift + T |
| Session history | Command + Shift + H |
| Show or hide the session sidebar | Command + B |
| Find a session | Command + K |
| Insert a new line in a prompt or compatible terminal | Command + Return |
| Insert a new line in a draft | Option + Return or Shift + Return |
| Move to the start or end of the terminal input line | Command + Left or Right |
| Scroll to the top or bottom of terminal history | Command + Up or Down |
| Select all terminal output or text in the focused field | Command + A |
| Open Settings | Command + , |
| Clear the current terminal input line | Command + Delete |
| Toggle a local draft | Command + L |
| Find text in terminal scrollback | Command + F |
| Next or previous result | Command + G or Command + Shift + G, or Return / Shift + Return in Find |
| Increase, decrease or reset terminal text | Command + =, − or 0 |
| Move a word or delete the previous word | Option + Left, Right or Delete |
| Follow a link or reveal a local path in Finder | Command + click |
| Hide the draft and return to the terminal | Escape |
| Select a tab in the focused pane | Control + 1 through 9 |
| Previous or next tab | Command + Shift + [ or ] |
| Open a shell split right or down | Command + D or Command + Shift + D |
| Move focus to the next pane | Command + ] |
| Remove split | Command + Option + W |
| Toggle terminal and chat | Command + J |
| Reload from the server | Command + R |
| Quit | Command + Q |

In a live terminal, Command + Return inserts a literal line break using bracketed paste. If the foreground program has disabled bracketed paste, Deck leaves its input untouched. Use Command + L to write a multiline draft locally. Programs with custom line editing may interpret movement keys differently.

The red window button hides Deck, keeping it available for the global shortcuts. Use **Whisperer Deck → Enable Global Shortcuts** to turn both shortcuts off. If another app owns a chord, free it and use **Retry Global Shortcuts**. The app registers only these chords via the system hotkey API. Accessibility and Input Monitoring are unnecessary.

## Voice and permissions

Use the mic once while Deck is open to complete the macOS prompt. If you denied access, check **System Settings → Privacy & Security → Microphone**. The app permits microphone requests only from the Mac board's main frame. Camera requests are denied. External web links open in the default browser. A push-to-talk release sends the stop event. Hiding the app, switching apps or sleeping cancels a held recording.

Global shortcuts dispatch one-way `deck-command` events into the board. They require the updated web client on the Mac board. The app never reads the CLI logins or the board passcode. The Dock count reflects the latest number of pending questions in the loaded page and can lag while the window is hidden.
