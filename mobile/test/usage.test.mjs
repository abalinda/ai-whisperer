// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { claudeLimits, codexLimits } from '../adapters/usage.mjs'

test('Codex plan windows are named by duration, not position, with no account or credit details', () => {
	const usage = codexLimits({
		accountId: 'private-account',
		rateLimits: {
			primary: { usedPercent: 75, windowDurationMins: 10080, resetsAt: 1800000000 },
			credits: { balance: 'private-balance' },
		},
	})
	assert.deepEqual(usage.groups, [{ name: 'Codex', buckets: [
		{ name: 'Weekly', id: 'primary', remainingFraction: 0.25, resetTime: '2027-01-15T08:00:00.000Z' },
	] }])
	assert.ok(!JSON.stringify(usage).includes('private'))
})

test('Codex supports multiple plans, clamps limits, skips unknown windows and avoids duplicate defaults', () => {
	const main = { limitId: 'codex', primary: { usedPercent: -1, windowDurationMins: 300 }, secondary: { usedPercent: 102, windowDurationMins: 10080 } }
	const usage = codexLimits({
		rateLimits: main,
		rateLimitsByLimitId: {
			codex: main,
			review: { limitName: 'Code review', primary: { usedPercent: 0, windowDurationMins: 1440 } },
			missing: { primary: { usedPercent: null } },
		},
	})
	assert.deepEqual(usage.groups.map((g) => g.name), ['Codex', 'Codex · Code review'])
	assert.deepEqual(usage.groups[0].buckets.map((b) => [b.name, b.remainingFraction]), [['5-hour', 1], ['Weekly', 0]])
	assert.equal(usage.groups[1].buckets[0].name, 'Daily')
	assert.equal(codexLimits(null).groups.length, 0)
})

test('Claude /usage captures plan limits and local reset labels, not arbitrary CLI text', () => {
	const usage = claudeLimits(`Settings   Status   Config   Usage
  Current session
  ████ 25% used
  Resets 11am (UTC)

  Current week (all models)
  █████████████████████████████████████████████┃████ 100% used
  Resets Dec 19 at 10am (America/Sao_Paulo) · day 7 of 7

  Current week (Fable)
  ███████████████████████                      ┃     46% used
  Resets Dec 19 at 10am (America/Sao_Paulo)
  private account information
  Usage credits
  ████ 0% used`)
	assert.deepEqual(usage.groups[0].buckets.map((b) => [b.name, b.remainingFraction]), [
		['Session', 0.75], ['Weekly', 0], ['Weekly · Fable', 0.54],
	])
	assert.equal(usage.groups[0].buckets[1].resetLabel, 'Dec 19 at 10am (America/Sao_Paulo)')
	assert.ok(!JSON.stringify(usage).includes('private'))
})

test('Claude keeps the all-model window when a weekly heading has a status badge', () => {
	const usage = claudeLimits(`Current week (all models) · private badge
  ██████ 34% used
  Resets Mar 4 at 9am (UTC) · day 3 of 7

  Current week (Fable)
  ██ 10% used
  Resets Mar 4 at 9am (UTC)

  Current week summary · unrelated
  70% used`)
	assert.deepEqual(usage.groups[0].buckets.map(b => [b.name, Math.round(b.remainingFraction * 100), b.resetLabel]), [
		['Weekly', 66, 'Mar 4 at 9am (UTC)'],
		['Weekly · Fable', 90, 'Mar 4 at 9am (UTC)'],
	])
	assert.ok(!JSON.stringify(usage).includes('private'))
})

test('Claude trust and auth prompts give user actions, never made-up usage', () => {
	assert.equal(claudeLimits('Loading usage…'), null)
	assert.equal(claudeLimits('No limits here 73% used'), null)
	assert.match(claudeLimits('Do you trust this folder? private path').reason, /trust$/)
	assert.match(claudeLimits('Please run /login').reason, /Sign in/)
	assert.equal(claudeLimits('Current session\n20% left').groups[0].buckets[0].remainingFraction.toFixed(2), '0.20')
})

test('Settings coalesces requests, retries one CLI token refresh and cleans up its isolated probe', async (t) => {
	const fs = await import('node:fs/promises')
	const { execFile } = await import('node:child_process')
	const { promisify } = await import('node:util')
	const dir = await fs.mkdtemp('/tmp/deck-usage-test-')
	t.after(() => fs.rm(dir, { recursive: true, force: true }))
	const stub = (name, source) => fs.writeFile(dir + '/' + name, '#!' + process.execPath + '\n' + source, { mode: 0o700 })
	await stub('codex', `
		if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0) }
		require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
			const {id, method, params} = JSON.parse(line)
			require('node:fs').appendFileSync(process.env.HOME + '/calls', method + '\\n')
			if (method === 'initialized') return
			if (id === 2) return console.log(JSON.stringify({ id, error: { message: '401 expired account' } }))
			const result = id === 4 ? { rateLimits: { primary: { usedPercent: 5 } } } :
				params.refreshToken ? { account: { email: 'hidden' } } : {}
			console.log(JSON.stringify({ id, result }))
		})
	`)
	await stub('claude', 'process.exit(1)')
	await stub('tmux', `
		const args = process.argv.slice(2)
		if (args[0] !== '-S' || !args[1].startsWith('/tmp/deck-usage-') || process.env.BOARD_SECRET) process.exit(1)
		require('node:fs').appendFileSync(process.env.HOME + '/tmux-calls', args[4] + '\\n')
		if (args[4] === 'capture-pane') console.log('Current session\\n50% used')
	`)
	const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
		import { getSubscriptionUsage } from '${new URL('../adapters/usage.mjs', import.meta.url)}'
		const run = () => getSubscriptionUsage({workRoot: process.env.HOME, force: true})
		await Promise.all([run(), run()])
		console.log(JSON.stringify(await run()))
	`], { env: { HOME: dir, PATH: dir, BOARD_SECRET: 'hidden' } })
	assert.ok(!stdout.includes('hidden'))
	const usage = JSON.parse(stdout)
	assert.equal(usage.codex.groups[0].buckets[0].remainingFraction, 0.95)
	assert.equal(usage.claude.groups[0].buckets[0].remainingFraction, 0.5)
	assert.equal(await fs.readFile(dir + '/calls', 'utf8'), 'initialize\ninitialized\naccount/rateLimits/read\naccount/read\naccount/rateLimits/read\n')
	assert.equal(await fs.readFile(dir + '/tmux-calls', 'utf8'), 'new-session\ncapture-pane\nkill-session\n')
})
