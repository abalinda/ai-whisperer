// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { codexArgs, codexCatalog, codexThreads, codexPreview } from '../adapters/codex.mjs'

test('Codex resume offers only matching CLI threads and passes the selected ID, even with siblings', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'board-resume-'))
	t.after(() => fs.rm(root, { recursive: true, force: true }))
	const dir = path.join(root, '2026', '01', '01')
	await fs.mkdir(dir, { recursive: true })
	const id = (n) => '00000000-0000-4000-b000-00000000000' + n
	async function write(n, extra, message) {
		const rows = [
			{ type: 'session_meta', payload: { source: 'cli', id: id(n), cwd: '/work/example', ...extra } },
			{ type: 'response_item', payload: { role: 'user', content: 'Workspace instructions' } },
			{ type: 'event_msg', payload: message || { type: 'user_message', message: 'Task ' + n } },
		]
		await fs.writeFile(path.join(dir, 'rollout-2026-01-01T00-00-00-' + id(n) + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'))
	}
	await write(1, {})
	await write(2, {}, { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Task 2' }] } })
	await write(3, { cwd: '/work/other' })
	await write(4, { source: 'desktop' })
	await write(5, { parent_thread_id: id(1) })
	await write(6, { id: id(7) })
	await write(8, {source:'vscode'})
	const all = await codexThreads(null,root)
	assert.deepEqual(all.map(t=>t.id).sort(),[1,2,3,8].map(id))
	assert.deepEqual((await codexPreview(id(8),root)).items,[{kind:'user',text:'Task 8'}])
	await assert.rejects(codexPreview(id(5),root))
	await assert.rejects(codexPreview('../secret',root))
	const found = await codexThreads('/work/example', root)
	assert.deepEqual(found.map(({ id, title }) => [id, title]).sort(), [[id(1), 'Task 1'], [id(2), 'Task 2']])
	const info = { signedIn: true, catalog: codexCatalog([]) }
	assert.deepEqual(codexArgs(info, { resume: true, resumeId: id(1) }), ['resume', id(1), '--no-alt-screen'])
	assert.throws(() => codexArgs(info, { resumeId: '--all' }), /Invalid Codex thread/)
})
