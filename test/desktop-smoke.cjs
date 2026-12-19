// SPDX-License-Identifier: MIT
// Exercise the desktop agent UI and voice interactions with synthetic services.
const assert = require('node:assert/strict')
const { chromium } = require(process.argv[2] || 'playwright')
const fs = require('node:fs')
const http = require('node:http')

async function test(browser, port) {
	const page = await browser.newPage({viewport:{width:1220,height:820},colorScheme:'dark',serviceWorkers:'block'})
	page.setDefaultTimeout(5000)
	const sent = [], errors = []
	page.on('pageerror',err=>errors.push(err.message))
	const titles = ['Check deployment logs','Workspace shortcuts','Review pull request','Test transcription','Check CLI permissions','Add search to History','Investigate slow queries','Fix mobile navigation','Preview release notes','Review Redis settings','Update API client','Debug build failures','Validate local models','Tool output formatting']
	await page.addInitScript(()=>localStorage.setItem('board-nodes',JSON.stringify([
		{id:'devbox',label:'Devbox',url:'http://localhost:9855',token:'fixture'},
		{id:'remote',label:'Remote',url:'http://localhost:9856',token:'fixture'}
	])))
	await page.route('**/*',r=>{
		const req=r.request()
		const url=new URL(req.url())
		if(!['127.0.0.1','localhost'].includes(url.hostname)) return r.abort()
		const path=url.pathname.slice(1)||'index.html'
		if(!path.startsWith('api/')) return r.fulfill({path:'public/'+path})
		const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,x-board','access-control-allow-methods':'GET,POST,OPTIONS'}
		if(req.method()==='OPTIONS') return r.fulfill({headers,status:204})
		if(path==='api/events') return r.fulfill({headers,status:503})
		const host=url.port==='9855'?1:url.port==='9856'?2:0
		const sessions=titles.map((title,i)=>({
			id:'%'+i, terminalId:'test-'+i, title, session:'test-'+i, branch:'main', project:'mono', window:'0',
			harness:['agy','claude','codex'][i%3], pinned:i<2, created:10000-i, changedAt:Date.now(), status:i===2?'needs-you':i%4===1?'working':'done',note:'Ready',
		})).filter((_,i)=>i%3===host)
		if(path==='api/state') return r.fulfill({headers,json:{node:{name:['Mac','Devbox','Remote'][host],hasVoiceio:true},sessions,folders:['/mono','/mono/worktrees/first','/mono/worktrees/last'],workRoot:'/mono'}})
		if(path==='api/chat') return r.fulfill({headers,json:{available:true,revision:'1',items:[{kind:'assistant',text:'Ready.'}]}})
		if(path==='api/send') sent.push(req.postDataJSON().text)
		return r.fulfill({headers,json:{ok:true}})
	})
	await page.routeWebSocket('**/api/terminal',ws=>ws.onMessage(message=>{
		if(typeof message!=='string')return
		const {rows,cols}=JSON.parse(message)
		ws.send(JSON.stringify({rows,cols}))
		ws.send(Buffer.from('\x1bc\x1b[34m>\x1b[0m Check deployment logs\r\n\r\n  All services are running. No errors in the last hour.\r\n\r\n\x1b[34m>\x1b[0m '))
	}))
	await page.routeWebSocket('**/api/voice',ws=>ws.onMessage(message=>{
		if(typeof message!=='string') return ws.send(JSON.stringify({type:'partial',text:'Preview'}))
		ws.send(JSON.stringify(JSON.parse(message).type==='stop'?{type:'final',text:'Check the latest release'}:{type:'ready'}))
	}))
	await page.goto('http://127.0.0.1:'+port+'/')
	await page.waitForSelector('.space-name')
	assert.equal(await page.isVisible('#groups'),false)
	await page.click('#find-session')
	await page.waitForFunction(()=>document.querySelectorAll('#groups .card').length===14)
	await page.click('#groups [data-open="primary:%3"]')
	assert.equal(await page.isVisible('#groups'),false)
	assert.equal(await page.locator('#workspace-tabs [role=tab]').count(),1)
	const focused = () => page.waitForSelector('.xterm-helper-textarea:focus',{state:'attached'})
	await focused()
	await page.waitForFunction(()=>document.querySelector('.xterm-rows').textContent.includes('All services'))
	await page.mouse.move(850,460)
	if(process.env.DECK_SHOTS)await page.screenshot({path:process.env.DECK_SHOTS+'/workspace.png'})
	await page.evaluate(()=>{
		const active=byKey(S.pane)
		const session=NodeManager.get(active.nodeId).state.sessions.find(s=>s.id===active.id)
		session.replyId='reply'
		render()
	})
	assert.equal(await page.locator('#groups .active .unread-dot').count(),0)
	await page.click('#terminal-tools .mic')
	await page.waitForSelector('#pane-voice-bar .interim')
	await page.click('#pane-voice-bar [data-voice-done]')
	await page.waitForSelector('#text:focus')
	assert.equal(await page.inputValue('#text'),'Check the latest release')
	await page.keyboard.press('Meta+Enter')
	assert.equal(await page.inputValue('#text'),'Check the latest release\n')
	await page.keyboard.press('Backspace')
	assert.deepEqual(sent,[])
	await page.keyboard.press('Enter')
	await focused()
	assert.deepEqual(sent,['Check the latest release'])
	await page.click('#terminal-chat')
	await page.waitForSelector('#chat .assistant')
	assert.equal(await page.evaluate(()=>document.activeElement.id),'text')
	await page.fill('#text','line one two')
	await page.locator('#text').evaluate(el=>el.setSelectionRange(8,9))
	await page.keyboard.press('Meta+Enter')
	assert.equal(await page.inputValue('#text'),'line one\ntwo')
	await page.keyboard.press('Alt+ArrowUp')
	assert.equal(await page.evaluate(()=>document.activeElement.id),'text')
	assert.deepEqual(sent,['Check the latest release'])
	await page.fill('#text','')
	await page.click('#composer-bar [data-mode=terminal]')
	await focused()
	await page.click('[data-command="named-workspace"]')
	await page.fill('#workspace-name','Deployment')
	await page.keyboard.press('Enter')
	const folder = page.getByLabel('Working folder',{exact:true})
	assert.equal(await folder.evaluate(el=>el.tagName),'SELECT')
	assert.equal(await folder.locator('option').count(),3)
	await folder.selectOption('/mono/worktrees/last')
	assert.equal(await page.evaluate(()=>S.launch.folder),'/mono/worktrees/last')
	await page.locator('[data-ql-node]').selectOption('devbox')
	assert.equal(await page.evaluate(()=>S.launch.nodeId),'devbox')
	assert.equal(await folder.inputValue(),'/mono')
	await page.locator('[data-ql-node]').selectOption('primary')
	await page.fill('#ask-input','test')
	await page.keyboard.press('Meta+Enter')
	assert.equal(await page.inputValue('#ask-input'),'test\n')
	await page.fill('#ask-input','')
	for (const key of ['primary:%0','remote:%2','devbox:%1']) {
		await page.keyboard.press('Meta+k')
		await page.click('#groups [data-open="'+key+'"]')
		await focused()
		await page.waitForFunction(()=>document.querySelector('.deck-tty-status')?.textContent==='')
		if(key==='primary:%0') await page.evaluate(()=>window.firstTerminal=document.querySelector('.xterm'))
	}
	await page.click('#workspace-tabs [data-tab-index="0"] [role=tab]')
	await focused()
	assert.equal(await page.evaluate(()=>window.firstTerminal===document.querySelector('.xterm')),true)
	await page.mouse.move(880,480)
	if(process.env.DECK_SHOTS)await page.screenshot({path:process.env.DECK_SHOTS+'/named-workspaces.png'})
	await page.keyboard.press('Meta+Alt+ArrowUp')
	assert.equal(await page.locator('.space-name[aria-pressed=true] span').innerText(),'mono')
	await page.keyboard.press('Meta+Alt+ArrowDown')
	assert.equal(await page.locator('#workspace-tabs [role=tab]').count(),3)
	await page.locator('#workspace-tabs [role=tab]').nth(1).dragTo(page.locator('.space-name').first())
	assert.deepEqual(await page.locator('.space-name .space-branch').allTextContents(), ['main','main'])
	assert.deepEqual(await page.locator('.space-name em:not(.space-branch)').allTextContents().then(rows=>rows.map(t=>t.slice(0,6))),['2 tabs','2 tabs'])
	await page.evaluate(()=>{
		const node=NodeManager.get('devbox')
		node.status='offline'
		node.state=null
		render()
	})
	assert.equal(await page.locator('#workspace-tabs [role=tab]').count(),2)
	await page.click('#find-session')
	await page.click('#sidebar-filter')
	await page.click('.summary [data-activity=needs-you]')
	assert.equal(await page.locator('#groups .card-open').count(),1)
	assert.deepEqual(errors,[])
	console.log('Passed desktop agent terminal, voice review and send, focus, Chat and activity filtering')
}
;(async()=>{
	const browser=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']})
	const server=http.createServer((req,res)=>{
		if(req.url!=='/voice-stream.js')return res.writeHead(404).end()
		res.writeHead(200,{'content-type':'text/javascript'})
		res.end(fs.readFileSync('public/voice-stream.js'))
	})
	await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
	try {await test(browser,server.address().port)} finally {server.close(); await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
