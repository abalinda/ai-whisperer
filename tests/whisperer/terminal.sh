#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
xcrun swiftc -swift-version 6 Packages/macOS/CmuxTerminalCore/Sources/CmuxTerminalCore/Clipboard/TerminalSoftWrapCopy.swift \
    Sources/Whisperer/WhispererTerminal.swift tests/whisperer/TerminalCheck.swift -o "$out/terminal"
"$out/terminal"
