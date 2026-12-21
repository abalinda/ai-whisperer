#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
sdk=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk
if [[ ! -d "$sdk" ]]; then sdk="$(xcrun --sdk macosx --show-sdk-path)"; fi
compile=(swiftc -swift-version 6 -sdk "$sdk" Sources/Whisperer/WhispererSession.swift)
node --test whisperer/bridge/bridge.test.mjs
bash tests/whisperer/terminal.sh
"${compile[@]}" tests/whisperer/SidebarCheck.swift -o "$out/sidebar"
"$out/sidebar"
"${compile[@]}" Sources/Whisperer/Whisperer{Attach,Bridge}.swift tests/whisperer/AttachmentCheck.swift -o "$out/attach"
python3 tests/whisperer/attachment.py "$out/attach"
"${compile[@]}" Sources/Whisperer/WhispererSidebar.swift tests/whisperer/SidebarPreview.swift -o "$out/preview"
"$out/preview" "$out/narrow.png" light 230
"$out/preview" "$out/wide.png" dark 285
python3 scripts/wire-app-sources.py --check Sources/Whisperer/*.swift
python3 scripts/verify-local.py --only project --only swift-syntax --swift-changed whisperer-base-0.65.2
