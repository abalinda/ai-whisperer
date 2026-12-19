// SPDX-License-Identifier: MIT
// One emulator + authenticated WebSocket per visible workspace pane.
;(() => {
	const encoder = new TextEncoder()
	const limit = (n, min, max) => Math.min(max, Math.max(min, Math.floor(n)))
	const base = new URL(document.currentScript.src)
	let assets, pendingFocus
	const zoomListeners = new Set()
	const selections = new WeakMap()
	const fontKey = 'deck-terminal-font'
	let fontSize = 13
	try { fontSize = limit(Number(localStorage.getItem(fontKey)) || 13, 9, 28) } catch {}

	// Keep the emulator off the phone's critical path. Desktop starts both
	// local downloads in parallel without blocking the rest of the page.
	function loadEmulator() {
		if (assets) return assets
		const load = (element) => new Promise((resolve, reject) => {
			element.onload = resolve
			element.onerror = () => { element.remove(); reject(new Error('Emulator unavailable')) }
			document.head.append(element)
		})
		const style = document.createElement('link')
		style.rel = 'stylesheet'
		style.href = new URL('xterm.css' + base.search, base)
		const script = document.createElement('script')
		script.src = new URL('xterm.js' + base.search, base)
		assets = Promise.all([load(style), window.Terminal || load(script)]).catch(error => {
			assets = null
			style.remove()
			throw error
		})
		return assets
	}
	if (window.__DECK_MAC__ || matchMedia('(pointer:fine) and (hover:hover)').matches) loadEmulator().catch(() => {})

	function mount(element, options) {
		let instance, disposed = false
		const status = document.createElement('div')
		status.className = 'deck-tty-status'
		status.textContent = 'Opening terminal…'
		element.append(status)
		loadEmulator().then(() => {
			if (disposed) return
			status.remove()
			instance = attach(element, options)
			if (pendingFocus?.element === element) {
				if (pendingFocus.from === document.activeElement || document.activeElement === document.body) instance.focus()
				pendingFocus = null
			}
		}).catch(() => {
			if (!disposed) options.onUnavailable?.('Could not load the terminal. Using snapshots.')
		})
		return {
			focus() {
				if (disposed) return
				if (instance) instance.focus()
				else pendingFocus = { element, from: document.activeElement }
			},
			command: action => instance?.command?.(action),
			paste: text => instance?.paste(text) ?? false,
			fit: () => instance?.fit(),
			atBottom: () => instance?.atBottom?.() ?? false,
			dispose() {
				disposed = true
				if (pendingFocus?.element === element) pendingFocus = null
				instance?.dispose()
				status.remove()
			},
		}
	}

	// tmux itself handles terminal reports. Sending a second answer to the
	// foreground program can leave spurious text at the shell prompt.
	function suppressReports(term) {
		const handled = () => true
		for (const id of [
			{ final: 'n' }, { prefix: '?', final: 'n' }, { final: 'c' }, { prefix: '>', final: 'c' },
			{ intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' },
		]) term.parser.registerCsiHandler(id, handled)
		term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, handled)
		// Only literal links are actionable. Ignore OSC 8 hyperlinks and OSC 52 clipboard writes.
		for (const id of [4, 8, 10, 11, 12, 52]) term.parser.registerOscHandler(id, handled)
	}

	async function copy(text, what) {
		try {
			await navigator.clipboard.writeText(text)
			if (what === 'path') window.toast?.('Path copied')
		} catch {
			window.toast?.('Could not copy ' + what + '. Check clipboard permissions.')
		}
	}

	// Wrapped terminal lines are one logical string. Map JS offsets back to
	// cell columns only on a match, including combining and double-width text.
	function lineAt(term, y) {
		const buffer = term.buffer.active
		let end = y, text = ''
		while (end < buffer.length) {
			const wrap = buffer.getLine(end + 1)?.isWrapped
			text += buffer.getLine(end++).translateToString(!wrap)
			if (!wrap) break
		}
		function cell(offset, last) {
			if (!/[^ -~]/.test(text)) return offset
			for (let row = y; row < end; row++) {
				const line = buffer.getLine(row)
				for (let x = 0; x < term.cols; x++) {
					const c = line.getCell(x)
					if (!c?.getWidth()) continue
					offset -= c.getChars().length || 1
					if (offset < 0) return (row - y) * term.cols + x + (last ? c.getWidth() - 1 : 0)
				}
			}
			return (end - y) * term.cols - 1
		}
		return { text, end, cell }
	}

	function createSearch(term, frame) {
		const bar = document.createElement('div')
		bar.className = 'deck-find'
		bar.hidden = true
		bar.innerHTML = '<input type="text" spellcheck="false" placeholder="Find in terminal" aria-label="Find in terminal">' +
			'<output aria-live="polite"></output><button type="button" aria-label="Previous result">↑</button>' +
			'<button type="button" aria-label="Next result">↓</button><button type="button" aria-label="Close find">×</button>'
		frame.append(bar)
		const [input, count, prev, next, close] = bar.children
		let matches = [], index = -1, timer
		function move(step) {
			if (timer) return scan()
			if (!matches.length) return
			index = (index + step + matches.length) % matches.length
			const { row, i, length } = matches[index]
			const line = lineAt(term, row)
			const start = line.cell(i), end = line.cell(i + length - 1, true)
			const hit = row + Math.floor(start / term.cols)
			term.scrollToLine(Math.max(0, hit - Math.floor(term.rows / 2)))
			term.select(start % term.cols, hit, end - start + 1)
			count.textContent = (index + 1) + '/' + matches.length
			input.focus({ preventScroll: true })
		}
		function scan() {
			clearTimeout(timer)
			timer = 0
			if (bar.hidden || !frame.isConnected) return
			const q = input.value.toLowerCase()
			const buffer = term.buffer.active
			matches = []
			if (q) {
				for (let row = 0; row < buffer.length;) {
					const line = lineAt(term, row)
					const text = line.text.toLowerCase()
					for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
						// Keep just the string offsets. Resolving wide cells for
						// every occurrence of a common letter would be quadratic.
						matches.push({ row, i, length: q.length })
						if (matches.length >= 10000) break
					}
					if (matches.length >= 10000) break
					row = line.end
				}
			}
			prev.disabled = next.disabled = !matches.length
			index = matches.length - 1
			if (matches.length) move(0)
			else {
				count.textContent = q ? '0/0' : ''
				term.clearSelection()
			}
		}
		input.oninput = () => { clearTimeout(timer); timer = setTimeout(scan, 90) }
		bar.onkeydown = e => {
			if (e.isComposing) return
			if (e.key === 'Escape') close.click()
			else if (e.key === 'Enter') move(e.shiftKey ? -1 : 1)
			else return
			e.preventDefault()
			e.stopPropagation()
		}
		prev.onclick = () => move(-1)
		next.onclick = () => move(1)
		close.onclick = () => {
			bar.hidden = true
			clearTimeout(timer)
			matches = []
			term.clearSelection()
			term.focus()
		}
		return {
			step(direction) {
				if (bar.hidden) this.open()
				else move(direction)
			},
			open() {
				if (bar.hidden && term.hasSelection()) input.value = term.getSelection().split('\n')[0].slice(0, 256)
				bar.hidden = false
				input.focus({ preventScroll: true })
				input.select()
				scan()
			},
			dispose() { clearTimeout(timer) },
		}
	}

	// Only literal HTTP(S) and ordinary visible path tokens. Never run shell
	// commands or pass arbitrary schemes to the OS. Activation requires a gesture.
	function links(term, frame, node, session) {
		const token = /(?:^|[\s"'(`\[])(https?:\/\/[^\s"'<>\x60]+|(?:~?\/|\.{1,2}\/|[\w.-]+\/)[\w./@+-]+(?::\d+(?::\d+)?)?|[\w.-]+\.(?:m?js|jsx|tsx?|swift|css|html|json|toml|ya?ml|md|sh|py|go|rs|java|rb|cpp|h)(?::\d+(?::\d+)?)?)(?=$|[\s"'<>,;.)\x60\]])/gi
		async function activate(e, text) {
			if (!e.isTrusted || !frame.isConnected || e.button !== 0) return
			if (!(e.metaKey || e.ctrlKey)) return window.toast?.('⌘-click or Ctrl-click to follow')
			if (/^https?:\/\//i.test(text)) {
				let url
				try { url = new URL(text) } catch { return }
				if (url.username || url.password || /[\\\u202a-\u202e\u2066-\u2069]/.test(text)) return
				const a = document.createElement('a')
				a.href = url.href
				a.target = '_blank'
				a.rel = 'noopener noreferrer'
				a.click()
				return
			}
			const path = text.replace(/:\d+(?::\d+)?$/, '')
			const cwd = session()?.cwd
			const resolved = cwd && !/^(~?\/)/.test(path) ? cwd + '/' + path : path
			const finder = window.webkit?.messageHandlers?.deckReveal
			if (node.primary && window.__DECK_MAC__ && finder) {
				try { if (await finder.postMessage(resolved)) return } catch {}
			}
			await copy(resolved, 'path')
		}
		return {
			provideLinks(y, callback) {
				let row = y - 1
				const buffer = term.buffer.active
				while (row > 0 && buffer.getLine(row)?.isWrapped) row--
				const line = lineAt(term, row)
				const point = i => ({ x: i % term.cols + 1, y: row + Math.floor(i / term.cols) + 1 })
				const found = []
				for (const match of line.text.matchAll(token)) {
					const text = match[1].replace(/[.,;)\]]+$/, '')
					const i = match.index + match[0].length - match[1].length
					const start = point(line.cell(i)), end = point(line.cell(i + text.length - 1, true))
					if (y >= start.y && y <= end.y) found.push({ text, range: { start, end }, activate })
				}
				callback(found)
			},
		}
	}

	function attach(element, { node, session, currentSession, onFocus, onReady, onAuth, onUnavailable, onRead }) {
		let disposed = false, socket, ready = false, retries = 0, retryTimer, connectTimer, fitTimer
		const unavailable = (reason) => {
			if (!disposed) onUnavailable?.(reason)
		}
		if (!window.Terminal || !session.terminalId || (!node.primary && !node.token)) {
			queueMicrotask(() => unavailable('This machine needs an updated Deck server. Using snapshots.'))
			return { dispose() { disposed = true }, focus() {}, fit() {}, paste() { return false } }
		}
		const url = new URL(node.primary ? 'api/terminal' : node.url + '/api/terminal', location.href)
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
		const token = node.primary ? undefined : node.token
		const target = { pane: session.id, created: session.created, session: session.session, terminalId: session.terminalId, token }

		const frame = document.createElement('div')
		frame.className = 'deck-tty'
		const screen = document.createElement('div')
		const message = document.createElement('div')
		message.className = 'deck-tty-status'
		message.setAttribute('role', 'status')
		frame.append(screen, message)
		element.append(frame)
		const style = getComputedStyle(element)
		const term = new Terminal({
			fontFamily: 'Menlo, "SF Mono", Consolas, monospace',
			fontSize, lineHeight: 1.16, scrollback: 5000, cursorBlink: true, disableStdin: true,
			theme: {
				background: style.getPropertyValue('--term-bg').trim() || '#14171a',
				foreground: style.getPropertyValue('--term-text').trim() || '#d6dad3',
				cursor: '#e9ab68', selectionBackground: '#699bd460',
			},
		})
		suppressReports(term)
		term.open(screen)
		term.textarea?.setAttribute('aria-label', 'Terminal input for ' + (session.title || session.session))
		frame.addEventListener('focusin', () => { onFocus?.(); onRead?.(); reclaimSize() })
		term.onScroll(() => {
			if (term.buffer.active.viewportY === term.buffer.active.baseY) onRead?.()
		})
		frame.addEventListener('pointerdown', () => onFocus?.())

		function size() {
			const grid = screen.querySelector('.xterm-screen')
			// Derive cell size from the actual rendered grid. No xterm private APIs.
			const width = grid?.offsetWidth / term.cols || 8
			const height = grid?.offsetHeight / term.rows || 17
			return {
				cols: limit((frame.clientWidth - 26) / width, 10, 500),
				rows: limit((frame.clientHeight - 16) / height, 2, 240),
			}
		}

		// Keep the last column visible during a resize round trip, or when a
		// manually sized tmux window cannot reflow. Measure the unscaled grid.
		function fitScreen() {
			const grid = screen.querySelector('.xterm-screen')
			if (!frame.clientWidth || !grid?.offsetWidth) return
			const width = grid.offsetWidth + 14
			screen.style.width = width + 'px'
			const scale = Math.min(1, (frame.clientWidth - 12) / width)
			screen.style.transform = scale < 1 ? 'scale(' + scale + ')' : ''
		}
		let requested
		function reclaimSize() {
			if (ready && (term.cols !== requested.cols || term.rows !== requested.rows)) fit(true)
		}
		window.addEventListener('focus', reclaimSize)
		function fit(force = false) {
			if (!element.isConnected || disposed || !ready || socket.readyState !== WebSocket.OPEN || !frame.clientWidth || !frame.clientHeight) return
			fitScreen()
			const next = size()
			if (!force && next.cols === requested.cols && next.rows === requested.rows) return
			requested = next
			socket.send(JSON.stringify(next))
		}
		const observer = new ResizeObserver(() => {
			// ResizeObserver runs during layout. WebKit can suspend animation
			// frames in an occluded window, so don't defer sizing to one.
			fitScreen()
			if (!fitTimer) fitTimer = setTimeout(() => { fitTimer = 0; fit() }, 32)
		})
		observer.observe(frame)

		function send(bytes) {
			if (!element.isConnected || disposed || !ready || socket.readyState !== WebSocket.OPEN) return false
			if (bytes.byteLength + socket.bufferedAmount > 192 * 1024) {
				message.textContent = 'Input too large or connection busy. Paste less text.'
				return false
			}
			message.textContent = ''
			for (let start = 0; start < bytes.length; start += 16384) socket.send(bytes.subarray(start, start + 16384))
			return true
		}

		const search = createSearch(term, frame)
		term.registerLinkProvider(links(term, frame, node, () => currentSession?.() || session))
		selections.set(term.textarea, term)
		function zoom() {
			term.options.fontSize = fontSize
			clearTimeout(fitTimer)
			fitTimer = setTimeout(() => { fitTimer = 0; fit() }, 32)
		}
		zoomListeners.add(zoom)
		function command(action) {
			if (disposed || !element.isConnected) return
			if (action === 'newline') {
				if (document.activeElement !== term.textarea || !ready) return
				// A bare LF or CR can execute the current command. Only paste
				// literal text when the foreground program has opted in.
				if (!term.modes.bracketedPasteMode) {
					window.toast?.('This prompt cannot paste a new line safely. Use ⌘L to compose locally.')
					return
				}
				term.input('\x1b[200~\n\x1b[201~')
				return
			}
			if (action === 'find') return search.open()
			if (action === 'find-next' || action === 'find-previous') return search.step(action === 'find-next' ? 1 : -1)
			if (!['zoom-in', 'zoom-out', 'zoom-reset'].includes(action)) return
			fontSize = action === 'zoom-reset' ? 13 : limit(fontSize + (action === 'zoom-in' ? 1 : -1), 9, 28)
			try { localStorage.setItem(fontKey, String(fontSize)) } catch {}
			for (const notify of zoomListeners) notify()
		}
		frame.addEventListener('keydown', e => {
			if (e.defaultPrevented || e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return
			const key = e.key.toLowerCase()
			// Keep Unix Ctrl-F and Ctrl-C available to the foreground program.
			const shortcut = e.metaKey || e.shiftKey
			const action = ({ '=': 'zoom-in', '+': 'zoom-in', '-': 'zoom-out', '0': 'zoom-reset' })[key]
			if (action || (shortcut && key === 'f')) {
				e.preventDefault()
				e.stopPropagation()
				command(action || 'find')
			} else if (e.metaKey && key === 'g' && !e.ctrlKey) {
				e.preventDefault()
				e.stopPropagation()
				search.step(e.shiftKey ? -1 : 1)
			} else if (shortcut && key === 'c' && e.target === term.textarea && term.hasSelection()) {
				e.preventDefault()
				e.stopPropagation()
				copy(term.getSelection(), 'selection')
			} else if (e.metaKey && key === 'a' && e.target === term.textarea) {
				e.preventDefault()
				e.stopPropagation()
				term.selectAll()
			}
		}, true)
		// Let xterm perform bracketed paste exactly once. Never paste terminal
		// control strings via the plain-text clipboard.
		screen.addEventListener('paste', e => {
			if (!e.clipboardData) return
			e.preventDefault()
			e.stopImmediatePropagation()
			if (ready && element.isConnected) term.paste(e.clipboardData.getData('text/plain').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ''))
		}, true)
		term.attachCustomKeyEventHandler((e) => {
			if (e.defaultPrevented) return false
			if (e.key === 'Enter' && e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.isComposing) {
				e.preventDefault()
				if (e.type === 'keydown' && !e.repeat) command('newline')
				return false
			}
			if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.isComposing) {
				const bytes = ({ ArrowLeft: '\x1bb', ArrowRight: '\x1bf', Backspace: '\x17', Delete: '\x1bd' })[e.key]
				if (typeof bytes === 'string') {
					e.preventDefault()
					if (e.type === 'keydown') term.input(bytes)
					return false
				}
			}
			if (e.metaKey) {
				if (e.isComposing || e.ctrlKey || e.altKey || e.shiftKey) return false
				// Use the CLI's line editor. The outer WebView must not navigate
				// its history or scroll the whole app when the terminal has focus.
				const action = {
					ArrowLeft: () => term.input('\x01'),
					ArrowRight: () => term.input('\x05'),
					ArrowUp: () => term.scrollToTop(),
					ArrowDown: () => term.scrollToBottom(),
					Backspace: () => term.input('\x05\x15'),
					Delete: () => term.input('\x05\x15'),
				}
				if (!Object.hasOwn(action, e.key)) return false
				e.preventDefault()
				if (e.type === 'keydown' && !e.repeat) action[e.key]()
				return false
			}
			return !(e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key))
		})
		term.onData(data => send(encoder.encode(data)))
		term.onBinary(data => send(Uint8Array.from(data, ch => ch.charCodeAt(0))))

		function connect() {
			if (disposed) return
			// A detached background tab has no grid size. Reconnect when reopened.
			if (!element.isConnected) return unavailable('Background tab disconnected.')
			message.textContent = retries ? 'Reconnecting…' : 'Connecting…'
			let client
			try {
				client = socket = new WebSocket(url)
			} catch {
				return unavailable('Unable to connect to terminal. Using snapshots.')
			}
			client.binaryType = 'arraybuffer'
			connectTimer = setTimeout(() => client.close(), 12000)
			client.onopen = () => {
				if (disposed || client !== socket) return
				if (!element.isConnected) return client.close(4409)
				requested = size()
				client.send(JSON.stringify({ ...target, ...requested }))
			}
			let reset = false, queued = 0
			client.onmessage = ({ data }) => {
				if (disposed || client !== socket || client.readyState !== WebSocket.OPEN) return
				if (typeof data === 'string') {
					const { cols, rows } = JSON.parse(data)
					if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols > 2000 || rows > 1000) {
						return client.close(4400, 'Invalid screen size')
					}
					term.resize(cols, rows)
					reset = true
					return
				}
				const snapshot = reset
				if (reset) {
					reset = false
					clearTimeout(connectTimer)
					fitScreen()
				}
				// WebSocket consumers don't expose receive-side backpressure.
				// Bound the parser queue and recover from a fresh tmux snapshot.
				const size = data.byteLength
				queued += size
				if (queued > 12 * 1024 * 1024) return client.close(4013, 'Output backlog')
				term.write(new Uint8Array(data), () => {
					queued -= size
					if (disposed || client !== socket || client.readyState !== WebSocket.OPEN) return
					if (snapshot) {
						const { cursorY } = term.buffer.active
						frame.scrollTop = (cursorY + 2) * screen.getBoundingClientRect().height / term.rows - frame.clientHeight
					}
					if (ready) return
					ready = true
					retries = 0
					term.options.disableStdin = false
					message.textContent = ''
					fit()
					onReady?.()
				})
			}
			client.onclose = ({ code }) => {
				clearTimeout(connectTimer)
				if (disposed || client !== socket) return
				ready = false
				term.options.disableStdin = true
				if (code === 4401) return onAuth?.()
				if (code === 4410) return unavailable('Input blocked. Check the pane and tmux synchronization.')
				if (code === 4409) return unavailable('The terminal session changed.')
				if ((code >= 4400 && code <= 4500) || retries >= 3) return unavailable('Live terminal unavailable. Using snapshots.')
				message.textContent = 'Terminal disconnected. Reconnecting…'
				retryTimer = setTimeout(connect, 400 * 2 ** retries++)
			}
		}
		connect()
		return {
			focus() { if (!disposed) term.focus() },
			atBottom() {
				return ready && !disposed && element.contains(document.activeElement) &&
					term.buffer.active.viewportY === term.buffer.active.baseY &&
					frame.scrollHeight - frame.clientHeight - frame.scrollTop < 20
			},
			paste(text) {
				if (!element.isConnected || disposed || !ready || socket.readyState !== WebSocket.OPEN) return false
				term.paste(text)
				return true
			},
			fit, command,
			dispose() {
				if (disposed) return
				disposed = true
				clearTimeout(fitTimer)
				window.removeEventListener('focus', reclaimSize)
				clearTimeout(retryTimer)
				clearTimeout(connectTimer)
				observer.disconnect()
				zoomListeners.delete(zoom)
				search.dispose()
				selections.delete(term.textarea)
				socket?.close()
				term.dispose()
				frame.remove()
			},
		}
	}
	window.DeckTerminal = {
		mount,
		selection: () => selections.get(document.activeElement)?.getSelection() || '',
		selectAll() {
			const term = selections.get(document.activeElement)
			if (!term) return false
			term.selectAll()
			return true
		},
	}
})()
