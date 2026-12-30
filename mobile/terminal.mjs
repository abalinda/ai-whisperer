// SPDX-License-Identifier: MIT
import { spawn } from 'node:child_process'
import WebSocket from './vendor/ws/index.js'

// Older clients did not include their preview. For a confirmed action, only
// accept the same terminal, agent, execution state and outstanding question.
export function requireConfirmedState(session, expected, created, terminalId) {
	if (expected === undefined) return
	if (session && expected && (created == null || session.created === created) &&
		(!terminalId || session.terminalId === terminalId) && session.harness === expected.harness &&
		session.status === expected.status && (session.prompt?.fingerprint ?? null) === expected.prompt) return
	throw Object.assign(new Error('The session changed. Review the action again.'), { status: 409 })
}

// Credentials never enter the URL, protocol list, process arguments or logs.
// Browsers send the primary cookie automatically. A different origin needs an
// explicitly allowed origin AND the destination's own bearer token.
export function installSockets(server, { isAuthed, isAllowedOrigin, terminal, voice }) {
	const gateway = new WebSocket.Server({ noServer: true, perMessageDeflate: false, maxPayload: 65536 })
	server.on('upgrade', (req, socket, head) => {
		const endpoint = req.url?.match(/^\/(?:[^/?#]+\/)*api\/(terminal|voice)$/)?.[1]
		const handler = endpoint === 'terminal' ? terminal : endpoint === 'voice' ? voice : null
		if (!handler || !req.headers.origin || gateway.clients.size >= 64) return socket.destroy()
		const origin = req.headers.origin
		const sameHost = origin === 'https://' + req.headers.host || origin === 'http://' + req.headers.host
		if (!sameHost && !isAllowedOrigin(origin)) return socket.destroy()
		gateway.handleUpgrade(req, socket, head, (ws) => {
			ws.on('error', () => ws.terminate())
			const deadline = setTimeout(() => ws.close(4401, 'Log in first'), 8000)
			let heartbeat
			ws.on('close', () => {
				clearTimeout(deadline)
				clearInterval(heartbeat)
			})
			ws.once('message', async (bytes, binary) => {
				ws.pause()
				try {
					if (binary || bytes.length > 4096) return ws.close(4400, 'Invalid handshake')
					const hello = JSON.parse(bytes.toString())
					if (!sameHost && !hello.token) return ws.close(4403, 'Remote token required')
					if (!sameHost || hello.token) delete req.headers.cookie
					req.headers.authorization = typeof hello.token === 'string' ? 'Bearer ' + hello.token : ''
					delete hello.token
					if (!await isAuthed(req)) return ws.close(4401, 'Log in first')
					if (ws.readyState !== WebSocket.OPEN) return
					clearTimeout(deadline)
					let alive = true
					ws.on('pong', () => { alive = true })
					heartbeat = setInterval(async () => {
						if (!alive) return ws.terminate()
						alive = false
						ws.ping()
						if (!await isAuthed(req).catch(() => false)) ws.close(4401, 'Log in again')
					}, 20000)
					await handler(ws, hello, req)
				} catch {
					ws.close(4400, 'Cannot start stream')
				} finally {
					ws.resume()
				}
			})
		})
	})
}

const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
const dimensions = ({ cols, rows }) => integer(cols, 10, 500) && integer(rows, 2, 240)
const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

// Control mode escapes backslashes and non-printing bytes using octal.
// Use latin1 as a byte-preserving transport; a UTF-8 sequence can span chunks.
export function unescapeControl(line) {
	if (!line.includes('\\')) return Buffer.from(line, 'latin1')
	return Buffer.from(line.replace(/\\(\\|[0-7]{3})/g, (_, value) => value === '\\' ? value : String.fromCharCode(parseInt(value, 8))), 'latin1')
}

// Reconstruct a terminal from the current screen, including scrollback and
// input modes that were enabled before the client attached.
function snapshot(info, lines) {
	const [, , , , , , x, y, visible, alternate, cursor, keypad, paste, mouse, drag, motion, sgr] = info
	const modes = [cursor && 1, paste && 2004, motion ? 1003 : drag ? 1002 : mouse && 1000, sgr && 1006].filter(Boolean)
	const start = '\x1bc' + (alternate ? '\x1b[?1049h' : '')
	const end = '\x1b[0m' + modes.map((n) => '\x1b[?' + n + 'h').join('') + (keypad ? '\x1b=' : '') +
		(visible ? '' : '\x1b[?25l') + '\x1b[' + (y + 1) + ';' + (x + 1) + 'H'
	return Buffer.concat([Buffer.from(start), unescapeControl(lines.join('\r\n')), Buffer.from(end)])
}

const format = [
	'pid', 'session_created', 'pane_dead', 'pane_id', 'pane_width', 'pane_height', 'cursor_x', 'cursor_y', 'cursor_flag',
	'alternate_on', 'keypad_cursor_flag', 'keypad_flag', 'bracket_paste_flag', 'mouse_standard_flag', 'mouse_button_flag', 'mouse_all_flag', 'mouse_sgr_flag', 'window_id',
].map((field) => '#{' + field + '}').join(':')

export async function openTerminal(ws, hello, paneOf) {
	const id = hello.pane
	if (typeof id !== 'string' || !/^%\d+$/.test(id) || !dimensions(hello)) return ws.close(4400, 'Invalid terminal')
	const pane = await paneOf(id).catch(() => null)
	if (!pane || !pane.terminalId || !/^\$\d+$/.test(pane.sessionId) || !/^@\d+$/.test(pane.windowId) ||
		pane.terminalId !== hello.terminalId || pane.created !== hello.created || pane.session !== hello.session) {
		return ws.close(4409, 'Session changed')
	}
	if (ws.readyState !== WebSocket.OPEN) return
	// Attach to the session ID, never a window or pane (which would select
	// it for other clients). Participate in tmux sizing like a local terminal.
	// With ignore-size, a second attached client can cut off Deck's right edge.
	const env = { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8' }
	delete env.TMUX
	const client = spawn('tmux', ['-C', 'attach-session', '-E', '-f', 'active-pane', '-t', pane.sessionId], {
		env, stdio: ['pipe', 'pipe', 'ignore'],
	})
	let ready = false, ended = false, refreshing = false, dirty = false, updateTimer, checkTimer
	const queue = []
	let block = null, partial = '', lastSize
	const deadline = setTimeout(() => stop(4500, 'Attach timed out'), 8000)
	const target = '%output ' + id + ' '
	const identify = 'display-message -p -t ' + id + ' "' + format + '"'

	function stop(code = 4409, reason = 'Terminal disconnected') {
		if (ended) return
		ended = true
		clearTimeout(deadline)
		clearTimeout(updateTimer)
		clearInterval(checkTimer)
		client.stdin.end()
		if (client.exitCode == null) {
			// Ending stdin detaches a control client. Never kill the pane.
			const kill = setTimeout(() => client.kill(), 1000)
			kill.unref()
			client.once('close', () => clearTimeout(kill))
		}
		if (ws.readyState === WebSocket.OPEN) ws.close(code, reason)
	}
	ws.once('close', () => stop())
	client.on('error', () => stop(4500, 'Cannot run tmux'))
	client.on('close', () => stop(ready ? 4409 : 4500))
	client.stdin.on('error', () => stop())
	client.stdout.on('error', () => stop())

	function command(text, callback) {
		if (ended) return
		if (queue.length > 2048 || client.stdin.writableLength > 1024 * 1024) return stop(1013, 'Input backlog')
		queue.push(callback)
		client.stdin.write(text + '\n')
	}

	function metadata(line) {
		const data = line?.replace(/:([%@])/g, ':').split(':').map(Number)
		if (!data || String(data[0]) !== pane.serverPid || data[1] * 1000 !== pane.created || data[2] ||
			'%' + data[3] !== id || '@' + data[17] !== pane.windowId ||
			!integer(data[4], 1, 2000) || !integer(data[5], 1, 1000)) {
			stop(4409, 'Session changed')
			return null
		}
		return data
	}

	function queueRefresh() {
		if (ended || updateTimer) return
		updateTimer = setTimeout(() => {
			updateTimer = null
			refresh()
		}, 24)
	}
	function refreshed() {
		refreshing = false
		if (dirty) queueRefresh()
	}
	function refresh() {
		if (ended) return
		if (refreshing) { dirty = true; return }
		dirty = false
		refreshing = true
		command(identify, ([line]) => {
			const info = metadata(line)
			if (!info) return
			const [, , , , cols, rows] = info
			if (lastSize?.cols === cols && lastSize?.rows === rows) {
				return refreshed()
			}
			command('capture-pane -peC -S -400 -t ' + id, (lines) => {
				lastSize = { cols, rows }
				ws.send(JSON.stringify(lastSize))
				ws.send(snapshot(info, info[9] ? lines.slice(-rows) : lines))
				clearTimeout(deadline)
				ready = true
				refreshed()
			})
		})
	}

	function fit({ cols, rows }) {
		// No persistent resize-window or window-size option changes. tmux
		// continues to arbitrate dimensions for shared windows.
		command('refresh-client -C ' + pane.windowId + ':' + cols + 'x' + rows, queueRefresh)
	}

	function lineReceived(line) {
		if (block) {
			if (line === '%end ' + block.key || line === '%error ' + block.key) {
				const result = block
				block = null
				if (line.startsWith('%error')) return stop(ready ? 4409 : 4500, 'tmux command failed')
				if (result.key.endsWith(' 1')) queue.shift()?.(result.lines)
				return
			}
			if ((block.size += line.length + 1) > 8 * 1024 * 1024) return stop(1009, 'Snapshot too large')
			block.lines.push(line)
		} else if (line.startsWith('%begin ')) {
			block = { key: line.slice(7), lines: [], size: 0 }
		} else if (line.startsWith(target) && ready) {
			if (ws.bufferedAmount > 2 * 1024 * 1024) return stop(1013, 'Output backlog')
			ws.send(unescapeControl(line.slice(target.length)))
		} else if (line.startsWith('%layout-change ' + pane.windowId + ' ')) {
			queueRefresh()
		} else if (line.startsWith('%session-changed ') && !line.startsWith('%session-changed ' + pane.sessionId + ' ')) {
			stop()
		} else if (line.startsWith('%exit') || line === '%window-close ' + pane.windowId) {
			stop()
		}
	}

	client.stdout.setEncoding('latin1')
	client.stdout.on('data', (chunk) => {
		const lines = (partial + chunk).split('\n')
		partial = lines.pop()
		if (partial.length > 8 * 1024 * 1024) return stop(1009)
		for (const line of lines) {
			if (ended) return
			lineReceived(line)
		}
	})
	// A user can move a pane or enable input mirroring after we attach.
	// Evaluate both guards in tmux itself on every input command.
	const unsafe = '#{||:#{synchronize-panes},#{!=:#{window_id},' + pane.windowId + '}}'
	const prefix = 'if-shell -F -t ' + id + ' "' + unsafe + '" { display-message -p blocked } { send-keys -t ' + id + ' -H'
	function checkInput([warning]) {
		if (warning === 'blocked') stop(4410, 'Input blocked: pane moved or synchronized')
	}
	let pending = '', scheduled = false
	function flushInput() {
		if (!pending || ended) return
		// Only hexadecimal bytes reach the tmux parser. Control mode emits a
		// response for if-shell and a second one for the selected branch.
		command(prefix + pending + ' }')
		queue.push(checkInput)
		pending = ''
	}
	ws.on('message', (bytes, binary) => {
		if (ended || !ready) return
		if (!binary) {
			flushInput()
			try {
				const request = JSON.parse(bytes.toString())
				if (dimensions(request)) return fit(request)
			} catch {}
			return stop(4400, 'Invalid resize')
		}
		// Coalesce only frames already received in this read. Flush before the
		// next I/O event without a timer, local echo, or per-key round trip.
		for (let i = 0; i < bytes.length && !ended; i++) {
			pending += ' ' + hex[bytes[i]]
			if (pending.length === 512 * 3) flushInput()
		}
		if (pending && !scheduled) {
			scheduled = true
			queueMicrotask(() => {
				scheduled = false
				flushInput()
			})
		}
	})
	fit(hello)
	refresh()
	checkTimer = setInterval(() => command(identify, ([line]) => metadata(line)), 5000)
}
