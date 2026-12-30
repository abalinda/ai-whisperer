// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expirePictures, withPictures } from '../pictures.mjs'
import { codexArgs, codexCatalog, codexStatus } from '../adapters/codex.mjs'

test('pictures use private random files and expire only board-owned uploads', async (t) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'board-pictures-'))
	t.after(() => fs.rm(dir, { recursive: true, force: true }))
	const bytes = await fs.readFile(new URL('../public/icon-192.png', import.meta.url))
	const png = 'data:image/png;base64,' + bytes.toString('base64')
	await assert.rejects(withPictures(dir, [png, 'data:image/png;base64,ZmFrZQ=='], '', assert.fail), /Invalid/)
	await assert.rejects(withPictures(dir, [png], '! ls', assert.fail), /command/)
	await assert.rejects(withPictures(dir, Array(5).fill(png), '', assert.fail), /four/)
	await assert.rejects(withPictures(dir, [png], '', async () => { throw new Error('gone') }), /gone/)
	assert.deepEqual(await fs.readdir(dir), [])
	const [first, second] = await withPictures(dir, [png, png], 'Review', (prompt, files) => {
		assert.ok(prompt.startsWith('Review'))
		assert.ok(files.every((file) => prompt.includes(file)))
		return files
	})
	assert.notEqual(first, second)
	assert.deepEqual(await fs.readFile(first), bytes)
	assert.equal((await fs.stat(first)).mode & 0o777, 0o600)
	const other = path.join(dir, 'my-file.png')
	await fs.writeFile(other, bytes)
	for (const file of [other, first]) await fs.utimes(file, new Date(0), new Date(0))
	await expirePictures(dir)
	assert.deepEqual((await fs.readdir(dir)).sort(), [path.basename(second), 'my-file.png'].sort())
})

test('Codex only launches with ChatGPT and a supported model, effort and mode', () => {
	const catalog = codexCatalog([
		{ slug: 'test-sol', visibility: 'list', supported_reasoning_levels: [{ effort: 'medium' }] },
		{ slug: 'hidden', visibility: 'hide' },
	])
	const info = { catalog, signedIn: true }
	assert.throws(() => codexArgs({ ...info, signedIn: false }, {}), /ChatGPT/)
	assert.throws(() => codexArgs(info, { model: 'hidden' }), /model/)
	assert.throws(() => codexArgs(info, { effort: 'high', model: 'test-sol' }), /effort/)
	assert.throws(() => codexArgs(info, { mode: 'danger-full-access' }), /sandbox/)
	assert.deepEqual(codexArgs(info, { model: 'test-sol', effort: 'medium', resume: true, mode: 'read-only' }),
		['resume', '--last', '--no-alt-screen', '--sandbox', 'read-only', '--model', 'test-sol', '-c', 'model_reasoning_effort=medium'])
})

test('Codex prompt detection distinguishes working, approval, idle and unknown', () => {
	assert.equal(codexStatus('Working (esc to interrupt)\n› Next').status, 'working')
	assert.equal(codexStatus('› 1. Review\n2. Trust all and continue').status, 'needs-you')
	assert.equal(codexStatus('Would you like to run the following command?').status, 'needs-you')
	assert.equal(codexStatus('› Write tests').status, 'done')
	assert.equal(codexStatus('').status, 'running')
})
