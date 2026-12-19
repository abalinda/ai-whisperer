// SPDX-License-Identifier: MIT
// Run with node test/terminal-tools-smoke.cjs [path-to-playwright-core].
// Real emulator, isolated browser, no shell, no system clipboard and no network.
const assert = require('node:assert/strict')
const { chromium } = require(process.argv[2] || 'playwright')

async function check(page, local) {
	const errors = []
	page.on('pageerror', e => errors.push(e.message))
	page.setDefaultTimeout(4000)
	await page.route('**/*', route => {
		const url = new URL(route.request().url())
		if (url.hostname !== 'localhost') return route.abort()
		if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `
			<link rel="stylesheet" href="terminal.css"><div id="fixture" class="terminal-host" style="width:760px;height:375px"></div>
			<script src="xterm.js"></script><script src="terminal.js"></script>` })
		return route.fulfill({path: 'public' + url.pathname})
	})
	await page.goto('http://localhost:9797/')
	await page.evaluate(local => {
		window.sent = []
		window.copied = []
		window.revealed = []
		window.urls = []
		window.__DECK_MAC__ = local
		Object.defineProperty(navigator,'clipboard',{value:{writeText: async text => copied.push(text)}})
		window.webkit = {messageHandlers:{deckReveal:{postMessage: async text => { revealed.push(text); return true }}}}
		HTMLAnchorElement.prototype.click = function() { urls.push(this.href) }
		window.WebSocket = class {
			static OPEN = 1
			bufferedAmount = 0
			readyState = 1
			constructor() {
				window.sock = this
				queueMicrotask(() => this.onopen())
			}
			close() { this.readyState = 3 }
			send(data) {
				if (typeof data !== 'string') return sent.push(new TextDecoder().decode(data))
				const {cols, rows, pane} = JSON.parse(data)
				this.onmessage({data: JSON.stringify({cols,rows})})
				const text = pane ? 'Old output\r\n' + 'line\r\n'.repeat(40) +
					'終 output ✨\r\nhttps://example.test/docs\r\nsrc/file.js:42\r\nhttps://invalid:password@example.test/\r\n' : ''
				this.onmessage({data: new TextEncoder().encode(text).buffer})
			}
		}
		window.tty = DeckTerminal.mount(document.getElementById('fixture'), {
			node:{primary:local,url:'http://localhost:9800',token:'fixture'},
			session:{id:'%2',session:'fake',terminalId:'unique',cwd:'~/old'},
			currentSession:()=>({cwd:'~/project'}),
			onReady(){ tty.focus(); window.loaded = true }
		})
	},local)
	await page.waitForFunction(() => window.loaded)
	for(const key of ['Alt+ArrowLeft','Alt+ArrowRight','Alt+Backspace','Alt+Delete','Control+c']) await page.keyboard.press(key)
	assert.deepEqual(await page.evaluate(()=>sent),['\x1bb','\x1bf','\x17','\x1bd','\x03'])
	await page.keyboard.press('Meta+ArrowLeft')
	await page.keyboard.press('Meta+ArrowRight')
	await page.keyboard.press('Meta+Enter')
	assert.deepEqual(await page.evaluate(()=>sent.slice(5)),['\x01','\x05'])
	await page.evaluate(()=>sock.onmessage({data:new TextEncoder().encode('\x1b[?2004h').buffer}))
	await page.waitForTimeout(80)
	await page.keyboard.press('Meta+Enter')
	assert.deepEqual(await page.evaluate(()=>sent.slice(7)),['\x1b[200~\n\x1b[201~'])
	await page.keyboard.press('Meta+ArrowUp')
	await page.waitForFunction(()=>document.querySelector('.xterm-rows').textContent.includes('Old output'))
	await page.keyboard.press('Meta+ArrowDown')
	await page.waitForFunction(()=>document.querySelector('.xterm-rows').textContent.includes('src/file.js'))
	await page.keyboard.press('Meta+f')
	await page.fill('.deck-find input','output')
	await page.waitForFunction(()=>document.querySelector('.deck-find output').textContent==='2/2')
	await page.keyboard.press('Meta+g')
	assert.equal(await page.textContent('.deck-find output'),'1/2')
	await page.keyboard.press('Meta+Shift+g')
	assert.equal(await page.textContent('.deck-find output'),'2/2')
	await page.keyboard.press('Shift+Enter')
	assert.equal(await page.textContent('.deck-find output'),'1/2')
	await page.keyboard.press('Escape')
	await page.waitForFunction(()=>document.activeElement.classList.contains('xterm-helper-textarea'))
	await page.keyboard.press('Meta+a')
	await page.keyboard.press('Meta+c')
	assert.match(await page.evaluate(()=>copied[0]),/Old output/)
	await page.evaluate(() => {
		const data = new DataTransfer()
		data.setData('text/plain','good\x1b[200~!')
		document.activeElement.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:data}))
	})
	assert.equal(await page.evaluate(()=>sent.at(-1)),'\x1b[200~good[200~!\x1b[201~')
	await page.keyboard.press('Meta+=')
	assert.equal(await page.evaluate(()=>localStorage.getItem('deck-terminal-font')), '14')
	await page.keyboard.press('Meta+0')
	assert.equal(await page.evaluate(()=>localStorage.getItem('deck-terminal-font')), '13')
	await page.waitForTimeout(100)
	const link = async (text, modifier) => {
		const row = page.locator('.xterm-rows > div').filter({hasText:text}).first()
		const rect = await row.boundingBox()
		assert.ok(rect,'row for ' + text)
		await page.mouse.move(rect.x + 15, rect.y + rect.height * .5)
		await page.waitForTimeout(80)
		if (modifier) await page.keyboard.down(modifier)
		await page.mouse.click(rect.x + 15, rect.y + rect.height * .5)
		if (modifier) await page.keyboard.up(modifier)
	}
	await link('example.test/docs')
	assert.deepEqual(await page.evaluate(()=>urls),[])
	await link('example.test/docs','Meta')
	await link('invalid:password','Meta')
	assert.deepEqual(await page.evaluate(()=>urls),['https://example.test/docs'])
	await link('src/file.js','Meta')
	assert.deepEqual(await page.evaluate(()=>revealed),local?['~/project/src/file.js']:[])
	if (!local) assert.equal(await page.evaluate(()=>copied.at(-1)),'~/project/src/file.js')
	const before = await page.evaluate(()=>sent.length)
	await page.evaluate(()=>{document.getElementById('fixture').remove(); tty.paste('no'); tty.dispose()})
	assert.equal(await page.evaluate(()=>sent.length), before)
	assert.deepEqual(errors,[])
}

;(async()=>{
	const browser = await chromium.launch()
	try {
		for(const local of [true,false]) await check(await browser.newPage(),local)
		console.log('Terminal search, links, clipboard, zoom, word editing and parked-pane isolation passed')
	} finally { await browser.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
