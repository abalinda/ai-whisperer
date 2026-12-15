#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Open or restart a keepalive SSH tunnel from this computer to the board on a remote host.
# Usage: ./ssh-tunnel.sh <ssh-host>   (local 127.0.0.1:7778 -> remote 127.0.0.1:7777)
set -euo pipefail

LOCAL_PORT="${LOCAL_PORT:-7778}"
REMOTE_PORT="${REMOTE_PORT:-7777}"
REMOTE_HOST="${1:-${REMOTE_HOST:?Usage: $0 <ssh-host>}}"

echo "→ Restarting SSH tunnel 127.0.0.1:${LOCAL_PORT} -> ${REMOTE_HOST} 127.0.0.1:${REMOTE_PORT}"
pkill -f "ssh.*127\\.0\\.0\\.1:${LOCAL_PORT}:127\\.0\\.0\\.1:${REMOTE_PORT}" 2>/dev/null || true
sleep 0.3

ssh -f -N \
	-o ControlMaster=no \
	-o ControlPath=none \
	-o ExitOnForwardFailure=yes \
	-o ServerAliveInterval=20 \
	-o ServerAliveCountMax=3 \
	-L "127.0.0.1:${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT}" \
	"$REMOTE_HOST"

ok=0
for _ in 1 2 3 4 5; do
	if curl -fsS "http://127.0.0.1:${LOCAL_PORT}/manifest.webmanifest" >/dev/null 2>&1; then
		ok=1
		break
	fi
	sleep 0.4
done

if [ "$ok" -ne 1 ]; then
	echo "✗ Tunnel opened, but http://127.0.0.1:${LOCAL_PORT}/manifest.webmanifest did not respond."
	exit 1
fi

echo "✓ Board on ${REMOTE_HOST} reachable at http://127.0.0.1:${LOCAL_PORT}"
echo "  To expose it privately over your tailnet from this computer:"
echo "  tailscale serve --bg --https=8443 http://127.0.0.1:${LOCAL_PORT}"
