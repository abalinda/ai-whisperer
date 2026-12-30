#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Copy the board to a remote host over SSH and install or update it there.
# Usage: ./deploy.sh <ssh-host> [install.sh options]
# Example: ./deploy.sh devbox --name devbox --role prs
set -euo pipefail

BOARD_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST="${1:?Usage: $0 <ssh-host> [install.sh options]}"
shift
REMOTE_DIR="${BOARD_REMOTE_DIR:-ai-whisperer}" # relative to the remote home folder

echo "→ Syncing the board to $HOST:~/$REMOTE_DIR…"
rsync -az --exclude .git --exclude /local/ --exclude /node_modules/ --exclude '.env*' --exclude .github --exclude .DS_Store "$BOARD_DIR/" "$HOST:$REMOTE_DIR/"
echo "→ Installing on $HOST…"
ssh "$HOST" "bash $REMOTE_DIR/install.sh $(printf '%q ' "$@")"
