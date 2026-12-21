# Whisperer session bridge

The native sidebar reads `~/.config/whisperer-cmux/sessions.json`. The bridge replaces this file atomically with owner-only permissions. It lists panes on the Mac by default. It runs independently of the phone board.

Install Node.js 22 or newer and tmux on each machine. Make both commands available on the noninteractive shell's `PATH`. Run from the repository root to refresh the snapshot once.

```sh
node whisperer/bridge/bridge.mjs --once
```

Omit `--once` to keep polling. When cmux starts the bridge with `--parent`, closing the standard input pipe stops the helper and cancels pending polls. Use one helper at a time.

## Optional remote machines

Create `~/.config/whisperer-cmux/machines.json` and restart the helper. Replace the example values with a Boat box ID and a direct SSH alias. Omit either entry to disable that machine. Keep all credentials out of this file.

```json
{
  "boat": "bx_example",
  "hetzner": "ops-example"
}
```

The Mac contacts each host independently via `boat ssh` or `ssh`. Configure the local CLIs for noninteractive access first. Use a direct SSH route to Hetzner. Never use Boat as a relay.

## Privacy and freshness

Each machine runs a read-only probe. It estimates Claude and Antigravity status from hook state and Codex status from the visible terminal tail. The snapshot includes machine health, tmux pane ID, server PID, session creation time, session name, directory basename, a directory fingerprint, harness and status. Mac rows also contain the names of attached local tty devices so the sidebar can match an existing terminal. Keep sensitive information out of session and directory names. Terminal text and hook payloads stay on the source machine.

The bridge waits three seconds between local checks and eight seconds between remote checks. A failed probe marks only its machine offline. The sidebar ignores snapshots older than 30 seconds.

Run the isolated tests with `node --test whisperer/bridge/bridge.test.mjs`. They use synthetic panes and temporary home directories.
