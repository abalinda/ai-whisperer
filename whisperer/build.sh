#!/usr/bin/env bash
# Build beside the installed terminal. Do not change the system Xcode selector.
set -euo pipefail
cd "$(dirname "$0")/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export PATH="$PWD/build/whisperer-tools:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export CMUX_DEV_BACKEND_MODE=local CMUX_DEV_CLOUD_ENABLED=0 CMUX_SKIP_ZIG_BUILD=1
if [[ -z "${CMUX_TUI_CLIENT_LOCAL:-}" ]]; then
  stock=/Applications/cmux.app/Contents
  if [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$stock/Info.plist" 2>/dev/null || true)" == 0.65.2 ]]; then
    export CMUX_TUI_CLIENT_LOCAL="$stock/Resources/bin/cmux-tui"
  else
    echo 'Set CMUX_TUI_CLIENT_LOCAL to the matching cmux 0.65.2 client.' >&2
    exit 1
  fi
fi
xcodebuild -version
xcrun metal --version
command -v bun >/dev/null || { echo 'Install Bun 1.3.14 first.' >&2; exit 1; }
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != "--build-only" ) ]]; then
  echo 'Usage: whisperer/build.sh [--build-only]' >&2
  exit 2
fi
./scripts/reload.sh --tag whisperer --name 'Whisperer cmux' --no-global-cli-links --swift-frontend-workaround "$@"
if [[ $# -eq 0 && -d "/Applications/Whisperer cmux.app" ]]; then
  ./whisperer/install.sh
fi
