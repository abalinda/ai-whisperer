#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Antigravity (agy) lifecycle hook for ai-whisperer:
# Captures live toolCall, lastUserInput, and lifecycle events for the current tmux pane.
# CRITICAL: agy requires strict protojson on stdout, so this script ALWAYS prints {} and exits 0.

payload="$( { head -c 16384; cat >/dev/null; } 2>/dev/null || true )"

if [ -n "${TMUX_PANE:-}" ] && [ -n "$payload" ]; then
	dir="$HOME/.ai-whisperer/state"
	mkdir -p "$dir" 2>/dev/null || true
	pane_key="${TMUX_PANE#%}"
	file="$dir/${pane_key}.agy-hook.json"
	tmp="$file.$$"
	if printf '%s\n' "$payload" >"$tmp" 2>/dev/null; then
		if grep -q '"lastUserInput"[[:space:]]*:[[:space:]]*"[^"]' "$tmp" 2>/dev/null; then
			pfile="$dir/${pane_key}.agy-prompt.json"
			cp "$tmp" "$pfile.$$" 2>/dev/null && mv -f "$pfile.$$" "$pfile" 2>/dev/null || rm -f "$pfile.$$" 2>/dev/null || true
		fi
		mv -f "$tmp" "$file" 2>/dev/null || rm -f "$tmp" 2>/dev/null || true
	else
		rm -f "$tmp" 2>/dev/null || true
	fi
fi

printf '{}\n'
exit 0
