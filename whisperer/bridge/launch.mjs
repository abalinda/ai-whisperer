// The native action supplies only the opaque route and pane identity. Re-read
// the config and fresh probe at execution time, including restored terminals.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { directory, evidenceCode, quote, readTargets, transport } from './routes.mjs'

const connecting = Symbol('first probe')
const probeWindow = 12_000

export function plan(dir, args, now) {
	const result = resolveLaunch(dir, args, now)
	return result === connecting ? undefined : result
}

function resolveLaunch(dir, [action, node, route, target, expected, ...extra], at) {
	const host = readTargets(dir).find(host => host.node === node && (host.route ?? 'local') === route)
	if (!host || extra.length) return
	const snapshot = JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'))
	// The helper may finish an atomic publication during the read.
	const now = at ?? Date.now()
	const current = snapshot.machines?.find(item => item.node === node && item.route === host.route)
	const fresh = time => Number.isSafeInteger(time) && time <= now && now - time < 30_000
	if (snapshot.version !== 1 || !fresh(snapshot.updatedAt) || !current) return
	// Restore may have queued a previously verified attachment just before the
	// helper published its first, still empty probe. Never reuse that old row.
	if (action === 'attach' && current.failure === 'connecting' && current.online === false &&
		current.updatedAt === 0 && fresh(current.lastAttempt) && now - current.lastAttempt < probeWindow) return connecting
	if (!fresh(current.updatedAt) || current.online !== true) return
	let script = 'unset TMUX TMUX_PANE\n'
	if (action === 'shell' && node !== 'mac' && /^shell-[0-9a-f]{8}$/.test(target) && expected == null) {
		script += 'exec tmux new-session -s ' + target
	} else if (action === 'attach' && typeof target === 'string' && /^(?:mac|boat|hetzner):[1-9]\d{0,12}:%\d{1,10}:[1-9]\d{0,15}$/.test(target)) {
		const row = current.sessions.find(row => row.node === node && target === [node, row.pid, row.id, row.created].join(':'))
		if (!row || !Number.isSafeInteger(row.pid) || !Number.isSafeInteger(row.created) || row.created % 1000 ||
			!/^%\d{1,10}$/.test(row.id) || (row.evidence ?? 'unknown') !== expected) return
		if (expected !== 'unknown' && !/^[a-f0-9]{24}$/.test(expected)) return
		// The server may have restarted between the last response and this click.
		// Read the current checkout in place. No path, title or branch is a shell argument.
		const check = [
			evidenceCode,
			"const read = format => require('node:child_process').execFileSync('tmux', ['display-message', '-p', '-t', process.argv[1], format], {timeout: 1200, encoding: 'utf8'}).trimEnd()",
			"if (read('#{pid}:#{session_created}:#{pane_id}') !== process.argv[2]) process.exit(1)",
			"if (process.argv[3] !== 'unknown' && observe(read('#{pane_current_path}')).evidence !== process.argv[3]) process.exit(1)",
		].join('\n')
		script += 'node -e ' + quote(check) + ' ' + row.id + ' ' + row.pid + ':' + row.created / 1000 + ':' + row.id + ' ' + expected
		script += ' || { echo "tmux: stale pane or changed checkout" >&2; exit 1; }\nexec tmux attach-session -t ' + row.id
	} else return
	if (node === 'mac') return { exe: '/bin/sh', args: ['-c', script] }
	return transport(host, '/bin/sh -c ' + quote(script), true)
}

async function awaitLaunch(dir, args) {
	const deadline = performance.now() + probeWindow
	do {
		// Each read checks the configured route again. A changed route, a failed
		// probe or mismatched pane is final, and no transport is ever retried.
		const next = resolveLaunch(dir, args)
		if (next !== connecting) return next
		await delay(150)
	} while (performance.now() < deadline)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		const args = process.argv.slice(2)
		const review = args[0] === '--review'
		const launch = await awaitLaunch(directory(review), review ? args.slice(1) : args)
		if (!launch) throw new Error()
		const child = spawn(launch.exe, launch.args, { stdio: 'inherit' })
		const [exit] = await once(child, 'close')
		process.exitCode = exit ?? 1
	} catch {
		console.error('Whisperer: stale pane or machine. Refresh Machines and try again.')
		process.exitCode = 1
	}
}
