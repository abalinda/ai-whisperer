// SPDX-License-Identifier: MIT
// From mobile/ run node test/phone-smoke.cjs [path-to-playwright-core].
// Set PHONE_BROWSER=webkit for an additional WebKit pass.
// Only test data. No participant devices, sessions or external services.
const assert = require('node:assert/strict')
const { chromium, webkit } = require(process.argv[2] || 'playwright')

const sessions = ['Review sidebar layout', 'Search results', 'Build summary', 'Release notes'].map((title, i) => ({
	id: '%' + i, session: 'test-' + i, title, window: '0', project: i % 2 ? 'site' : 'app',
	branch: 'main', changedAt: Date.now(), created: 1000 - i, harness: 'claude', model: 'Opus',
	status: i === 0 ? 'working' : 'done', note: i === 0 ? 'Running checks' : 'Ready',
}))
sessions[1].title = 'Review the search results for this workspace on a smaller screen'
sessions[1].subagents = [{ id: 'a', status: 'running', description: 'Check the layout', startedAt: Date.now() }]
sessions[2].status = 'needs-you'
sessions[2].prompt = {
	kind: 'confirm', question: 'Run the tests?', context: ['npm test'], fingerprint: 'test-fingerprint',
	options: [{ key: '1', label: 'Allow' }, { key: '2', label: 'Reject', style: 'danger' }],
}
const items = Array.from({ length: 35 }, (_, i) => ({
	kind: i % 2 ? 'user' : 'assistant', text: 'Message ' + i + '. ' + sessions[i % sessions.length].title,
}))

async function smoke(browser, width, height) {
	const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
	page.setDefaultTimeout(4000)
	const errors = [], answers = [], unexpectedActions = []
	const rows = sessions.map(s => ({ ...s, terminalId: 'fixture-' + s.id }))
	let overrides = {}
	page.on('pageerror', e => errors.push(e.message))
	await page.route('**/*', async route => {
		const url = new URL(route.request().url())
		if (url.hostname !== 'localhost') return route.abort()
		const file = url.pathname.slice(1) || 'index.html'
		if (!file.startsWith('api/')) return route.fulfill({ path: 'public/' + file })
		if (file === 'api/events') return route.fulfill({ status: 503 })
		if (file === 'api/state') return route.fulfill({ json: {
			node: { name: 'Mac' }, sessions: rows, folders: ['/demo', '/demo/site'], workRoot: '/demo', notify: {},
			health: { host: 'Mac', cpus: 4, load: .5, uptime: 4200, memUsed: 1, memTotal: 4, diskUsed: 1, diskTotal: 5 },
			...overrides,
		} })
		if (['api/send', 'api/run-bang', 'api/switch', 'api/key'].includes(file)) unexpectedActions.push(file)
		if (file === 'api/answer') answers.push(route.request().postDataJSON())
		if (file === 'api/pane') return route.fulfill({ json: { text: 'Terminal output', width: 80 } })
		if (file === 'api/usage') return route.fulfill({ json: {
			codex: { groups: [{ name: 'Codex', buckets: [
				{ name: 'Weekly', remainingFraction: .5 },
				{ name: 'Small', remainingFraction: .003 },
				{ name: 'Near full', remainingFraction: .999 },
				{ name: 'Empty', remainingFraction: 0 },
				{ name: 'Unknown', remainingFraction: null },
				{ name: 'Off', disabled: true, remainingFraction: 0 },
			] }] },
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

	// A menu or another tab must never redirect the active draft.
	const draft = await page.inputValue('#text')
	const menu = page.getByRole('button', { name: 'Session actions', exact: true })
	await menu.press('Enter')
	await page.waitForSelector('#menu-body [data-model-sheet]')
	await page.keyboard.press('Escape')
	assert.ok(await menu.evaluate(el => el === document.activeElement))
	await menu.tap()
	await page.getByRole('button', { name: 'Terminal keys' }).tap()
	assert.ok(await page.isVisible('#keys'))
	await menu.tap()
	await page.tap('#menu-body [data-toggle-keys]')
	await page.getByRole('button', { name: 'Open Terminal', exact: true }).tap()
	await page.waitForFunction(() => document.querySelector('#term').textContent === 'Terminal output')
	await page.getByRole('button', { name: 'Open Chat', exact: true }).tap()
	await page.locator('#switcher').getByRole('button', { name: new RegExp(sessions[1].title) }).tap()
	assert.equal(await page.inputValue('#text'), '')
	const activeVisible = await page.locator('#switcher [aria-pressed=true]').evaluate(el => {
		const tab = el.getBoundingClientRect(), strip = el.parentElement.getBoundingClientRect()
		return tab.left >= strip.left - 1 && tab.right <= strip.right + 1
	})
	assert.ok(activeVisible, 'The whole selected tab should fit inside the strip')
	assert.ok(!await page.isVisible('.subagent-row'))
	await page.tap('[data-toggle-subagents]')
	assert.ok(await page.isVisible('.subagent-row'))
	await page.tap('[data-toggle-subagents]')
	assert.ok(!await page.isVisible('.subagent-row'))
	await page.locator('#switcher .tab').first().tap()
	assert.equal(await page.inputValue('#text'), draft)
	await page.tap('.back')
	await page.getByRole('button', { name: 'Filter and sort sessions' }).tap()
	await page.selectOption('#project-filter', 'site')
	await page.tap('#phone-filter')
	assert.equal(await page.locator('#groups .card-open').count(), 2)
	await page.tap('#phone-filter-summary')
	assert.equal(await page.locator('#groups .card-open').count(), sessions.length)
	await page.getByRole('button', { name: 'Actions for Review sidebar layout' }).tap()
	assert.ok(await page.isVisible('#menu-body [data-menu=close]'))
	assert.ok(!await page.isVisible('#menu-body [data-menu=kill]'))
	await page.tap('#menu-body summary')
	await page.tap('#menu-body [data-menu=kill]')
	await page.tap('#confirm-cancel')
	assert.equal(await page.locator('#groups .card-open').count(), sessions.length)

	// A simple permission prompt should stay actionable with the keyboard up.
	await page.tap('.summary [data-activity=needs-you]')
	assert.equal(await page.locator('#groups .card-open').count(), 1)
	await page.tap('#groups .card-open')
	await page.fill('#text', 'Short draft')
	await keyboard(true)
	assert.ok(await page.locator('#prompt-card').evaluate(el => el.scrollHeight <= el.clientHeight + 1))
	assert.equal(await page.locator('#prompt-card [data-answer]').count(), 3)
	await page.tap('#prompt-card [data-key="2"]')
	await keyboard(false)
	assert.deepEqual(answers, [{ pane: '%2', key: '2', fingerprint: 'test-fingerprint' }])
	await page.tap('.back')
	await page.tap('.tabbar [data-action=new]')
	assert.ok(await page.isVisible('#new-mode'))
	assert.ok(!await page.isVisible('#new-model-grid'))
	// iOS may pan the visual viewport while the layout viewport stays tall.
	// A sheet anchored to the layout bottom can leave its buttons under the keyboard.
	await page.locator('#sheet-new .sheet-body').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
	await page.fill('#new-prompt', 'A new request')
	const visualKeyboard = async (visible, top, event) => {
		await page.evaluate(({ visible, top, event }) => {
			const viewport = window.visualViewport
			if (visible) {
				Object.defineProperty(viewport, 'height', { value: visible, configurable: true })
				Object.defineProperty(viewport, 'offsetTop', { value: top, configurable: true })
			} else {
				delete viewport.height
				delete viewport.offsetTop
			}
			viewport.dispatchEvent(new Event(event))
			return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
		}, { visible, top, event })
	}
	const visible = Math.max(340, height - 352)
	for (const top of [0, 42]) {
		await visualKeyboard(visible, top, top ? 'scroll' : 'resize')
		const bounds = await page.locator('#sheet-new').boundingBox()
		const actions = await page.locator('#new-form .actions').boundingBox()
		assert.ok(actions.y >= top && actions.y + actions.height <= visible + top + 1,
			'Keep launch actions above the keyboard when only the visual viewport shrinks')
		assert.ok(Math.abs(bounds.y - top) <= 1, 'Sheet follows the panned viewport')
	}
	await visualKeyboard(null, 0, 'resize')
	assert.equal(await page.inputValue('#new-prompt'), 'A new request')
	assert.equal(await page.locator('body.kb-open').count(), 0)
	await page.tap('#new-options summary')
	await page.tap('#new-model-grid [data-new-pick-model=opus]')
	assert.match(await page.locator('#new-options summary').textContent(), /Opus/)
	await page.tap('#new-form [data-close]')
	await page.tap('.tabbar [data-nav=settings]')
	await page.waitForSelector('#quotas-wrap .quota-row')
	assert.deepEqual(await page.locator('#quotas-wrap .quota-row-head span:last-child').allTextContents(),
		['50% left', '<1% left', '>99% left', 'Exhausted', 'Unavailable', 'Disabled'])
	await page.tap('#machines summary')
	assert.match(await page.innerText('#machines'), /Disk/)
	await page.tap('.tabbar [data-nav=list]')
	await page.tap('.summary [data-activity=needs-you][aria-pressed=true]')
	const refresh = () => page.evaluate(() => NodeManager.refreshState(NodeManager.get('primary')))
	const checks = []
	if (width === 390) {
		// A picker must stay bound to the agent for which it was opened.
		const second = page.locator('#switcher [data-open="primary:%1"]')
		await page.tap('#groups [data-open="primary:%0"]')
		for (const action of ['slash', 'model', 'run-bang']) {
			await second.tap()
			await menu.tap()
			await page.tap(action === 'model' ? '#menu-body [data-model-sheet]' : '#menu-body [data-slash-sheet]')
			if (action === 'run-bang') {
				await page.fill('#slash-custom-input', '! echo example')
				await page.tap('#slash-custom-form button')
			}
			const sheet = page.locator('#sheet-' + action)
			await sheet.waitFor({ state: 'visible' })
			await page.goBack()
			await page.waitForSelector('#switcher [data-open="primary:%0"][aria-pressed=true]')
			if (await sheet.isVisible()) {
				checks.push(action + ' remained actionable on a different tab')
				await page.keyboard.press('Escape')
			}
		}
		await second.tap()
		await menu.tap()
		await page.tap('#menu-body [data-model-sheet]')
		await page.waitForSelector('#sheet-model')
		rows[1].status = 'working'
		await refresh()
		if (await page.isVisible('#sheet-model')) {
			checks.push('The model sheet still offers to apply immediately after work began')
			await page.keyboard.press('Escape')
		}
		Object.assign(rows[1], { status: 'needs-you', prompt: sessions[2].prompt })
		await refresh()
		await menu.tap()
		await page.tap('#menu-body [data-slash-sheet]')
		await page.fill('#slash-custom-input', '! echo example')
		await page.tap('#slash-custom-form button')
		await page.waitForSelector('#sheet-run-bang')
		assert.match(await page.innerText('#run-bang-go'), /Queue/)
		Object.assign(rows[1], { status: 'done', prompt: null })
		await refresh()
		if (await page.isVisible('#sheet-run-bang')) {
			checks.push('A queued command could run immediately after the prompt closed')
			await page.keyboard.press('Escape')
		}
		// The server can see a newer state than the phone's most recent refresh.
		// Successful submissions must carry what the user actually confirmed.
		for (const action of ['switch', 'run-bang']) {
			assert.deepEqual(unexpectedActions, [])
			const model = action === 'switch'
			if (!model) {
				Object.assign(rows[1], { status: 'needs-you', prompt: sessions[2].prompt })
				await refresh()
			}
			await menu.tap()
			await page.tap(model ? '#menu-body [data-model-sheet]' : '#menu-body [data-slash-sheet]')
			if (model) {
				await page.tap('#model-body [data-pick-model=sonnet]')
			} else {
				await page.fill('#slash-custom-input', '! echo example')
				await page.tap('#slash-custom-form button')
			}
			const request = page.waitForRequest('**/api/' + action)
			await page.tap(model ? '#model-body [data-apply-switch]' : '#run-bang-go')
			const body = (await request).postDataJSON()
			await page.waitForSelector(model ? '#sheet-model' : '#sheet-run-bang', { state: 'hidden' })
			assert.equal(unexpectedActions.shift(), 'api/' + action)
			const state = rows[1]
			if (body.pane !== state.id || body.created !== state.created || body.terminalId !== state.terminalId ||
				body.expected?.harness !== state.harness || body.expected?.status !== state.status ||
				body.expected?.prompt !== (state.prompt?.fingerprint ?? null)) checks.push(action + ' omitted confirmation state')
		}
		// A state update can arrive before the server rejects an in-flight command.
		// Retain the text and show what failed, without replaying the request.
		let release
		const pending = new Promise(resolve => { release = resolve })
		await page.route('**/api/run-bang', async route => {
			await pending
			await route.fulfill({ status: 409, json: { error: 'Review the action again.' } })
		}, { times: 1 })
		await menu.tap()
		await page.tap('#menu-body [data-slash-sheet]')
		await page.fill('#slash-custom-input', '! echo retained')
		await page.tap('#slash-custom-form button')
		const submitted = page.waitForRequest('**/api/run-bang')
		await page.tap('#run-bang-go')
		await submitted
		Object.assign(rows[1], { status: 'done', prompt: null })
		await refresh()
		release()
		await page.locator('#toast', { hasText: 'Review the action again.' }).waitFor({ state: 'visible' })
		assert.equal(await page.innerText('#run-bang-preview'), 'echo retained')
		assert.match(await page.innerText('#run-bang-go'), /Run in Claude/)
		assert(await page.isVisible('#sheet-run-bang'))
		await page.keyboard.press('Escape')
		rows[1].pendingBang = [{ id: 'queued', command: 'echo queued' }]
		await refresh()
		await page.route('**/api/run-bang', route => {
			rows[1].pendingBang = []
			return route.fulfill({ status: 409, json: { error: 'Already started.' } })
		}, { times: 1 })
		await page.tap('[data-cancel-bang=queued]')
		await page.waitForSelector('[data-cancel-bang=queued]', { state: 'detached' })
		await page.waitForFunction(() => /cancelled|Already started/.test(document.querySelector('#toast').textContent))
		assert.equal(await page.innerText('#toast'), 'Already started.')
		await menu.tap()
		await page.waitForSelector('#menu-body [data-slash-sheet]')
		Object.assign(rows[1], { status: 'shell', harness: 'shell', model: null, note: 'shell' })
		await refresh()
		if (await page.isVisible('#menu-body [data-slash-sheet]')) {
			checks.push('Claude commands survived a return to shell')
			await page.keyboard.press('Escape')
		}
		await page.tap('.back')
	}
	const folder = '/demo/a-very-long-worktree-name-for-a-phone-display'
	overrides = {
		node: { name: 'My laptop' }, peers: [{ url: 'http://localhost:9922', label: 'Cloud' }],
		folders: ['/demo', folder], lastFolder: folder,
		harnesses: { codex: { installed: true, defaults: { model: 'GPT-5', effort: 'high' } } },
	}
	await refresh()
	await page.fill('#ask-input', 'Check the target')
	await page.selectOption('#quick-launch [data-ql-folder]', folder)
	const labels = page.locator('#quick-launch .ql-pill:has([data-ql-agent]) strong, #quick-launch [data-ql-model] strong')
	assert.equal(await labels.count(), 2)
	const readable = await labels.evaluateAll(els => els.every(el => el.clientWidth >= Math.min(el.scrollWidth, 44)))
	if (!readable) checks.push('Long folder obscures agent or model')
	const bar = page.locator('#quick-launch')
	assert.equal(await bar.locator('.ql-pill').count(), 4)
	if (await bar.evaluate(el => el.scrollWidth > el.clientWidth + 1)) checks.push('Launch choices require sideways scrolling')
	await page.tap('#quick-launch [data-ql-model]')
	await page.waitForSelector('#sheet-model')
	await page.evaluate(() => { location.hash = 'p=' + encodeURIComponent('primary:%0') })
	await page.waitForSelector('#switcher [data-open="primary:%0"][aria-pressed=true]')
	if (await page.isVisible('#sheet-model')) checks.push('Launch model preferences covered the new route')
	assert.deepEqual(unexpectedActions, [])
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
	assert.deepEqual(errors, [])
	await page.close()
	return checks.map(message => width + 'px ' + message)
}

;(async () => {
	const browser = await (process.env.PHONE_BROWSER === 'webkit' ? webkit : chromium).launch()
	try {
		const issues = []
		for (const [width, height] of [[390, 844], [320, 568], [430, 932]]) issues.push(...await smoke(browser, width, height))
		assert.deepEqual(issues, [])
		console.log('Passed phone keyboard, chat, drafts, menus, filters, prompt, new session and machine settings checks')
	} finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
