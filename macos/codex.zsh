# SPDX-License-Identifier: MIT
# Source this file in interactive zsh. Existing aliases and policy wrappers can
# invoke deck_codex in place of "command codex" without changing their flags.
deck_codex() {
	emulate -L zsh
	local bin="$(whence -p codex)" arg key
	if [[ -z "$bin" || -n "$TMUX" || ! -t 0 || ! -t 1 || "$DECK_TMUX" == 0 ]] || ! (( $+commands[tmux] )); then
		command codex "$@"
		return
	fi
	local skip=0
	for arg in "$@"; do
		if (( skip )); then skip=0; continue; fi
		case "$arg" in
			--help|--version|-V|-h|exec|e|review|login|logout|mcp|plugin|app-server|remote-control|app|completion|update|doctor|sandbox|debug|queue|archive|delete|migrate-*|unarchive|exec-server|features|help)
				command codex "$@"
				return ;;
			-C|--cd|-a|--ask-for-approval|-s|--sandbox|-c|--config|-m|--model|-p|--profile|-i|--image|--enable|--disable|--add-dir|--local-provider|--remote) skip=1 ;;
			--) break ;;
			-*) ;;
			*) break ;;
		esac
	done
	local -a opts=()
	for key in CMUX_WORKSPACE_ID CMUX_SURFACE_ID CMUX_SOCKET_PATH CMUX_PANE_ID CODEX_HOME; do
		[[ -n "${(P)key}" ]] && opts+=(-e "$key=${(P)key}")
	done
	command tmux new-session -s "codex-$(openssl rand -hex 4)" -c "$PWD" "${opts[@]}" -- "$bin" "$@"
}
