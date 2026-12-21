import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const run = promisify(execFile)
const dir = path.join(os.homedir(), '.config', 'whisperer-cmux')
const probe = fileURLToPath(new URL('./probe.cjs', import.meta.url))
// The remote command carries only the fixed probe source. Never interpolate a
// session, configuration value or another machine's response into this command.
const command = "node -e '" + fs.readFileSync(probe, 'utf8').replaceAll("'", "'\\''") + "'"

export function machines(config = {}) {
	if (!config || typeof config !== 'object' || Array.isArray(config) ||
		Object.keys(config).some(k => !['boat', 'hetzner'].includes(k))) throw new Error('Invalid machines.json')
	const hosts = [{ node: 'mac', label: 'Mac', exe: process.execPath, args: [probe] }]
	if ('boat' in config) {
		if (typeof config.boat !== 'string' || !/^bx_[A-Za-z0-9_-]{1,64}$/.test(config.boat)) throw new Error('Invalid Boat box ID')
		hosts.push({ node: 'boat', label: 'boat.dev', exe: 'boat', args: ['ssh', '--no-update', config.boat, '--', command] })
	}
	if ('hetzner' in config) {
		if (typeof config.hetzner !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,126}$/.test(config.hetzner)) throw new Error('Invalid SSH alias')
		hosts.push({ node: 'hetzner', label: 'Hetzner', exe: 'ssh', args: ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ForwardAgent=no', config.hetzner, command] })
	}
	return hosts
}

const clean = value => typeof value === 'string' ? Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')).slice(0, 96).join('').toWellFormed() : ''
export function sanitize(node, rows) {
	if (!Array.isArray(rows)) throw new Error('Invalid probe response')
	const sessions = new Map()
	for (const row of rows) {
		if (!row || typeof row.id !== 'string' || !/^%[0-9]{1,10}$/.test(row.id)) continue
		const { id, pid, created, harness, status } = row
		if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(created) || created <= 0) continue
		if (!['codex','claude','agy','shell'].includes(harness) || !['working','needs-you','done','running','shell'].includes(status)) continue
		const session = clean(row.session)
		if (!session) continue
		const projectID = typeof row.projectID === 'string' && /^[0-9a-f]{24}$/.test(row.projectID) ? row.projectID : undefined
		sessions.set(id, { node, id, pid, created, session, title: session, project: clean(row.project), ...(projectID && { projectID }), status, harness })
	}
	return [...sessions.values()].sort((a, b) => a.created - b.created || Number(a.id.slice(1)) - Number(b.id.slice(1)))
}

export async function poll({ node, label, exe, args }, signal) {
	try {
		const { stdout } = await run(exe, args, { signal, timeout: 7000, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' })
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
		return { node, label, online: true, updatedAt: Date.now(), sessions }
	} catch {
		return { node, label, online: false, updatedAt: Date.now(), sessions: [] }
	}
}

export function writeSnapshot(directory, machines) {
	const temporary = path.join(directory, '.sessions-' + crypto.randomUUID())
	try {
		fs.writeFileSync(temporary, JSON.stringify({ version: 1, updatedAt: Date.now(), machines }), { flag: 'wx', mode: 0o600 })
		fs.renameSync(temporary, path.join(directory, 'sessions.json'))
	} finally {
		fs.rmSync(temporary, { force: true })
	}
}

function start() {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
	const stat = fs.lstatSync(dir)
	if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new Error('Invalid snapshot directory')
	if (stat.mode & 0o077) fs.chmodSync(dir, 0o700)
	const file = path.join(dir, 'machines.json')
	const targets = machines(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {})
	const state = targets.map(({ node, label }) => ({ node, label, online: false, updatedAt: 0, sessions: [] }))
	const once = process.argv.includes('--once')
	const controller = new AbortController()
	const { signal } = controller
	if (!once && process.argv.includes('--parent')) {
		process.stdin.once('end', () => controller.abort())
		process.stdin.resume()
	}
	async function refresh(target, index) {
		while (!signal.aborted) {
			const result = await poll(target, signal)
			if (signal.aborted) return
			state[index] = result
			writeSnapshot(dir, state)
			if (once) return
			await delay(target.node === 'mac' ? 3000 : 8000, undefined, { signal })
		}
	}
	return Promise.all(targets.map(refresh)).catch(error => {
		if (signal.aborted && error.name === 'AbortError') return
		controller.abort()
		process.stdin.pause()
		throw error
	})
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try { await start() } catch {
		console.error('Whisperer could not start. Check machines.json and the snapshot directory permissions.')
		process.exitCode = 1
	}
}
