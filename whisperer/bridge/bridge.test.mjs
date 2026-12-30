import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { machines, poll, sanitize } from './bridge.mjs'

const run = promisify(execFile)
const bridge = fileURLToPath(new URL('./bridge.mjs', import.meta.url))
const sample = { id: '%2', session: 'build', harness: 'claude', status: 'working', pid: 101, created: 1700000000000 }

test('remote targets are opt-in and cannot supply shell arguments', () => {
	assert.deepEqual(machines().map(t => t.node), ['mac'])
	for (const config of [{ boat: 'box' }, { boat: 'bx_test;date' }, { hetzner: '-v' }, { hetzner: 'host; date' }, { host: 'other' }]) {
		assert.throws(() => machines(config))
	}
	const [, boat, ssh] = machines({ boat: 'bx_example', hetzner: 'ops-example' })
	assert.ok(!boat.args.includes('ops-example'))
	assert.ok(!ssh.args.includes('bx_example'))
	assert.equal(boat.args.at(-1), ssh.args.at(-1))
})

test('reject invalid identity and status fields, remove extra data, keep chronological order', () => {
	const rows = sanitize('mac', [
		{ ...sample, id: '%50', created: sample.created + 1000 },
		{ ...sample, id: '%4', pid: 0 }, { ...sample, id: 'target' }, { ...sample, id: '%4', status: 'unknown' },
		{ ...sample, session: 'bu\u202eild', node: 'other', title: 'unexpected', note: 'unexpected', screen: 'unexpected' },
	])
	assert.deepEqual(rows.map(s => s.id), ['%2', '%50'])
	assert.deepEqual(rows[0], { ...sample, node: 'mac', project: '', title: 'build' })
})

test('malformed output becomes offline without forwarding stderr or stale data', async () => {
	const state = await poll({ node: 'mac', label: 'Mac', exe: process.execPath, args: ['-e', 'console.log("unexpected")'] })
	assert.equal(state.online, false)
	assert.deepEqual(state.sessions, [])
	assert.ok(!JSON.stringify(state).includes('unexpected'))
})

test('parent EOF cancels a pending remote poll without overwriting the last result', async (t) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-bridge-'))
	t.after(() => fs.rmSync(home, { recursive: true, force: true }))
	const dir = path.join(home, '.config', 'whisperer-cmux')
	fs.mkdirSync(dir, { recursive: true })
	fs.writeFileSync(path.join(dir, 'machines.json'), '{"boat":"bx_example"}')
	fs.writeFileSync(path.join(home, 'tmux'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
	fs.writeFileSync(path.join(home, 'boat'), '#!/bin/sh\necho $$ > "$HOME/pending"\nexec /bin/sleep 7\n', { mode: 0o700 })
	const child = spawn(process.execPath, [bridge, '--parent'], { env: { HOME: home, PATH: home }, timeout: 3500 })
	const closed = once(child, 'close')
	const pending = path.join(home, 'pending')
	const snapshot = path.join(dir, 'sessions.json')
	// The first publication now advertises connecting hosts. Wait for the
	// independent Mac result so it cannot race the shutdown assertion.
	let before, pid
	for (let i = 0; i < 100; i++) {
		if (fs.existsSync(pending) && fs.existsSync(snapshot)) {
			pid = Number(fs.readFileSync(pending))
			const raw = fs.readFileSync(snapshot, 'utf8')
			const { machines } = JSON.parse(raw)
			if (pid > 0 && machines.some(m => m.node === 'mac' && m.online) &&
				machines.some(m => m.node === 'boat' && m.failure === 'connecting')) {
				before = raw
				break
			}
		}
		await delay(20)
	}
	child.stdin.end()
	assert.deepEqual(await closed, [0, null])
	assert.ok(before, 'the local check completed while the remote check was pending')
	assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
	assert.equal(fs.readFileSync(snapshot, 'utf8'), before)
})

test('local and remote probe produce the same scoped snapshot with no pane contents', async (t) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-bridge-'))
	t.after(() => fs.rmSync(home, { recursive: true, force: true }))
	const dir = path.join(home, '.config', 'whisperer-cmux')
	const state = path.join(home, '.claude-board', 'state')
	fs.mkdirSync(state, { recursive: true })
	fs.writeFileSync(path.join(state, '3.json'), '{"hook_event_name":"Notification","message":"unexpected"}')
	fs.writeFileSync(path.join(state, '4.agy.json'), '{"agent_state":"idle"}')
	const records = ['zsh', 'codex', 'claude', 'agy'].map((cmd, i) =>
		['%' + (i + 1), 123, 1700000000, cmd, (i ? '/work/' : '/archive/') + 'project', 'task-' + i].join('::WHISPERER::'))
	fs.writeFileSync(path.join(home,'tmux'), [
		'#!/bin/sh',
		'case "$1" in',
		'list-panes) echo "' + records.join('\n') + '" ;;',
		'capture-pane) echo "unexpected (esc to interrupt)" ;;',
		'*) exit 1 ;;',
		'esac',
	].join('\n'), { mode: 0o700 })
	const env = { HOME: home, PATH: home + ':' + path.dirname(process.execPath) + ':/bin:/usr/bin' }
	await run(process.execPath, [bridge, '--once'], { env })
	const snapshot = path.join(dir, 'sessions.json')
	const raw = fs.readFileSync(snapshot, 'utf8')
	assert.ok(!raw.includes('unexpected'))
	assert.ok(!raw.includes('/work/') && !raw.includes('/archive/'))
	assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
	assert.equal(fs.statSync(snapshot).mode & 0o777, 0o600)
	const { version, machines: [machine] } = JSON.parse(raw)
	assert.equal(version, 1)
	assert.equal(machine.online, true)
	assert.deepEqual(machine.sessions.map(s => s.status), ['shell', 'working', 'needs-you', 'done'])
	assert.equal(machine.sessions[0].created, 1700000000000)
	assert.ok(machine.sessions.every(s => s.project === 'project'))
	assert.notEqual(machine.sessions[0].projectID, machine.sessions[1].projectID)
	assert.equal(machine.sessions[1].projectID, machine.sessions[2].projectID)
	const [, remote] = machines({ hetzner: 'example' })
	const { stdout } = await run('/bin/sh', ['-c', remote.args.at(-1)], { env })
	assert.deepEqual(sanitize('mac', JSON.parse(stdout)), machine.sessions)
})

test('truncating a project or session never leaves a split surrogate', () => {
	const long = 'p'.repeat(95) + '😀suffix'
	const [row] = sanitize('mac', [{ ...sample, project: long, session: long }])
	for (const field of [row.project, row.session]) {
		assert.equal(field, 'p'.repeat(95) + '😀')
		assert.equal(field.isWellFormed(), true)
	}
})

test('foreground Claude wins over idle Antigravity state from the same pane', async (t) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-state-'))
	t.after(() => fs.rmSync(home, { recursive: true, force: true }))
	const state = path.join(home, '.claude-board', 'state')
	fs.mkdirSync(state, { recursive: true })
	fs.writeFileSync(path.join(state, '3.agy.json'), '{"agent_state":"idle"}')
	fs.writeFileSync(path.join(state, '3.json'), '{"hook_event_name":"Notification"}')
	const panes = ['claude', '2.1.349'].map(cmd =>
		['%3', 123, 1700000000, cmd, '/work/demo', 'dev'].join('::WHISPERER::'))
	fs.writeFileSync(path.join(home, 'tmux'), '#!/bin/sh\necho "' + panes.join('\n') + '"\n', { mode: 0o700 })
	const { stdout } = await run(process.execPath, [machines()[0].args[0]], { env: { HOME: home, PATH: home } })
	assert.deepEqual(JSON.parse(stdout).map(r => [r.harness, r.status]), panes.map(() => ['claude', 'needs-you']))
})
