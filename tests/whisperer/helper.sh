#!/usr/bin/env bash
# Two synthetic checkouts. The Finder bundle and the calling terminal disagree.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
bundle="$out/Review.app/Contents"
mkdir -p "$bundle/MacOS"
for label in current inherited; do
  dir="$out/$label/whisperer/bridge"
  mkdir -p "$dir"
  touch "$dir/launch.mjs"
  cat > "$dir/bridge.mjs" <<JS
const selected = process.env.CMUXTERM_REPO_ROOT === '$out/$label' && process.argv.includes('--review')
console.log(JSON.stringify({ sample: { node: selected ? '$label' : 'mismatch', sampledAt: 1 } }))
JS
done
cat > "$out/current/sessions.json" <<'JSON'
{"version":1,"updatedAt":123456,"machines":[{"node":"mac","label":"Mac","online":true,"updatedAt":123456,"sessions":[{"node":"mac","id":"%7","pid":8,"created":9000,"session":"demo","title":"demo","status":"running","harness":"shell","project":"test"}]}]}
JSON
cat > "$bundle/Info.plist" <<XML
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.cmuxterm.app.debug.whisp.review</string>
<key>CFBundleExecutable</key><string>Review</string>
<key>LSEnvironment</key><dict><key>CMUXTERM_REPO_ROOT</key><string>$out/current</string></dict>
</dict></plist>
XML
sdk=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk
if [[ ! -d "$sdk" ]]; then sdk="$(xcrun --sdk macosx --show-sdk-path)"; fi
# Isolate both persistent stores even if a review app is running on the Mac.
sed 's#FileManager.default.homeDirectoryForCurrentUser#URL(fileURLWithPath: CommandLine.arguments[1])#g' \
    Sources/Whisperer/WhispererSession.swift > "$out/Session.swift"
sed 's/UserDefaults.standard/HelperCheck.defaults/g' Sources/Whisperer/WhispererBridge.swift > "$out/Bridge.swift"
# Exercise the live attachment callback and the portion of permanent close
# that retires panel state before the app's global services run.
{
    echo 'import Foundation'
    sed -n '/^extension TerminalPanel {/,/^}/p' Sources/Whisperer/WhispererWorkspace.swift
    echo 'extension TerminalPanel {'
    sed -n '/^    func close() {/,/GlobalSearchCoordinator.shared.purgePanel/{ /GlobalSearchCoordinator.shared.purgePanel/!p; }' Sources/Panels/TerminalPanel.swift
    echo '    }'
    echo '}'
} > "$out/Panel.swift"
swiftc -swift-version 6 -sdk "$sdk" "$out/Session.swift" "$out/Bridge.swift" "$out/Panel.swift" \
    Sources/Whisperer/Whisperer{Route,Usage,Worker,Attach,Binding}.swift tests/whisperer/HelperCheck.swift -o "$bundle/MacOS/Review"
CMUXTERM_REPO_ROOT="$out/inherited" "$bundle/MacOS/Review" "$out/current"
