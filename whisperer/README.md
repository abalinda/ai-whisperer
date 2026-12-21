# Whisperer for cmux

This Mac fork starts at [cmux 0.65.2](https://github.com/manaflow-ai/cmux/commit/12023d89feb5425c766ba05e8d8e4cfc176e3991). The local tag `whisperer-base-0.65.2` records that revision. The upstream license files remain in place.

Whisperer opens a native sidebar in the tagged Mac build. Each machine has a fixed group. Rows stay in creation order as agent status changes. Use **Needs input** to find pending decisions or search by session, agent, machine or project. Click the close button to use the cmux workspace list. Click **whisperer_** to come back.

A click selects the existing terminal panel in this window or attaches a new client to that exact tmux pane. The helper checks the tmux server PID, session creation time and pane number before attaching. It never asks tmux to detach another client. Closing the client normally leaves the tmux session running. Exiting a shell or killing a session still ends it.

The phone keeps using its existing Whisperer board. Both clients see sessions on the default tmux server on each machine. Plain processes running directly in cmux and sessions on other tmux sockets are outside this sidebar. The phone and desktop can show different statuses because they infer activity separately.

## Local build

Keep this checkout in place. The tagged build starts the [Node helper](bridge/README.md) from it. The helper stops with the app. Configure any remote machines in the owner-only configuration directory described there. Do not commit the configuration.

Use full Xcode with the Metal toolchain, the pinned submodules, Rust per `Native/DiffSidecar/rust-toolchain.toml`, Bun 1.3.14, Node 22 or later and tmux. From the checkout root, run the following commands.

```sh
git submodule update --init --recursive --depth 1
./whisperer/check.sh
./whisperer/build.sh
```

The build script uses the matching installed 0.65.2 cmux-tui helper read-only. It uses the upstream pinned GhosttyKit download and skips the optional Zig CLI helper. The output has a separate app name, debug bundle identifier, socket and build directory. It uses the local backend setting, disables cloud dogfooding and keeps global CLI links unchanged. Double-click `whisperer/Whisperer.command` in Finder to open it. The script rebuilds only this tag and can stop a running copy of this tag. It does not launch the app.

The checks exercise the bridge, the native sidebar with synthetic data, and the attachment command against a disposable tmux server. They also verify Swift syntax and Xcode file membership. Run the tagged app to test full window behavior.
