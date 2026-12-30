// SPDX-License-Identifier: MIT
// node test/voice-smoke.cjs [path-to-playwright-core]
// No real audio devices, network services, credentials or agent sessions.
const { chromium } = require(process.argv[2] || 'playwright')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')

async function smoke(browser, port) {
	const errors = [], uploads = [], streams = [], saves = []
	let disconnect = false
	const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
	page.setDefaultTimeout(7000)
	page.on('pageerror', e => errors.push(e.message))
	const remote = 'http://localhost:9877'
	await page.addInitScript(url => localStorage.setItem('board-nodes', JSON.stringify([{ id: 'peer', url, label: 'Cloud', token: 'sample' }])), remote)
	await page.route('**/*', async route => {
		const req = route.request()
		const url = new URL(req.url())
		if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
		const file = url.pathname.slice(1) || 'index.html'
		if (!file.startsWith('api/')) return route.fulfill({ path: 'public/' + file })
		const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type,x-board', 'access-control-allow-methods': 'GET,POST,OPTIONS' }
		if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
		if (file === 'api/events') return route.fulfill({ status: 503, headers })
		if (file === 'api/state') return route.fulfill({ headers, json: {
			node: { name: url.origin === remote ? 'Cloud' : 'Mac', hasVoiceio: true },
			sessions: [], folders: ['/mono'], workRoot: '/mono', notify: {},
			voiceio: { url: 'http://127.0.0.1:8788' },
		} })
		if (file === 'api/transcribe') {
			uploads.push([url.origin, req.postDataBuffer()?.length])
			if (uploads.length === 1) return route.fulfill({ status: 503, headers, json: { error: 'Offline' } })
			return route.fulfill({ headers, json: { text: 'Recovered clip' } })
		}
		if (file === 'api/prefs') saves.push(url.origin)
		return route.fulfill({ headers, json: { ok: true } })
	})
	await page.routeWebSocket('**/api/voice', ws => {
		streams.push(ws.url())
		ws.onMessage(message => {
			if (typeof message === 'string') {
				const data = JSON.parse(message)
				if (data.type === 'stop') return ws.send(JSON.stringify({ type: 'final', text: 'Finished clip' }))
				if (data.token !== 'sample') errors.push('wrong token')
				if (disconnect) return ws.close()
				ws.send(JSON.stringify({ type: 'ready' }))
			} else if (message.length) ws.send(JSON.stringify({ type: 'partial', text: 'Preview' }))
		})
	})
	await page.goto('http://127.0.0.1:' + port + '/')
	await page.click('#phone-filter')
	await page.click('[data-node-filter="peer"]')
	const cmd = action => page.evaluate(detail => window.dispatchEvent(new CustomEvent('deck-command', { detail })), 'voice-' + action)
	await cmd('start')
	await page.waitForSelector('#list-voice-bar .interim')
	assert.equal(await page.inputValue('#ask-input'), '')
	await cmd('stop')
	await page.waitForFunction(() => document.querySelector('#ask-input').value === 'Finished clip')
	assert.equal(uploads.length, 0)
	await page.fill('#ask-input', '')
	disconnect = true
	await cmd('start')
	await page.waitForSelector('#list-voice-bar:not(.hidden)')
	await page.waitForTimeout(550)
	await cmd('stop')
	await page.click('#voice-retry .vdone')
	await page.waitForFunction(() => document.querySelector('#ask-input').value === 'Recovered clip')
	assert.deepEqual(streams, Array(2).fill('ws://localhost:9877/api/voice'))
	assert.equal(uploads.length, 2)
	assert.ok(uploads[0][1] > 0)
	assert.deepEqual(uploads[0], uploads[1])
	assert.equal(uploads[0][0], remote)
	await page.evaluate(() => location.hash = '#settings')
	await page.click('[data-voice-edit="peer"]')
	await page.click('#voiceio-clear-btn')
	await page.waitForSelector('#sheet-voiceio.hidden', { state: 'attached' })
	assert.deepEqual(saves, [remote])
	assert.deepEqual(errors, [])
	console.log('Passed synthetic microphone stream, live preview, buffered fallback, retry, and per-machine settings')
}
;(async () => {
	const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
	// AudioWorklet module requests bypass Playwright's HTTP route interception.
	const server = http.createServer((req, res) => {
		if (req.url !== '/voice-stream.js') return res.writeHead(404).end()
		res.writeHead(200, { 'content-type': 'text/javascript' })
		res.end(fs.readFileSync('public/voice-stream.js'))
	})
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
	try { await smoke(browser, server.address().port) } finally { server.close(); await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
