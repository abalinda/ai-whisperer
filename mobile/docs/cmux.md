# Mac sessions and Codex history

## Existing cmux tabs

Start Deck Link from a cmux terminal on the same Mac account as the board. From the `mobile/` directory, run this in a dedicated tab and leave it open.

```sh
node adapters/cmux.mjs
```

Find sessions with **⌘K** or **All sessions** on your phone. Search for **cmux** to narrow the list. The Mac must be awake and signed in under **Settings → Machines** on the other device. The phone reads the Mac directly. A workspace snapshot on another board only contains references.

Deck Link discovers foreground Codex, Claude and Antigravity processes as their tabs open. It skips ordinary shells, browser tabs, background processes and attached tmux clients. Use the refreshed terminal view, reply box, voice and Keys. Codex also offers Chat. If there is no unique open transcript, Chat uses only what is visible in the terminal. Resizing and closing the underlying process stay in cmux. For direct keystrokes and split panes, start a new session in tmux.

The helper uses the local cmux socket from inside cmux. Keep socket control restricted. It opens a private Unix socket under `~/.ai-whisperer/cmux` and no network port. Running it lets processes under this Mac account and signed-in board clients see and operate the listed agents. The helper matches the surface, terminal, process group, PID and process start time before pasting and again before Return. Closing the helper stops sharing. If you quit cmux, start the helper again to reconnect direct sessions. Set `BOARD_CMUX=0` on the board to disable discovery.

## Future Codex launches

For automatic tmux integration in interactive zsh, source `mobile/codex.zsh` from your shell configuration and use `deck_codex` in place of `command codex` in your launcher. If you have no launcher, you can define one.

```zsh
source /absolute/path/to/checkout/mobile/codex.zsh
codex() { deck_codex "$@" }
```

This keeps the working directory and CLI arguments. Scripts, piped input, existing tmux shells and commands such as login and exec bypass the wrapper. Set `DECK_TMUX=0` to opt out. These tmux sessions do not require Deck Link.

## History

**History → Codex** searches live sessions and saved top-level CLI and editor conversations on signed-in machines. Live entries open the running session. For an inactive CLI thread, open its preview and choose **Resume** on its original machine. Resuming requires an available original folder in the board's folder list and a check for open writers using lsof. Editor conversations, conversations outside configured folders and sessions already in use can be previewed. The preview shows up to 100 recent messages from the last 4 MiB. It omits developer messages, internal reasoning and tool records. No chat archive is replicated between machines.
