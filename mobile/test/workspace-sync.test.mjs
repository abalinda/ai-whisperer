// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createWorkspaceStore } from '../workspace-store.mjs'

const clientSource = await readFile(new URL('../public/workspace-sync.js', import.meta.url), 'utf8')
const refA = 'a'.repeat(32), refB = 'b'.repeat(32)
const version = n => String(n).padStart(12, '0') + '-' + crypto.randomUUID()
const remote = (n = 1) => ({
	version: version(n), selected: 'yellow',
	spaces: [
		{ id: 'blue', name: 'Build', tabs: [refA], active: refA },
		{ id: 'yellow', name: 'Review', tabs: [refB], active: refB },
	],
})

async function board(t) {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'deck-workspace-'))
	t.after(() => rm(dir, { recursive: true, force: true }))
	const file = path.join(dir, 'workspaces.json')
	return createWorkspaceStore(file, data => writeFile(file, JSON.stringify(data)))
}

test('workspace snapshots reject extra content, bad refs, duplicate memberships and stale concurrent writers', async t => {
	const store = await board(t)
	assert.equal((await store.read()).snapshot, null)
	for (const modify of [
		s => s.token = 'secret', s => s.spaces[0].draft = 'private', s => s.selected = 'missing',
		s => s.spaces[0].active = refB, s => s.spaces[0].tabs.push(refB),
		s => s.spaces[0].tabs.push('http://localhost'), s => s.spaces[0].name = 'x'.repeat(49),
		s => s.spaces[1].id = 'blue', s => s.version = '2',
	]) {
		const snapshot = remote()
		modify(snapshot)
		await assert.rejects(store.save({ base: null, snapshot }), {status: 400})
	}
	const initial = remote()
	const winner = remote(2)
	await store.save({ base: null, snapshot: initial })
	const [a, b] = await Promise.all([winner, remote(3)].map(snapshot => store.save({ base: initial.version, snapshot })))
	assert.equal(a.accepted, true)
	assert.equal(b.accepted, false)
	assert.deepEqual(b.snapshot, winner)
	assert.equal((await store.save({ base: winner.version, snapshot: initial })).accepted, false)
	assert.deepEqual((await store.read()).snapshot, winner)
})

function device(t, desktop, entries, cache = new Map()) {
	const nodes = new Map(entries.map(([id, ref, store]) => [id, {
		id, url: id === 'primary' ? '' : 'https://private.example/' + id,
		token: 'never-replicate', status: 'online', store,
		session: { key: id + ':%9', nodeId: id, created: 100, workspaceKey: ref, title: 'never-replicate' },
	}]))
	const tab = id => readingKey(nodes.get(id).session)
	const readingKey = s => JSON.stringify([s.key, s.created, nodes.get(s.nodeId).url])
	const writes = [], warnings = []
	const context = {
		S: { authed: true }, document: { hidden: false }, crypto, setTimeout, clearTimeout, readingKey,
		NodeManager: { nodes, online: () => [...nodes.values()].filter(n => n.status === 'online') },
		localStorage: { getItem: k => cache.get(k), setItem: (k, v) => cache.set(k, v), removeItem: k => cache.delete(k) },
		allSessions: () => [...nodes.values()].flatMap(n => n.session ? [n.session] : []),
		toast: message => warnings.push(message),
		api(route, body, id) {
			assert.equal(route, 'workspaces')
			const { store } = nodes.get(id)
			if (body === undefined) return store.read()
			writes.push(JSON.stringify(body))
			return store.save(JSON.parse(JSON.stringify(body)))
		},
	}
	const create = vm.runInNewContext(clientSource + ';createWorkspaceSync', context)
	const sync = create({ desktop: () => desktop, onChange() {} })
	t.after(() => sync.reset())
	return { ...sync, nodes, tab, warnings, writes }
}

test('replication maps opaque pane identities across different primary hosts and preserves tab order', async t => {
	const a = await board(t), b = await board(t)
	const desktop = device(t, true, [['primary', refA, a], ['cloud', refB, b]])
	const local = {
		selected: 'yellow',
		spaces: [
			{ id: 'blue', name: 'Build', tabs: [], active: null },
			{ id: 'yellow', name: 'Review', tabs: [desktop.tab('cloud'), desktop.tab('primary')], active: desktop.tab('primary'), draft: 'never-replicate' },
		],
	}
	desktop.save(local, { initial: true })
	await desktop.refresh()
	assert.equal(desktop.writes.length, 2)
	for (const body of desktop.writes) assert.doesNotMatch(body, /https|primary|never-replicate|%9|cloud/)
	assert.deepEqual(await a.read(), await b.read())
	const phone = device(t, false, [['primary', refB, b]])
	phone.save(local)
	await phone.refresh()
	assert.deepEqual([...phone.read().spaces[1].tabs], [phone.tab('primary')])
	assert.equal(phone.read().spaces[1].active, null)
	const phone2 = device(t, false, [['primary', refB, b], ['laptop', refA, a]])
	await phone2.refresh()
	assert.deepEqual([...phone2.read().spaces[1].tabs], [phone2.tab('primary'), phone2.tab('laptop')])
	assert.equal(phone2.read().spaces[1].active, phone2.tab('laptop'))
	assert.equal(phone.writes.length + phone2.writes.length, 0)
	desktop.nodes.get('cloud').status = 'offline'
	local.spaces.splice(0, 1)
	desktop.save(local)
	await desktop.refresh(true)
	await phone2.refresh(true)
	assert.equal(phone2.read().spaces.length, 1)
	desktop.nodes.get('cloud').status = 'online'
	await desktop.refresh()
	assert.deepEqual(await a.read(), await b.read())
	await phone.refresh(true)
	assert.equal(phone.read().spaces.length, 1)
})

test('a stale or newly installed desktop cannot replace shared workspaces during bootstrap or on a conflicting edit', async t => {
	const a = await board(t)
	const current = remote(8)
	await a.save({ base: null, snapshot: current })
	const editor = device(t, true, [['primary', refA, a]])
	const stale = { selected: 'blue', spaces: [{ id: 'blue', name: 'Old', tabs: [editor.tab('primary')] }] }
	editor.save(stale, { initial: true })
	await editor.refresh()
	stale.spaces[0].name = 'New'
	editor.save(stale)
	await editor.refresh(true)
	assert.equal(editor.writes.length, 0)
	assert.equal(editor.warnings.length, 1)
	assert.deepEqual((await a.read()).snapshot, current)
})

test('late responses after logout and uninitialized remote tabs do not create snapshots', async t => {
	const a = await board(t)
	let release
	const delayed = { read: () => new Promise(resolve => { release = resolve }) }
	const editor = device(t, true, [['primary', refA, a], ['peer', refB, delayed]])
	const local = { selected: 'spaces', spaces: [{ id: 'spaces', name: 'Main', tabs: [editor.tab('peer')] }] }
	editor.save(local, { initial: true })
	const result = editor.refresh()
	editor.reset()
	release({ snapshot: remote() })
	await result
	assert.equal(editor.read(), null)
	assert.equal(editor.writes.length, 0)
	editor.nodes.delete('peer')
	editor.save(local, { initial: true })
	await editor.refresh(true)
	assert.equal(editor.writes.length, 0)
})

test('a pane that disappeared and a deleted workspace stay removed when a stale board returns after a desktop restart', async t => {
	const a = await board(t), b = await board(t), cache = new Map()
	const laptop = device(t, true, [['primary', refA, a], ['peer', refB, b]], cache)
	const local = {
		selected: 'blue',
		spaces: [
			{ id: 'blue', name: 'Build', tabs: [laptop.tab('primary')], active: laptop.tab('primary') },
			{ id: 'yellow', name: 'Review', tabs: [laptop.tab('peer')], active: laptop.tab('peer') },
		],
	}
	laptop.save(local, { initial: true })
	await laptop.refresh()
	laptop.nodes.get('peer').status = 'offline'
	laptop.nodes.get('primary').session = null
	local.spaces = [{ id: 'blue', name: 'Build', tabs: [], active: null }]
	laptop.save(local)
	await laptop.refresh(true)
	assert.equal((await a.read()).snapshot.spaces.length, 1)
	assert.equal((await b.read()).snapshot.spaces.length, 2)
	const restarted = device(t, true, [['peer', refB, b]], cache)
	restarted.save(local, { initial: true })
	await restarted.refresh()
	assert.deepEqual(await a.read(), await b.read())
})

test('mobile displays a fast board immediately and ignores a late stale result', async t => {
	const a = await board(t), newest = remote(3)
	await a.save({ base: null, snapshot: newest })
	let release
	const slow = { read: () => new Promise(resolve => { release = resolve }) }
	const phone = device(t, false, [['primary', refB, slow], ['peer', refA, a]])
	const load = phone.refresh()
	await new Promise(resolve => setTimeout(resolve, 50))
	assert.equal(phone.read().spaces[0].name, 'Build')
	const stale = remote(2)
	stale.spaces[0].name = 'Deleted'
	release({ snapshot: stale })
	await load
	assert.equal(phone.read().spaces[0].name, 'Build')
	assert.equal(phone.writes.length, 0)
})

test('relaunch during an unflushed edit retries against the same revision only', async t => {
	const a = await board(t), cache = new Map()
	const laptop = () => device(t, true, [['primary', refA, a]], cache)
	const first = laptop()
	const local = { selected: 'blue', spaces: [{ id: 'blue', name: 'Build', tabs: [first.tab('primary')] }] }
	first.save(local, {initial:true})
	await first.refresh()
	first.nodes.clear()
	local.spaces[0].name = 'Release'
	first.save(local)
	const second = laptop()
	second.save(local, {initial:true})
	await second.refresh()
	assert.equal((await a.read()).snapshot.spaces[0].name, 'Release')
	second.nodes.clear()
	local.spaces[0].name = 'Old'
	second.save(local)
	const concurrent = remote(5)
	await a.save({base:(await a.read()).snapshot.version, snapshot:concurrent})
	const third = laptop()
	third.save(local, {initial:true})
	await third.refresh()
	assert.deepEqual((await a.read()).snapshot, concurrent)
	assert.equal(third.writes.length, 0)
})
