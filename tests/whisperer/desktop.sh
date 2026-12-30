#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
sdk=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk
if [[ ! -d "$sdk" ]]; then sdk="$(xcrun --sdk macosx --show-sdk-path)"; fi
common=(swiftc -swift-version 6 -sdk "$sdk" Sources/Whisperer/Whisperer{Session,Route}.swift)
"${common[@]}" tests/whisperer/WorkspaceCheck.swift -o "$out/workspaces"
result=0
"$out/workspaces" || result=1
python3 tests/whisperer/tab-actions.py > "$out/Methods.swift"
"${common[@]}" tests/whisperer/TabActions.swift "$out/Methods.swift" -o "$out/tabs"
"$out/tabs" || result=1
node --test tests/whisperer/desktop.test.mjs || result=1
exit "$result"
