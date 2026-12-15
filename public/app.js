// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// ai-whisperer v5 front end: multi-machine, SSE realtime, jobs, PR badges, zero build step.
const $ = (id) => document.getElementById(id)
const app = $('app')

const ICON = {
	term: '<svg viewBox="0 0 24 24"><path d="M4 17l6-5-6-5M12 19h8"/></svg>',
	branch: '<svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 5-12 3-12 7"/></svg>',
	star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z"/></svg>',
	chevron: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
}
const STATE_LABEL = { 'needs-you': 'Needs you', working: 'Working', done: 'Done', running: 'Running', shell: 'Shell' }
const ORDER = { 'needs-you': 0, working: 1, done: 2, running: 3, shell: 4 }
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
	group: 'status',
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
const settings = loadSettings()

// ---------- settings & helpers

function loadSettings() {
	const defaults = { autoSend: false, lang: 'en', keys: false, mode: 'chat' }
	let saved = {}
	try {
		saved = JSON.parse(localStorage.getItem('board-settings') || '{}')
	} catch {}
	const merged = { ...defaults, ...saved }
	if (!LANGS.some(([value]) => value === merged.lang)) merged.lang = 'en'
	return merged
}
function saveSettings() {
	try {
		localStorage.setItem('board-settings', JSON.stringify(settings))
	} catch {}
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
const firstLine = (text) => (text || '').split('\n').find((line) => line.trim()) || ''
const short = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text)
const isNeeds = (s) => s.status === 'needs-you' && !s.snoozedUntil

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

function ordered(list) {
	return [...list].sort((a, b) => (isNeeds(b) - isNeeds(a)) || (b.pinned - a.pinned) || ORDER[a.status] - ORDER[b.status] || b.changedAt - a.changedAt)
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
	sheet.classList.add('hidden')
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
		return this.nodes.get(id || 'primary') || this.nodes.get('primary')
	},

	all() {
		return [...this.nodes.values()]
	},

	online() {
		return this.all().filter((n) => n.status === 'online' && n.state)
	},

	authed() {
		return this.all().filter((n) => (n.primary && S.authed) || (!n.primary && n.token && n.status !== 'auth'))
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
		this.save()
	},

	// Merge non-secret peer bookmarks from primary's prefs.json so every new browser/device sees all machines automatically.
	syncFromServerPeers(peers) {
		if (!Array.isArray(peers) || !peers.length) return false
		let changed = false
		const byUrl = new Map([...this.nodes.values()].filter((n) => !n.primary).map((n) => [normalizeUrl(n.url), n]))
		for (const p of peers) {
			const url = normalizeUrl(p?.url)
			if (!url || url === normalizeUrl(location.origin)) continue
			const existing = byUrl.get(url)
			if (existing) {
				if (p.label && existing.label !== p.label) { existing.label = p.label; changed = true }
				if (p.role && !existing.state && existing.role !== p.role) { existing.role = p.role; changed = true }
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
			byUrl.set(url, this.nodes.get(id))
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
		const node = this.get(nodeId)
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
			credentials: node.primary ? 'same-origin' : 'omit',
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
		}
		let res
		try {
			res = await fetch(this.apiUrl(node, apiPath), init)
		} catch {
			if (!node.primary) node.status = 'offline'
			throw new Error(`${this.displayName(node)} did not answer. Check that the board is running.`)
		}
		const data = await res.json().catch(() => ({ error: `${this.displayName(node)} returned an invalid response.` }))
		if (res.status === 401 && apiPath !== 'login') {
			if (node.primary) showLogin()
			else {
				node.status = 'auth'
				this.stopSSE(node)
				render()
			}
			throw new Error(data.error || 'Log in first.')
		}
		if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.')
		return data
	},

	applyState(node, state) {
		node.state = state
		node.lastOk = Date.now()
		node.status = 'online'
		if (state?.node?.role) node.role = state.node.role
		if (node.primary && state?.node?.name) node.label = state.node.name
		if (node.primary && Array.isArray(state?.peers)) this.syncFromServerPeers(state.peers)
		alertNewNeeds()
		render()
		syncBadgeAndNotifications()
	},

	async refreshState(node) {
		if (!node.primary && !node.token) {
			node.status = 'auth'
			return false
		}
		try {
			const data = await this.call(node.id, 'state')
			this.applyState(node, data)
			return true
		} catch {
			if (node.primary && S.authed) node.status = 'offline'
			else if (!node.primary && node.status !== 'auth') node.status = 'offline'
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
		if (!S.authed || document.hidden) return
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
			try {
				const res = await fetch(this.apiUrl(node, 'events'), {
					headers,
					cache: 'no-store',
					credentials: node.primary ? 'same-origin' : 'omit',
					signal: ac.signal,
				})
				if (res.status === 401) {
					if (node.primary) showLogin()
					else {
						node.status = 'auth'
						render()
					}
					return
				}
				if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
				node.sseConnected = true
				node.sseRetry = 2000
				const reader = res.body.getReader()
				const decoder = new TextDecoder()
				let buf = ''
				while (true) {
					const { done, value } = await reader.read()
					if (done) break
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
								this.applyState(node, JSON.parse(dataLines.join('\n')))
							} catch {}
						}
					}
				}
				throw new Error('SSE stream ended')
			} catch {
				if (ac.signal.aborted) return
				node.sseConnected = false
				if (Date.now() - node.lastOk > 10_000 && node.status !== 'auth') {
					node.status = 'offline'
					render()
				}
				const delay = node.sseRetry
				node.sseRetry = Math.min(15_000, Math.round(node.sseRetry * 1.6))
				node.sseTimer = setTimeout(() => this.connectSSE(node), delay)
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
	const prevPane = S.pane
	const hash = location.hash
	if (hash.startsWith('#p=')) {
		S.view = 'pane'
		const parsed = parsePaneKey(decodeURIComponent(hash.slice(3)))
		const key = parsed?.key || null
		if (key !== S.pane) {
			if (prevPane) S.drafts.set(prevPane, $('text').value)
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
			$('text').value = S.drafts.get(key) || ''
			autoGrow($('text'))
		}
	} else {
		if (prevPane) S.drafts.set(prevPane, $('text').value)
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

async function tick() {
	clearTimeout(S.timer)
	if (S.authed && !document.hidden) {
		const polls = NodeManager.all()
			.filter((n) => !n.sseConnected && n.status !== 'auth')
			.map((n) => NodeManager.refreshState(n))
		if (polls.length) await Promise.allSettled(polls)
		if (S.view === 'pane') await refreshPane()
		if (S.view === 'jobs' || Date.now() - S.lastJobsFetch > 30_000) await refreshAllJobs()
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
			const match = sessions.find((s) => s.paneId === n.data?.pane && (!n.data?.node || s.nodeName === n.data.node))
			if (n.data?.kind === 'needs-you' && (!match || match.prompt?.fingerprint !== n.data.fingerprint)) n.close()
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

function render() {
	const primary = NodeManager.get('primary')
	if (!primary.state) return
	const sessions = allSessions()
	const needs = sessions.filter(isNeeds)
	document.title = needs.length ? `(${needs.length}) AI Whisperer` : "AI Whisperer"
	for (const el of document.querySelectorAll('[data-needs]')) el.textContent = needs.length || ''
	renderJobBadges()

	const anyLive = NodeManager.all().some((n) => n.status === 'online' && Date.now() - n.lastOk < 20_000)
	const liveEl = $('live')
	liveEl.classList.toggle('off', !anyLive)
	const anySse = NodeManager.all().some((n) => n.sseConnected)
	liveEl.querySelector('span').textContent = anySse ? 'LIVE' : 'POLL'

	const focusNode = S.nodeFilter !== 'all' ? NodeManager.get(S.nodeFilter) : primary
	const health = focusNode?.state?.health || primary.state.health
	const pct = (used, total) => (total ? Math.round((used / total) * 100) : 0)
	const cpu = Math.min(100, Math.round((health.load / health.cpus) * 100))
	const mem = pct(health.memUsed, health.memTotal)
	const disk = pct(health.diskUsed, health.diskTotal)
	setHtml('stats', $('stats'), [['CPU', cpu], ['RAM', mem], ['DSK', disk]].map(([n, v]) => `<span class="${v > 85 ? 'hot' : ''}">${n} ${v}%</span>`).join(''))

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
	const totalNeeds = sessions.filter(isNeeds).length
	const allPill = `<button class="node-pill ${S.nodeFilter === 'all' ? 'on' : ''}" data-node-filter="all">All${totalNeeds ? `<span class="pill-count">${totalNeeds}</span>` : ''}</button>`
	const pills = nodes.map((n) => {
		const nNeeds = sessions.filter((s) => s.nodeId === n.id && isNeeds(s)).length
		return `<button class="node-pill ${S.nodeFilter === n.id ? 'on' : ''}" data-node-filter="${esc(n.id)}"><span class="ndot ${n.status}"></span>${esc(NodeManager.displayName(n))}${nNeeds ? `<span class="pill-count">${nNeeds}</span>` : ''}</button>`
	})
	setHtml('node-bar', bar, allPill + pills.join(''))
}

function matches(s) {
	if (S.nodeFilter !== 'all' && s.nodeId !== S.nodeFilter) return false
	if (S.filter !== 'all' && s.project !== S.filter) return false
	if (!S.query) return true
	const hay = [s.session, s.title, s.lastPrompt, s.branch, s.project, s.note, s.nodeName, s.pr ? `#${s.pr.number} ${s.pr.title}` : ''].join(' ').toLowerCase()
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

function nodeHasAgy(nodeId) {
	return Boolean(NodeManager.get(nodeId)?.state?.harnesses?.agy?.installed)
}

function activeLaunchHarness(nodeId) {
	if (!nodeHasAgy(nodeId)) return 'claude'
	if (S.launch.harness === 'agy' || S.launch.harness === 'claude') return S.launch.harness
	const st = NodeManager.get(nodeId)?.state
	return st?.lastHarness === 'agy' ? 'agy' : 'claude'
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

function shortModelTag(s) {
	if (!s.model && !s.pendingSwitch) return ''
	if (s.pendingSwitch) {
		const p = s.pendingSwitch
		const cat = harnessCatalog(s.nodeId, s.harness || 'claude')
		const famLabel = p.model ? findFamilyInCatalog(cat, p.model)?.label || p.model : ''
		const txt = [famLabel, p.effort ? EFFORT_SHORT[p.effort] || p.effort : ''].filter(Boolean).join('·')
		return `<span class="model-tag pending">→ ${esc(txt)}</span>`
	}
	const fam = s.harness === 'agy' ? s.model : (s.model || '').split(' ')[0]
	const eff = s.effort && s.effort !== 'default' ? `·${EFFORT_SHORT[s.effort] || s.effort}` : ''
	return `<span class="model-tag">${esc(fam + eff)}</span>`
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

function cardAgentsPreview(s) {
	const running = (s.subagents || []).filter((a) => a.status === 'running')
	if (!running.length) return ''
	const lead = running[0]
	const more = running.length > 1 ? ` +${running.length - 1}` : ''
	const activity = lead.note ? ` · ${lead.note}` : ''
	return `<div class="card-agents"><i></i><span><b>${esc(lead.description)}${more}</b>${esc(activity)}</span></div>`
}

function card(s) {
	const needs = isNeeds(s)
	const what = needs ? s.prompt?.question || s.note : s.title || firstLine(s.lastPrompt) || s.note
	const now = s.status === 'working' ? s.note : s.snoozedUntil ? `snoozed until ${new Date(s.snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''
	const context = needs && s.prompt?.context?.length ? `<div class="prompt-context">${esc(s.prompt.context.slice(-3).join('\n'))}</div>` : ''
	const agentsLine = !needs ? cardAgentsPreview(s) : ''
	const nodeTag = NodeManager.multi() ? `<span class="node-tag">${esc(s.nodeName)}</span>` : ''
	const hTag = harnessBadge(s)
	const aTag = agentBadge(s)
	const mTag = shortModelTag(s)
	const cTag = ctxBadge(s)
	const isActive = S.pane === s.key
	return `<div class="card ${needs ? 'needs-you' : s.status}${isActive ? ' active' : ''}" data-open="${esc(s.key)}" role="button" tabindex="0">
		<div class="tile">${ICON.term}</div>
		<div class="card-main">
			<div class="card-head"><span class="name">${esc(label(s))}</span>${hTag}${nodeTag}${aTag}${prBadge(s.pr)}<span class="state ${s.status}"><i></i>${STATE_LABEL[s.status]}</span></div>
			<div class="what">${esc(what)}</div>${context}${agentsLine}
			<div class="meta">${ICON.branch}<span>${esc(s.project)}${s.branch ? ` · ${esc(s.branch)}` : ''}</span>${mTag}${cTag}${now ? `<span>· ${esc(now)}</span>` : ''}</div>
		</div>
		<div class="side"><span>${ago(s.changedAt)}</span><button class="star ${s.pinned ? 'on' : ''}" data-pin="${esc(s.session)}" data-node="${esc(s.nodeId)}" aria-label="${s.pinned ? 'Unpin' : 'Pin'}">${ICON.star}</button></div>
	</div>`
}

function quickActions(s) {
	const options = (s.prompt?.options || []).slice(0, 3)
	const buttons = options.map((o, i) => {
		const isDanger = o.style === 'danger' || o.key === 'n' || /^(no|reject)\b/i.test(o.label)
		const cls = i === 0 ? 'primary' : isDanger ? 'danger' : ''
		return `<button class="btn small ${cls}" data-answer="${esc(s.key)}" data-key="${esc(o.key)}" data-fp="${esc(s.prompt.fingerprint)}">${esc(o.key)} · ${esc(short(o.label, 22))}</button>`
	})
	buttons.push(`<button class="btn small" data-open="${esc(s.key)}">Open</button>`, `<button class="btn small" data-snooze="${esc(s.session)}" data-node="${esc(s.nodeId)}">Snooze</button>`)
	return `<div class="quick">${buttons.join('')}</div>`
}

function section(title, list, cls = '') {
	if (!list.length) return ''
	return `<div class="section ${cls}"><h2 class="label">${title}</h2><span class="n">${list.length}</span></div>${list.map(card).join('')}`
}

function renderList(all) {
	const scoped = S.nodeFilter === 'all' ? all : all.filter((s) => s.nodeId === S.nodeFilter)
	const visible = ordered(all.filter(matches))
	const needs = visible.filter(isNeeds)
	setHtml('needs', $('needs'), needs.length ? `<div class="section needs"><h2 class="label">Needs you</h2><span class="n">${needs.length}</span></div>${needs.map((s) => card(s) + quickActions(s)).join('')}` : '')

	const projects = [...new Set(scoped.map((s) => s.project))].sort()
	if (S.filter !== 'all' && !projects.includes(S.filter)) S.filter = 'all'
	const chip = (value, text, count, dot) => `<button class="chip ${S.filter === value ? 'on' : ''}" data-filter="${esc(value)}">${dot ? '<span class="dot"></span>' : ''}${esc(text)}${count !== null ? ` <small>${count}</small>` : ''}</button>`
	setHtml('chips', $('chips'), chip('all', 'All', null) + projects.map((p) => chip(p, p, scoped.filter((s) => s.project === p).length, scoped.some((s) => s.project === p && isNeeds(s)))).join(''))

	const rest = visible.filter((s) => !isNeeds(s))
	let html
	const selectedNode = S.nodeFilter !== 'all' ? NodeManager.get(S.nodeFilter) : null
	if (selectedNode && selectedNode.status === 'auth') {
		html = `<div class="empty">${esc(NodeManager.displayName(selectedNode))} needs login.<br><br><button type="button" class="btn small primary" data-node-auth="${esc(selectedNode.id)}">Log in</button></div>`
	} else if (selectedNode && selectedNode.status === 'offline' && !scoped.length) {
		html = `<div class="empty">${esc(NodeManager.displayName(selectedNode))} is offline.</div>`
	} else if (!scoped.length) html = '<div class="empty">No sessions yet. Type a task above, or tap New.</div>'
	else if (!visible.length) html = '<div class="empty">Nothing matches.</div>'
	else if (S.group === 'project') {
		html = [...new Set(rest.map((s) => s.project))].sort().map((p) => section(esc(p), rest.filter((s) => s.project === p))).join('')
	} else {
		const pinned = rest.filter((s) => s.pinned)
		const others = rest.filter((s) => !s.pinned)
		html =
			section('★ Pinned', pinned) +
			section('Working', others.filter((s) => s.status === 'working')) +
			section('Done', others.filter((s) => s.status === 'done' || s.status === 'needs-you')) +
			section('Other', others.filter((s) => s.status === 'running' || s.status === 'shell'))
	}
	setHtml('groups', $('groups'), html)
	renderQuickLaunch()
}

function launchNodeId() {
	const online = NodeManager.online()
	if (S.launch.nodeId && online.some((n) => n.id === S.launch.nodeId)) return S.launch.nodeId
	return activeNodeForContext()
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
	const node = NodeManager.get(nodeId)
	const st = node?.state
	if (!st) return setHtml('quick-launch', bar, '')
	const folders = st.folders || []
	const folder = S.launch.folder && folders.includes(S.launch.folder) ? S.launch.folder : st.lastFolder || folders[0] || ''
	const harness = activeLaunchHarness(nodeId)
	const hInfo = harnessInfo(nodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const defaults = harness === 'agy' ? hInfo?.defaults || { label: 'Neon', effort: 'high' } : st.defaultModel || { model: 'Default', effort: 'default' }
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
	const chev = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>'
	const pills = []
	if (nodeHasAgy(nodeId)) {
		pills.push(
			`<span class="ql-harness" role="group" aria-label="Harness">` +
				`<button type="button" class="${harness === 'claude' ? 'on claude' : ''}" data-ql-harness="claude">Claude</button>` +
				`<button type="button" class="${harness === 'agy' ? 'on agy' : ''}" data-ql-harness="agy">Gemini</button>` +
				`</span>`,
		)
	}
	if (NodeManager.all().length > 1) {
		const tag = node?.status === 'auth' ? ' (log in)' : node?.status === 'offline' ? ' (offline)' : ''
		pills.push(`<button type="button" class="ql-pill" data-ql-node><strong>${esc(NodeManager.displayName(node))}${tag}</strong>${chev}</button>`)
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
	setHtml('switcher', $('switcher'), list.map((t) => `<button class="tab ${isNeeds(t) ? 'needs-you' : t.status} ${t.key === S.pane ? 'on' : ''}" data-open="${esc(t.key)}"><i></i>${esc(short(label(t), 18))}</button>`).join(''))
	if (!s) return
	if (!S.model && s.model) {
		S.model = { model: s.model, modelId: s.modelId || null, effort: s.effort || 'default', pendingSwitch: s.pendingSwitch || null }
	}
	const what = S.chat?.title || s.title || firstLine(s.lastPrompt) || s.note
	const mode = paneMode()
	const nodeTag = NodeManager.multi() ? `<span class="node-tag">${esc(s.nodeName)}</span>` : ''
	const hTag = harnessBadge(s)
	const cTag = ctxBadge(s)
	const costBit = typeof s.costUsd === 'number' && s.costUsd > 0 ? ` · $${s.costUsd.toFixed(2)}` : ''
	setHtml(
		'pane-info',
		$('pane-info'),
		`<div class="card-head"><span class="name">${esc(label(s))}</span>${hTag}${nodeTag}${agentBadge(s)}${prBadge(s.pr)}<span class="state ${s.status}"><i></i>${STATE_LABEL[s.status]}</span></div>
		<div class="meta pane-sub">${ICON.branch}<span>${esc(s.project)}${s.branch ? ` · ${esc(s.branch)}` : ''}${costBit}</span>${cTag}<span>· ${esc(what)}</span></div>`,
	)
	renderSubagentsBar(s)
	$('chat-wrap').classList.toggle('hidden', mode !== 'chat')
	$('term-wrap').classList.toggle('hidden', mode !== 'terminal')
	$('keys').classList.toggle('hidden', !settings.keys)
	setHtml('composer-bar', $('composer-bar'), composerBarHtml(s))
	if (mode === 'chat') renderChat(s)
	const p = s.status === 'needs-you' ? s.prompt : null
	setHtml(
		'prompt-card',
		$('prompt-card'),
		p
			? `<div class="prompt"><div class="q">${esc(p.question || s.note)}</div>
		<div class="options">${p.options.map((o, i) => {
			const isDanger = o.style === 'danger' || o.key === 'n' || /^(no|reject)\b/i.test(o.label)
			const cls = i === 0 ? 'primary' : isDanger ? 'danger' : ''
			return `<button class="btn ${cls}" data-answer="${esc(s.key)}" data-key="${esc(o.key)}" data-fp="${esc(p.fingerprint)}"><b>${esc(o.key)}</b>${esc(o.label)}</button>`
		}).join('')}
		<button class="btn" data-key-press="esc">Esc · cancel</button></div></div>`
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

// Chat unless you picked the terminal, or no Claude runs in this pane (a plain shell, or another program).
function paneMode() {
	const s = byKey(S.pane)
	const noClaude = s && (s.status === 'shell' || s.status === 'running')
	return settings.mode === 'terminal' || noClaude || S.chat?.available === false ? 'terminal' : 'chat'
}

async function refreshPane() {
	const key = S.pane
	const parsed = parsePaneKey(key)
	if (!parsed) return
	const { nodeId, paneId } = parsed
	if (paneMode() === 'chat') {
		try {
			const chat = await api(`chat?id=${encodeURIComponent(paneId)}`, undefined, nodeId)
			if (key !== S.pane) return
			S.chat = chat
			S.model = { model: chat.model, modelId: chat.modelId || null, effort: chat.effort, pendingSwitch: chat.pendingSwitch }
			if (!chat.available) S.termText = null
		} catch (error) {
			toast(error.message)
			if (/gone/.test(error.message)) go('list')
			return
		}
		if (paneMode() === 'chat') return renderPane()
	}
	try {
		const data = await api(`pane?id=${encodeURIComponent(paneId)}`, undefined, nodeId)
		if (key !== S.pane) return
		const node = NodeManager.get(nodeId)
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
		toast(error.message)
		if (/gone/.test(error.message)) go('list')
	}
}

// ---------- thumb-zone session action strip, staged model/effort sheet, slash palette

function composerBarHtml(s) {
	const items = []
	const isClaude = s.status !== 'shell' && (s.status !== 'running' || Boolean(S.model?.model || s.model))
	if (isClaude) {
		const chip = modelChip(s)
		if (chip) items.push(chip)
	}
	if (s.status === 'working') {
		items.push(`<button type="button" class="action-btn stop-btn" data-key-press="esc" title="Interrupt Claude (Esc)">■ Stop</button>`)
	} else if (s.status === 'needs-you' && s.prompt?.options?.[0]) {
		const opt = s.prompt.options[0]
		items.push(`<button type="button" class="action-btn approve-btn" data-answer="${esc(s.key)}" data-key="${esc(opt.key)}" data-fp="${esc(s.prompt.fingerprint)}">✓ Approve</button>`)
	} else if (s.status === 'done' && isClaude) {
		items.push(`<button type="button" class="action-btn" data-key-press="stab" title="Cycle permission mode (Shift+Tab)">⇧Tab</button>`)
	}
	if (isClaude) {
		items.push(`<button type="button" class="action-btn" data-slash-sheet aria-label="Slash commands">/</button>`)
	}
	const mode = paneMode()
	const canChat = S.chat?.available !== false && s.status !== 'shell' && s.status !== 'running'
	if (canChat) {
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
	const defaults = harness === 'agy' ? hInfo?.defaults || {} : node?.state?.defaultModel || { model: 'Default', effort: 'default' }
	const curFamObj = findFamilyInCatalog(catalog, harness === 'agy' ? defaults.modelId || defaults.family || defaults.label : defaults.model)
	const curFamily = curFamObj?.family || (harness === 'claude' ? modelFamilyOf(defaults.model) : '')
	const curEffort = curFamObj?.fixedModelId ? '' : EFFORTS.includes(defaults.effort) ? defaults.effort : ''
	const chosenFamObj = S.launch.model ? findFamilyInCatalog(catalog, S.launch.model) : null
	S.modelDraft = {
		mode: 'launch',
		harness,
		nodeId,
		catalog,
		sessionLabel: `New ${harness === 'agy' ? 'Gemini' : 'Claude'} on ${NodeManager.displayName(node)}`,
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
	const validEfforts = selFam ? (selFam.fixedModelId ? [] : (selFam.efforts || []).map((e) => e.effort)) : EFFORTS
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
			S.launch.effort = resolved.effort === d.curEffort ? '' : resolved.effort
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
			if (it.kind === 'user') html += `<div class="msg user"><div class="bubble">${esc(it.text)}</div></div>`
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
	// A sent message shows as pending until Claude's transcript has it.
	const recent = items.slice(-12).filter((i) => i.kind === 'user' || i.kind === 'command').map((i) => i.text.trim())
	S.pending = S.pending.filter((p) => !recent.includes(p.text.trim()) && Date.now() - p.at < 60_000)
	let html = items.length ? renderChatItems(items) : '<div class="empty">No messages yet. Tell Claude what to do.</div>'
	for (const p of S.pending) html += `<div class="msg user pending"><div class="bubble">${esc(p.text)}</div></div>`
	if (s.status === 'working') html += `<div class="typing"><span class="dots"><i></i><i></i><i></i></span><span>${esc(s.note)}</span></div>`
	const atBottom = S.html.chat === undefined || chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 70
	setHtml('chat', chat, html)
	if (atBottom) {
		chat.scrollTop = chat.scrollHeight
		$('jump-bottom')?.classList.add('hidden')
	}
}

$('chat').addEventListener(
	'scroll',
	() => {
		const chat = $('chat')
		const away = chat.scrollHeight - (chat.scrollTop + chat.clientHeight) > 150
		$('jump-bottom')?.classList.toggle('hidden', !away)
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
			const runnable = isRunnableCode(lang, body)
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

async function sendReply(overrideText = null) {
	cancelCountdown()
	const parsed = parsePaneKey(S.pane)
	if (!parsed) return
	const text = overrideText !== null ? overrideText : $('text').value
	const s = byKey(S.pane)
	const trimmed = text.trim()
	const isBang = s?.status !== 'shell' && /^!\s*\S/.test(trimmed)
	try {
		let bangRes = null
		if (isBang) {
			bangRes = await api('run-bang', { pane: parsed.paneId, command: trimmed.replace(/^!\s*/, '') }, parsed.nodeId)
		} else {
			await api('send', { pane: parsed.paneId, text }, parsed.nodeId)
		}
		if (overrideText === null) {
			$('text').value = ''
			autoGrow($('text'))
			if (S.pane) S.drafts.delete(S.pane)
		}
		if (bangRes?.queued) {
			toast('Queued (!) — runs after prompt')
			NodeManager.refreshState(NodeManager.get(parsed.nodeId)).catch(() => {})
		} else if (trimmed && paneMode() === 'chat') {
			S.pending.push({ text: isBang ? `! ${firstLine(trimmed.replace(/^!\s*/, ''))}` : text, at: Date.now() })
			renderPane()
		}
		setTimeout(tick, 250)
	} catch (error) {
		toast(error.message)
	}
}

async function startSession(fields, nodeId = activeNodeForContext()) {
	const result = await api('new', { cols: phoneCols(), ...fields }, nodeId)
	toast(`Started ${result.name}`)
	await NodeManager.refreshState(NodeManager.get(nodeId))
	go('pane', `${nodeId}:${result.pane}`)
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
		if (S.pane) S.drafts.set(S.pane, input.value)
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
	if (t.dataset.paneMenu !== undefined) return openPaneMenu()
	if (t.dataset.qlHarness) {
		const next = t.dataset.qlHarness === 'agy' ? 'agy' : 'claude'
		if (S.launch.harness !== next) {
			S.launch.harness = next
			S.launch.model = ''
			S.launch.effort = ''
		}
		toast(`Harness: ${next === 'agy' ? 'Gemini' : 'Claude'}`)
		return renderQuickLaunch()
	}
	if (t.dataset.qlNode !== undefined) {
		const allNodes = NodeManager.all()
		if (allNodes.length < 2) return
		const cur = launchNodeId()
		const idx = allNodes.findIndex((n) => n.id === cur)
		const next = allNodes[(idx + 1) % allNodes.length]
		if (next.status === 'auth') {
			openNodeSheet(next)
			return
		}
		S.launch.nodeId = next.id
		S.launch.folder = null
		if (!nodeHasAgy(next.id) && S.launch.harness === 'agy') {
			S.launch.harness = 'claude'
			S.launch.model = ''
			S.launch.effort = ''
		}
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
		S.launch.nodeId = t.dataset.nodeFilter === 'all' ? null : t.dataset.nodeFilter
		return render()
	}
	if (t.dataset.nodeAuth) return openNodeSheet(NodeManager.get(t.dataset.nodeAuth))
	if (t.dataset.jobLog) return openJobLog(t.dataset.jobLog, t.dataset.jobId)
	if (t.dataset.jobRun) return startJobRun(t.dataset.jobRun, t.dataset.jobId, false)
	if (t.dataset.jobToggle) return toggleJobEnabled(t.dataset.jobToggle, t.dataset.jobId, t.dataset.jobEnabled === '1')
	if (t.dataset.presetIdx !== undefined) {
		const nodeId = $('new-node').value || 'primary'
		const preset = NodeManager.get(nodeId)?.state?.presets?.[Number(t.dataset.presetIdx)]
		if (preset) {
			$('new-prompt').value = preset.prompt || ''
			if (preset.mode) $('new-mode').value = preset.mode
			$('new-prompt').focus()
		}
		return
	}
	if (t.dataset.newHarness) {
		const next = t.dataset.newHarness === 'agy' ? 'agy' : 'claude'
		if ($('new-harness').value !== next) {
			$('new-harness').value = next
			$('new-model').value = ''
			$('new-effort').value = ''
			renderNewHarnessUI($('new-node').value || 'primary')
		}
		return
	}
	if (t.dataset.handoffHarness) {
		const next = t.dataset.handoffHarness === 'agy' ? 'agy' : 'claude'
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
	if (t.dataset.open) return go('pane', t.dataset.open)
	if (t.dataset.nav) return go(t.dataset.nav)
	if (t.dataset.action === 'new') return openNewSheet()
	if (t.dataset.filter) {
		S.filter = t.dataset.filter
		return render()
	}
	if (t.dataset.group) {
		S.group = t.dataset.group
		for (const b of $('segments').children) b.classList.toggle('on', b === t)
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

	if (e.target.classList?.contains('card') && e.target.dataset.open && (e.key === 'Enter' || e.key === ' ')) {
		e.preventDefault()
		return go('pane', e.target.dataset.open)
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

$('search').addEventListener('input', (e) => {
	S.query = e.target.value.trim().toLowerCase()
	render()
})

$('ask-input').addEventListener('input', () => {
	cancelCountdown()
	$('ask').querySelector('.go')?.classList.toggle('ready', Boolean($('ask-input').value.trim()))
})

$('ask').addEventListener('submit', async (e) => {
	e.preventDefault()
	cancelCountdown()
	const prompt = $('ask-input').value.trim()
	if (!prompt) return openNewSheet()
	const nodeId = launchNodeId()
	const node = NodeManager.get(nodeId)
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
		)
		$('ask-input').value = ''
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
	if (S.pane) S.drafts.set(S.pane, $('text').value)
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
	const harness = $('new-harness').value === 'agy' && nodeHasAgy(nodeId) ? 'agy' : 'claude'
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
	const validEfforts = selFam ? (selFam.fixedModelId ? [] : (selFam.efforts || []).map((e) => e.effort)) : EFFORTS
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

function renderNewHarnessUI(nodeId) {
	const hasAgy = nodeHasAgy(nodeId)
	const harness = hasAgy && $('new-harness').value === 'agy' ? 'agy' : 'claude'
	$('new-harness').value = harness
	$('new-harness-wrap').classList.toggle('hidden', !hasAgy)
	for (const btn of $('new-harness-bar').querySelectorAll('[data-new-harness]')) {
		btn.classList.toggle('on', btn.dataset.newHarness === harness)
	}
	$('new-prompt-label').textContent = harness === 'agy' ? 'What should Gemini do?' : 'What should Claude do?'
	const hInfo = harnessInfo(nodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const quotaEl = $('new-quota-hint')
	const qHint = harness === 'agy' ? formatQuotaHint(hInfo?.usage) : null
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

	const defaults = harness === 'agy' ? hInfo?.defaults || { label: 'Neon', effort: 'high' } : NodeManager.get(nodeId)?.state?.defaultModel || { model: 'Default', effort: 'default' }
	$('new-model-default').textContent = `Default: ${harness === 'agy' ? defaults.displayName || defaults.label || 'Default' : defaults.model}`
	$('new-effort-default').textContent = `Default: ${defaults.effort || 'default'}`
	renderNewModelPickers()
}

function populateNewForNode(nodeId) {
	const node = NodeManager.get(nodeId)
	const st = node?.state
	const folders = st?.folders || []
	const home = st?.workRoot || ''
	const chosen = (S.launch.folder && folders.includes(S.launch.folder) ? S.launch.folder : null) || st?.lastFolder || folders[0]
	$('new-folder').innerHTML = folders.map((f) => `<option value="${esc(f)}" ${f === chosen ? 'selected' : ''}>${esc(f === home ? rootLabel(home) : f.replace(`${home}/`, ''))}</option>`).join('')
	const harness = activeLaunchHarness(nodeId)
	$('new-harness').value = harness
	const catalog = harnessCatalog(nodeId, harness)
	const initFam = S.launch.model ? findFamilyInCatalog(catalog, S.launch.model)?.family || '' : ''
	$('new-model').value = initFam
	$('new-effort').value = S.launch.effort || ''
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
	populateNewForNode($('new-node').value || 'primary')
	$('sheet-new').classList.remove('hidden')
	// Do not auto-pop the mobile keyboard over the model/folder pickers.
	if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => $('new-prompt').focus(), 50)
}

$('new-node').addEventListener('change', (e) => {
	const node = NodeManager.get(e.target.value)
	if (node && node.status === 'auth') {
		$('sheet-new').classList.add('hidden')
		return openNodeSheet(node)
	}
	populateNewForNode(e.target.value)
})

$('new-form').addEventListener('submit', async (e) => {
	e.preventDefault()
	const nodeId = $('new-node').value || 'primary'
	const harness = $('new-harness').value === 'agy' && nodeHasAgy(nodeId) ? 'agy' : 'claude'
	const catalog = harnessCatalog(nodeId, harness)
	const rawFamily = $('new-model').value
	const rawEffort = $('new-effort').value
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
				prompt: $('new-prompt').value.trim(),
				folder: $('new-folder').value,
				mode: $('new-mode').value,
				name: $('new-name').value.trim(),
				resume: $('new-resume').checked,
				model: modelOut,
				effort: effortOut,
			},
			nodeId,
		)
		S.launch.harness = harness
		$('sheet-new').classList.add('hidden')
		$('new-form').reset()
		$('new-model').value = ''
		$('new-effort').value = ''
	} catch (error) {
		toast(error.message)
	}
})

function openPaneMenu() {
	const s = byKey(S.pane)
	if (!s) return
	const item = (action, text, cls = '') => `<button class="menu-item ${cls}" data-menu="${action}">${text}</button>`
	$('menu-body').innerHTML = `<h2 class="label">${esc(label(s))}${NodeManager.multi() ? ` · ${esc(s.nodeName)}` : ''}</h2>
		${item('handoff', 'Hand off to another machine…')}
		${item('pin', s.pinned ? 'Unpin' : 'Pin to the top')}
		${s.snoozedUntil ? item('unsnooze', 'Stop snoozing') : item('snooze30', 'Snooze for 30 minutes') + item('snooze120', 'Snooze for 2 hours')}
		${item('rename', 'Rename')}
		${item('fit', 'Fit the terminal to this screen')}
		${item('release', 'Give the size back to the laptop')}
		${item('kill', 'End this session', 'danger')}
		<div class="actions"><button class="btn" data-close>Close</button></div>`
	$('sheet-menu').classList.remove('hidden')
}

$('menu-body').addEventListener('click', async (e) => {
	const action = e.target.closest('[data-menu]')?.dataset.menu
	if (!action) return
	const s = byKey(S.pane)
	$('sheet-menu').classList.add('hidden')
	if (!s) return
	try {
		if (action === 'handoff') return openHandoffSheet(s)
		if (action === 'pin') await api('pin', { session: s.session, pinned: !s.pinned }, s.nodeId)
		if (action === 'snooze30') await api('snooze', { session: s.session, minutes: 30 }, s.nodeId)
		if (action === 'snooze120') await api('snooze', { session: s.session, minutes: 120 }, s.nodeId)
		if (action === 'unsnooze') await api('snooze', { session: s.session, minutes: 0 }, s.nodeId)
		if (action === 'fit') await api('fit', { pane: s.paneId, cols: phoneCols() }, s.nodeId)
		if (action === 'release') await api('release', { pane: s.paneId }, s.nodeId)
		if (action === 'rename') return openRenameSheet(s)
		if (action === 'kill') {
			const ok = await openConfirm({
				title: `End ${label(s)}?`,
				message: 'Claude stops and the terminal closes. "Continue the last conversation" in New brings the conversation back.',
				okLabel: 'End session',
				danger: true,
			})
			if (!ok) return
			await api('kill', { pane: s.paneId }, s.nodeId)
			go('list')
		}
		S.termText = null
		await NodeManager.refreshState(NodeManager.get(s.nodeId))
		tick()
	} catch (error) {
		toast(error.message)
	}
})

// ---------- cross-machine session handoff sheet

const handoffCtx = { source: null, data: null, loading: false, reqId: 0 }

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
	if (targetNode && targetNode.id !== handoffCtx.source?.nodeId) {
		trustEl.textContent = `The brief leaves this machine for ${NodeManager.displayName(targetNode)}. Review it for secrets first.`
		trustEl.classList.remove('hidden')
	} else {
		trustEl.classList.add('hidden')
	}
}

function updateHandoffEffortOptions(targetNodeId) {
	const harness = $('handoff-harness').value === 'agy' && nodeHasAgy(targetNodeId) ? 'agy' : 'claude'
	const hInfo = harnessInfo(targetNodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const defaults = harness === 'agy' ? hInfo?.defaults || { effort: 'high' } : NodeManager.get(targetNodeId)?.state?.defaultModel || { effort: 'default' }
	const chosenFam = $('handoff-model').value
	const fam = chosenFam ? findFamilyInCatalog(catalog, chosenFam) : null
	const validEfforts = fam ? (fam.fixedModelId ? [] : (fam.efforts || []).map((e) => e.effort)) : EFFORTS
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
	const hasAgy = nodeHasAgy(targetNodeId)
	const harness = hasAgy && $('handoff-harness').value === 'agy' ? 'agy' : 'claude'
	$('handoff-harness').value = harness
	$('handoff-harness-wrap').classList.toggle('hidden', !hasAgy)
	for (const btn of $('handoff-harness-bar').querySelectorAll('[data-handoff-harness]')) {
		btn.classList.toggle('on', btn.dataset.handoffHarness === harness)
	}
	const hInfo = harnessInfo(targetNodeId, harness)
	const catalog = hInfo?.catalog || DEFAULT_CLAUDE_CATALOG
	const quotaEl = $('handoff-quota-hint')
	const qHint = harness === 'agy' ? formatQuotaHint(hInfo?.usage) : null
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

	const defaults = harness === 'agy' ? hInfo?.defaults || { displayName: 'Neon', label: 'Neon', effort: 'high' } : NodeManager.get(targetNodeId)?.state?.defaultModel || { model: 'Default', effort: 'default' }
	const families = catalog.families || DEFAULT_CLAUDE_CATALOG.families
	const srcMatchesHarness = (handoffCtx.data?.sourceHarness || handoffCtx.source?.harness || 'claude') === harness
	const curModelFam = srcMatchesHarness && handoffCtx.data?.model ? findFamilyInCatalog(catalog, handoffCtx.data.model)?.family || '' : ''
	$('handoff-model').innerHTML =
		`<option value="">Default (${esc(harness === 'agy' ? defaults.displayName || defaults.label || 'Default' : defaults.model)})</option>` +
		families.map((f) => `<option value="${esc(f.family)}" ${f.family === curModelFam ? 'selected' : ''}>${esc(f.label)}</option>`).join('')
	updateHandoffEffortOptions(targetNodeId)
}

function populateHandoffTarget(targetNodeId) {
	const node = NodeManager.get(targetNodeId) || NodeManager.all()[0]
	if (!node) return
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
	const curTargetHarness = $('handoff-harness').value
	if (!nodeHasAgy(node.id)) $('handoff-harness').value = 'claude'
	else if (!curTargetHarness) $('handoff-harness').value = handoffCtx.source?.harness === 'agy' ? 'agy' : 'claude'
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
		const targetHarness = $('handoff-harness').value === 'agy' && nodeHasAgy(targetNodeId) ? 'agy' : 'claude'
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
	$('handoff-harness').value = s.harness === 'agy' ? 'agy' : 'claude'
	const onlineNodes = NodeManager.all().filter((n) => n.authed && n.online && n.state)
	const candidates = onlineNodes.length ? onlineNodes : NodeManager.all()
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
	const harness = $('handoff-harness').value === 'agy' && nodeHasAgy(targetNodeId) ? 'agy' : 'claude'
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
		await startSession(
			{
				harness,
				prompt,
				folder: $('handoff-folder').value || undefined,
				mode: $('handoff-mode').value,
				name: $('handoff-name').value.trim() || undefined,
				model: modelOut,
				effort: effortOut,
			},
			targetNodeId,
		)
		$('sheet-handoff').classList.add('hidden')
		if (killSource && src) {
			await api('kill', { pane: src.paneId }, src.nodeId).catch(() => {})
			await NodeManager.refreshState(NodeManager.get(src.nodeId))
		}
		toast(`Handed off to ${NodeManager.displayName(NodeManager.get(targetNodeId))}`)
	} catch (error) {
		toast(error.message)
	} finally {
		submit.disabled = false
		submit.textContent = oldText
	}
})

// ---------- voice: inline thumb-zone voice bar, 5-bar RMS meter, tap or hold-to-talk, voiceio + Whisper fallback

let voiceState = 'idle' // 'idle' | 'listening' | 'transcribing'
let activeVoice = null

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
	if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
		target.focus()
		return toast('This browser cannot record. Use the microphone on your keyboard.')
	}
	cancelCountdown()
	let stream
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
	} catch {
		return toast('Allow the microphone for this site: Chrome → ⋮ → Settings → Site settings → Microphone.')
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
	const ctx = { recorder, target, button, cancelled: false, holdMode }
	activeVoice = ctx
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
		showVoiceBar(target, 'transcribing')
		try {
			const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
			const targetNodeId = S.view === 'pane' && S.pane ? parsePaneKey(S.pane).nodeId : 'primary'
			const node = NodeManager.get(targetNodeId)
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
			const spoken = (data.text || '').trim()
			if (!spoken) return toast('I could not make out any words. Try again.')
			if (data.fallback) toast('voiceio offline — used local Whisper')
			const before = target.value.trim()
			target.value = [before, spoken].filter(Boolean).join(' ')
			if (target.id === 'text') {
				autoGrow(target)
				if (S.pane) S.drafts.set(S.pane, target.value)
			} else if (target.id === 'ask-input') {
				$('ask').querySelector('.go')?.classList.toggle('ready', Boolean(target.value.trim()))
			}
			afterSpeech(target, spoken, before)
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
	const downAt = performance.now()
	micHold = { btn, target, downAt, holdTimer: null }
	startVoice(target, btn, { holdMode: false })
	micHold.holdTimer = setTimeout(() => {
		if (micHold && activeVoice && voiceState === 'listening') {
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
		if (/^(yes|yeah|yep|approve|approve it|allow|allow it|accept|ok|okay|go ahead|do it)$/.test(n)) return ['Approved', () => answer(s.key, s.prompt.options[0].key, s.prompt.fingerprint)]
		if (/^(no|nope|deny|reject|decline|don't)$/.test(n)) {
			const rejectOpt = s.prompt.options.find((o) => o.key === 'n')
			return ['Declined', () => (rejectOpt ? answer(s.key, rejectOpt.key, s.prompt.fingerprint) : pressKey('esc'))]
		}
		const option = n.match(/^(?:option|number|choice)\s+(\w+)$/)
		const key = option && (WORD_NUMBERS[option[1]] || option[1])
		if (key && s.prompt.options.some((o) => o.key === key)) return [`Option ${key}`, () => answer(s.key, key, s.prompt.fingerprint)]
	}

	// List-level instant approve when 1 session needs you
	if (where === 'list' && /^(approve|approve it|yes)$/.test(n)) {
		const needs = ordered(allSessions()).filter(isNeeds)
		if (needs.length === 1 && needs[0].prompt?.options?.[0]) {
			const t = needs[0]
			return [`Approved ${label(t)}`, () => answer(t.key, t.prompt.options[0].key, t.prompt.fingerprint)]
		}
		if (needs.length > 1) return [`Opened ${label(needs[0])}`, () => go('pane', needs[0].key)]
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
		return ['All machines', () => { S.nodeFilter = 'all'; S.launch.nodeId = null; go('list'); render() }]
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
					S.launch.nodeId = node.id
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

function afterSpeech(target, spoken, before) {
	const where = target.id === 'text' ? 'pane' : 'list'
	const isFormTextarea = target.id === 'new-prompt' || target.id === 'handoff-prompt'
	const command = isFormTextarea ? null : voiceCommand(spoken, where)
	if (command) {
		target.value = before
		if (target.id === 'text') {
			autoGrow(target)
			if (S.pane) S.drafts.set(S.pane, before)
		}
		navigator.vibrate?.([20, 30, 20])
		toast(command[0])
		return command[1]()
	}
	if (!settings.autoSend || isFormTextarea) return target.focus()
	startCountdown(target.id === 'text' ? () => sendReply() : () => $('ask').requestSubmit(), target.id === 'text' ? 'Sending' : 'Starting', where)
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
	await Promise.allSettled(NodeManager.authed().map((n) => api('push/subscribe', { subscription: json }, n.id)))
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
async function resyncPush() {
	const subscription = await pushSubscription().catch(() => null)
	if (!subscription) return
	const json = subscription.toJSON()
	await Promise.allSettled(NodeManager.authed().map((n) => api('push/subscribe', { subscription: json }, n.id)))
}

if ('serviceWorker' in navigator) {
	navigator.serviceWorker.register('sw.js').catch(() => {})
	navigator.serviceWorker.addEventListener('message', (e) => {
		if (!e.data?.open) return
		const nodeMatch = e.data.node ? NodeManager.all().find((n) => NodeManager.displayName(n) === e.data.node || n.id === e.data.node) : null
		go('pane', nodeMatch ? `${nodeMatch.id}:${e.data.open}` : e.data.open)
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
		<div class="section"><h2 class="label">Machines</h2></div>
		<div id="machines"></div>
		<div class="actions" style="margin-top:0;margin-bottom:16px"><button type="button" class="btn wide" id="add-machine">+ Add machine</button></div>
		<div id="quotas-wrap"></div>
		<div class="section"><h2 class="label">Notifications</h2></div>
		<div class="group">
			<div class="setting"><div class="txt">This device<small>${pushText}${primary.state ? ` · ${primary.state.pushDevices} device${primary.state.pushDevices === 1 ? '' : 's'} on primary` : ''}</small></div>
				${pushSupported && permission !== 'denied' ? `<button class="btn small ${subscription ? '' : 'primary'}" id="push-toggle">${subscription ? 'Turn off' : 'Turn on'}</button>` : ''}</div>
			${subscription ? '<div class="setting"><div class="txt">Test<small>Sends one notification to every device that is on.</small></div><button class="btn small" id="push-test">Send a test</button></div>' : ''}
			${toggle('notify-needs', 'When a session needs you', 'A question or a permission prompt. Android shows a button for the first answer.', notify.needsYou)}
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
			const sub = h
				? `${esc(h.host)} · Up ${Math.floor(h.uptime / 86400)} d ${Math.floor((h.uptime % 86400) / 3600)} h · ${nSessions} terminals`
				: node.primary
					? 'This origin'
					: esc(node.url)
			const actions = node.primary
				? ''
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
		start()
	} catch (error) {
		toast(error.message)
	}
})

async function start() {
	const primary = NodeManager.get('primary')
	try {
		const data = await api('state', undefined, 'primary')
		primary.state = data
		primary.lastOk = Date.now()
		primary.status = 'online'
		if (data?.node?.role) primary.role = data.node.role
		if (data?.node?.name) primary.label = data.node.name
	} catch (error) {
		// A 401 already shows the login; anything else means the board is down, so try again.
		if ($('login').classList.contains('hidden')) {
			toast(error.message)
			setTimeout(start, 5000)
		}
		return
	}
	S.authed = true
	if (Array.isArray(primary.state?.peers)) NodeManager.syncFromServerPeers(primary.state.peers)
	$('login').classList.add('hidden')
	app.classList.remove('hidden')
	await Promise.allSettled(
		NodeManager.all()
			.filter((n) => !n.primary)
			.map((n) => NodeManager.refreshState(n)),
	)
	S.needs = new Set(allSessions().filter(isNeeds).map((s) => `${s.key}|${s.prompt?.fingerprint || ''}`))
	NodeManager.connectAllSSE()
	refreshAllJobs(true)
	resyncPush()
	route()
}

start()
