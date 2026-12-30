// SPDX-License-Identifier: MIT
// From mobile/ run node test/phone-smoke.cjs [path-to-playwright-core].
// Only test data. No participant devices, sessions or external services.
const assert = require('node:assert/strict')
const { chromium } = require(process.argv[2] || 'playwright')

const sessions = ['Review sidebar layout', 'Search results', 'Build summary', 'Release notes'].map((title, i) => ({
	id: '%' + i, session: 'test-' + i, title, window: '0', project: i % 2 ? 'site' : 'app',
	branch: 'main', changedAt: Date.now(), created: 1000 - i, harness: 'claude', model: 'Opus',
	status: i === 0 ? 'working' : 'done', note: i === 0 ? 'Running checks' : 'Ready',
}))
const items = Array.from({ length: 35 }, (_, i) => ({
	kind: i % 2 ? 'user' : 'assistant', text: 'Message ' + i + '. ' + sessions[i % sessions.length].title,
}))

async function smoke(browser, width, height) {
	const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
	page.setDefaultTimeout(4000)
	const errors = []
	page.on('pageerror', e => errors.push(e.message))
	await page.route('**/*', async route => {
		const url = new URL(route.request().url())
		if (url.hostname !== 'localhost') return route.abort()
		const file = url.pathname.slice(1) || 'index.html'
		if (!file.startsWith('api/')) return route.fulfill({ path: 'public/' + file })
		if (file === 'api/events') return route.fulfill({ status: 503 })
		if (file === 'api/state') return route.fulfill({ json: {
			node: { name: 'Mac' }, sessions, folders: ['/demo', '/demo/site'], workRoot: '/demo', notify: {},
		} })
		if (file === 'api/chat') return route.fulfill({ json: url.searchParams.has('since')
			? { unchanged: true } : { revision: 'test', available: true, items, model: 'Opus' } })
		return route.fulfill({ json: { ok: true } })
	})
	await page.goto('http://localhost:9876/')
	await page.locator('#groups .card-open').first().tap()
	await page.waitForSelector('#chat .assistant')
	const chat = page.locator('#chat')
	const gap = () => chat.evaluate(el => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop))
	const keyboard = async open => {
		await page.setViewportSize({ width, height: open ? Math.max(340, height - 330) : height })
		await page.waitForFunction(open => document.body.classList.contains('kb-open') === open, open)
		await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
	}
	assert.ok(await gap() <= 1)
	await page.fill('#text', 'Check the latest message on a smaller phone before we send this.')
	await keyboard(true)
	assert.ok(await gap() <= 1, 'Opening the keyboard must keep the latest reply visible, gap ' + await gap())
	await keyboard(false)
	const before = await chat.evaluate(el => { el.scrollTop = 165; return el.scrollTop })
	await keyboard(true)
	assert.equal(await chat.evaluate(el => el.scrollTop), before, 'Keep older messages anchored while reading')
	await keyboard(false)
	assert.deepEqual(errors, [])
	await page.close()
}

;(async () => {
	const browser = await chromium.launch()
	try {
		for (const [width, height] of [[390, 844], [320, 568], [430, 932]]) await smoke(browser, width, height)
		console.log('Passed phone keyboard and transcript position checks')
	} finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
