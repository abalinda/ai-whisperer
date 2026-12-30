import crypto from 'node:crypto'
import fs from 'node:fs'
import { usageReader } from './usage.mjs'
import { createInterface } from 'node:readline'
import { directory, machines, readTargets, resourceCommand } from './routes.mjs'
export { machines }
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const clean = value => typeof value === 'string' ? Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')).slice(0, 96).join('').toWellFormed() : ''
export function sanitize(node, rows) {
	if (!Array.isArray(rows)) throw new Error('Invalid probe response')
	const sessions = new Map()
	for (const row of rows) {
		if (!row || typeof row.id !== 'string' || !/^%[0-9]{1,10}$/.test(row.id)) continue
		const { id, pid, created, harness, status } = row
		if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(created) || created <= 0 || created % 1000 !== 0) continue
		if (!['codex','claude','agy','shell'].includes(harness) || !['working','needs-you','done','running','shell','check'].includes(status)) continue
		const session = clean(row.session)
		if (!session) continue
		const detail = {}
		for (const key of ['projectID', 'repositoryID', 'evidence']) {
			if (typeof row[key] === 'string' && /^[0-9a-f]{24}$/.test(row[key])) detail[key] = row[key]
		}
		if (typeof row.revision === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(row.revision)) {
			detail.revision = row.revision
			detail.branch = clean(row.branch)
		}
		sessions.set(id, { node, id, pid, created, session, title: session, project: clean(row.project), ...detail, status, harness })
	}
	return [...sessions.values()].sort((a, b) => a.created - b.created || Number(a.id.slice(1)) - Number(b.id.slice(1)))
}

export function failure(error) {
	if (error.killed || error.code === 124 || error.code === 'ETIMEDOUT' || /timed? out/i.test(error.stderr)) return 'timeout'
	if (error.code === 'ENOENT' || error.code === 127 || /command not found|: not found/i.test(error.stderr)) return 'tool'
	if (/permission denied|authentication failed|unauthorized|please (?:sign|log) in/i.test(error.stderr)) return 'auth'
	if (/resolve hostname|unreachable|refused|no route|connection (?:closed|reset)|could not connect/i.test(error.stderr)) return 'unreachable'
	return error instanceof SyntaxError ? 'invalid' : 'probe'
}

export async function poll({ node, label, exe, args, route }, signal) {
	const attempt = Date.now()
	try {
		const { stdout } = await run(exe, args, { signal, timeout: node === 'boat' ? 11000 : 7000, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' })
		const sessions = sanitize(node, JSON.parse(stdout))
		if (node === 'mac' && sessions.length) {
			// A shell inside cmux may already be attached via the user's tmux wrapper.
			// Only inspect Mac client devices. Never compare tty names across hosts.
			const clients = await run('tmux', ['list-clients', '-F', '#{client_tty} #{pane_id}'],
				{ timeout: 1200, signal }).catch(() => null)
			for (const line of clients?.stdout.split('\n') ?? []) {
				const match = /^\/dev\/(ttys\d+) (%\d+)$/.exec(line)
				const row = match && sessions.find(s => s.id === match[2])
				if (row) (row.clients ??= []).push(match[1])
			}
		}
		const updatedAt = Date.now()
		return { node, label, route, online: true, updatedAt, lastAttempt: attempt, lastSuccess: updatedAt, sessions }
	} catch (error) {
		return { node, label, route, online: false, updatedAt: Date.now(), lastAttempt: attempt, failure: failure(error), sessions: [] }
	}
}

export function writeSnapshot(directory, machines, configurationInvalid = false) {
	const value = { version: 1, updatedAt: Date.now(), machines, configurationInvalid }
	const temporary = path.join(directory, '.sessions-' + crypto.randomUUID())
	try {
		fs.writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
		fs.renameSync(temporary, path.join(directory, 'sessions.json'))
	} finally {
		fs.rmSync(temporary, { force: true })
	}
	return value
}

export async function sampleResources(host, signal) {
	const { exe, args } = resourceCommand(host)
	const result = { node: host.node, route: host.route }
	try {
		const { stdout } = await run(exe, args, { signal, timeout: host.node === 'boat' ? 12000 : 6000, maxBuffer: 8192, killSignal: 'SIGKILL' })
		const raw = JSON.parse(stdout)
		for (const key of ['load', 'uptime', 'memoryTotal', 'memoryFree', 'diskTotal', 'diskFree']) {
			const value = raw?.[key]
			if (Number.isFinite(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER) result[key] = value
		}
		if (!('load' in result || 'uptime' in result || 'memoryTotal' in result || 'diskTotal' in result)) result.failure = 'invalid'
	} catch (error) {
		result.failure = failure(error)
	}
	return { ...result, sampledAt: Date.now() }
}

function start() {
	const dir = directory(process.argv.includes('--review'))
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
	const stat = fs.lstatSync(dir)
	if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new Error('Invalid snapshot directory')
	if (stat.mode & 0o077) fs.chmodSync(dir, 0o700)
	const once = process.argv.includes('--once')
	const parent = !once && process.argv.includes('--parent')
	const jobs = new Map()
	const usage = usageReader(dir)
	let stopped = false
	let invalid = false
	let watcher
	let previous = []
	try {
		const value = JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'))
		if (value.version === 1 && Array.isArray(value.machines)) previous = value.machines
	} catch {}
	function send(message) {
		if (parent && !stopped) process.stdout.write(JSON.stringify(message) + '\n')
	}
	function publish() {
		if (stopped) return
		const rows = ['mac', 'boat', 'hetzner'].map(node => jobs.get(node)?.state).filter(Boolean)
		send({ type: 'snapshot', snapshot: writeSnapshot(dir, rows, invalid) })
	}
	function cancel(job) {
		clearTimeout(job.timer)
		job.poll?.abort()
		job.resources?.abort()
	}
	function shutdown() {
		stopped = true
		usage.stop()
		watcher?.close()
		for (const job of jobs.values()) cancel(job)
		jobs.clear()
	}
	// Replace a route before scheduling its first probe. A superseded response
	// cannot repopulate a removed host, even if the alias changes back.
	function reconcile() {
		if (stopped) return
		const targets = readTargets(dir)
		let changed = invalid !== Boolean(targets[0].configurationInvalid)
		invalid = Boolean(targets[0].configurationInvalid)
		for (const [node, job] of jobs) {
			if (!targets.some(host => host.node === node && host.route === job.host.route)) {
				jobs.delete(node)
				cancel(job)
				changed = true
			}
		}
		for (const host of targets) {
			const { node, label, route } = host
			if (jobs.has(node)) continue
			const prior = previous.find(row => row?.node === node && row.route === route)
			const last = prior?.lastSuccess ?? (prior?.online && prior.updatedAt)
			const lastSuccess = Number.isSafeInteger(last) && last > 0 && last <= Date.now() ? last : undefined
			const job = { host, state: { node, label, route, online: false, failure: 'connecting',
				updatedAt: 0, lastAttempt: Date.now(), lastSuccess, sessions: [] } }
			jobs.set(node, job)
			refresh(job)
			changed = true
		}
		previous = []
		if (changed) publish()
	}
	async function refresh(job) {
		if (job.poll || stopped) return
		clearTimeout(job.timer)
		const { node } = job.host
		job.poll = new AbortController()
		const state = await poll(job.host, job.poll.signal)
		if (stopped) return
		reconcile()
		if (jobs.get(node) !== job) return
		job.poll = null
		state.lastSuccess ??= job.state.lastSuccess
		job.state = state
		publish()
		if (!once) job.timer = setTimeout(() => {
			reconcile()
			if (jobs.get(node) === job) refresh(job)
		}, node === 'mac' ? 3000 : 8000)
	}
	async function details(job) {
		if (job.resources) return
		const controller = new AbortController()
		job.resources = controller
		const sample = await sampleResources(job.host, controller.signal)
		reconcile()
		if (controller.signal.aborted || jobs.get(job.host.node) !== job) return
		job.resources = null
		send({ type: 'resources', sample })
	}
	if (parent) {
		const input = createInterface({ input: process.stdin, terminal: false })
		input.once('close', shutdown)
		process.stdout.on('error', shutdown)
		input.on('line', line => {
			if (line.length > 512 || stopped) return
			let command
			try { command = JSON.parse(line) } catch { return }
			reconcile()
			const job = jobs.get(command?.node)
			if (!job || job.host.route !== (command.route ?? undefined)) return
			if (command.action === 'usage' && command.node === 'mac') {
				for (const provider of ['codex', 'claude', 'agy']) {
					usage.get(provider, command.force === true).then(usage => send({ type: 'usage', usage }))
				}
			}
			if (command.action === 'retry') refresh(job)
			if (command.action === 'sample') details(job)
			if (command.action === 'cancel') {
				job.resources?.abort()
				job.resources = null
			}
		})
	}
	if (!once) {
		// A dropped filesystem event is harmless. Every scheduled probe also reads the routes.
		try {
			watcher = fs.watch(dir, (_, filename) => { if (!filename || filename === 'machines.json') reconcile() })
			watcher.on('error', () => watcher.close())
		} catch {}
	}
	reconcile()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try { start() } catch {
		console.error('Whisperer could not start. Check machines.json and the snapshot directory permissions.')
		process.exitCode = 1
	}
}
