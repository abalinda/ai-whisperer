# AI Whisperer

A native Mac terminal for working across machines, with a phone companion for following the same tmux sessions.

Whisperer is a fork of [cmux](https://github.com/manaflow-ai/cmux). Expand a machine in the sidebar to see its workspaces, then select a tab to focus it or attach to a running tmux session. Use **Needs input** to find agents waiting for a decision. Drag a tab onto the sidebar to give it a workspace of its own.

## Start on a Mac

Read the [build requirements](whisperer/README.md#local-build) first. The build uses Xcode, the Metal toolchain, and a matching cmux-tui client. From the repository root, run the following commands.

```sh
git submodule update --init --recursive --depth 1
./whisperer/check.sh
CMUX_DISABLE_AUTOMATIC_PACKAGE_RESOLUTION=1 ./whisperer/build.sh --build-only
```

The build uses a separate app identity and leaves the running terminal alone. To install Whisperer, follow the [Mac guide](whisperer/README.md). Keep the checkout in place. The app starts its [session bridge](whisperer/bridge/README.md) from this directory.

Local sessions work without a remote account. To add a machine, configure the bridge under `~/.config/whisperer-cmux/`. Keep machine identifiers, credentials and live session files outside the repository.

## Continue on a phone

Install the [mobile web app](mobile/README.md#setup) on the machines you want to reach. Run its setup, server and test commands from `mobile/`. Existing installations can keep running as they are.

Both interfaces use the same tmux server on each machine. Start a shell in tmux if you want to see it on the phone. The [optional Deck Link helper](mobile/docs/cmux.md) can also share supported agents running directly in cmux. The phone has its own view and may report different activity while a session refreshes.

## Source and licensing

The desktop fork starts from [cmux v0.65.2.2](https://github.com/manaflow-ai/cmux/commit/12023d89feb5425c766ba05e8d8e4cfc176e3991). The source snapshot preserves the upstream submodule pins and omits upstream GitHub workflows and repository templates. See the [upstream README](README.cmux.md) for background on cmux.

The [cmux license](LICENSE), [third-party notices](THIRD_PARTY_LICENSES.md) and directory-specific licenses remain in place. The phone companion keeps its [MIT license](mobile/LICENSE).
