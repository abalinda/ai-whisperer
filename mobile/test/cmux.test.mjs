// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { bridge, matchAgents } from '../adapters/cmux.mjs'
import { randomUUID } from 'node:crypto'

const workspace_id = randomUUID(), surface_id = randomUUID()
const surface = {id:surface_id, type:'terminal',tty:'ttys001'}
const tree = {windows:[{workspaces:[{id:workspace_id,panes:[{surfaces:[surface,
	{...surface,id:randomUUID(),tty:'ttys002'}, {...surface,id:randomUUID(),tty:'ttys003'},
	{...surface,id:randomUUID(),tty:'ttys004',type:'browser'}]}]}]}]}
const ps = ['codex','tmux','zsh','codex','claude'].map((cmd,n)=>
	(n+1)+' '+(n+1)+' '+(n+1)+' ttys00'+(n+1)+' Fri Dec 18 17:19:12 2026 /bin/'+cmd
).join('\n')+'\n13 13 3 ttys003 Fri Dec 18 17:19:12 2026 /bin/codex'
test('cmux only shares foreground agents in terminal surfaces with stable process identities',async()=>{
	const panes = matchAgents(tree,ps)
	assert.equal(panes.length,1)
	assert.notEqual(matchAgents(tree,ps.replace('17:19:12','17:20:12'))[0].id,panes[0].id)
	const calls = []
	const handle = bridge(async()=>panes,async (method,p)=>{calls.push([method,p]);return {surface_id,text:'OK'}},async()=>new Map())
	const [pane] = await handle({action:'list'})
	assert.equal(pane.target,undefined)
	assert.equal(await handle({...pane,action:'screen'}),'OK')
	assert.deepEqual(calls[0][1],{workspace_id,surface_id})
	await assert.rejects(handle({...pane,action:'key',value:'unknown'}))
	await assert.rejects(handle({...pane,action:'send',value:'\x1b[0m'}))
	await assert.rejects(handle({...pane,action:'key',terminalId:'old',value:'enter'}))
	assert.equal(calls.length,1)
	await handle({...pane,action:'send',value:'test'})
	assert.deepEqual(calls.map(c=>c[0]),['surface.read_text','surface.send_text','surface.send_key'])
	assert.equal(calls.at(-1)[1].key,'enter')
})

test('never send Return after an agent exited between paste and submit',async()=>{
	let panes = matchAgents(tree,ps)
	const handle = bridge(async()=>panes,async method=>{
		assert.equal(method,'surface.send_text')
		panes = []
		return {surface_id}
	})
	await assert.rejects(handle({...panes[0],action:'send',value:'test'}),/changed or exited/)
})
