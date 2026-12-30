#!/usr/bin/env bash
# Finder launcher for the isolated development build.
set -euo pipefail
cd "$(dirname "$0")/.."
app="$HOME/Library/Developer/Xcode/DerivedData/cmux-whisperer/Build/Products/Debug/Whisperer cmux.app"
if [[ -d "/Applications/Whisperer cmux.app" ]]; then
  app="/Applications/Whisperer cmux.app"
fi
read_setting() {
  /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist" 2>/dev/null
}
if [[ ! -d "$app" || "$(read_setting CFBundleIdentifier)" != com.cmuxterm.app.debug.whisperer ||
      "$(read_setting LSEnvironment:CMUX_SOCKET_MODE)" != cmuxOnly ||
      "$(read_setting LSEnvironment:CMUXTERM_REPO_ROOT)" != "$PWD" ]]; then
  echo 'Build Whisperer from this checkout with ./whisperer/build.sh first.' >&2
  exit 1
fi
exec /usr/bin/open "$app"
