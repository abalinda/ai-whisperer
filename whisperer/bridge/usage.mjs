import fs from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { agyLimits, claudeLimits, codexLimits, statusLimits, unavailable } from './limits.mjs'

const run = promisify(execFile)
const environment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
	!/^(BOARD_|TMUX|CLAUDECODE$|CMUX_|ANTHROPIC_API_KEY$|OPENAI_API_KEY$)/.test(key)))

async function executable(name) {
	const dirs = ['/opt/homebrew/bin', '/usr/local/bin', ...process.env.PATH.split(path.delimiter),
		path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.gemini/bin')]
	if (name === 'codex') dirs.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS')
	for (const dir of new Set(dirs)) {
		if (!path.isAbsolute(dir)) continue
		const file = path.join(dir, name)
		try { await fs.access(file, fs.constants.X_OK); return file } catch {}
	}
}

// No chat, account details, login refresh or credit actions.
export async function readCodex(bin, signal) {
	return new Promise(resolve => {
		const child = spawn(bin, ['app-server', '--listen', 'stdio://'], { stdio: ['pipe', 'pipe', 'ignore'],
			env: environment(), cwd: os.homedir(), signal })
		const input = createInterface({ input: child.stdout, terminal: false })
		const timer = setTimeout(() => finish(unavailable('timeout')), 6500)
		let finished = false
		let initialized = false
		let size = 0
		function finish(view = unavailable('unavailable')) {
			if (finished) return
			finished = true
			clearTimeout(timer)
			input.close()
			child.stdin.end()
			child.kill()
			resolve(view)
		}
		const send = msg => child.stdin.write(JSON.stringify(msg) + '\n')
		child.stdout.on('data', chunk => { if ((size += chunk.byteLength) > 1024 * 1024) finish() })
		for (const stream of [child, child.stdin, input]) stream.on('error', () => finish())
		child.on('close', () => finish())
		input.on('line', line => {
			if (finished) return
			let message
			try { message = JSON.parse(line) } catch { return }
			if (message?.id === 1 && !initialized) {
				if (!message.result) return finish()
				initialized = true
				send({ method: 'initialized' })
				send({ id: 2, method: 'account/rateLimits/read', params: {} })
			} else if (message?.id === 2 && initialized) {
				if (message.result) return finish(codexLimits(message.result))
				if (/401|unauthorized|expired|authentication|login|sign in/i.test(message.error?.message)) return finish(unavailable('login'))
				finish()
			}
		})
		send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'whisperer', version: '1.0' } } })
	})
}

async function statusReading(dir, now) {
	try {
		const file = path.join(dir, 'claude-limits.json')
		const stat = await fs.lstat(file)
		if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 4096) return
		const at = Math.floor(stat.mtimeMs)
		if (at > now || now - at >= 90_000) return
		const data = statusLimits(JSON.parse(await fs.readFile(file, 'utf8')))
		if (data.groups.length) return { ...data, updatedAt: at, source: 'statusline' }
	} catch {}
}

// A private, short-lived tmux server can only display /usage. No input is ever
// sent to the CLI, even if a folder needs trust or an account needs sign-in.
export async function readClaude(bin, signal, cwd) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperer-plan-'))
	const socket = path.join(dir, 't')
	const env = environment()
	const tmux = (args, signal) => run('tmux', ['-S', socket, '-f', '/dev/null', ...args], {
		env, signal, timeout: 1400, maxBuffer: 128 * 1024,
	})
	try {
		await tmux(['new-session', '-d', '-s', 'usage', '-x', '150', '-y', '60', '-c', cwd, bin,
			'--safe-mode', '--strict-mcp-config', '/usage'], signal)
		const deadline = Date.now() + 6500
		let prior
		while (Date.now() < deadline) {
			await delay(280, undefined, { signal })
			const { stdout } = await tmux(['capture-pane', '-p', '-t', '=usage:'], signal)
			const view = claudeLimits(stdout)
			if (!view) continue
			if (view.reason || JSON.stringify(view) === JSON.stringify(prior)) return view
			prior = view
		}
		return prior || unavailable('timeout')
	} finally {
		await tmux(['kill-server']).catch(() => {})
		await fs.rm(dir, { recursive: true, force: true })
	}
}

async function read(provider, dir, force, signal) {
	if (provider === 'claude' && !force) {
		const status = await statusReading(dir, Date.now())
		if (status) return status
	}
	const bin = await executable(provider)
	if (!bin) return unavailable('missing')
	if (provider === 'codex') return readCodex(bin, signal)
	if (provider === 'claude') {
		const file = new URL('../../local/whisperer/usage-directory', import.meta.url)
		const working = (await fs.readFile(file, 'utf8').catch(() => '')).trim()
		const cwd = process.env.BOARD_WORK_ROOT || (path.isAbsolute(working) && working) ||
			process.env.CMUXTERM_REPO_ROOT || os.homedir()
		return readClaude(bin, signal, cwd)
	}
	const { stdout } = await run(bin, ['usage', '--json'], { env: environment(), cwd: os.homedir(), signal,
		timeout: 6500, maxBuffer: 1024 * 1024 })
	return agyLimits(JSON.parse(stdout))
}

// All windows share one in-memory Mac reading per provider. No startup work,
// no background usage polling, no durable response history.
export function usageReader(dir, sample = read, now = Date.now) {
	const cache = new Map()
	const controller = new AbortController()
	function get(provider, force = false) {
		if (!['codex', 'claude', 'agy'].includes(provider)) throw new Error('Unknown provider')
		const prior = cache.get(provider)
		// A status line may already be near expiry when the popover opens.
		const age = now() - (force ? prior?.at : prior?.observedAt)
		if (prior?.pending || (age >= 0 && age < (force ? 5000 : 90_000))) return prior.promise
		const entry = { pending: true }
		entry.promise = Promise.resolve().then(() => sample(provider, dir, force, controller.signal))
			.catch(error => unavailable(error.code === 'ENOENT' ? 'missing' : error.killed ? 'timeout' : 'unavailable'))
			.then(data => {
				entry.pending = false
				entry.at = now()
				entry.observedAt = data.updatedAt ?? entry.at
				return { host: 'mac', provider, source: provider, ...data, updatedAt: entry.observedAt }
			})
		cache.set(provider, entry)
		return entry.promise
	}
	return { get, stop: () => controller.abort() }
}
