#!/bin/bash
# SPDX-License-Identifier: MIT
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p local
work=$(mktemp -d "$PWD/local/build.XXXXXX")
trap 'rm -rf "$work"' EXIT
bundle="$work/Whisperer Deck.app"
contents="$bundle/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$work/Deck.iconset"
cp macos/Info.plist "$contents/Info.plist"
plutil -lint "$contents/Info.plist" macos/Deck.entitlements
xcrun swiftc -swift-version 6 -O -target "$(uname -m)-apple-macosx13.0" \
    macos/*.swift -o "$contents/MacOS/WhispererDeck"
for width in 16 32 128 256 512; do
    base="$work/Deck.iconset/icon_${width}x${width}"
    sips -Z "$width" public/icon-512.png --out "$base.png" >/dev/null
    sips -Z "$((2 * width))" public/icon-512.png --out "$base@2x.png" >/dev/null
done
iconutil -c icns "$work/Deck.iconset" -o "$contents/Resources/Deck.icns"
codesign --force --options runtime --sign "${DECK_SIGN_IDENTITY:--}" \
    --entitlements macos/Deck.entitlements "$bundle"
codesign --verify --strict "$bundle"
dest="$PWD/local/Whisperer Deck.app"
if [[ -e "$dest" ]]; then
    [[ "$(plutil -extract CFBundleIdentifier raw "$dest/Contents/Info.plist")" == org.ai-whisperer.WhispererDeck ]] || exit 1
    mv "$dest" "$work/previous.app"
fi
mv "$bundle" "$dest"
echo "Built $dest"
