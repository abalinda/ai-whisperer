// SPDX-License-Identifier: MIT
// Run from the checkout with node test/chat-smoke.cjs [path-to-playwright-core].
const { chromium } = require(process.argv[2] || 'playwright')
const assert = require('node:assert/strict')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const sessions = ['older','recent','pinned'].map((name,i)=>({
	id:'%'+i, session:name, title:name, window:'0', project:'demo', branch:'main',
	created:10000+i, changedAt:Date.now()-i*100, pinned:i===2, status:'done', harness:'claude', note:'Ready',
}))
async function smoke(browser, mobile) {
	const page = await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1150,height:790},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
	page.setDefaultTimeout(4000)
	const errors = []
	let hold, requested, fail = false
	page.on('pageerror',e=>errors.push(e.message))
	await page.route('**/*',async r=>{
		const url = new URL(r.request().url())
		if(url.hostname!=='localhost')return r.abort()
		const path = url.pathname.slice(1)||'index.html'
		if(!path.startsWith('api/')) return r.fulfill({path:'public/'+path})
		if(path==='api/events')return r.fulfill({status:503})
		if(path==='api/chat'){
			await wait(250)
			const name = sessions.find(s=>s.id===url.searchParams.get('id')).title
			return r.fulfill({json:{available:true,revision:name,items:[{kind:'assistant',text:'Hello '+name}]}})
		}
		if(path==='api/send'){
			requested()
			await hold
			return fail?r.fulfill({status:409,json:{error:'Changed'}}):r.fulfill({json:{ok:true}})
		}
		return r.fulfill({json:path==='api/state'?{node:{name:'Mac'},sessions,folders:['/mono'],workRoot:'/mono'}:{ok:true}})
	})
	await page.addInitScript(()=>{
		localStorage.setItem('board-settings',JSON.stringify({mode:'terminal',...(!matchMedia('(pointer:coarse)').matches?{desktopMode:'chat'}:{})}))
		const store=Storage.prototype.setItem
		window.writes=0
		Storage.prototype.setItem=function(key,text){ if(key.includes('text-drafts'))window.writes++; return store.call(this,key,text) }
	})
	await page.goto('http://localhost:9876/')
	if(!mobile) await page.click('#find-session')
	await page.waitForSelector('#groups .card-open')
	assert.deepEqual(await page.locator('#groups .card-title').allTextContents(),['pinned','recent','older'])
	await page.locator('#groups .card-open').nth(1).click()
	await page.waitForSelector('#chat .assistant')
	assert.equal(await page.locator('#chat').innerText(),'Hello recent')
	if(mobile) assert.ok(!await page.evaluate(()=>!!window.Terminal))
	await page.locator('#text').pressSequentially('first draft')
	await wait(300)
	assert.ok(await page.evaluate(()=>writes<=2))
	let release
	hold = new Promise(resolve=>release=resolve)
	fail = true
	const sent = new Promise(resolve=>requested=resolve)
	await page.locator('#text').press('Enter')
	await sent
	assert.equal(await page.locator('#chat .pending').innerText(),'first draft')
	assert.equal(await page.inputValue('#text'),'')
	await page.fill('#text','second draft')
	release()
	await page.waitForSelector('#chat .pending',{state:'detached'})
	assert.equal(await page.inputValue('#text'),'first draft\nsecond draft')
	const button = mobile?'#switcher .tab':'#groups .card-open'
	if(!mobile) await page.click('#find-session')
	await page.locator(button).last().click()
	await page.waitForFunction(()=>document.querySelector('#chat').innerText==='Hello older')
	if(!mobile) await page.click('#find-session')
	await page.locator(button).nth(1).click()
	await page.waitForFunction(()=>location.hash.endsWith('251'))
	assert.equal(await page.locator('#chat').innerText(),'Hello recent')
	assert.equal(await page.inputValue('#text'),'first draft\nsecond draft')
	if(!mobile){
		await page.click('#find-session')
		await page.fill('#search','recent')
		await page.locator('#search').press('Enter')
		assert.equal(await page.evaluate(()=>document.activeElement.id),'text')
		await page.keyboard.press('Alt+ArrowDown')
		// Option-arrow belongs to the text editor. Ctrl-Tab still switches tabs.
		assert.equal(await page.locator('#workspace-tabs [aria-selected=true]').innerText(),'recent')
		assert.equal(await page.evaluate(()=>document.activeElement.id),'text')
		await page.keyboard.press('Control+Tab')
		await page.waitForFunction(()=>document.querySelector('#workspace-tabs [aria-selected=true]').innerText==='older')
		assert.equal(await page.locator('#workspace-tabs [aria-selected=true]').innerText(),'older')
	}
	if(process.env.DECK_SHOTS)await page.screenshot({path:process.env.DECK_SHOTS+(mobile?'/phone.png':'/desktop.png')})
	assert.deepEqual(errors,[])
	await page.close()
}
;(async()=>{
	const browser=await chromium.launch()
	try {
		await smoke(browser,true)
		await smoke(browser,false)
		console.log('Passed phone Chat default, chronological order, optimistic send, failure recovery, cache, focus and filtered switching')
	} finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
