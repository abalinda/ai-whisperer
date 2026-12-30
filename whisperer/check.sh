#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
sdk=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk
if [[ ! -d "$sdk" ]]; then sdk="$(xcrun --sdk macosx --show-sdk-path)"; fi
compile=(swiftc -swift-version 6 -sdk "$sdk" Sources/Whisperer/Whisperer{Session,Route}.swift)
shared=(Sources/Whisperer/Whisperer{Usage,Binding,Worker,Attach,Bridge,Assignments}.swift)
node --test whisperer/bridge/*.test.mjs
bash tests/whisperer/desktop.sh
bash tests/whisperer/navigation.sh
bash tests/whisperer/helper.sh
bash tests/whisperer/terminal.sh
"${compile[@]}" tests/whisperer/SidebarCheck.swift -o "$out/sidebar"
"$out/sidebar"
"${compile[@]}" "${shared[@]}" tests/whisperer/AttachmentCheck.swift -o "$out/attach"
python3 tests/whisperer/attachment.py "$out/attach"
# Compile the same auxiliary-window close router that the app uses for Cmd+W.
{
    echo 'import AppKit'
    sed -n '/^private let cmuxAuxiliaryWindowIdentifiers:/,/^]/p' Sources/cmuxApp.swift
    echo '@MainActor'
    sed -n '/^func cmuxWindowShouldOwnCloseShortcut(/,/^}/p' Sources/cmuxApp.swift
} > "$out/Window.swift"
"${compile[@]}" "${shared[@]}" Sources/Whisperer/Whisperer{Drag,MachineDetails,UsageView,ModeBar,InspectorWindow,Sidebar}.swift "$out/Window.swift" tests/whisperer/SidebarPreview.swift -o "$out/preview"
"$out/preview" "$out/narrow.png" light 230
"$out/preview" "$out/wide.png" dark 285
python3 scripts/wire-app-sources.py --check Sources/Whisperer/*.swift
# The imported cmux snapshot is available in both editions without a local tag.
base=69b7e0aad94cb6081cf97b75e8e50a985d85df22
if git rev-parse --verify --quiet "$base^{commit}" >/dev/null; then
  python3 scripts/verify-local.py --only project --only swift-syntax --swift-changed "$base"
else
  # A shallow checkout may not contain the import commit.
  git ls-files -z 'Sources/Whisperer/*.swift' 'tests/whisperer/*.swift' |
    python3 scripts/verify-local.py --only project --only swift-syntax --swift-stdin0
fi
