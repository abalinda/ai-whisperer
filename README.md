<div align="center">

<img src="public/icon-192.png" width="88" alt="">

# AI Whisperer

**`whisperer_` · Watch and steer your herd of AI coding agents from your phone.**

A mobile-first control deck for Claude Code and Gemini (`agy`) sessions that run in `tmux` on your own machines.<br>
One Node server, no npm dependencies, no build step.

[![License: MIT](https://img.shields.io/badge/license-MIT-a9560f)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-22%2B-1c211b?logo=nodedotjs&logoColor=white)
![Dependencies: 0](https://img.shields.io/badge/dependencies-0-1c211b)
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
      <br><sub><b>Board.</b> Sessions grouped by state. Answer a permission prompt without opening the session.</sub>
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

## Features

- **Multi-machine direct PWA:** Monitor and control sessions across multiple hosts (e.g. a PR/dev sandbox and a separate ops/cron VPS) from one phone or desktop UI. The browser talks directly to each machine over Tailscale HTTPS or an SSH tunnel so sensitive host data never transits another machine.
- **Chat + Terminal views:** Incremental JSONL transcript viewer with grouped tool calls, collapsible diffs/outputs, copy buttons on code blocks, timestamps, and an instant toggle to the live ANSI `tmux` terminal.
- **Live subagents:** Card badges, a session tray and a transcript inspector show what each subagent is doing while the main session works.
- **Claude Code and Antigravity side by side:** Start Claude Code or Antigravity (`agy`, Gemini) sessions from the same board. Your Antigravity quota shows in Settings and when you start or hand off a session.
- **Effortless Model & Effort switching:** Staged bottom sheet with 1-tap presets, combined model + effort updates in one action, per-pane serialized execution, automatic confirmation handling, and cancelable queued switches when a session is busy.
- **Session handoff:** Move a session to another machine or harness. AI Whisperer writes a short brief from the transcript (summarized by Haiku) and adds the git state: uncommitted files, unpushed commits and the open PR.
- **Voice-first control:** Inline thumb-zone voice recorder with a live 5-bar RMS audio meter, tap (hands-free silence stop) or press-and-hold (push-to-talk), and voice commands (`yes`, `no`, `stop`, `use opus high`, `next`, `open <name>`, `on <machine> <prompt>`). Supports proxying to a local [`voiceio`](https://github.com/Hugo0/voiceio) server over Tailscale with automatic fallback to on-box `whisper.cpp`.
- **One-tap `!` command execution:** Shell code blocks in assistant replies include a `▶ Run !` button with a confirmation preview sheet that triggers native `!` bash mode inside the session so the agent sees the full command output directly.
- **Crons & Jobs panel:** Inspects `crontab -l` and recent job logs, triggers manual/dry runs inside `tmux`, and safely pauses/resumes entries with automatic crontab backups.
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

### Optional: `voiceio.server` transcription
Run `python -m voiceio.server` on `127.0.0.1:8788`, expose it privately via `tailscale serve --bg --https=8788 http://127.0.0.1:8788`, and add the URL + token under **Settings → Voice → voiceio server**. If that machine is asleep, transcription falls back to local `whisper-cli` automatically.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `BOARD_PORT` | `7777` | Loopback HTTP port |
| `BOARD_NODE_NAME` | hostname | Display name for this machine (e.g. `devbox`, `ops`) |
| `BOARD_NODE_ROLE` | `dev` | Role presets (`prs`, `ops`, `local`) |
| `BOARD_WORK_ROOT` | auto (`~/code`, `~/src`, `~/projects`, `~`) | Root folder for sessions & worktrees. Each top-level folder counts as a project; `worktrees/<name>` counts as `<name>` |
| `BOARD_SUBREPOS` | unset | Comma-separated. Set it when the work root is a monorepo: only these subfolders count as their own projects, everything else counts as the root |
| `BOARD_FOLDERS` | unset | Colon-separated extra folders for the New Session picker |
| `BOARD_CORS_ORIGINS` | tailnet + localhost | Comma-separated extra allowed origins |
| `BOARD_DRY_RUN_PATTERN` | unset | Regex. Cron jobs whose command matches it get a **Dry run** button that appends `--dry-run` |
| `BOARD_VOICEIO_URL` | unset | Tailscale/localhost URL of a `voiceio.server` instance |
| `BOARD_VOICEIO_TOKEN` | unset | Bearer token for `voiceio.server` |
| `BOARD_WHISPER_VOCABULARY` | unset | Extra words (project names, tools) that local Whisper should spell right |

## Roadmap

- Multi-harness adapter layer (`claude`, `agy` / Gemini, `codex`) over the shared `tmux` session bus
- Multiple account/subscription profiles (`CLAUDE_CONFIG_DIR`, Google OAuth, API keys) with unified quota visibility

## License

Released under the [MIT License](LICENSE). Copyright © 2026 Aleksandar Balinda.

Every source file carries an `SPDX-License-Identifier: MIT` header. You may use, copy, change and share this code, also in commercial work, as long as you keep the copyright notice and the license text.

## Disclaimer

- **No warranty.** The software is provided "as is", without warranty of any kind. See [LICENSE](LICENSE) for the full terms.
- **It controls your terminals.** AI Whisperer can type into your `tmux` panes, answer agent prompts and run shell commands. Keep it on a private network (tailnet or SSH tunnel), use a strong passcode, and never expose port `7777` to the public internet.
- **Not affiliated.** This is an independent personal project. It is not affiliated with, endorsed by or sponsored by Anthropic, Google, Tailscale or GitHub. Claude and Claude Code are trademarks of Anthropic, PBC. Gemini and Antigravity are trademarks of Google LLC. Other names belong to their owners.
