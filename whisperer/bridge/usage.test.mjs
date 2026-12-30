import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { agyLimits, claudeLimits, codexLimits, statusLimits } from './limits.mjs'
import { readCodex, usageReader } from './usage.mjs'

const extra = 'discard-fixture@example.invalid'
function home(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whisperer-usage-test-'))
	t.after(() => fs.rmSync(dir, { force: true, recursive: true }))
	return dir
}

test('Codex keeps partial windows, named groups, credits and permission independently', () => {
	const first = { limitId: 'codex', limitName: 'Default', primary: { usedPercent: 91, windowDurationMins: 10080 },
		credits: { balance: '2.25', hasCredits: true, unlimited: false }, spendControlReached: true,
		individualLimit: { limit: 'unlimited', remainingPercent: 100 } }
	const second = { limitId: 'other', limitName: 'Fast model', secondary: { usedPercent: 100, resetsAt: 1800000000 } }
	const raw = { accountId: extra, ordinaryUsageAllowed: false, rateLimits: first,
		rateLimitsByLimitId: { codex: first, other: second }, rateLimitResetCredits: { availableCount: 8, credits: [extra] } }
	const view = codexLimits(raw)
	assert.ok(!JSON.stringify(view).includes(extra))
	assert.equal(view.ordinaryUsageAllowed, false)
	assert.equal(view.resetCredits, 8)
	assert.equal(view.groups.length, 2)
	assert.equal(view.groups[0].creditBalance, '2.25')
	assert.equal(view.groups[0].spendControlReached, true)
	assert.equal(view.groups[0].spendRemaining, undefined)
	assert.equal(view.groups[0].buckets[0].minutes, 10080)
	assert.equal(view.groups[1].name, 'Fast model')
	assert.equal(view.groups[1].buckets[0].remainingFraction, 0)
	assert.equal(view.groups[1].buckets[0].resetAt, 1800000000000)
	const unknown = codexLimits({ rateLimits: { primary: { usedPercent: -1 }, secondary: { usedPercent: 200 } } })
	assert.equal(unknown.ordinaryUsageAllowed, undefined)
	assert.ok(unknown.groups[0].buckets.every(b => b.remainingFraction === undefined))
})

test('the Codex subprocess issues exactly one read and never starts model work', async t => {
	const dir = home(t)
	const exe = path.join(dir, 'app')
	fs.writeFileSync(exe, [
		'#!' + process.execPath,
		'const input = require("node:readline").createInterface({ input: process.stdin })',
		'const expected = ["initialize", "initialized", "account/rateLimits/read"]',
		'input.on("line", line => {',
		' const msg = JSON.parse(line)',
		' if (msg.method !== expected.shift()) process.exit(1)',
		' if (msg.id === 1) console.log(JSON.stringify({id: 1, result: {}}))',
		' if (msg.id === 2) console.log(JSON.stringify({id: 2, result: {ordinaryUsageAllowed: false, rateLimits: {spendControlReached: true}}}))',
		'})',
	].join('\n'), { mode: 0o700 })
	const data = await readCodex(exe)
	assert.equal(data.ordinaryUsageAllowed, false)
	assert.equal(data.groups[0].spendControlReached, true)
})

test('annotated weekly Claude totals stay separate from model windows and private text', () => {
	const data = claudeLimits([
		extra, 'Current week (all models) · ' + extra, ' █████ 40% used', 'Resets Jan 4, 10am (UTC) · ' + extra,
		'Current week (Fable)', '0.3% left', 'Resets Jan 4, 10am (UTC)', 'Current session', 'Disabled',
	].join('\n'))
	assert.deepEqual(data.groups[0].buckets.map(b => b.name), ['all models', 'Fable', undefined])
	assert.deepEqual(data.groups[0].buckets.map(b => b.remainingFraction), [0.6, 0.003, undefined])
	assert.equal(data.groups[0].buckets[2].disabled, true)
	assert.ok(!JSON.stringify(data).includes(extra))
	assert.equal(claudeLimits('Do you trust this folder?').reason, 'trust')
	assert.equal(claudeLimits('Please run /login').reason, 'login')
	assert.equal(claudeLimits('No current data'), null)
})

test('the optional status-line consumer writes only valid window values and no display text', t => {
	const dir = home(t)
	const payload = { rate_limits: { five_hour: { used_percentage: 25, resets_at: 1800000000, note: extra },
		seven_day: { used_percentage: 101 }, spend_limit: { limit_usd: 10 } }, session_id: extra }
	const script = fileURLToPath(new URL('./claude-status.mjs', import.meta.url))
	const result = spawnSync(process.execPath, [script], { env: { HOME: dir }, input: JSON.stringify(payload), encoding: 'utf8' })
	assert.equal(result.status, 0)
	assert.equal(result.stdout + result.stderr, '')
	const file = path.join(dir, '.config/whisperer-cmux/claude-limits.json')
	assert.equal(fs.statSync(file).mode & 0o777, 0o600)
	const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
	assert.deepEqual(raw, { rate_limits: { five_hour: { used_percentage: 25, resets_at: 1800000000 } } })
	assert.equal(statusLimits(raw).groups[0].buckets[0].minutes, 300)
})

test('Antigravity count-only and disabled windows never acquire a made-up percentage', () => {
	const data = agyLimits({ command: { data: { groups: [
		{ name: 'Gemini', buckets: [{ id: 'gemini-5h', remaining_count: 4, limit_count: 10 }] },
		{ name: 'Claude and GPT models', buckets: [{ id: '3p-weekly', disabled: true, remaining_fraction: 1, extra }] },
	] } } })
	const [one, two] = data.groups
	assert.equal(one.buckets[0].remainingCount, 4)
	assert.equal(one.buckets[0].remainingFraction, undefined)
	assert.equal(two.buckets[0].disabled, true)
	assert.equal(two.buckets[0].minutes, 10080)
	assert.ok(!JSON.stringify(data).includes(extra))
})

test('usage is manual, concurrent callers coalesce and retry windows are enforced per provider', async () => {
	let time = 0
	const calls = []
	const reader = usageReader('/unused', async name => { calls.push(name); return { groups: [] } }, () => time)
	assert.equal(calls.length, 0)
	await Promise.all([reader.get('codex'), reader.get('codex', true), reader.get('agy')])
	time = 4999
	await reader.get('codex', true)
	assert.deepEqual(calls, ['codex', 'agy'])
	time = 5000
	await reader.get('codex', true)
	time = 94999
	await reader.get('codex')
	assert.equal(calls.length, 3)
	time = 95000
	const view = await reader.get('codex')
	assert.equal(calls.length, 4)
	assert.equal(view.host, 'mac')
	assert.throws(() => reader.get('other'))
	reader.stop()
})

test('the age of a status line starts when the provider wrote it', async () => {
	let time = 95000
	let reads = 0
	const reader = usageReader('/unused', async () => {
		reads++
		return { source: 'statusline', updatedAt: reads === 1 ? 6000 : time, groups: [] }
	}, () => time)
	assert.equal((await reader.get('claude')).updatedAt, 6000)
	time = 96000
	assert.equal((await reader.get('claude')).updatedAt, 96000)
	assert.equal(reads, 2)
	reader.stop()
})

test('a missing spend percentage cannot look like zero remaining', () => {
	const view = codexLimits({ rateLimits: { individualLimit: { limit: '200', remainingPercent: null } } })
	assert.equal(view.groups[0].spendRemaining, undefined)
})
