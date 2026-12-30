# Whisperer for cmux

This Mac fork starts at [cmux v0.65.2.2](https://github.com/manaflow-ai/cmux/commit/12023d89feb5425c766ba05e8d8e4cfc176e3991). Use the [mobile companion](../mobile/README.md) to follow tmux sessions on a phone.

## Sidebar

Expand a machine to see workspaces, then expand a workspace to see tabs. Open cmux panels follow the window's tab order. Detached tmux panes appear under their working directory in creation order. Directory names can repeat across checkouts. A machine-local path fingerprint keeps these groups separate.

- Click a tab to focus it. Select a detached session to attach it. Other sessions in that project open as tabs in the same workspace.
- Use **+** beside a machine to create a workspace. The cloud icon and titlebar menu offer the same destinations. Remote workspaces start a shell in a new tmux session. New Mac workspaces use a local shell.
- Use **+** beside an open workspace for another terminal. Right-click for rename and close actions. Closing a tab leaves its tmux session running unless the shell exits or the tmux configuration ends it.
- Drag a tab from the terminal tab strip onto the sidebar to move it into a new workspace on the same machine. As in cmux, the source workspace must have another panel.
- Drag a tab onto a sibling in the tree to reorder the tab strip, or use **Move Up** and **Move Down** in the row menu. In the tab strip, drag normally or right-click and choose **Move Tab** to reorder left or right. Tabs stay within their pane. Detached sessions have a separate saved order within a project. Drag open workspace headers within one machine to reorder them.
- Search by machine, workspace, tab, project or agent. **Needs input** appears when a decision is pending. Clearing the filters restores your expanded groups.
- The sidebar icon beside **whisperer_** switches to the original workspace list. Click **whisperer_** to return.

The tagged app disables the embedded browser and cmux Cloud. The default cmux installation keeps its own settings.

## Terminal controls

- **⌘C**, **⌘X** and **⌘V** follow the standard cmux responder. Cut requires an editable field. If tmux or an agent captures the mouse, hold **Shift** while dragging to select terminal text. Plain copy keeps the original cmux line breaks. Use **Copy Link** for a wrapped sign-in link.
- **⌘-click** a web link to open it in the Mac’s default browser. Right-click for **Open Link in Default Browser** or **Copy Link**. Whisperer can join a URL that a terminal app prints across full rows of the visible grid.
- A remote sign-in may redirect to a port on the remote machine. If the Mac browser cannot reach that page and the terminal asks for a redirect URL, paste the full address from the browser into that prompt.

Whisperer remembers a tmux pane identity for each attached tab. When cmux restores a tab, the app looks for that identity in the last snapshot. The attachment command verifies the server PID, session creation time and pane number on the destination. It never asks tmux to detach another client.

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

### Install or update

Save your work first. A normal build can stop the running Whisperer instance. Run `CMUX_DISABLE_AUTOMATIC_PACKAGE_RESOLUTION=1 ./whisperer/build.sh` and, for a first install, `./whisperer/install.sh`. Later normal builds update the installed copy. To launch, open Whisperer cmux in Applications or use [Whisperer.command](Whisperer.command) in Finder. Keep this checkout for the bridge.

The checks exercise the bridge, the native sidebar with synthetic data, and the attachment command against a disposable tmux server. They also verify Swift syntax and Xcode file membership. Run the tagged app to test full window behavior.
