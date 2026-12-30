#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Keep the existing, authenticated loopback VoiceIO server alive independently of the dictation daemon.
set -euo pipefail
[[ "$(uname)" == Darwin ]] || { echo "Run this on macOS." >&2; exit 1; }
runner="${VOICEIO_RUNNER:-$HOME/.local/bin/voiceio-server-run.sh}"
label=org.ai-whisperer.voiceio
agent="$HOME/Library/LaunchAgents/$label.plist"
logdir="$HOME/.local/state/ai-whisperer"
domain="gui/$(id -u)"
health() { curl -fsS --noproxy '*' --max-time 2 http://127.0.0.1:8788/health 2>/dev/null | python3 -c 'import json,sys; sys.exit(not json.loads(sys.stdin.read() or "{}").get("ok"))'; }
if ! launchctl print "$domain/$label" >/dev/null 2>&1; then
  [[ -x "$runner" && -s "$HOME/.config/voiceio/server-token" ]] || {
    echo "Set up the authenticated VoiceIO runner and token first. See docs/voice.md." >&2
    exit 1
  }
  if lsof -nP -iTCP:8788 -sTCP:LISTEN >/dev/null || health; then
    echo "Another service is listening on 8788. Leaving it alone." >&2
    exit 1
  fi
  umask 077
  mkdir -p "$(dirname "$agent")" "$logdir"
  touch "$logdir/voiceio.log"
  chmod 600 "$logdir/voiceio.log"
  python3 - "$agent" "$label" "$runner" "$logdir/voiceio.log" <<'PY'
import os, plistlib, sys
dest, label, runner, log = sys.argv[1:]
config = dict(Label=label, ProgramArguments=[os.path.abspath(runner)], RunAtLoad=True,
              KeepAlive=True, ThrottleInterval=30, StandardOutPath=log, StandardErrorPath=log)
if os.path.exists(dest):
    with open(dest, 'rb') as existing:
        if plistlib.load(existing) != config:
            sys.exit('Different LaunchAgent exists. Leaving it alone.')
else:
    with open(dest, 'xb') as out:
        plistlib.dump(config, out)
PY
  launchctl bootstrap "$domain" "$agent"
fi
for _ in {1..60}; do
  if health; then echo 'VoiceIO ready on 127.0.0.1:8788.'; exit 0; fi
  sleep 1
done
echo "Server has not reported ready. Check $logdir/voiceio.log." >&2
exit 1
