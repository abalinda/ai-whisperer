#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Claude Code hook for claude-board: keep the latest hook event of each tmux pane, and its last prompt.
# It prints nothing, so it never changes what Claude does. Only the first 8 KB are kept:
# the top-level fields the board reads come before any tool output.
if [ -z "${TMUX_PANE:-}" ]; then
	cat >/dev/null
	exit 0
fi
dir="$HOME/.claude-board/state"
mkdir -p "$dir"
file="$dir/${TMUX_PANE#%}.json"
{
	head -c 8192 >"$file.$$"
	cat >/dev/null
}
# Subagent hooks carry top-level "agent_id" (before tool_input/tool_response).
# Track each subagent in its own per-pane directory so the board can show live subagent activity
# without letting background subagents overwrite the main pane's idle/working status.
head_meta=$(sed 's/"tool_input".*//; s/"tool_response".*//' "$file.$$")
agent_id=$(printf '%s' "$head_meta" | sed -n 's/.*"agent_id" *: *"\([A-Za-z0-9._-][A-Za-z0-9._-]*\)".*/\1/p')
if [ -n "$agent_id" ]; then
	agent_id="${agent_id#agent-}"
	subdir="$dir/${TMUX_PANE#%}.subagents"
	mkdir -p "$subdir"
	[ -f "$subdir/${agent_id}.start" ] || : >"$subdir/${agent_id}.start"
	if grep -q '"hook_event_name" *: *"Notification"' "$file.$$"; then
		cp "$file.$$" "$subdir/${agent_id}.json.$$" && mv -f "$subdir/${agent_id}.json.$$" "$subdir/${agent_id}.json"
	else
		mv -f "$file.$$" "$subdir/${agent_id}.json"
		exit 0
	fi
fi
if grep -q '"hook_event_name" *: *"UserPromptSubmit"' "$file.$$"; then
	cp "$file.$$" "$dir/${TMUX_PANE#%}.prompt.json"
fi
mv -f "$file.$$" "$file"
exit 0
