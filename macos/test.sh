#!/bin/bash
# SPDX-License-Identifier: MIT
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p local
work=$(mktemp -d "$PWD/local/mac-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
xcrun swiftc -swift-version 6 -target "$(uname -m)-apple-macosx13.0" \
    macos/Deck.swift macos/App.swift macos/HotKeys.swift macos/tests/main.swift -o "$work/check"
python3 - "$work/check" <<'PY'
import http.server
import subprocess
import sys
import threading

class Fixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(b"""<!doctype html><script>
            window.actions = [];
            window.addEventListener('deck-command', event => actions.push(event.detail));
            </script>""")

with http.server.HTTPServer(("127.0.0.1", 0), Fixture) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    result = subprocess.run([sys.argv[1], f"http://127.0.0.1:{server.server_port}/"], timeout=20)
    server.shutdown()
    sys.exit(result.returncode)
PY
