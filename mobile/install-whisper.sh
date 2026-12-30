#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Aleksandar Balinda
# Build whisper.cpp and fetch one speech model, so the board can turn voice into text on this machine.
# Audio then never leaves this machine. Safe to run again: it skips what is already in place.
# Both the source commit and the model are pinned and checked.
set -euo pipefail

VERSION=v1.9.5
COMMIT=d1be6fde11ac6e0407606b4e42fe72d34add8037
MODEL=ggml-small-q5_1.bin
MODEL_SHA256=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
DIR="$HOME/.local/share/ai-whisperer/whisper"
mkdir -p "$DIR"
verify_model() { [[ -f "$1" && "$(sha256sum "$1" | awk '{print $1}')" == "$MODEL_SHA256" ]]; }

if [ ! -x "$DIR/whisper-cli" ]; then
	echo "→ building whisper.cpp $VERSION"
	src=$(mktemp -d)
	trap 'rm -rf "$src"' EXIT
	git clone -q --depth 1 --branch "$VERSION" https://github.com/ggml-org/whisper.cpp "$src"
	[ "$(git -C "$src" rev-parse HEAD)" = "$COMMIT" ] || { echo "whisper.cpp $VERSION is not commit $COMMIT. Stopping."; exit 1; }
	cmake -S "$src" -B "$src/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF >/dev/null
	cmake --build "$src/build" -j "${JOBS:-$(getconf _NPROCESSORS_ONLN)}" --target whisper-cli >/dev/null
	install -m 755 "$src/build/bin/whisper-cli" "$DIR/whisper-cli"
fi

if ! verify_model "$DIR/$MODEL"; then
	echo "→ downloading $MODEL"
	curl -fsSL "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MODEL" -o "$DIR/$MODEL.part"
	verify_model "$DIR/$MODEL.part" || { echo "$MODEL failed its checksum. Stopping."; rm -f "$DIR/$MODEL.part"; exit 1; }
	mv "$DIR/$MODEL.part" "$DIR/$MODEL"
fi

echo "✓ whisper ready: $DIR/whisper-cli with $MODEL"
