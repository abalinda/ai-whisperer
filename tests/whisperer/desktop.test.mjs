import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { machines, poll } from '../../whisperer/bridge/bridge.mjs'

function fixture(t) {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-test-'))
	t.after(() => fs.rmSync(home, { recursive: true, force: true }))
	const root = path.join(home, '.config', 'whisperer-cmux')
	fs.mkdirSync(root, { recursive: true })
	const config = value => fs.writeFileSync(path.join(root, 'machines.json'), JSON.stringify(value))
	const stub = (name, script) => fs.writeFileSync(path.join(home, name), '#!/bin/sh\nset -eu\n' + script, { mode: 0o700 })
	return { home, root, config, stub, env: { HOME: home, PATH: home } }
}

test('a changed route is probed without restarting the bridge', async t => {
	const { home, config, stub, env } = fixture(t)
	const calls = path.join(home, 'calls')
	config({ boat: 'bx_first' })
	stub('tmux', 'exit 0')
	stub('boat', 'echo "$3" >> "$HOME/calls"\necho "[]"')
	const child = spawn(process.execPath, ['whisperer/bridge/bridge.mjs', '--parent'], { env, timeout: 16000 })
	const closed = once(child, 'close')
	try {
		const next = async index => {
			for (let i = 0; i < 230; i++) {
				const call = fs.existsSync(calls) && fs.readFileSync(calls, 'utf8').trim().split('\n')[index]
				if (call) return call
				await delay(50)
			}
			assert.fail('missing probe')
		}
		assert.equal(await next(0), 'bx_first')
		config({ boat: 'bx_second' })
		assert.equal(await next(1), 'bx_second')
	} finally {
		child.stdin.end()
		assert.deepEqual(await closed, [0, null])
	}
})

test('a quoted request above a working footer does not demand attention', t => {
	const { stub, env } = fixture(t)
	stub('tmux', [
		'case "$1" in',
		'list-panes) printf "%s\\n" "%1::WHISPERER::42::WHISPERER::1700000000::WHISPERER::codex::WHISPERER::/tmp::WHISPERER::demo" ;;',
		'capture-pane) printf "%s\\n" "$TAIL" ;;',
		'*) exit 2 ;;',
		'esac',
	].join('\n'))
	function classify(TAIL) {
		const raw = execFileSync(process.execPath, machines()[0].args, { env: { ...env, TAIL }, encoding: 'utf8' })
		assert.ok(!raw.includes(TAIL))
		return JSON.parse(raw)[0].status
	}
	assert.equal(classify('Press Enter to continue'), 'needs-you')
	assert.equal(classify('The docs said “Press Enter to continue”.\nInvestigating\nesc to interrupt'), 'working')
	assert.equal(classify('The docs said “Press Enter to continue”.'), 'check')
	assert.equal(classify('Press Enter to continue\n› next\nesc to interrupt'), 'working')
	assert.equal(classify('Working (esc to interrupt)\n› Next'), 'working')
	assert.equal(classify('• Working (4s • esc to interrupt)\n› Next\n  gpt · 80% left'), 'working')
	assert.equal(classify('Working (esc to interrupt)\n› 1. Allow\nPress Enter to confirm'), 'needs-you')
	assert.equal(classify('The docs mention esc to interrupt\n› Next'), 'done')
	assert.equal(classify('Working (esc to interrupt)\nFinished.\n› Next'), 'done')
})

test('offline probes expose a bounded reason without process output', async () => {
	const result = await poll({ node: 'boat', label: 'boat.dev', exe: process.execPath,
		args: ['-e', 'console.error("Permission denied (publickey) hidden-output");process.exit(1)'] })
	assert.equal(result.online, false)
	assert.ok(!JSON.stringify(result).includes('hidden-output'))
	assert.equal(result.failure, 'auth')
})

test('displayed Codex allowance does not discard eligibility or a spend control', async () => {
	const { codexLimits } = await import('../../whisperer/bridge/limits.mjs')
	const view = codexLimits({ ordinaryUsageAllowed: false,
		rateLimits: { spendControlReached: true, primary: { usedPercent: 10, windowDurationMins: 300 } } })
	assert.equal(view.groups[0].buckets[0].remainingFraction, 0.9)
	assert.equal(view.ordinaryUsageAllowed, false)
	assert.equal(view.groups[0].spendControlReached, true)
})
