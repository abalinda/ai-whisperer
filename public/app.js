// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// ai-whisperer v5 front end: multi-machine, SSE realtime, jobs, PR badges, zero build step.
const $ = (id) => document.getElementById(id)
const app = $('app')

const ICON = {
	branch: '<svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 5-12 3-12 7"/></svg>',
	star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z"/></svg>',
	chevron: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
}
const STATE_LABEL = { 'needs-you': 'Needs you', working: 'Working', done: 'Done', running: 'Running', shell: 'Shell', snoozed: 'Snoozed', offline: 'Offline' }
const KEY_BUTTONS = [['esc', 'Esc'], ['stab', '⇧Tab'], ['up', '↑'], ['down', '↓'], ['enter', '⏎'], ['1', '1'], ['2', '2'], ['3', '3'], ['tab', 'Tab'], ['left', '←'], ['right', '→'], ['ctrlc', '^C']]
const SLASH_COMMANDS = [
	['/compact', 'Compact conversation context'],
	['/clear', 'Clear conversation history'],
	['/cost', 'Show token usage and cost'],
	['/status', 'Session status & model info'],
	['/diff', 'Inspect uncommitted changes'],
	['/review', 'Review current changes'],
]
const SHELL_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'console', 'terminal'])
const NON_SHELL_LANGS = new Set(['json', 'jsonc', 'sql', 'ts', 'tsx', 'typescript', 'js', 'jsx', 'javascript', 'mjs', 'cjs', 'python', 'py', 'html', 'htm', 'css', 'scss', 'markdown', 'md', 'yaml', 'yml', 'diff', 'patch', 'toml', 'xml', 'svg', 'go', 'rust', 'rs', 'swift', 'java', 'kotlin', 'c', 'cpp', 'h', 'rb', 'ruby', 'php', 'prisma', 'graphql', 'gql', 'lean', 'tla', 'txt', 'text', 'csv'])
const LANGS = [['en', 'English'], ['pt', 'Português'], ['es', 'Español'], ['sr', 'Srpski'], ['auto', 'Detect automatically']]
const WORD_NUMBERS = { one: '1', two: '2', three: '3', four: '4', first: '1', second: '2', third: '3' }
const MODELS = [
	['fable', 'Fable', 'MAX IQ', 'Most capable. Uses limits fastest.'],
	['opus', 'Opus', 'DAILY', 'Strong all-rounder.'],
	['sonnet', 'Sonnet', 'FAST', 'Faster, lighter work.'],
	['haiku', 'Haiku', 'LITE', 'Fastest, simple tasks.'],
]
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const EFFORT_SHORT = { low: 'low', medium: 'med', high: 'high', xhigh: 'xhigh', max: 'max' }
const DEFAULT_CLAUDE_CATALOG = {
	families: MODELS.map(([family, label, tier, hint]) => ({
		family,
		label,
		fullLabel: label,
		tier,
		hint,
		efforts: EFFORTS.map((effort) => ({ effort, modelId: family })),
	})),
	efforts: [...EFFORTS],
	modes: [
		{ id: 'auto', label: 'auto' },
		{ id: 'default', label: 'ask each time' },
		{ id: 'acceptEdits', label: 'accept edits' },
		{ id: 'plan', label: 'plan' },
	],
	presets: [
		{ modelId: 'opus', family: 'opus', effort: 'high', label: 'Opus · high' },
		{ modelId: 'opus', family: 'opus', effort: 'xhigh', label: 'Opus · xhigh' },
		{ modelId: 'sonnet', family: 'sonnet', effort: 'medium', label: 'Sonnet · med' },
		{ modelId: 'fable', family: 'fable', effort: 'max', label: 'Fable · max' },
		{ modelId: 'haiku', family: 'haiku', effort: 'low', label: 'Haiku · low' },
	],
}

const S = {
	authed: false,
	view: 'list',
	pane: null, // "${nodeId}:${paneId}"
	paneData: null,
	group: 'stable',
	activity: null,
	filter: 'all',
	nodeFilter: 'all',
	query: '',
	needs: new Set(),
	html: {},
	termText: null,
	termCols: 80,
	timer: null,
	chat: null,
	model: null,
	modelDraft: null,
	launch: { nodeId: null, folder: null, harness: null, model: '', effort: '' },
	drafts: new Map(),
	pending: [],
	openTools: new Set(),
	closedTools: new Set(),
	lastJobsFetch: 0,
	logCtx: null,
	renameTarget: null,
	runBangCmd: null,
	voiceioStatus: null,
	subagentsOpen: new Map(),
	subagentCtx: null,
	subagentTimer: null,
}
const THEMES = { system: 'System', light: 'Light', dark: 'Dark' }
const settings = loadSettings()
systemDark.addEventListener('change', () => applyTheme(settings.theme))

// ---------- settings & helpers

function loadSettings() {
	const defaults = { autoSend: false, lang: 'en', keys: false, mode: 'chat' }
	let saved = {}
	try {
		saved = JSON.parse(localStorage.getItem('board-settings') || '{}')
	} catch {}
	const merged = { ...defaults, ...saved }
	if (!Object.hasOwn(THEMES, merged.theme)) merged.theme = 'system'
	if (!LANGS.some(([value]) => value === merged.lang)) merged.lang = 'en'
	return merged
}
function saveSettings() {
	try {
		localStorage.setItem('board-settings', JSON.stringify(settings))
	} catch {}
}

const draftStorageKey = 'board-text-drafts-v1'
const draftMaxAge = 7 * 24 * 60 * 60 * 1000
const submissions = new Set()
let activeDraftIdentity = null

function loadTextDrafts() {
	try {
		const saved = JSON.parse(localStorage.getItem(draftStorageKey) || '{}')
		return new Map(Object.entries(saved).filter(([, record]) =>
			typeof record?.text === 'string' && Date.now() - record.at < draftMaxAge))
	} catch {
		return new Map()
	}
}
const savedTextDrafts = loadTextDrafts()

function persistTextDrafts() {
	for (const [key, record] of savedTextDrafts) {
		if (Date.now() - record.at >= draftMaxAge) savedTextDrafts.delete(key)
	}
	try {
		if (savedTextDrafts.size) localStorage.setItem(draftStorageKey, JSON.stringify(Object.fromEntries(savedTextDrafts)))
		else localStorage.removeItem(draftStorageKey)
	} catch {}
}

function paneDraftIdentity(key) {
	const session = byKey(key)
	if (!Number.isFinite(session?.created) || session.created <= 0) return null
	const node = NodeManager.get(session.nodeId)
	return JSON.stringify([key, node?.url || location.origin, session.created])
}

function textDraft(id, key = S.pane) {
	const storedKey = id === 'text' ? paneDraftIdentity(key) : id
	const record = storedKey ? savedTextDrafts.get(storedKey) : S.drafts.get(key)
	return record && Date.now() - record.at < draftMaxAge ? record.text : ''
}

function saveTextDraft(id, text, key = S.pane, storedKey = id === 'text' ? paneDraftIdentity(key) : id) {
	if (id === 'text' && !key) return
	const drafts = storedKey ? savedTextDrafts : S.drafts
	const draftKey = storedKey || key
	if (text.trim()) drafts.set(draftKey, { text, at: Date.now() })
	else drafts.delete(draftKey)
	if (storedKey) persistTextDrafts()
}

function toast(message) {
	const el = $('toast')
	el.textContent = message
	el.classList.remove('hidden')
	clearTimeout(toast.timer)
	toast.timer = setTimeout(() => el.classList.add('hidden'), 3500)
}

const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const label = (s) => (s.window === '0' ? s.session : `${s.session}:${s.window}`)
const displayTitle = (s) => (s?.title || '').trim() || label(s)
const PAGE_BUILD_ID = document.querySelector('meta[name="deck-build"]')?.content || ''
const firstLine = (text) => (text || '').split('\n').find((line) => line.trim()) || ''
const short = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text)
const isNeeds = (s) => displayStatus(s) === 'needs-you'

function ago(ms) {
	if (!ms) return ''
	const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
	if (s < 60) return `${s}s`
	if (s < 3600) return `${Math.round(s / 60)}m`
	if (s < 86400) return `${Math.round(s / 3600)}h`
	return `${Math.round(s / 86400)}d`
}

function setHtml(key, el, html) {
	if (S.html[key] === html) return
	S.html[key] = html
	el.innerHTML = html
}

// Keep the same order through tool calls, title changes and turn transitions.
// Pane IDs increase within a tmux server. Preserve the machine bar's order.
function ordered(list) {
	const machines = NodeManager.all().map((n) => n.id)
	return [...list].sort((a, b) =>
		Number(!!b.pinned) - Number(!!a.pinned) ||
		machines.indexOf(a.nodeId) - machines.indexOf(b.nodeId) ||
		Number(a.id.slice(1)) - Number(b.id.slice(1)))
}

function parsePaneKey(raw) {
	if (!raw) return null
	const i = raw.indexOf(':')
	if (i > 0) return { key: raw, nodeId: raw.slice(0, i), paneId: raw.slice(i + 1) }
	return { key: `primary:${raw}`, nodeId: 'primary', paneId: raw }
}

function normalizeUrl(raw) {
	return String(raw || '').trim().replace(/\/+$/, '')
}

const isDesktop = () => matchMedia('(min-width: 960px)').matches
const isFinePointer = () => !matchMedia('(pointer: coarse)').matches

function topOpenSheet() {
	const confirm = $('sheet-confirm')
	if (confirm && !confirm.classList.contains('hidden')) return confirm
	const open = [...document.querySelectorAll('.sheet:not(.hidden)')]
	return open.length ? open[open.length - 1] : null
}

function closeSheet(sheet) {
	if (!sheet) return
	if (sheet.id === 'sheet-confirm') return closeConfirm(false)
	if (sheet.id === 'sheet-subagent') stopSubagentWatch()
	if (sheet.id === 'sheet-inbox') requestAnimationFrame(markLatestRead)
	if (sheet.id === 'sheet-new') {
		pictureDrafts.delete('new-prompt')
		renderPictures('new-prompt')
	}
	sheet.classList.add('hidden')
	if (sheet.id === 'sheet-menu') {
		const menu = sessionMenu
		sessionMenu = null
		restoreSessionMenuFocus(menu)
	}
}

function isEditable(el) {
	if (!el) return false
	const tag = el.tagName
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

// ---------- multi-machine manager (NodeManager)

const NodeManager = {
	nodes: new Map(),

	init() {
		this.nodes.clear()
		this.nodes.set('primary', {
			id: 'primary',
			label: '',
			role: 'dev',
			url: '',
			token: null,
			primary: true,
			status: 'connecting',
			state: null,
			jobs: [],
			lastOk: 0,
			sseConnected: false,
			sseAbort: null,
			sseRetry: 2000,
			sseTimer: null,
		})
		let saved = []
		try {
			saved = JSON.parse(localStorage.getItem('board-nodes') || '[]')
		} catch {}
		for (const item of Array.isArray(saved) ? saved : []) {
			if (!item?.id || !item?.url || item.id === 'primary') continue
			this.nodes.set(item.id, {
				id: item.id,
				label: item.label || item.id,
				role: item.role || 'dev',
				url: normalizeUrl(item.url),
				token: item.token || null,
				primary: false,
				status: item.token ? 'connecting' : 'auth',
				state: null,
				jobs: [],
				lastOk: 0,
				sseConnected: false,
				sseAbort: null,
				sseRetry: 2000,
				sseTimer: null,
			})
		}
	},

	save() {
		const list = [...this.nodes.values()]
			.filter((n) => !n.primary)
			.map(({ id, label: lbl, role, url, token }) => ({ id, label: lbl, role, url, token }))
		try {
			localStorage.setItem('board-nodes', JSON.stringify(list))
		} catch {}
	},

	get(id) {
		return this.nodes.get(id || 'primary')
	},

	all() {
		return [...this.nodes.values()]
	},

	online() {
		return this.all().filter((n) => n.status === 'online' && n.state)
	},

	authed() {
		return this.all().filter((n) => (n.primary && n.status === 'online') || (!n.primary && n.token && n.status !== 'auth'))
	},

	multi() {
		return this.nodes.size > 1
	},

	displayName(node) {
		if (!node) return ''
		if (node.primary) return node.state?.node?.name || node.state?.health?.host || 'Primary'
		return node.label || node.state?.node?.name || node.id
	},

	upsertSecondary({ id, label: lbl, role, url, token }) {
		const cleanUrl = normalizeUrl(url)
		const existing = id ? this.nodes.get(id) : null
		const nodeId = existing ? existing.id : `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
		if (existing) this.stopSSE(existing)
		const node = {
			id: nodeId,
			label: lbl.trim(),
			role: role || existing?.role || 'dev',
			url: cleanUrl,
			token: token || null,
			primary: false,
			status: token ? 'connecting' : 'auth',
			state: existing?.state || null,
			jobs: existing?.jobs || [],
			lastOk: existing?.lastOk || 0,
			sseConnected: false,
			sseAbort: null,
			sseRetry: 2000,
			sseTimer: null,
		}
		this.nodes.set(nodeId, node)
		this.save()
		return node
	},

	remove(id) {
		const node = this.nodes.get(id)
		if (!node || node.primary) return
		this.stopSSE(node)
		this.nodes.delete(id)
		if (S.nodeFilter === id) S.nodeFilter = 'all'
		if (S.launch.nodeId === id) selectLaunchNode(null)
		this.save()
	},

	// Merge non-secret peer bookmarks from primary's prefs.json so every new browser/device sees all machines automatically.
	syncFromServerPeers(peers) {
		if (!Array.isArray(peers) || !peers.length) return false
		let changed = false
		const secondaries = () => [...this.nodes.values()].filter((n) => !n.primary)
		for (const p of peers) {
			const url = normalizeUrl(p?.url)
			if (!url || url === normalizeUrl(location.origin)) continue
			const pLabelKey = (p.label || '').trim().toLowerCase()
			const allSec = secondaries()
			const byUrlMatch = allSec.find((n) => normalizeUrl(n.url) === url)
			const byIdMatch = p.id && p.id !== 'primary' ? this.nodes.get(p.id) : null
			const byLabelMatches = pLabelKey ? allSec.filter((n) => (n.label || '').trim().toLowerCase() === pLabelKey) : []
			const existing = byUrlMatch || byIdMatch || byLabelMatches[0] || null
			if (existing) {
				// Absorb any stale duplicates with the same label (preserving an existing bearer token if needed).
				let migratedToken = false
				for (const dup of byLabelMatches) {
					if (dup === existing) continue
					if (!existing.token && dup.token) {
						existing.token = dup.token
						existing.status = 'connecting'
						migratedToken = true
					}
					this.stopSSE(dup)
					this.nodes.delete(dup.id)
					if (S.nodeFilter === dup.id) S.nodeFilter = existing.id
					if (S.launch.nodeId === dup.id) selectLaunchNode(existing.id)
					changed = true
				}
				const urlChanged = normalizeUrl(existing.url) !== url
				if (urlChanged) {
					existing.url = url
					this.stopSSE(existing)
					changed = true
				}
				if (p.label && existing.label !== p.label) { existing.label = p.label; changed = true }
				if (p.role && !existing.state && existing.role !== p.role) { existing.role = p.role; changed = true }
				if ((urlChanged || migratedToken) && existing.token) {
					this.refreshState(existing).then(() => this.connectSSE(existing)).catch(() => {})
				}
				continue
			}
			const id = p.id && !this.nodes.has(p.id) && p.id !== 'primary' ? p.id : `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
			this.nodes.set(id, {
				id,
				label: p.label || id,
				role: p.role || 'dev',
				url,
				token: null,
				primary: false,
				status: 'auth',
				state: null,
				jobs: [],
				lastOk: 0,
				sseConnected: false,
				sseAbort: null,
				sseRetry: 2000,
				sseTimer: null,
			})
			changed = true
		}
		if (changed) this.save()
		return changed
	},

	pushPeersToPrimary() {
		if (!S.authed) return
		const peers = [...this.nodes.values()]
			.filter((n) => !n.primary && n.url)
			.map(({ id, label: lbl, role, url }) => ({ id, label: lbl, role, url }))
		api('prefs', { peers }, 'primary').catch(() => {})
	},

	apiUrl(node, apiPath) {
		return node.primary ? `api/${apiPath}` : `${node.url}/api/${apiPath}`
	},

	async call(nodeId, apiPath, body) {
		const node = this.nodes.get(nodeId)
		if (!node) throw new Error('This machine is no longer configured.')
		const headers = {}
		if (body !== undefined) {
			headers['content-type'] = 'application/json'
			headers['x-board'] = '1'
		}
		if (!node.primary && node.token && apiPath !== 'login') {
			headers.authorization = `Bearer ${node.token}`
		}
		const init = {
			method: body === undefined ? 'GET' : 'POST',
			headers,
			cache: 'no-store',
			signal: AbortSignal.timeout(body === undefined ? 8000 : 90000),
			credentials: node.primary ? 'same-origin' : 'omit',
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
		}
		let res
		try {
			res = await fetch(this.apiUrl(node, apiPath), init)
		} catch {
			throw new Error(`${this.displayName(node)} did not answer. Check that the board is running.`)
		}
		const data = await res.json().catch(() => null)
		if (!data) throw new Error(`${this.displayName(node)} returned an incomplete response.`)
		if (res.status === 401 && apiPath !== 'login') {
			if (this.nodes.get(nodeId) === node) this.requireLogin(node)
			throw new Error(data.error || 'Log in first.')
		}
		if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.')
		return data
	},

	requireLogin(node) {
		node.status = 'auth'
		this.stopSSE(node)
		node.state = null
		node.jobs = []
		if (parsePaneKey(S.pane)?.nodeId === node.id) go('list')
		if (this.get('primary').status === 'auth' && !this.authed().some((peer) => !peer.primary)) showLogin()
		else render()
	},

	applyState(node, state) {
		if (!S.authed) return
		app.classList.remove('hidden')
		$('connecting').classList.add('hidden')
		const firstState = !node.state
		node.state = state
		node.lastOk = Date.now()
		node.status = 'online'
		if (state?.node?.role) node.role = state.node.role
		if (node.primary && state?.node?.name) node.label = state.node.name
		if (node.primary && Array.isArray(state?.peers)) this.syncFromServerPeers(state.peers)
		if (node.primary && PAGE_BUILD_ID && state?.buildId && state.buildId !== PAGE_BUILD_ID) {
			maybeReloadForUpdate(state.buildId)
		}
		if (firstState) {
			for (const session of state.sessions || []) {
				if (session.status === 'needs-you' && !session.snoozedUntil) {
					S.needs.add(node.id + ':' + session.id + '|' + (session.prompt?.fingerprint || ''))
				}
			}
			void resyncPush([node])
		}
		alertNewNeeds()
		render()
		syncBadgeAndNotifications()
	},

	refreshState(node) {
		if (!node || this.nodes.get(node.id) !== node) return Promise.resolve(false)
		if (!node.refreshing) {
			node.refreshing = this.fetchState(node).finally(() => { node.refreshing = null })
		}
		return node.refreshing
	},

	async fetchState(node) {
		if (!node.primary && !node.token) {
			node.status = 'auth'
			return false
		}
		const url = node.url
		const lastState = node.state
		try {
			const data = await this.call(node.id, 'state')
			if (this.nodes.get(node.id) !== node || node.url !== url) return false
			if (node.state === lastState) this.applyState(node, data)
			return true
		} catch {
			if (this.nodes.get(node.id) !== node || node.url !== url || node.state !== lastState) return false
			if (node.status !== 'auth') node.status = 'offline'
			if (app.classList.contains('hidden') && S.authed) $('connecting').textContent = 'Waiting for a machine to reconnect…'
			render()
			return false
		}
	},

	async refreshJobs(node) {
		if (node.status !== 'online') return
		try {
			const data = await this.call(node.id, 'jobs')
			node.jobs = Array.isArray(data.jobs) ? data.jobs : []
		} catch {}
	},

	stopSSE(node) {
		clearTimeout(node.sseTimer)
		node.sseTimer = null
		node.sseConnected = false
		if (node.sseAbort) {
			node.sseAbort.abort()
			node.sseAbort = null
		}
	},

	stopAllSSE() {
		for (const n of this.all()) this.stopSSE(n)
	},

	connectSSE(node) {
		if (!S.authed || document.hidden || this.nodes.get(node.id) !== node || node.status === 'auth') return
		if (!node.primary && !node.token) {
			node.status = 'auth'
			return
		}
		this.stopSSE(node)
		const ac = new AbortController()
		node.sseAbort = ac
		const headers = { accept: 'text/event-stream' }
		if (!node.primary && node.token) headers.authorization = `Bearer ${node.token}`
		;(async () => {
			let watchdog
			let timedOut = false
			const armWatchdog = (ms) => {
				clearTimeout(watchdog)
				watchdog = setTimeout(() => {
					timedOut = true
					ac.abort()
				}, ms)
			}
			armWatchdog(8000)
			try {
				const res = await fetch(this.apiUrl(node, 'events'), {
					headers,
					cache: 'no-store',
					credentials: node.primary ? 'same-origin' : 'omit',
					signal: ac.signal,
				})
				if (res.status === 401) {
					this.requireLogin(node)
					return
				}
				if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
				armWatchdog(35000)
				const reader = res.body.getReader()
				const decoder = new TextDecoder()
				let buf = ''
				while (true) {
					const { done, value } = await reader.read()
					if (done) break
					armWatchdog(35000)
					buf += decoder.decode(value, { stream: true })
					let sep
					while ((sep = buf.search(/\r?\n\r?\n/)) >= 0) {
						const raw = buf.slice(0, sep)
						const matchLen = buf.slice(sep).startsWith('\r\n\r\n') ? 4 : 2
						buf = buf.slice(sep + matchLen)
						let eventName = 'message'
						const dataLines = []
						for (const line of raw.split(/\r?\n/)) {
							if (!line || line.startsWith(':')) continue
							if (line.startsWith('event:')) eventName = line.slice(6).trim()
							else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
						}
						if (eventName === 'state' && dataLines.length) {
							try {
								const state = JSON.parse(dataLines.join('\n'))
								node.sseConnected = true
								node.sseRetry = 2000
								this.applyState(node, state)
							} catch {}
						}
					}
				}
				throw new Error('SSE stream ended')
			} catch {
				if (node.sseAbort !== ac || (ac.signal.aborted && !timedOut)) return
				node.sseConnected = false
				if (Date.now() - node.lastOk > 10_000 && node.status !== 'auth') {
					node.status = 'offline'
					render()
				}
				const delay = node.sseRetry
				node.sseRetry = Math.min(15_000, Math.round(node.sseRetry * 1.6))
				node.sseTimer = setTimeout(() => this.connectSSE(node), delay)
			} finally {
				clearTimeout(watchdog)
			}
		})()
	},

	connectAllSSE() {
		for (const n of this.all()) this.connectSSE(n)
	},
}

NodeManager.init()

function api(path, body, nodeId = 'primary') {
	return NodeManager.call(nodeId, path, body)
}

function allSessions() {
	const out = []
	for (const node of NodeManager.all()) {
		if (!node.state?.sessions) continue
		const nodeName = NodeManager.displayName(node)
		const nodeRole = node.state.node?.role || node.role || 'dev'
		for (const s of node.state.sessions) {
			out.push({
				...s,
				key: `${node.id}:${s.id}`,
				nodeId: node.id,
				nodeName,
				nodeRole,
				paneId: s.id,
			})
		}
	}
	return out
}

function byKey(raw) {
	const parsed = parsePaneKey(raw)
	if (!parsed) return null
	return allSessions().find((s) => s.key === parsed.key) || null
}

function activeNodeForContext() {
	if (S.view === 'pane' && S.pane) return parsePaneKey(S.pane).nodeId
	if (S.nodeFilter !== 'all') {
		const n = NodeManager.get(S.nodeFilter)
		if (n?.status === 'online') return n.id
	}
	return 'primary'
}

// ---------- custom sheets: confirm & rename

let confirmResolve = null
function openConfirm({ title, message, okLabel = 'Confirm', danger = false }) {
	$('confirm-title').textContent = title
	$('confirm-msg').textContent = message
	const ok = $('confirm-ok')
	ok.textContent = okLabel
	ok.className = danger ? 'btn danger-solid' : 'btn primary'
	$('sheet-confirm').classList.remove('hidden')
	return new Promise((resolve) => {
		confirmResolve = resolve
	})
}
function closeConfirm(result) {
	$('sheet-confirm').classList.add('hidden')
	if (confirmResolve) {
		const fn = confirmResolve
		confirmResolve = null
		fn(result)
	}
}
$('confirm-ok').addEventListener('click', () => closeConfirm(true))
$('confirm-cancel').addEventListener('click', () => closeConfirm(false))

function openRenameSheet(s) {
	S.renameTarget = s
	$('rename-input').value = s.session
	$('sheet-rename').classList.remove('hidden')
	setTimeout(() => {
		$('rename-input').focus()
		$('rename-input').select()
	}, 50)
}

$('rename-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const s = S.renameTarget
	const name = $('rename-input').value.trim()
	$('sheet-rename').classList.add('hidden')
	if (!s || !name || name === s.session) return
	try {
		await api('rename', { pane: s.paneId, name }, s.nodeId)
		toast(`Renamed to ${name}`)
		S.termText = null
		await NodeManager.refreshState(NodeManager.get(s.nodeId))
	} catch (error) {
		toast(error.message)
	}
})

// ---------- routing: the hash holds the view, so Android's back button works

function go(view, paneKey) {
	let hash = '#'
	if (view === 'pane') {
		const parsed = parsePaneKey(paneKey)
		hash = `#p=${encodeURIComponent(parsed.key)}`
	} else if (view === 'settings') hash = '#settings'
	else if (view === 'jobs') hash = '#jobs'
	if (location.hash === hash || (hash === '#' && !location.hash)) route()
	else location.hash = hash
}

function route() {
	const prevView = S.view
	const prevPane = S.pane
	const hash = location.hash
	if (hash.startsWith('#p=')) {
		S.view = 'pane'
		const parsed = parsePaneKey(decodeURIComponent(hash.slice(3)))
		const key = parsed?.key || null
		if (key !== S.pane) {
			paneRead = null
			if (prevPane) saveTextDraft('text', $('text').value, prevPane, activeDraftIdentity)
			stopSubagentWatch()
			$('sheet-subagent')?.classList.add('hidden')
			S.pane = key
			S.termText = null
			S.paneData = null
			S.chat = null
			const known = byKey(key)
			S.model = known?.model ? { model: known.model, modelId: known.modelId || null, effort: known.effort || 'default', pendingSwitch: known.pendingSwitch || null } : null
			S.pending = []
			S.openTools = new Set()
			S.closedTools = new Set()
			$('term').innerHTML = ''
			$('chat').innerHTML = ''
			$('jump-bottom')?.classList.add('hidden')
			delete S.html.chat
			activeDraftIdentity = paneDraftIdentity(key)
			$('text').value = textDraft('text', key)
			autoGrow($('text'))
			renderPictures('text')
		}
	} else {
		if (prevPane) saveTextDraft('text', $('text').value, prevPane, activeDraftIdentity)
		if (hash === '#jobs') {
			S.view = 'jobs'
			S.pane = null
		} else if (hash === '#settings') {
			S.view = 'settings'
			S.pane = null
		} else {
			S.view = 'list'
			S.pane = null
		}
	}
	if (S.view !== prevView || S.pane !== prevPane) leaveVoiceRoute()
	app.dataset.view = S.view
	for (const btn of document.querySelectorAll('[data-nav]')) {
		const nav = btn.dataset.nav
		btn.classList.toggle('on', nav === S.view || (nav === 'list' && S.view === 'pane'))
	}
	if (S.view === 'settings') renderSettings()
	if (S.view === 'jobs') refreshAllJobs(true)
	render()
	if (S.view === 'pane' && S.pane !== prevPane && isDesktop()) {
		requestAnimationFrame(() => {
			$('list')?.querySelector('.card.active')?.scrollIntoView({ block: 'nearest' })
			if (isFinePointer() && !topOpenSheet()) $('text')?.focus()
		})
	}
	tick()
}
window.addEventListener('hashchange', route)

// ---------- polling (fallback when SSE disconnected, plus pane chat/term & periodic jobs)

function tick() {
	clearTimeout(S.timer)
	if (S.authed && !document.hidden) {
		for (const node of NodeManager.all()) {
			if (!node.sseConnected && node.status !== 'auth') void NodeManager.refreshState(node)
		}
		if (S.view === 'pane') void refreshPane()
		if (S.view === 'jobs' || Date.now() - S.lastJobsFetch > 30_000) void refreshAllJobs()
	}
	S.timer = setTimeout(tick, S.view === 'pane' ? 1200 : 3000)
}

document.addEventListener('visibilitychange', () => {
	if (document.hidden) {
		NodeManager.stopAllSSE()
	} else if (S.authed) {
		NodeManager.connectAllSSE()
		tick()
	}
})

async function refreshAllStates() {
	await Promise.allSettled(NodeManager.all().map((n) => NodeManager.refreshState(n)))
}

async function refreshAllJobs(force = false) {
	if (!force && Date.now() - S.lastJobsFetch < 5000) return
	S.lastJobsFetch = Date.now()
	await Promise.allSettled(NodeManager.online().map((n) => NodeManager.refreshJobs(n)))
	renderJobBadges()
	if (S.view === 'jobs') renderJobs()
}

function alertNewNeeds() {
	const sessions = allSessions()
	const now = new Set(sessions.filter(isNeeds).map((s) => `${s.key}|${s.prompt?.fingerprint || ''}`))
	const fresh = [...now].filter((k) => !S.needs.has(k))
	for (const k of fresh) {
		const s = byKey(k.split('|')[0])
		if (s && !(S.view === 'pane' && S.pane === s.key)) {
			const prefix = NodeManager.multi() ? `[${s.nodeName}] ` : ''
			toast(`${prefix}${label(s)} needs you`)
		}
	}
	if (fresh.length) navigator.vibrate?.([60, 40, 60])
	S.needs = now
}

async function syncBadgeAndNotifications() {
	const sessions = allSessions()
	const needs = sessions.filter(isNeeds)
	try {
		if (navigator.setAppBadge) needs.length ? navigator.setAppBadge(needs.length) : navigator.clearAppBadge()
	} catch {}
	// Close notifications for questions that were answered somewhere else.
	try {
		const reg = await navigator.serviceWorker?.getRegistration()
		for (const n of (await reg?.getNotifications()) || []) {
			if (NodeManager.nodes.get(n.data?.nodeId)?.status !== 'online') continue
			const match = sessions.find((s) => s.paneId === n.data?.pane && s.nodeId === n.data?.nodeId && isNeeds(s))
			if (n.data?.kind === 'needs-you' && (!match || (match.prompt?.fingerprint || null) !== n.data.fingerprint)) n.close()
		}
	} catch {}
}

// ---------- rendering: global & list

function renderJobBadges() {
	let errCount = 0
	for (const n of NodeManager.all()) {
		for (const j of n.jobs || []) if (j.enabled && j.status === 'error') errCount++
	}
	for (const el of document.querySelectorAll('[data-job-errors]')) el.textContent = errCount || ''
}

// Keep device-local reading positions without storing conversation text.
function readHistory() {
	try {
		const rows = JSON.parse(localStorage.getItem('board-reading') || '[]')
		return new Map(rows)
	} catch { return new Map() }
}
const readingHistory = readHistory()
const readingKey = (s) => JSON.stringify([s.key, s.created, NodeManager.get(s.nodeId)?.url])
function saveHistory() {
	while (readingHistory.size > 300) readingHistory.delete(readingHistory.keys().next().value)
	try { localStorage.setItem('board-reading', JSON.stringify([...readingHistory])) } catch {}
}
function trackSessions(sessions) {
	let changed = false
	for (const s of sessions) {
		const key = readingKey(s)
		if (!readingHistory.has(key)) {
			readingHistory.set(key, { seen: s.replyId || null })
			changed = true
		}
		if (S.view === 'pane' && s.key === S.pane && lastVisited !== key && !document.hidden) {
			lastVisited = key
			const record = readingHistory.get(key)
			record.visited = Date.now()
			readingHistory.delete(key)
			readingHistory.set(key, record)
			changed = true
		}
	}
	if (changed) saveHistory()
}
let lastVisited = null
function hasUnread(s) {
	return Boolean(s.replyId && s.status === 'done' && s.replyId !== readingHistory.get(readingKey(s))?.seen)
}
function markLatestRead() {
	const s = byKey(S.pane)
	const chat = $('chat')
	if (!s || !hasUnread(s) || document.hidden || topOpenSheet() || paneMode() !== 'chat' || !chat.clientHeight ||
		S.chat?.replyId !== s.replyId || chat.scrollHeight - chat.clientHeight - chat.scrollTop > 70) return
	const record = readingHistory.get(readingKey(s))
	if (!record) return
	record.seen = s.replyId
	saveHistory()
	renderList(allSessions())
	renderInbox(allSessions())
}
function renderInbox(sessions) {
	const list = ordered(sessions).filter((s) => displayStatus(s) !== 'offline')
	const needs = list.filter(isNeeds)
	const unread = list.filter(hasUnread)
	for (const badge of document.querySelectorAll('[data-inbox-count]')) badge.textContent = needs.length + unread.length || ''
	if ($('sheet-inbox').classList.contains('hidden')) return
	const visit = (s) => readingHistory.get(readingKey(s))?.visited || 0
	const remaining = list.filter((s) => !isNeeds(s) && !hasUnread(s))
	const recent = remaining.filter(visit).sort((a,b) => visit(b) - visit(a)).slice(0, 8)
	const pinned = remaining.filter((s) => s.pinned && !recent.includes(s))
	const section = (label, group, expanded = false) => group.length
		? '<h3 class="label">' + label + ' · ' + group.length + '</h3>' + group.map((s) => '<div class="inbox-row">' + card(s, expanded) + '</div>').join('') : ''
	const empty = !needs.length && !unread.length ? '<p class="hint">No pending questions or unread replies on connected machines.</p>' : ''
	setHtml('inbox-rows', $('inbox-rows'), section('Needs you', needs, true) + section('Unread replies', unread) +
		empty + section('Recent', recent) + section('Pinned', pinned))
}
function openInbox() {
	$('sheet-inbox').classList.remove('hidden')
	renderInbox(allSessions())
	$('sheet-inbox').querySelector('.sheet-body').scrollTop = 0
	$('sheet-inbox').querySelector('[data-close]').focus({ preventScroll: true })
}

function render() {
	const sessions = allSessions()
	trackSessions(sessions)
	renderInbox(sessions)
	const needs = sessions.filter(isNeeds)
	document.title = needs.length ? `(${needs.length}) whisperer_` : "whisperer_"
	renderJobBadges()

	const anyLive = NodeManager.all().some((n) => n.status === 'online' && Date.now() - n.lastOk < 20_000)
	const liveEl = $('live')
	liveEl.classList.toggle('off', !anyLive)
	const anySse = NodeManager.all().some((n) => n.sseConnected)
	liveEl.querySelector('span').textContent = anySse ? 'LIVE' : 'POLL'

	renderNodeBar(sessions)
	renderList(sessions)
	if (S.view === 'pane') renderPane(sessions)
	if (S.view === 'jobs') renderJobs()
	if (S.view === 'settings') {
		renderMachines()
		renderQuotas()
	}
}

function renderNodeBar(sessions) {
	const bar = $('node-bar')
	if (!NodeManager.multi()) {
		bar.classList.add('hidden')
		return
	}
	bar.classList.remove('hidden')
	const nodes = NodeManager.all()
	const totalNeeds = S.nodeFilter === 'all' ? 0 : sessions.filter(isNeeds).length
	const allPill = `<button class="node-pill ${S.nodeFilter === 'all' ? 'on' : ''}" data-node-filter="all">All${totalNeeds ? `<span class="pill-count">${totalNeeds}</span>` : ''}</button>`
	const pills = nodes.map((n) => {
		const nNeeds = sessions.filter((s) => s.nodeId === n.id && isNeeds(s)).length
		return `<button class="node-pill ${S.nodeFilter === n.id ? 'on' : ''}" data-node-filter="${esc(n.id)}"><span class="ndot ${n.status}"></span>${esc(NodeManager.displayName(n))}${nNeeds ? `<span class="pill-count">${nNeeds}</span>` : ''}</button>`
	})
	setHtml('node-bar', bar, allPill + pills.join(''))
}

function matches(s) {
	if (S.filter !== 'all' && s.project !== S.filter) return false
	if (!S.query) return true
	const hay = [s.session, s.title, s.lastPrompt, s.branch, s.project, s.note, s.nodeName, s.model, s.harness, HARNESS_NAMES[s.harness], s.prompt?.question, s.pr ? `#${s.pr.number} ${s.pr.title}` : ''].join(' ').toLowerCase()
	return S.query.split(/\s+/).every((word) => hay.includes(word))
}

function harnessInfo(nodeId, harness = 'claude') {
	const node = NodeManager.get(nodeId)
	const h = node?.state?.harnesses?.[harness]
	if (h) return h
	if (harness === 'claude') {
		const def = node?.state?.defaultModel || { model: 'Default', effort: 'default' }
		return {
			installed: true,
			label: 'Claude Code',
			badge: 'Claude',
			catalog: DEFAULT_CLAUDE_CATALOG,
			defaults: { model: def.model, family: modelFamilyOf(def.model), effort: def.effort },
		}
	}
	return null
}

function harnessCatalog(nodeId, harness = 'claude') {
	return harnessInfo(nodeId, harness)?.catalog || DEFAULT_CLAUDE_CATALOG
}

const HARNESS_NAMES = { claude: 'Claude', agy: 'Gemini', codex: 'Codex' }

function availableHarnesses(nodeId) {
	return Object.keys(HARNESS_NAMES).filter((id) => harnessInfo(nodeId, id)?.installed)
}

function activeLaunchHarness(nodeId) {
	const preferred = S.launch.harness || NodeManager.get(nodeId)?.state?.lastHarness
	return availableHarnesses(nodeId).includes(preferred) ? preferred : availableHarnesses(nodeId)[0] || 'claude'
}

function renderHarnessButtons(prefix, nodeId) {
	const ids = availableHarnesses(nodeId)
	const field = $(prefix + '-harness')
	if (!ids.includes(field.value)) field.value = ids[0] || 'claude'
	$(prefix + '-harness-wrap').classList.toggle('hidden', ids.length < 2)
	for (const btn of $(prefix + '-harness-bar').children) {
		const id = btn.getAttribute('data-' + prefix + '-harness')
		btn.classList.toggle('hidden', !ids.includes(id))
		btn.classList.toggle('on', id === field.value)
	}
	return field.value
}

function codexHint(info) {
	return { text: info.signedIn ? 'ChatGPT subscription' : 'On this machine, run codex login and sign in with ChatGPT.' }
}

function findFamilyInCatalog(catalog, familyOrModelIdOrLabel) {
	const raw = String(familyOrModelIdOrLabel || '').trim().toLowerCase()
	if (!raw || !catalog?.families) return null
	for (const fam of catalog.families) {
		if (fam.family.toLowerCase() === raw || fam.label.toLowerCase() === raw || (fam.fullLabel && fam.fullLabel.toLowerCase() === raw)) return fam
		if (fam.fixedModelId && fam.fixedModelId.toLowerCase() === raw) return fam
		if ((fam.efforts || []).some((e) => e.modelId.toLowerCase() === raw)) return fam
	}
	const firstWord = raw.split(/[\s-]+/)[0]
	return catalog.families.find((fam) => fam.family.toLowerCase() === firstWord || fam.label.toLowerCase() === firstWord) || null
}

function resolveCatalogSelection(catalog, familyKey, effort) {
	const fam = findFamilyInCatalog(catalog, familyKey)
	if (!fam) return { family: familyKey || '', modelId: familyKey || '', label: familyKey || '', effort: effort || '', fixed: false }
	if (fam.fixedModelId || !fam.efforts?.length) {
		return { family: fam.family, modelId: fam.fixedModelId || fam.family, label: fam.label, effort: '', fixed: true }
	}
	const hit =
		fam.efforts.find((e) => e.effort === effort) ||
		fam.efforts.find((e) => e.effort === 'high') ||
		fam.efforts[0]
	return { family: fam.family, modelId: hit.modelId, label: fam.label, effort: hit.effort, fixed: false }
}

function formatResetIn(iso) {
	if (!iso) return ''
	const diffMs = Date.parse(iso) - Date.now()
	if (!Number.isFinite(diffMs) || diffMs <= 0) return 'now'
	const mins = Math.round(diffMs / 60_000)
	if (mins < 60) return `${mins}m`
	const h = Math.floor(mins / 60)
	const m = mins % 60
	if (h >= 24) {
		const d = Math.floor(h / 24)
		return `${d}d ${h % 24}h`
	}
	return m ? `${h}h ${m}m` : `${h}h`
}

function formatQuotaHint(usage) {
	if (!usage?.groups?.length) return null
	const gem = usage.groups.find((g) => /gemini/i.test(g.name)) || usage.groups[0]
	if (!gem?.buckets?.length) return null
	const b5 = gem.buckets.find((b) => b.window === '5h' || /5h/i.test(b.id))
	const bw = gem.buckets.find((b) => b.window === 'weekly' || /weekly/i.test(b.id))
	const parts = []
	let minPct = 100
	if (b5 && !b5.disabled && b5.remainingFraction != null) {
		const p = Math.round(b5.remainingFraction * 100)
		minPct = Math.min(minPct, p)
		parts.push(`5h: ${p}%`)
	}
	if (bw && !bw.disabled && bw.remainingFraction != null) {
		const p = Math.round(bw.remainingFraction * 100)
		minPct = Math.min(minPct, p)
		parts.push(`Weekly: ${p}%`)
	}
	if (!parts.length) return null
	const tp = usage.groups.find((g) => /claude|3p|gpt/i.test(g.name))
	const tpWk = tp?.buckets?.find((b) => b.window === 'weekly' || /weekly/i.test(b.id))
	if (tpWk && tpWk.remainingFraction === 0) parts.push('3P: 0%')
	const level = minPct <= 0 ? 'danger' : minPct < 25 ? 'warn' : ''
	return { text: `Gemini ${parts.join(' · ')}`, level }
}

function harnessBadge(s) {
	if (s.harness === 'codex') return '<span class="harness-tag codex">CODEX</span>'
	if (s.harness === 'agy') return '<span class="harness-tag agy">GEMINI</span>'
	if (s.harness === 'claude') return '<span class="harness-tag claude">CLAUDE</span>'
	return ''
}

function ctxBadge(s) {
	if (typeof s.contextPct !== 'number') return ''
	return `<span class="ctx-tag ${s.contextPct >= 80 ? 'hot' : ''}">ctx ${s.contextPct}%</span>`
}

function prBadge(pr) {
	if (!pr) return ''
	return `<a class="pr-badge ${esc(pr.checks || 'none')} ${pr.isDraft ? 'draft' : ''}" href="${esc(pr.url)}" target="_blank" rel="noopener noreferrer" data-pr-link title="${esc(pr.title || '')}"><i></i>#${pr.number}</a>`
}

function formatDuration(ms) {
	const sec = Math.max(0, Math.floor((ms || 0) / 1000))
	if (sec < 60) return `${sec}s`
	const min = Math.floor(sec / 60)
	const remSec = sec % 60
	if (min < 60) return remSec ? `${min}m ${remSec}s` : `${min}m`
	const hr = Math.floor(min / 60)
	const remMin = min % 60
	return `${hr}h ${String(remMin).padStart(2, '0')}m`
}

function agentBadge(s) {
	const active = Number(s.activeSubagents) || 0
	if (!active) return ''
	return `<span class="agent-badge running"><i></i>${active} agent${active > 1 ? 's' : ''}</span>`
}

// Presentation only. Commands still use the main pane's actual status.
function displayStatus(s) {
	const node = NodeManager.get(s.nodeId)
	if (!node || node.status === 'offline' || node.status === 'auth') return 'offline'
	if (s.snoozedUntil && s.status === 'needs-you') return 'snoozed'
	if (s.status === 'done' && s.activeSubagents) return 'working'
	return s.status
}

function toolActivity(note) {
	const match = /^(Bash|run_command|Edit|edit_file|Write|write_file|Read|read_file|Grep|Glob): (.+)$/.exec(note)
	if (!match) return note
	const [, tool, detail] = match
	if (tool === 'Bash' || tool === 'run_command') return 'Running ' + detail
	if (tool === 'Grep' || tool === 'Glob') return 'Searching for ' + detail
	const verb = { Edit: 'Editing', edit_file: 'Editing', Write: 'Writing', write_file: 'Writing', Read: 'Reading', read_file: 'Reading' }
	return verb[tool] + ' ' + detail.split('/').slice(-2).join('/')
}

function activityText(s, status) {
	if (status === 'offline') return 'Last known state · ' + STATE_LABEL[s.status]
	if (status === 'snoozed') return 'Until ' + new Date(s.snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
	if (status === 'needs-you') return s.prompt?.question || s.note
	if (status === 'working') {
		const lead = s.subagents?.find((a) => a.status === 'running')
		const count = s.activeSubagents
		const agents = count ? count + (count === 1 ? ' agent' : ' agents') : ''
		const background = s.status === 'done' || (lead && s.note === 'Thinking')
		const note = background ? lead?.description || 'Running in background' : toolActivity(s.note)
		return [agents, note].filter(Boolean).join(' · ')
	}
	if (status === 'done' && s.note !== 'Ready') {
		const prompt = firstLine(messageText(s.lastPrompt)).trim()
		if (prompt && s.title && prompt !== displayTitle(s)) return 'Last request · ' + prompt
	}
	return s.note || label(s)
}

function maybeReloadForUpdate(nextBuildId) {
	if (S.updatePending === nextBuildId) return
	S.updatePending = nextBuildId
	const hasDraft = pictureDrafts.size > 0 || submissions.size > 0 ||
		[...S.drafts.values(), ...savedTextDrafts.values()].some((draft) => Date.now() - draft.at < draftMaxAge) ||
		['text', 'ask-input', 'new-prompt'].some((id) => $(id)?.value.trim())
	const recording = Boolean(document.querySelector('.voice-bar:not(.hidden)'))
	if (!hasDraft && !recording && sessionStorage.getItem('deck-reloaded-build') !== nextBuildId) {
		sessionStorage.setItem('deck-reloaded-build', nextBuildId)
		location.reload()
		return
	}
	toast('whisperer_ updated — reload to see the latest UI')
}

function card(s, expanded) {
	const status = displayStatus(s)
	const title = s.title?.trim() || (s.status !== 'shell' && firstLine(messageText(s.lastPrompt)).trim()) || label(s)
	const detail = activityText(s, status)
	const harness = HARNESS_NAMES[s.harness] || ''
	const source = [NodeManager.multi() && s.nodeName, harness, s.project].filter(Boolean).join(' · ')
	const showPrompt = expanded && status === 'needs-you'
	const context = showPrompt ? promptContext(s.prompt) : ''
	return `<div class="card ${status}${S.pane === s.key ? ' active' : ''}${showPrompt ? ' expanded' : ''}">
		<button class="card-open" data-open="${esc(s.key)}">
			<span class="card-line"><span class="state ${status}"><i></i>${STATE_LABEL[status]}</span>
				<span class="source">${esc(source)}</span><span class="age"></span></span>
			<span class="card-title">${hasUnread(s) ? '<i class="unread-dot" role="img" aria-label="Unread reply"></i>' : ''}${esc(title)}</span>
			<span class="activity">${esc(detail)}</span>
		</button>
		<button class="star ${s.pinned ? 'on' : ''}" data-pin="${esc(s.session)}" data-node="${esc(s.nodeId)}" aria-label="${s.pinned ? 'Unpin' : 'Pin'} ${esc(title)}">${ICON.star}</button>
		${prBadge(s.pr)}${context}
	</div>${showPrompt ? quickActions(s) : ''}`
}

function promptContext(prompt) {
	return prompt?.context?.length ? `<div class="prompt-context">${esc(prompt.context.join('\n'))}</div>` : ''
}

function permissionOptions(prompt) {
	if (prompt?.kind !== 'confirm' || prompt.options?.length !== 2) return null
	const allow = prompt.options.find((o) => /^(?:yes|allow|approve|allow once|approve once)$/i.test(o.label.trim()))
	const deny = prompt.options.find((o) => o.style === 'danger' || /^(?:no|reject|deny)$/i.test(o.label.trim()))
	return allow && deny && allow !== deny ? { allow, deny } : null
}

function quickActions(s) {
	const permission = permissionOptions(s.prompt)
	const options = permission ? [permission.allow, permission.deny] : []
	const buttons = options.map((o) => {
		const cls = o === permission.allow ? 'primary' : 'danger'
		return `<button class="btn small ${cls}" data-answer="${esc(s.key)}" data-key="${esc(o.key)}" data-fp="${esc(s.prompt.fingerprint)}">${esc(o.label)}</button>`
	})
	buttons.push(`<button class="btn small" data-open="${esc(s.key)}">${s.prompt && !permission ? 'Review choices' : 'Open'}</button>`, `<button class="btn small" data-snooze="${esc(s.session)}" data-node="${esc(s.nodeId)}">Snooze</button>`)
	return `<div class="quick">${buttons.join('')}</div>`
}

// Keep unchanged rows mounted so a tick on another machine doesn't interrupt
// a tap, reset a scrolled approval strip, or take focus from the keyboard.
function renderRows(rows) {
	const groups = $('groups')
	const existing = new Map([...groups.children].map((el) => [el.dataset.row, el]))
	let next = groups.firstElementChild
	for (const { key, html, session } of rows) {
		const el = existing.get(key) || document.createElement('div')
		existing.delete(key)
		el.dataset.row = key
		if (el !== next) groups.insertBefore(el, next)
		next = el.nextElementSibling
		if (el.rowHtml !== html) {
			el.innerHTML = html
			el.rowHtml = html
		}
		if (session) {
			const age = el.querySelector('.age')
			const value = ago(session.changedAt)
			if (age.textContent !== value) age.textContent = value
		}
	}
	for (const el of existing.values()) el.remove()
}

function renderList(all) {
	const selected = S.nodeFilter === 'all' ? null : NodeManager.get(S.nodeFilter)
	const scoped = selected ? all.filter((s) => s.nodeId === selected.id) : all
	const projects = [...new Set(scoped.map((s) => s.project))].sort()
	if (!projects.includes(S.filter)) S.filter = 'all'
	const picker = $('project-filter')
	setHtml('projects', picker, '<option value="all">All projects</option>' + projects.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join(''))
	if (picker.value !== S.filter) picker.value = S.filter
	picker.hidden = projects.length < 2
	const matchesScope = ordered(scoped.filter(matches))
	for (const button of document.querySelectorAll('.summary [data-activity]')) {
		const status = button.dataset.activity
		const count = matchesScope.filter((s) => displayStatus(s) === status).length
		button.querySelector('b').textContent = count
		button.setAttribute('aria-pressed', S.activity === status)
		button.disabled = !count && S.activity !== status
	}
	const visible = S.activity ? matchesScope.filter((s) => displayStatus(s) === S.activity) : matchesScope
	const rows = []
	const add = (list, title = '') => {
		if (!list.length) return
		if (title) rows.push({ key: 'heading:' + title, html: `<div class="section"><h2 class="label">${esc(title)}</h2><span class="n">${list.length}</span></div>` })
		for (const s of list) rows.push({ key: s.key, html: card(s, S.activity === 'needs-you' || S.group === 'status'), session: s })
	}
	let empty
	if (selected?.status === 'auth') {
		empty = `${esc(NodeManager.displayName(selected))} needs login.<br><br><button type="button" class="btn small primary" data-node-auth="${esc(selected.id)}">Log in</button>`
	} else if (selected?.status === 'offline' && !scoped.length) {
		empty = `${esc(NodeManager.displayName(selected))} is offline.`
	} else if (!scoped.length) empty = 'No sessions yet. Type a task below, or tap New.'
	else if (!visible.length) empty = 'No matching sessions.'
	else if (S.group === 'project') {
		for (const project of projects) add(visible.filter((s) => s.project === project), project)
	} else if (S.group === 'status' && !S.activity) {
		for (const status of ['needs-you', 'working', 'done', 'snoozed', 'running', 'shell', 'offline']) {
			add(visible.filter((s) => displayStatus(s) === status), STATE_LABEL[status])
		}
	} else add(visible)
	if (empty) {
		const clear = S.query || S.filter !== 'all' || S.activity || S.nodeFilter !== 'all'
		rows.push({ key: 'empty', html: `<div class="empty">${empty}${clear ? '<br><br><button type="button" class="btn small" data-clear-filters>Clear filters</button>' : ''}</div>` })
	}
	renderRows(rows)
	renderQuickLaunch()
}

function launchNodeId() {
	return S.launch.nodeId || activeNodeForContext()
}

function selectLaunchNode(nodeId) {
	if (S.launch.nodeId === nodeId) return
	S.launch.nodeId = nodeId
	S.launch.folder = null
	S.launch.model = ''
	S.launch.effort = ''
}

function rootLabel(workRoot) {
	return (workRoot || '').split('/').filter(Boolean).pop() || '~'
}

function shortFolder(dir, workRoot) {
	if (!dir || dir === workRoot) return rootLabel(workRoot)
	return workRoot && dir.startsWith(`${workRoot}/`) ? dir.slice(workRoot.length + 1) : dir.split('/').pop() || dir
}

function renderQuickLaunch() {
	const bar = $('quick-launch')
	if (!bar) return
	const nodeId = launchNodeId()
	const node = NodeManager.nodes.get(nodeId)
	const st = node?.state
	const chev = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>'
	let machinePill = ''
	if (node && NodeManager.multi()) {
		const tag = node.status === 'auth' ? ' (log in)' : node.status === 'offline' ? ' (offline)' : node.status === 'connecting' ? ' (connecting)' : ''
		machinePill = `<button type="button" class="ql-pill" data-ql-node><strong>${esc(NodeManager.displayName(node))}${tag}</strong>${chev}</button>`
	}
	if (!st) return setHtml('quick-launch', bar, machinePill)
	const folders = st.folders || []
	const folder = S.launch.folder && folders.includes(S.launch.folder) ? S.launch.folder : st.lastFolder || folders[0] || ''
	const harness = activeLaunchHarness(nodeId)
	const hInfo = harnessInfo(nodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const defaults = harness === 'codex' ? hInfo.defaults : harness === 'agy' ? hInfo?.defaults || { label: 'Neon', effort: 'high' } : st.defaultModel || { model: 'Default', effort: 'default' }
	const chosenFam = S.launch.model ? findFamilyInCatalog(catalog, S.launch.model) : null
	const modelText = chosenFam
		? chosenFam.label
		: S.launch.model
			? S.launch.model
			: harness === 'agy'
				? defaults.label || 'Neon'
				: (defaults.model || 'Default').split(' ')[0]
	const isFixed = Boolean(chosenFam && (chosenFam.fixedModelId || !chosenFam.efforts?.length))
	const effortText = isFixed ? '' : S.launch.effort || (defaults.effort && defaults.effort !== 'default' ? defaults.effort : '')
	const hasOverride = Boolean(S.launch.model || S.launch.effort)
	const pills = []
	if (machinePill) pills.push(machinePill)
	const ids = availableHarnesses(nodeId)
	if (ids.length > 1) {
		const choices = ids.map((id) => `<button type="button" class="${harness === id ? 'on ' + id : ''}" data-ql-harness="${id}">${HARNESS_NAMES[id]}</button>`)
		pills.push(`<span class="ql-harness" role="group" aria-label="Harness">${choices.join('')}</span>`)
	}
	if (folders.length) {
		pills.push(`<button type="button" class="ql-pill" data-ql-folder>${esc(shortFolder(folder, st.workRoot))}${chev}</button>`)
	}
	pills.push(`<button type="button" class="ql-pill ${hasOverride ? 'accent' : ''}" data-ql-model><strong>${esc(modelText)}${effortText ? ` · ${esc(EFFORT_SHORT[effortText] || effortText)}` : ''}</strong>${chev}</button>`)
	setHtml('quick-launch', bar, pills.join(''))
}

// ---------- rendering: session view

function renderPane(sessions = allSessions()) {
	const s = byKey(S.pane) || S.paneData
	const list = ordered(sessions)
	const dock = $('switcher-dock')
	if (dock) dock.classList.toggle('empty', list.length < 2)
	setHtml('switcher', $('switcher'), list.map((t) => `<button class="tab ${displayStatus(t)} ${t.key === S.pane ? 'on' : ''}" data-open="${esc(t.key)}"><i></i>${esc(short(displayTitle(t), 20))}</button>`).join(''))
	if (!s) {
		const parsed = parsePaneKey(S.pane)
		const node = NodeManager.nodes.get(parsed?.nodeId)
		const message = !node ? 'This machine is no longer configured.' :
			node.status === 'auth' ? 'Log in to this machine from Settings.' :
			node.status === 'offline' ? 'This machine is offline.' : 'Waiting for session details…'
		setHtml('pane-info', $('pane-info'), '<div class="empty">' + esc(message) + '</div>')
		return
	}
	const identity = paneDraftIdentity(S.pane)
	if (identity && identity !== activeDraftIdentity) {
		const pendingText = activeDraftIdentity ? '' : $('text').value
		activeDraftIdentity = identity
		if (pendingText.trim()) saveTextDraft('text', pendingText)
		S.drafts.delete(S.pane)
		$('text').value = textDraft('text')
		autoGrow($('text'))
		renderSubmission('text')
	}
	if (!S.model && s.model) {
		S.model = { model: s.model, modelId: s.modelId || null, effort: s.effort || 'default', pendingSwitch: s.pendingSwitch || null }
	}
	const title = (S.chat?.title || s.title || '').trim() || label(s)
	const hasRealTitle = Boolean((S.chat?.title || s.title || '').trim())
	const what = hasRealTitle ? label(s) : firstLine(messageText(s.lastPrompt)) || s.note
	const mode = paneMode()
	const nodeTag = NodeManager.multi() ? `<span class="node-tag">${esc(s.nodeName)}</span>` : ''
	const hTag = harnessBadge(s)
	const cTag = ctxBadge(s)
	const costBit = typeof s.costUsd === 'number' && s.costUsd > 0 ? ` · $${s.costUsd.toFixed(2)}` : ''
	$('composer').querySelector('.attach').classList.toggle('hidden', s.harness === 'shell')
	const status = displayStatus(s)
	const paneTags = [hTag, nodeTag, agentBadge(s), prBadge(s.pr)].filter(Boolean).join('')
	setHtml(
		'pane-info',
		$('pane-info'),
		`<div class="card-head"><span class="name ${hasRealTitle ? 'titled' : ''}">${esc(title)}</span><span class="state ${status}"><i></i>${STATE_LABEL[status]}</span></div>
		<div class="meta pane-sub">${paneTags}${ICON.branch}<span>${esc(s.project)}${s.branch ? ` · ${esc(s.branch)}` : ''}${costBit}</span>${cTag}<span>· ${esc(what)}</span></div>`,
	)
	const lw = $('live-work-bar')
	if (lw) {
		const showLive = status === 'working' && s.status === 'working' && Boolean(s.note)
		lw.classList.toggle('hidden', !showLive)
		setHtml('live-work-bar', lw, showLive ? `<span class="dots"><i></i><i></i><i></i></span><span class="lw-text">${esc(s.note)}</span>` : '')
	}
	renderSubagentsBar(s)
	$('chat-wrap').classList.toggle('hidden', mode !== 'chat')
	$('term-wrap').classList.toggle('hidden', mode !== 'terminal')
	$('keys').classList.toggle('hidden', !settings.keys && !(s.harness === 'codex' && s.status === 'needs-you'))
	setHtml('composer-bar', $('composer-bar'), composerBarHtml(s))
	if (mode === 'chat') renderChat(s)
	const p = s.status === 'needs-you' && status !== 'offline' ? s.prompt : null
	const permission = permissionOptions(p)
	setHtml(
		'prompt-card',
		$('prompt-card'),
		p
			? `<div class="prompt"><div class="q">${esc(p.question || s.note)}</div>${promptContext(p)}
		<div class="options">${p.options.map((o) => {
			const isDanger = o.style === 'danger' || permission?.deny === o
			const cls = isDanger ? 'danger' : permission?.allow === o ? 'primary' : ''
			return `<button class="btn ${cls}" data-answer="${esc(s.key)}" data-key="${esc(o.key)}" data-fp="${esc(p.fingerprint)}"><b>${esc(o.key)}</b>${esc(o.label)}</button>`
		}).join('')}
		<button class="btn" data-answer="${esc(s.key)}" data-key="esc" data-fp="${esc(p.fingerprint)}">Esc · cancel</button></div></div>`
			: '',
	)
	const qb = $('bang-queue')
	if (qb) {
		const queued = Array.isArray(s.pendingBang) ? s.pendingBang : []
		qb.classList.toggle('hidden', !queued.length)
		if (queued.length) {
			const first = queued[0]
			const more = queued.length > 1 ? ` (+${queued.length - 1})` : ''
			setHtml(
				'bang-queue',
				qb,
				`<span class="sendbar-text" title="${esc(first.command)}">⏳ Queued ! ${esc(firstLine(first.command))}${more}</span>` +
					`<button type="button" class="btn small" data-cancel-bang="${esc(first.id)}">Cancel</button>`,
			)
		} else {
			setHtml('bang-queue', qb, '')
		}
	}
	const active = $('switcher').querySelector('.tab.on')
	if (active && S.html.scrolledTo !== S.pane) {
		active.scrollIntoView({ inline: 'center', block: 'nearest' })
		S.html.scrolledTo = S.pane
	}
}

function hasChat(s) {
	return S.chat?.available !== false && (s?.harness === 'codex' || (s?.status !== 'shell' && s?.status !== 'running'))
}

function paneMode() {
	return settings.mode === 'terminal' || !hasChat(byKey(S.pane)) ? 'terminal' : 'chat'
}

let paneRead = null

async function refreshPane() {
	const key = S.pane
	const mode = paneMode()
	if (!key || (paneRead?.key === key && paneRead.mode === mode)) return
	const request = { key, mode }
	paneRead = request
	try {
		await readPane(request)
	} finally {
		if (paneRead === request) paneRead = null
	}
}

async function readPane(request) {
	const { key } = request
	const parsed = parsePaneKey(key)
	if (!parsed) return
	const { nodeId, paneId } = parsed
	const node = NodeManager.nodes.get(nodeId)
	if (!node || node.status === 'offline' || node.status === 'auth') return
	const url = node.url
	const current = () => S.pane === key && paneRead === request && NodeManager.nodes.get(nodeId) === node && node.url === url
	if (paneMode() === 'chat') {
		try {
			const chat = await api(`chat?id=${encodeURIComponent(paneId)}`, undefined, nodeId)
			if (!current()) return
			S.chat = chat
			S.model = { model: chat.model, modelId: chat.modelId || null, effort: chat.effort, pendingSwitch: chat.pendingSwitch }
			if (!chat.available) S.termText = null
		} catch (error) {
			if (!current()) return
			toast(error.message)
			if (/gone/.test(error.message)) go('list')
			return
		}
		if (paneMode() === 'chat') return renderPane()
	}
	try {
		const data = await api(`pane?id=${encodeURIComponent(paneId)}`, undefined, nodeId)
		if (!current()) return
		S.paneData = { ...data, key, nodeId, nodeName: NodeManager.displayName(node), paneId: data.id }
		S.model = { model: data.model, modelId: data.modelId || null, effort: data.effort, pendingSwitch: data.pendingSwitch }
		const term = $('term')
		const atBottom = S.termText === null || term.scrollTop + term.clientHeight >= term.scrollHeight - 40
		S.termCols = data.width || 80
		sizeTerminal(S.termCols)
		if (data.text !== S.termText) {
			S.termText = data.text
			term.innerHTML = ansiToHtml(data.text)
			if (atBottom) term.scrollTop = term.scrollHeight
		}
		renderPane()
	} catch (error) {
		if (!current()) return
		toast(error.message)
		if (/gone/.test(error.message)) go('list')
	}
}

// ---------- thumb-zone session action strip, staged model/effort sheet, slash palette

function composerBarHtml(s) {
	const items = []
	const isClaude = s.harness !== 'codex' && s.status !== 'shell' && (s.status !== 'running' || Boolean(S.model?.model || s.model))
	if (isClaude || s.harness === 'codex') {
		const chip = modelChip(s)
		if (chip) items.push(chip)
	}
	if (s.status === 'working') {
		items.push(`<button type="button" class="action-btn stop-btn" data-key-press="esc" title="Interrupt session (Esc)">■ Stop</button>`)
	} else if (s.status === 'done' && isClaude) {
		items.push(`<button type="button" class="action-btn" data-key-press="stab" title="Cycle permission mode (Shift+Tab)">⇧Tab</button>`)
	}
	if (isClaude) {
		items.push(`<button type="button" class="action-btn" data-slash-sheet aria-label="Slash commands">/</button>`)
	}
	const mode = paneMode()
	if (hasChat(s)) {
		const nextMode = mode === 'chat' ? 'terminal' : 'chat'
		items.push(`<button type="button" class="action-btn" data-mode="${nextMode}">${mode === 'chat' ? 'Term' : 'Chat'}</button>`)
	}
	items.push(`<button type="button" class="action-btn ${settings.keys ? 'on' : ''}" data-toggle-keys aria-label="Terminal keys">Keys</button>`)
	items.push(`<button type="button" class="action-btn" data-pane-menu aria-label="More session actions"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>`)
	return items.join('')
}

function modelChip(s) {
	const m = S.model || (s.model ? { model: s.model, modelId: s.modelId || null, effort: s.effort || 'default', pendingSwitch: s.pendingSwitch || null } : null)
	if (!m?.model) return ''
	const pending = m.pendingSwitch
	const cat = harnessCatalog(s.nodeId, s.harness || 'claude')
	const effLabel = m.effort && m.effort !== 'default' ? ` · ${EFFORT_SHORT[m.effort] || m.effort}` : ''
	const pendModelLabel = pending?.model ? findFamilyInCatalog(cat, pending.model)?.label || pending.model : ''
	const text = pending ? `⏳ → ${[pendModelLabel, pending.effort ? EFFORT_SHORT[pending.effort] || pending.effort : ''].filter(Boolean).join(' · ')}` : `${m.model}${effLabel}`
	if (s.harness === 'codex') return `<span class="model-chip">${esc(text)}</span>`
	return `<button type="button" class="model-chip ${pending ? 'pending' : ''}" data-model-sheet>${esc(text)}<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>`
}

function modelFamilyOf(labelOrId) {
	const word = String(labelOrId || '').trim().split(/[\s-]+/)[0].toLowerCase()
	return MODELS.some(([v]) => v === word) ? word : ''
}

function openModelSheet() {
	const s = byKey(S.pane)
	const m = S.model || (s?.model ? { model: s.model, modelId: s.modelId || null, effort: s.effort || 'default', pendingSwitch: s.pendingSwitch || null } : null)
	if (!s || !m) return
	const harness = s.harness === 'agy' ? 'agy' : 'claude'
	const catalog = harnessCatalog(s.nodeId, harness)
	const pending = m.pendingSwitch || {}
	const curFamObj = findFamilyInCatalog(catalog, m.modelId || m.model)
	const curFamily = curFamObj?.family || (harness === 'claude' ? modelFamilyOf(m.model) : '')
	const curEffort = curFamObj?.fixedModelId ? '' : EFFORTS.includes(m.effort) ? m.effort : ''
	const pendFamObj = pending.model ? findFamilyInCatalog(catalog, pending.model) : null
	const startFamily = pendFamObj?.family || curFamily
	const startEffort = pending.effort || (pendFamObj?.fixedModelId ? '' : curEffort)
	S.modelDraft = {
		mode: 'pane',
		harness,
		nodeId: s.nodeId,
		catalog,
		paneKey: s.key,
		sessionLabel: label(s),
		busy: s.status !== 'done',
		curFamily,
		curEffort,
		curModelId: m.modelId || curFamily,
		model: startFamily,
		effort: startEffort,
		hasPending: Boolean(pending.model || pending.effort),
		saving: false,
	}
	renderModelSheet()
	$('sheet-model').classList.remove('hidden')
}

function openLaunchModelSheet() {
	const nodeId = launchNodeId()
	const node = NodeManager.get(nodeId)
	const harness = activeLaunchHarness(nodeId)
	const hInfo = harnessInfo(nodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const defaults = harness === 'codex' ? hInfo.defaults : harness === 'agy' ? hInfo?.defaults || {} : node?.state?.defaultModel || { model: 'Default', effort: 'default' }
	const curFamObj = findFamilyInCatalog(catalog, harness === 'agy' ? defaults.modelId || defaults.family || defaults.label : defaults.model)
	const curFamily = curFamObj?.family || (harness === 'claude' ? modelFamilyOf(defaults.model) : '')
	const curEffort = curFamObj?.fixedModelId ? '' : EFFORTS.includes(defaults.effort) ? defaults.effort : ''
	const chosenFamObj = S.launch.model ? findFamilyInCatalog(catalog, S.launch.model) : null
	S.modelDraft = {
		mode: 'launch',
		harness,
		nodeId,
		catalog,
		sessionLabel: `New ${HARNESS_NAMES[harness]} on ${NodeManager.displayName(node)}`,
		busy: false,
		curFamily,
		curEffort,
		curModelId: defaults.modelId || curFamily,
		model: chosenFamObj?.family || curFamily,
		effort: S.launch.effort || curEffort,
		hasPending: false,
		saving: false,
	}
	renderModelSheet()
	$('sheet-model').classList.remove('hidden')
}

function renderModelSheet() {
	const d = S.modelDraft
	if (!d) return
	const catalog = d.catalog || DEFAULT_CLAUDE_CATALOG
	const families = catalog.families || DEFAULT_CLAUDE_CATALOG.families
	const presets = catalog.presets || []
	const selFam = findFamilyInCatalog(catalog, d.model)
	const validEfforts = selFam ? (selFam.fixedModelId ? [] : (selFam.efforts || []).map((e) => e.effort)) : catalog.efforts || EFFORTS
	if (validEfforts.length && d.effort && !validEfforts.includes(d.effort)) {
		d.effort = validEfforts.includes('high') ? 'high' : validEfforts[0]
	} else if (!validEfforts.length) {
		d.effort = ''
	}

	const resolved = resolveCatalogSelection(catalog, d.model, d.effort)
	const modelChanged = d.harness === 'agy'
		? Boolean(resolved.modelId && resolved.modelId !== d.curModelId)
		: Boolean(d.model && d.model !== d.curFamily)
	const effortChanged = Boolean(validEfforts.length && d.effort && d.effort !== d.curEffort)
	const hasChanges = d.mode === 'launch' ? true : modelChanged || effortChanged
	const chosenModelName = selFam?.label || d.model || ''
	const showEffortInSummary = Boolean(validEfforts.length && d.effort && (d.mode === 'launch' || effortChanged || (d.harness === 'agy' && modelChanged)))
	const summary = [modelChanged || d.mode === 'launch' ? chosenModelName : '', showEffortInSummary ? EFFORT_SHORT[d.effort] || d.effort : ''].filter(Boolean).join(' · ')
	const ctaText = d.saving
		? 'Switching…'
		: d.mode === 'launch'
			? `Use ${summary || 'Default'}`
			: !hasChanges
				? 'No changes'
				: d.busy
					? `Queue ${summary}`
					: `Apply ${summary}`
	const badge = d.mode === 'launch' ? '<span class="sheet-badge">NEW SESSION</span>' : d.busy ? '<span class="sheet-badge busy">QUEUES AFTER TURN</span>' : '<span class="sheet-badge">READY</span>'
	const effortBlock = validEfforts.length
		? `<label>Effort</label>
		<div class="segments wide">${validEfforts.map((e) => `<button type="button" class="${d.effort === e ? 'on' : ''}" data-pick-effort="${esc(e)}" ${d.saving ? 'disabled' : ''}>${esc(EFFORT_SHORT[e] || e)}</button>`).join('')}</div>`
		: ''
	const hintText =
		d.mode === 'launch'
			? 'Applies to sessions started from the quick bar below.'
			: d.harness === 'agy'
				? `${d.busy ? 'Gemini is busy, so the change runs automatically when this turn ends. ' : ''}Applies directly via /model in Antigravity (also updates your agy default).`
				: `${d.busy ? 'Claude is busy, so the change runs automatically when this turn ends. ' : ''}Switching model mid-chat re-reads history once. Note: Claude Code also saves /model and /effort as your default for new sessions.`
	$('model-body').innerHTML = `
		<div class="sheet-head-row"><h2 class="label">Model &amp; effort · ${esc(d.sessionLabel)}</h2>${badge}</div>
		${presets.length ? `<div class="preset-row">${presets.map((p) => `<button type="button" class="preset-pill ${d.model === p.family && (p.effort || '') === (d.effort || '') ? 'on' : ''}" data-preset-me="${esc(p.family)}:${esc(p.effort || '')}" ${d.saving ? 'disabled' : ''}>${esc(p.label)}</button>`).join('')}</div>` : ''}
		<div class="pick-grid">${families.map((f) => `<button type="button" class="pick ${d.model === f.family ? 'on' : ''}" data-pick-model="${esc(f.family)}" ${d.saving ? 'disabled' : ''}><span class="pick-head"><b>${esc(f.label)}</b><span class="tier">${esc(f.tier || '')}</span></span><small>${esc(f.hint || '')}</small></button>`).join('')}</div>
		${effortBlock}
		<p class="hint">${esc(hintText)}</p>
		<div class="actions">
			${d.hasPending ? `<button type="button" class="btn danger" data-cancel-switch ${d.saving ? 'disabled' : ''}>Cancel queued</button>` : '<button type="button" class="btn" data-close>Cancel</button>'}
			<button type="button" class="btn primary tall" data-apply-switch ${d.saving || !hasChanges ? 'disabled' : ''}>${esc(ctaText)}</button>
		</div>`
}

async function applyModelDraft(override = null) {
	const d = S.modelDraft
	if (!d || d.saving) return
	const catalog = d.catalog || DEFAULT_CLAUDE_CATALOG
	const nextFamily = override?.model ?? d.model
	const nextEffortRaw = override?.effort !== undefined ? override.effort : d.effort
	const resolved = resolveCatalogSelection(catalog, nextFamily, nextEffortRaw)
	if (d.mode === 'launch') {
		if (d.harness === 'agy') {
			S.launch.model = resolved.modelId === d.curModelId ? '' : resolved.modelId
			S.launch.effort = resolved.fixed || resolved.effort === d.curEffort ? '' : resolved.effort
		} else {
			S.launch.model = nextFamily === d.curFamily ? '' : nextFamily
			S.launch.effort = !nextEffortRaw || resolved.effort === d.curEffort ? '' : resolved.effort
		}
		$('sheet-model').classList.add('hidden')
		renderQuickLaunch()
		return
	}
	const change = {}
	if (d.harness === 'agy') {
		if (resolved.modelId && resolved.modelId !== d.curModelId) change.model = resolved.modelId
		if (!resolved.fixed && resolved.effort && resolved.effort !== d.curEffort) change.effort = resolved.effort
	} else {
		if (nextFamily && nextFamily !== d.curFamily) change.model = nextFamily
		if (resolved.effort && resolved.effort !== d.curEffort) change.effort = resolved.effort
	}
	if (!change.model && !change.effort) {
		$('sheet-model').classList.add('hidden')
		return
	}
	d.saving = true
	renderModelSheet()
	const ok = await switchModel(change)
	d.saving = false
	if (ok) $('sheet-model').classList.add('hidden')
	else renderModelSheet()
}

async function cancelPendingSwitch() {
	const parsed = parsePaneKey(S.pane)
	if (!parsed) return
	if (S.modelDraft) {
		S.modelDraft.saving = true
		renderModelSheet()
	}
	try {
		const res = await api('switch', { pane: parsed.paneId, cancel: true }, parsed.nodeId)
		S.model = { model: res.model || S.model?.model, modelId: res.modelId || S.model?.modelId || null, effort: res.effort || S.model?.effort, pendingSwitch: null }
		toast('Queued switch cancelled')
		$('sheet-model').classList.add('hidden')
		renderPane()
		setTimeout(tick, 400)
	} catch (error) {
		toast(error.message)
		if (S.modelDraft) {
			S.modelDraft.saving = false
			renderModelSheet()
		}
	}
}

async function switchModel(change) {
	const parsed = parsePaneKey(S.pane)
	if (!parsed) return false
	const s = byKey(S.pane)
	const cat = harnessCatalog(parsed.nodeId, s?.harness || 'claude')
	try {
		const res = await api('switch', { pane: parsed.paneId, ...change }, parsed.nodeId)
		const parts = []
		const famHit = change.model ? findFamilyInCatalog(cat, change.model) : null
		if (change.model) parts.push(famHit?.label || change.model)
		if (change.effort && !(s?.harness === 'agy' && famHit?.fixedModelId)) parts.push(`${change.effort} effort`)
		const what = parts.join(' · ')
		if (res.warning) toast(`${what}: ${res.warning}`)
		else toast(res.applied ? `Switched to ${what}` : `${what} queued for after this turn`)
		const optimisticModel = change.model ? famHit?.label || change.model : S.model?.model
		const optimisticEffort = change.effort || S.model?.effort || 'default'
		S.model = {
			model: res.model && res.confirmed ? res.model : res.applied ? optimisticModel : res.model || S.model?.model,
			modelId: res.modelId || (res.applied && change.model ? change.model : S.model?.modelId || null),
			effort: res.effort && res.confirmed ? res.effort : res.applied ? optimisticEffort : res.effort || S.model?.effort,
			pendingSwitch: res.applied ? null : res.pendingSwitch || { ...S.model?.pendingSwitch, ...change },
		}
		renderPane()
		setTimeout(tick, 900)
		return true
	} catch (error) {
		toast(error.message)
		return false
	}
}

function openSlashSheet() {
	$('slash-body').innerHTML = `
		<h2 class="label">Slash &amp; shell commands</h2>
		<div class="slash-grid">
			<button type="button" class="slash-item" data-prefill="! "><b>! &lt;bash&gt;</b><small>Run a shell command in Claude</small></button>
			${SLASH_COMMANDS.map(([cmd, desc]) => `<button type="button" class="slash-item" data-slash="${esc(cmd)}"><b>${esc(cmd)}</b><small>${esc(desc)}</small></button>`).join('')}
		</div>
		<form class="slash-custom" id="slash-custom-form">
			<input id="slash-custom-input" placeholder="/command or ! bash…" autocapitalize="none" autocorrect="off">
			<button type="submit" class="btn primary">Send</button>
		</form>
		<div class="actions"><button type="button" class="btn" data-close>Close</button></div>`
	$('sheet-slash').classList.remove('hidden')
	if (isFinePointer()) setTimeout(() => $('slash-custom-input')?.focus(), 40)
	$('slash-custom-form').addEventListener('submit', (e) => {
		e.preventDefault()
		const raw = $('slash-custom-input').value.trim()
		if (!raw) return
		$('sheet-slash').classList.add('hidden')
		if (raw.startsWith('!')) return openRunBangSheet(raw.replace(/^!\s*/, ''))
		sendReply(raw.startsWith('/') ? raw : `/${raw}`)
	})
}

function isRunnableCode(lang, text) {
	const l = String(lang || '').trim().toLowerCase()
	if (SHELL_LANGS.has(l)) return true
	if (l) return false
	const first = (text || '')
		.split('\n')
		.map((line) => line.trim())
		.find((line) => line && !line.startsWith('#'))
	if (!first) return false
	if (/^([{\[<]|import\s|export\s|function\s|const\s|let\s|var\s|class\s|def\s|from\s|SELECT\s|INSERT\s|UPDATE\s|DELETE\s|CREATE\s|---|\+\+\+|@@|diff --git)/i.test(first)) return false
	return /^([!$]?\s*[a-zA-Z0-9_./~-]+(\s|$)|[A-Z_][A-Z0-9_]*=)/.test(first)
}

function openRunBangSheet(rawCmd) {
	const s = byKey(S.pane)
	if (!s) return
	const cmd = String(rawCmd || '')
		.replace(/\r\n/g, '\n')
		.replace(/^\s*\n+|\n+\s*$/g, '')
		.trim()
		.replace(/^!\s*/, '')
	if (!cmd) return
	S.runBangCmd = cmd
	$('run-bang-target').textContent = label(s)
	$('run-bang-preview').textContent = cmd
	const hint = $('run-bang-hint')
	if (hint) {
		if (s.status === 'needs-you') {
			hint.innerHTML = 'A prompt is open — this will queue and run via <code>!</code> as soon as you answer it.'
		} else if (s.status === 'working') {
			hint.innerHTML = 'Sends straight into the session via <code>!</code> — runs now if the prompt is free, or queues in the CLI.'
		} else if (s.status === 'shell') {
			hint.textContent = 'Runs directly in this shell pane.'
		} else {
			hint.innerHTML = 'Runs directly in this session via <code>!</code> bash mode so the agent sees the output.'
		}
	}
	const goBtn = $('run-bang-go')
	goBtn.disabled = false
	goBtn.textContent = s.status === 'shell' ? 'Run in shell' : s.status === 'needs-you' ? 'Queue (!)' : 'Run in Claude (!)'
	$('sheet-run-bang').classList.remove('hidden')
}

$('run-bang-copy').addEventListener('click', () => {
	if (!S.runBangCmd) return
	copyText(S.runBangCmd)
		.then(() => {
			$('sheet-run-bang').classList.add('hidden')
			toast('Copied')
		})
		.catch(() => toast('Could not copy.'))
})

$('run-bang-go').addEventListener('click', async () => {
	const parsed = parsePaneKey(S.pane)
	const cmd = S.runBangCmd
	if (!parsed || !cmd) return
	const s = byKey(S.pane)
	const goBtn = $('run-bang-go')
	goBtn.disabled = true
	goBtn.textContent = s?.status === 'needs-you' ? 'Queuing…' : 'Running…'
	try {
		const res = await api('run-bang', { pane: parsed.paneId, command: cmd }, parsed.nodeId)
		$('sheet-run-bang').classList.add('hidden')
		if (res.queued) {
			toast('Queued (!) — runs after prompt')
			NodeManager.refreshState(NodeManager.get(parsed.nodeId)).catch(() => {})
		} else {
			toast(res.mode === 'shell' ? 'Sent to shell' : s?.status === 'working' ? 'Sent (!) to queue' : 'Running in Claude (!)')
			if (paneMode() === 'chat') {
				S.pending.push({ text: `! ${firstLine(cmd)}`, at: Date.now() })
				renderPane()
			}
		}
		setTimeout(tick, 350)
	} catch (error) {
		toast(error.message)
		goBtn.disabled = false
		goBtn.textContent = s?.status === 'shell' ? 'Run in shell' : s?.status === 'needs-you' ? 'Queue (!)' : 'Run in Claude (!)'
	}
})

// ---------- chat rendering (with grouped consecutive tool calls, diffs, timestamps & copyable code blocks)

function renderDiff(diff) {
	const lines = diff.split('\n').map((l) => {
		const cls = l.startsWith('- ') ? 'diff-del' : l.startsWith('+ ') ? 'diff-add' : ''
		return `<span class="${cls}">${esc(l)}</span>`
	})
	return `<div class="tool-diff">${lines.join('')}</div>`
}

function renderSubagentsBar(s) {
	const bar = $('subagents-bar')
	if (!bar) return
	const list = Array.isArray(s.subagents) ? s.subagents : []
	bar.classList.toggle('hidden', !list.length)
	if (!list.length) {
		setHtml('subagents-bar', bar, '')
		return
	}
	const running = list.filter((a) => a.status === 'running')
	const doneCount = list.length - running.length
	const manual = S.subagentsOpen.get(s.key)
	const open = manual !== undefined ? manual : running.length > 0
	const summaryParts = []
	if (running.length) summaryParts.push(`${running.length} active agent${running.length > 1 ? 's' : ''}`)
	if (doneCount) summaryParts.push(running.length ? `${doneCount} done` : `${doneCount} subagent${doneCount > 1 ? 's' : ''} · done`)
	const now = Date.now()
	const rowsHtml = open
		? `<div class="subagents-list">${list
				.map((a) => {
					const dur = formatDuration((a.status === 'running' ? now : a.updatedAt || now) - (a.startedAt || now))
					const indent = a.spawnDepth > 1 ? '<span class="sa-indent">↳</span>' : ''
					const typeTag = a.agentType ? `<span class="sa-tag">${esc(a.agentType)}</span>` : ''
					const modelTag = a.model ? `<span class="sa-tag">${esc(a.model.split(' ')[0])}</span>` : ''
					const statusMark = a.status === 'running' ? '<i class="sa-dot running"></i>' : a.status === 'done' ? '<span class="sa-check">✓</span>' : '<i class="sa-dot stopped"></i>'
					return `<button type="button" class="subagent-row ${esc(a.status)}" data-open-subagent="${esc(a.id)}">
						<div class="sa-top">${indent}${statusMark}<span class="sa-name">${esc(a.description)}</span>${typeTag}${modelTag}<span class="sa-dur">${esc(dur)}</span><span class="sa-chev">${ICON.chevron}</span></div>
						${a.note ? `<div class="sa-note">${esc(a.note)}</div>` : ''}
					</button>`
				})
				.join('')}</div>`
		: ''
	setHtml(
		'subagents-bar',
		bar,
		`<button type="button" class="subagents-toggle ${running.length ? 'has-running' : ''}" data-toggle-subagents aria-expanded="${open ? 'true' : 'false'}">
			${running.length ? '<i class="sa-dot running"></i>' : '<span class="sa-check">✓</span>'}
			<span class="sa-summary">${esc(summaryParts.join(' · '))}</span>
			<span class="sa-caret ${open ? 'open' : ''}"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></span>
		</button>${rowsHtml}`,
	)
}

function stopSubagentWatch() {
	clearTimeout(S.subagentTimer)
	S.subagentTimer = null
	S.subagentCtx = null
	delete S.html.subagentChat
}

async function openSubagentSheet(agentId) {
	const parsed = parsePaneKey(S.pane)
	if (!parsed || !agentId) return
	stopSubagentWatch()
	const s = byKey(S.pane)
	const info = (s?.subagents || []).find((a) => a.id === agentId)
	S.subagentCtx = { nodeId: parsed.nodeId, paneId: parsed.paneId, agentId, version: null }
	$('subagent-title').textContent = info?.description || `Agent ${agentId.slice(0, 7)}`
	$('subagent-meta').textContent = [info?.agentType, info?.model].filter(Boolean).join(' · ') || 'Loading…'
	const stateEl = $('subagent-state')
	const st = info?.status || 'running'
	stateEl.className = `state ${st === 'running' ? 'working' : 'done'}`
	stateEl.innerHTML = `<i></i>${st === 'running' ? 'Running' : st === 'done' ? 'Done' : 'Stopped'}`
	const liveNote = $('subagent-live-note')
	liveNote.classList.toggle('hidden', st !== 'running' || !info?.note)
	liveNote.textContent = info?.note || ''
	$('subagent-chat').innerHTML = '<div class="empty">Loading subagent activity…</div>'
	$('sheet-subagent').classList.remove('hidden')
	await refreshSubagentSheet()
}

async function refreshSubagentSheet() {
	const ctx = S.subagentCtx
	if (!ctx || $('sheet-subagent').classList.contains('hidden')) return
	try {
		const data = await api(`subagent?pane=${encodeURIComponent(ctx.paneId)}&id=${encodeURIComponent(ctx.agentId)}`, undefined, ctx.nodeId)
		if (S.subagentCtx !== ctx) return
		$('subagent-title').textContent = data.description || `Agent ${ctx.agentId.slice(0, 7)}`
		const dur = data.startedAt ? formatDuration(((data.status === 'running' ? Date.now() : data.updatedAt) || Date.now()) - data.startedAt) : ''
		const toolsLabel = typeof data.toolCount === 'number' && data.toolCount > 0 ? `${data.toolCount} tool${data.toolCount > 1 ? 's' : ''}` : ''
		$('subagent-meta').textContent = [data.agentType, data.model, dur, toolsLabel].filter(Boolean).join(' · ')
		const stateEl = $('subagent-state')
		const st = data.status || 'done'
		stateEl.className = `state ${st === 'running' ? 'working' : 'done'}`
		stateEl.innerHTML = `<i></i>${st === 'running' ? 'Running' : st === 'done' ? 'Done' : 'Stopped'}`
		const liveNote = $('subagent-live-note')
		liveNote.classList.toggle('hidden', st !== 'running' || !data.note)
		liveNote.textContent = data.note || ''
		const container = $('subagent-chat')
		const atBottom = S.html.subagentChat === undefined || container.scrollTop + container.clientHeight >= container.scrollHeight - 70
		let html = data.items?.length
			? renderChatItems(data.items, `sa:${ctx.agentId}:`)
			: `<div class="empty">${st === 'running' ? 'Subagent just started — waiting for its first tool call…' : 'No transcript recorded for this subagent.'}</div>`
		if (st === 'running') {
			html += `<div class="typing"><span class="dots"><i></i><i></i><i></i></span><span>${esc(data.note || 'Working…')}</span></div>`
		}
		setHtml('subagentChat', container, html)
		if (atBottom) container.scrollTop = container.scrollHeight
		if (st === 'running' && S.subagentCtx === ctx) {
			S.subagentTimer = setTimeout(refreshSubagentSheet, 2000)
		}
	} catch (error) {
		if (S.subagentCtx !== ctx) return
		$('subagent-chat').innerHTML = `<div class="empty">${esc(error.message)}</div>`
	}
}

function renderToolItem(it, prefix = '') {
	const key = `${prefix}t:${it.n}`
	const open = S.openTools.has(key) ? 'open' : ''
	const diffHtml = it.diff ? renderDiff(it.diff) : ''
	const resHtml = it.result ? `<pre>${esc(it.result)}</pre>` : ''
	return `<details class="tool ${it.status}" data-tool-key="${key}" ${open}><summary><i></i><b>${esc(it.name)}</b><span>${esc(it.summary || '')}</span></summary>${diffHtml}${resHtml}</details>`
}

function renderToolGroup(run, prefix = '') {
	if (run.length === 1) return renderToolItem(run[0], prefix)
	const gKey = `${prefix}g:${run[0].n}`
	const hasRunning = run.some((t) => t.status === 'running')
	const hasError = run.some((t) => t.status === 'error')
	const statusCls = hasError ? 'error' : hasRunning ? 'running' : 'ok'
	const glyph = hasError ? '✕' : hasRunning ? '◌' : '✓'
	const isOpen = S.openTools.has(gKey) || ((hasRunning || hasError) && !S.closedTools.has(gKey))
	const uniqueNames = [...new Set(run.map((t) => t.name))]
	const nameList = uniqueNames.slice(0, 3).join(', ') + (uniqueNames.length > 3 ? ` +${uniqueNames.length - 3}` : '')
	return `<details class="tool-group ${statusCls}" data-tool-key="${gKey}" ${isOpen ? 'open' : ''}><summary><i></i><b>${glyph} ${run.length} tools</b><span>· ${esc(nameList)}</span></summary><div class="tool-group-body">${run.map((t) => renderToolItem(t, prefix)).join('')}</div></details>`
}

function formatTime(ms) {
	return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function messageText(text) {
	return String(text || '').replace(/Please inspect the attached pictures at these local paths:(?:\n\/[^\n]*\/\.ai-whisperer\/pictures\/[a-f0-9]{32}\.(?:png|jpg)){1,4}$/, (block) => {
		const n = block.split('\n').length - 1
		return n === 1 ? '1 picture attached' : n + ' pictures attached'
	})
}

function renderChatItems(items, prefix = '') {
	let html = ''
	let lastAt = 0
	for (let i = 0; i < items.length; ) {
		const it = items[i]
		if (it.at && (!lastAt || it.at - lastAt > 3 * 60_000)) {
			html += `<div class="msg-time">${esc(formatTime(it.at))}</div>`
			lastAt = it.at
		} else if (it.at) {
			lastAt = it.at
		}
		if (it.kind === 'tool') {
			const run = []
			while (i < items.length && items[i].kind === 'tool') run.push(items[i++])
			html += renderToolGroup(run, prefix)
		} else {
			if (it.kind === 'user') html += `<div class="msg user"><div class="bubble">${esc(messageText(it.text))}</div></div>`
			else if (it.kind === 'assistant') html += `<div class="msg assistant">${markdown(it.text)}</div>`
			else html += `<div class="msg ${it.kind}"><span>${esc(it.text)}</span></div>`
			i++
		}
	}
	return html
}

function renderChat(s) {
	const chat = $('chat')
	if (!S.chat?.items) return setHtml('chat', chat, '<div class="empty">Loading the conversation…</div>')
	const items = S.chat.items
	// A sent message shows as pending until the transcript has it.
	const recent = items.slice(-12).filter((i) => i.kind === 'user' || i.kind === 'command').map((i) => i.text.trim())
	S.pending = S.pending.filter((p) => !recent.includes(p.text.trim()) && Date.now() - p.at < 60_000)
	let html = S.chat.visibleOnly ? '<div class="msg-time">Showing recent messages from this pane</div>' : ''
	html += renderChatItems(items)
	if (S.chat.notice) html += `<pre class="chat-notice">${esc(S.chat.notice)}</pre>`
	if (!html && !S.pending.length) html = '<div class="empty">No messages yet.</div>'
	for (const p of S.pending) html += `<div class="msg user pending"><div class="bubble">${esc(messageText(p.text))}</div></div>`
	const atBottom = S.html.chat === undefined || chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 70
	setHtml('chat', chat, html)
	if (atBottom) {
		chat.scrollTop = chat.scrollHeight
		markLatestRead()
		$('jump-bottom')?.classList.add('hidden')
	}
}

$('chat').addEventListener(
	'scroll',
	() => {
		const chat = $('chat')
		const away = chat.scrollHeight - (chat.scrollTop + chat.clientHeight) > 150
		$('jump-bottom')?.classList.toggle('hidden', !away)
		if (!away) markLatestRead()
	},
	{ passive: true },
)
$('jump-bottom')?.addEventListener('click', () => {
	const chat = $('chat')
	chat.scrollTo({ top: chat.scrollHeight, behavior: 'smooth' })
	$('jump-bottom').classList.add('hidden')
})

for (const el of [$('chat'), $('subagent-chat')]) {
	el?.addEventListener(
		'toggle',
		(e) => {
			const key = e.target.dataset?.toolKey
			if (!key) return
			if (e.target.open) {
				S.openTools.add(key)
				S.closedTools.delete(key)
			} else {
				S.openTools.delete(key)
				S.closedTools.add(key)
			}
		},
		true,
	)
}

// A small Markdown subset: code blocks (with copy button), tables (kept monospaced), headings, lists, inline code, bold, italic, links.
function markdown(src) {
	const lines = src.split('\n')
	const out = []
	const isList = (line) => /^\s*([-*•]|\d+[.)])\s+/.test(line)
	for (let i = 0; i < lines.length; ) {
		const line = lines[i]
		if (/^\s*```/.test(line)) {
			const lang = line.match(/^\s*```([a-zA-Z0-9_+-]*)/)?.[1] || ''
			const code = []
			for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i])
			i++
			const body = code.join('\n')
			const runnable = isRunnableCode(lang, body) && byKey(S.pane)?.harness !== 'codex'
			const runBtn = runnable ? '<button type="button" class="code-btn run-bang-btn" data-run-bang>▶ Run !</button>' : ''
			out.push(`<div class="code-wrap"><div class="code-actions">${runBtn}<button type="button" class="code-btn copy-btn" data-copy-code>Copy</button></div><pre class="code">${esc(body)}</pre></div>`)
		} else if (/^\s*\|/.test(line)) {
			const rows = []
			for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(lines[i].trim())
			out.push(`<div class="code-wrap"><div class="code-actions"><button type="button" class="code-btn copy-btn" data-copy-code>Copy</button></div><pre class="table">${esc(rows.join('\n'))}</pre></div>`)
		} else if (/^#{1,4}\s/.test(line)) {
			out.push(`<p class="h">${inline(line.replace(/^#{1,4}\s+/, ''))}</p>`)
			i++
		} else if (isList(line)) {
			const ord = /^\s*\d/.test(line)
			const items = []
			for (; i < lines.length && isList(lines[i]); i++) items.push(`<li>${inline(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>`)
			out.push(ord ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
		} else if (!line.trim()) {
			i++
		} else {
			const para = []
			for (; i < lines.length && lines[i].trim() && !/^(\s*```|#{1,4}\s|\s*\|)/.test(lines[i]) && !isList(lines[i]); i++) para.push(lines[i])
			out.push(`<p>${inline(para.join('\n'))}</p>`)
		}
	}
	return out.join('')
}

function inline(text) {
	return esc(text)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
		.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<i>$2</i>')
		.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
		.replace(/\n/g, '<br>')
}

async function copyText(text) {
	if (navigator.clipboard?.writeText) {
		await navigator.clipboard.writeText(text)
		return
	}
	const ta = document.createElement('textarea')
	ta.value = text
	ta.style.position = 'fixed'
	ta.style.opacity = '0'
	document.body.appendChild(ta)
	ta.select()
	document.execCommand('copy')
	ta.remove()
}

function sizeTerminal(cols = S.termCols) {
	const term = $('term')
	if (!term || !term.clientWidth || !cols) return
	if (isDesktop()) {
		term.style.fontSize = `${Math.min(14, Math.max(11.5, (term.clientWidth - 32) / (cols * 0.6)))}px`
	} else {
		term.style.fontSize = `${Math.min(13, Math.max(8, (term.clientWidth - 20) / (cols * 0.6)))}px`
	}
}

window.addEventListener('resize', () => {
	if (S.view === 'pane' && paneMode() === 'terminal') sizeTerminal()
})

// Columns that fit this screen at an 11 px monospace font (a character is 0.6 em wide).
function phoneCols() {
	if (isDesktop()) {
		const width = $('term').clientWidth || Math.max(480, window.innerWidth - 520)
		return Math.max(60, Math.min(140, Math.floor((width - 32) / (13 * 0.6))))
	}
	const width = $('term').clientWidth || window.innerWidth - 16
	return Math.floor((width - 20) / (11 * 0.6))
}

// tmux capture-pane -e keeps colours as SGR escape codes; turn them into spans.
const BASE = ['#1d2028', '#ff6b6b', '#4cc38a', '#f2c94c', '#5aa9f2', '#c792ea', '#56d4dd', '#d0d4de', '#6b7385', '#ff8f8f', '#7ee0a8', '#ffe08a', '#8cc4ff', '#ddb6f2', '#8ae6ec', '#ffffff']
function color256(n) {
	if (n < 16) return BASE[n]
	if (n < 232) {
		const v = [0, 95, 135, 175, 215, 255]
		n -= 16
		return `rgb(${v[Math.floor(n / 36)]},${v[Math.floor(n / 6) % 6]},${v[n % 6]})`
	}
	const g = 8 + (n - 232) * 10
	return `rgb(${g},${g},${g})`
}
function ansiToHtml(text) {
	let out = ''
	let st = {}
	let open = false
	const parts = text.replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').split(/\x1b\[([0-9;]*)m/)
	for (let i = 0; i < parts.length; i++) {
		if (i % 2 === 0) {
			out += esc(parts[i])
			continue
		}
		const codes = parts[i] === '' ? [0] : parts[i].split(';').map(Number)
		for (let j = 0; j < codes.length; j++) {
			const c = codes[j]
			if (c === 0) st = {}
			else if (c === 1) st.bold = true
			else if (c === 2) st.dim = true
			else if (c === 3) st.italic = true
			else if (c === 4) st.underline = true
			else if (c === 7) st.inverse = true
			else if (c === 22) st.bold = st.dim = false
			else if (c === 23) st.italic = false
			else if (c === 24) st.underline = false
			else if (c === 27) st.inverse = false
			else if (c >= 30 && c <= 37) st.fg = BASE[c - 30]
			else if (c >= 90 && c <= 97) st.fg = BASE[c - 82]
			else if (c === 39) st.fg = null
			else if (c >= 40 && c <= 47) st.bg = BASE[c - 40]
			else if (c >= 100 && c <= 107) st.bg = BASE[c - 92]
			else if (c === 49) st.bg = null
			else if ((c === 38 || c === 48) && codes[j + 1] === 5) {
				st[c === 38 ? 'fg' : 'bg'] = color256(codes[j + 2])
				j += 2
			} else if ((c === 38 || c === 48) && codes[j + 1] === 2) {
				st[c === 38 ? 'fg' : 'bg'] = `rgb(${codes[j + 2]},${codes[j + 3]},${codes[j + 4]})`
				j += 4
			}
		}
		if (open) {
			out += '</span>'
			open = false
		}
		let fg = st.fg
		let bg = st.bg
		if (st.inverse) {
			fg = st.bg || '#14171a'
			bg = st.fg || '#d6dad3'
		}
		const css = [fg && `color:${fg}`, bg && `background:${bg}`, st.bold && 'font-weight:700', st.dim && 'opacity:.6', st.italic && 'font-style:italic', st.underline && 'text-decoration:underline'].filter(Boolean).join(';')
		if (css) {
			out += `<span style="${css}">`
			open = true
		}
	}
	return out + (open ? '</span>' : '')
}

// ---------- Jobs view & log viewer

function renderJobs() {
	const el = $('jobs-body')
	const nodes = NodeManager.all().filter((n) => S.nodeFilter === 'all' || n.id === S.nodeFilter)
	let html = ''
	let totalJobs = 0
	for (const node of nodes) {
		const jobs = node.jobs || []
		if (!jobs.length) continue
		totalJobs += jobs.length
		const title = `${esc(NodeManager.displayName(node))}${node.role ? ` · ${esc(node.role)}` : ''}`
		html += `<div class="section"><h2 class="label">${title}</h2><span class="n">${jobs.length}</span></div>`
		for (const j of jobs) {
			const statusLabel = j.status.toUpperCase()
			html += `<div class="job-card ${esc(j.status)}">
				<div class="job-head">
					<span class="job-name">${esc(j.name)}</span>
					<span class="job-sched">${esc(j.schedule)}</span>
					<span class="job-status ${esc(j.status)}">${statusLabel}</span>
				</div>
				<div class="job-meta">
					<span>${j.lastRunAt ? `Ran ${ago(j.lastRunAt)} ago` : 'No log yet'}</span>
					${j.logPath ? `<span>${esc(j.logPath)}</span>` : ''}
				</div>
				${j.lastLine ? `<div class="job-line" title="${esc(j.lastLine)}">${esc(j.lastLine)}</div>` : ''}
				<div class="job-actions">
					<button type="button" class="btn small" data-job-log="${esc(node.id)}" data-job-id="${esc(j.id)}">Log</button>
					<button type="button" class="btn small primary" data-job-run="${esc(node.id)}" data-job-id="${esc(j.id)}">Run</button>
					<button type="button" class="btn small" data-job-toggle="${esc(node.id)}" data-job-id="${esc(j.id)}" data-job-enabled="${j.enabled ? '0' : '1'}">${j.enabled ? 'Pause' : 'Resume'}</button>
				</div>
			</div>`
		}
	}
	if (!totalJobs) {
		html = '<div class="empty">No cron jobs found on connected machines. Add a machine with crontab jobs in Settings → Machines.</div>'
	}
	setHtml('jobs-body', el, html)
}

async function openJobLog(nodeId, jobId) {
	const node = NodeManager.get(nodeId)
	const job = (node.jobs || []).find((j) => j.id === jobId)
	if (!job) return
	S.logCtx = { nodeId, job }
	$('log-title').textContent = `${job.name} · ${NodeManager.displayName(node)}`
	$('log-meta').textContent = job.logPath || 'No log file detected'
	$('log-text').textContent = 'Loading…'
	const buttons = []
	if (job.hasDryRun) buttons.push(`<button type="button" class="btn" data-log-run="dry">Dry run</button>`)
	buttons.push(`<button type="button" class="btn primary" data-log-run="live">Run now</button>`)
	buttons.push(`<button type="button" class="btn" data-close>Close</button>`)
	$('log-actions').innerHTML = buttons.join('')
	$('sheet-log').classList.remove('hidden')
	await loadJobLog()
}

async function loadJobLog() {
	if (!S.logCtx) return
	const { nodeId, job } = S.logCtx
	try {
		const data = await api(`job-log?id=${encodeURIComponent(job.id)}&lines=120`, undefined, nodeId)
		$('log-meta').textContent = `${data.logPath || 'No log file'}${data.updatedAt ? ` · updated ${ago(data.updatedAt)} ago` : ''}`
		const pre = $('log-text')
		pre.textContent = data.text || '(Log is empty)'
		pre.scrollTop = pre.scrollHeight
	} catch (error) {
		$('log-text').textContent = error.message
	}
}

async function startJobRun(nodeId, jobId, dryRun = false) {
	try {
		const result = await api('job-run', { id: jobId, dryRun }, nodeId)
		$('sheet-log').classList.add('hidden')
		toast(`Started ${result.name}`)
		await NodeManager.refreshState(NodeManager.get(nodeId))
		go('pane', `${nodeId}:${result.pane}`)
	} catch (error) {
		toast(error.message)
	}
}

async function toggleJobEnabled(nodeId, jobId, enabled) {
	const node = NodeManager.get(nodeId)
	const job = (node.jobs || []).find((j) => j.id === jobId)
	const verb = enabled ? 'Resume' : 'Pause'
	const ok = await openConfirm({
		title: `${verb} job`,
		message: `${verb} "${job?.name || jobId}" on ${NodeManager.displayName(node)}? A backup of the crontab is saved first.`,
		okLabel: verb,
		danger: !enabled,
	})
	if (!ok) return
	try {
		await api('job-toggle', { id: jobId, enabled }, nodeId)
		toast(enabled ? `Resumed ${job?.name || jobId}` : `Paused ${job?.name || jobId}`)
		await NodeManager.refreshJobs(node)
		renderJobBadges()
		renderJobs()
	} catch (error) {
		toast(error.message)
	}
}

$('jobs-refresh').addEventListener('click', () => refreshAllJobs(true))
$('log-refresh').addEventListener('click', loadJobLog)
$('log-actions').addEventListener('click', (e) => {
	const mode = e.target.closest('[data-log-run]')?.dataset.logRun
	if (!mode || !S.logCtx) return
	startJobRun(S.logCtx.nodeId, S.logCtx.job.id, mode === 'dry')
})

// ---------- actions

async function answer(paneKey, key, fingerprint) {
	const parsed = parsePaneKey(paneKey)
	if (!parsed) return
	try {
		await api('answer', { pane: parsed.paneId, key, fingerprint }, parsed.nodeId)
		setTimeout(tick, 250)
	} catch (error) {
		toast(error.message)
	}
}

async function pressKey(key) {
	const parsed = parsePaneKey(S.pane)
	if (!parsed) return
	try {
		await api('key', { pane: parsed.paneId, key }, parsed.nodeId)
		setTimeout(tick, 200)
	} catch (error) {
		toast(error.message)
	}
}

// Keep pictures local to each draft. Only the final send/new request carries bytes.
const pictureDrafts = new Map()
const pictureKey = (id) => id === 'text' ? S.pane : id

function pictureTarget(id) {
	if (id === 'text') return parsePaneKey(S.pane)?.nodeId
	if (id === 'new-prompt') return $('new-node').value
	return launchNodeId()
}

async function preparePicture(file) {
	if (!/^image\/(png|jpeg|webp|gif|avif|heic|heif)$/.test(file.type)) throw new Error('Choose a photo or screenshot.')
	if (file.size > 25 * 1024 * 1024) throw new Error('Choose a picture under 25 MB.')
	const bitmap = await createImageBitmap(file).catch(() => null)
	if (!bitmap) throw new Error('Can’t open this picture. Try PNG or JPEG.')
	try {
		const canvas = document.createElement('canvas')
		const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
		canvas.width = Math.max(1, Math.round(bitmap.width * scale))
		canvas.height = Math.max(1, Math.round(bitmap.height * scale))
		const ctx = canvas.getContext('2d')
		const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality))
		// Drop camera metadata and keep screenshot text lossless when it fits.
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
		let blob = file.type === 'image/png' ? await encode('image/png') : null
		const limit = 2 * 1024 * 1024
		if (!blob || blob.size > limit) {
			ctx.globalCompositeOperation = 'destination-over'
			ctx.fillStyle = 'white'
			ctx.fillRect(0, 0, canvas.width, canvas.height)
			blob = await encode('image/jpeg', 0.9)
			if (blob?.size > limit) blob = await encode('image/jpeg', 0.7)
		}
		if (!blob || blob.size > limit) throw new Error('Picture too large. Try a smaller crop.')
		return await new Promise((resolve, reject) => {
			const reader = new FileReader()
			reader.onload = () => resolve(reader.result)
			reader.onerror = () => reject(new Error('Could not read picture.'))
			reader.readAsDataURL(blob)
		})
	} finally {
		bitmap.close()
	}
}

function submissionKey(id) {
	return id === 'text' ? (S.pane && 'reply:' + S.pane) : 'launch'
}

function renderSubmission(id) {
	const input = $(id)
	const form = input.form
	const submit = form.querySelector('[type="submit"]')
	const pending = submissions.has(submissionKey(id))
	const picture = pictureDrafts.get(pictureKey(id))
	const busy = pending || Boolean(picture?.busy)
	const blankReply = id === 'text' && !input.value.trim() && !picture?.images.length
	submit.disabled = busy || blankReply
	form.querySelector('.attach').disabled = busy
	form.classList.toggle('submitting', pending)
	submit.setAttribute('aria-busy', String(pending))
	if (id === 'new-prompt') submit.textContent = pending ? 'Starting…' : 'Start'
	else submit.setAttribute('aria-label', pending ? (id === 'text' ? 'Sending…' : 'Starting…') : (id === 'text' ? 'Send' : 'Start'))
}

function renderPictures(id) {
	const key = pictureKey(id)
	const draft = pictureDrafts.get(key)
	const bar = $(id + '-pictures')
	const busy = Boolean(draft?.busy)
	renderSubmission(id)
	if (id === 'ask-input') $('ask').querySelector('.go').classList.toggle('ready', Boolean(draft || $(id).value.trim()))
	bar.replaceChildren()
	if (!draft) return
	for (const [i, src] of draft.images.entries()) {
		const remove = document.createElement('button')
		remove.type = 'button'
		remove.disabled = busy
		remove.setAttribute('aria-label', 'Remove picture ' + (i + 1))
		const image = new Image()
		image.alt = ''
		image.src = src
		remove.append(image)
		remove.onclick = () => {
			draft.images.splice(i, 1)
			if (!draft.images.length) pictureDrafts.delete(key)
			renderPictures(id)
		}
		bar.append(remove)
	}
	const label = document.createElement('span')
	label.textContent = draft.busy || 'To ' + draft.machine
	bar.append(label)
}

async function addPictures(id, files) {
	cancelCountdown()
	const key = pictureKey(id)
	const nodeId = pictureTarget(id)
	const node = NodeManager.nodes.get(nodeId)
	if (submissions.has(submissionKey(id))) return
	if (!node || !key || (id === 'text' && byKey(key)?.harness === 'shell')) return toast('Choose an AI session.')
	const draft = pictureDrafts.get(key) || { images: [], nodeId, machine: NodeManager.displayName(node) }
	if (draft.busy) return
	if (nodeId !== draft.nodeId) return toast('Remove the pictures before changing machines.')
	if (files.length + draft.images.length > 4) return toast('Attach up to four pictures.')
	draft.busy = 'Preparing…'
	pictureDrafts.set(key, draft)
	renderPictures(id)
	try {
		for (const file of files) draft.images.push(await preparePicture(file))
	} catch (error) {
		toast(error.message)
	} finally {
		draft.busy = ''
		if (!draft.images.length && pictureDrafts.get(key) === draft) pictureDrafts.delete(key)
		if (key === pictureKey(id)) renderPictures(id)
	}
}

async function sendWithPictures(id, nodeId, send) {
	const key = pictureKey(id)
	const draft = pictureDrafts.get(key)
	if (!draft) return send(undefined)
	if (draft.busy) throw new Error(draft.busy)
	if (draft.nodeId !== nodeId) throw new Error('Switch back to ' + draft.machine + ' or remove the pictures.')
	const node = NodeManager.nodes.get(nodeId)
	if (node?.status !== 'online' || !node.state?.node?.hasPictures) throw new Error('Picture upload unavailable on this machine.')
	draft.busy = 'Sending…'
	renderPictures(id)
	try {
		const result = await send(draft.images)
		if (pictureDrafts.get(key) === draft) pictureDrafts.delete(key)
		return result
	} finally {
		draft.busy = ''
		if (key === pictureKey(id)) renderPictures(id)
	}
}

for (const id of ['ask-input', 'text', 'new-prompt']) {
	const input = $(id)
	const button = input.form.querySelector('.attach')
	button.innerHTML = '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 6"/></svg>'
	button.onclick = () => {
		const picker = document.createElement('input')
		picker.type = 'file'
		picker.accept = 'image/*'
		picker.multiple = true
		const key = pictureKey(id)
		const nodeId = pictureTarget(id)
		picker.onchange = () => {
			if (key !== pictureKey(id) || nodeId !== pictureTarget(id)) return toast('Destination changed. Choose pictures again.')
			if (picker.files.length) addPictures(id, [...picker.files])
		}
		picker.click()
	}
	input.addEventListener('paste', (e) => {
		if (!e.clipboardData?.files.length) return
		e.preventDefault()
		addPictures(id, [...e.clipboardData.files])
	})
	input.form.addEventListener('dragover', (e) => {
		if (e.dataTransfer.types.includes('Files')) e.preventDefault()
	})
	input.form.addEventListener('drop', (e) => {
		if (!e.dataTransfer.files.length) return
		e.preventDefault()
		addPictures(id, [...e.dataTransfer.files])
	})
}

async function sendReply(overrideText = null) {
	cancelCountdown()
	const parsed = parsePaneKey(S.pane)
	if (!parsed) return
	const requestKey = submissionKey('text')
	if (submissions.has(requestKey)) return
	const draftIdentity = activeDraftIdentity
	const text = overrideText !== null ? overrideText : $('text').value
	const s = byKey(S.pane)
	const trimmed = text.trim()
	if (!trimmed && !(overrideText === null && pictureDrafts.get(parsed.key)?.images.length)) return
	submissions.add(requestKey)
	renderSubmission('text')
	const isBang = s?.harness !== 'codex' && s?.status !== 'shell' && /^!\s*\S/.test(trimmed)
	try {
		let bangRes = null
		let sentText = text
		if (overrideText === null && pictureDrafts.has(parsed.key)) {
			if (isBang) throw new Error('Remove pictures before running a command.')
			const result = await sendWithPictures('text', parsed.nodeId, (pictures) => api('send', { pane: parsed.paneId, text, pictures }, parsed.nodeId))
			sentText = result.prompt
		} else if (isBang) {
			bangRes = await api('run-bang', { pane: parsed.paneId, command: trimmed.replace(/^!\s*/, '') }, parsed.nodeId)
		} else {
			await api('send', { pane: parsed.paneId, text }, parsed.nodeId)
		}
		if (overrideText === null) {
			const submittedDrafts = draftIdentity ? savedTextDrafts : S.drafts
			if (submittedDrafts.get(draftIdentity || parsed.key)?.text === text) saveTextDraft('text', '', parsed.key, draftIdentity)
			if (S.pane === parsed.key && (!draftIdentity || activeDraftIdentity === draftIdentity) && $('text').value === text) {
				$('text').value = ''
				autoGrow($('text'))
			}
		}
		if (bangRes?.queued) {
			toast('Queued (!) — runs after prompt')
			NodeManager.refreshState(NodeManager.get(parsed.nodeId)).catch(() => {})
		} else if (S.pane === parsed.key && sentText?.trim() && paneMode() === 'chat') {
			S.pending.push({ text: isBang ? `! ${firstLine(trimmed.replace(/^!\s*/, ''))}` : sentText, at: Date.now() })
			renderPane()
		}
		setTimeout(tick, 250)
	} catch (error) {
		toast(error.message)
	} finally {
		submissions.delete(requestKey)
		renderSubmission('text')
	}
}

async function startSession(fields, nodeId = activeNodeForContext(), inputId = null) {
	const node = NodeManager.nodes.get(nodeId)
	if (node?.status !== 'online') {
		const name = node ? NodeManager.displayName(node) : 'The selected machine'
		throw new Error(node?.status === 'auth' ? `Log in to ${name} before starting a session.` : `${name} is unavailable. Choose an online machine or try again later.`)
	}
	const requestKey = submissionKey('ask-input')
	if (submissions.has(requestKey)) throw new Error('A session is already starting.')
	submissions.add(requestKey)
	for (const id of ['ask-input', 'new-prompt']) renderSubmission(id)
	try {
		const launch = (pictures) => api('new', { cols: phoneCols(), ...fields, pictures }, nodeId)
		const result = inputId ? await sendWithPictures(inputId, nodeId, launch) : await launch()
		toast(`Started ${result.name}`)
		await NodeManager.refreshState(NodeManager.get(nodeId))
		go('pane', `${nodeId}:${result.pane}`)
		return result
	} finally {
		submissions.delete(requestKey)
		for (const id of ['ask-input', 'new-prompt']) renderSubmission(id)
	}
}

function openNext() {
	const list = ordered(allSessions())
	const needs = list.filter((s) => isNeeds(s) && s.key !== S.pane)
	const target = needs[0] || list[(list.findIndex((s) => s.key === S.pane) + 1) % list.length]
	if (target) go('pane', target.key)
}

function switchBy(step) {
	const list = ordered(allSessions())
	if (!list.length) return
	const i = list.findIndex((s) => s.key === S.pane)
	if (i < 0) {
		go('pane', step < 0 ? list[list.length - 1].key : list[0].key)
		return
	}
	if (list.length < 2) return
	go('pane', list[(i + step + list.length) % list.length].key)
}

document.addEventListener('click', async (e) => {
	if (e.target.closest('[data-pr-link]')) {
		e.stopPropagation()
		return
	}
	const copyBtn = e.target.closest('[data-copy-code]')
	if (copyBtn) {
		const code = copyBtn.closest('.code-wrap')?.querySelector('pre')?.textContent || ''
		copyText(code)
			.then(() => {
				copyBtn.textContent = 'Copied'
				toast('Copied')
				setTimeout(() => (copyBtn.textContent = 'Copy'), 1500)
			})
			.catch(() => toast('Could not copy.'))
		return
	}
	const runBangBtn = e.target.closest('[data-run-bang]')
	if (runBangBtn) {
		const code = runBangBtn.closest('.code-wrap')?.querySelector('pre')?.textContent || ''
		openRunBangSheet(code)
		return
	}
	const t = e.target.closest('button, [data-open]')
	if (!t) return
	if (t.dataset.pin !== undefined) {
		e.stopPropagation()
		const nodeId = t.dataset.node || 'primary'
		const s = allSessions().find((x) => x.nodeId === nodeId && x.session === t.dataset.pin)
		await api('pin', { session: t.dataset.pin, pinned: !s?.pinned }, nodeId).catch((error) => toast(error.message))
		return NodeManager.refreshState(NodeManager.get(nodeId))
	}
	if (t.dataset.toggleSubagents !== undefined) {
		const s = byKey(S.pane)
		if (!s) return
		const running = (s.subagents || []).some((a) => a.status === 'running')
		const cur = S.subagentsOpen.has(s.key) ? S.subagentsOpen.get(s.key) : running
		S.subagentsOpen.set(s.key, !cur)
		return renderSubagentsBar(s)
	}
	if (t.dataset.openSubagent) {
		return openSubagentSheet(t.dataset.openSubagent)
	}
	if (t.dataset.cancelBang) {
		const parsed = parsePaneKey(S.pane)
		if (!parsed) return
		await api('run-bang', { pane: parsed.paneId, cancel: t.dataset.cancelBang }, parsed.nodeId).catch((error) => toast(error.message))
		toast('Queued command cancelled')
		return NodeManager.refreshState(NodeManager.get(parsed.nodeId))
	}
	if (t.dataset.answer) return answer(t.dataset.answer, t.dataset.key, t.dataset.fp)
	if (t.dataset.keyPress) return pressKey(t.dataset.keyPress)
	if (t.dataset.slash) {
		$('sheet-slash').classList.add('hidden')
		return sendReply(t.dataset.slash)
	}
	if (t.dataset.prefill !== undefined) {
		$('sheet-slash').classList.add('hidden')
		const input = $('text')
		input.value = t.dataset.prefill
		autoGrow(input)
		if (S.pane) saveTextDraft('text', input.value, S.pane, activeDraftIdentity)
		renderSubmission('text')
		input.focus()
		return
	}
	if (t.dataset.slashSheet !== undefined) return openSlashSheet()
	if (t.dataset.toggleKeys !== undefined) {
		settings.keys = !settings.keys
		saveSettings()
		$('keys').classList.toggle('hidden', !settings.keys)
		return renderPane()
	}
	if (t.dataset.paneMenu !== undefined) return openSessionMenu(S.pane, t)
	if (t.dataset.qlHarness) {
		const next = t.dataset.qlHarness
		if (S.launch.harness !== next) {
			S.launch.harness = next
			S.launch.model = ''
			S.launch.effort = ''
		}
		toast(`Harness: ${HARNESS_NAMES[next]}`)
		return renderQuickLaunch()
	}
	if (t.dataset.qlNode !== undefined) {
		const allNodes = NodeManager.all()
		if (allNodes.length < 2) return
		const cur = launchNodeId()
		const idx = allNodes.findIndex((n) => n.id === cur)
		const next = allNodes[(idx + 1) % allNodes.length]
		selectLaunchNode(next.id)
		if (next.status === 'auth') {
			renderQuickLaunch()
			openNodeSheet(next)
			return
		}
		if (next.state && !availableHarnesses(next.id).includes(S.launch.harness)) S.launch.harness = null
		toast(`Launch target: ${NodeManager.displayName(next)}${next.status === 'offline' ? ' (offline)' : ''}`)
		return renderQuickLaunch()
	}
	if (t.dataset.qlFolder !== undefined) {
		const node = NodeManager.get(launchNodeId())
		const dirs = node?.state?.folders || []
		if (!dirs.length) return
		const cur = S.launch.folder && dirs.includes(S.launch.folder) ? S.launch.folder : node.state.lastFolder || dirs[0]
		const next = dirs[(dirs.indexOf(cur) + 1) % dirs.length]
		S.launch.folder = next
		toast(`Folder: ${shortFolder(next, node.state.workRoot)}`)
		return renderQuickLaunch()
	}
	if (t.dataset.qlModel !== undefined) return openLaunchModelSheet()
	if (t.dataset.sendbarEdit !== undefined) {
		cancelCountdown()
		return (S.view === 'pane' ? $('text') : $('ask-input')).focus()
	}
	if (t.dataset.sendbarNow !== undefined) {
		const run = startCountdown.action
		cancelCountdown()
		return run?.()
	}
	if (t.dataset.voiceCancel !== undefined) return cancelVoice()
	if (t.dataset.voiceDone !== undefined) return stopVoice()
	if (t.dataset.snooze) {
		const nodeId = t.dataset.node || 'primary'
		await api('snooze', { session: t.dataset.snooze, minutes: 30 }, nodeId).catch((error) => toast(error.message))
		toast('Snoozed for 30 minutes')
		return NodeManager.refreshState(NodeManager.get(nodeId))
	}
	if (t.dataset.nodeFilter) {
		S.nodeFilter = t.dataset.nodeFilter
		selectLaunchNode(t.dataset.nodeFilter === 'all' ? null : t.dataset.nodeFilter)
		return render()
	}
	if (t.dataset.nodeAuth === 'primary') return showLogin()
	if (t.dataset.nodeAuth) return openNodeSheet(NodeManager.get(t.dataset.nodeAuth))
	if (t.dataset.jobLog) return openJobLog(t.dataset.jobLog, t.dataset.jobId)
	if (t.dataset.jobRun) return startJobRun(t.dataset.jobRun, t.dataset.jobId, false)
	if (t.dataset.jobToggle) return toggleJobEnabled(t.dataset.jobToggle, t.dataset.jobId, t.dataset.jobEnabled === '1')
	if (t.dataset.presetIdx !== undefined) {
		const nodeId = $('new-node').value || 'primary'
		const preset = NodeManager.get(nodeId)?.state?.presets?.[Number(t.dataset.presetIdx)]
		if (preset) {
			$('new-prompt').value = preset.prompt || ''
			saveTextDraft('new-prompt', $('new-prompt').value)
			if (preset.mode) $('new-mode').value = preset.mode
			$('new-prompt').focus()
		}
		return
	}
	if (t.dataset.newHarness) {
		const next = t.dataset.newHarness
		if ($('new-harness').value !== next) {
			$('new-harness').value = next
			$('new-model').value = ''
			$('new-effort').value = ''
			renderNewHarnessUI($('new-node').value || 'primary')
		}
		return
	}
	if (t.dataset.handoffHarness) {
		const next = t.dataset.handoffHarness
		if ($('handoff-harness').value !== next) {
			$('handoff-harness').value = next
			populateHandoffHarness($('handoff-target-node').value || 'primary')
		}
		return
	}
	if (t.dataset.newPickModel !== undefined) {
		const val = t.dataset.newPickModel
		$('new-model').value = $('new-model').value === val ? '' : val
		return renderNewModelPickers()
	}
	if (t.dataset.newPickEffort !== undefined) {
		const val = t.dataset.newPickEffort
		$('new-effort').value = $('new-effort').value === val ? '' : val
		return renderNewModelPickers()
	}
	if (t.dataset.inbox !== undefined) return openInbox()
	if (t.dataset.open) {
		if (t.closest('#sheet-inbox')) closeSheet($('sheet-inbox'))
		return go('pane', t.dataset.open)
	}
	if (t.dataset.nav) return go(t.dataset.nav)
	if (t.dataset.action === 'new') return openNewSheet()
	if (t.dataset.clearFilters !== undefined) {
		S.query = ''
		S.filter = S.nodeFilter = 'all'
		S.activity = null
		$('search').value = ''
		$('list').querySelector('.scroll').scrollTop = 0
		return render()
	}
	if (t.dataset.activity !== undefined) {
		S.activity = S.activity === t.dataset.activity ? null : (t.dataset.activity || null)
		$('list').querySelector('.scroll').scrollTop = 0
		return render()
	}
	if (t.dataset.modelSheet !== undefined) return openModelSheet()
	if (t.dataset.presetMe) {
		const [m, eff] = t.dataset.presetMe.split(':')
		if (S.modelDraft && !S.modelDraft.saving) {
			S.modelDraft.model = m
			S.modelDraft.effort = eff
			return applyModelDraft({ model: m, effort: eff })
		}
		return
	}
	if (t.dataset.pickModel) {
		if (S.modelDraft && !S.modelDraft.saving) {
			S.modelDraft.model = t.dataset.pickModel
			return renderModelSheet()
		}
		return
	}
	if (t.dataset.pickEffort) {
		if (S.modelDraft && !S.modelDraft.saving) {
			S.modelDraft.effort = t.dataset.pickEffort
			return renderModelSheet()
		}
		return
	}
	if (t.dataset.applySwitch !== undefined) return applyModelDraft()
	if (t.dataset.cancelSwitch !== undefined) return cancelPendingSwitch()
	if (t.dataset.mode) {
		settings.mode = t.dataset.mode
		saveSettings()
		S.termText = null
		renderPane()
		return tick()
	}
	if (t.dataset.close !== undefined) return closeSheet(t.closest('.sheet'))
})

// Click on modal backdrop closes the open sheet (only when mousedown also started on backdrop, so text-selection drags never close it).
let sheetBackdropTarget = null
document.addEventListener('mousedown', (e) => {
	sheetBackdropTarget = e.target.classList?.contains('sheet') ? e.target : null
})
document.addEventListener('click', (e) => {
	if (sheetBackdropTarget && e.target === sheetBackdropTarget) {
		const sheet = sheetBackdropTarget
		sheetBackdropTarget = null
		closeSheet(sheet)
		return
	}
	sheetBackdropTarget = null
})

// Desktop keyboard ergonomics & shortcuts.
if ($('kbd-search') && !/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
	$('kbd-search').textContent = 'Ctrl+K'
}

document.addEventListener('keydown', (e) => {
	if (!S.authed || e.isComposing) return
	const sheet = topOpenSheet()

	if (e.key === 'Escape') {
		if (sheet) {
			e.preventDefault()
			closeSheet(sheet)
			return
		}
		if (document.activeElement === $('search') && !$('search').value) {
			$('search').blur()
		}
		return
	}

	if (sheet) {
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
			e.preventDefault()
			const form = sheet.querySelector('form')
			if (form) return form.requestSubmit()
			if (sheet.id === 'sheet-model') return sheet.querySelector('[data-apply-switch]:not(:disabled)')?.click()
			if (sheet.id === 'sheet-run-bang') return $('run-bang-go')?.disabled ? null : $('run-bang-go')?.click()
			if (sheet.id === 'sheet-confirm') return closeConfirm(true)
		}
		return
	}

	if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
		e.preventDefault()
		if (!isDesktop() && S.view !== 'list') go('list')
		setTimeout(() => {
			$('search')?.focus()
			$('search')?.select()
		}, 0)
		return
	}

	if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
		if (e.key === 'ArrowUp') {
			e.preventDefault()
			return switchBy(-1)
		}
		if (e.key === 'ArrowDown') {
			e.preventDefault()
			return switchBy(1)
		}
	}

	if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return

	if (e.key === '/') {
		e.preventDefault()
		if (!isDesktop() && S.view !== 'list') go('list')
		$('search')?.focus()
		$('search')?.select()
	} else if (e.key === 'n' && !e.shiftKey) {
		e.preventDefault()
		openNewSheet()
	} else if (e.key === '[') {
		e.preventDefault()
		switchBy(-1)
	} else if (e.key === ']') {
		e.preventDefault()
		switchBy(1)
	}
})

$('group-by').addEventListener('change', (e) => {
	S.group = e.target.value
	render()
})
$('project-filter').addEventListener('change', (e) => {
	S.filter = e.target.value
	render()
})
$('search').addEventListener('input', (e) => {
	S.query = e.target.value.trim().toLowerCase()
	render()
})
$('search').addEventListener('keydown', (e) => {
	if (e.key !== 'Enter' || e.isComposing) return
	const firstResult = $('groups').querySelector('.card-open[data-open]')
	if (!firstResult) return
	e.preventDefault()
	go('pane', firstResult.dataset.open)
})

$('ask-input').value = textDraft('ask-input')
$('new-prompt').value = textDraft('new-prompt')
for (const id of ['text', 'ask-input', 'new-prompt']) renderPictures(id)
$('new-prompt').addEventListener('input', () => saveTextDraft('new-prompt', $('new-prompt').value))
$('ask-input').addEventListener('input', () => {
	cancelCountdown()
	saveTextDraft('ask-input', $('ask-input').value)
	$('ask').querySelector('.go')?.classList.toggle('ready', Boolean($('ask-input').value.trim() || pictureDrafts.has('ask-input')))
})

$('ask').addEventListener('submit', async (e) => {
	e.preventDefault()
	cancelCountdown()
	const prompt = $('ask-input').value.trim()
	if (!prompt && !pictureDrafts.has('ask-input')) return openNewSheet()
	const nodeId = launchNodeId()
	const node = NodeManager.nodes.get(nodeId)
	const dirs = node?.state?.folders || []
	const folder = S.launch.folder && dirs.includes(S.launch.folder) ? S.launch.folder : undefined
	const harness = activeLaunchHarness(nodeId)
	try {
		await startSession(
			{
				harness,
				prompt,
				...(folder ? { folder } : {}),
				...(S.launch.model ? { model: S.launch.model } : {}),
				...(S.launch.effort ? { effort: S.launch.effort } : {}),
			},
			nodeId,
			'ask-input',
		)
		if ($('ask-input').value.trim() !== prompt) return
		$('ask-input').value = ''
		saveTextDraft('ask-input', '')
		$('ask').querySelector('.go')?.classList.remove('ready')
	} catch (error) {
		toast(error.message)
	}
})

$('composer').addEventListener('submit', (e) => {
	e.preventDefault()
	sendReply()
})
$('text').addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
		e.preventDefault()
		sendReply()
	}
})
$('text').addEventListener('input', () => {
	cancelCountdown()
	autoGrow($('text'))
	if (S.pane) saveTextDraft('text', $('text').value, S.pane, activeDraftIdentity)
	renderSubmission('text')
})
function autoGrow(el) {
	el.style.height = 'auto'
	el.style.height = `${Math.min(el.scrollHeight + 2, isDesktop() ? 200 : 150)}px`
}

$('keys').innerHTML = KEY_BUTTONS.map(([key, text]) => `<button type="button" class="btn small" data-key-press="${key}">${text}</button>`).join('')
$('keys').classList.toggle('hidden', !settings.keys)

// Keyboard-aware layout for Android Chrome (interactive-widget=resizes-content).
if (window.visualViewport && matchMedia('(pointer: coarse)').matches) {
	let baseHeight = window.innerHeight
	window.visualViewport.addEventListener('resize', () => {
		const vh = window.visualViewport.height
		if (vh > baseHeight) baseHeight = vh
		const kbOpen = baseHeight - vh > 150
		document.body.classList.toggle('kb-open', kbOpen)
		if (kbOpen && S.view === 'pane') {
			const chat = $('chat')
			if (chat && chat.scrollHeight - (chat.scrollTop + chat.clientHeight) < 220) chat.scrollTop = chat.scrollHeight
		}
	})
}

// Swipe sideways on the chat or the terminal to move to the previous or next session.
let touch = null
for (const el of [$('chat'), $('term')]) {
	el.addEventListener('touchstart', (e) => (touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, inside: e.target.closest('pre') }), { passive: true })
	el.addEventListener('touchend', (e) => {
		if (!touch) return
		const dx = e.changedTouches[0].clientX - touch.x
		const dy = e.changedTouches[0].clientY - touch.y
		// A code block or a wide terminal scrolls sideways itself, so a swipe there is not a switch.
		const scroller = el === $('term') ? el : touch.inside
		touch = null
		if (Math.abs(dx) > 80 && Math.abs(dy) < 50 && (!scroller || scroller.scrollWidth <= scroller.clientWidth + 4)) switchBy(dx < 0 ? 1 : -1)
	})
}

// ---------- sheets: new session & pane menu

function renderNewModelPickers() {
	const nodeId = $('new-node').value || 'primary'
	const harness = $('new-harness').value
	const catalog = harnessCatalog(nodeId, harness)
	const families = catalog.families || DEFAULT_CLAUDE_CATALOG.families
	const chosenFamily = $('new-model').value
	let chosenEffort = $('new-effort').value
	$('new-model-grid').innerHTML = families
		.map(
			(f) =>
				`<button type="button" class="pick ${chosenFamily === f.family ? 'on' : ''}" data-new-pick-model="${esc(f.family)}"><span class="pick-head"><b>${esc(f.label)}</b><span class="tier">${esc(f.tier || '')}</span></span></button>`,
		)
		.join('')
	const selFam = chosenFamily ? findFamilyInCatalog(catalog, chosenFamily) : null
	const validEfforts = selFam ? (selFam.fixedModelId ? [] : (selFam.efforts || []).map((e) => e.effort)) : catalog.efforts || EFFORTS
	const effortWrap = $('new-effort-wrap')
	if (!validEfforts.length) {
		$('new-effort').value = ''
		effortWrap.classList.add('hidden')
		$('new-effort-bar').innerHTML = ''
	} else {
		if (chosenEffort && !validEfforts.includes(chosenEffort)) {
			chosenEffort = ''
			$('new-effort').value = ''
		}
		effortWrap.classList.remove('hidden')
		$('new-effort-bar').innerHTML = validEfforts
			.map((e) => `<button type="button" class="${chosenEffort === e ? 'on' : ''}" data-new-pick-effort="${esc(e)}">${esc(EFFORT_SHORT[e] || e)}</button>`)
			.join('')
	}
}

let resumeRequest = 0
async function loadResumeChoices() {
	const request = ++resumeRequest
	const picker = $('new-thread')
	const codex = $('new-harness').value === 'codex'
	const show = codex && $('new-resume').checked
	$('resume-label').textContent = codex ? 'Resume a specific Codex conversation' : 'Continue the last conversation in this folder'
	$('thread-wrap').classList.toggle('hidden', !show)
	picker.disabled = !show
	picker.innerHTML = '<option value="">Loading conversations…</option>'
	if (!show) return
	const nodeId = $('new-node').value
	const folder = $('new-folder').value
	try {
		const { threads } = await api('codex-threads?folder=' + encodeURIComponent(folder), undefined, nodeId)
		if (request !== resumeRequest) return
		picker.replaceChildren(new Option(threads.length ? 'Choose a conversation…' : 'No recent CLI conversations here', ''))
		for (const t of threads) {
			const active = allSessions().some((s) => s.nodeId === nodeId && s.threadId === t.id)
			const opt = new Option([new Date(t.at).toLocaleDateString(), t.id.slice(-6), t.title || 'Untitled', active && '(open)'].filter(Boolean).join(' · '), t.id)
			// Two live writers must not append to the same session file.
			opt.disabled = active
			picker.add(opt)
		}
	} catch (error) {
		if (request === resumeRequest) picker.replaceChildren(new Option(error.message, ''))
	}
}
$('new-resume').addEventListener('change', loadResumeChoices)
$('new-folder').addEventListener('change', loadResumeChoices)

function renderNewHarnessUI(nodeId) {
	const harness = renderHarnessButtons('new', nodeId)
	loadResumeChoices()
	$('new-prompt-label').textContent = `What should ${HARNESS_NAMES[harness]} do?`
	const hInfo = harnessInfo(nodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const quotaEl = $('new-quota-hint')
	const qHint = harness === 'codex' ? codexHint(hInfo) : harness === 'agy' ? formatQuotaHint(hInfo?.usage) : null
	if (qHint) {
		quotaEl.textContent = qHint.text
		quotaEl.className = `quota-hint mono${qHint.level ? ` ${qHint.level}` : ''}`
	} else {
		quotaEl.className = 'quota-hint mono hidden'
		quotaEl.textContent = ''
	}
	const prevMode = $('new-mode').value
	const modes = catalog.modes || DEFAULT_CLAUDE_CATALOG.modes
	const mappedMode = harness === 'agy' && prevMode === 'acceptEdits' ? 'accept-edits' : harness === 'claude' && prevMode === 'accept-edits' ? 'acceptEdits' : prevMode
	const selectedMode = modes.some((m) => m.id === mappedMode) ? mappedMode : modes[0]?.id || 'auto'
	$('new-mode').innerHTML = modes.map((m) => `<option value="${esc(m.id)}" ${m.id === selectedMode ? 'selected' : ''}>${esc(m.label)}</option>`).join('')

	const defaults = harness === 'codex' ? hInfo.defaults : harness === 'agy' ? hInfo?.defaults || { label: 'Neon', effort: 'high' } : NodeManager.get(nodeId)?.state?.defaultModel || { model: 'Default', effort: 'default' }
	$('new-model-default').textContent = harness === 'codex' ? 'CLI default unless selected' : `Default: ${harness === 'agy' ? defaults.displayName || defaults.label || 'Default' : defaults.model}`
	$('new-effort-default').textContent = `Default: ${defaults.effort || 'default'}`
	renderNewModelPickers()
}

function populateNewForNode(nodeId, useLaunchOverrides = false) {
	const node = NodeManager.get(nodeId)
	const st = node?.state
	const folders = st?.folders || []
	const home = st?.workRoot || ''
	const chosen = (useLaunchOverrides && folders.includes(S.launch.folder) ? S.launch.folder : null) || st?.lastFolder || folders[0]
	$('new-folder').innerHTML = folders.map((f) => `<option value="${esc(f)}" ${f === chosen ? 'selected' : ''}>${esc(f === home ? rootLabel(home) : f.replace(`${home}/`, ''))}</option>`).join('')
	const harness = activeLaunchHarness(nodeId)
	$('new-harness').value = harness
	const catalog = harnessCatalog(nodeId, harness)
	const initFam = useLaunchOverrides ? findFamilyInCatalog(catalog, S.launch.model)?.family || '' : ''
	$('new-model').value = initFam
	$('new-effort').value = useLaunchOverrides ? S.launch.effort : ''
	renderNewHarnessUI(nodeId)
	const presets = st?.presets || []
	const presetsEl = $('new-presets')
	if (presets.length) {
		presetsEl.classList.remove('hidden')
		presetsEl.innerHTML = presets.map((p, i) => `<button type="button" class="preset-chip" data-preset-idx="${i}">${esc(p.label)}</button>`).join('')
	} else {
		presetsEl.classList.add('hidden')
		presetsEl.innerHTML = ''
	}
}

function openNewSheet() {
	const allNodes = NodeManager.all()
	const defaultId = launchNodeId()
	const nodeWrap = $('new-node-wrap')
	if (allNodes.length > 1) {
		nodeWrap.classList.remove('hidden')
		$('new-node').innerHTML = allNodes
			.map((n) => {
				const st = n.status === 'auth' ? ' · log in required' : n.status === 'offline' ? ' · offline' : ''
				return `<option value="${esc(n.id)}" ${n.id === defaultId ? 'selected' : ''}>${esc(NodeManager.displayName(n))} (${esc(n.role)}${st})</option>`
			})
			.join('')
	} else {
		nodeWrap.classList.add('hidden')
		$('new-node').innerHTML = `<option value="primary" selected>primary</option>`
	}
	populateNewForNode($('new-node').value || 'primary', true)
	$('sheet-new').classList.remove('hidden')
	// Do not auto-pop the mobile keyboard over the model/folder pickers.
	if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => $('new-prompt').focus(), 50)
}

$('new-node').addEventListener('change', (e) => {
	const node = NodeManager.get(e.target.value)
	if (node && node.status === 'auth') {
		$('sheet-new').classList.add('hidden')
		if (node.primary) return showLogin()
		return openNodeSheet(node)
	}
	populateNewForNode(e.target.value)
})

$('new-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const nodeId = $('new-node').value || 'primary'
	const harness = $('new-harness').value
	const catalog = harnessCatalog(nodeId, harness)
	const rawFamily = $('new-model').value
	const rawEffort = $('new-effort').value
	const draft = $('new-prompt').value
	if (harness === 'codex' && $('new-resume').checked && !$('new-thread').value) return toast('Choose a Codex conversation.')
	let modelOut
	let effortOut = rawEffort || undefined
	if (rawFamily) {
		const res = resolveCatalogSelection(catalog, rawFamily, rawEffort)
		modelOut = harness === 'agy' ? res.modelId : rawFamily
		if (res.fixed) effortOut = undefined
		else if (harness === 'agy' && res.effort) effortOut = res.effort
	}
	try {
		await startSession(
			{
				harness,
				prompt: draft.trim(),
				folder: $('new-folder').value,
				mode: $('new-mode').value,
				name: $('new-name').value.trim(),
				resume: $('new-resume').checked,
				resumeId: harness === 'codex' && $('new-resume').checked ? $('new-thread').value : undefined,
				model: modelOut,
				effort: effortOut,
			},
			nodeId,
			'new-prompt',
		)
		if (S.launch.harness !== harness) {
			S.launch.model = ''
			S.launch.effort = ''
		}
		S.launch.harness = harness
		$('sheet-new').classList.add('hidden')
		const newerDraft = $('new-prompt').value === draft ? '' : $('new-prompt').value
		$('new-form').reset()
		$('new-prompt').value = newerDraft
		saveTextDraft('new-prompt', newerDraft)
		$('new-model').value = ''
		$('new-effort').value = ''
	} catch (error) {
		toast(error.message)
	}
})

let sessionMenu = null
const sessionGroups = $('groups')
const sessionMenuBody = $('menu-body')
sessionMenuBody.setAttribute('role', 'dialog')
sessionMenuBody.setAttribute('aria-modal', 'true')
sessionMenuBody.setAttribute('aria-labelledby', 'session-menu-title')

function restoreSessionMenuFocus(menu) {
	if (!menu || topOpenSheet()) return
	let trigger = menu.trigger
	if (!trigger.isConnected) {
		if (trigger.matches('.card-open')) {
			trigger = sessionGroups.querySelector(`.card-open[data-open="${CSS.escape(menu.key)}"]`)
		} else {
			trigger = S.pane === menu.key ? document.querySelector('[data-pane-menu]') : null
		}
	}
	if (!trigger?.getClientRects().length) trigger = $('search')
	trigger?.focus({ preventScroll: true })
}

function openSessionMenu(key, trigger) {
	if (topOpenSheet()) return false
	const s = byKey(key)
	if (!s) return false
	sessionMenu = { key: s.key, trigger }
	const item = (action, text, cls = '') => `<button class="menu-item ${cls}" data-menu="${action}">${text}</button>`
	sessionMenuBody.innerHTML = `<h2 class="label" id="session-menu-title">${esc(label(s))}${NodeManager.multi() ? ` · ${esc(s.nodeName)}` : ''}</h2>
		${s.title ? `<div class="menu-task">${esc(s.title)}</div>` : ''}
		${item('handoff', 'Hand off to another machine…')}
		${item('pin', s.pinned ? 'Unpin' : 'Pin to the top')}
		${s.snoozedUntil ? item('unsnooze', 'Stop snoozing') : item('snooze30', 'Snooze for 30 minutes') + item('snooze120', 'Snooze for 2 hours')}
		${item('rename', 'Rename')}
		${item('fit', 'Fit the terminal to this screen')}
		${item('release', 'Give the size back to the laptop')}
		${item('kill', 'End this session', 'danger')}
		<div class="actions"><button class="btn" data-close>Close</button></div>`
	$('sheet-menu').classList.remove('hidden')
	sessionMenuBody.querySelector('button').focus({ preventScroll: true })
	return true
}

sessionMenuBody.addEventListener('keydown', (e) => {
	if (e.key !== 'Tab') return
	const buttons = sessionMenuBody.querySelectorAll('button')
	const first = buttons[0]
	const last = buttons[buttons.length - 1]
	if (e.shiftKey && e.target === first) {
		e.preventDefault()
		last.focus()
	} else if (!e.shiftKey && e.target === last) {
		e.preventDefault()
		first.focus()
	}
})

sessionMenuBody.addEventListener('click', async (e) => {
	const action = e.target.closest('[data-menu]')?.dataset.menu
	if (!action) return
	const menu = sessionMenu
	const s = byKey(menu?.key)
	closeSheet($('sheet-menu'))
	if (!s) return toast('This session is no longer available.')
	try {
		if (action === 'handoff') {
			openHandoffSheet(s)
			return $('handoff-targets').querySelector('button.on')?.focus({ preventScroll: true })
		}
		if (action === 'pin') await api('pin', { session: s.session, pinned: !s.pinned }, s.nodeId)
		if (action === 'snooze30') await api('snooze', { session: s.session, minutes: 30 }, s.nodeId)
		if (action === 'snooze120') await api('snooze', { session: s.session, minutes: 120 }, s.nodeId)
		if (action === 'unsnooze') await api('snooze', { session: s.session, minutes: 0 }, s.nodeId)
		if (action === 'fit') await api('fit', { pane: s.paneId, cols: phoneCols() }, s.nodeId)
		if (action === 'release') await api('release', { pane: s.paneId }, s.nodeId)
		if (action === 'rename') return openRenameSheet(s)
		if (action === 'kill') {
			const confirmation = openConfirm({
				title: `End ${label(s)}?`,
				message: `This stops the process and closes the terminal on ${s.nodeName}.`,
				okLabel: 'End session',
				danger: true,
			})
			$('confirm-cancel').focus({ preventScroll: true })
			const ok = await confirmation
			restoreSessionMenuFocus(menu)
			if (!ok) return
			await api('kill', { pane: s.paneId }, s.nodeId)
			if (S.pane === s.key) go('list')
		}
		if (S.pane === s.key) S.termText = null
		await NodeManager.refreshState(NodeManager.get(s.nodeId))
		tick()
	} catch (error) {
		toast(error.message)
	}
})

function sessionCardButton(target) {
	return target?.closest('.card-open[data-open]')
}

let sessionHold = null
let heldSessionClick = null

function cancelSessionHold() {
	if (!sessionHold) return
	clearTimeout(sessionHold.timer)
	sessionHold = null
}

sessionGroups.addEventListener('pointerdown', (e) => {
	if (!e.isPrimary || e.button !== 0 || (e.pointerType !== 'touch' && e.pointerType !== 'pen')) return
	const trigger = sessionCardButton(e.target)
	if (!trigger || topOpenSheet()) return
	const { clientX: x, clientY: y, pointerId } = e
	const key = trigger.dataset.open
	const timer = setTimeout(() => {
		sessionHold = null
		// Live updates can replace or move the button during the hold.
		const current = sessionCardButton(document.elementFromPoint(x, y))
		if (current?.dataset.open !== key || !sessionGroups.contains(current)) return
		if (openSessionMenu(key, current)) heldSessionClick = { pointerId, until: Infinity }
	}, 500)
	sessionHold = { pointerId, x, y, timer }
})

document.addEventListener('pointerdown', () => {
	cancelSessionHold()
	heldSessionClick = null
}, true)
document.addEventListener('pointermove', (e) => {
	const hold = sessionHold
	if (hold?.pointerId === e.pointerId && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) cancelSessionHold()
}, { passive: true })
for (const event of ['pointerup', 'pointercancel']) {
	document.addEventListener(event, (e) => {
		if (sessionHold?.pointerId === e.pointerId) cancelSessionHold()
		if (heldSessionClick?.pointerId === e.pointerId) heldSessionClick.until = performance.now() + 750
	}, true)
}
document.addEventListener('scroll', cancelSessionHold, { capture: true, passive: true })
window.addEventListener('blur', cancelSessionHold)
window.addEventListener('click', (e) => {
	// The browser may still synthesize a click on release after a completed hold.
	// A new pointerdown clears this guard so a deliberate menu tap works immediately.
	if (!heldSessionClick || e.detail === 0 || performance.now() > heldSessionClick.until) return
	heldSessionClick = null
	e.preventDefault()
	e.stopImmediatePropagation()
}, true)

sessionGroups.addEventListener('contextmenu', (e) => {
	const trigger = sessionCardButton(e.target)
	if (!trigger) return
	e.preventDefault()
	if (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents || sessionHold || topOpenSheet()) return
	openSessionMenu(trigger.dataset.open, trigger)
})

sessionGroups.addEventListener('keydown', (e) => {
	const trigger = sessionCardButton(e.target)
	if (!trigger || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
	if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
	e.preventDefault()
	openSessionMenu(trigger.dataset.open, trigger)
})

// ---------- cross-machine session handoff sheet

const handoffCtx = { source: null, data: null, loading: false, reqId: 0 }

// Check each checkout on its own machine. Only compare the two results here.
function handoffAllowed(source, node) {
	if (!source || !node || node.status !== 'online') return false
	const role = node.state?.node?.role || node.role
	return role !== 'prs' || (source.nodeRole !== 'ops' && handoffCtx.data?.sourceRole !== 'ops')
}
async function checkHandoff(source, target, folder) {
	if (!handoffAllowed(source, target)) throw new Error('This handoff route is unavailable.')
	const [from, to] = await Promise.all([
		api('handoff-check', { pane: source.paneId, created: source.created }, source.nodeId),
		api('handoff-check', { folder }, target.id),
	])
	if (from.role === 'ops' && to.role === 'prs') throw new Error('Operations sessions cannot be sent to a development sandbox.')
	const notes = []
	if (to.role === 'prs' && from.role !== 'prs') notes.push('Only send development work. Keep operations, production and customer data off this machine.')
	if (from.git.isRepo || to.git.isRepo) {
		if (!from.git.isRepo || !to.git.isRepo) notes.push('Only one folder is a Git checkout.')
		else {
			if (!from.git.repo || !to.git.repo) notes.push('Repository identity could not be verified.')
			else if (from.git.repo !== to.git.repo) notes.push('These folders have different Git origins.')
			if (from.git.branch !== to.git.branch) notes.push('Branch differs (' + (from.git.branch || 'unknown') + ' → ' + (to.git.branch || 'unknown') + ').')
			if (!from.git.head || from.git.head !== to.git.head) notes.push('The destination is not at the source commit.')
			if (!from.git.hasUpstream) notes.push('The source branch has no upstream.')
		}
		if (from.git.unpushedCount) notes.push(from.git.unpushedCount + ' source commits have not been pushed.')
		if (from.git.dirtyCount) notes.push('Uncommitted source edits will stay on the original machine.')
		if (to.git.dirtyCount) notes.push('The destination has ' + to.git.dirtyCount + ' changed files.')
	} else if (source.project !== folder.split('/').at(-1)) notes.push('Neither folder is a Git checkout. Confirm the target folder.')
	if (!notes.length) return true
	return openConfirm({ title: 'Review handoff to ' + NodeManager.displayName(target), message: [folder, ...notes].join('\n\n'), okLabel: 'Continue handoff' })
}

async function finishHandoff(src, node, result, closeOriginal) {
	const key = node.id + ':' + result.pane
	const check = () => api('handoff-ready', { pane: result.pane, harness: result.harness, name: result.name }, node.id)
	let ready = false
	for (let i = 0; i < 8; i++) {
		await new Promise((resolve) => setTimeout(resolve, 750))
		const live = await check()
		if (live.ready && ready) break
		ready = live.ready
		if (i === 7) throw new Error('Could not verify startup. Check the new pane. The original is still open.')
	}
	if (!closeOriginal || S.pane !== key || topOpenSheet()) return toast('Destination running. Original session kept open.')
	if (!await openConfirm({
		title: 'End the original session?',
		message: result.name + ' is running on ' + NodeManager.displayName(node) + '. Close ' + label(src) + ' on ' + src.nodeName + ' only if the new session has what you need.',
		okLabel: 'End original', danger: true,
	})) return
	if (S.pane !== key || !(await check()).ready) throw new Error('Destination changed. Original session kept open.')
	await api('kill', { pane: src.paneId, created: src.created, session: src.session }, src.nodeId)
	await NodeManager.refreshState(NodeManager.get(src.nodeId))
	toast('Handoff complete. Original session closed.')
}

function updateHandoffWarnings() {
	const targetNode = NodeManager.get($('handoff-target-node').value)
	const data = handoffCtx.data
	const gitEl = $('handoff-git-warn')
	const trustEl = $('handoff-trust-warn')
	if (data?.git?.isRepo && (data.git.dirtyCount > 0 || (data.git.unpushedCount || 0) > 0) && targetNode?.id !== handoffCtx.source?.nodeId) {
		const bits = []
		if (data.git.dirtyCount > 0) bits.push(`${data.git.dirtyCount} uncommitted file${data.git.dirtyCount === 1 ? '' : 's'}`)
		if (data.git.unpushedCount > 0) bits.push(`${data.git.unpushedCount} unpushed commit${data.git.unpushedCount === 1 ? '' : 's'}`)
		gitEl.textContent = `Git sync: ${bits.join(' · ')} on ${data.sourceNode}. Push first if ${NodeManager.displayName(targetNode)} needs those edits.`
		gitEl.classList.remove('hidden')
	} else {
		gitEl.classList.add('hidden')
	}
	const srcRole = data?.sourceRole || NodeManager.get(handoffCtx.source?.nodeId)?.state?.node?.role || ''
	const dstRole = targetNode?.state?.node?.role || ''
	if (targetNode && targetNode.id !== handoffCtx.source?.nodeId && dstRole === 'prs' && (srcRole === 'ops' || srcRole === 'local')) {
		trustEl.textContent = `${NodeManager.displayName(targetNode)} is a non-prod dev sandbox. Review the brief so no customer PII or prod credentials cross over.`
		trustEl.classList.remove('hidden')
	} else {
		trustEl.classList.add('hidden')
	}
}

function updateHandoffEffortOptions(targetNodeId) {
	const harness = $('handoff-harness').value
	const hInfo = harnessInfo(targetNodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const defaults = harness === 'codex' ? hInfo.defaults : harness === 'agy' ? hInfo?.defaults || { effort: 'high' } : NodeManager.get(targetNodeId)?.state?.defaultModel || { effort: 'default' }
	const chosenFam = $('handoff-model').value
	const fam = chosenFam ? findFamilyInCatalog(catalog, chosenFam) : null
	const validEfforts = fam ? (fam.fixedModelId ? [] : (fam.efforts || []).map((e) => e.effort)) : catalog.efforts || EFFORTS
	const wrap = $('handoff-effort-wrap')
	if (!validEfforts.length) {
		wrap.classList.add('hidden')
		$('handoff-effort').innerHTML = '<option value="">Fixed</option>'
		$('handoff-effort').value = ''
		return
	}
	wrap.classList.remove('hidden')
	const prev = $('handoff-effort').value
	const curEffort = validEfforts.includes(prev) ? prev : validEfforts.includes(handoffCtx.data?.effort) ? handoffCtx.data.effort : ''
	$('handoff-effort').innerHTML =
		`<option value="">Default (${esc(defaults.effort || 'default')})</option>` +
		validEfforts.map((e) => `<option value="${esc(e)}" ${e === curEffort ? 'selected' : ''}>${esc(e)}</option>`).join('')
}

function populateHandoffHarness(targetNodeId) {
	const harness = renderHarnessButtons('handoff', targetNodeId)
	const hInfo = harnessInfo(targetNodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const quotaEl = $('handoff-quota-hint')
	const qHint = harness === 'codex' ? codexHint(hInfo) : harness === 'agy' ? formatQuotaHint(hInfo?.usage) : null
	if (qHint) {
		quotaEl.textContent = qHint.text
		quotaEl.className = `quota-hint mono${qHint.level ? ` ${qHint.level}` : ''}`
	} else {
		quotaEl.className = 'quota-hint mono hidden'
		quotaEl.textContent = ''
	}
	const modes = catalog.modes || DEFAULT_CLAUDE_CATALOG.modes
	const prevMode = $('handoff-mode').value
	const mappedMode = harness === 'agy' && prevMode === 'acceptEdits' ? 'accept-edits' : harness === 'claude' && prevMode === 'accept-edits' ? 'acceptEdits' : prevMode
	const selectedMode = modes.some((m) => m.id === mappedMode) ? mappedMode : modes[0]?.id || 'auto'
	$('handoff-mode').innerHTML = modes.map((m) => `<option value="${esc(m.id)}" ${m.id === selectedMode ? 'selected' : ''}>${esc(m.label)}</option>`).join('')

	const defaults = harness === 'codex' ? hInfo.defaults : harness === 'agy' ? hInfo?.defaults || { displayName: 'Neon', label: 'Neon', effort: 'high' } : NodeManager.get(targetNodeId)?.state?.defaultModel || { model: 'Default', effort: 'default' }
	const families = catalog.families || DEFAULT_CLAUDE_CATALOG.families
	const srcMatchesHarness = (handoffCtx.data?.sourceHarness || handoffCtx.source?.harness || 'claude') === harness
	const curModelFam = srcMatchesHarness && handoffCtx.data?.model ? findFamilyInCatalog(catalog, handoffCtx.data.model)?.family || '' : ''
	$('handoff-model').innerHTML =
		`<option value="">Default (${esc(harness === 'agy' ? defaults.displayName || defaults.label || 'Default' : defaults.model)})</option>` +
		families.map((f) => `<option value="${esc(f.family)}" ${f.family === curModelFam ? 'selected' : ''}>${esc(f.label)}</option>`).join('')
	updateHandoffEffortOptions(targetNodeId)
}

function populateHandoffTarget(targetNodeId) {
	const node = NodeManager.nodes.get(targetNodeId)
	if (!handoffAllowed(handoffCtx.source, node)) return
	$('handoff-target-node').value = node.id
	for (const btn of $('handoff-targets').querySelectorAll('.handoff-target')) {
		btn.classList.toggle('on', btn.dataset.handoffTarget === node.id)
	}
	const st = node.state
	const folders = st?.folders || []
	const root = st?.workRoot || ''
	const srcProject = handoffCtx.source?.project || ''
	// Try to match the source session's repo/subrepo on the target machine
	const matched =
		(srcProject && folders.find((f) => f === root ? srcProject === rootLabel(root) : f.endsWith(`/${srcProject}`))) ||
		st?.lastFolder ||
		folders[0] ||
		''
	$('handoff-folder').innerHTML = folders.length
		? folders.map((f) => `<option value="${esc(f)}" ${f === matched ? 'selected' : ''}>${esc(f === root ? rootLabel(root) : f.replace(`${root}/`, ''))}</option>`).join('')
		: '<option value="">Default folder</option>'
	populateHandoffHarness(node.id)
	const submit = $('handoff-submit')
	submit.textContent = `Hand off to ${NodeManager.displayName(node)} →`
	updateHandoffWarnings()
}

async function loadHandoffBrief(mode = 'ai') {
	const s = handoffCtx.source
	if (!s) return
	const myReq = ++handoffCtx.reqId
	handoffCtx.loading = true
	$('handoff-status').textContent = mode === 'ai' ? 'Summarizing with Haiku…' : 'Building raw digest…'
	$('handoff-regen').disabled = true
	$('handoff-raw').disabled = true
	$('handoff-submit').disabled = true
	if (!$('handoff-prompt').value.trim()) $('handoff-prompt').placeholder = mode === 'ai' ? 'Summarizing session with Haiku…' : 'Building raw digest…'
	try {
		const data = await api('handoff', { pane: s.paneId, mode }, s.nodeId)
		if (myReq !== handoffCtx.reqId) return
		handoffCtx.data = data
		$('handoff-prompt').value = data.brief || ''
		if (!$('handoff-name').value.trim() && data.suggestedName) $('handoff-name').value = data.suggestedName
		const targetNodeId = $('handoff-target-node').value || 'primary'
		const targetHarness = $('handoff-harness').value
		if ((data.sourceHarness || 'claude') === targetHarness) {
			const cat = harnessCatalog(targetNodeId, targetHarness)
			const fam = data.model ? findFamilyInCatalog(cat, data.model)?.family : ''
			if (fam && !$('handoff-model').value) {
				$('handoff-model').value = fam
				updateHandoffEffortOptions(targetNodeId)
			}
			if (data.effort && !$('handoff-effort').value) $('handoff-effort').value = data.effort
		}
		$('handoff-status').textContent = data.summarized
			? 'AI summary ready'
			: data.fallbackReason
				? `Raw fallback (${short(data.fallbackReason, 40)})`
				: 'Raw digest'
		updateHandoffWarnings()
	} catch (error) {
		if (myReq !== handoffCtx.reqId) return
		$('handoff-status').textContent = 'Failed — edit manually'
		toast(error.message)
	} finally {
		if (myReq === handoffCtx.reqId) {
			handoffCtx.loading = false
			$('handoff-regen').disabled = false
			$('handoff-raw').disabled = false
			$('handoff-submit').disabled = false
		}
	}
}

function openHandoffSheet(s, preferredTargetId = null) {
	if (!s) return
	handoffCtx.source = s
	handoffCtx.data = null
	$('handoff-source').textContent = `from ${s.nodeName} · ${label(s)}`
	$('handoff-prompt').value = ''
	$('handoff-name').value = ''
	$('handoff-kill-source').checked = false
	$('handoff-git-warn').classList.add('hidden')
	$('handoff-trust-warn').classList.add('hidden')
	$('handoff-harness').value = s.harness
	const onlineNodes = NodeManager.online()
	const candidates = onlineNodes.filter((n) => handoffAllowed(s, n))
	if (!candidates.length) return toast('No eligible machine is online.')
	// Prefer a different machine first
	const orderedTargets = [...candidates].sort((a, b) => (a.id === s.nodeId) - (b.id === s.nodeId))
	const chosen = (preferredTargetId && orderedTargets.find((n) => n.id === preferredTargetId)) || orderedTargets[0]
	$('handoff-targets').innerHTML = orderedTargets
		.map((n) => {
			const role = n.state?.node?.role
			const same = n.id === s.nodeId
			return `<button type="button" class="handoff-target ${n.id === chosen?.id ? 'on' : ''}" data-handoff-target="${esc(n.id)}">${esc(NodeManager.displayName(n))}${same ? ' <small>(fresh)</small>' : role ? ` <small>${esc(role)}</small>` : ''}</button>`
		})
		.join('')
	if (chosen) populateHandoffTarget(chosen.id)
	$('sheet-handoff').classList.remove('hidden')
	loadHandoffBrief('ai')
}

$('handoff-targets').addEventListener('click', (e) => {
	const btn = e.target.closest('[data-handoff-target]')
	if (btn) populateHandoffTarget(btn.dataset.handoffTarget)
})
$('handoff-model').addEventListener('change', () => updateHandoffEffortOptions($('handoff-target-node').value || 'primary'))
$('handoff-regen').addEventListener('click', () => loadHandoffBrief('ai'))
$('handoff-raw').addEventListener('click', () => loadHandoffBrief('raw'))

$('handoff-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const targetNodeId = $('handoff-target-node').value
	const prompt = $('handoff-prompt').value.trim()
	if (!targetNodeId) return toast('Pick a target machine.')
	if (!prompt) return toast('Handoff brief is empty.')
	const harness = $('handoff-harness').value
	const catalog = harnessCatalog(targetNodeId, harness)
	const rawFam = $('handoff-model').value
	const rawEff = $('handoff-effort').value
	let modelOut
	let effortOut = rawEff || undefined
	if (rawFam) {
		const res = resolveCatalogSelection(catalog, rawFam, rawEff)
		modelOut = harness === 'agy' ? res.modelId : rawFam
		if (res.fixed) effortOut = undefined
		else if (harness === 'agy' && res.effort) effortOut = res.effort
	}
	const submit = $('handoff-submit')
	submit.disabled = true
	const oldText = submit.textContent
	submit.textContent = 'Handing off…'
	try {
		const killSource = $('handoff-kill-source').checked
		const src = handoffCtx.source
		const target = NodeManager.nodes.get(targetNodeId)
		const folder = $('handoff-folder').value
		submit.textContent = 'Checking destination…'
		if (!await checkHandoff(src, target, folder)) return
		if (harness !== $('handoff-harness').value || src !== handoffCtx.source || $('sheet-handoff').classList.contains('hidden') || target !== NodeManager.nodes.get($('handoff-target-node').value) ||
			folder !== $('handoff-folder').value || prompt !== $('handoff-prompt').value.trim() || !handoffAllowed(src, target)) return toast('Handoff changed. Review and try again.')
		submit.textContent = 'Starting session…'
		const result = await startSession(
			{
				harness,
				prompt,
				folder,
				handoffRole: src.nodeRole,
				mode: $('handoff-mode').value,
				name: $('handoff-name').value.trim() || undefined,
				model: modelOut,
				effort: effortOut,
			},
			targetNodeId,
		)
		$('sheet-handoff').classList.add('hidden')
		await finishHandoff(src, target, result, killSource)
	} catch (error) {
		toast(error.message)
	} finally {
		submit.disabled = false
		submit.textContent = oldText
	}
})

// ---------- voice: inline thumb-zone voice bar, 5-bar RMS meter, tap or hold-to-talk, voiceio + Whisper fallback

let voiceState = 'idle' // 'idle' | 'requesting' | 'listening' | 'transcribing'
let activeVoice = null

function leaveVoiceRoute() {
	cancelCountdown()
	if (!activeVoice) return
	activeVoice.leftRoute = true
	showVoiceBar(activeVoice.target, 'idle')
	stopVoice()
}

function voiceContextMatches(ctx) {
	if (ctx.leftRoute || ctx.hash !== location.hash) return false
	if (ctx.target.id === 'ask-input') return ctx.launchNodeId === launchNodeId()
	if (ctx.target.id === 'text') return ctx.paneKey === S.pane
	return true
}

function voiceContainers(target) {
	if (target.id === 'text') return { bar: $('pane-voice-bar'), replace: $('composer') }
	if (target.id === 'ask-input') return { bar: $('list-voice-bar'), replace: $('ask') }
	if (target.id === 'handoff-prompt') return { bar: $('handoff-voice-bar'), replace: null }
	return { bar: $('new-voice-bar'), replace: null }
}

function showVoiceBar(target, state, elapsedSec = 0) {
	const { bar, replace } = voiceContainers(target)
	if (!bar) return
	if (state === 'idle') {
		bar.classList.add('hidden')
		bar.innerHTML = ''
		replace?.classList.remove('hidden')
		return
	}
	replace?.classList.add('hidden')
	bar.classList.remove('hidden')
	if (state === 'listening') {
		const mm = Math.floor(elapsedSec / 60)
		const ss = String(elapsedSec % 60).padStart(2, '0')
		bar.innerHTML = `<button type="button" class="vbtn vcancel" data-voice-cancel aria-label="Cancel recording">✕</button>
			<div class="vmid"><span class="vmeter" id="vmeter"><i></i><i></i><i></i><i></i><i></i></span><span class="vtime" id="vtime">${mm}:${ss}</span></div>
			<button type="button" class="vbtn vdone" data-voice-done>✓ Done</button>`
	} else if (state === 'transcribing') {
		bar.innerHTML = `<div class="vmid"><span class="vspin"></span><span>Transcribing…</span></div>`
	}
}

function stopVoice() {
	if (voiceState === 'listening' && activeVoice?.recorder?.state === 'recording') {
		activeVoice.cancelled = false
		activeVoice.recorder.stop()
	}
}

function cancelVoice() {
	if (voiceState === 'listening' && activeVoice?.recorder?.state === 'recording') {
		activeVoice.cancelled = true
		activeVoice.recorder.stop()
	}
}

async function startVoice(target, button, { holdMode = false } = {}) {
	if (voiceState === 'transcribing') return toast('Still transcribing…')
	if (voiceState === 'listening') return stopVoice()
	if (voiceState === 'requesting') return
	if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
		target.focus()
		return toast('This browser cannot record. Use the microphone on your keyboard.')
	}
	cancelCountdown()
	const pane = parsePaneKey(S.pane)
	const nodeId = target.id === 'handoff-prompt' ? handoffCtx.source?.nodeId : pane?.nodeId || 'primary'
	const node = NodeManager.get(nodeId)
	if (node?.id !== nodeId) return toast('The transcription machine is unavailable.')
	const ctx = {
		target,
		paneKey: pane?.key,
		draftIdentity: target.id === 'text' ? activeDraftIdentity : null,
		promptFingerprint: target.id === 'text' ? byKey(pane?.key)?.prompt?.fingerprint : undefined,
		hash: location.hash,
		launchNodeId: target.id === 'ask-input' ? launchNodeId() : null,
		handoffSource: target.id === 'handoff-prompt' ? handoffCtx.source : null,
		cancelled: false,
		holdMode,
	}
	activeVoice = ctx
	voiceState = 'requesting'
	let stream
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
	} catch {
		activeVoice = null
		voiceState = 'idle'
		return toast('Allow the microphone for this site: Chrome → ⋮ → Settings → Site settings → Microphone.')
	}
	if (!voiceContextMatches(ctx) || ctx.cancelled) {
		stream.getTracks().forEach((track) => track.stop())
		activeVoice = null
		voiceState = 'idle'
		return
	}
	navigator.vibrate?.(25)
	const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type))
	const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
	const chunks = []
	recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)

	const audio = new AudioContext()
	const analyser = audio.createAnalyser()
	analyser.fftSize = 1024
	audio.createMediaStreamSource(stream).connect(analyser)
	const samples = new Float32Array(analyser.fftSize)
	const started = performance.now()
	let heard = false
	let quietSince = started
	let noiseSamples = []
	let noiseFloor = 0.008
	ctx.recorder = recorder
	voiceState = 'listening'
	button.classList.add('on')
	showVoiceBar(target, 'listening', 0)

	const meter = setInterval(() => {
		analyser.getFloatTimeDomainData(samples)
		const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
		const now = performance.now()
		const elapsed = now - started
		if (elapsed < 300) {
			noiseSamples.push(level)
			noiseFloor = noiseSamples.reduce((a, b) => a + b, 0) / noiseSamples.length
		}
		const threshold = Math.max(0.015, Math.min(0.06, noiseFloor * 2.4))
		if (level > threshold) {
			heard = true
			quietSince = now
		}
		const meterEl = $('vmeter')
		if (meterEl) {
			const norm = Math.min(1, level / Math.max(threshold * 4, 0.09))
			const weights = [0.55, 0.85, 1.0, 0.8, 0.5]
			const bars = meterEl.children
			for (let i = 0; i < bars.length; i++) {
				const jitter = 0.82 + Math.sin(now / 70 + i * 1.4) * 0.18
				const h = Math.round(5 + norm * weights[i] * jitter * 19)
				bars[i].style.height = `${Math.max(4, Math.min(24, h))}px`
			}
		}
		const timeEl = $('vtime')
		if (timeEl) {
			const sec = Math.floor(elapsed / 1000)
			timeEl.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
		}
		if (!ctx.holdMode && ((heard && now - quietSince > 1500) || (!heard && elapsed > 8000))) {
			if (recorder.state === 'recording') recorder.stop()
		} else if (elapsed > 60_000 && recorder.state === 'recording') {
			recorder.stop()
		}
	}, 60)

	recorder.onstop = async () => {
		clearInterval(meter)
		stream.getTracks().forEach((track) => track.stop())
		audio.close().catch(() => {})
		button.classList.remove('on')
		const wasCancelled = ctx.cancelled
		const shortHold = ctx.holdMode && performance.now() - started < 350
		if (wasCancelled) {
			activeVoice = null
			voiceState = 'idle'
			showVoiceBar(target, 'idle')
			return toast('Recording discarded')
		}
		if (!heard && !shortHold) {
			activeVoice = null
			voiceState = 'idle'
			showVoiceBar(target, 'idle')
			return toast('I did not hear anything. Tap or hold the microphone and speak.')
		}
		voiceState = 'transcribing'
		if (!ctx.leftRoute) showVoiceBar(target, 'transcribing')
		try {
			const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
			if (NodeManager.get(node.id) !== node) throw new Error('The transcription machine changed. Record again.')
			const headers = { 'content-type': blob.type, 'x-board': '1' }
			if (!node.primary && node.token) headers.authorization = `Bearer ${node.token}`
			const res = await fetch(NodeManager.apiUrl(node, `transcribe?lang=${encodeURIComponent(settings.lang)}`), {
				method: 'POST',
				headers,
				credentials: node.primary ? 'same-origin' : 'omit',
				body: blob,
			})
			const data = await res.json().catch(() => ({ error: 'The board did not answer. Try again.' }))
			if (!res.ok) throw new Error(data.error)
			if (!S.authed) return
			const spoken = (data.text || '').trim()
			if (!spoken) return toast('I could not make out any words. Try again.')
			if (data.fallback) toast('voiceio offline — used local Whisper')
			if (target.id === 'text' && (S.pane !== ctx.paneKey || (ctx.draftIdentity && activeDraftIdentity !== ctx.draftIdentity))) {
				const drafts = ctx.draftIdentity ? savedTextDrafts : S.drafts
				const before = drafts.get(ctx.draftIdentity || ctx.paneKey)?.text.trim()
				saveTextDraft('text', [before, spoken].filter(Boolean).join(' '), ctx.paneKey, ctx.draftIdentity)
				return toast('Voice saved to the original session draft')
			}
			if (ctx.handoffSource && handoffCtx.source !== ctx.handoffSource) return toast('Handoff changed during transcription')
			const before = target.value.trim()
			target.value = [before, spoken].filter(Boolean).join(' ')
			if (target.id === 'text') {
				autoGrow(target)
				if (ctx.paneKey) saveTextDraft('text', target.value, ctx.paneKey)
				renderSubmission('text')
			} else if (['ask-input', 'new-prompt'].includes(target.id)) {
				saveTextDraft(target.id, target.value)
				if (target.id === 'ask-input') renderPictures(target.id)
			}
			showVoiceBar(target, 'idle')
			if (voiceContextMatches(ctx)) afterSpeech(ctx, spoken, before)
		} catch (error) {
			toast(error.message)
		} finally {
			activeVoice = null
			voiceState = 'idle'
			showVoiceBar(target, 'idle')
		}
	}

	recorder.start(200)
}

// Dual gesture on all mic buttons: quick tap = hands-free auto-stop; press & hold (>=350ms) = push-to-talk.
let micHold = null
document.addEventListener('pointerdown', (e) => {
	const btn = e.target.closest('button[data-mic]')
	if (!btn) return
	e.preventDefault()
	const target = $(btn.dataset.mic)
	if (!target) return
	if (voiceState === 'listening') return stopVoice()
	if (voiceState === 'transcribing') return toast('Still transcribing…')
	if (voiceState === 'requesting') return
	const downAt = performance.now()
	micHold = { btn, target, downAt, holdTimer: null }
	startVoice(target, btn, { holdMode: false })
	micHold.holdTimer = setTimeout(() => {
		if (micHold && activeVoice) {
			activeVoice.holdMode = true
			navigator.vibrate?.(15)
		}
	}, 350)
})
for (const ev of ['pointerup', 'pointercancel']) {
	document.addEventListener(ev, () => {
		if (!micHold) return
		clearTimeout(micHold.holdTimer)
		const held = performance.now() - micHold.downAt >= 350
		micHold = null
		if (held && voiceState === 'requesting') activeVoice.cancelled = true
		if (held && voiceState === 'listening' && activeVoice?.holdMode) {
			stopVoice()
		}
	})
}

function normalizeEffortWord(raw) {
	const key = String(raw || '').toLowerCase().replace(/\s+/g, ' ').trim()
	return { low: 'low', medium: 'medium', med: 'medium', high: 'high', xhigh: 'xhigh', 'x high': 'xhigh', 'ex high': 'xhigh', 'extra high': 'xhigh', max: 'max', maximum: 'max' }[key] || null
}

function findNodeBySpoken(query) {
	const q = query.toLowerCase().trim()
	if (!q) return null
	return (
		NodeManager.all().find((n) => {
			const name = NodeManager.displayName(n).toLowerCase()
			return name === q || name.includes(q) || n.id.toLowerCase() === q || (q === 'sandbox' && (name.includes('dev') || name.includes('sandbox') || n.primary))
		}) || null
	)
}

function voiceCommand(text, where) {
	const n = text.toLowerCase().replace(/[.,!?¿¡]/g, '').trim()
	const s = byKey(S.pane)

	// Approve / decline / option in pane
	if (where === 'pane' && s?.status === 'needs-you' && s.prompt) {
		const permission = permissionOptions(s.prompt)
		const approves = /^(yes|yeah|yep|approve|approve it|allow|allow it|accept|ok|okay|go ahead|do it)$/.test(n)
		const declines = /^(no|nope|deny|reject|decline|don't)$/.test(n)
		if (approves || declines) {
			if (!permission) return ['Say the option number or tap a choice.', () => {}]
			const option = approves ? permission.allow : permission.deny
			return [option.label + '…', () => answer(s.key, option.key, s.prompt.fingerprint)]
		}
		const option = n.match(/^(?:option|number|choice)\s+(\w+)$/)
		const key = option && (WORD_NUMBERS[option[1]] || option[1])
		if (key && s.prompt.options.some((o) => o.key === key)) return [`Option ${key}`, () => answer(s.key, key, s.prompt.fingerprint)]
	}

	// List-level instant approve when 1 session needs you
	if (where === 'list' && /^(approve|approve it|yes)$/.test(n)) {
		const needs = ordered(allSessions()).filter(isNeeds)
		if (needs.length === 1) {
			const t = needs[0]
			const permission = permissionOptions(t.prompt)
			if (permission) return [`Allowing ${label(t)}…`, () => answer(t.key, permission.allow.key, t.prompt.fingerprint)]
		}
		if (needs.length) return [`Opening ${label(needs[0])}`, () => go('pane', needs[0].key)]
	}

	// Pane interrupt, mode, slash shortcuts
	if (where === 'pane' && /^(stop|cancel|interrupt|escape|halt)$/.test(n)) return ['Interrupted', () => pressKey('esc')]
	if (where === 'pane' && /^(compact|compact chat|slash compact)$/.test(n)) return ['Compacting…', () => sendReply('/compact')]
	if (where === 'pane' && /^(clear|clear chat|slash clear)$/.test(n)) return ['Clearing…', () => sendReply('/clear')]
	if (where === 'pane' && /^(terminal|show terminal|terminal view)$/.test(n)) {
		return ['Terminal view', () => { settings.mode = 'terminal'; saveSettings(); S.termText = null; renderPane(); tick() }]
	}
	if (where === 'pane' && /^(chat|show chat|chat view)$/.test(n)) {
		return ['Chat view', () => { settings.mode = 'chat'; saveSettings(); renderPane(); tick() }]
	}

	// Cancel queued model switch
	if (where === 'pane' && /^(cancel switch|keep current model)$/.test(n)) return ['Cancelled queued switch', cancelPendingSwitch]

	// Hand off current session to another machine ("hand off to laptop", "hand off to server", "hand off")
	if (where === 'pane' && s) {
		const ho = n.match(/^(?:hand ?off|move|transfer)(?:\s+(?:this\s+)?(?:session\s+)?to\s+(.+))?$/)
		if (ho) {
			const target = ho[1] ? findNodeBySpoken(ho[1]) : null
			return [target ? `Hand off → ${NodeManager.displayName(target)}` : 'Hand off session', () => openHandoffSheet(s, target?.id || null)]
		}
	}

	// Combined Model + Effort (Claude: fable/opus/sonnet/haiku; agy: neon/carbon/hydrogen)
	const EFFORT_RE = '(low|medium|med|high|x ?high|ex ?high|extra high|max|maximum)'
	if (where === 'pane' && s?.harness === 'agy') {
		const agyCombo = n.match(new RegExp(`^(?:(?:use|set model to|model|switch to)\\s+)?(neon|carbon|hydrogen)\\s+(?:at\\s+|with\\s+)?${EFFORT_RE}(?:\\s+effort)?$`))
		if (agyCombo) {
			const eff = normalizeEffortWord(agyCombo[2])
			const cat = harnessCatalog(s.nodeId, 'agy')
			const res = eff ? resolveCatalogSelection(cat, agyCombo[1], eff) : null
			if (res?.modelId) return [`Switching → ${res.label} · ${res.effort}`, () => switchModel({ model: res.modelId, effort: res.effort })]
		}
		const agyModel = n.match(/^(?:use|set model to|model|switch to)\s+(neon|carbon|hydrogen|orchestrator)$/)
		if (agyModel) {
			const cat = harnessCatalog(s.nodeId, 'agy')
			const res = resolveCatalogSelection(cat, agyModel[1] === 'orchestrator' ? 'gemini-pro-orchestrator-neon' : agyModel[1], s.effort || 'high')
			if (res?.modelId) return [`Model: ${res.label}`, () => switchModel({ model: res.modelId })]
		}
	}
	const combo = where === 'pane' && n.match(new RegExp(`^(?:(?:use|set model to|model|switch to)\\s+)?(fable|opus|sonnet|haiku)\\s+(?:at\\s+|with\\s+)?${EFFORT_RE}(?:\\s+effort)?$`))
	if (combo) {
		const eff = normalizeEffortWord(combo[2])
		if (eff) return [`Switching → ${combo[1]} · ${eff}`, () => switchModel({ model: combo[1], effort: eff })]
	}

	// Model only
	const model = where === 'pane' && n.match(/^(?:use|set model to|model|switch to)\s+(fable|opus|sonnet|haiku)$/)
	if (model) return [`Model: ${model[1]}`, () => switchModel({ model: model[1] })]

	// Effort only ("effort high", "set effort to xhigh", "max effort", "extra high effort")
	const effortA = where === 'pane' && n.match(new RegExp(`^(?:set\\s+)?effort(?:\\s+to)?\\s+${EFFORT_RE}$`))
	const effortB = where === 'pane' && n.match(new RegExp(`^${EFFORT_RE}\\s+effort$`))
	const effortRaw = effortA?.[1] || effortB?.[1]
	if (effortRaw) {
		const eff = normalizeEffortWord(effortRaw)
		if (eff) return [`Effort: ${eff}`, () => switchModel({ effort: eff })]
	}

	// Navigation
	if (/^(next|next one|next session)$/.test(n)) return ['Next session', openNext]
	if (/^(previous|prev|previous session)$/.test(n)) return ['Previous session', () => switchBy(-1)]
	if (/^(back|go back|home|sessions|show all)$/.test(n)) return ['Sessions', () => go('list')]
	if (/^(all machines|show all machines)$/.test(n)) {
		return ['All machines', () => { S.nodeFilter = 'all'; selectLaunchNode(null); go('list'); render() }]
	}

	// Spawn on specific machine from list ("on server check disk usage", "start on sandbox fix tests")
	if (where === 'list') {
		const spawnOn = text.trim().match(/^(?:(?:start|run|new session)\s+)?on\s+([a-z0-9_-]+)\s+(.+)$/i)
		if (spawnOn) {
			const node = findNodeBySpoken(spawnOn[1])
			const prompt = spawnOn[2].trim()
			if (node && prompt) {
				return [`Starting on ${NodeManager.displayName(node)}`, () => startSession({ prompt }, node.id).catch((err) => toast(err.message))]
			}
		}
	}

	// Switch / filter machine or open session
	const open = n.match(/^(?:switch to|open|go to|show|machine)\s+(.+)$/)
	if (open) {
		const node = findNodeBySpoken(open[1])
		if (node && (n.startsWith('machine ') || where === 'list' || !findSession(open[1]))) {
			return [
				`Machine: ${NodeManager.displayName(node)}`,
				() => {
					S.nodeFilter = node.id
					selectLaunchNode(node.id)
					if (S.view !== 'list') go('list')
					render()
				},
			]
		}
		const target = findSession(open[1])
		if (target) return [`Opened ${label(target)}`, () => go('pane', target.key)]
	}
	return null
}

function findSession(query) {
	const words = query.split(/[\s-]+/).filter(Boolean)
	let best = null
	for (const s of allSessions()) {
		if (s.session === words.join('-')) return s
		const hay = [s.session, s.title, s.project, s.nodeName].join(' ').toLowerCase().replace(/-/g, ' ')
		const score = words.filter((w) => hay.includes(w)).length / words.length
		if (score >= 0.5 && (!best || score > best.score)) best = { s, score }
	}
	return best?.s || null
}

function afterSpeech(ctx, spoken, before) {
	const { target } = ctx
	const where = target.id === 'text' ? 'pane' : 'list'
	const isFormTextarea = target.id === 'new-prompt' || target.id === 'handoff-prompt'
	if (where === 'pane' && ctx.promptFingerprint !== byKey(ctx.paneKey)?.prompt?.fingerprint) {
		target.focus()
		return toast('The pending question changed. Voice saved as a draft.')
	}
	const command = isFormTextarea ? null : voiceCommand(spoken, where)
	if (command) {
		target.value = before
		if (target.id === 'text') {
			autoGrow(target)
			if (S.pane) saveTextDraft('text', before, S.pane, activeDraftIdentity)
			renderSubmission('text')
		} else if (target.id === 'ask-input') {
			saveTextDraft(target.id, before)
			renderPictures(target.id)
		}
		navigator.vibrate?.([20, 30, 20])
		toast(command[0])
		return command[1]()
	}
	if (!settings.autoSend || isFormTextarea || pictureDrafts.has(pictureKey(target.id))) return target.focus()
	const send = () => {
		if (!voiceContextMatches(ctx) || pictureDrafts.has(pictureKey(target.id))) return
		if (where === 'pane') {
			if (ctx.promptFingerprint !== byKey(ctx.paneKey)?.prompt?.fingerprint) return toast('The pending question changed. Voice saved as a draft.')
			return sendReply()
		}
		return $('ask').requestSubmit()
	}
	startCountdown(send, where === 'pane' ? 'Sending' : 'Starting', where)
}

function activeSendbar(where) {
	return $(where === 'pane' ? 'pane-sendbar' : 'list-sendbar')
}

function startCountdown(action, verb, where = S.view === 'pane' ? 'pane' : 'list') {
	cancelCountdown()
	const bar = activeSendbar(where)
	if (!bar) return action()
	let left = 2
	bar.querySelector('.sendbar-text').textContent = `${verb} in ${left} s`
	bar.classList.remove('hidden')
	startCountdown.action = action
	startCountdown.bar = bar
	startCountdown.timer = setInterval(() => {
		left -= 1
		if (left > 0) return (bar.querySelector('.sendbar-text').textContent = `${verb} in ${left} s`)
		const run = startCountdown.action
		cancelCountdown()
		run()
	}, 1000)
}
function cancelCountdown() {
	clearInterval(startCountdown.timer)
	startCountdown.action = null
	for (const id of ['pane-sendbar', 'list-sendbar']) $(id)?.classList.add('hidden')
}

// ---------- push notifications (synced across authed nodes)

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function pushSubscription() {
	if (!pushSupported) return null
	const reg = await navigator.serviceWorker.getRegistration()
	return reg ? reg.pushManager.getSubscription() : null
}

async function enablePush() {
	if ((await Notification.requestPermission()) !== 'granted') return toast('Notifications are blocked. Allow them: Chrome → ⋮ → Settings → Site settings → Notifications.')
	const reg = await navigator.serviceWorker.ready
	const { publicKey } = await api('push/key', undefined, 'primary')
	const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) })
	const json = subscription.toJSON()
	await Promise.allSettled(NodeManager.authed().map((n) => api('push/subscribe', { subscription: json, nodeId: n.id }, n.id)))
	toast('Notifications are on for this device.')
}

async function disablePush() {
	const subscription = await pushSubscription()
	if (subscription) {
		await Promise.allSettled(NodeManager.authed().map((n) => api('push/unsubscribe', { endpoint: subscription.endpoint }, n.id)))
		await subscription.unsubscribe()
	}
	toast('Notifications are off for this device.')
}

// The server drops a subscription that its push service refuses; send ours again on each start.
async function resyncPush(nodes = NodeManager.authed()) {
	const subscription = await pushSubscription().catch(() => null)
	if (!subscription) return
	const json = subscription.toJSON()
	await Promise.allSettled(nodes.map((n) => api('push/subscribe', { subscription: json, nodeId: n.id }, n.id)))
}

if ('serviceWorker' in navigator) {
	navigator.serviceWorker.register('sw.js').catch(() => {})
	navigator.serviceWorker.addEventListener('message', (e) => {
		if (e.data?.open && e.data.nodeId) go('pane', e.data.nodeId + ':' + e.data.open)
	})
}

let installPrompt = null
window.addEventListener('beforeinstallprompt', (e) => {
	e.preventDefault()
	installPrompt = e
	if (S.view === 'settings') renderSettings()
})

// ---------- settings & multi-machine management

function openVoiceioSheet() {
	const vio = NodeManager.get('primary').state?.voiceio || {}
	$('voiceio-url').value = vio.url || ''
	$('voiceio-token').value = ''
	$('voiceio-token').placeholder = vio.hasToken ? 'Token saved (leave blank to keep)' : 'Optional Bearer token'
	const st = $('voiceio-test-status')
	st.className = 'voiceio-status mono hidden'
	st.textContent = ''
	$('sheet-voiceio').classList.remove('hidden')
	if (isFinePointer()) setTimeout(() => $('voiceio-url')?.focus(), 40)
}

$('voiceio-test-btn').addEventListener('click', async () => {
	const st = $('voiceio-test-status')
	const url = normalizeUrl($('voiceio-url').value)
	const tokenVal = $('voiceio-token').value.trim()
	st.className = 'voiceio-status mono'
	st.textContent = 'Testing connection…'
	try {
		const payload = { ...(url ? { url } : {}), ...(tokenVal ? { token: tokenVal } : {}) }
		const res = await api('voiceio/test', payload, 'primary')
		if (res.ok) {
			const detail = [res.model, res.device].filter(Boolean).join(' · ') || 'ready'
			st.className = 'voiceio-status mono ok'
			st.textContent = `Connected · ${detail}`
			S.voiceioStatus = `Connected · ${detail}`
		} else {
			st.className = 'voiceio-status mono err'
			st.textContent = `voiceio offline — will use Whisper fallback (${res.error || 'unreachable'})`
		}
	} catch (error) {
		st.className = 'voiceio-status mono err'
		st.textContent = error.message
	}
})

$('voiceio-clear-btn').addEventListener('click', async () => {
	try {
		await api('prefs', { voiceio: null }, 'primary')
		await Promise.allSettled(NodeManager.authed().filter((n) => !n.primary).map((n) => api('prefs', { voiceio: null }, n.id)))
		S.voiceioStatus = null
		$('sheet-voiceio').classList.add('hidden')
		toast('Cleared voiceio server — using local Whisper')
		await refreshAllStates()
		renderSettings()
	} catch (error) {
		toast(error.message)
	}
})

$('voiceio-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const url = normalizeUrl($('voiceio-url').value)
	const tokenInput = $('voiceio-token').value
	const payload = url ? { voiceio: { url, ...(tokenInput !== '' ? { token: tokenInput.trim() } : {}) } } : { voiceio: null }
	try {
		await api('prefs', payload, 'primary')
		await Promise.allSettled(NodeManager.authed().filter((n) => !n.primary).map((n) => api('prefs', payload, n.id)))
		S.voiceioStatus = null
		$('sheet-voiceio').classList.add('hidden')
		toast(url ? 'Saved voiceio server' : 'Cleared voiceio server')
		await refreshAllStates()
		renderSettings()
	} catch (error) {
		toast(error.message)
	}
})

function openNodeSheet(existing = null) {
	$('node-sheet-title').textContent = existing ? `Log in · ${NodeManager.displayName(existing)}` : 'Add machine'
	$('node-edit-id').value = existing?.id || ''
	$('node-label').value = existing?.label || ''
	$('node-url').value = existing?.url || ''
	$('node-passcode').value = ''
	$('node-submit').textContent = existing ? 'Log in' : 'Connect'
	$('sheet-node').classList.remove('hidden')
	setTimeout(() => (existing ? $('node-passcode') : $('node-label')).focus(), 50)
}

$('node-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const editId = $('node-edit-id').value || null
	const lbl = $('node-label').value.trim()
	const url = normalizeUrl($('node-url').value)
	const passcode = $('node-passcode').value
	if (!lbl || !url || !passcode) return
	try {
		const res = await fetch(`${url}/api/login`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-board': '1' },
			credentials: 'omit',
			body: JSON.stringify({ passcode }),
		})
		const data = await res.json().catch(() => ({ error: 'Board did not respond cleanly.' }))
		if (!res.ok) throw new Error(data.error || `Login failed (${res.status})`)
		if (!data.token) throw new Error('Server did not return a Bearer token. Upgrade that machine to v5.')
		const node = NodeManager.upsertSecondary({
			id: editId,
			label: lbl,
			role: data.node?.role || 'dev',
			url,
			token: data.token,
		})
		NodeManager.pushPeersToPrimary()
		$('sheet-node').classList.add('hidden')
		$('node-form').reset()
		toast(`Connected ${NodeManager.displayName(node)}`)
		await NodeManager.refreshState(node)
		await NodeManager.refreshJobs(node)
		NodeManager.connectSSE(node)
		resyncPush()
		renderSettings()
	} catch (error) {
		toast(error.message)
	}
})

async function renderSettings() {
	const primary = NodeManager.get('primary')
	const subscription = await pushSubscription().catch(() => null)
	const permission = pushSupported ? Notification.permission : 'unsupported'
	const pushText = !pushSupported ? 'Not supported in this browser' : permission === 'denied' ? 'Blocked in Chrome settings' : subscription ? 'On for this device' : 'Off for this device'
	const notify = primary.state?.notify || { needsYou: true, done: true }
	const standalone = matchMedia('(display-mode: standalone)').matches
	const toggle = (id, title, hint, on) => `<div class="setting"><div class="txt">${title}<small>${hint}</small></div><label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></label></div>`
	$('settings-body').innerHTML = `
		<div class="section"><h2 class="label">Appearance</h2></div>
		<div class="segments wide" role="group" aria-label="Appearance">
			${Object.entries(THEMES).map(([key, label]) => `<button type="button" data-theme-choice="${key}" class="${settings.theme === key ? 'on' : ''}" aria-pressed="${settings.theme === key}">${label}</button>`).join('')}
		</div>
		<div class="section"><h2 class="label">Machines</h2></div>
		<div id="machines"></div>
		<div class="actions" style="margin-top:0;margin-bottom:16px"><button type="button" class="btn wide" id="add-machine">+ Add machine</button></div>
		<div id="quotas-wrap"></div>
		<div class="section"><h2 class="label">Notifications</h2></div>
		<div class="group">
			<div class="setting"><div class="txt">This device<small>${pushText}${primary.state ? ` · ${primary.state.pushDevices} device${primary.state.pushDevices === 1 ? '' : 's'} on primary` : ''}</small></div>
				${pushSupported && permission !== 'denied' ? `<button class="btn small ${subscription ? '' : 'primary'}" id="push-toggle">${subscription ? 'Turn off' : 'Turn on'}</button>` : ''}</div>
			${subscription ? '<div class="setting"><div class="txt">Test<small>Sends one notification to every device that is on.</small></div><button class="btn small" id="push-test">Send a test</button></div>' : ''}
			${toggle('notify-needs', 'When a session needs you', 'A question or a permission prompt. Open the session to review choices. Simple confirmations on the primary machine can be answered directly.', notify.needsYou)}
			${toggle('notify-done', 'When a long task finishes', 'After 20 seconds or more of work.', notify.done)}
		</div>
		<div class="section"><h2 class="label">Voice</h2></div>
		<div class="group">
			<div class="setting"><div class="txt">voiceio server<small>${primary.state?.voiceio?.url ? `${esc(primary.state.voiceio.url)}${primary.state.voiceio.hasToken ? ' · token set' : ''}${primary.state.voiceio.fromEnv ? ' · env' : ''}` : 'Not configured — using local Whisper on each machine.'}${S.voiceioStatus ? `<br><b>${esc(S.voiceioStatus)}</b>` : ''}</small></div>
				<div style="display:flex;gap:6px;flex:none">${primary.state?.voiceio?.url ? '<button type="button" class="btn small" id="voiceio-quick-test">Test</button>' : ''}<button type="button" class="btn small" id="voiceio-configure">${primary.state?.voiceio?.url ? 'Edit' : 'Set up'}</button></div></div>
			<div class="setting"><div class="txt">Fallback engine<small>Local Whisper on each machine when voiceio is offline or unset. Tap mic for hands-free, or hold to talk.</small></div></div>
			${toggle('voice-autosend', 'Send after speaking', 'Sends 2 seconds after you stop, unless you tap Edit.', settings.autoSend)}
			<div class="setting"><div class="txt">Language<small>A fixed language is faster and more accurate than detection.</small></div><select id="voice-lang">${LANGS.map(([v, t]) => `<option value="${v}" ${settings.lang === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
			<div class="setting"><div class="txt">Commands<small>“yes” / “no” / “option two”, “stop”, “use opus high”, “fable max”, “set effort to xhigh”, “compact”, “clear”, “terminal” / “chat”, “next” / “previous” / “back”, “open &lt;name&gt;”, “show server”, “on server &lt;prompt&gt;”.</small></div></div>
		</div>
		<div class="section"><h2 class="label">App</h2></div>
		<div class="group">
			<div class="setting"><div class="txt">Install<small>${standalone ? 'Installed: you are using the app.' : 'Opens full screen from your home screen. Chrome → ⋮ → Add to Home screen.'}</small></div>${installPrompt && !standalone ? '<button class="btn small primary" id="install">Install</button>' : ''}</div>
		</div>
		<div class="actions"><button class="btn wide" id="logout">Log out of primary</button></div>`
	delete S.html.machines
	delete S.html.quotas
	renderMachines()
	renderQuotas()
}

function renderQuotas() {
	const el = $('quotas-wrap')
	if (!el) return
	const nodesWithUsage = NodeManager.all().filter((n) => n.state?.harnesses?.agy?.usage?.groups?.length)
	if (!nodesWithUsage.length) return setHtml('quotas', el, '')
	const cards = nodesWithUsage
		.map((node) => {
			const usage = node.state.harnesses.agy.usage
			const groupsHtml = usage.groups
				.map((g) => {
					const rows = (g.buckets || [])
						.map((b) => {
							const winLabel = b.window === '5h' ? '5-hour' : b.window === 'weekly' ? 'Weekly' : b.name || b.id
							const pct = b.remainingFraction != null ? Math.round(b.remainingFraction * 100) : null
							const reset = b.resetTime ? formatResetIn(b.resetTime) : ''
							let badge = ''
							if (b.disabled) badge = '<span class="quota-badge disabled">Disabled</span>'
							else if (pct === 0) badge = '<span class="quota-badge exhausted">Exhausted</span>'
							const barPct = b.disabled || pct == null ? 0 : pct
							const barCls = barPct <= 0 ? 'hot' : barPct < 25 ? 'warn' : 'ok'
							const right = b.disabled ? badge : `${pct != null ? `${pct}%` : '—'}${reset ? ` · ${reset}` : ''}${badge ? ` ${badge}` : ''}`
							return `<div class="quota-row">
								<div class="quota-row-head"><span>${esc(winLabel)}</span><span style="color:var(--muted)">${right}</span></div>
								<div class="bar"><i class="${barCls}" style="width:${barPct}%"></i></div>
							</div>`
						})
						.join('')
					return `<div class="setting"><div class="txt">
						<div class="quota-group-head"><b>${esc(g.name)}</b>${NodeManager.multi() ? `<span class="node-tag">${esc(NodeManager.displayName(node))}</span>` : ''}</div>
						${rows}
					</div></div>`
				})
				.join('')
			return `<div class="group">${groupsHtml}</div>`
		})
		.join('')
	setHtml(
		'quotas',
		el,
		`<div class="section"><h2 class="label">Quotas · Antigravity</h2><button type="button" class="btn small" id="quotas-refresh" style="margin-left:auto">Refresh</button></div>${cards}`,
	)
}

function renderMachines() {
	const el = $('machines')
	if (!el) return
	const bar = (name, used, total, text) => {
		const pct = total ? Math.round((used / total) * 100) : 0
		return `<div class="setting"><div class="txt">${name} <span class="mono">${text}</span><div class="bar"><i class="${pct > 85 ? 'hot' : ''}" style="width:${pct}%"></i></div></div></div>`
	}
	const gb = (b) => (b / 1024 ** 3).toFixed(1)
	const statusText = { online: 'Online', auth: 'Needs login', offline: 'Offline', connecting: 'Connecting…' }
	const html = NodeManager.all()
		.map((node) => {
			const h = node.state?.health
			const nSessions = node.state?.sessions?.length ?? 0
			const codex = node.state?.harnesses?.codex
			const codexLabel = codex?.installed ? (codex.signedIn ? 'Codex · ChatGPT subscription' : 'Codex · run codex login on this machine') : ''
			const sub = h
				? `${esc(h.host)} · Up ${Math.floor(h.uptime / 86400)} d ${Math.floor((h.uptime % 86400) / 3600)} h · ${nSessions} terminals`
				: node.primary
					? 'This origin'
					: esc(node.url)
			const actions = node.primary
				? (node.status === 'auth' ? '<button type="button" class="btn small primary" data-primary-login>Log in</button>' : '')
				: `<div class="machine-actions">
						<button type="button" class="btn small ${node.status === 'auth' ? 'primary' : ''}" data-node-reauth="${esc(node.id)}">${node.status === 'auth' ? 'Log in' : 'Re-auth'}</button>
						<button type="button" class="btn small" data-node-test="${esc(node.id)}">Test</button>
						<button type="button" class="btn small danger" data-node-remove="${esc(node.id)}">Remove</button>
					</div>`
			const bars = h
				? `${bar('CPU', Math.min(h.load, h.cpus), h.cpus, `load ${h.load.toFixed(1)} of ${h.cpus}`)}
				   ${bar('RAM', h.memUsed, h.memTotal, `${gb(h.memUsed)} of ${gb(h.memTotal)} GB`)}
				   ${bar('Disk', h.diskUsed, h.diskTotal, `${gb(h.diskUsed)} of ${gb(h.diskTotal)} GB`)}`
				: ''
			return `<div class="group">
				<div class="setting"><div class="txt">
					<div class="machine-head">
						<span class="ndot ${node.status}"></span>
						<b>${esc(NodeManager.displayName(node))}</b>
						<span class="role-tag">${esc(node.state?.node?.role || node.role || 'dev')}</span>
						<span class="mono" style="margin-left:auto;font-size:11px;color:var(--muted)">${statusText[node.status] || node.status}${node.sseConnected ? ' · SSE' : ''}</span>
					</div>
					<small>${sub}${!node.primary && h ? ` · ${esc(node.url)}` : ''}</small>
					${codexLabel ? `<small>${codexLabel}</small>` : ''}
					${actions}
				</div></div>
				${bars}
			</div>`
		})
		.join('')
	setHtml('machines', el, html)
}

$('settings-body').addEventListener('click', async (e) => {
	const btn = e.target.closest('button')
	if (!btn) return
	const id = btn.id
	try {
		if (btn.dataset.themeChoice) {
			settings.theme = btn.dataset.themeChoice
			applyTheme(settings.theme)
			saveSettings()
			for (const option of btn.parentElement.children) {
				option.classList.toggle('on', option === btn)
				option.setAttribute('aria-pressed', option === btn)
			}
			return
		}
		if (id === 'add-machine') return openNodeSheet(null)
		if (id === 'quotas-refresh') {
			const agyNodes = NodeManager.online().filter((n) => n.state?.harnesses?.agy?.installed)
			await Promise.allSettled(
				agyNodes.map(async (n) => {
					const res = await api('usage?refresh=1', undefined, n.id)
					if (res?.agy && n.state?.harnesses?.agy) n.state.harnesses.agy.usage = res.agy
				}),
			)
			delete S.html.quotas
			renderQuotas()
			toast('Quotas refreshed')
			return
		}
		if (btn.dataset.primaryLogin !== undefined) return showLogin()
		if (btn.dataset.nodeReauth) return openNodeSheet(NodeManager.get(btn.dataset.nodeReauth))
		if (btn.dataset.nodeTest) {
			const node = NodeManager.get(btn.dataset.nodeTest)
			const ok = await NodeManager.refreshState(node)
			toast(ok ? `${NodeManager.displayName(node)} is online.` : `${NodeManager.displayName(node)}: ${node.status === 'auth' ? 'needs login' : 'unreachable'}.`)
			return renderMachines()
		}
		if (btn.dataset.nodeRemove) {
			const node = NodeManager.get(btn.dataset.nodeRemove)
			const ok = await openConfirm({
				title: `Remove ${NodeManager.displayName(node)}?`,
				message: 'This only removes the saved machine from this browser. The remote board keeps running.',
				okLabel: 'Remove',
				danger: true,
			})
			if (!ok) return
			NodeManager.remove(node.id)
			NodeManager.pushPeersToPrimary()
			toast(`Removed ${NodeManager.displayName(node)}`)
			render()
			return renderSettings()
		}
		if (id === 'voiceio-configure') return openVoiceioSheet()
		if (id === 'voiceio-quick-test') {
			S.voiceioStatus = 'Testing…'
			renderSettings()
			const res = await api('voiceio/test', {}, 'primary')
			S.voiceioStatus = res.ok ? `Connected · ${[res.model, res.device].filter(Boolean).join(' · ') || 'ready'}` : `voiceio offline — will use Whisper fallback (${res.error || 'unreachable'})`
			toast(S.voiceioStatus)
			return renderSettings()
		}
		if (id === 'push-toggle') (await pushSubscription()) ? await disablePush() : await enablePush()
		if (id === 'push-test') {
			const { sent } = await api('push/test', {}, 'primary')
			toast(sent ? `Sent to ${sent} device${sent === 1 ? '' : 's'}.` : 'No device took it. Turn notifications off and on again.')
		}
		if (id === 'install' && installPrompt) {
			installPrompt.prompt()
			installPrompt = null
		}
		if (id === 'logout') {
			readingHistory.clear()
			saveHistory()
			try { localStorage.setItem('board-signed-out', '1') } catch {}
			S.drafts.clear()
			savedTextDrafts.clear()
			for (const id of ['text', 'ask-input', 'new-prompt']) $(id).value = ''
			persistTextDrafts()
			await api('logout', {}, 'primary').catch(() => {})
			return showLogin()
		}
		if (id) {
			await refreshAllStates()
			renderSettings()
		}
	} catch (error) {
		toast(error.message)
	}
})

$('settings-body').addEventListener('change', async (e) => {
	const t = e.target
	if (t.id === 'voice-autosend') settings.autoSend = t.checked
	if (t.id === 'voice-lang') settings.lang = t.value
	saveSettings()
	if (t.id === 'notify-needs' || t.id === 'notify-done') {
		const payload = { notify: { needsYou: $('notify-needs').checked, done: $('notify-done').checked } }
		await Promise.allSettled(NodeManager.authed().map((n) => api('prefs', payload, n.id)))
		await refreshAllStates()
	}
})

// ---------- login and start

function showLogin() {
	$('connecting').classList.add('hidden')
	for (const sheet of document.querySelectorAll('.sheet:not(.hidden)')) closeSheet(sheet)
	pictureDrafts.clear()
	for (const id of ['text', 'ask-input', 'new-prompt']) renderPictures(id)
	S.authed = false
	NodeManager.stopAllSSE()
	app.classList.add('hidden')
	$('login').classList.remove('hidden')
	setTimeout(() => $('passcode').focus(), 50)
}

$('login-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	try {
		await api('login', { passcode: $('passcode').value }, 'primary')
		$('passcode').value = ''
		start(true)
	} catch (error) {
		toast(error.message)
	}
})

function start(afterLogin = false) {
	try {
		if (afterLogin) localStorage.removeItem('board-signed-out')
		else if (localStorage.getItem('board-signed-out')) return showLogin()
	} catch {}
	const primary = NodeManager.get('primary')
	primary.status = 'connecting'
	S.authed = true
	$('login').classList.add('hidden')
	$('connecting').classList.remove('hidden')
	NodeManager.connectAllSSE()
	route()
	void NodeManager.refreshState(primary)
}

start()
