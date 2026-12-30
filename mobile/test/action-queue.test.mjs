// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import vm from 'node:vm'
import { requireConfirmedState } from '../terminal.mjs'

// Exercise the real dispatch and watcher without starting the board, polling
// local terminals, or reading a phone's configuration or saved commands.
const source = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8')
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const handlers = new vm.Script([
	between('const paneQueues =', 'async function sendText('),
	between('const seen = new Map()\nlet watching', 'async function watchLoop()'),
	between('async function paneOf(', 'async function serveStatic('),
	'const routes = {', between("'POST switch':", "'POST shell':"), between("'POST run-bang':", "'POST key':"), '}',
	';({ enqueuePane, watch, routes })',
].join('\n'))

function fixture(action, synchronized = false, captureTailLines) {
	const pane = { id: '%1', created: 1, terminalId: 'test', command: 'claude', harness: 'claude', status: 'needs-you', synchronized }
	const pendingSwitch = new Map(), pendingBang = new Map(), writes = []
	const model = action === 'switch'
	if (model) pendingSwitch.set(pane.id, { model: 'sonnet' })
	else pendingBang.set(pane.id, [{ id: 'request', command: 'example' }])
	const { enqueuePane, watch, routes } = handlers.runInNewContext({
		requireConfirmedState, captureTailLines, hasIdlePrompt: () => false, EFFORTS: new Set(['high']), MODELS: new Set(['sonnet']),
		pendingSwitch, pendingBang, switchingPanes: new Set(), bangingPanes: new Set(), launched: new Map(), sseClients: new Set(),
		loadPrefs: async () => ({}), sessions: async () => [{ ...pane }], listPanes: async () => [{ ...pane }],
		persistRuntime() {}, triggerBroadcast() {}, transcriptState: async () => ({}), modelState: async () => ({}),
		applySwitch: async () => writes.push('switch'), sendBang: async () => writes.push('run-bang'),
	})
	const cancel = () => routes['POST ' + action]({
		pane: pane.id, created: pane.created, terminalId: pane.terminalId, cancel: model || 'request',
	})
	const changeEffort = model => routes['POST switch']({ pane: pane.id, model, effort: 'high', created: pane.created, terminalId: pane.terminalId })
	return { cancel, pane, watch, writes, enqueue: fn => enqueuePane(pane.id, fn), pendingSwitch, changeEffort }
}

test('an effort update waiting for the prompt cannot restore a cancelled model', async () => {
	let release, started
	const waiting = new Promise(resolve => { release = resolve })
	const captured = new Promise(resolve => { started = resolve })
	const f = fixture('switch', false, () => { started(); return waiting })
	f.pane.status = 'running'
	const updating = f.changeEffort()
	await captured
	try { assert.equal((await f.cancel()).cancelled, true) } finally { release('busy') }
	await assert.rejects(updating, { status: 409 })
	assert.equal(f.pendingSwitch.size, 0)
	assert.deepEqual(f.writes, [])
})

test('cancelling also invalidates model updates already waiting for the pane', async () => {
	const f = fixture('switch')
	let release
	const waiting = new Promise(resolve => { release = resolve })
	f.enqueue(() => waiting)
	const older = f.changeEffort('sonnet')
	try { assert.equal((await f.cancel()).cancelled, true) } finally { release() }
	await assert.rejects(older, { status: 409 })
	f.pane.status = 'done'
	await f.watch()
	await f.enqueue(() => {})
	assert.deepEqual(f.writes, [])
	f.pane.status = 'working'
	await f.changeEffort('sonnet')
	assert.equal(f.pendingSwitch.get(f.pane.id).model, 'sonnet')
})

for (const action of ['switch', 'run-bang']) {
	test('cancel ' + action + ' while a prior terminal write is blocked', async () => {
		const f = fixture(action)
		let release
		const waiting = new Promise(resolve => { release = resolve })
		f.enqueue(() => waiting)
		const response = f.cancel()
		await setImmediate()
		f.pane.status = 'done'
		try { await f.watch() } finally { release() }
		assert.equal((await response).cancelled, true)
		await f.enqueue(() => {})
		assert.deepEqual(f.writes, [])
	})

	test('cancel ' + action + ' without sending into synchronized panes', async () => {
		const f = fixture(action, true)
		assert.equal((await f.cancel()).cancelled, true)
		f.pane.status = 'done'
		await f.watch()
		await f.enqueue(() => {})
		assert.deepEqual(f.writes, [])
	})

	test('cannot report ' + action + ' cancelled after dispatch', async () => {
		const f = fixture(action)
		f.pane.status = 'done'
		await f.watch()
		await f.enqueue(() => {})
		assert.deepEqual(f.writes, [action])
		await assert.rejects(f.cancel(), { status: 409 })
	})
}
