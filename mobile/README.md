<div align="center">

<img src="public/icon-192.png" width="88" alt="">

# Whisperer mobile

**Follow your agents on your phone and reply from the same tmux sessions you use on your Mac.**

The [native Mac terminal](../whisperer/README.md) and this installable web app share tmux sessions. The web app runs one Node server per machine and needs no web build step.

[![License: MIT](https://img.shields.io/badge/license-MIT-a9560f)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-22%2B-1c211b?logo=nodedotjs&logoColor=white)
![Installable PWA](https://img.shields.io/badge/PWA-installable-1c211b?logo=pwa&logoColor=white)
![Runs on tmux](https://img.shields.io/badge/runs%20on-tmux-1c211b?logo=tmux&logoColor=white)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.webp">
  <img src=".github/assets/hero-light.webp" width="100%" alt="AI Whisperer on a laptop and a phone: one session waits for an answer, two are working, and the chat view shows a live subagent.">
</picture>

<sub>The screenshots come from a demo machine with made-up projects.</sub>

</div>

## About

You start long-running coding agents, then walk away from the desk. AI Whisperer tells you which session needs you, lets you answer its question with one tap, and shows what every other session is doing right now.

It works wherever your agents already run in `tmux`: a laptop, a dev sandbox or an ops server. Each machine runs one small server on `127.0.0.1`. Your phone reaches it over Tailscale or an SSH tunnel, so your session data never passes through a third-party service.

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/phone-board-dark.webp">
        <img src=".github/assets/phone-board-light.webp" width="300" alt="Phone board: a session that needs you, with one-tap answers, above the working sessions.">
      </picture>
      <br><sub><b>Board.</b> Session status at a glance. Answer a permission prompt without opening the session.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/phone-chat-dark.webp">
        <img src=".github/assets/phone-chat-light.webp" width="300" alt="Phone chat: the transcript with tool calls, a running subagent and a Run button on a shell block.">
      </picture>
      <br><sub><b>Chat.</b> The transcript with tool calls, live subagents, model switch and voice input.</sub>
    </td>
  </tr>
</table>

## Using the session board

These controls describe the web interface on phones and desktop browsers. Run the commands in this guide from the `mobile/` directory.

- Desktop opens an [interactive terminal](docs/terminal.md). Type directly at the CLI prompt. The microphone opens voice capture and the pencil opens a draft. Esc hides the draft and returns to the terminal. Use **New → Open a shell** or select a running session. Split right or down to view up to four panes. The last active session and layout return on this device when the hosts reconnect.
- Drag the sidebar edge to resize it or double-click to reset. ⌘B toggles the sidebar. ⌘K opens Find session, where you can search, sort and filter by project, machine or activity.
- Phones open agent sessions in Chat by default. The terminal icon switches views. Each device remembers your choice. Shells and agents without a readable transcript show a terminal.
- On a phone, tap the sliders beside Search to filter by machine or project and choose the session order. Tap the starter field to choose where to send a new request, or use **+** to review permissions and model options.
- Tap **•••** on a session for actions. In Chat, the same menu holds model controls, commands and terminal keys where available. **Settings → Machines** expands each host’s details. Subscription usage is just below.
- Closing the last tab for a session sends it to **History** on this device. The process stays alive until you end it.
- For the phone, open Settings for PWA installation. See the [Whisperer sidebar and shortcuts](../whisperer/README.md) for the Mac terminal.

- **Newest first** orders sessions across machines. Tap **Needs you** to review questions, or **Working** to focus on active sessions. Tap the same filter again to clear it.
- Long-press a session to pin, rename, snooze, hand off, resize, or end it. On desktop, right-click or focus the card and press Shift+F10.
- **Settings → Appearance** switches between System, Light, and Dark. The browser remembers the choice for each board origin.
- Use the picture button, paste, or drop up to four pictures into a reply or a new session. The browser resizes to at most 2048 pixels on the longest side and encodes each picture as PNG or JPEG up to 2 MiB. Pictures stay in the draft until you send. Only attach data appropriate for the selected machine and agent.
- The destination stores the pictures under `~/.ai-whisperer/pictures` and passes their local paths to the agent. New Codex sessions use the CLI image flag. The agent may request permission to read a file. The board removes its copies older than 24 hours on startup and hourly. Agent transcripts and provider retention are separate.

### Local cmux and Codex

Use [Deck Link](docs/cmux.md) to share existing cmux agent tabs and **History → Codex** to find live and saved conversations on connected machines. Choose the host and folder directly from the quick launch dropdowns.

### Browser workspaces

The sidebar shows each workspace’s tab count, hosts, active Git branch and number of agents waiting for you. **⌘N** opens a shell in a new workspace named after the project. Use **⇧⌘R** to rename it or the sidebar **+** to start with a named, empty workspace. **⌘T** opens a shell tab in the focused pane of the current workspace, using the same machine and folder when available. If the folder is outside the machine’s configured list, Deck uses its work root or another configured folder. Use **+** to choose an agent, machine or folder. **⌘K** finds a running session across machines. Opening a session that already has a tab switches to its workspace and pane.

- **⌘1–9** selects a workspace. **⌃1–9** selects a tab in the focused pane. **⌘⇧[** and **⌘⇧]** step through those tabs.
- Drag a tab within its strip to reorder it, onto a different pane’s tab to move it, or onto a workspace in the sidebar to send it there. Drag workspace rows to reorder them.
- **⌘D** opens a new shell to the right. **⇧⌘D** opens one below. The split buttons let you choose a session. Each split has its own tabs. Drag the divider between two panes to resize them or double-click to reset. Each workspace remembers its tabs, selection and layout.
- **⌘W** closes the tab to History. **⇧⌘T** reopens the most recently closed available tab in this workspace. Use **•••** to rename or remove a workspace. Removing a workspace leaves its sessions running and available through **⌘K**.
- Up to eight background terminals stay connected for five minutes to preserve scrollback and make switching fast. Split geometry, drafts and history stay local. On upgrade, a previously shared session stays in the selected workspace if present, otherwise in its first workspace in sidebar order. Logging out clears the local layout.

### Pick up on a phone

Each signed-in desktop publishes workspace names, tab order, active tab and opaque session identifiers to the connected boards. Names are visible to anyone signed into those boards. The first publication waits for all referenced machines to identify their sessions. If another desktop has edited the shared copy, Deck preserves those edits and warns that conflicting edits stayed local.

Open a reachable board on your phone and sign into the machines you use. Choose a workspace to see its available tabs in order, or **All sessions** for the usual session list. The phone can read a remote board’s last synced copy while the Mac is asleep. Your phone selection is independent, and its changes never rewrite the desktop layout. Logging out clears local data and leaves the synced copy on the boards.

Scheduled commands that run in tmux appear as ordinary sessions. You can inspect or change schedules from a terminal on the host. Deck does not read or edit the host’s crontab.

### Inbox and handoffs

- Open **Inbox** from the navigation bar or the session switcher to see questions, unread replies, recent sessions and pins across connected machines. List filters stay in place. A reply is marked read when you reach the bottom of Chat on this device.
- Use **Allow** or **Reject** on a recognized two-way permission prompt. Open other questions to see all the choices. Voice commands like “option two” select a specific choice. Use **Keys** for a literal Enter.
- The browser keeps unsent text locally for up to seven days. Sending a draft or logging out clears it. Pictures are held in memory and disappear on a reload.
- A handoff checks the selected folder, Git origin, branch, revision and local changes. It does not copy edits, fetch commits or modify either checkout. Review any warnings. If you ask to end the original, the board checks for a running destination agent and asks you to confirm before closing the source.
- The board blocks handoffs from an **ops** machine to a **prs** sandbox. Review what you send from other machines. Machine roles cannot classify arbitrary pasted text or pictures.
- Each host reconnects independently. Remote push notifications open the matching session. Direct notification approvals are limited to simple confirmations on the primary machine.

### Codex with a ChatGPT subscription

Install the Codex CLI and run `codex login` on each machine you plan to use. Sign in with ChatGPT and check the machine in Settings. The board runs `codex login status` on each host and only starts Codex with a ChatGPT sign-in. The launch picker uses the CLI model cache when available. Leaving model and permissions unselected uses the CLI defaults.

Codex opens in Chat on phones and Terminal on desktop. Use the arrow keys and Enter for approval prompts, or tap Term to use the full CLI, including `/model`. The board uses `ps` and `lsof` to match the foreground Codex process in each tmux pane to its open CLI transcript under `$CODEX_HOME/sessions` (default `~/.codex/sessions`). If there is no unique match, Chat can only show messages visible in that pane. Status comes from the live terminal.

In **New**, select a machine, Codex and a folder. Check **Resume a specific Codex conversation** to choose a thread by date, ID suffix and opening request. The picker lists up to 40 matching CLI threads from the 300 most recently created rollouts. A thread already open in a detected pane is disabled.

## Features

- **Multi-machine direct PWA:** Monitor and control sessions across multiple hosts (e.g. a PR/dev sandbox and a separate ops/cron VPS) from one phone or desktop UI. The browser talks directly to each machine over Tailscale HTTPS or an SSH tunnel so sensitive host data never transits another machine.
- **Chat + Terminal views:** Incremental JSONL transcript viewer with grouped tool calls, collapsible diffs/outputs, copy buttons on code blocks, timestamps, and an instant toggle to the live ANSI `tmux` terminal.
- **Live subagents:** Card badges, a session tray and a transcript inspector show what each subagent is doing while the main session works.
- **Claude Code, Gemini and Codex** — Start Claude Code, Antigravity (`agy`, Gemini) and OpenAI Codex sessions from the same board. Open [Settings → Subscription usage](docs/usage.md) to check limits reported by each provider on each host.
- **Effortless Model & Effort switching:** Staged bottom sheet with 1-tap presets, combined model + effort updates in one action, per-pane serialized execution, automatic confirmation handling, and cancelable queued switches when a session is busy.
- **Session handoff:** Move a session to another machine or harness. AI Whisperer writes a short brief from the transcript (summarized by Haiku) and adds the git state: uncommitted files, unpushed commits and the open PR.
- **Voice-first control:** Inline thumb-zone voice recorder with a live 5-bar RMS audio meter, tap (hands-free silence stop) or press-and-hold (push-to-talk), and voice commands (`yes`, `no`, `stop`, `use opus high`, `next`, `open <name>`, `on <machine> <prompt>`). Supports proxying to a local [`voiceio`](https://github.com/Hugo0/voiceio) server over Tailscale with automatic fallback to on-box `whisper.cpp`.
- **One-tap `!` command execution:** Shell code blocks in assistant replies include a `▶ Run !` button with a confirmation preview sheet that triggers native `!` bash mode inside the session so the agent sees the full command output directly.
- **PR & CI awareness:** Cached `gh pr list` lookup attaches open `#PR` links and check status dots to worktree session cards.
- **Realtime + Web Push:** Authenticated Server-Sent Events (`/api/events`) with polling fallback, plus zero-dependency RFC 8291/8292 Web Push notifications with quick-answer action buttons on Android Chrome.

## How it works

```mermaid
flowchart LR
    phone["Phone or desktop<br/>installable PWA"]
    subgraph host["Each machine"]
        server["server.mjs<br/>127.0.0.1:7777"]
        tmux["tmux panes"]
        agent["claude / agy"]
        state["hook.sh<br/>~/.ai-whisperer/state"]
    end
    phone -- "Tailscale HTTPS or SSH tunnel" --> server
    server -- "send-keys · capture-pane" --> tmux
    tmux --- agent
    agent -- "hook events" --> state
    state -- "status · transcript path" --> server
    server -- "SSE · Web Push" --> phone
```

1. `install.sh` adds `hook.sh` to the Claude Code hooks. Each hook event lands in a small per-pane state file.
2. `server.mjs` reads those files, the session transcripts and the `tmux` panes, and works out each session's state: working, needs you, or done.
3. The PWA shows that state and sends your answers, prompts and keys back into the pane with `tmux send-keys`.

## Architecture & Security

- Each host runs `server.mjs` bound strictly to `127.0.0.1:7777` under `systemd --user` (`KillMode=process`, so `tmux` sessions outlive restarts).
- Expose each node privately over your tailnet with `tailscale serve` (automatic TLS) or through a local SSH port forward (`ssh-tunnel.sh`).
- Auth uses an scrypt-hashed passcode (`set-passcode`) issuing 30-day HMAC-signed HttpOnly cookies (same-origin) and Bearer tokens (multi-node), with a 5-failure lockout and strict tailnet/localhost CORS allowlisting. Changing the passcode invalidates all sessions immediately.
- All runtime state (`passcode.json`, `cookie-secret`, `vapid.json`, `subscriptions.json`, `prefs.json`) stays outside the repo in `~/.config/ai-whisperer/` (`0600`).

## Setup

### Requirements
- A Linux host with `systemd` (`install.sh` sets up a `systemd --user` service; `install-whisper.sh` also expects Linux tools)
- Node.js 22+
- `tmux`
- `claude` CLI (and optionally `gh` for PR badges, `ffmpeg` + `cmake` for local Whisper)

### Install on a host
```bash
./install.sh --name devbox --role prs
./set-passcode
```

Optional on-box Whisper fallback:
```bash
./install-whisper.sh
```

Expose privately over Tailscale HTTPS:
```bash
tailscale serve --bg --https=443 http://127.0.0.1:7777
```

### Deploy from your laptop
```bash
./deploy.sh devbox --name devbox --role prs   # rsync to the SSH host "devbox", then run install.sh there
./deploy.sh ops --name ops --role ops
```

### SSH tunnel helper (for hosts without Tailscale)
```bash
./ssh-tunnel.sh ops   # any host from your ~/.ssh/config
```
Forwards `127.0.0.1:7778` → remote `127.0.0.1:7777`. Optionally expose it privately over your tailnet from your laptop:
```bash
tailscale serve --bg --https=8443 http://127.0.0.1:7778
```

### Independent voice services

Follow the [per-machine setup](docs/voice.md) for VoiceIO and Whisper. Open a remote board through its own private HTTPS address for access while the Mac sleeps. A tunnel hosted on the Mac requires the Mac to be online.

### Launch permissions

By default, hosts offer the standard permission modes. On a trusted host, set `BOARD_FULL_ACCESS=1` or create `~/.config/ai-whisperer/full-access` and restart the board to opt in. **Anyone who can launch sessions through that board can run unrestricted commands as the host user.** Codex then defaults to bypassing approvals and sandboxing, and agy uses Auto with permission checks skipped. Claude starts in Auto. Selecting Full Access for Claude invokes its separate bypass mode, which can present a consent prompt. You can select a lower mode in New or handoff. Running sessions retain their own permissions.

### Tests

Run `node --test test/*.test.mjs`. With Playwright and Chromium available, run `node test/workspace-smoke.cjs`, `node test/desktop-smoke.cjs`, `node test/phone-smoke.cjs`, `node test/chat-smoke.cjs`, `node test/voice-smoke.cjs` and `node test/terminal-tools-smoke.cjs`. Each script also accepts a path to playwright-core.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `BOARD_CMUX` | auto | Set to 0 to ignore the optional Mac helper |
| `BOARD_FULL_ACCESS` | unset | Set to 1 only on a trusted private board to enable unrestricted launch modes |
| `BOARD_PORT` | `7777` | Loopback HTTP port |
| `BOARD_NODE_NAME` | hostname | Display name for this machine (e.g. `devbox`, `ops`) |
| `BOARD_NODE_ROLE` | `dev` | Role presets (`prs`, `ops`, `local`) |
| `BOARD_WORK_ROOT` | auto (`~/code`, `~/src`, `~/projects`, `~`) | Root folder for sessions & worktrees. Each top-level folder counts as a project; `worktrees/<name>` counts as `<name>` |
| `BOARD_SUBREPOS` | unset | Comma-separated. Set it when the work root is a monorepo: only these subfolders count as their own projects, everything else counts as the root |
| `BOARD_FOLDERS` | unset | Colon-separated extra folders for the New Session picker |
| `BOARD_CORS_ORIGINS` | tailnet + localhost | Comma-separated extra allowed origins |
| `BOARD_VOICEIO_URL` | unset | Tailscale/localhost URL of a `voiceio.server` instance |
| `BOARD_VOICEIO_TOKEN` | unset | Bearer token for `voiceio.server` |
| `BOARD_WHISPER_VOCABULARY` | unset | Extra words (project names, tools) that local Whisper should spell right |

## Roadmap

- Switch between multiple accounts for the same provider

## License

The mobile companion is released under the [MIT License](LICENSE). Copyright © 2026 Aleksandar Balinda.

Bundled dependencies include their license notices in [vendor/ws](vendor/ws/LICENSE) and [public](public/xterm.LICENSE). You may use, copy, change and share this code, also in commercial work, as long as you keep the copyright notice and the license text.

## Disclaimer

- **No warranty.** The software is provided "as is", without warranty of any kind. See [LICENSE](LICENSE) for the full terms.
- **It controls your terminals.** AI Whisperer can type into your `tmux` panes, answer agent prompts and run shell commands. Keep it on a private network (tailnet or SSH tunnel), use a strong passcode, and never expose port `7777` to the public internet.
- **Not affiliated.** This is an independent personal project. It is not affiliated with, endorsed by or sponsored by Anthropic, Google, Tailscale or GitHub. Claude and Claude Code are trademarks of Anthropic, PBC. Gemini and Antigravity are trademarks of Google LLC. Other names belong to their owners.
