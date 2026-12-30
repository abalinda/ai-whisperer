# Terminal input latency

Compare one-key echo with the WebSocket ping time on the same connection to estimate how much of the delay comes from the network. For fast editing of a longer prompt, type into the local composer and submit it once. Interactive programs still need a response from the host before Deck can display what the program actually echoed. The terminal never guesses the characters to display, including at hidden password prompts.

## What changed

Deck now combines input frames already available in one socket read into guarded tmux writes of up to 512 bytes each. It flushes in a microtask before the next I/O event, with no timer. Input stays in order across resize requests. The guard still checks pane movement and synchronized input inside tmux. Plain output without escapes skips the escape decoder.

## Reproduce

Run the relevant command from the repository. Replace the host or sandbox argument with an authorized target.

```sh
node test/terminal-latency.mjs
node test/terminal-latency.mjs ssh HOST
node test/terminal-latency.mjs boat SANDBOX_ID
```

Each run copies the probe, terminal module and vendored WebSocket library into a disposable directory on the target. It uses a temporary home, an explicit private tmux socket, an empty tmux configuration, an ephemeral loopback server and a one-time credential. The client sends a single byte or 32 separate one-byte frames to a raw-mode cat process and measures until all expected bytes return. Terminal driver echo is disabled. A WebSocket ping on the same connection provides the transport baseline. The remote modes relay the authenticated WebSocket through SSH standard input and output.

After three warm-up keys, each loopback run samples 150 pings, 150 single keys and 30 bursts. Each remote run samples 30 of each. Percentiles use nearest rank.

These measurements exclude startup, browser rendering, mobile keyboards, agent processing and production proxy routes. They describe the sampled connections at this time. Network conditions and host load vary.
