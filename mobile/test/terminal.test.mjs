// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from '../vendor/ws/index.js'
import { installSockets, openTerminal, requireConfirmedState, unescapeControl } from '../terminal.mjs'

test('a phone confirmation applies only to the same agent, pane and question', () => {
	const expected = { status: 'needs-you', harness: 'claude', prompt: 'first' }
	const session = { ...expected, prompt: { fingerprint: 'first' }, created: 42, terminalId: 'a' }
	const check = change => requireConfirmedState({ ...session, ...change }, expected, 42, 'a')
	check({ note: 'newer display text' })
	for (const change of [
		{ status: 'done', prompt: null }, { status: 'shell' }, { harness: 'codex' },
		{ prompt: { fingerprint: 'next' } }, { prompt: null }, { created: 43 }, { terminalId: 'b' },
	]) assert.throws(() => check(change), { status: 409 })
	const idle = { status: 'done', harness: 'claude', prompt: null }
	requireConfirmedState(idle, idle)
	assert.throws(() => requireConfirmedState({ ...idle, status: 'working' }, idle), { status: 409 })
	requireConfirmedState(session, undefined) // Older clients have no confirmation field.
})

async function fixture(t, handler) {
	const server = http.createServer()
	installSockets(server, {
		isAllowedOrigin: origin => origin === 'https://peer.test',
		isAuthed: async req => req.headers.cookie === 'test' || req.headers.authorization === 'Bearer peer-token',
		terminal: handler, voice: handler,
	})
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
	t.after(() => server.close())
	const url = '127.0.0.1:' + server.address().port
	return (hello, { origin = 'http://' + url, cookie = 'test', endpoint = 'terminal' } = {}) => {
		const ws = new WebSocket('ws://' + url + '/api/' + endpoint, { origin, headers: { Cookie: cookie } })
		t.after(() => ws.terminate())
		ws.on('open', () => ws.send(JSON.stringify(hello)))
		return ws
	}
}

test('terminal and voice upgrades require origin, board auth and a separate cross-origin token', async t => {
	const connect = await fixture(t, (ws, hello) => {
		assert.equal('token' in hello, false)
		ws.close(1000)
	})
	const code = async (...args) => (await once(connect(...args), 'close'))[0]
	assert.equal(await code({}), 1000)
	assert.equal(await code({}, { cookie: '' }), 4401)
	const peer = { origin: 'https://peer.test', endpoint: 'voice' }
	assert.equal(await code({}, peer), 4403)
	assert.equal(await code({ token: 'bad' }, peer), 4401)
	assert.equal(await code({ token: 'peer-token' }, peer), 1000)
	await assert.rejects(code({ token: 'peer-token' }, { origin: 'https://unexpected.test' }))
})

test('control decoder preserves raw bytes, literal backslashes and split UTF-8', () => {
	const raw = 'x\\015\\012\\134033'
	assert.equal(unescapeControl(raw).toString(), 'x\r\n\\033')
	const utf = Buffer.from('🪴').toString('latin1')
	assert.equal(Buffer.concat([unescapeControl(utf[0]), unescapeControl(utf.slice(1))]).toString(), '🪴')
})

async function until(condition) {
	for (let i = 0; i < 100; i++) {
		if (condition()) return
		await wait(30)
	}
	assert.fail('Timed out waiting for terminal')
}

const version = spawnSync('tmux', ['-V'], { encoding: 'utf8' }).stdout?.match(/tmux (\d+)\.(\d+)/)
const supported = version && (Number(version[1]) > 3 || (Number(version[1]) === 3 && Number(version[2]) >= 3))

test('real tmux stream respects identity, inactive windows, concurrent clients and literal input', { skip: !supported }, async t => {
	// Use an explicit socket, a clean home and an empty config. Even cleanup can
	// never hit the operator's tmux server. This test runs in its own Node process.
	const tmp = fs.mkdtempSync('/tmp/deck-tty-')
	const executable = execFileSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim()
	const originalPath = process.env.PATH
	const socket = tmp + '/socket'
	const env = { ...process.env, HOME: tmp, SHELL: '/bin/sh' }
	delete env.TMUX
	fs.writeFileSync(tmp + '/tmux', '#!/bin/sh\nexec "' + executable + '" -S "' + socket + '" "$@"\n', { mode: 0o700 })
	process.env.PATH = tmp + ':' + originalPath
	const tmux = (...args) => execFileSync(executable, ['-S', socket, ...args], { env, encoding: 'utf8' }).trim()
	t.after(() => {
		process.env.PATH = originalPath
		spawnSync(executable, ['-S', socket, 'kill-server'], { env })
		fs.rmSync(tmp, { recursive: true, force: true })
	})
	tmux('-f', '/dev/null', 'new-session', '-d', '-s', 'sample', 'cat')
	tmux('send-keys', '-t', '%0', '-l', 'initial data')
	tmux('send-keys', '-t', '%0', 'Enter')
	tmux('new-window', '-t', 'sample', 'cat')
	const [serverPid, sessionId, created, windowId] = tmux('display-message', '-p', '-t', '%0', '#{pid} #{session_id} #{session_created} #{window_id}').split(' ')
	const pane = { serverPid, sessionId, created: created * 1000, windowId, session: 'sample', terminalId: 'instance' }
	const hello = { pane: '%0', created: pane.created, session: 'sample', terminalId: 'instance', cols: 93, rows: 21 }
	const connect = await fixture(t, (ws, hello) => openTerminal(ws, hello, async id => id === '%0' ? pane : null))
	const stale = connect({ ...hello, terminalId: 'stale' })
	assert.equal((await once(stale, 'close'))[0], 4409)
	assert.equal(tmux('list-clients'), '')
	const ws = connect(hello)
	let output = '', grid
	ws.on('message', (data, binary) => {
		if (binary) output += data.toString()
		else grid = JSON.parse(data)
	})
	await until(() => output.includes('initial data'))
	const size = () => tmux('display-message', '-p', '-t', '%0', '#{pane_width}x#{pane_height}')
	assert.equal(size(), '93x21')
	const phrase = 'ñ € 東京 ; display-message %1 "quoted" \\033'
	ws.send(Buffer.from(phrase + '\r'))
	await until(() => output.includes(phrase))
	assert.ok(tmux('capture-pane', '-p', '-t', '%0').includes(phrase))
	assert.equal(tmux('capture-pane', '-p', '-t', '%1'), '')
	// A byte per frame, splitting both a Unicode code point and a 512-byte
	// tmux command. Preserve order and don't merge a resize into raw input.
	const burst = 'a'.repeat(511) + '🍊' + ' ; "quoted" ' + 'b'.repeat(70)
	for (const byte of Buffer.from(burst)) ws.send(Buffer.from([byte]))
	ws.send(JSON.stringify({ cols: 101, rows: 24 }))
	ws.send(Buffer.from(' done\r'))
	await until(() => grid.cols === 101 && tmux('capture-pane', '-pJ', '-t', '%0').includes(burst + ' done'))
	const observer = spawn(executable, ['-S', socket, '-C', 'attach-session', '-E', '-t', 'sample'], { env })
	t.after(() => observer.stdin.end())
	observer.stdin.write('refresh-client -C 113x34\n')
	await until(() => tmux('list-clients').split('\n').length === 2)
	ws.send(JSON.stringify({ cols: 63, rows: 20 }))
	await until(() => size() === '63x20')
	for (let cols = 64; cols < 92; cols++) ws.send(JSON.stringify({ cols, rows: 24 }))
	await until(() => size() === '91x24' && grid.cols === 91 && grid.rows === 24)
	assert.equal(tmux('display-message', '-p', '-t', 'sample:', '#{window_id}'), '@1')
	tmux('split-window', '-d', '-t', '%0', 'cat')
	tmux('set-window-option', '-t', '%0', 'synchronize-panes', 'on')
	ws.send(Buffer.from('must never reach either pane\r'))
	assert.equal((await once(ws, 'close'))[0], 4410)
	for (const paneId of ['%0', '%2']) assert.ok(!tmux('capture-pane', '-p', '-t', paneId).includes('must never'))
	await until(() => tmux('list-clients').split('\n').length === 1)
	assert.equal(tmux('list-panes', '-a').split('\n').length, 3)
})
