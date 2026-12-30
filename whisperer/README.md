# Whisperer for cmux

This Mac fork starts at [cmux v0.65.2.2](https://github.com/manaflow-ai/cmux/commit/12023d89feb5425c766ba05e8d8e4cfc176e3991). Use the [mobile companion](../mobile/README.md) to follow tmux sessions on a phone.

## Workspaces and pins

**Workspaces** opens first. Select a workspace and click the pin next to the view switcher. Click again to unpin. The right-click menu and **Pin Workspace** in the command palette use the same cmux action. Pins stay with the workspace across restarts, moves and changes of view.

The native list owns workspace order, group expansion, drag boundaries and shortcuts. With the default bindings, **⌘1–8** select visible workspace rows and **⌘9** picks the last one. Group headers and collapsed children do not take numbers. A pinned workspace moves within its pin tier.

## Machines

Choose **Machines** to browse the same work by host. Whisperer remembers your choice. Click the **ⓘ** beside Mac, boat.dev or Hetzner for probe status, last attempt, last success, pane counts and an on-demand resource sample. **Machine details** in the command palette also works with the sidebar hidden. A failed probe on the Mac still allows a new local terminal.

- Use **+** beside a machine to create a workspace. The cloud icon and titlebar menu offer the same destinations. A remote workspace starts a new tmux shell.
- Click the workspace title to select it. Use its chevron to expand it and its pin to change the native pin. A mixed workspace can appear under two hosts with the same workspace number.
- **⌘T** uses the focused pane. The tab strip **+** uses that strip’s pane, even when another split has focus. The workspace **+** uses the focused tab on that host when possible. The badges beside tabs identify the numbered shortcuts in the focused pane.
- Drag above or below a sibling, or use **Move Up** and **Move Down**. Tabs stay in their pane. A tab-strip drag to the sidebar creates a new workspace if another panel remains in the source. Reordering filtered, detached panes preserves the hidden neighbors.
- Click an open tab to focus it or select a detached pane to attach it. When multiple workspaces match the current project, choose a destination or create a workspace. The choice follows the pane across reordering and temporary disconnects.
- Search by machine, workspace, tab, project or agent. **Needs input** counts each waiting tmux pane once. **Check session** marks uncertain activity. Neither state sends a response to the terminal.

## Subscription usage

Click the gauge in either view or choose **Subscription usage** from the command palette. Opening the panel reads the Mac’s local Codex, Claude Code and Antigravity CLIs. **Refresh** asks for newer readings. See [provider setup](bridge/README.md#subscription-readings) for the optional Claude status-line integration.

A remaining percentage describes one window. Check the reset, age, included-usage policy, spend control and credits separately. Missing windows stay unknown. The panel never combines accounts across hosts or authorizes work.

The Whisperer build disables the embedded browser and cmux Cloud. The default cmux installation keeps its own settings.

## Terminal controls

- **⌘C**, **⌘X** and **⌘V** follow the standard cmux responder. Cut requires an editable field. If tmux or an agent captures the mouse, hold **Shift** while dragging to select terminal text. Plain copy keeps the original cmux line breaks. Use **Copy Link** for a wrapped sign-in link.
- **⌘-click** a web link to open it in the Mac’s default browser. Right-click for **Open Link in Default Browser** or **Copy Link**. Whisperer can join a URL that a terminal app prints across full rows of the visible grid.
- A remote sign-in may redirect to a port on the remote machine. If the Mac browser cannot reach that page and the terminal asks for a redirect URL, paste the full address from the browser into that prompt.

Closing a tab usually leaves its tmux session running. Before reconnecting, Whisperer checks a fresh snapshot, the configured destination, tmux server and pane identity, and available checkout evidence. It verifies the pane again on the host before attaching. If the machine or revision changed, review the current session in **Machines** or cancel. An offline or ambiguous restore pauses. Whisperer never asks tmux to detach another client.

Both the phone and the Mac see sessions on the default tmux server on each machine. Plain cmux tabs in this window also appear on the Mac. They do not automatically become tmux sessions. The phone and desktop can show different statuses because they infer activity separately.

## Local build

Keep this checkout in place. The tagged build starts the [Node helper](bridge/README.md) from it. The helper stops with the app. Configure any remote machines in the owner-only configuration directory described there. Do not commit the configuration.

Use full Xcode with the Metal toolchain, the pinned submodules, Rust per `Native/DiffSidecar/rust-toolchain.toml`, Bun 1.3.14, Node 22 or later and tmux. The build reads the cmux-tui client from an installed cmux 0.65.2. If that version is unavailable, set `CMUX_TUI_CLIENT_LOCAL` to the path of a matching client.

From the checkout root, run the following commands to check and compile the app without stopping a running copy.

```sh
git submodule update --init --recursive --depth 1
./whisperer/check.sh
CMUX_DISABLE_AUTOMATIC_PACKAGE_RESOLUTION=1 ./whisperer/build.sh --build-only
```

The environment variable keeps Swift packages at the versions in `Package.resolved`. Without it, Xcode may update the lockfile on a fresh checkout.

The build uses the pinned GhosttyKit download and skips the optional Zig CLI helper. Whisperer has its own app name, bundle identifier, socket and build directory. It uses the local backend and leaves global CLI links alone.

### Try an isolated build

Use the `whisp-review` tag to test the desktop beside a regular install. Set `CMUX_TUI_CLIENT_LOCAL` to the matching client first. Run the following in the configured build environment.

```sh
CMUX_DEV_BACKEND_MODE=local CMUX_DEV_CLOUD_ENABLED=0 CMUX_SKIP_ZIG_BUILD=1 \
  CMUX_DISABLE_AUTOMATIC_PACKAGE_RESOLUTION=1 \
  ./scripts/reload.sh --tag whisp-review --no-global-cli-links --swift-frontend-workaround
```

Open the tagged build printed by the script. This replaces only that review tag. It uses its own app preferences, helper and `~/.config/whisperer-review/` directory. Configure remote aliases there only if you want them in the preview. Configured machines still refer to real sessions. Use a disposable tmux server to test changes.

### Install or update

Save your work first. A normal build can stop the running Whisperer instance. Run `CMUX_DISABLE_AUTOMATIC_PACKAGE_RESOLUTION=1 ./whisperer/build.sh` and, for a first install, `./whisperer/install.sh`. Later normal builds update the installed copy. To launch, open Whisperer cmux in Applications or use [Whisperer.command](Whisperer.command) in Finder. Keep this checkout for the bridge.

The checks exercise the bridge, the native sidebar with synthetic data, and the attachment command against a disposable tmux server. They also verify Swift syntax and Xcode file membership. Run the tagged app to test full window behavior.
