#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Antigravity (agy) title bridge for ai-whisperer:
# 1. Reads stdin once (first 32 KB) and drains the rest.
# 2. If inside tmux, atomically saves the JSON payload to ~/.ai-whisperer/state/<pane>.agy.json.
# 3. Chains any previously configured title.command saved in ~/.config/ai-whisperer/agy-prev-title.cmd;
#    otherwise prints a clean concise title (conversation_title or "agy").
# Never prints errors to stdout.

payload="$( { head -c 32768; cat >/dev/null; } 2>/dev/null || true )"

if [ -n "${TMUX_PANE:-}" ] && [ -n "$payload" ]; then
	dir="$HOME/.ai-whisperer/state"
	mkdir -p "$dir" 2>/dev/null || true
	file="$dir/${TMUX_PANE#%}.agy.json"
	tmp="$file.$$"
	if printf '%s\n' "$payload" >"$tmp" 2>/dev/null; then
		mv -f "$tmp" "$file" 2>/dev/null || rm -f "$tmp" 2>/dev/null || true
	else
		rm -f "$tmp" 2>/dev/null || true
	fi
fi

prev_file="$HOME/.config/ai-whisperer/agy-prev-title.cmd"
if [ -r "$prev_file" ]; then
	prev_cmd="$(head -n 1 "$prev_file" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
	if [ -n "$prev_cmd" ]; then
		case "$prev_cmd" in
			*agy-title.sh*)
				prev_cmd=""
				;;
			"~/"*)
				prev_cmd="$HOME/${prev_cmd#\~/}"
				;;
		esac
	fi
	if [ -n "$prev_cmd" ]; then
		out="$(printf '%s\n' "$payload" | sh -c "$prev_cmd" 2>/dev/null || true)"
		if [ -n "$out" ]; then
			printf '%s\n' "$out"
			exit 0
		fi
	fi
fi

title=""
if command -v jq >/dev/null 2>&1; then
	title="$(printf '%s\n' "$payload" | jq -r '((.conversation_title // "") | gsub("[\r\n\t]+"; " ") | gsub("^ +| +$"; ""))' 2>/dev/null || true)"
elif [ -n "$payload" ]; then
	title="$(printf '%s\n' "$payload" | sed -n 's/.*"conversation_title"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' 2>/dev/null | head -n 1 || true)"
fi

printf '%s\n' "${title:-agy}"
exit 0
