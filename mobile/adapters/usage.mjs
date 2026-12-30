// SPDX-License-Identifier: MIT
// Ask the local CLIs for subscription limits. No auth file, keychain or model prompt.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { findBinary } from './agy.mjs'
import { codexInfo } from './codex.mjs'

const run = promisify(execFile)
const cliEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(BOARD_|TMUX|CLAUDECODE$)/.test(key)))
const unavailable = (reason = 'Usage unavailable') => ({ groups: [], reason })
const remaining = (used) => 1 - Math.min(100, Math.max(0, used)) / 100

export function codexLimits(result) {
	const limits = Object.values(result?.rateLimitsByLimitId || {})
	if (!limits.length && result?.rateLimits) limits.push(result.rateLimits)
	const groups = []
	for (const limit of limits) {
		const buckets = []
		for (const id of ['primary', 'secondary']) {
			const win = limit?.[id]
			if (!Number.isFinite(win?.usedPercent)) continue
			const mins = win.windowDurationMins
			const name = mins === 300 ? '5-hour' : mins === 10080 ? 'Weekly' : mins === 1440 ? 'Daily'
				: Number.isFinite(mins) && mins > 0 ? (mins % 60 ? mins + ' min' : mins / 60 + '-hour') : id === 'primary' ? 'Primary' : 'Secondary'
			const seconds = win.resetsAt
			const resetTime = Number.isFinite(seconds) && seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000).toISOString() : null
			buckets.push({ id, name, remainingFraction: remaining(win.usedPercent), resetTime })
		}
		if (buckets.length) {
			const label = limit.limitName || limit.limitId
			const name = label && /^[a-z0-9 ._-]{1,48}$/i.test(label) && label !== 'codex' ? 'Codex · ' + label : 'Codex'
			groups.push({ name, buckets })
		}
	}
	return groups.length ? { groups, updatedAt: Date.now() } : unavailable('No Codex subscription limits reported')
}

async function codexUsage() {
	const { bin, info } = await codexInfo()
	if (!bin) return unavailable('Codex CLI is not installed')
	if (!info.signedIn) return unavailable('Sign in with ChatGPT using codex login')
	return new Promise((resolve) => {
		const child = spawn(bin, ['app-server', '--listen', 'stdio://'], { stdio: ['pipe', 'pipe', 'ignore'], env: cliEnv() })
		let buffer = ''
		let done = false
		const timer = setTimeout(() => finish(), 5800)
		const login = unavailable('ChatGPT sign-in expired. Run codex login on this machine.')
		function finish(data) {
			if (done) return
			done = true
			clearTimeout(timer)
			child.stdin.end()
			child.kill()
			resolve(data || unavailable('Could not read Codex limits'))
		}
		const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n')
		child.on('error', () => finish())
		child.on('close', () => finish())
		child.stdin.on('error', () => finish())
		child.stdout.setEncoding('utf8')
		child.stdout.on('data', (chunk) => {
			buffer += chunk
			if (buffer.length > 1024 * 1024) return finish()
			const lines = buffer.split('\n')
			buffer = lines.pop()
			for (const line of lines) {
				let msg
				try { msg = JSON.parse(line) } catch { continue }
				if (done || !msg) return
				if (msg.id === 1 && msg.result) {
					send({ method: 'initialized' })
					send({ id: 2, method: 'account/rateLimits/read', params: {} })
				} else if (msg.id === 3) {
					if (!msg.result?.account) return finish(login)
					send({ id: 4, method: 'account/rateLimits/read', params: {} })
				} else if (msg.id === 2 || msg.id === 4) {
					if (msg.result) return finish(codexLimits(msg.result))
					if (!/401|unauthorized|expired|authentication/i.test(msg.error?.message || '')) return finish()
					// Let the CLI renew its own session once. Never handle credentials.
					if (msg.id === 4) return finish(login)
					send({ id: 3, method: 'account/read', params: { refreshToken: true } })
				} else if (msg.id === 1 && msg.error) return finish()
			}
		})
		send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'whisperer-deck', version: '1.0' } } })
	})
}

// Parse only plan rows, never arbitrary CLI output (which may contain account details).
export function claudeLimits(screen) {
	const lines = screen.split('\n').map((line) => line.trim())
	const buckets = []
	for (let i = 0; i < lines.length; i++) {
		// Newer CLIs append a pace badge. Keep only the plan label.
		const label = lines[i].split(/\s+·\s+/, 1)[0]
		const heading = label.match(/^Current (session|week|month)(?: \(([A-Za-z0-9 .+-]{1,32})\))?$/i)
		if (!heading) continue
		const row = lines[i + 1]?.match(/(\d+(?:\.\d+)?)%\s*(used|left|remaining)\b/i)
		if (!row) continue
		const used = row[2].toLowerCase() === 'used' ? Number(row[1]) : 100 - Number(row[1])
		const reset = lines[i + 2]?.match(/^Resets? ([A-Za-z0-9,:./_+() -]{1,72})(?: ·.*)?$/i)?.[1]
		const name = { session: 'Session', week: 'Weekly', month: 'Monthly' }[heading[1].toLowerCase()]
		const extra = heading[2] && heading[2].toLowerCase() !== 'all models' ? ' · ' + heading[2] : ''
		buckets.push({ name: name + extra, remainingFraction: remaining(used), resetLabel: reset || null })
	}
	if (buckets.length) return { groups: [{ name: 'Claude Code', buckets }], updatedAt: Date.now() }
	if (/trust this folder|Is this a project you created/i.test(screen)) return unavailable('Open Claude Code in the board work folder to review trust')
	if (/not logged in|please run \/login|sign in to Claude/i.test(screen)) return unavailable('Sign in to Claude Code on this machine')
	return null
}

async function claudeUsage(workRoot) {
	const bin = await findBinary('claude')
	if (!bin) return unavailable('Claude Code is not installed')
	// The interactive CLI exposes /usage but no JSON usage command. Give it a
	// private tmux server, no plugins or MCP, and never answer a trust/login prompt.
	const dir = await fs.mkdtemp('/tmp/deck-usage-')
	const name = path.basename(dir)
	const socket = path.join(dir, 'tmux')
	const opts = { timeout: 1200, maxBuffer: 128 * 1024, env: cliEnv() }
	const tmux = (...args) => run('tmux', ['-S', socket, '-f', '/dev/null', ...args], opts)
	try {
		await tmux('new-session', '-d', '-s', name, '-x', '148', '-y', '60', '-c', workRoot, bin, '--safe-mode', '--strict-mcp-config', '/usage')
		const deadline = Date.now() + 4800
		while (Date.now() < deadline) {
			await sleep(300)
			const { stdout } = await tmux('capture-pane', '-p', '-t', '=' + name + ':')
			const usage = claudeLimits(stdout)
			if (usage) return usage
		}
		return unavailable('No plan limits in Claude Code /usage')
	} finally {
		await tmux('kill-session', '-t', '=' + name).catch(() => {})
		await fs.rm(dir, { recursive: true, force: true })
	}
}

// Settings only. Coalesce requests from multiple devices and bound manual retries.
let cached
export function getSubscriptionUsage({ workRoot, force = false }) {
	if (!cached || (!cached.pending && Date.now() - cached.at > (force ? 5000 : 90_000))) {
		const entry = { pending: true }
		entry.promise = Promise.all([
			codexUsage().catch(() => unavailable('Could not read Codex limits')),
			claudeUsage(workRoot).catch(() => unavailable('Could not read /usage. Check Claude Code supports safe mode.')),
		]).then(([codex, claude]) => {
			entry.pending = false
			entry.at = Date.now()
			return { codex, claude }
		})
		cached = entry
	}
	return cached.promise
}
