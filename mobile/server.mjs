// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// ai-whisperer: a phone control board for the Claude Code sessions that run in tmux on this machine.
// No npm install required. Terminal dependencies are pinned and vendored.
import http from 'node:http'
import https from 'node:https'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { addCodexRecord, codexArgs, codexInfo, codexScreenChat, codexStatus, codexThreads, codexTranscript, codexPreview, codexWriters } from './adapters/codex.mjs'
import { expirePictures, withPictures } from './pictures.mjs'
import { getSubscriptionUsage } from './adapters/usage.mjs'
import { generateVapidKeys, sendPush } from './push.mjs'
import { openVoiceSocket } from './voice-stream.mjs'
import { createWorkspaceStore } from './workspace-store.mjs'
import { cmuxPanes, cmuxRequest } from './adapters/cmux.mjs'
import { installSockets, openTerminal, requireConfirmedState } from './terminal.mjs'
import {
	AGY_MODES,
	addAgyRecord,
	agyModelStateSync,
	agyStatusOf,
	agySubagentsOf,
	findBinary,
	getAgyCatalog,
	getAgyUsage,
	isAgyPane,
	isAllowedAgyTranscriptPath,
	parseAgyPrompt,
	resolveAgyModel,
	resolveAgySubagentTranscript,
	resolveAgyTranscriptPath,
	safeJson,
} from './adapters/agy.mjs'

const run = promisify(execFile)
const HOME = os.homedir()
const PORT = Number(process.env.BOARD_PORT || 7777)
const NODE_NAME_EXPLICIT = Boolean(process.env.BOARD_NODE_NAME)
const NODE_NAME = process.env.BOARD_NODE_NAME || os.hostname()
const NODE_ROLE = process.env.BOARD_NODE_ROLE || 'dev'
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const publicFiles = (await fs.readdir(PUBLIC_DIR)).filter(file => /\.(html|css|js|webmanifest)$/.test(file)).sort()
const BUILD_ID = crypto.createHash('sha256')
	.update(Buffer.concat(await Promise.all(publicFiles.map(file => fs.readFile(path.join(PUBLIC_DIR, file))))))
	.digest('hex').slice(0, 16)
const STATE_DIR = path.join(HOME, '.ai-whisperer', 'state')
const PICTURE_DIR = path.join(HOME, '.ai-whisperer', 'pictures')
const PROMPT_DIR = path.join(HOME, '.ai-whisperer', 'prompts')
const CONF_DIR = path.join(HOME, '.config', 'ai-whisperer')
const PUSH_SUBJECT = process.env.BOARD_PUSH_SUBJECT || 'mailto:ai-whisperer@users.noreply.github.com'
const COOKIE_DAYS = 30
const SHELLS = new Set(['bash', 'zsh', 'sh', 'fish', 'dash', '-bash', '-zsh', 'login'])
// Full access is an explicit, host-local choice, never inherited by a new install.
const fullAccess = process.env.BOARD_FULL_ACCESS === '1' ||
	await fs.access(path.join(CONF_DIR, 'full-access')).then(() => true, () => false)
const defaultMode = fullAccess ? 'full' : 'auto'
const MODES = new Set(['full', 'auto', 'default', 'plan', 'acceptEdits'])
// When the work root is a monorepo, these subfolders count as their own projects.
const SUBREPOS = new Set((process.env.BOARD_SUBREPOS || '').split(',').map((s) => s.trim()).filter(Boolean))
const TRANSCRIPT_ROOT = path.join(HOME, '.claude', 'projects')
const WHISPER_DIR = path.join(HOME, '.local', 'share', 'ai-whisperer', 'whisper')
const WHISPER_MODEL = path.join(WHISPER_DIR, 'ggml-small-q5_1.bin')
// Words Whisper would otherwise mishear. An initial prompt biases its spelling, nothing else.
const WHISPER_VOCABULARY = [
	'Claude Code, tmux, PR, worktree, typecheck, Fable, Opus, Sonnet, Haiku, Gemini, xhigh, sandbox, compact, approve, decline.',
	process.env.BOARD_WHISPER_VOCABULARY,
]
	.filter(Boolean)
	.join(' ')
const VOICE_LANGS = new Set(['auto', 'en', 'pt', 'es', 'sr'])
const MODELS = new Set(['fable', 'opus', 'sonnet', 'haiku'])
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const CLAUDE_CATALOG = {
	families: [
		{ family: 'fable', label: 'Fable', fullLabel: 'Fable', tier: 'MAX IQ', hint: 'Most capable. Uses limits fastest.', efforts: [...EFFORTS].map((e) => ({ effort: e, modelId: 'fable' })) },
		{ family: 'opus', label: 'Opus', fullLabel: 'Opus', tier: 'DAILY', hint: 'Strong all-rounder.', efforts: [...EFFORTS].map((e) => ({ effort: e, modelId: 'opus' })) },
		{ family: 'sonnet', label: 'Sonnet', fullLabel: 'Sonnet', tier: 'FAST', hint: 'Faster, lighter work.', efforts: [...EFFORTS].map((e) => ({ effort: e, modelId: 'sonnet' })) },
		{ family: 'haiku', label: 'Haiku', fullLabel: 'Haiku', tier: 'LITE', hint: 'Fastest, simple tasks.', efforts: [...EFFORTS].map((e) => ({ effort: e, modelId: 'haiku' })) },
	],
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
const AGY_MODEL_RE = /^[a-z0-9._-]+$/i
const CLAUDE_LOGIN_EXPIRED_RE = /Login expired\s*[·•-]\s*Please run \/login|Not logged in\s*[·•-]\s*run \/login/i
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,29}$/
const ALLOWED_ORIGIN_RES = [
	/^https:\/\/[a-z0-9-]+\.tail[a-z0-9]+\.ts\.net(:\d+)?$/,
	/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
]
const EXTRA_ORIGINS = new Set(
	(process.env.BOARD_CORS_ORIGINS || '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean),
)
const KEYS = {
	esc: ['Escape'],
	enter: ['Enter'],
	up: ['Up'],
	down: ['Down'],
	left: ['Left'],
	right: ['Right'],
	tab: ['Tab'],
	stab: ['BTab'],
	ctrlc: ['C-c'],
	y: ['-l', 'y'],
	n: ['-l', 'n'],
}
for (const digit of '123456789') KEYS[digit] = ['-l', digit]
const STATIC = {
	'xterm.js': ['xterm.js', 'text/javascript; charset=utf-8'],
	'xterm.css': ['xterm.css', 'text/css; charset=utf-8'],
	'terminal.js': ['terminal.js', 'text/javascript; charset=utf-8'],
	'terminal.css': ['terminal.css', 'text/css; charset=utf-8'],
	'voice-stream.js': ['voice-stream.js', 'text/javascript; charset=utf-8'],
	'workspace.js': ['workspace.js', 'text/javascript; charset=utf-8'],
	'workspace-sync.js': ['workspace-sync.js', 'text/javascript; charset=utf-8'],
	'': ['index.html', 'text/html; charset=utf-8'],
	'index.html': ['index.html', 'text/html; charset=utf-8'],
	'app.css': ['app.css', 'text/css; charset=utf-8'],
	'app.js': ['app.js', 'text/javascript; charset=utf-8'],
	'sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
	'manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
	'icon-192.png': ['icon-192.png', 'image/png'],
	'icon-512.png': ['icon-512.png', 'image/png'],
	'badge-96.png': ['badge-96.png', 'image/png'],
}

const ROLE_PRESETS = {
	prs: [
		{ label: 'PR / CI fix', prompt: 'Check open PRs, CI status, and fix any failing checks or review comments.', mode: 'auto' },
		{ label: 'Review diff', prompt: 'Review the current branch diff for bugs, edge cases, and regressions.', mode: 'plan' },
		{ label: 'Run checks', prompt: 'Run typecheck and unit tests, then report any failures.', mode: 'auto' },
	],
	ops: [
		{ label: 'Log sweep', prompt: 'Scan recent service logs for errors and summarize anything urgent.', mode: 'auto' },
		{ label: 'Prod health', prompt: 'Check production health across error tracking, and open alerts.', mode: 'plan' },
	],
	local: [
		{ label: 'Branch status', prompt: 'Summarize recent commits, current branch status, and pending changes.', mode: 'plan' },
		{ label: 'Fix & test', prompt: 'Investigate and fix the issue, then run typecheck and tests.', mode: 'auto' },
	],
	dev: [
		{ label: 'Branch status', prompt: 'Summarize recent commits, current branch status, and pending changes.', mode: 'plan' },
		{ label: 'Fix & test', prompt: 'Investigate and fix the issue, then run typecheck and tests.', mode: 'auto' },
	],
}

async function detectWorkRoot() {
	if (process.env.BOARD_WORK_ROOT) return process.env.BOARD_WORK_ROOT
	for (const candidate of [path.join(HOME, 'code'), path.join(HOME, 'src'), path.join(HOME, 'projects')]) {
		try {
			if ((await fs.stat(candidate)).isDirectory()) return candidate
		} catch {}
	}
	return HOME
}

const WORK_ROOT = await detectWorkRoot()
const ROOT_LABEL = path.basename(WORK_ROOT) || '~'

// ---------- small JSON files in CONF_DIR (600)

async function readJson(file, fallback = null) {
	try {
		return JSON.parse(await fs.readFile(file, 'utf8'))
	} catch {
		return fallback
	}
}

async function writeJson(name, value) {
	await fs.mkdir(CONF_DIR, { recursive: true, mode: 0o700 })
	const file = path.join(CONF_DIR, name)
	await fs.writeFile(`${file}.tmp`, JSON.stringify(value, null, 1), { mode: 0o600 })
	await fs.rename(`${file}.tmp`, file)
}

const conf = (name) => path.join(CONF_DIR, name)
const workspaces = createWorkspaceStore(conf('workspaces.json'), data => writeJson('workspaces.json', data))

async function loadPrefs() {
	const prefs = await readJson(conf('prefs.json'), {})
	return {
		pinned: prefs.pinned || {},
		snoozed: prefs.snoozed || {},
		notify: { needsYou: true, done: true, ...prefs.notify },
		lastFolder: prefs.lastFolder || null,
		lastHarness: ['agy', 'codex'].includes(prefs.lastHarness) ? prefs.lastHarness : 'claude',
		voiceio: prefs.voiceio || null,
		peers: Array.isArray(prefs.peers) ? prefs.peers : [],
	}
}

function sanitizePeers(raw) {
	if (!Array.isArray(raw)) throw new Error('Peers must be a list.')
	const out = []
	const seen = new Set()
	for (const item of raw.slice(0, 16)) {
		const url = String(item?.url || '').trim().replace(/\/+$/, '')
		if (!url || !isAllowedOrigin(url)) throw new Error(`Peer URL not allowed: ${url || '(empty)'}`)
		if (seen.has(url)) continue
		seen.add(url)
		const label = String(item?.label || '').trim().slice(0, 32)
		if (!label) continue
		const rawId = String(item?.id || label).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 28)
		const id = rawId && rawId !== 'primary' ? rawId : `peer-${out.length + 1}`
		const role = ['prs', 'ops', 'local', 'dev'].includes(item?.role) ? item.role : 'dev'
		out.push({ id, label, url, role })
	}
	return out
}

function validateVoiceioUrl(raw) {
	const trimmed = String(raw || '').trim().replace(/\/+$/, '')
	if (!trimmed) return null
	let parsed
	try {
		parsed = new URL(trimmed)
	} catch {
		throw new Error('voiceio URL is not a valid URL.')
	}
	if (parsed.username || parsed.password || parsed.search || parsed.hash) {
		throw new Error('voiceio URL must not contain credentials, query strings, or fragments.')
	}
	const host = parsed.hostname.toLowerCase()
	const isTsNet = parsed.protocol === 'https:' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(host)
	const isLocal = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && (host === '127.0.0.1' || host === 'localhost')
	if (!isTsNet && !isLocal) {
		throw new Error('voiceio URL must be https://*.ts.net or http://127.0.0.1 / http://localhost.')
	}
	return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
}

function voiceioConfig(prefs) {
	const envUrl = process.env.BOARD_VOICEIO_URL ? process.env.BOARD_VOICEIO_URL.trim() : ''
	const rawUrl = envUrl || prefs?.voiceio?.url || ''
	if (!rawUrl) return null
	let url
	try {
		url = validateVoiceioUrl(rawUrl)
	} catch {
		return null
	}
	if (!url) return null
	const token = process.env.BOARD_VOICEIO_TOKEN ?? prefs?.voiceio?.token ?? ''
	return { url, token: String(token || ''), fromEnv: Boolean(envUrl) }
}

async function loadSecret() {
	const file = conf('cookie-secret')
	try {
		return (await fs.readFile(file, 'utf8')).trim()
	} catch {
		const secret = crypto.randomBytes(32).toString('hex')
		await fs.mkdir(CONF_DIR, { recursive: true, mode: 0o700 })
		await fs.writeFile(file, secret, { mode: 0o600 })
		return secret
	}
}

async function loadVapid() {
	const saved = await readJson(conf('vapid.json'))
	if (saved) return saved
	const keys = generateVapidKeys()
	await writeJson('vapid.json', keys)
	return keys
}

const SECRET = await loadSecret()
const VAPID = await loadVapid()

// ---------- CORS & auth: one passcode (scrypt hash on disk), signed cookie OR Bearer token, lockout after failures

function isAllowedOrigin(origin) {
	if (!origin) return false
	if (EXTRA_ORIGINS.has(origin)) return true
	return ALLOWED_ORIGIN_RES.some((re) => re.test(origin))
}

function corsHeaders(req) {
	const origin = req.headers.origin
	if (!origin) return {}
	if (!isAllowedOrigin(origin)) return { vary: 'Origin' }
	return {
		'access-control-allow-origin': origin,
		'access-control-allow-credentials': 'true',
		'access-control-allow-headers': 'Content-Type, X-Board, Authorization',
		'access-control-allow-methods': 'GET, POST, OPTIONS',
		vary: 'Origin',
	}
}

function isPlainLocalHttp(req) {
	const host = (req.headers.host || '').split(':')[0]
	const isLocal = host === 'localhost' || host === '127.0.0.1'
	const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
	return isLocal && proto !== 'https' && !req.socket?.encrypted
}

const failures = []
const LOCK_AFTER = 5
const LOCK_MS = 15 * 60 * 1000

// The passcode hash is part of the signature, so setting a new passcode logs out every device.
function sign(expiry, passHash) {
	return crypto.createHmac('sha256', SECRET).update(`${expiry}.${passHash}`).digest('hex')
}

function verifyToken(value, pass) {
	if (!pass || !value) return false
	const [expiry, mac] = value.split('.')
	if (!expiry || !mac || Number(expiry) < Date.now()) return false
	const want = Buffer.from(sign(expiry, pass.hash))
	const got = Buffer.from(mac)
	return want.length === got.length && crypto.timingSafeEqual(want, got)
}

async function isAuthed(req) {
	const pass = await readJson(conf('passcode.json'))
	if (!pass) return false
	const cookieVal = (req.headers.cookie || '').match(/(?:^|;\s*)board=([^;]+)/)?.[1]
	if (cookieVal && verifyToken(cookieVal, pass)) return true
	const auth = req.headers.authorization || ''
	const bearer = auth.match(/^Bearer\s+(\S+)$/i)?.[1]
	if (bearer && verifyToken(bearer, pass)) return true
	return false
}

async function login(passcode, req) {
	const now = Date.now()
	while (failures.length && failures[0] < now - LOCK_MS) failures.shift()
	if (failures.length >= LOCK_AFTER) return { error: 'Too many wrong passcodes. Try again in 15 minutes.' }
	const pass = await readJson(conf('passcode.json'))
	if (!pass) return { error: 'No passcode is set. Run set-passcode on this machine first.' }
	const hash = crypto.scryptSync(String(passcode || ''), Buffer.from(pass.salt, 'hex'), 32)
	if (!crypto.timingSafeEqual(hash, Buffer.from(pass.hash, 'hex'))) {
		failures.push(now)
		return { error: 'Wrong passcode.' }
	}
	failures.length = 0
	const expiry = now + COOKIE_DAYS * 24 * 3600 * 1000
	const token = `${expiry}.${sign(expiry, pass.hash)}`
	const secure = isPlainLocalHttp(req) ? '' : 'Secure; '
	return {
		token,
		cookie: `board=${token}; Path=/; HttpOnly; ${secure}SameSite=Strict; Max-Age=${COOKIE_DAYS * 24 * 3600}`,
	}
}

// ---------- tmux and Claude Code state

async function tmux(...args) {
	const env = process.env.LANG ? process.env : { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }
	const { stdout } = await run('tmux', args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024, env })
	return stdout
}

const PANE_FIELDS = ['pane_id', 'session_name', 'window_index', 'pane_current_path', 'pane_current_command', 'pane_width', 'window_activity', 'session_created', 'pane_title', 'pane_tty', 'session_id', 'pid', 'window_id', 'synchronize-panes']
// tmux 3.8+ on macOS replaces control/non-ASCII chars (including \t) with '_' when LANG/LC_ALL is unset (C locale).
// Use a pure printable ASCII delimiter so parsing works across every OS, locale, and tmux version.
const PANE_ASCII_SEP = '::BOARDSEP::'

async function listPanes() {
	try {
		const out = await tmux('list-panes', '-a', '-F', PANE_FIELDS.map((f) => `#{${f}}`).join(PANE_ASCII_SEP))
		return out
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((line) => {
				const parts = line.split(PANE_ASCII_SEP)
				const [id, session, window, cwd = HOME, command = '', width = '80', activity = '0', created = '0', title = ''] = parts
				const [tty, sessionId, serverPid, windowId, sync] = parts.slice(-5)
				const terminalId = crypto.createHash('sha256').update([serverPid, sessionId, windowId, created, id].join(':')).digest('hex').slice(0, 20)
				return { id, session, window, tty, cwd: cwd || HOME, command, width: Number(width) || 80, activity: Number(activity) * 1000, created: Number(created) * 1000, title, sessionId, serverPid, windowId, terminalId, synchronized: sync === '1' }
			})
			.filter((p) => p.id && p.session)
	} catch {
		return [] // no tmux server running yet
	}
}

// hook.sh keeps the first 8 KB of each hook event. Top-level fields come before any tool output,
// so these short string fields are inside the kept part.
function field(raw, name) {
	const match = raw.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`))
	if (!match) return null
	try {
		return JSON.parse(`"${match[1]}"`)
	} catch {
		return match[1]
	}
}

async function readHookFile(file, since) {
	try {
		const [raw, stat] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)])
		// tmux reuses pane ids after a restart, so a file older than the session is stale.
		return stat.mtimeMs >= since ? { raw, at: stat.mtimeMs } : null
	} catch {
		return null
	}
}

const TOOL_DETAIL = ['command', 'file_path', 'pattern', 'description', 'url', 'query', 'prompt']

function statusOf(pane, hook) {
	if (SHELLS.has(pane.command)) return { status: 'shell', note: 'No program running' }
	if (!hook) return { status: 'running', note: pane.command }
	const event = field(hook.raw, 'hook_event_name')
	if (event === 'Notification') {
		const message = field(hook.raw, 'message') || ''
		if (field(hook.raw, 'notification_type') === 'idle_prompt' || /waiting for your input/i.test(message))
			return { status: 'done', note: 'Waiting for your next prompt' }
		return { status: 'needs-you', note: message || 'Needs your answer' }
	}
	if (event === 'Stop') return { status: 'done', note: 'Finished its turn' }
	if (event === 'SessionStart') return { status: 'done', note: 'Ready' }
	if (event === 'SessionEnd') return { status: 'running', note: pane.command }
	const tool = field(hook.raw, 'tool_name')
	if (!tool) return { status: 'working', note: 'Thinking' }
	const detail = TOOL_DETAIL.map((key) => field(hook.raw, key)).find(Boolean)
	const note = detail ? `${tool}: ${detail.split('\n')[0].slice(0, 160)}` : tool
	return { status: 'working', note: event === 'PostToolUse' ? `Last tool · ${note}` : note }
}

const branchCache = new Map()
async function branchOf(cwd) {
	const hit = branchCache.get(cwd)
	if (hit && hit.at > Date.now() - 20_000) return hit.branch
	let branch = null
	try {
		const { stdout } = await run('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 2000 })
		branch = stdout.trim() || null
	} catch {}
	branchCache.set(cwd, { at: Date.now(), branch })
	return branch
}

// ---------- GitHub PR & CI status (cached 30 s per repo root)

const gitRootCache = new Map()
async function gitRootOf(cwd) {
	const hit = gitRootCache.get(cwd)
	if (hit && hit.at > Date.now() - 60_000) return hit.root
	let root = null
	try {
		const { stdout } = await run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { timeout: 2000 })
		root = stdout.trim() || null
	} catch {}
	gitRootCache.set(cwd, { at: Date.now(), root })
	return root
}

function summarizeChecks(rollup) {
	if (!Array.isArray(rollup) || !rollup.length) return 'none'
	let hasPending = false
	let hasPass = false
	for (const c of rollup) {
		const conclusion = String(c.conclusion || '').toUpperCase()
		const status = String(c.status || '').toUpperCase()
		const state = String(c.state || '').toUpperCase()
		if (['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(conclusion) || ['FAILURE', 'ERROR'].includes(state)) {
			return 'fail'
		}
		if (['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING', 'REQUESTED'].includes(status) || ['PENDING', 'EXPECTED'].includes(state) || (!conclusion && !state)) {
			hasPending = true
		} else if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(conclusion) || state === 'SUCCESS') {
			hasPass = true
		}
	}
	if (hasPending) return 'pending'
	if (hasPass) return 'pass'
	return 'none'
}

const prCache = new Map()
async function prsForRoot(root) {
	const hit = prCache.get(root)
	if (hit && hit.at > Date.now() - 30_000) return hit.prs
	let prs = []
	try {
		const { stdout } = await run(
			'gh',
			['pr', 'list', '--author', '@me', '--state', 'open', '--limit', '30', '--json', 'number,title,headRefName,url,isDraft,statusCheckRollup'],
			{ cwd: root, timeout: 5000, maxBuffer: 2 * 1024 * 1024 },
		)
		const parsed = JSON.parse(stdout || '[]')
		prs = parsed.map((pr) => ({
			number: pr.number,
			title: pr.title,
			headRefName: pr.headRefName,
			url: pr.url,
			isDraft: Boolean(pr.isDraft),
			checks: summarizeChecks(pr.statusCheckRollup),
		}))
	} catch {}
	prCache.set(root, { at: Date.now(), prs })
	return prs
}

function projectOf(cwd) {
	const rel = path.relative(WORK_ROOT, cwd)
	if (rel.startsWith('..') || path.isAbsolute(rel)) return path.basename(cwd) || cwd
	const [first, second] = rel.split(path.sep)
	if (first === 'worktrees' && second) return second
	if (!first || (SUBREPOS.size && !SUBREPOS.has(first))) return ROOT_LABEL
	return first
}

// Claude Code / agy put a short task summary in the terminal title, behind a spinner glyph.
function cleanTitle(title) {
	const text = (title || '').replace(/^[^\p{L}\p{N}]+/u, '').trim()
	if (!text || text === os.hostname() || /^(?:claude(?: code)?|agy|antigravity|codex)$/i.test(text)) return null
	return text
}

// Read the open question from the screen: the numbered options, the question above them and a few
// lines of context. The fingerprint lets a quick answer check that the question has not changed.
function parsePrompt(screen) {
	const lines = screen.split('\n').map((line) => line.replace(/[│┃]/g, ' ').replace(/\s+$/, ''))
	const optionRe = /^\s*(?:[❯›>]\s*)?(\d)\.\s+(.*)$/
	let last = -1
	for (let i = lines.length - 1; i >= 0 && last < 0; i--) if (optionRe.test(lines[i])) last = i
	if (last < 0) return null
	let first = last
	while (first > 0 && !(optionRe.exec(lines[first])?.[1] === '1')) first--
	if (optionRe.exec(lines[first])?.[1] !== '1') return null
	const options = []
	for (let i = first; i < lines.length; i++) {
		const match = optionRe.exec(lines[i])
		const text = lines[i].trim()
		if (match) options.push({ key: match[1], label: match[2].trim() })
		else if (i > last && (!text || /^(esc|enter|tab)\b/i.test(text))) break
		else if (text) options[options.length - 1].label += ` ${text}`
	}
	const isRule = (line) => /^\s*[─━═╌┄\-]{8,}\s*$/.test(line)
	const isSolidRule = (line) => /^\s*[─━═]{8,}\s*$/.test(line)
	let question = null
	const context = []
	for (let i = first - 1; i >= 0 && context.length < 8; i--) {
		if (isSolidRule(lines[i])) break
		if (isRule(lines[i]) || !lines[i].trim()) continue
		if (!question) question = lines[i].trim()
		else context.unshift(lines[i].trim())
	}
	const fingerprint = crypto
		.createHash('sha1')
		.update(JSON.stringify([question, context, options]))
		.digest('hex')
		.slice(0, 12)
	return { kind: 'choice', question, context: context.slice(-6), options, fingerprint }
}

async function readPrompt(paneId, harness = 'claude', agyStateData = null, agyHookData = null) {
	try {
		const screen = await tmux('capture-pane', '-p', '-J', '-t', paneId)
		if (harness === 'agy') return parseAgyPrompt(screen, agyStateData, agyHookData, parsePrompt)
		return parsePrompt(screen)
	} catch {
		return null
	}
}

async function readPaneStateFiles(pane) {
	if (pane.transport === 'cmux') return {}
	const key = pane.id.replace('%', '')
	const [hook, promptHook, agyStateFile, agyHookFile, agyPromptFile] = await Promise.all([
		readHookFile(path.join(STATE_DIR, `${key}.json`), pane.created),
		readHookFile(path.join(STATE_DIR, `${key}.prompt.json`), pane.created),
		readHookFile(path.join(STATE_DIR, `${key}.agy.json`), pane.created),
		readHookFile(path.join(STATE_DIR, `${key}.agy-hook.json`), pane.created),
		readHookFile(path.join(STATE_DIR, `${key}.agy-prompt.json`), pane.created),
	])
	return { hook, promptHook, agyStateFile, agyHookFile, agyPromptFile }
}

function detectHarness(pane, files) {
	if (pane.transport === 'cmux') return ['agy','antigravity'].includes(pane.command) ? 'agy' : pane.command
	if (SHELLS.has(pane.command)) return 'shell'
	const launch = launched.get(pane.id)
	if (pane.command === 'codex' || (launch?.harness === 'codex' && /^(node|codex[-.].*)$/.test(pane.command))) return 'codex'
	if (isAgyPane(pane, files.agyStateFile, files.agyHookFile, launch)) return 'agy'
	if (files.hook || pane.command === 'claude' || /^\d+\.\d+/.test(pane.command) || (launch && (!launch.harness || launch.harness === 'claude'))) return 'claude'
	return 'shell'
}

// A content-based marker survives restarts and ignores status or tool-only updates.
function replyId(t) {
	const reply = t?.items.findLast((item) => item.kind === 'assistant')
	return reply ? crypto.createHash('sha256').update(JSON.stringify([reply.at, reply.n, reply.text])).digest('hex').slice(0, 20) : null
}

async function captureAgent(pane) {
	if (pane.transport === 'cmux') return cmuxRequest('screen', pane)
	return tmux('capture-pane', '-p', '-J', '-t', pane.id)
}

async function sessions() {
	const [tmuxPanes, prefs, defaults, agyCatalog, direct] = await Promise.all([listPanes(), loadPrefs(), claudeDefaults(), getAgyCatalog(), cmuxPanes()])
	const panes = tmuxPanes.concat(direct)
	const roots = await Promise.all(panes.map((p) => gitRootOf(p.cwd)))
	const uniqueRoots = [...new Set(roots.filter(Boolean))]
	const prEntries = await Promise.all(uniqueRoots.map(async (r) => [r, await prsForRoot(r)]))
	const prsByRoot = new Map(prEntries)
	return Promise.all(
		panes.map(async (pane, idx) => {
			const nonShell = !SHELLS.has(pane.command)
			const [files, branch] = await Promise.all([readPaneStateFiles(pane), branchOf(pane.cwd)])
			const harness = detectHarness(pane, files)
			const agyStateData = harness === 'agy' ? safeJson(files.agyStateFile?.raw) : null
			const agyHookData = harness === 'agy' ? safeJson(files.agyHookFile?.raw) : null
			const agyPromptData = harness === 'agy' ? safeJson(files.agyPromptFile?.raw) : null
			const tx = nonShell ? await transcriptState(pane, { harness, files, agyStateData, agyHookData }).catch(() => ({ file: null, t: null })) : { file: null, t: null }

			let { status, note } = harness === 'codex'
				? codexStatus(await captureAgent(pane).catch(() => ''))
				: pane.transport === 'cmux' ? {status:'running',note:'Running in cmux'}
				: harness === 'agy'
					? agyStatusOf(pane, files.agyStateFile, files.agyHookFile, launched.get(pane.id))
					: statusOf(pane, files.hook)

			// Detect expired Claude login instead of leaving the card stuck on "working: Thinking".
			if (!pane.transport && harness === 'claude' && ((status === 'working' && note === 'Thinking') || status === 'running')) {
				try {
					const screenTail = await tmux('capture-pane', '-p', '-J', '-t', pane.id)
					if (CLAUDE_LOGIN_EXPIRED_RE.test(screenTail)) {
						status = 'needs-you'
						note = 'Login expired — run /login'
					}
				} catch {}
			}

			const subagents = pane.transport === 'cmux' ? [] :
				harness === 'claude'
					? await subagentsOf(pane, tx.file).catch(() => [])
					: harness === 'agy'
						? (await agySubagentsOf(pane, agyStateData, tx.file).catch(() => [])).map(({ _brief, ...pub }) => pub)
						: []
			const activeSubagents = subagents.filter((a) => a.status === 'running').length

			const snoozedUntil = prefs.snoozed[pane.session] > Date.now() ? prefs.snoozed[pane.session] : null
			const root = roots[idx]
			const pr = root && branch && branch !== 'HEAD' ? (prsByRoot.get(root) || []).find((p) => p.headRefName === branch) || null : null

			let mState = { model: null, modelId: null, effort: null, pendingSwitch: null }
			if (harness === 'codex') {
				mState = codexModelState(pane, tx.t)
				const active = tx.t?.items.at(-1)
				if (status === 'working' && active?.kind === 'tool' && active.status === 'running') {
					note = [active.name, active.summary].filter(Boolean).join(': ')
				}
			} else if (harness === 'agy') {
				mState = agyModelStateSync(pane, agyStateData, tx.t, agyCatalog, launched.get(pane.id), pendingSwitch.get(pane.id))
			} else if (harness === 'claude') {
				mState = modelStateSync(pane, tx.t, defaults)
			}

			const contextPct = harness === 'codex' ? tx.t?.contextPct ?? null :
				harness === 'agy' && typeof agyStateData?.context_window?.used_percentage === 'number'
					? Math.round(agyStateData.context_window.used_percentage)
					: null
			const costUsd =
				harness === 'agy' && typeof agyStateData?.cost?.total_usd === 'number'
					? Math.round(agyStateData.cost.total_usd * 100) / 100
					: null
			const title =
				harness === 'agy' ? (agyStateData?.conversation_title || '').trim() || cleanTitle(pane.title) : cleanTitle(pane.title)
			const lastPrompt = harness === 'codex' ? tx.t?.lastPrompt || null :
				harness === 'agy'
					? String(agyPromptData?.lastUserInput || agyHookData?.lastUserInput || '').trim().slice(0, 300) || null
					: files.promptHook
						? field(files.promptHook.raw, 'prompt')?.slice(0, 300) || null
						: null

			return {
				id: pane.id,
				transport: pane.transport,
				session: pane.session,
				created: pane.created,
				terminalId: pane.terminalId,
				// The same pane resolves on any device regardless of peer URL,
				// local node ID or primary. No terminal data goes into the replica.
				workspaceKey: crypto.createHmac('sha256', SECRET).update('workspace:' + pane.terminalId).digest('hex').slice(0, 32),
				replyId: replyId(tx.t),
				threadId: harness === 'codex' ? tx.t?.threadId : undefined,
				window: pane.window,
				command: pane.command,
				harness,
				width: pane.width,
				cwd: pane.cwd.startsWith(HOME) ? `~${pane.cwd.slice(HOME.length)}` : pane.cwd,
				project: projectOf(pane.cwd),
				branch,
				pr,
				status,
				note,
				title,
				lastPrompt,
				changedAt: Math.max(files.agyStateFile?.at || 0, files.agyHookFile?.at || 0, files.hook?.at || 0, pane.activity),
				pinned: Boolean(prefs.pinned[pane.session]),
				snoozedUntil,
				prompt: status === 'needs-you' && harness !== 'codex' ? await readPrompt(pane.id, harness, agyStateData, agyHookData) : null,
				model: mState.model,
				modelId: mState.modelId || null,
				effort: mState.effort,
				pendingSwitch: mState.pendingSwitch,
				pendingBang: pendingBang.get(pane.id) || [],
				subagents,
				activeSubagents,
				contextPct,
				costUsd,
			}
		}),
	)
}

async function health() {
	const info = { cpus: os.cpus().length, load: os.loadavg()[0], uptime: os.uptime(), host: os.hostname() }
	try {
		const meminfo = await fs.readFile('/proc/meminfo', 'utf8')
		const kb = (key) => Number(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1] || 0)
		info.memTotal = kb('MemTotal') * 1024
		info.memUsed = (kb('MemTotal') - kb('MemAvailable')) * 1024
	} catch {
		info.memTotal = os.totalmem()
		info.memUsed = os.totalmem() - os.freemem()
	}
	try {
		const { stdout } = await run('df', ['-kP', HOME], { timeout: 2000 })
		const cols = stdout.trim().split('\n').pop().split(/\s+/)
		info.diskTotal = Number(cols[1]) * 1024
		info.diskUsed = Number(cols[2]) * 1024
	} catch {}
	return info
}

async function folders() {
	const list = [WORK_ROOT, ...[...SUBREPOS].map((repo) => path.join(WORK_ROOT, repo))]
	try {
		for (const entry of await fs.readdir(path.join(WORK_ROOT, 'worktrees'), { withFileTypes: true }))
			if (entry.isDirectory()) list.push(path.join(WORK_ROOT, 'worktrees', entry.name))
	} catch {}
	for (const extra of (process.env.BOARD_FOLDERS || '').split(':').filter(Boolean)) list.push(extra)
	const existing = []
	for (const dir of list) {
		try {
			if ((await fs.stat(dir)).isDirectory() && !existing.includes(dir)) existing.push(dir)
		} catch {}
	}
	return existing
}

async function hasWhisper() {
	try {
		await fs.access(path.join(WHISPER_DIR, 'whisper-cli'))
		await fs.access(WHISPER_MODEL)
		return true
	} catch {
		return false
	}
}

function shellQuote(val) {
	return `'${String(val).replace(/'/g, `'\\''`)}'`
}

// Serialize tmux writes per pane so replies, key presses, and queued /model switches never interleave.
const paneQueues = new Map()
function enqueuePane(paneId, fn) {
	const prev = paneQueues.get(paneId) || Promise.resolve()
	const next = prev.catch(() => {}).then(fn)
	const cleanup = next.catch(() => {}).finally(() => {
		if (paneQueues.get(paneId) === cleanup) paneQueues.delete(paneId)
	})
	paneQueues.set(paneId, cleanup)
	return next
}

async function sendText(paneId, text) {
	if (text) {
		const bufName = `board-${crypto.randomBytes(4).toString('hex')}`
		await tmux('set-buffer', '-b', bufName, '--', text)
		await tmux('paste-buffer', '-d', '-p', '-b', bufName, '-t', paneId)
		await new Promise((resolve) => setTimeout(resolve, 120))
	}
	await tmux('send-keys', '-t', paneId, 'Enter')
}

async function sendBang(paneId, cmd, isShell = false) {
	if (isShell) {
		await sendText(paneId, cmd)
		return
	}
	await tmux('send-keys', '-t', paneId, 'C-u')
	await new Promise((resolve) => setTimeout(resolve, 80))
	await tmux('send-keys', '-t', paneId, '-l', '!')
	await new Promise((resolve) => setTimeout(resolve, 150))
	const bufName = `board-${crypto.randomBytes(4).toString('hex')}`
	await tmux('set-buffer', '-b', bufName, '--', cmd)
	await tmux('paste-buffer', '-d', '-p', '-b', bufName, '-t', paneId)
	await new Promise((resolve) => setTimeout(resolve, 150))
	await tmux('send-keys', '-t', paneId, 'Enter')
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'please', 'can', 'you', 'could', 'from', 'into', 'about', 'what', 'how', 'why'])
function autoName(prompt) {
	const words = (prompt || '')
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, ' ')
		.split(/\s+/)
		.filter((word) => word.length > 2 && !STOP_WORDS.has(word))
		.slice(0, 3)
	return `${(words.join('-') || 'session').slice(0, 24)}-${crypto.randomBytes(2).toString('hex')}`
}

// ---------- model and effort

// Model and effort a session was started with, by pane id. Flags apply to that session only.
const launched = new Map()
// A switch asked for while Claude is busy, by pane id: applied when its turn ends.
const pendingSwitch = new Map()
// Panes currently executing an applySwitch inside watch(), to avoid double-triggering.
const switchingPanes = new Set()
// Shell (!) commands queued while a permission/choice prompt (needs-you) is open, by pane id.
const pendingBang = new Map()
// Panes currently draining a queued bang command inside watch().
const bangingPanes = new Set()

const savedRuntime = await readJson(conf('runtime.json'), null)
if (savedRuntime?.launched) for (const [k, v] of Object.entries(savedRuntime.launched)) launched.set(k, v)
if (savedRuntime?.pendingSwitch) for (const [k, v] of Object.entries(savedRuntime.pendingSwitch)) pendingSwitch.set(k, v)
if (savedRuntime?.pendingBang) {
	for (const [k, v] of Object.entries(savedRuntime.pendingBang)) {
		if (Array.isArray(v) && v.length) pendingBang.set(k, v)
	}
}

let runtimeSaveTimer = null
function persistRuntime() {
	clearTimeout(runtimeSaveTimer)
	runtimeSaveTimer = setTimeout(() => {
		writeJson('runtime.json', {
			launched: Object.fromEntries(launched),
			pendingSwitch: Object.fromEntries(pendingSwitch),
			pendingBang: Object.fromEntries(pendingBang),
		}).catch(() => {})
	}, 150)
	runtimeSaveTimer.unref?.()
}

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1)

function normalizeModelKey(idOrAlias) {
	return String(idOrAlias || '')
		.trim()
		.replace(/\s*\([^)]*\)\s*$/, '')
		.replace(/\[[^\]]*\]$/, '')
		.replace(/-\d{8}$/, '')
		.toLowerCase()
}

function modelFamily(idOrAlias) {
	const norm = normalizeModelKey(idOrAlias)
	const m = /^claude-([a-z]+)/.exec(norm) || /^([a-z]+)/.exec(norm)
	return m && MODELS.has(m[1]) ? m[1] : null
}

function modelLabel(idOrAlias) {
	const clean = normalizeModelKey(idOrAlias)
	const match = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(clean)
	if (match) return `${capitalize(match[1])} ${match[2]}.${match[3]}`
	return clean ? capitalize(clean) : null
}

async function claudeDefaults() {
	const settings = await readJson(path.join(HOME, '.claude', 'settings.json'), {})
	return { model: settings.model || null, effortLevel: settings.effortLevel || null, modelSettings: settings.modelSettings || {} }
}

// Effort is saved per model id; match exact normalized key first, then newest saved id of that family.
function effortFor(defaults, modelIdOrAlias) {
	const norm = normalizeModelKey(modelIdOrAlias)
	const entries = Object.entries(defaults.modelSettings || {})
	for (const [k, v] of entries) {
		if (normalizeModelKey(k) === norm && v?.effortLevel) return v.effortLevel
	}
	const fam = modelFamily(norm)
	if (fam) {
		const match = entries
			.filter(([k, v]) => modelFamily(k) === fam && v?.effortLevel)
			.sort(([a], [b]) => a.localeCompare(b))
			.pop()
		if (match) return match[1].effortLevel
	}
	return defaults.effortLevel || null
}

function modelStateSync(pane, t, defaults) {
	const start = launched.get(pane.id) || {}
	const modelKey = t?.modelId || start.model || defaults.model
	const effort = t?.effort || (!t?.modelChanged && start.effort) || effortFor(defaults, modelKey) || 'default'
	return {
		model: t?.model || modelLabel(start.model || defaults.model) || 'Default',
		modelId: modelKey || null,
		effort,
		pendingSwitch: pendingSwitch.get(pane.id) || null,
	}
}

function codexModelState(pane, t) {
	const start = launched.get(pane.id)
	const model = t?.model || start?.model || null
	return { model, modelId: model, effort: t?.effort || start?.effort || null, pendingSwitch: null }
}

async function modelState(pane, t) {
	const files = await readPaneStateFiles(pane)
	const harness = detectHarness(pane, files)
	if (harness === 'codex') return codexModelState(pane, t)
	if (harness === 'agy') {
		const agyCatalog = await getAgyCatalog()
		return agyModelStateSync(pane, safeJson(files.agyStateFile?.raw), t, agyCatalog, launched.get(pane.id), pendingSwitch.get(pane.id))
	}
	return modelStateSync(pane, t, await claudeDefaults())
}

async function captureTailLines(paneId, count = 24) {
	const raw = await tmux('capture-pane', '-p', '-J', '-t', paneId)
	return raw
		.split('\n')
		.map((l) => l.replace(/\s+$/, ''))
		.filter((l) => l.trim().length > 0)
		.slice(-count)
}

function diffAddedLines(before, after) {
	if (!before.length) return after
	// Find the longest suffix of `before` that matches a prefix of `after`, or anchor on the last matching window.
	for (let k = Math.min(before.length, after.length); k >= 1; k--) {
		let match = true
		for (let i = 0; i < k; i++) {
			if (before[before.length - k + i] !== after[i]) {
				match = false
				break
			}
		}
		if (match) return after.slice(k)
	}
	// Fallback: strip any leading lines identical to `before` from the top.
	const beforeSet = new Set(before)
	const fresh = after.filter((l) => !beforeSet.has(l))
	return fresh.length ? fresh : after.slice(-6)
}

function hasIdlePrompt(lines) {
	return lines.slice(-5).some((l) => /^\s*❯/.test(l))
}

function hasSwitchDialog(text) {
	return /Switch model\?|switch to|effort/i.test(text) && /^\s*(?:[❯›>]\s*)?1\.\s+Yes\b/im.test(text)
}

// Mid-conversation, /model asks "Switch model?" because cached history must be re-read.
// Diff against pre-switch screen lines so prior switches never trigger a false early return,
// and wait until the dialog closes and the idle prompt returns before sending any follow-up command.
async function confirmSwitch(paneId, kind, beforeLines) {
	const doneRe = kind === 'model' ? /(?:Set model to|Kept model as)/i : /(?:Set effort level to|Kept effort)/i
	const errRe = /(?:not supported|invalid (?:model|effort)|unknown model|failed to set)/i
	let dialogConfirmedAt = 0
	let retriedEnter = false
	for (let i = 0; i < 16; i++) {
		await new Promise((resolve) => setTimeout(resolve, 250))
		const nowLines = await captureTailLines(paneId, 24)
		const fullTail = nowLines.join('\n')
		const addedText = diffAddedLines(beforeLines, nowLines).join('\n')
		if (hasSwitchDialog(fullTail)) {
			if (!dialogConfirmedAt) {
				await tmux('send-keys', '-t', paneId, '-l', '1')
				dialogConfirmedAt = Date.now()
			} else if (!retriedEnter && Date.now() - dialogConfirmedAt >= 500) {
				await tmux('send-keys', '-t', paneId, 'Enter')
				retriedEnter = true
			}
			continue
		}
		if (errRe.test(addedText)) {
			const warnLine = addedText.split('\n').find((l) => errRe.test(l))?.trim() || 'Claude reported a switch warning.'
			return { confirmed: false, warning: warnLine }
		}
		if (doneRe.test(addedText)) {
			await new Promise((resolve) => setTimeout(resolve, 180))
			return { confirmed: true, warning: null }
		}
		if (dialogConfirmedAt && hasIdlePrompt(nowLines)) {
			await new Promise((resolve) => setTimeout(resolve, 180))
			return { confirmed: true, warning: null }
		}
	}
	return { confirmed: false, warning: null }
}

// Claude Code's /model and /effort also save the choice as the default for new sessions.
async function applySwitch(paneId, { model, effort }) {
	let confirmed = true
	const warnings = []
	if (model) {
		const before = await captureTailLines(paneId, 24)
		await tmux('send-keys', '-t', paneId, 'C-u')
		await new Promise((resolve) => setTimeout(resolve, 60))
		await sendText(paneId, `/model ${model}`)
		const res = await confirmSwitch(paneId, 'model', before)
		confirmed = confirmed && res.confirmed
		if (res.warning) warnings.push(res.warning)
	}
	if (effort) {
		const before = await captureTailLines(paneId, 24)
		await tmux('send-keys', '-t', paneId, 'C-u')
		await new Promise((resolve) => setTimeout(resolve, 60))
		await sendText(paneId, `/effort ${effort}`)
		const res = await confirmSwitch(paneId, 'effort', before)
		confirmed = confirmed && res.confirmed
		if (res.warning) warnings.push(res.warning)
	}
	return { confirmed, warning: warnings.join(' ') || null }
}

// Antigravity (agy) applies /model and /effort directly without Claude's confirmation dialog.
async function applyAgySwitch(paneId, { model, effort }) {
	const warnings = []
	const errRe = /(?:not supported|invalid (?:model|effort)|unknown model|failed to set|not found)/i
	if (model) {
		const before = await captureTailLines(paneId, 16).catch(() => [])
		await tmux('send-keys', '-t', paneId, 'C-u')
		await new Promise((resolve) => setTimeout(resolve, 60))
		await sendText(paneId, `/model ${model}`)
		await new Promise((resolve) => setTimeout(resolve, 350))
		const after = await captureTailLines(paneId, 16).catch(() => [])
		const added = diffAddedLines(before, after).join('\n')
		if (errRe.test(added)) {
			const warnLine = added.split('\n').find((l) => errRe.test(l))?.trim()
			if (warnLine) warnings.push(warnLine)
		}
	}
	const modelEncodesEffort = Boolean(model && effort && model.toLowerCase().endsWith(`-${effort.toLowerCase()}`))
	if (effort && !modelEncodesEffort) {
		const before = await captureTailLines(paneId, 16).catch(() => [])
		await tmux('send-keys', '-t', paneId, 'C-u')
		await new Promise((resolve) => setTimeout(resolve, 60))
		await sendText(paneId, `/effort ${effort}`)
		await new Promise((resolve) => setTimeout(resolve, 350))
		const after = await captureTailLines(paneId, 16).catch(() => [])
		const added = diffAddedLines(before, after).join('\n')
		if (errRe.test(added)) {
			const warnLine = added.split('\n').find((l) => errRe.test(l))?.trim()
			if (warnLine) warnings.push(warnLine)
		}
	}
	const prev = launched.get(paneId) || {}
	launched.set(paneId, { ...prev, harness: 'agy', ...(model ? { model } : {}), ...(effort ? { effort } : {}) })
	persistRuntime()
	return { confirmed: warnings.length === 0, warning: warnings.join(' ') || null }
}

const resuming = new Set()
async function newSession(fields, pictures) {
	const id = fields.harness === 'codex' && fields.resumeId
	if (!id) return launchSession(fields, pictures)
	if (resuming.has(id)) throw new Error('That conversation is already opening.')
	resuming.add(id)
	try { return await launchSession(fields, pictures) }
	finally { setTimeout(() => resuming.delete(id), 10000).unref() }
}

async function launchSession({ harness = 'claude', name, folder, prompt, mode = harness === 'claude' ? 'auto' : defaultMode, resume, resumeId, cols, model, effort }, picturePaths = []) {
	const prefs = await loadPrefs()
	if (mode === 'full' && !fullAccess) throw new Error('Full access is disabled on this machine.')
	if (!['claude', 'agy', 'codex'].includes(harness)) throw new Error('Pick Claude, Gemini or Codex.')
	name = (name || '').trim() || autoName(prompt)
	folder = folder || prefs.lastFolder || WORK_ROOT
	if (!NAME_RE.test(name)) throw new Error('Name: use 1 to 30 lowercase letters, digits or dashes.')
	if (!(await folders()).includes(folder)) throw new Error('Pick a folder from the list.')
	let command
	if (harness === 'codex') {
		const { bin, info } = await codexInfo(true)
		if (resume && !resumeId) throw new Error('Select a specific Codex conversation.')
		if (resumeId) {
			const [choices, writers] = await Promise.all([codexThreads(folder), codexWriters()])
			if (!writers) throw new Error('Cannot check for another writer. Check lsof on this machine.')
			if (writers.has(resumeId)) throw new Error('That Codex conversation is already open.')
			if (!choices.some(t => t.id === resumeId)) throw new Error('That Codex thread is no longer available in this folder.')
		}
		const args = codexArgs(info, { mode, model, effort, resume, resumeId })
		for (const file of picturePaths) args.push('--image', file)
		command = [bin, ...args].map(shellQuote).join(' ')
	} else if (harness === 'agy') {
		if (mode === 'acceptEdits') mode = 'accept-edits'
		if (!AGY_MODES.has(mode)) throw new Error('Pick a permission mode from the list.')
		if (model && !AGY_MODEL_RE.test(model)) throw new Error('Pick a valid Gemini/Antigravity model.')
		if (effort && !EFFORTS.has(effort)) throw new Error('Pick an effort level from the list.')
	} else {
		if (mode === 'accept-edits') mode = 'acceptEdits'
		if (!MODES.has(mode)) throw new Error('Pick a permission mode from the list.')
		if (model && !MODELS.has(model)) throw new Error('Pick a model from the list.')
		if (effort && !EFFORTS.has(effort)) throw new Error('Pick an effort level from the list.')
	}
	const exists = await tmux('has-session', '-t', `=${name}`).then(
		() => true,
		() => false,
	)
	if (exists) throw new Error(`A session named ${name} already exists.`)
	const width = Math.min(Math.max(Number(cols) || 60, 40), 250)
	// The prompt goes through a file, so no user text is ever parsed by the shell.
	if (harness === 'agy') {
		const bin = await findBinary('agy')
		if (!bin) throw new Error('Install Antigravity on this machine first.')
		command = shellQuote(bin)
		if (mode === 'full') command += ' --mode auto --dangerously-skip-permissions'
		else if (mode && mode !== 'default') command += ` --mode ${mode}`
	} else if (harness === 'claude') {
		const bin = await findBinary('claude')
		if (!bin) throw new Error('Install Claude Code on this machine first.')
		command = `${shellQuote(bin)} --permission-mode ${mode === 'full' ? 'bypassPermissions' : mode}`
	}
	if (harness !== 'codex') {
		if (model) command += ` --model ${model}`
		if (effort) command += ` --effort ${effort}`
		if (resume) command += ' --continue'
	}
	if (prompt) {
		await fs.mkdir(PROMPT_DIR, { recursive: true, mode: 0o700 })
		const file = path.join(PROMPT_DIR, `${name}-${Date.now()}.txt`)
		await fs.writeFile(file, prompt, { mode: 0o600 })
		const flag = harness === 'agy' ? ' -i' : harness === 'codex' ? ' --' : ''
		command = `p="$(cat ${shellQuote(file)})"; rm -f ${shellQuote(file)}; ${command}${flag} "$p"`
	}
	await tmux('new-session', '-d', '-s', name, '-x', String(width), '-y', '50', '-c', folder)
	await tmux('send-keys', '-t', `=${name}:`, '-l', command)
	await tmux('send-keys', '-t', `=${name}:`, 'Enter')
	await writeJson('prefs.json', { ...prefs, lastFolder: folder, lastHarness: harness })
	const pane = (await tmux('list-panes', '-t', `=${name}:`, '-F', '#{pane_id}')).trim().split('\n')[0]
	launched.set(pane, { harness, ...(model ? { model } : {}), ...(effort ? { effort } : {}) })
	persistRuntime()
	return { name, pane, harness }
}

// ---------- cross-machine session handoff

async function checkoutInfo(cwd) {
	const git = async (...args) => (await run('git', ['-C', cwd, ...args], { timeout: 3000 })).stdout.trim()
	const status = await gitSyncStatus(cwd)
	const { isRepo, dirtyCount, unpushedCount, hasUpstream } = status
	const [origin, head, branch] = await Promise.all([
		git('remote', 'get-url', 'origin').catch(() => ''),
		git('rev-parse', '--verify', 'HEAD').catch(() => ''),
		git('rev-parse', '--abbrev-ref', 'HEAD').catch(() => ''),
	])
	// Compare SSH and HTTPS remote identities without exposing remote URLs.
	const normalized = origin.replace(/^[a-z]+:\/\//i, '').replace(/^[^/]*@/, '').replace(':', '/').replace(/\.git\/?$/, '')
	const repo = normalized ? crypto.createHash('sha256').update(normalized).digest('hex') : null
	return { isRepo, repo, head, branch, dirtyCount, unpushedCount, hasUpstream }
}

async function gitSyncStatus(cwd) {
	const info = { isRepo: false, dirtyCount: 0, dirtyFiles: [], unpushedCount: null, hasUpstream: false, recentCommits: [] }
	try {
		const { stdout: st } = await run('git', ['-C', cwd, 'status', '--porcelain'], { timeout: 2500 })
		info.isRepo = true
		const lines = st.split('\n').filter((l) => l.trim())
		info.dirtyCount = lines.length
		info.dirtyFiles = lines.slice(0, 12).map((l) => l.trim())
	} catch {
		return info
	}
	try {
		const { stdout: ahead } = await run('git', ['-C', cwd, 'rev-list', '--count', '@{u}..HEAD'], { timeout: 2500 })
		info.hasUpstream = true
		info.unpushedCount = Number(ahead.trim()) || 0
	} catch {
		info.hasUpstream = false
	}
	try {
		const { stdout: log } = await run('git', ['-C', cwd, 'log', '-n', '3', '--oneline'], { timeout: 2500 })
		info.recentCommits = log.trim().split('\n').filter(Boolean)
	} catch {}
	return info
}

function buildConversationDigest(items, fallbackScreen) {
	if (!items || !items.length) {
		const tail = (fallbackScreen || '').trim().split('\n').slice(-60).join('\n').slice(-8000)
		return { text: tail ? `Terminal snapshot:\n${tail}` : '(Empty session — no messages yet.)', files: [], turnCount: 0 }
	}
	const files = new Set()
	const turns = []
	for (const it of items) {
		if (it.kind === 'user') turns.push(`USER: ${String(it.text || '').trim().slice(0, 1200)}`)
		else if (it.kind === 'assistant') turns.push(`ASSISTANT: ${String(it.text || '').trim().slice(0, 1600)}`)
		else if (it.kind === 'tool') {
			const summary = String(it.summary || '').trim()
			if (['Edit', 'Write', 'MultiEdit', 'Read', 'NotebookEdit', 'edit_file', 'write_file', 'read_file'].includes(it.name) && summary) {
				files.add(`${it.name}: ${summary}`)
			}
			if ((it.name === 'Bash' || it.name === 'run_command') && summary) {
				turns.push(`TOOL ${it.name} (${it.status}): ${summary.slice(0, 180)}`)
			}
		}
	}
	// Keep the initial prompt (original goal) plus the latest turns within ~13 KB
	const kept = []
	if (turns.length > 16) {
		kept.push(turns[0], `... (${turns.length - 15} earlier entries omitted) ...`, ...turns.slice(-14))
	} else {
		kept.push(...turns)
	}
	let text = kept.join('\n\n')
	if (text.length > 13_500) text = text.slice(0, 1200) + '\n\n... (middle trimmed) ...\n\n' + text.slice(-11_500)
	return { text, files: [...files].slice(-20), turnCount: turns.length }
}

function handoffHeader(meta) {
	const bits = [`from **${meta.sourceNode}**`, `project \`${meta.project}\``]
	if (meta.branch) bits.push(`branch \`${meta.branch}\``)
	if (meta.pr) bits.push(`PR #${meta.pr.number} (${meta.pr.checks})`)
	const lines = [`Continue this session handed off ${bits.join(' · ')}.`]
	if (meta.git.isRepo) {
		const sync = []
		if (meta.git.dirtyCount > 0) sync.push(`${meta.git.dirtyCount} uncommitted file(s) on ${meta.sourceNode}`)
		if (meta.git.unpushedCount > 0) sync.push(`${meta.git.unpushedCount} unpushed commit(s) on ${meta.sourceNode}`)
		if (sync.length) lines.push(`Note: source repo had ${sync.join(', ')}.`)
		else if (meta.branch && meta.branch !== 'HEAD') lines.push(`Git: fetch and ensure you are on \`${meta.branch}\` if working on the same code.`)
	}
	return lines.join('\n')
}

function buildRawHandoffBrief(meta, digest) {
	const parts = [handoffHeader(meta)]
	if (digest.files.length) parts.push(`## Files touched\n${digest.files.slice(-10).map((f) => `- ${f}`).join('\n')}`)
	if (meta.git.recentCommits.length) parts.push(`## Recent commits\n${meta.git.recentCommits.map((c) => `- ${c}`).join('\n')}`)
	parts.push(`## Recent context\n${digest.text.slice(-5000)}`)
	return parts.join('\n\n')
}

function runClaudeSummary(promptText) {
	return new Promise((resolve, reject) => {
		const env = { ...process.env }
		delete env.CLAUDECODE
		const child = spawn('claude', ['-p', '--model', 'haiku', '--no-session-persistence'], {
			cwd: os.tmpdir(),
			env,
			stdio: ['pipe', 'pipe', 'pipe'],
		})
		let stdout = ''
		let stderr = ''
		let done = false
		const timer = setTimeout(() => {
			if (done) return
			done = true
			child.kill('SIGTERM')
			reject(new Error('Summary timed out'))
		}, 25_000)
		child.stdout.on('data', (d) => {
			stdout += d.toString('utf8')
			if (stdout.length > 64_000) child.kill('SIGTERM')
		})
		child.stderr.on('data', (d) => {
			stderr += d.toString('utf8')
		})
		child.on('error', (err) => {
			if (done) return
			done = true
			clearTimeout(timer)
			reject(err)
		})
		child.on('close', (code) => {
			if (done) return
			done = true
			clearTimeout(timer)
			const out = stdout.trim()
			if (code === 0 && out) resolve(out)
			else reject(new Error((stderr || out || `claude exited ${code}`).split('\n')[0].slice(0, 140)))
		})
		child.stdin.end(promptText)
	})
}

async function buildHandoff(paneId, mode = 'ai') {
	const pane = await paneOf(paneId)
	const [files, branch, root, git, defaults, agyCatalog] = await Promise.all([
		readPaneStateFiles(pane),
		branchOf(pane.cwd),
		gitRootOf(pane.cwd),
		gitSyncStatus(pane.cwd),
		claudeDefaults(),
		getAgyCatalog(),
	])
	const harness = detectHarness(pane, files)
	const agyStateData = harness === 'agy' ? safeJson(files.agyStateFile?.raw) : null
	const agyHookData = harness === 'agy' ? safeJson(files.agyHookFile?.raw) : null
	const { t } = await transcriptState(pane, { harness, files, agyStateData, agyHookData }).catch(() => ({ file: null, t: null }))
	const prs = root ? await prsForRoot(root) : []
	const pr = branch && branch !== 'HEAD' ? prs.find((p) => p.headRefName === branch) || null : null
	let fallbackScreen = ''
	if (!t?.items?.length) {
		try {
			fallbackScreen = await tmux('capture-pane', '-p', '-J', '-S', '-120', '-t', pane.id)
		} catch {}
	}
	const digest = buildConversationDigest(t?.items, fallbackScreen)
	const mState = harness === 'codex' ? codexModelState(pane, t) :
		harness === 'agy'
			? agyModelStateSync(pane, agyStateData, t, agyCatalog, launched.get(pane.id), pendingSwitch.get(pane.id))
			: modelStateSync(pane, t, defaults)
	const meta = {
		sourceNode: NODE_NAME,
		sourceRole: NODE_ROLE,
		sourceHarness: harness,
		session: pane.session,
		project: projectOf(pane.cwd),
		cwd: pane.cwd.startsWith(HOME) ? `~${pane.cwd.slice(HOME.length)}` : pane.cwd,
		branch,
		pr,
		git,
	}
	const suggestedName = `${pane.session.replace(/-[0-9a-f]{4}$/, '').slice(0, 23)}-${crypto.randomBytes(2).toString('hex')}`
	const rawBrief = buildRawHandoffBrief(meta, digest)

	let brief = rawBrief
	let summarized = false
	let fallbackReason = null
	if (mode !== 'raw' && digest.turnCount > 0) {
		const summarizePrompt = [
			'Write a crisp, high-signal handoff brief (at most 240 words) so another AI coding agent on a different machine can immediately continue this session.',
			'Use short bullet sections: **Goal**, **Done so far**, **Key files / state**, **Exact next step**, **Gotchas** (omit empty sections).',
			'Keep concrete identifiers (file paths, branch names, PR/task numbers, error messages, decisions). Drop fluff and never include secrets or raw credentials.',
			'',
			`Source machine: ${meta.sourceNode} (${meta.sourceRole})`,
			`Project: ${meta.project} | Branch: ${meta.branch || 'none'}${meta.pr ? ` | PR #${meta.pr.number} (${meta.pr.checks})` : ''}`,
			meta.git.dirtyFiles.length ? `Uncommitted files: ${meta.git.dirtyFiles.join(', ')}` : '',
			digest.files.length ? `Files touched: ${digest.files.join(', ')}` : '',
			'',
			'Session transcript excerpt:',
			digest.text,
		]
			.filter(Boolean)
			.join('\n')
		try {
			const summary = await runClaudeSummary(summarizePrompt)
			brief = `${handoffHeader(meta)}\n\n${summary}`
			summarized = true
		} catch (err) {
			fallbackReason = err.message
		}
	}

	return {
		...meta,
		summarized,
		fallbackReason,
		brief,
		suggestedName,
		model: harness !== 'claude' ? mState.modelId || '' : modelFamily(mState.model) || '',
		effort: EFFORTS.has(mState.effort) ? mState.effort : '',
	}
}

// ---------- chat: the session's conversation, read from Claude Code's own transcript

// Transcripts also hold large internal records, so each file is read once, incrementally, and only
// user and assistant records become chat items.
const transcripts = new Map()
const MAX_ITEMS = 600

function homePath(file) {
	return file?.startsWith(HOME) ? `~${file.slice(HOME.length)}` : file
}

function toolSummary(name, input = {}) {
	const first = (text) => String(text || '').split('\n')[0].slice(0, 160)
	if (name === 'Bash') return first(input.command)
	if (input.file_path) return homePath(input.file_path)
	if (input.notebook_path) return homePath(input.notebook_path)
	if (name === 'Grep' || name === 'Glob') return first(`${input.pattern}${input.path ? ` in ${homePath(input.path)}` : ''}`)
	if (name === 'TodoWrite') return `${input.todos?.length || 0} to-dos`
	if (input.description) return first(input.description)
	const value = Object.values(input).find((v) => typeof v === 'string')
	return first(value)
}

function resultText(content) {
	const text = typeof content === 'string' ? content : (content || []).map((b) => (b.type === 'text' ? b.text : `[${b.type}]`)).join('\n')
	const lines = text.split('\n')
	const sliced = lines.slice(0, 40).join('\n')
	const clipped = sliced.length > 4000 ? `${sliced.slice(0, 3985)}\n… (truncated)` : lines.length > 40 ? `${sliced}\n… (+${lines.length - 40} lines)` : sliced
	return clipped
}

function editDiffPreview(input = {}) {
	if (typeof input.old_string !== 'string' && typeof input.new_string !== 'string') return null
	const oldLines = String(input.old_string || '').split('\n').slice(0, 12).map((l) => `- ${l}`)
	const newLines = String(input.new_string || '').split('\n').slice(0, 12).map((l) => `+ ${l}`)
	return [...oldLines, ...newLines].join('\n').slice(0, 1800)
}

function userItems(text) {
	const clean = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
	const command = clean.match(/<command-name>([^<]*)<\/command-name>/)
	if (command) {
		const args = clean.match(/<command-args>([^<]*)<\/command-args>/)?.[1]?.trim()
		return [{ kind: 'command', text: `${command[1]}${args ? ` ${args}` : ''}` }]
	}
	if (/^<(local-command|bash-)/.test(clean) || !clean) return []
	if (/^\[Request interrupted/.test(clean)) return [{ kind: 'note', text: 'Interrupted' }]
	return [{ kind: 'user', text: clean }]
}

// /model and /effort print a confirmation into the transcript; that is the session's current setting.
function noteSwitch(t, text) {
	const model = text.match(/<local-command-stdout>(?:Set model to|Kept model as) `([^`]+)`/)?.[1]
	if (model) {
		const cleanModel = model.replace(/\s*\([^)]*\)\s*$/, '').replace(/\[[^\]]*\]$/, '').trim()
		t.model = cleanModel
		t.modelId = `claude-${cleanModel.toLowerCase().replace(/\s+/g, '-').replace(/\./g, '-')}`
		if (/Set model to/.test(text)) {
			t.effort = null // effort is kept per model, so it follows the new model's saved level
			t.modelChanged = true
		}
	}
	const effort = text.match(/<local-command-stdout>(?:Set effort level to|Kept effort(?: level)?(?: at| as)?) (\w+)/i)?.[1]
	if (effort) t.effort = effort.toLowerCase()
}

function addRecord(t, line) {
	if (!/"type":"(user|assistant|ai-title)"/.test(line)) return
	let d
	try {
		d = JSON.parse(line)
	} catch {
		return
	}
	if (d.type === 'ai-title') {
		t.title = d.aiTitle || t.title
		return
	}
	if (d.isSidechain || d.isMeta) return
	const at = Date.parse(d.timestamp) || null
	const push = (item) => {
		t.items.push({ n: t.seq++, at, ...item })
		if (t.items.length > MAX_ITEMS) t.items.splice(0, t.items.length - MAX_ITEMS)
	}
	if (d.isCompactSummary) return push({ kind: 'note', text: 'Conversation compacted' })
	const content = d.message?.content
	if (d.type === 'user') {
		if (typeof content === 'string') {
			noteSwitch(t, content)
			return userItems(content).forEach(push)
		}
		for (const block of content || []) {
			if (block.type === 'text') {
				noteSwitch(t, block.text)
				userItems(block.text).forEach(push)
			} else if (block.type === 'tool_result') {
				const tool = t.tools.get(block.tool_use_id)
				if (tool) {
					tool.status = block.is_error ? 'error' : 'ok'
					tool.result = resultText(block.content)
					t.tools.delete(block.tool_use_id)
				}
			}
		}
		return
	}
	if (/^claude-/.test(d.message?.model || '')) {
		t.modelId = d.message.model
		t.model = modelLabel(t.modelId)
	}
	for (const block of content || []) {
		if (block.type === 'text' && block.text.trim()) push({ kind: 'assistant', text: block.text })
		else if (block.type === 'tool_use') {
			const diff = block.name === 'Edit' ? editDiffPreview(block.input) : null
			push({ kind: 'tool', name: block.name, summary: toolSummary(block.name, block.input), ...(diff ? { diff } : {}), status: 'running' })
			t.tools.set(block.id, t.items[t.items.length - 1])
		}
	}
}

// State refresh and an open chat can request the same bytes concurrently.
const reading = new Map()
function readTranscript(file, format = 'claude') {
	const key = format + ':' + file
	if (!reading.has(key)) reading.set(key, readTranscriptBytes(file, format).finally(() => reading.delete(key)))
	return reading.get(key)
}

async function readTranscriptBytes(file, format) {
	const stat = await fs.stat(file)
	const isAgy = format === 'agy' || isAllowedAgyTranscriptPath(file)
	let t = transcripts.get(file)
	if (!t || stat.size < t.offset) {
		t = { offset: 0, rest: Buffer.alloc(0), items: [], tools: new Map(), pendingTools: [], seq: 0, title: null, version: 0 }
		transcripts.set(file, t)
	}
	if (stat.size > t.offset) {
		const handle = await fs.open(file, 'r')
		try {
			while (t.offset < stat.size) {
				const chunk = Buffer.alloc(Math.min(1024*1024, stat.size - t.offset))
				const {bytesRead} = await handle.read(chunk, 0, chunk.length, t.offset)
				if (!bytesRead) break
				t.offset += bytesRead
				// Keep a cut-off last line as bytes, so a multi-byte character split across reads stays intact.
				const data = Buffer.concat([t.rest, chunk.subarray(0,bytesRead)])
				const end = data.lastIndexOf(10)
				t.rest = end < 0 ? data : Buffer.from(data.subarray(end + 1))
				if (end >= 0) {
					for (const line of data.subarray(0, end).toString('utf8').split('\n')) {
						if (format === 'codex') addCodexRecord(t, line, MAX_ITEMS, file)
						else if (isAgy) addAgyRecord(t, line, MAX_ITEMS)
						else addRecord(t, line)
					}
				}
			}
			t.version++
		} finally {
			await handle.close()
		}
	}
	return t
}

// Claude & agy create the transcript at the first message, so a fresh session has a path but no file yet.
async function transcriptState(pane, preloaded = null) {
	const found = await transcriptOf(pane, preloaded)
	if (found?.format === 'codex') {
		const t = found.file ? await readTranscript(found.file, 'codex').catch(() => null) : null
		return { ...found, t: t?.codexSession ? t : null }
	}
	if (!found?.file) return { file: null, t: null }
	try {
		return { file: found.file, t: await readTranscript(found.file, found.format) }
	} catch (error) {
		if (error.code === 'ENOENT') return { file: found.file, t: null }
		throw error
	}
}

async function transcriptOf(pane, preloaded = null) {
	const files = preloaded?.files || (await readPaneStateFiles(pane))
	const harness = preloaded?.harness || detectHarness(pane, files)
	if (harness === 'codex') return { file: await codexTranscript(pane.tty), format: 'codex' }
	if (harness === 'agy') {
		const agyStateData = preloaded?.agyStateData ?? safeJson(files.agyStateFile?.raw)
		const agyHookData = preloaded?.agyHookData ?? safeJson(files.agyHookFile?.raw)
		const file = resolveAgyTranscriptPath(agyStateData, agyHookData)
		return file ? { file, format: 'agy' } : null
	}
	const hook = files.hook
	const file = hook && field(hook.raw, 'transcript_path')
	if (!file || !path.resolve(file).startsWith(`${TRANSCRIPT_ROOT}${path.sep}`) || !file.endsWith('.jsonl')) return null
	return { file, format: 'claude' }
}

// ---------- subagents: merge Claude Code subagents/*.meta.json + .jsonl tails + live per-pane hook files

const AGENT_ID_RE = /^[A-Za-z0-9._-]{1,80}$/
const SUBAGENT_RUNNING_IDLE_MS = 5 * 60_000
const subagentMetaCache = new Map()
const subagentTailCache = new Map()
const subagentHookCache = new Map()

async function readCachedJsonFile(file, cache) {
	try {
		const stat = await fs.stat(file)
		const hit = cache.get(file)
		if (hit && hit.mtimeMs === stat.mtimeMs) return hit
		const raw = await fs.readFile(file, 'utf8')
		const parsed = safeJson(raw)
		const entry = { mtimeMs: stat.mtimeMs, birthtimeMs: stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs, raw, data: parsed }
		cache.set(file, entry)
		return entry
	} catch {
		cache.delete(file)
		return null
	}
}

async function peekSubagentJsonl(file, stat) {
	const hit = subagentTailCache.get(file)
	if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit
	let startedAt = hit?.startedAt || null
	let note = null
	let model = null
	let handle = null
	try {
		handle = await fs.open(file, 'r')
		if (!startedAt && stat.size > 0) {
			const headLen = Math.min(stat.size, 4096)
			const headBuf = Buffer.alloc(headLen)
			const { bytesRead } = await handle.read(headBuf, 0, headLen, 0)
			const firstLine = headBuf.toString('utf8', 0, bytesRead).split('\n')[0]
			const rec = safeJson(firstLine)
			if (rec?.timestamp) {
				const ts = Date.parse(rec.timestamp)
				if (Number.isFinite(ts)) startedAt = ts
			}
		}
		if (stat.size > 0) {
			const tailLen = Math.min(stat.size, 24_576)
			const tailBuf = Buffer.alloc(tailLen)
			const { bytesRead } = await handle.read(tailBuf, 0, tailLen, stat.size - tailLen)
			const lines = tailBuf.toString('utf8', 0, bytesRead).split('\n').reverse()
			for (const line of lines) {
				const rec = safeJson(line.trim())
				if (!rec) continue
				if (!model && rec.message?.model) model = rec.message.model
				if (!note && rec.type === 'assistant' && Array.isArray(rec.message?.content)) {
					for (let i = rec.message.content.length - 1; i >= 0; i--) {
						const b = rec.message.content[i]
						if (b.type === 'tool_use' && b.name) {
							const sum = toolSummary(b.name, b.input)
							note = sum ? `${b.name}: ${sum}` : b.name
							break
						}
						if (b.type === 'text' && b.text?.trim()) {
							note = b.text.trim().split('\n')[0].slice(0, 140)
							break
						}
					}
				}
				if (note && model) break
			}
		}
	} catch {
		// ignore transient read errors while Claude appends
	} finally {
		await handle?.close().catch(() => {})
	}
	const entry = {
		mtimeMs: stat.mtimeMs,
		size: stat.size,
		startedAt: startedAt || stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs,
		note,
		model,
	}
	subagentTailCache.set(file, entry)
	return entry
}

function subagentHookNote(raw) {
	if (!raw) return null
	const event = field(raw, 'hook_event_name')
	if (event === 'SubagentStop') {
		const last = field(raw, 'last_assistant_message')
		return last ? last.split('\n')[0].slice(0, 140) : 'Finished'
	}
	if (event === 'SubagentStart') return 'Starting…'
	if (event === 'Notification') return field(raw, 'message') || 'Needs your answer'
	const tool = field(raw, 'tool_name')
	if (!tool) return 'Thinking…'
	const detail = TOOL_DETAIL.map((key) => field(raw, key)).find(Boolean)
	return detail ? `${tool}: ${detail.split('\n')[0].slice(0, 140)}` : tool
}

function subagentsDirFor(transcriptFile) {
	if (!transcriptFile || !transcriptFile.endsWith('.jsonl')) return null
	return path.join(transcriptFile.slice(0, -6), 'subagents')
}

async function subagentsOf(pane, transcriptFile) {
	const paneKey = pane.id.replace('%', '')
	const hookSubdir = path.join(STATE_DIR, `${paneKey}.subagents`)
	const diskSubdir = subagentsDirFor(transcriptFile)
	const [hookNames, diskNames] = await Promise.all([
		fs.readdir(hookSubdir).catch(() => []),
		diskSubdir ? fs.readdir(diskSubdir).catch(() => []) : [],
	])
	const byId = new Map()
	const ensure = (id) => {
		let rec = byId.get(id)
		if (!rec) {
			rec = { id, metaFile: null, jsonlFile: null, hookFile: null, startFile: null }
			byId.set(id, rec)
		}
		return rec
	}
	for (const name of diskNames) {
		const mMeta = name.match(/^agent-([A-Za-z0-9._-]+)\.meta\.json$/)
		if (mMeta) {
			ensure(mMeta[1]).metaFile = path.join(diskSubdir, name)
			continue
		}
		const mJsonl = name.match(/^agent-([A-Za-z0-9._-]+)\.jsonl$/)
		if (mJsonl) ensure(mJsonl[1]).jsonlFile = path.join(diskSubdir, name)
	}
	for (const name of hookNames) {
		if (name.endsWith('.json')) {
			const id = name.slice(0, -5).replace(/^agent-/, '')
			if (AGENT_ID_RE.test(id)) ensure(id).hookFile = path.join(hookSubdir, name)
		} else if (name.endsWith('.start')) {
			const id = name.slice(0, -6).replace(/^agent-/, '')
			if (AGENT_ID_RE.test(id)) ensure(id).startFile = path.join(hookSubdir, name)
		}
	}
	if (!byId.size) return []

	const now = Date.now()
	const isShell = SHELLS.has(pane.command)
	const rows = await Promise.all(
		[...byId.values()].map(async (rec) => {
			const [metaEntry, hookEntry, startStat, jsonlStat] = await Promise.all([
				rec.metaFile ? readCachedJsonFile(rec.metaFile, subagentMetaCache) : null,
				rec.hookFile ? readCachedJsonFile(rec.hookFile, subagentHookCache) : null,
				rec.startFile ? fs.stat(rec.startFile).catch(() => null) : null,
				rec.jsonlFile ? fs.stat(rec.jsonlFile).catch(() => null) : null,
			])
			const meta = metaEntry?.data || null
			const validHook = hookEntry && hookEntry.mtimeMs >= pane.created ? hookEntry : null
			const hookEvent = validHook ? field(validHook.raw, 'hook_event_name') : null
			const hookAgentType = validHook ? field(validHook.raw, 'agent_type') : null
			const hookTranscript = validHook ? field(validHook.raw, 'agent_transcript_path') : null
			const resolvedJsonl =
				rec.jsonlFile ||
				(hookTranscript && path.resolve(hookTranscript).startsWith(`${TRANSCRIPT_ROOT}${path.sep}`) && hookTranscript.endsWith('.jsonl')
					? hookTranscript
					: null)
			const resolvedJsonlStat = jsonlStat || (resolvedJsonl ? await fs.stat(resolvedJsonl).catch(() => null) : null)

			let status = 'stopped'
			if (meta?.finished === true || hookEvent === 'SubagentStop') {
				status = 'done'
			} else if (validHook) {
				status = isShell ? 'stopped' : 'running'
			} else if (!isShell && resolvedJsonlStat && now - resolvedJsonlStat.mtimeMs < SUBAGENT_RUNNING_IDLE_MS && resolvedJsonlStat.mtimeMs >= pane.created - 5000) {
				status = 'running'
			}

			// Peek JSONL tail for active subagents (or if no hook note) to get exact tool/text and start time.
			const tail = resolvedJsonl && resolvedJsonlStat && (status === 'running' || !validHook) ? await peekSubagentJsonl(resolvedJsonl, resolvedJsonlStat) : null
			const hookNote = validHook ? subagentHookNote(validHook.raw) : null
			const note =
				status === 'running'
					? (validHook && (!tail || validHook.mtimeMs >= tail.mtimeMs - 1000) ? hookNote : tail?.note || hookNote) || 'Working…'
					: hookEvent === 'SubagentStop'
						? hookNote || 'Finished'
						: tail?.note || (status === 'done' ? 'Finished' : 'Stopped')

			const rawModel = meta?.pickedEffortModel || meta?.model || tail?.model || null
			const startedAt =
				tail?.startedAt ||
				(startStat && startStat.mtimeMs >= pane.created ? startStat.mtimeMs : null) ||
				resolvedJsonlStat?.birthtimeMs ||
				metaEntry?.birthtimeMs ||
				validHook?.mtimeMs ||
				pane.created
			const updatedAt = Math.max(validHook?.mtimeMs || 0, resolvedJsonlStat?.mtimeMs || 0, metaEntry?.mtimeMs || 0, startedAt)

			return {
				id: rec.id,
				description: (meta?.description || '').trim() || hookAgentType || `Agent ${rec.id.slice(0, 7)}`,
				agentType: meta?.agentType || hookAgentType || null,
				model: rawModel ? modelLabel(rawModel) : null,
				status,
				note,
				parentAgentId: meta?.parentAgentId ? String(meta.parentAgentId).replace(/^agent-/, '') : null,
				spawnDepth: Number(meta?.spawnDepth) || 1,
				startedAt,
				updatedAt,
				hasTranscript: Boolean(resolvedJsonl && resolvedJsonlStat),
				_jsonlPath: resolvedJsonl,
			}
		}),
	)

	// Sort: running first (newest started first), then finished/stopped (most recently updated first).
	rows.sort((a, b) => {
		const ra = a.status === 'running' ? 0 : 1
		const rb = b.status === 'running' ? 0 : 1
		if (ra !== rb) return ra - rb
		return (b.updatedAt || 0) - (a.updatedAt || 0)
	})
	return rows.slice(0, 30).map(({ _jsonlPath, ...pub }) => pub)
}

async function resolveSubagentTranscript(pane, agentId) {
	if (!AGENT_ID_RE.test(agentId)) throw Object.assign(new Error('Invalid subagent id.'), { status: 400 })
	const cleanId = agentId.replace(/^agent-/, '')
	const found = await transcriptOf(pane)
	const candidates = []
	const diskSubdir = subagentsDirFor(found?.file)
	if (diskSubdir) candidates.push(path.join(diskSubdir, `agent-${cleanId}.jsonl`))
	const paneKey = pane.id.replace('%', '')
	const hookEntry = await readCachedJsonFile(path.join(STATE_DIR, `${paneKey}.subagents`, `${cleanId}.json`), subagentHookCache)
	const hookPath = hookEntry ? field(hookEntry.raw, 'agent_transcript_path') : null
	if (hookPath) candidates.push(hookPath)
	for (const c of candidates) {
		const resolved = path.resolve(c)
		if (!resolved.startsWith(`${TRANSCRIPT_ROOT}${path.sep}`) || !resolved.endsWith('.jsonl')) continue
		try {
			await fs.access(resolved)
			return resolved
		} catch {}
	}
	return null
}

// ---------- voice: per-machine VoiceIO server with automatic local Whisper fallback

let whisperQueue = Promise.resolve()

function handleVoiceSocket(ws) {
	openVoiceSocket(ws, async () => voiceioConfig(await loadPrefs()))
}

async function readRaw(req, max, message = 'The recording is too long. Keep it under a minute.') {
	const chunks = []
	let size = 0
	for await (const chunk of req) {
		size += chunk.length
		if (size > max) throw Object.assign(new Error(message), { status: 413 })
		chunks.push(chunk)
	}
	return Buffer.concat(chunks)
}

function voiceioRequest(targetUrl, { method = 'GET', headers = {}, body = null, connectMs = 3000, totalMs = 8000 } = {}) {
	return new Promise((resolve, reject) => {
		const u = new URL(targetUrl)
		const lib = u.protocol === 'https:' ? https : http
		let settled = false
		let connected = false
		const done = (err, val) => {
			if (settled) return
			settled = true
			clearTimeout(connectTimer)
			clearTimeout(totalTimer)
			if (err) reject(err)
			else resolve(val)
		}
		const req = lib.request(
			u,
			{
				method,
				headers: body ? { 'content-length': body.length, ...headers } : headers,
			},
			(res) => {
				connected = true
				clearTimeout(connectTimer)
				const chunks = []
				res.on('data', (c) => chunks.push(c))
				res.on('end', () => {
					const raw = Buffer.concat(chunks).toString('utf8')
					let json = null
					try {
						json = raw ? JSON.parse(raw) : {}
					} catch {}
					done(null, { status: res.statusCode || 0, json, raw })
				})
				res.on('error', (err) => done(err))
			},
		)
		const connectTimer = setTimeout(() => {
			if (!connected) {
				req.destroy(new Error('voiceio host unreachable (3s connect timeout)'))
			}
		}, connectMs)
		const totalTimer = setTimeout(() => {
			req.destroy(new Error(`voiceio request timed out (${Math.round(totalMs / 1000)}s)`))
		}, totalMs)
		req.on('socket', (socket) => {
			socket.once('connect', () => {
				connected = true
				clearTimeout(connectTimer)
			})
		})
		req.on('error', (err) => done(err))
		if (body) req.write(body)
		req.end()
	})
}

async function probeVoiceio(url, token) {
	const headers = { accept: 'application/json' }
	if (token) headers.authorization = `Bearer ${token}`
	try {
		const res = await voiceioRequest(`${url}/health`, { method: 'GET', headers, connectMs: 2500, totalMs: 3000 })
		if (res.status >= 200 && res.status < 300 && res.json) {
			// /health intentionally permits anonymous clients. An empty request
			// verifies auth without uploading audio or creating a dictation.
			const check = await voiceioRequest(`${url}/transcribe`, { method: 'POST', headers, body: Buffer.alloc(0), totalMs: 3000 })
			if (check.status === 401 || check.status === 403) return { ok: false, url, error: 'VoiceIO rejected the token.' }
			if (check.status !== 400 && check.status !== 415 && check.status !== 200) return { ok: false, url, error: 'VoiceIO transcription unavailable.' }
			return {
				ok: Boolean(res.json.ok ?? true),
				model: res.json.model || null,
				device: res.json.device || null,
				url,
			}
		}
		return { ok: false, url, error: res.json?.error || `HTTP ${res.status}` }
	} catch (error) {
		return { ok: false, url, error: error.message || 'Unreachable' }
	}
}

async function transcribeWithVoiceio(audio, contentType, vio) {
	const started = Date.now()
	const headers = { 'content-type': contentType || 'audio/webm', accept: 'application/json' }
	if (vio.token) headers.authorization = `Bearer ${vio.token}`
	const res = await voiceioRequest(`${vio.url}/transcribe`, {
		method: 'POST',
		headers,
		body: audio,
		connectMs: 3000,
		totalMs: 20000,
	})
	if (res.status < 200 || res.status >= 300 || !res.json || typeof res.json.text !== 'string') {
		throw new Error(res.json?.error || `voiceio returned HTTP ${res.status}`)
	}
	return {
		text: res.json.text.replace(/\s+/g, ' ').trim(),
		engine: 'voiceio',
		ms: Number.isFinite(res.json.ms) ? res.json.ms : Date.now() - started,
	}
}

async function transcribeWhisper(audio, lang) {
	if (!(await hasWhisper())) {
		throw Object.assign(new Error(`Voice is not set up on this machine. Run ${path.join(path.dirname(PUBLIC_DIR), 'install-whisper.sh')} there.`), { status: 503 })
	}
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'board-voice-'))
	try {
		await fs.writeFile(path.join(dir, 'in'), audio)
		await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', path.join(dir, 'in'), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', path.join(dir, 'in.wav')], { timeout: 30_000 })
		// Whisper pads every clip to 30 s (1500 frames). Encoding only the recorded length plus a margin
		// cut a 5 s phrase from 5.1 s to 2.1 s on a test machine with the same text.
		const seconds = ((await fs.stat(path.join(dir, 'in.wav'))).size - 44) / 32000
		const audioCtx = Math.min(1500, Math.max(256, Math.ceil((seconds * 50 + 128) / 32) * 32))
		const args = ['-m', WHISPER_MODEL, '-f', path.join(dir, 'in.wav'), '-l', lang, '-t', String(os.cpus().length), '-ac', String(audioCtx), '-nt', '-np', '--prompt', WHISPER_VOCABULARY]
		const { stdout } = await run(path.join(WHISPER_DIR, 'whisper-cli'), args, { timeout: 90_000, maxBuffer: 1024 * 1024 })
		return stdout.replace(/\s+/g, ' ').replace(/\[(BLANK_AUDIO|MUSIC|NOISE)\]/gi, '').trim()
	} finally {
		await fs.rm(dir, { recursive: true, force: true })
	}
}

async function transcribe(audio, contentType, lang) {
	const prefs = await loadPrefs()
	const vio = voiceioConfig(prefs)
	let fallback = false
	if (vio) {
		try {
			return await transcribeWithVoiceio(audio, contentType, vio)
		} catch (error) {
			console.error(new Date().toISOString(), 'voiceio failed, falling back to Whisper:', error.message)
			fallback = true
		}
	}
	const job = whisperQueue.then(() => transcribeWhisper(audio, lang))
	whisperQueue = job.catch(() => {})
	try {
		const text = await job
		return fallback ? { text, engine: 'whisper', fallback: true } : { text, engine: 'whisper' }
	} catch (error) {
		if (fallback && error.status === 503) {
			throw Object.assign(new Error('VoiceIO server is unreachable and local Whisper is not installed.'), { status: 503 })
		}
		throw error
	}
}

// ---------- state builder & SSE realtime broadcast

async function buildState(prefetchedSessions = null) {
	const [list, machine, dirs, prefs, subs, defaults, whisperOk, claudeBin, agyBin, agyCatalog, agyUsage, codex] = await Promise.all([
		prefetchedSessions ? Promise.resolve(prefetchedSessions) : sessions(),
		health(),
		folders(),
		loadPrefs(),
		loadSubscriptions(),
		claudeDefaults(),
		hasWhisper(),
		findBinary('claude'),
		findBinary('agy'),
		getAgyCatalog(),
		getAgyUsage({ stateDir: STATE_DIR }),
		codexInfo(),
	])
	const defaultModel = { model: modelLabel(defaults.model) || 'Default', effort: effortFor(defaults, defaults.model) || 'default' }
	const vio = voiceioConfig(prefs)
	const harnesses = {
		codex: codex.info,
		claude: {
			installed: Boolean(claudeBin),
			label: 'Claude Code',
			badge: 'Claude',
			catalog: CLAUDE_CATALOG,
			defaults: {
				model: defaultModel.model,
				family: modelFamily(defaults.model) || '',
				effort: defaultModel.effort,
			},
		},
		agy: {
			installed: Boolean(agyBin),
			label: 'Antigravity',
			badge: 'Gemini',
			catalog: agyCatalog,
			defaults: agyCatalog.defaultModel,
			usage: agyUsage || null,
		},
	}
	return {
		buildId: BUILD_ID,
		node: {
			name: NODE_NAME,
			role: NODE_ROLE,
			host: os.hostname(),
			hasWhisper: whisperOk,
			hasPictures: true,
			hasVoiceio: Boolean(vio?.url),
			hasShell: true,
			hasCodexHistory: true,
		},
		harnesses,
		defaultMode,
		lastHarness: prefs.lastHarness || 'claude',
		presets: ROLE_PRESETS[NODE_ROLE] || ROLE_PRESETS.dev,
		sessions: list.map(s => ({ ...s, folder: dirs.find(dir => (dir.startsWith(HOME) ? '~' + dir.slice(HOME.length) : dir) === s.cwd) })),
		health: machine,
		folders: dirs,
		workRoot: WORK_ROOT,
		notify: prefs.notify,
		voiceio: { url: vio?.url || '', hasToken: Boolean(vio?.token), fromEnv: Boolean(vio?.fromEnv) },
		peers: prefs.peers,
		lastFolder: prefs.lastFolder,
		pushDevices: subs.length,
		defaultModel,
	}
}

const sseClients = new Set()
let lastStateSig = ''
let lastBroadcastAt = 0

function broadcastState(payload) {
	if (!sseClients.size) return
	const chunk = `event: state\ndata: ${JSON.stringify(payload)}\n\n`
	lastBroadcastAt = Date.now()
	for (const res of [...sseClients]) {
		try {
			res.write(chunk)
		} catch {
			sseClients.delete(res)
		}
	}
}

function triggerBroadcast() {
	if (!sseClients.size) return
	buildState()
		.then((payload) => {
			lastStateSig = JSON.stringify(payload.sessions)
			broadcastState(payload)
		})
		.catch(() => {})
}

setInterval(() => {
	if (!sseClients.size) return
	for (const res of [...sseClients]) {
		try {
			res.write(': ping\n\n')
		} catch {
			sseClients.delete(res)
		}
	}
}, 15_000).unref()

// ---------- push notifications

function pushTitle(text) {
	return NODE_NAME_EXPLICIT ? `[${NODE_NAME}] ${text}` : text
}

async function loadSubscriptions() {
	return readJson(conf('subscriptions.json'), [])
}

async function notify(payload) {
	const subscriptions = await loadSubscriptions()
	if (!subscriptions.length) return { sent: 0 }
	const gone = new Set()
	let sent = 0
	await Promise.all(
		subscriptions.map(async (subscription) => {
			try {
				const nodeId = subscription.nodeId || null
				const url = nodeId && payload.pane ? './#p=' + encodeURIComponent(nodeId + ':' + payload.pane) : './'
				const body = JSON.stringify({ node: NODE_NAME, ...payload, nodeId, url, answer: nodeId === 'primary' ? payload.answer : null })
				const { status } = await sendPush(subscription, body, VAPID, { subject: PUSH_SUBJECT, ttl: 3600, topic: payload.tag?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) })
				if (status === 404 || status === 410) gone.add(subscription.endpoint)
				else if (status >= 200 && status < 300) sent++
				else console.error(new Date().toISOString(), 'push refused', status, new URL(subscription.endpoint).host)
			} catch (error) {
				console.error(new Date().toISOString(), 'push failed', error.message)
			}
		}),
	)
	if (gone.size) await writeJson('subscriptions.json', (await loadSubscriptions()).filter((s) => !gone.has(s.endpoint)))
	return { sent }
}

// Watch every pane and push when one starts waiting for an answer, or ends a long piece of work.
const seen = new Map()
let watching = false
async function watch() {
	const [list, prefs] = await Promise.all([sessions(), loadPrefs()])
	const needs = list.filter((s) => s.status === 'needs-you' && !s.snoozedUntil).length
	for (const s of list) {
		const prev = seen.get(s.id)
		const fingerprint = s.prompt?.fingerprint || null
		seen.set(s.id, { status: s.status, since: prev?.status === s.status ? prev.since : Date.now(), fingerprint })
		if (!watching || !prev || s.snoozedUntil) continue
		const name = s.window === '0' ? s.session : `${s.session}:${s.window}`
		const base = { tag: `pane-${NODE_NAME}-${s.id}`, pane: s.id, node: NODE_NAME, badge: needs }
		if (s.status === 'needs-you' && (prev.status !== 'needs-you' || prev.fingerprint !== fingerprint) && prefs.notify.needsYou) {
			const p = s.prompt
			const body = p ? [p.question, ...p.context.slice(-2)].filter(Boolean).join('\n') : s.note
			const first = p?.kind === 'confirm' && p.options.length === 2 ? p.options.find((o) => o.key === 'y' && /^allow$/i.test(o.label)) : null
			await notify({ ...base, kind: 'needs-you', title: pushTitle(`${name} needs you`), body, fingerprint, answer: first ? { key: first.key, label: first.label.slice(0, 30) } : null })
		} else if (s.status === 'done' && prev.status === 'working' && Date.now() - prev.since >= 20_000 && prefs.notify.done) {
			await notify({ ...base, kind: 'done', title: pushTitle(`${name} finished`), body: s.title || s.lastPrompt || 'Waiting for your next prompt' })
		}
	}
	for (const s of list) {
		const wanted = pendingSwitch.get(s.id)
		if (wanted && s.status === 'done' && !switchingPanes.has(s.id)) {
			pendingSwitch.delete(s.id)
			persistRuntime()
			switchingPanes.add(s.id)
			enqueuePane(s.id, () => (s.harness === 'agy' ? applyAgySwitch(s.id, wanted) : applySwitch(s.id, wanted)))
				.catch((error) => console.error(new Date().toISOString(), 'queued switch failed', s.id, error.message))
				.finally(() => {
					switchingPanes.delete(s.id)
					triggerBroadcast()
				})
		}
		const queuedBangs = pendingBang.get(s.id)
		if (queuedBangs?.length && s.status !== 'needs-you' && !bangingPanes.has(s.id)) {
			const [nextItem, ...rest] = queuedBangs
			if (rest.length) pendingBang.set(s.id, rest)
			else pendingBang.delete(s.id)
			persistRuntime()
			bangingPanes.add(s.id)
			enqueuePane(s.id, () => sendBang(s.id, nextItem.command, s.status === 'shell'))
				.catch((error) => console.error(new Date().toISOString(), 'queued bang failed', s.id, error.message))
				.finally(() => {
					bangingPanes.delete(s.id)
					triggerBroadcast()
				})
		}
	}
	let runtimeChanged = false
	for (const map of [seen, pendingSwitch, pendingBang, launched]) {
		for (const id of map.keys()) {
			if (!list.some((s) => s.id === id)) {
				map.delete(id)
				if (map !== seen) runtimeChanged = true
			}
		}
	}
	if (runtimeChanged) persistRuntime()
	if (sseClients.size) {
		const sig = JSON.stringify(list)
		if (sig !== lastStateSig || Date.now() - lastBroadcastAt >= 10_000) {
			lastStateSig = sig
			broadcastState(await buildState(list))
		}
	}
	watching = true
}
async function watchLoop() {
	try {
		await watch()
	} catch (error) {
		console.error(new Date().toISOString(), 'watch failed', error.message)
	}
	setTimeout(watchLoop, 2000)
}

// ---------- HTTP

function reply(req, res, status, body, headers = {}) {
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...corsHeaders(req), ...headers })
	res.end(JSON.stringify(body))
}

async function readBody(req, allowPictures = false) {
	const limit = 200_000
	const raw = await readRaw(req, allowPictures ? 12 * 1024 * 1024 : limit, 'Request too large.')
	if (!raw.length) return {}
	let body
	try {
		body = JSON.parse(raw.toString('utf8'))
	} catch {
		throw Object.assign(new Error('Invalid JSON.'), { status: 400 })
	}
	if (raw.length > limit) {
		const { pictures, ...fields } = body
		if (!Array.isArray(pictures) || Buffer.byteLength(JSON.stringify(fields)) > limit) throw new Error('Request too large.')
	}
	return body
}

async function paneOf(id, allowCmux = false) {
	if (typeof id === 'string' && id.startsWith('cmux-')) {
		if (!allowCmux) throw new Error('Manage this terminal directly in cmux.')
		const pane = (await cmuxPanes()).find(p => p.id === id)
		if (!pane) throw Object.assign(new Error('This cmux session is gone or Deck Link is offline.'), {status:404})
		return pane
	}
	const pane = (await listPanes()).find((p) => p.id === id)
	if (!pane) throw Object.assign(new Error('That session is gone.'), { status: 404 })
	return pane
}

async function matchingPane(id, created, terminalId, allowCmux = false) {
	const pane = await paneOf(id, allowCmux)
	if (pane.transport === 'cmux' && terminalId !== pane.terminalId) throw new Error('Reopen this cmux terminal before sending.')
	if ((created != null && pane.created !== created) || (terminalId && pane.terminalId !== terminalId))
		throw Object.assign(new Error('This session changed. Reopen it before sending.'), { status: 409 })
	return pane
}

async function writablePane(id, created, terminalId, allowCmux = false) {
	const pane = await matchingPane(id, created, terminalId, allowCmux)
	if (pane.synchronized) throw new Error('Turn off synchronized panes before sending input.')
	return pane
}

// Cancellation removes metadata. Waiting for a terminal write here would
// let the watcher dispatch the item before its cancellation can be observed.
function runPaneAction({ pane, created, terminalId, cancel }, perform) {
	if (cancel) return matchingPane(pane, created, terminalId).then(perform)
	return enqueuePane(pane, async () => perform(await writablePane(pane, created, terminalId)))
}

// A cancellation can overtake a request that is waiting for the pane or
// checking the prompt. Invalidate only the requests already in flight.
const activeSwitchUpdates = new Set()
function runSwitchAction(request, perform) {
	if (request.cancel) return runPaneAction(request, perform)
	const update = { pane: request.pane, cancelled: false }
	activeSwitchUpdates.add(update)
	return runPaneAction(request, pane => perform(pane, update)).finally(() => activeSwitchUpdates.delete(update))
}

function noLongerPending() {
	return Object.assign(new Error('This action is no longer pending. It may have already started.'), { status: 409 })
}

async function serveStatic(res, name, version) {
	const [file, type] = STATIC[name]
	let body = await fs.readFile(path.join(PUBLIC_DIR, file))
	if (file === 'index.html') {
		const html = body
			.toString('utf8')
			.replace('<head>', `<head>\n<meta name="deck-build" content="${BUILD_ID}">`)
			.replace(/(href|src)="([a-z0-9.-]+\.(?:css|js))"/g, `$1="$2?v=${BUILD_ID}"`)
		body = Buffer.from(html, 'utf8')
	}
	res.writeHead(200, {
		'content-type': type,
		'cache-control': version === BUILD_ID && /\.(js|css)$/.test(file) && file !== 'sw.js'
			? 'public, max-age=31536000, immutable'
			: file === 'index.html' ? 'no-store' : type.startsWith('image/') ? 'max-age=86400' : 'no-cache',
		'x-frame-options': 'DENY',
		'referrer-policy': 'no-referrer',
		...(name === 'sw.js' ? { 'service-worker-allowed': './' } : {}),
	})
	res.end(body)
}

const BROADCAST_AFTER = new Set(['POST shell', 'POST new', 'POST send', 'POST run-bang', 'POST key', 'POST answer', 'POST kill', 'POST rename', 'POST pin', 'POST snooze', 'POST switch', 'POST prefs'])

const routes = {
	'GET workspaces': () => workspaces.read(),
	'POST workspaces': body => workspaces.save(body),
	'GET state': async () => buildState(),
	'GET codex-threads': async (_body, url) => {
		const folder = url.searchParams.get('folder')
		if (!(await folders()).includes(folder)) throw new Error('Pick a folder from the list.')
		const [threads, writers] = await Promise.all([codexThreads(folder), codexWriters()])
		return { threads: threads.map(t => ({...t, open: writers?.has(t.id) || resuming.has(t.id)})) }
	},
	'GET codex-history': async (_body, url) => {
		if (url.searchParams.has('id')) return codexPreview(url.searchParams.get('id'))
		const [threads, dirs, writers] = await Promise.all([codexThreads(null), folders(), codexWriters()])
		return {threads: threads.map(t => {
			const open = Boolean(writers?.has(t.id) || resuming.has(t.id))
			const resumable = Boolean(writers && !open && t.source === 'cli' && dirs.includes(t.folder))
			return {...t, open, resumable, folder:resumable ? t.folder : null, project:projectOf(t.folder)}
		})}
	},
	'GET usage': async (_body, url) => {
		const force = url.searchParams.get('refresh') === '1'
		const [agy, subscriptions] = await Promise.all([
			getAgyUsage({ stateDir: STATE_DIR, force, awaitFetch: true }).catch(() => null),
			getSubscriptionUsage({ workRoot: WORK_ROOT, force }),
		])
		return { agy: agy || null, ...subscriptions }
	},
	'GET pane': async (_body, url) => {
		const id = url.searchParams.get('id')
		const pane = await paneOf(id, true)
		if (pane.transport === 'cmux') {
			const text = (await cmuxRequest('screen', pane, 'history')).trimEnd()
			return {id, transport:'cmux', terminalId:pane.terminalId, created:pane.created, text,
				width: Math.min(300, Math.max(40, ...text.split('\n').slice(-400).map(line => line.length)))}
		}
		const [list, text, { t }] = await Promise.all([sessions(), tmux('capture-pane', '-p', '-e', '-J', '-S', '-400', '-t', id), transcriptState(pane)])
		return { ...list.find((s) => s.id === id), text: text.replace(/\s+$/, ''), ...(await modelState(pane, t)) }
	},
	'GET chat': async (_body, url) => {
		const pane = await paneOf(url.searchParams.get('id'), true)
		const { file, t, format } = await transcriptState(pane)
		const model = await modelState(pane, t)
		if (format === 'codex') {
			const screen = await captureAgent(pane)
			const items = t?.items.slice(-200) || []
			return { available: true, version: t?.version || 0, replyId: replyId(t), items, ...codexScreenChat(screen, items.length > 0), ...model }
		}
		if (!file) return { available: false, ...model }
		if (!t) return { available: true, version: 'new', title: null, items: [], ...model }
		return { available: true, version: `${file}:${t.version}`, replyId: replyId(t), title: t.title, items: t.items.slice(-200), ...model }
	},
	'GET subagent': async (_body, url) => {
		const paneId = url.searchParams.get('pane')
		const agentId = String(url.searchParams.get('id') || '').replace(/^agent-/, '')
		if (!AGENT_ID_RE.test(agentId)) throw Object.assign(new Error('Invalid subagent id.'), { status: 400 })
		const pane = await paneOf(paneId)
		const files = await readPaneStateFiles(pane)
		const harness = detectHarness(pane, files)
		if (harness === 'agy') {
			const agyStateData = safeJson(files.agyStateFile?.raw)
			const agyHookData = safeJson(files.agyHookFile?.raw)
			const found = await transcriptOf(pane, { harness, files, agyStateData, agyHookData })
			const list = await agySubagentsOf(pane, agyStateData, found?.file)
			const info = list.find((a) => a.id === agentId)
			const subFile = resolveAgySubagentTranscript(agentId)
			let hasFile = false
			if (subFile) {
				try {
					await fs.access(subFile)
					hasFile = true
				} catch {}
			}
			if (!info && !hasFile) throw Object.assign(new Error('Subagent not found.'), { status: 404 })
			const { _brief, ...pubInfo } = info || { id: agentId, description: `Agent ${agentId.slice(0, 7)}`, status: 'done', note: '' }
			if (!hasFile) {
				return {
					available: false,
					...pubInfo,
					version: 'brief',
					items: _brief ? [{ kind: 'user', text: _brief }] : [],
					toolCount: 0,
				}
			}
			const t = await readTranscript(subFile, 'agy')
			const toolCount = t.items.filter((i) => i.kind === 'tool').length
			return {
				available: true,
				...pubInfo,
				version: `${subFile}:${t.version}`,
				items: t.items.slice(-200),
				toolCount,
			}
		}
		const found = await transcriptOf(pane, { harness, files })
		const list = await subagentsOf(pane, found?.file)
		const info = list.find((a) => a.id === agentId)
		const file = await resolveSubagentTranscript(pane, agentId)
		if (!info && !file) throw Object.assign(new Error('Subagent not found.'), { status: 404 })
		if (!file) {
			return { available: false, ...(info || { id: agentId }), version: 'none', items: [], toolCount: 0 }
		}
		const t = await readTranscript(file, 'claude')
		const toolCount = t.items.filter((i) => i.kind === 'tool').length
		return {
			available: true,
			...(info || { id: agentId, description: `Agent ${agentId.slice(0, 7)}`, status: 'done', note: '' }),
			version: `${file}:${t.version}`,
			items: t.items.slice(-200),
			toolCount,
		}
	},
	// Applied at once at the idle prompt; while the agent works or asks something, it waits for the turn to end.
	'POST switch': request => runSwitchAction(request, async (paneInfo, update) => {
		const { pane, model, effort, cancel, created, terminalId, expected } = request
		if (cancel) {
			if (!pendingSwitch.delete(pane)) throw noLongerPending()
			for (const change of activeSwitchUpdates) if (change.pane === pane) change.cancelled = true
			persistRuntime()
			const { t } = await transcriptState(paneInfo).catch(() => ({ t: null }))
			return { cancelled: true, ...(await modelState(paneInfo, t)) }
		}
		if (!model && !effort) throw new Error('Pick a model or an effort level.')
		const s = (await sessions()).find((x) => x.id === pane)
		requireConfirmedState(s, expected, created, terminalId)
		if (s?.harness === 'codex') throw new Error('Use /model in the Codex terminal.')
		const isAgy = s?.harness === 'agy'
		const isClaudeCmd = paneInfo.command === 'claude' || /^\d+\.\d+/.test(paneInfo.command) || launched.has(pane)
		if (!s || s.status === 'shell' || (s.status === 'running' && !isClaudeCmd && !isAgy)) {
			throw new Error('No AI agent is running in this session.')
		}
		if (isAgy) {
			if (model && !AGY_MODEL_RE.test(model)) throw new Error('Pick a valid Gemini/Antigravity model.')
			if (effort && !EFFORTS.has(effort)) throw new Error('Pick an effort level from the list.')
		} else {
			if (model && !MODELS.has(model)) throw new Error('Pick a model from the list.')
			if (effort && !EFFORTS.has(effort)) throw new Error('Pick an effort level from the list.')
		}
		const idleReady =
			s.status === 'done' ||
			(s.status === 'running' && (isAgy || (isClaudeCmd && hasIdlePrompt(await captureTailLines(pane, 10)))))
		if (update.cancelled) throw Object.assign(new Error('This model change was cancelled.'), { status: 409 })
		const wanted = { ...pendingSwitch.get(pane), ...(model && { model }), ...(effort && { effort }) }
		if (idleReady) {
			pendingSwitch.delete(pane)
			persistRuntime()
			const result = await (isAgy ? applyAgySwitch(pane, wanted) : applySwitch(pane, wanted))
			const { t } = await transcriptState(paneInfo).catch(() => ({ t: null }))
			return { applied: true, ...result, ...(await modelState(paneInfo, t)) }
		}
		pendingSwitch.set(pane, wanted)
		persistRuntime()
		const { t } = await transcriptState(paneInfo).catch(() => ({ t: null }))
		return { applied: false, ...(await modelState(paneInfo, t)) }
	}),
	'POST shell': async ({ folder, cols, from }) => {
		// The user may have changed directories since the last state event.
		// Inherit only a configured folder from the same live terminal.
		const dirs = await folders()
		if (from) {
			const source = await paneOf(from.pane, true)
			if (source.terminalId !== from.terminalId) throw new Error('The source terminal changed. Reopen it first.')
			if (dirs.includes(source.cwd)) folder = source.cwd
		}
		if (!dirs.includes(folder)) throw new Error('Pick a folder from the list.')
		const name = autoName('shell')
		const width = Math.max(40, Math.min(250, Math.round(Number(cols)) || 100))
		const pane = (await tmux('new-session', '-d', '-P', '-F', '#{pane_id}', '-s', name, '-x', String(width), '-y', '40', '-c', folder)).trim()
		return { name, pane }
	},
	'POST new': async ({ pictures, handoffRole, ...fields }) => {
		if (handoffRole === 'ops' && NODE_ROLE === 'prs') throw new Error('Operations handoffs to a sandbox are disabled.')
		if (!pictures) return newSession(fields)
		const name = fields.name?.trim() || autoName(fields.prompt)
		return withPictures(PICTURE_DIR, pictures, fields.prompt || '', (prompt, paths) => {
			if (fields.harness === 'codex') return newSession({ ...fields, name, prompt: fields.prompt?.trim() || 'Inspect the attached pictures.' }, paths)
			return newSession({ ...fields, name, prompt })
		})
	},
	'POST send': async ({ pane, text, pictures, created, terminalId }) => {
		return enqueuePane(pane, async () => {
			if (!pictures && !String(text || '').trim()) throw new Error('Use Keys to send Enter.')
			// Recheck the selected pane inside its queue, immediately before pasting.
			const current = await writablePane(pane, created, terminalId, true)
			if (current.transport === 'cmux') {
				const submit = async message => {
					const screen = await captureAgent(current)
					const prompt = current.command === 'codex' ? codexStatus(screen).status === 'needs-you' : parsePrompt(screen)
					if (prompt) throw new Error('Review the active prompt with Keys first.')
					await cmuxRequest('send', current, message.replace(/\r\n?/g, '\n'))
					return {ok:true, prompt:message}
				}
				return pictures ? withPictures(PICTURE_DIR, pictures, text || '', submit) : submit(String(text))
			}
			const files = await readPaneStateFiles(current)
			const harness = detectHarness(current, files)
			const state = harness === 'codex' ? codexStatus(await tmux('capture-pane', '-p', '-J', '-t', pane)) :
				harness === 'agy' ? agyStatusOf(current, files.agyStateFile, files.agyHookFile, launched.get(pane)) :
				statusOf(current, files.hook)
			if (state.status === 'needs-you') throw new Error('Answer the open prompt first. Your draft is still here.')
			if (!pictures) return sendText(pane, String(text))
			if (!['claude', 'agy', 'codex'].includes(harness)) throw new Error('Pictures need an AI session.')
			return withPictures(PICTURE_DIR, pictures, text || '', async (prompt) => {
				await sendText(pane, prompt)
				return { ok: true, prompt }
			})
		})
	},
	'POST run-bang': request => runPaneAction(request, async () => {
		const { pane, command, cancel, created, terminalId, expected } = request
		if (cancel) {
			const list = pendingBang.get(pane) || []
			const rest = cancel === true ? [] : list.filter(item => item.id !== cancel)
			if (list.length === rest.length) throw noLongerPending()
			if (rest.length) pendingBang.set(pane, rest)
			else pendingBang.delete(pane)
			persistRuntime()
			return { ok: true, cancelled: true, pendingBang: pendingBang.get(pane) || [] }
		}
		if (typeof command !== 'string') throw new Error('Provide a command to run.')
		const cmd = command
			.replace(/\r\n/g, '\n')
			.replace(/^\s*\n+|\n+\s*$/g, '')
			.trim()
			.replace(/^!\s*/, '')
		if (!cmd) throw new Error('Command is empty.')
		if (Buffer.byteLength(cmd, 'utf8') > 16 * 1024) throw new Error('Command is too large (max 16 KB).')
		const s = (await sessions()).find((x) => x.id === pane)
		requireConfirmedState(s, expected, created, terminalId)
		if (!s) throw Object.assign(new Error('That session is gone.'), { status: 404 })
		if (s.harness === 'codex') throw new Error('Use the Codex terminal for commands.')
		// Only hold server-side while a permission/choice prompt is open so raw keys never hit the dialog.
		// During working/done/running, send directly to the pane so the CLI queues or runs it immediately.
		if (s.status === 'needs-you') {
			const list = pendingBang.get(pane) || []
			if (list.length >= 20) throw Object.assign(new Error('Too many queued commands for this session.'), { status: 409 })
			const item = { id: crypto.randomBytes(4).toString('hex'), command: cmd, queuedAt: Date.now() }
			list.push(item)
			pendingBang.set(pane, list)
			persistRuntime()
			return { ok: true, mode: 'queued', queued: true, id: item.id, command: cmd, pendingBang: list }
		}
		const isShell = s.status === 'shell'
		await sendBang(pane, cmd, isShell)
		return { ok: true, mode: isShell ? 'shell' : 'bang', queued: false, command: cmd }
	}),
	'POST key': async ({ pane, key, created, terminalId }) => {
		if (!Object.hasOwn(KEYS, key)) throw new Error('Unknown key.')
		await enqueuePane(pane, async () => {
			const current = await writablePane(pane, created, terminalId, true)
			if (current.transport === 'cmux') return cmuxRequest('key', current, key)
			return tmux('send-keys', '-t', pane, ...KEYS[key])
		})
	},
	// A quick answer from the list or a notification: only if the same question is still open.
	'POST answer': async ({ pane, key, fingerprint }) => {
		const paneInfo = await writablePane(pane)
		await enqueuePane(pane, async () => {
			const files = await readPaneStateFiles(paneInfo)
			const harness = detectHarness(paneInfo, files)
			const agyStateData = harness === 'agy' ? safeJson(files.agyStateFile?.raw) : null
			const agyHookData = harness === 'agy' ? safeJson(files.agyHookFile?.raw) : null
			const prompt = await readPrompt(pane, harness, agyStateData, agyHookData)
			if (!prompt || prompt.fingerprint !== fingerprint)
				throw Object.assign(new Error('The question changed. Open the session to answer it.'), { status: 409 })
			if (key !== 'esc' && !prompt.options.some((o) => o.key === key)) throw new Error('Unknown answer.')
			if (!KEYS[key]) throw new Error('Unknown key.')
			await tmux('send-keys', '-t', pane, ...KEYS[key])
		})
	},
	'POST fit': async ({ pane, cols }) => {
		await paneOf(pane)
		await tmux('resize-window', '-t', pane, '-x', String(Math.min(Math.max(Number(cols) || 60, 40), 250)))
	},
	// Hand the window size back to tmux, so it follows the laptop terminal again.
	'POST release': async ({ pane }) => {
		await paneOf(pane)
		await tmux('set-window-option', '-t', pane, 'window-size', 'latest')
	},
	'POST kill': async ({ pane, created, session }) => {
		const current = await paneOf(pane)
		if ((created != null && created !== current.created) || (session && session !== current.session)) throw new Error('Session changed. Original kept open.')
		await tmux('kill-pane', '-t', pane)
	},
	'POST rename': async ({ pane, name }) => {
		const { session } = await paneOf(pane)
		if (!NAME_RE.test(name || '')) throw new Error('Name: use 1 to 30 lowercase letters, digits or dashes.')
		await tmux('rename-session', '-t', `=${session}`, name)
		const prefs = await loadPrefs()
		for (const map of [prefs.pinned, prefs.snoozed])
			if (map[session]) {
				map[name] = map[session]
				delete map[session]
			}
		await writeJson('prefs.json', prefs)
	},
	'POST handoff-check': async ({ folder, pane, created }) => {
		if (pane) {
			const current = await paneOf(pane)
			if (current.created !== created) throw new Error('Source session changed. Reopen the handoff.')
			folder = current.cwd
		} else if (!(await folders()).includes(folder)) throw new Error('Pick a destination folder.')
		return { role: NODE_ROLE, git: await checkoutInfo(folder) }
	},
	'POST handoff-ready': async ({ pane, name, harness }) => {
		const current = await paneOf(pane)
		if (current.session !== name || SHELLS.has(current.command)) return { ready: false }
		const files = await readPaneStateFiles(current)
		const actual = detectHarness(current, files)
		const evidence = harness === 'codex' ? await codexTranscript(current.tty) :
			harness === 'agy' ? files.agyHookFile || files.agyStateFile : files.hook
		return { ready: actual === harness && Boolean(evidence) }
	},
	'POST handoff': async ({ pane, mode = 'ai' }) => buildHandoff(pane, mode),
	'POST pin': async ({ session, pinned }) => {
		const prefs = await loadPrefs()
		if (pinned) prefs.pinned[session] = true
		else delete prefs.pinned[session]
		await writeJson('prefs.json', prefs)
	},
	'POST snooze': async ({ session, minutes }) => {
		const prefs = await loadPrefs()
		if (Number(minutes) > 0) prefs.snoozed[session] = Date.now() + Number(minutes) * 60_000
		else delete prefs.snoozed[session]
		await writeJson('prefs.json', prefs)
	},
	'POST prefs': async ({ notify: settings, voiceio, peers }) => {
		const prefs = await loadPrefs()
		if (settings !== undefined) {
			prefs.notify = { needsYou: Boolean(settings?.needsYou), done: Boolean(settings?.done) }
		}
		if (voiceio !== undefined) {
			if (voiceio === null || !String(voiceio.url || '').trim()) {
				prefs.voiceio = null
			} else {
				const url = validateVoiceioUrl(voiceio.url)
				const prevToken = prefs.voiceio?.url === url ? prefs.voiceio.token : ''
				const token = voiceio.token === undefined ? prevToken : String(voiceio.token || '').trim()
				prefs.voiceio = { url, ...(token ? { token } : {}) }
			}
		}
		if (peers !== undefined) {
			prefs.peers = sanitizePeers(peers)
		}
		await writeJson('prefs.json', prefs)
		const vio = voiceioConfig(prefs)
		return { ok: true, voiceio: { url: vio?.url || '', hasToken: Boolean(vio?.token), fromEnv: Boolean(vio?.fromEnv) }, peers: prefs.peers }
	},
	'POST voiceio/test': async (body = {}) => {
		const prefs = await loadPrefs()
		const saved = voiceioConfig(prefs)
		const rawUrl = body?.url !== undefined ? body.url : saved?.url
		const url = validateVoiceioUrl(rawUrl)
		if (!url) return { ok: false, error: 'No voiceio URL configured.' }
		const token = body?.token !== undefined ? String(body.token || '').trim() : saved?.url === url ? saved.token : ''
		return probeVoiceio(url, token)
	},
	'GET push/key': async () => ({ publicKey: VAPID.publicKey }),
	'POST push/subscribe': async ({ subscription, nodeId }) => {
		if (!/^https:\/\//.test(subscription?.endpoint || '') || !subscription.keys?.p256dh || !subscription.keys?.auth)
			throw new Error('That is not a push subscription.')
		const list = (await loadSubscriptions()).filter((s) => s.endpoint !== subscription.endpoint)
		list.push({ endpoint: subscription.endpoint, keys: subscription.keys, nodeId: typeof nodeId === 'string' && /^[a-z0-9-]{1,40}$/.test(nodeId) ? nodeId : null, addedAt: Date.now() })
		await writeJson('subscriptions.json', list)
	},
	'POST push/unsubscribe': async ({ endpoint }) => {
		await writeJson('subscriptions.json', (await loadSubscriptions()).filter((s) => s.endpoint !== endpoint))
	},
	'POST push/test': async () => notify({ kind: 'test', tag: `test-${NODE_NAME}`, title: pushTitle("AI Whisperer"), body: 'Notifications work on this device.', url: './' }),
}

async function handle(req, res) {
	const url = new URL(req.url, 'http://board')
	const name = url.pathname.replace(/^.*\//, '')
	const isApi = /\/api\//.test(url.pathname)
	if (req.method === 'GET' && !isApi && name in STATIC) return serveStatic(res, name, url.searchParams.get('v'))
	if (!isApi) return reply(req, res, 404, { error: 'Not found.' })
	const route = url.pathname.replace(/^.*?\/api\//, '')

	if (req.method === 'OPTIONS') {
		if (req.headers.origin && !isAllowedOrigin(req.headers.origin)) {
			res.writeHead(403, { vary: 'Origin' })
			return res.end()
		}
		res.writeHead(204, corsHeaders(req))
		return res.end()
	}

	// Every write must come from the board's own scripts: a cross-site form cannot set this header.
	if (req.method === 'POST' && req.headers['x-board'] !== '1') return reply(req, res, 403, { error: 'Missing header.' })
	if (req.method === 'POST' && route === 'login') {
		const result = await login((await readBody(req)).passcode, req)
		if (result.error) return reply(req, res, 401, { error: result.error })
		return reply(
			req,
			res,
			200,
			{ ok: true, token: result.token, node: { name: NODE_NAME, role: NODE_ROLE, host: os.hostname() } },
			{ 'set-cookie': result.cookie },
		)
	}
	if (!(await isAuthed(req))) return reply(req, res, 401, { error: 'Log in first.' })
	if (req.method === 'POST' && route === 'logout') {
		const secure = isPlainLocalHttp(req) ? '' : 'Secure; '
		return reply(req, res, 200, { ok: true }, { 'set-cookie': `board=; Path=/; HttpOnly; ${secure}SameSite=Strict; Max-Age=0` })
	}
	if (req.method === 'GET' && route === 'events') {
		res.writeHead(200, {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache',
			connection: 'keep-alive',
			'x-accel-buffering': 'no',
			...corsHeaders(req),
		})
		res.write(': connected\n\n')
		sseClients.add(res)
		req.on('close', () => sseClients.delete(res))
		res.on('error', () => sseClients.delete(res))
		const initial = await buildState()
		if (sseClients.has(res)) {
			lastStateSig = JSON.stringify(initial.sessions)
			res.write(`event: state\ndata: ${JSON.stringify(initial)}\n\n`)
		}
		return
	}
	if (req.method === 'POST' && route === 'transcribe') {
		const contentType = req.headers['content-type'] || ''
		if (!/^audio\//.test(contentType)) return reply(req, res, 400, { error: 'Send audio.' })
		const lang = VOICE_LANGS.has(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'auto'
		const audio = await readRaw(req, 12 * 1024 * 1024)
		return reply(req, res, 200, await transcribe(audio, contentType, lang))
	}

	const key = `${req.method} ${route}`
	const handler = routes[key]
	if (!handler) return reply(req, res, 404, { error: 'Not found.' })
	let result = await handler(req.method === 'POST' ? await readBody(req, route === 'send' || route === 'new') : null, url)
	// Include screen-only prompts and metadata, which can change without
	// changing the transcript's file version.
	if (key === 'GET chat' && result.available) {
		const revision = crypto.createHash('sha256').update(JSON.stringify(result)).digest('hex').slice(0, 20)
		if (url.searchParams.get('since') === revision) result = { unchanged: true }
		else result.revision = revision
	}
	if (BROADCAST_AFTER.has(key)) triggerBroadcast()
	return reply(req, res, 200, result || { ok: true })
}

const boardServer = http
	.createServer((req, res) => {
		handle(req, res).catch((error) => {
			if (!error.status) console.error(new Date().toISOString(), req.method, req.url, error.message)
			if (!res.headersSent) reply(req, res, error.status || 400, { error: error.message || 'Something went wrong. Try again.' })
		})
	})
	.listen(PORT, '127.0.0.1', () => console.log(`ai-whisperer (${NODE_NAME}/${NODE_ROLE}) listening on 127.0.0.1:${PORT}`))

installSockets(boardServer, { isAuthed, isAllowedOrigin, terminal: (ws, hello) => openTerminal(ws, hello, paneOf), voice: (ws, hello, req) => handleVoiceSocket(ws, hello, req) })

watchLoop()

function cleanPictures() {
	expirePictures(PICTURE_DIR).catch((error) => console.error('Picture cleanup failed', error.code))
}
cleanPictures()
setInterval(cleanPictures, 60 * 60 * 1000).unref()
