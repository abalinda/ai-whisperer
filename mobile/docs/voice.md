# Voice on each Deck machine

The selected machine handles dictation. A session uses its host, a launch uses its selected host, and a handoff uses its source. Settings → Voice has a separate configuration and test for each connected machine. A change applies only to the machine named in the dialog. Environment overrides must be changed on the host.

For independent operation, run VoiceIO on the loopback interface of **each** host. Use `http://127.0.0.1:8788` in that machine's settings. Keep a separate private bearer token on each host. The Mac can be asleep while the other hosts transcribe. Access a remote Deck directly over its private HTTPS origin if the Mac normally provides the SSH tunnel to the UI.

## Live transcription

Tap the microphone for silence detection, hold to dictate, or use the Mac app's push-to-talk shortcut. A preview replaces the meter as words arrive. Only a complete transcript can trigger commands or auto-send. A successful retry always goes to a draft for review.

Use a secure browser context (HTTPS or local loopback) with microphone permission. Proxies in front of Deck should forward WebSocket upgrades at `/api/voice`. Deck authenticates the browser before opening a separate connection to VoiceIO's `/ws/transcribe`. The AudioWorklet sends 16 kHz mono PCM. A browser lacking AudioWorklet support can use buffered recording.

If the stream fails, Deck submits the full clip via `/api/transcribe` to the same host. That endpoint tries VoiceIO and falls back to local Whisper. On failure, Retry keeps one recording in tab memory for five minutes. Discard, logout or a reload clears it. Cancelling a live stream prevents use of its result in Deck. Audio already streamed to VoiceIO may be processed or retained according to that service's configuration.

## Linux with systemd user services

The following is a reference installation for a fresh CPU host with Python 3.12, uv, ffmpeg and OpenSSL. Use an existing VoiceIO service if present. A second service cannot bind the same port. The English Parakeet model downloads on first startup.

```sh
umask 077
base="$HOME/.local/share/ai-whisperer/voiceio"
cfg="$HOME/.config/ai-whisperer"
units="$HOME/.config/systemd/user"
mkdir -p "$base" "$cfg" "$units"
uv venv "$base/venv"
uv pip install --python "$base/venv/bin/python" 'python-voiceio[server,sherpa]==1.24.7' 'sherpa-onnx==2.0.4'
test -s "$cfg/voiceio.env" || printf 'VOICE_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$cfg/voiceio.env"
cat > "$units/ai-whisperer-voiceio.service" <<'UNIT'
[Unit]
Description=VoiceIO for Deck
After=network-online.target
[Service]
EnvironmentFile=%h/.config/ai-whisperer/voiceio.env
Environment=VOICE_HOST=127.0.0.1 VOICE_PORT=8788 VOICE_DEVICE=cpu VOICE_MODEL=parakeet-tdt-0.6b-v2 VOICE_THREADS=2
ExecStart=%h/.local/share/ai-whisperer/voiceio/venv/bin/python -m voiceio.server
Restart=on-failure
RestartSec=30
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now ai-whisperer-voiceio
```

Use the token value from the private environment file when configuring that host in Deck. Alternatively set both `BOARD_VOICEIO_URL` and `BOARD_VOICEIO_TOKEN` in Deck's private service environment. Use `systemctl --user status ai-whisperer-voiceio` for service diagnostics. Check whether the host keeps user services running after logout.

## macOS

The dictation daemon and HTTP transcription server are separate. The Mac helper expects a previously configured VoiceIO environment with the server extra, a private token file at `~/.config/voiceio/server-token`, and an executable `~/.local/bin/voiceio-server-run.sh` like the following. Set the Python path to the actual VoiceIO environment.

```sh
#!/bin/bash
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export VOICE_HOST=127.0.0.1 VOICE_PORT=8788
export VOICE_TOKEN="$(cat "$HOME/.config/voiceio/server-token")"
exec "$HOME/voiceio-venv/bin/python" -m voiceio.server
```

Run `./install-voiceio-mac.sh`. It leaves occupied ports and conflicting LaunchAgents alone. Set `VOICEIO_RUNNER` for an alternate runner path. The helper installs `~/Library/LaunchAgents/org.ai-whisperer.voiceio.plist` with automatic restart and checks readiness. Logs go to `~/.local/state/ai-whisperer/voiceio.log`. To stop supervision, use `launchctl bootout gui/$(id -u)/org.ai-whisperer.voiceio` and remove that plist if it should stay disabled on subsequent logins.

## Verification and fallback

- On each machine check `curl -fsS http://127.0.0.1:8788/health`. Verify the listener belongs to the local VoiceIO process.
- Use **Settings → Voice → Test** on each machine. This also checks whether VoiceIO accepts Deck's bearer credentials using an empty upload.
- Dictate a test sentence with auto-send disabled. Confirm the preview appears and the complete sentence lands in the intended draft.
- Run `./install-whisper.sh` once per host to build the local fallback. It needs Git, CMake, a C++ toolchain, curl and sha256sum. The Deck service must have ffmpeg on its PATH. The language setting applies to Whisper. VoiceIO uses its own model and language configuration.
- Run `node --test test/voice-stream.test.mjs` to verify PCM conversion, stream relay, malformed data handling and fallback signals.
