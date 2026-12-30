# Whisperer session bridge

Install Node.js 22 or newer and tmux on each machine. Both must be available in the noninteractive shell. Git provides branch and revision evidence for reconnecting to a checkout. The desktop helper runs independently of the phone board.

The app starts one helper from the checkout recorded in its bundle. It exchanges JSON events over private pipes and replaces `~/.config/whisperer-cmux/sessions.json` atomically with owner-only permissions. Closing the input pipe ends the helper and cancels outstanding probes. The `whisp-review` build uses `~/.config/whisperer-review/` instead.

For a manual snapshot when the app is closed, run `node whisperer/bridge/bridge.mjs --once` from the repository root. Omit `--once` to keep polling, or add `--review` for the isolated directory. Keep one writer per directory.

## Optional remote machines

Create `machines.json` inside that private directory. Replace the example values with a Boat box ID and a direct SSH alias. Omit either entry to disable that machine. Keep credentials out of this file.

```json
{
  "boat": "bx_example",
  "hetzner": "ops-example"
}
```

Configure `boat ssh` and direct `ssh` access on the Mac first. Hetzner uses batch mode with agent forwarding disabled. The helper watches the file and rereads it before each scheduled probe. Keep the file under 4 KiB. Unknown keys or invalid aliases disable remote destinations until corrected. Saving a changed target cancels its old requests. The new destination shows **Connecting** until its own probe completes.

## Machine details and reconnects

Each host runs independently. The bridge waits three seconds after a local check and eight seconds after a remote check. Probe timeouts are seven seconds on the Mac and Hetzner and eleven seconds on boat.dev. A failed probe keeps the last success time. A stale helper or machine reading expires after 30 seconds. Waking the Mac triggers a new check.

Opening the inspector requests uptime, one-minute load average, memory and home-volume capacity. Concurrent inspectors share work for a given host. Closing the last inspector cancels its pending sample. Resource failure or age does not determine whether a session can launch.

The snapshot includes machine health, a route fingerprint, tmux pane number, server PID, session creation time, session name, directory basename, checkout fingerprints, optional Git branch and revision, harness and activity. Local client tty names let the sidebar find an existing tab. Terminal text, hook payloads, credentials, full paths and raw errors stay out of the snapshot. Keep private information out of session, directory and branch names. The app stores pane bindings and selected workspace IDs in local preferences.

A launch checks the current configuration and recent matching probe again. An attachment verifies the destination’s tmux identity and any available checkout evidence immediately before attaching. A reused pane, changed checkout or missing evidence prevents automatic reconnect. Manual selection can review a changed session. A new alias needs a new probe. If an SSH alias is repointed behind the scenes, update the configured alias too so the app can detect the change.

## Subscription readings

The gauge reads only the Mac. Each provider has one in-flight request. Opening the panel reuses readings for up to 90 seconds. **Refresh** has a five-second minimum interval per provider. Usage responses stay in memory. No model prompt, login, purchase or approval is sent.

- **Codex** uses `account/rateLimits/read` on the local app server. Check `/status` in Codex if a window is missing. A window, included usage, spend control, reset credits and credit balance have separate meanings.
- **Claude Code** reads `/usage` in safe mode on a temporary, private tmux server. The reader leaves trust and login prompts unanswered. If Claude needs a trusted directory, put one existing, already trusted absolute directory path in the ignored file `local/whisperer/usage-directory` at the checkout root. An existing `BOARD_WORK_ROOT` takes precedence.
- **Antigravity** uses `agy usage --json`. The panel preserves model families, time windows, disabled states and count-only readings.

### Optional Claude status line

To reuse Claude’s five-hour and seven-day limits, pass a copy of the existing status-line JSON to `node /path/to/checkout/whisperer/bridge/claude-status.mjs`. Keep the current renderer in place. A Bash wrapper can split its input like this, after substituting both paths.

```bash
tee >(node /path/to/checkout/whisperer/bridge/claude-status.mjs) | /path/to/current-renderer
```

The silent consumer saves only valid window percentages and reset times in an owner-only `claude-limits.json`. Use `--review` for the review directory. A fresh file is preferred on open. A manual refresh can request additional windows via `/usage`. The app never edits Claude settings.

Run `node --test whisperer/bridge/*.test.mjs` for isolated probes, target changes and provider fixtures. Run `bash whisperer/check.sh` on macOS for the Swift integration checks and disposable tmux attachment test.
