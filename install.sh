#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Install ai-whisperer on this machine: the Claude Code hooks and an always-on board service.
# Safe to run again; run it after every update of the files.
# Usage: ./install.sh [--name <node-name>] [--role <role>] [--port <port>]
set -euo pipefail

BOARD_NODE_NAME="${BOARD_NODE_NAME:-}"
BOARD_NODE_ROLE="${BOARD_NODE_ROLE:-}"
BOARD_PORT="${BOARD_PORT:-7777}"

while [ $# -gt 0 ]; do
	case "$1" in
		--name)
			[ $# -ge 2 ] || { echo "Missing value for --name"; exit 1; }
			BOARD_NODE_NAME="$2"
			shift 2
			;;
		--role)
			[ $# -ge 2 ] || { echo "Missing value for --role"; exit 1; }
			BOARD_NODE_ROLE="$2"
			shift 2
			;;
		--port)
			[ $# -ge 2 ] || { echo "Missing value for --port"; exit 1; }
			BOARD_PORT="$2"
			shift 2
			;;
		-h|--help)
			echo "Usage: $0 [--name <name>] [--role <role>] [--port <port>]"
			exit 0
			;;
		*)
			echo "Unknown option: $1"
			exit 1
			;;
	esac
done

BOARD_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

find_node() {
	if command -v node >/dev/null 2>&1; then
		command -v node
		return 0
	fi
	for candidate in "$HOME/.local/bin/node" "/usr/local/bin/node" "/usr/bin/node"; do
		if [ -x "$candidate" ]; then
			echo "$candidate"
			return 0
		fi
	done
	return 1
}

NODE="$(find_node)" || { echo "node is missing. Install Node 22 or newer first."; exit 1; }
NODE_BIN_DIR="$(dirname "$NODE")"
export PATH="$NODE_BIN_DIR:$HOME/.gemini/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

find_agy() {
	if command -v agy >/dev/null 2>&1; then
		command -v agy
		return 0
	fi
	for candidate in "$HOME/.local/bin/agy" "$HOME/.gemini/bin/agy" "/opt/homebrew/bin/agy" "/usr/local/bin/agy"; do
		if [ -x "$candidate" ]; then
			echo "$candidate"
			return 0
		fi
	done
	return 1
}

command -v tmux >/dev/null || { echo "tmux is missing: sudo apt-get install -y tmux"; exit 1; }
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || { echo "Node 22 or newer is needed (found $("$NODE" -v))."; exit 1; }

echo "→ Claude Code hooks in ~/.claude/settings.json"
mkdir -p ~/.claude
[ -f ~/.claude/settings.json ] && cp ~/.claude/settings.json ~/.claude/settings.json.bak-ai-whisperer
HOOK="$BOARD_DIR/hook.sh" "$NODE" -e '
const fs = require("node:fs"), file = require("node:os").homedir() + "/.claude/settings.json"
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
settings.hooks ??= {}
for (const event of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop", "Notification", "Stop", "SessionEnd"]) {
	const groups = (settings.hooks[event] ??= [])
	const present = groups.some((g) => (g.hooks || []).some((h) => h.command === process.env.HOOK))
	if (!present) groups.push({ hooks: [{ type: "command", command: process.env.HOOK, timeout: 5 }] })
}
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n")
'

if AGY_BIN="$(find_agy)"; then
	echo "→ Antigravity (agy) hooks & title bridge ($AGY_BIN)"
	chmod +x "$BOARD_DIR/agy-hook.sh" "$BOARD_DIR/agy-title.sh"
	mkdir -p ~/.gemini/config ~/.gemini/antigravity-cli ~/.config/ai-whisperer
	chmod 700 ~/.config/ai-whisperer
	[ -f ~/.gemini/config/hooks.json ] && cp ~/.gemini/config/hooks.json ~/.gemini/config/hooks.json.bak-ai-whisperer
	[ -f ~/.gemini/antigravity-cli/settings.json ] && cp ~/.gemini/antigravity-cli/settings.json ~/.gemini/antigravity-cli/settings.json.bak-ai-whisperer
	AGY_HOOK="$BOARD_DIR/agy-hook.sh" AGY_TITLE="$BOARD_DIR/agy-title.sh" "$NODE" -e '
const fs = require("node:fs"), path = require("node:path"), home = require("node:os").homedir()

const hooksFile = path.join(home, ".gemini", "config", "hooks.json")
const hooks = fs.existsSync(hooksFile) ? JSON.parse(fs.readFileSync(hooksFile, "utf8")) : {}
const hookCmd = process.env.AGY_HOOK
hooks["ai-whisperer"] = {
	SessionStart: [{ type: "command", command: hookCmd, timeout: 5 }],
	PreInvocation: [{ type: "command", command: hookCmd, timeout: 5 }],
	PreToolUse: [{ matcher: "*", type: "command", command: hookCmd, timeout: 5 }],
	PostToolUse: [{ matcher: "*", type: "command", command: hookCmd, timeout: 5 }],
	Stop: [{ type: "command", command: hookCmd, timeout: 5 }],
}
fs.writeFileSync(hooksFile, JSON.stringify(hooks, null, 2) + "\n")

const settingsFile = path.join(home, ".gemini", "antigravity-cli", "settings.json")
const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) : {}
const titleCmd = process.env.AGY_TITLE
const prevCmd = settings?.title?.command
if (prevCmd && typeof prevCmd === "string" && prevCmd.trim() && prevCmd.trim() !== titleCmd) {
	const prevFile = path.join(home, ".config", "ai-whisperer", "agy-prev-title.cmd")
	fs.writeFileSync(prevFile, prevCmd.trim() + "\n", { mode: 0o600 })
}
settings.title = { type: "command", command: titleCmd, enabled: true }
fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + "\n")
'
fi

echo "→ board service"
mkdir -p ~/.config/systemd/user
ENV_LINES="Environment=\"PATH=$NODE_BIN_DIR:$HOME/.gemini/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin\""
ENV_LINES+=$'\n'"Environment=\"BOARD_PORT=$BOARD_PORT\""
[ -n "$BOARD_NODE_NAME" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_NODE_NAME=$BOARD_NODE_NAME\""
[ -n "$BOARD_NODE_ROLE" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_NODE_ROLE=$BOARD_NODE_ROLE\""
[ -n "${BOARD_WORK_ROOT:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_WORK_ROOT=$BOARD_WORK_ROOT\""
[ -n "${BOARD_CORS_ORIGINS:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_CORS_ORIGINS=$BOARD_CORS_ORIGINS\""
[ -n "${BOARD_SUBREPOS:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_SUBREPOS=$BOARD_SUBREPOS\""
[ -n "${BOARD_FOLDERS:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_FOLDERS=$BOARD_FOLDERS\""
[ -n "${BOARD_WHISPER_VOCABULARY:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_WHISPER_VOCABULARY=$BOARD_WHISPER_VOCABULARY\""
[ -n "${BOARD_DRY_RUN_PATTERN:-}" ] && ENV_LINES+=$'\n'"Environment=\"BOARD_DRY_RUN_PATTERN=$BOARD_DRY_RUN_PATTERN\""

cat > ~/.config/systemd/user/ai-whisperer.service <<UNIT
[Unit]
Description=ai-whisperer: phone control board for Claude Code sessions in tmux

[Service]
$ENV_LINES
ExecStart=$NODE $BOARD_DIR/server.mjs
Restart=always
RestartSec=3
# The tmux server the board starts must outlive a board restart, so only the board process is stopped.
KillMode=process

[Install]
WantedBy=default.target
UNIT

if ! loginctl show-user "$USER" -p Linger 2>/dev/null | grep -q Linger=yes; then
	echo "→ enabling user linger for $USER"
	sudo loginctl enable-linger "$USER"
fi

systemctl --user daemon-reload
systemctl --user enable ai-whisperer >/dev/null
systemctl --user restart ai-whisperer
sleep 1
systemctl --user --no-pager --lines=3 status ai-whisperer | sed -n 1,4p

[ -f ~/.config/ai-whisperer/passcode.json ] || echo "! No passcode yet. Run: $BOARD_DIR/set-passcode"
echo "✓ Board on 127.0.0.1:${BOARD_PORT}${BOARD_NODE_NAME:+ ($BOARD_NODE_NAME/${BOARD_NODE_ROLE:-dev})}. Logs: journalctl --user -u ai-whisperer"
