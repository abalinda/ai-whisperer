// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { addCodexRecord, codexScreenChat, codexStatus } from '../adapters/codex.mjs'

function transcript(meta = {}) {
	const t = { items: [], tools: new Map(), seq: 0 }
	function add(type, payload) {
		addCodexRecord(t, JSON.stringify({ type, payload }), 600, '/sessions/rollout-2026-thread.jsonl')
	}
	add('session_meta', { source: 'cli', id: 'thread', ...meta })
	return { t, add }
}

test('Codex displays actual turns once, without injected context, reasoning or internal events', () => {
	const { t, add } = transcript()
	const message = (role, text) => add('response_item', { type: 'message', role, content: [{ type: 'output_text', text }] })
	add('turn_context', { model: 'test', effort: 'high' })
	message('developer', 'hidden')
	message('user', 'workspace context')
	add('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Hello' }] } })
	add('event_msg', { type: 'user_message', message: 'Hello' })
	add('response_item', { type: 'reasoning', summary: ['hidden'] })
	add('event_msg', { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'Hi' }] } })
	message('assistant', 'Hi')
	add('event_msg', { type: 'task_started' })
	add('event_msg', { type: 'user_message', message: 'Next' })
	add('event_msg', { type: 'token_count', info: { model_context_window: 200, last_token_usage: { total_tokens: 50 } } })
	assert.deepEqual(t.items.map(({kind, text}) => [kind, text]), [['user','Hello'], ['assistant','Hi'], ['user','Next']])
	assert.deepEqual([t.model, t.effort, t.contextPct, t.lastPrompt], ['test','high',25,'Next'])
})

test('Codex rejects mismatched thread IDs, non-CLI sessions and subagents', () => {
	for (const meta of [{ id: 'other' }, { source: 'desktop' }, { parent_thread_id: 'parent' }, { source: { subagent: {} } }]) {
		const { t, add } = transcript(meta)
		add('event_msg', { type: 'user_message', message: 'Other thread' })
		assert.equal(t.items.length, 0)
	}
})

test('Codex ties overlapping tool calls to their own result and handles interrupted turns', () => {
	const { t, add } = transcript()
	const call = (type, call_id, detail) => add('response_item', { type, call_id, ...detail })
	call('function_call', 'a', { name: 'exec_command', arguments: '{"cmd":"npm test"}' })
	call('custom_tool_call', 'b', { name: 'apply_patch', input: '*** Begin Patch\n*** Update File: file.js' })
	call('custom_tool_call_output', 'b', { output: 'Saved' })
	assert.equal(t.items[0].status, 'running')
	assert.deepEqual([t.items[1].summary, t.items[1].result, t.items[1].status], ['file.js','Saved','ok'])
	call('function_call_output', 'a', { output: 'Process exited with code 1\n' + 'x'.repeat(6000) })
	assert.equal(t.items[0].status, 'error')
	assert.equal(t.items[0].result.length, 4000)
	call('function_call', 'c', { name: 'read_file' })
	add('event_msg', { type: 'turn_aborted' })
	assert.equal(t.items.at(-1).status, 'error')
	assert.equal(t.tools.size, 0)
})

test('Codex approvals remain visible in Chat and normal terminal prompts are omitted', () => {
	const overlay = 'Would you like to run the following command?\n$ npm test\n› 1. Yes\n  2. No'
	assert.equal(codexStatus(overlay).status, 'needs-you')
	assert.equal(codexScreenChat(overlay, true).notice, overlay)
	const screen = 'Welcome\n› Review\n\n• Looks good\n  to me.\n\n› Try something else\n  status'
	assert.deepEqual(codexScreenChat(screen, true), {})
	assert.deepEqual(codexScreenChat(screen, false).items.map((i) => i.text), ['Review', 'Looks good\nto me.'])
})
