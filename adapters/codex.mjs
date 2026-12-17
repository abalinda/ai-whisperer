// SPDX-License-Identifier: MIT
// Use each machine's Codex CLI and its own ChatGPT login. Never read auth.json.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { findBinary } from './agy.mjs'

const run = promisify(execFile)
const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
const modes = [
	{ id: 'default', label: 'Codex defaults' },
	{ id: 'read-only', label: 'Read only' },
	{ id: 'workspace-write', label: 'Workspace write' },
]

export function codexCatalog(models) {
	const families = []
	for (const m of Array.isArray(models) ? models : []) {
		if (m.visibility !== 'list' || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(m.slug)) continue
		const efforts = (m.supported_reasoning_levels || [])
			.filter((v) => ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].includes(v.effort))
			.map(({ effort }) => ({ effort, modelId: m.slug }))
		families.push({ family: m.slug, label: m.display_name || m.slug, efforts })
	}
	return { families, modes, efforts: [], presets: [] }
}

let cached
export async function codexInfo(refresh = false) {
	if (!refresh && cached?.until > Date.now()) return cached.value
	const value = await inspect()
	cached = { until: Date.now() + 60_000, value }
	return value
}

async function inspect() {
	const bin = await findBinary('codex') || (process.platform === 'darwin' && await fs.access(bundled, fs.constants.X_OK).then(() => bundled, () => null))
	const info = { installed: Boolean(bin), signedIn: false, label: 'OpenAI Codex', badge: 'Codex', defaults: { model: 'Default', effort: 'default' }, catalog: codexCatalog([]) }
	if (bin) {
		try {
			const { stdout, stderr } = await run(bin, ['login', 'status'], { timeout: 4000 })
			info.signedIn = /Logged in using ChatGPT/i.test(stdout + stderr)
		} catch {}
		if (info.signedIn) {
			try {
				const cache = JSON.parse(await fs.readFile(path.join(home, 'models_cache.json'), 'utf8'))
				info.catalog = codexCatalog(cache.models)
			} catch {}
		}
	}
	return { bin, info }
}

export function codexArgs(info, { mode, resume, resumeId, model, effort }) {
	if (!info.signedIn) throw new Error('Sign in with ChatGPT using codex login on the selected machine.')
	if (resumeId && !threadIdPattern.test(resumeId)) throw new Error('Invalid Codex thread.')
	const args = resumeId ? ['resume', resumeId] : resume ? ['resume', '--last'] : []
	args.push('--no-alt-screen')
	if (mode && !['default', 'auto'].includes(mode)) {
		if (!modes.some((m) => m.id === mode)) throw new Error('Invalid Codex sandbox mode.')
		args.push('--sandbox', mode)
	}
	const family = info.catalog.families.find((f) => f.family === model)
	if (model) {
		if (!family) throw new Error('Choose a Codex model on this machine.')
		args.push('--model', model)
	}
	if (effort) {
		if (!family?.efforts.some((e) => e.effort === effort)) throw new Error('Choose a supported Codex effort.')
		args.push('-c', 'model_reasoning_effort=' + effort)
	}
	return args
}

// The TUI is the source of truth. Never guess a transcript from shared cwd or mtime.
export function codexStatus(screen) {
	const tail = screen.trimEnd().split('\n').slice(-16).join('\n')
	if (/trust all and continue|continue without trusting|press enter to (?:confirm|continue)|select (?:model|reasoning effort)|would you like to (?:run|make|allow)|do you trust (?:the contents|this)|sign in with chatgpt/i.test(tail))
		return { status: 'needs-you', note: 'Review the Codex prompt' }
	if (/esc to (?:interrupt|cancel)/i.test(tail)) return { status: 'working', note: 'Codex is working' }
	if (/^\s*›\s*\d+\./m.test(tail)) return { status: 'needs-you', note: 'Choose an option in Codex' }
	if (/^\s*›/m.test(tail)) return { status: 'done', note: 'Ready' }
	return { status: 'running', note: 'Codex is running' }
}

// Only consider files held for writing by Codex in this terminal's foreground job.
// A shell, npm wrapper, or background agent may share the tty and working directory.
export async function codexTranscript(tty) {
	if (!/^\/dev\/(?:ttys\d+|pts\/\d+)$/.test(tty)) return null
	const opts = { timeout: 2000, maxBuffer: 4 * 1024 * 1024 }
	try {
		const ps = await run('ps', ['-ww', '-t', tty, '-o', 'pid=,pgid=,tpgid=,comm='], opts)
		const pids = []
		for (const line of ps.stdout.split('\n')) {
			const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/)
			if (match && match[2] === match[3] && /^codex(?:[-.][\w.-]+)?$/.test(path.basename(match[4]))) pids.push(match[1])
		}
		if (!pids.length) return null
		const lsof = process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof'
		const files = await run(lsof, ['-nP', '-a', '-p', pids.join(','), '-Ffan'], opts)
		const root = await fs.realpath(path.join(home, 'sessions'))
		const candidates = new Set()
		let writable = false
		for (const line of files.stdout.split('\n')) {
			if (line.startsWith('f')) writable = false
			if (line === 'au' || line === 'aw') writable = true
			if (!writable || !line.startsWith('n' + root + path.sep)) continue
			const file = line.slice(1)
			if (/^\d{4}\/\d{2}\/\d{2}\/rollout-[\dT:-]+-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.jsonl$/.test(path.relative(root, file))) candidates.add(file)
		}
		if (candidates.size !== 1) return null
		const [file] = candidates
		return (await fs.realpath(file)) === file ? file : null
	} catch {
		return null // During startup or a thread switch the pane can have no rollout yet.
	}
}

function messageText(content) {
	if (!Array.isArray(content)) return ''
	return content.map((block) => {
		if (['text', 'Text', 'output_text'].includes(block?.type)) return block.text
		if (['image', 'local_image'].includes(block?.type)) return '[Picture]'
		return ''
	}).filter(Boolean).join('\n').trim()
}

// Only user events represent actual requests. Raw user-role records also contain
// injected workspace instructions. Reasoning and developer messages stay private.
export function addCodexRecord(t, line, limit, file) {
	let record
	try { record = JSON.parse(line) } catch { return }
	const { type, payload: p, timestamp } = record || {}
	if (!p) return
	if (type === 'session_meta') {
		t.threadId = p.id
		t.codexSession = p.source === 'cli' && !p.parent_thread_id && Boolean(p.id) && file.endsWith('-' + p.id + '.jsonl')
		return
	}
	if (!t.codexSession) return
	const push = (item) => {
		const row = { n: t.seq++, at: Date.parse(timestamp) || null, ...item }
		t.items.push(row)
		if (t.items.length > limit) t.items.shift()
		return row
	}
	if (type === 'turn_context') {
		t.model = typeof p.model === 'string' ? p.model : null
		t.effort = typeof p.effort === 'string' ? p.effort : null
	} else if (type === 'event_msg') {
		if (p.type === 'user_message' || (p.type === 'item_completed' && p.item?.type === 'UserMessage')) {
			const text = p.type === 'user_message' ? String(p.message || '').trim() : messageText(p.item.content)
			if (!text) return
			if (t.userEvent && t.userEvent !== p.type) return // CLI versions can emit both formats.
			t.userEvent = p.type
			t.lastPrompt = text.slice(0, 300)
			push({ kind: 'user', text })
		} else if (p.type === 'task_started') {
			t.userEvent = null
		} else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
			for (const tool of t.tools.values()) tool.status = p.type === 'turn_aborted' ? 'error' : 'ok'
			t.tools.clear()
		} else if (p.type === 'token_count') {
			const used = p.info?.last_token_usage?.total_tokens
			const size = p.info?.model_context_window
			if (Number.isFinite(used) && size > 0) t.contextPct = Math.min(100, Math.round(100 * used / size))
		}
	} else if (type === 'response_item') {
		if (p.type === 'message' && p.role === 'assistant') {
			const text = messageText(p.content)
			if (text) push({ kind: 'assistant', text })
		} else if (['function_call', 'custom_tool_call'].includes(p.type) && p.call_id) {
			let args
			try { args = JSON.parse(p.arguments) } catch {}
			const summary = args?.cmd || args?.command || args?.file_path || args?.description ||
				(p.name === 'apply_patch' && p.input?.match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m)?.[1]) || ''
			const name = p.name === 'exec_command' ? 'Bash' : p.name === 'apply_patch' ? 'Edit' : p.name || 'Tool'
			t.tools.set(p.call_id, push({ kind: 'tool', name, summary: String(summary).split('\n')[0].slice(0, 160), status: 'running' }))
		} else if (['function_call_output', 'custom_tool_call_output'].includes(p.type)) {
			const tool = t.tools.get(p.call_id)
			if (!tool) return
			const output = typeof p.output === 'string' ? p.output : messageText(p.output)
			tool.status = /(?:^|\n)Process exited with code (?!0\b)|"exit_code"\s*:\s*[1-9]/.test(output) ? 'error' : 'ok'
			tool.result = output.slice(0, 4000).split('\n').slice(0, 40).join('\n')
			t.tools.delete(p.call_id)
		}
	}
}

// Approvals and CLI pickers are interactive overlays, absent from the saved conversation.
// If no unique rollout is open, show only messages visible in this same pane.
export function codexScreenChat(screen, hasHistory) {
	const { status } = codexStatus(screen)
	const lines = screen.trimEnd().split('\n').map((line) => line.trimEnd())
	if (status === 'needs-you') {
		// Keep the full visible command, even when it wraps over many lines.
		const start = lines.findLastIndex((line) => /^\s*(?:would you like to |do you trust |select (?:model|reasoning))/i.test(line))
		return { notice: lines.slice(Math.max(0, start)).join('\n').trim() }
	}
	if (status === 'running' && !hasHistory) return { notice: lines.slice(-24).join('\n').trim() }
	if (hasHistory) return {}
	const end = lines.findLastIndex((line) => /^›(?: |$)/.test(line))
	const items = []
	for (const line of lines.slice(0, end < 0 ? lines.length : end)) {
		if (/esc to (?:interrupt|cancel)/i.test(line)) break
		if (/^[›•] /.test(line)) items.push({ n: items.length, kind: line.startsWith('›') ? 'user' : 'assistant', text: line.slice(2) })
		else if (items.length && /^  \S/.test(line)) items.at(-1).text += '\n' + line.trim()
	}
	return { items, visibleOnly: items.length > 0 }
}

const threadIdPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

// Read only bounded headers of CLI rollouts. Never accept a client-supplied path.
export async function codexThreads(folder, root = path.join(home, 'sessions')) {
	const entries = await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
	const recent = entries.filter((e) => e.isFile() && /^rollout-[\dT:-]+-[a-f\d-]{36}\.jsonl$/i.test(e.name))
		.sort((a, b) => b.name.localeCompare(a.name)).slice(0, 300)
	const threads = []
	for (const entry of recent) {
		if (threads.length >= 40) break
		let handle
		try {
			handle = await fs.open(path.join(entry.parentPath, entry.name), 'r')
			const buffer = Buffer.alloc(256 * 1024)
			const { bytesRead } = await handle.read(buffer)
			const lines = buffer.toString('utf8', 0, bytesRead).split('\n')
			const meta = JSON.parse(lines.shift())
			const p = meta.payload
			if (meta.type !== 'session_meta' || p?.source !== 'cli' || p.parent_thread_id || p.cwd !== folder ||
				!threadIdPattern.test(p.id) || !entry.name.endsWith('-' + p.id + '.jsonl')) continue
			let title = ''
			for (const line of lines) {
				if (!line.includes('"event_msg"')) continue
				let event
				try { event = JSON.parse(line) } catch { continue }
				if (event.type !== 'event_msg') continue
				const msg = event.payload
				if (msg?.type === 'user_message') title = String(msg.message || '')
				if (msg?.type === 'item_completed' && msg.item?.type === 'UserMessage') title = messageText(msg.item.content)
				if (title) break
			}
			threads.push({ id: p.id, title: title.split('\n')[0].slice(0, 90), at: (await handle.stat()).mtimeMs })
		} catch {
			// A thread may be archived or still starting during enumeration.
		} finally {
			await handle?.close()
		}
	}
	return threads.sort((a, b) => b.at - a.at)
}
