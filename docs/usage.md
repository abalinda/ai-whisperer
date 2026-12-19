# Subscription usage

Open **Settings → Subscription usage** for the limits reported by each connected machine. Bars show the fraction left in each plan window. A missing window means that the provider did not report one. Machines sharing a subscription may report the same limits.

The authenticated `GET /api/usage` endpoint checks the CLIs on the machine receiving the request. The browser fetches once when Settings opens and as machines connect. Routine session updates reuse the result. **Refresh** asks each machine to check again. Concurrent Codex and Claude checks share a request, and the board caches their results for 90 seconds (five seconds for manual refreshes).

- **Codex** uses the local CLI's `account/rateLimits/read` command through the app server. If the session expired, the CLI gets one opportunity to refresh it with `account/read`. If that fails, run `codex login` in a terminal on the affected machine. The board returns window labels, percentages and reset times and discards account details.
- **Claude Code** opens the built-in `/usage` screen in an isolated temporary tmux session under the board's work folder. It uses `--safe-mode --strict-mcp-config`, sends no model requests, and never answers trust or sign-in prompts. It closes its own session after reading the plan rows. Sign in or review folder trust in the CLI if prompted. Older CLI versions or changed screen formats can leave the section unavailable. Reset labels use the time zone shown by that CLI.
- **Antigravity** uses recent quota reports from the agent or `agy usage --json`. If no limits appear, run `agy usage` on that machine to check its sign-in. The Claude and GPT group here belongs to the Antigravity subscription.

Run `node --test test/usage.test.mjs` for the parsing, privacy, CLI refresh and request deduplication tests. These tests use local fixtures.
