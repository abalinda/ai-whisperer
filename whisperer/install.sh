#!/usr/bin/env bash
# Publish only this checkout's verified tag after reload has stopped it.
set -euo pipefail
cd "$(dirname "$0")/.."
src="$HOME/Library/Developer/Xcode/DerivedData/cmux-whisperer/Build/Products/Debug/Whisperer cmux.app"
dest="/Applications/Whisperer cmux.app"
check_bundle() {
  local plist="$1/Contents/Info.plist"
  [[ -d "$1" && ! -L "$1" && -O "$1" &&
     "$(plutil -extract CFBundleIdentifier raw "$plist")" == com.cmuxterm.app.debug.whisperer &&
     "$(plutil -extract LSEnvironment.CMUX_SOCKET_MODE raw "$plist")" == cmuxOnly &&
     "$(plutil -extract LSEnvironment.CMUXTERM_REPO_ROOT raw "$plist")" == "$PWD" ]] ||
     { echo "Unexpected Whisperer bundle. Stopping." >&2; exit 1; }
  codesign --verify --strict "$1"
}
check_bundle "$src"
if [[ -e "$dest" || -L "$dest" ]]; then
  check_bundle "$dest"
fi
if pgrep -f '^/Applications/Whisperer cmux[.]app/Contents/MacOS/cmux DEV( |$)' >/dev/null; then
  echo "Quit Whisperer before installing." >&2
  exit 1
fi
stage=$(mktemp -d "/Applications/.whisperer-update.XXXXXXXX")
ditto "$src" "$stage/new.app"
check_bundle "$stage/new.app"
if [[ -d "$dest" ]]; then
  mv "$dest" "$stage/previous.app"
fi
if ! mv "$stage/new.app" "$dest"; then
  if [[ -d "$stage/previous.app" ]]; then mv "$stage/previous.app" "$dest"; fi
  exit 1
fi
if [[ -d "$stage/previous.app" ]]; then
  # Keep one local rollback copy outside Applications.
  backup="$PWD/build/previous-whisperer"
  if [[ -d "$backup" ]]; then
    check_bundle "$backup"
    rm -rf "$backup"
  fi
  mv "$stage/previous.app" "$backup"
fi
rmdir "$stage"
echo "Installed Whisperer cmux in Applications."
