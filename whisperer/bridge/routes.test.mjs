import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { failure, machines, poll, sampleResources } from './bridge.mjs'
import { plan } from './launch.mjs'
import { readTargets } from './routes.mjs'

const bridge = fileURLToPath(new URL('./bridge.mjs', import.meta.url))

function fixture(t) {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-routes-'))
	t.after(() => fs.rmSync(home, { recursive: true, force: true }))
	const dir = path.join(home, '.config', 'whisperer-cmux')
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
	const targets = value => {
		const file = path.join(dir, 'machines.json')
		fs.writeFileSync(file + '.next', JSON.stringify(value))
		fs.renameSync(file + '.next', file)
	}
	const stub = (name, script) => fs.writeFileSync(path.join(home, name), '#!/bin/sh\nset -eu\n' + script, { mode: 0o700 })
	stub('tmux', 'exit 0')
	stub('ssh', 'exit 73')
	return { home, dir, targets, stub }
}

function parent(home) {
	const child = spawn(process.execPath, [bridge, '--parent'], { env: { PATH: home, HOME: home }, timeout: 18000 })
	const closed = once(child, 'close')
	const events = []
	createInterface({ input: child.stdout }).on('line', line => events.push(JSON.parse(line)))
	async function wait(predicate) {
		const deadline = Date.now() + 6500
		while (Date.now() < deadline && child.exitCode === null) {
			const match = predicate(events)
			if (match) return match
			await delay(25)
		}
		assert.fail('No matching event from the isolated bridge')
	}
	return { events, wait,
		send: data => child.stdin.write(JSON.stringify(data) + '\n'),
		close: async () => { child.stdin.end(); assert.deepEqual(await closed, [0, null]) } }
}

test('a slow superseded host cannot overwrite the new route, removal and re-add work while open', async t => {
	const { home, targets, stub } = fixture(t)
	targets({ boat: 'bx_slow' })
	stub('boat', [
		'if [ "$3" = bx_slow ]; then echo $$ > "$HOME/slow"; exec /bin/sleep 12; fi',
		'echo "[]"',
	].join('\n'))
	const client = parent(home)
	const snapshots = events => events.map(e => e.snapshot).filter(Boolean)
	try {
		await client.wait(events => fs.existsSync(path.join(home, 'slow')) &&
			snapshots(events).at(-1)?.machines.find(host => host.node === 'mac')?.online)
		const pending = snapshots(client.events).at(-1).machines.find(host => host.node === 'boat')
		assert.equal(pending.failure, 'connecting')
		assert.equal(pending.online, false)
		assert.ok(pending.lastAttempt > 0)
		targets({ boat: 'bx_next' })
		const expected = machines({ boat: 'bx_next' })[1].route
		await client.wait(events => snapshots(events).at(-1)?.machines.some(host => host.route === expected && host.online))
		const slowPid = Number(fs.readFileSync(path.join(home, 'slow')))
		assert.throws(() => process.kill(slowPid, 0), { code: 'ESRCH' })
		targets({})
		await client.wait(events => snapshots(events).at(-1)?.machines.length === 1)
		targets({ boat: 'bx_next', invalid: 'ignored' })
		await client.wait(events => snapshots(events).at(-1)?.configurationInvalid)
		targets({ boat: 'bx_next' })
		await client.wait(events => snapshots(events).at(-1)?.machines.some(host => host.route === expected && host.online))
		assert.ok(!JSON.stringify(client.events).includes('bx_'))
		assert.ok(client.events.every(event => event.type === 'snapshot'))
	} finally { await client.close() }
})

test('machine failure retains the last success, resources are on demand and cancel on dismissal', async t => {
	const { home, targets, stub } = fixture(t)
	targets({ boat: 'bx_sample' })
	stub('boat', [
		'case "$5" in *statfsSync*) echo $$ >> "$HOME/samples"; exec /bin/sleep 14;; esac',
		'if [ -e "$HOME/fail" ]; then echo "Permission denied secret" >&2; exit 1; fi',
		'echo "[]"',
	].join('\n'))
	const client = parent(home)
	try {
		const latest = events => events.filter(e => e.snapshot).at(-1)?.snapshot?.machines[1]
		const machine = await client.wait(events => latest(events)?.online && latest(events))
		const { route, node } = machine
		const file = path.join(home, 'samples')
		assert.ok(!fs.existsSync(file))
		client.send({ node, action: 'sample', route })
		client.send({ node, action: 'sample', route })
		await client.wait(() => fs.existsSync(file))
		fs.writeFileSync(path.join(home, 'fail'), '')
		client.send({ node, action: 'retry', route })
		const failed = await client.wait(events => latest(events)?.failure === 'auth' && latest(events))
		assert.equal(machine.lastSuccess, failed.lastSuccess)
		assert.ok(failed.lastAttempt >= machine.updatedAt)
		assert.equal(failed.sessions.length, 0)
		assert.ok(!JSON.stringify(client.events).includes('secret'))
		const samples = fs.readFileSync(file, 'utf8').trim().split('\n')
		assert.equal(samples.length, 1)
		client.send({ node, action: 'cancel', route })
		await client.wait(() => {
			try { process.kill(Number(samples[0]), 0); return false } catch (error) { return error.code === 'ESRCH' }
		})
		assert.ok(!client.events.some(e => e.sample))
	} finally { await client.close() }
})

test('a stale menu selection or an old probe cannot launch a client, even if still open', t => {
	const { dir, targets } = fixture(t)
	targets({ boat: 'bx_first', hetzner: 'example' })
	const hosts = readTargets(dir)
	const now = Date.now()
	const snapshot = () => fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ version: 1, updatedAt: now,
		machines: hosts.map(({ node, route }) => ({ node, route, updatedAt: now, online: true, sessions: [] })) }))
	const args = ['shell', 'boat', hosts[1].route, 'shell-1234abcd']
	snapshot()
	assert.ok(plan(dir, args, now).args.includes('bx_first'))
	assert.equal(plan(dir, args, now - 1), undefined)
	assert.equal(plan(dir, args, now + 30000), undefined)
	assert.equal(plan(dir, [...args, 'extra'], now), undefined)
	targets({ boat: 'bx_second' })
	assert.equal(plan(dir, args, now), undefined)
	args[2] = readTargets(dir)[1].route
	assert.equal(plan(dir, args, now), undefined)
})

test('a probe published while the launch snapshot is read is current, not future-dated', t => {
	const { dir, targets } = fixture(t)
	targets({ hetzner: 'example' })
	const { route } = readTargets(dir)[1]
	let clock = Date.now()
	const next = clock + 1
	const file = path.join(dir, 'sessions.json')
	const row = { id: '%7', pid: 44, created: 9000, node: 'hetzner', evidence: 'a'.repeat(24) }
	const args = ['attach', 'hetzner', route, 'hetzner:44:%7:9000', row.evidence]
	const read = fs.readFileSync
	t.mock.method(Date, 'now', () => clock)
	t.mock.method(fs, 'readFileSync', (name, ...rest) => {
		if (name !== file) return read(name, ...rest)
		clock = next
		return JSON.stringify({ version: 1, updatedAt: next,
			machines: [{ node: 'hetzner', route, online: true, updatedAt: next, sessions: [row] }] })
	})
	assert.equal(plan(dir, args)?.exe, 'ssh')
	assert.equal(plan(dir, args, next - 1), undefined)
})

test('only bounded error categories and resource fields are forwarded', async () => {
	for (const [error, kind] of [[{ killed: true }, 'timeout'], [{ code: 127 }, 'tool'],
		[{ stderr: 'Connection refused' }, 'unreachable'], [{ stderr: 'Permission denied' }, 'auth']]) {
		assert.equal(failure(error), kind)
	}
	const host = machines()[0]
	const sample = await sampleResources(host)
	assert.ok(sample.memoryTotal > 0 && sample.memoryFree >= 0 && sample.load >= 0 && sample.uptime >= 0)
	assert.ok(!JSON.stringify(sample).includes(os.homedir()))
	const bad = await poll({ ...host, args: ['-e', 'console.log("bad")'] })
	assert.equal(bad.failure, 'invalid')
})

test('queued attach waits for a slow first probe and revalidates the returned checkout', async t => {
	const { home, dir, targets, stub } = fixture(t)
	targets({ boat: 'bx_restore' })
	const { route } = readTargets(dir)[1]
	const evidence = 'a'.repeat(24)
	const row = { node: 'boat', id: '%7', pid: 44, created: 9000, harness: 'shell', status: 'shell', session: 'demo', evidence }
	const args = ['attach', 'boat', route, 'boat:44:%7:9000', evidence]
	const now = Date.now()
	fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ version: 1, updatedAt: now,
		machines: [{ node: 'boat', route, online: true, updatedAt: now, sessions: [row] }] }))
	assert.equal(plan(dir, args).exe, 'boat')
	stub('boat', [
		'if [ "$3" = "-t" ]; then echo "$4" >> "$HOME/attached"; exit 0; fi',
		'while [ ! -f "$HOME/ready" ]; do /bin/sleep 0.04; done',
		"echo '" + JSON.stringify([row]) + "'",
	].join('\n'))
	const client = parent(home)
	const ready = path.join(home, 'ready')
	try {
		await client.wait(events => events.some(e => e.snapshot?.machines.some(
			m => m.node === 'boat' && m.route === route && m.failure === 'connecting')))
		const launch = values => {
			const child = spawn(process.execPath, [path.join(path.dirname(bridge), 'launch.mjs'), ...values],
				{ env: { PATH: home, HOME: home }, timeout: 5000 })
			return once(child, 'close')
		}
		const exact = launch(args)
		const changed = launch([...args.slice(0, -1), 'b'.repeat(24)])
		await delay(400)
		assert.equal(fs.existsSync(path.join(home, 'attached')), false)
		fs.writeFileSync(ready, '')
		assert.deepEqual(await changed, [1, null])
		assert.deepEqual(await exact, [0, null])
		assert.equal(fs.readFileSync(path.join(home, 'attached'), 'utf8'), 'bx_restore\n')
	} finally {
		fs.writeFileSync(ready, '')
		await client.close()
	}
})
