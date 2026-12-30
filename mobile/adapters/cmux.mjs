// SPDX-License-Identifier: MIT
// Run the helper inside cmux. The board receives no cmux socket or general RPC
// access. Only live agent terminals may be addressed, never an idle shell.
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const dir = path.join(os.homedir(), '.ai-whisperer', 'cmux')
const link = path.join(dir, 'link.sock')
const cmux = process.env.CMUX_SOCKET_PATH || path.join(os.homedir(), '.local/state/cmux/cmux.sock')
const keys = { enter:'enter', esc:'escape', up:'up', down:'down', left:'left', right:'right', tab:'tab', stab:'shift+tab', ctrlc:'ctrl+c' }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const digest = text => crypto.createHash('sha256').update(text).digest('hex').slice(0,24)
const changed = () => new Error('The cmux agent changed or exited. Reopen the session.')

function readLine(socket, limit) {
	return new Promise((resolve,reject) => {
		let data = ''
		socket.setEncoding('utf8')
		socket.on('data', part => {
			data += part
			if (data.length > limit) return socket.destroy(new Error('Message too large.'))
			const end = data.indexOf('\n')
			if (end < 0) return
			try { resolve(JSON.parse(data.slice(0,end))) } catch { reject(new Error('Invalid reply.')) }
		})
		socket.on('error', reject)
		socket.once('close', () => reject(new Error('Link closed.')))
	})
}

async function call(file, body, timeout) {
	const socket = net.createConnection(file)
	socket.setTimeout(timeout, () => socket.destroy(new Error('Link timeout.')))
	const reply = readLine(socket, 4 * 1024 * 1024)
	socket.write(JSON.stringify(body) + '\n')
	try { return await reply } finally { socket.destroy() }
}

async function rpc(method, params) {
	const id = crypto.randomUUID()
	const reply = await call(cmux, {id, method, params}, 1600)
	if (!reply.ok || reply.id !== id) throw new Error('cmux declined the request.')
	return reply.result
}

export async function cmuxRequest(action, pane, value) {
	const response = await call(link, {action, id:pane?.id, terminalId:pane?.terminalId, value}, 4500)
		.catch(() => { throw new Error('Deck Link is unavailable. Open it inside cmux.') })
	if (response.error) throw new Error(response.error)
	return response.result
}

export async function cmuxPanes() {
	if (process.platform !== 'darwin' || process.env.BOARD_CMUX === '0') return []
	try { return await cmuxRequest('list') } catch { return [] }
}

// Cross-check the actual foreground process group on the surface's tty. Include
// process start time in the identity so a recycled tty or pid cannot inherit input.
export function matchAgents(tree, ps) {
	const foreground = new Map()
	for (const line of ps.split('\n')) {
		const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(ttys\d+)\s+(\w+ \w+\s+\d+ \d+:\d+:\d+ \d{4})\s+(.+)$/)
		if (!m || m[1] !== m[2] || m[2] !== m[3]) continue
		const command = path.basename(m[6])
		if (!['codex','claude','antigravity','agy'].includes(command) || !Number.isFinite(Date.parse(m[5]))) continue
		foreground.set(m[4], {pid:m[1], command, created:Date.parse(m[5])})
	}
	const panes = []
	for (const w of tree.windows) for (const space of w.workspaces) for (const p of space.panes) for (const s of p.surfaces) {
		const tty = s.tty?.replace(/^\/dev\//, '')
		const proc = foreground.get(tty)
		if (!proc || s.type !== 'terminal' || !uuid.test(space.id) || !uuid.test(s.id)) continue
		const terminalId = digest([s.id,tty,proc.pid,proc.created,proc.command].join(':'))
		const id = 'cmux-' + terminalId
		panes.push({ ...proc, id, terminalId, tty:'/dev/'+tty, transport:'cmux', window:'0',
			session:'cmux-'+terminalId.slice(0,8), title:String(s.title || space.title || '').slice(0,150),
			width:110, activity:proc.created, target:{workspace_id:space.id, surface_id:s.id} })
	}
	return panes
}

async function discover() {
	const [tree, {stdout}] = await Promise.all([rpc('system.tree',{all_windows:true}),
		exec('/bin/ps',['-axo','pid=,pgid=,tpgid=,tty=,lstart=,comm='],{timeout:1400,maxBuffer:4*1024*1024,env:{...process.env,LC_ALL:'C'}})])
	return matchAgents(tree, stdout)
}

async function directories(panes) {
	const result = new Map()
	if (!panes.length) return result
	const {stdout} = await exec('/usr/sbin/lsof',['-nP','-a','-d','cwd','-p',panes.map(p=>p.pid).join(','),'-Fpn'],{timeout:1500}).catch(()=>({stdout:''}))
	let pid
	for (const line of stdout.split('\n')) {
		if (line.startsWith('p')) pid = line.slice(1)
		if (line.startsWith('n/')) result.set(pid,line.slice(1))
	}
	return result
}

export function bridge(scan = discover, request = rpc, cwd = directories) {
	let scanning
	function list() {
		scanning ??= scan().finally(()=>{ scanning = null })
		return scanning
	}
	return async ({action,id,terminalId,value}) => {
		if (action === 'ping') return true
		if (action === 'list') {
			const panes = await list()
			const dirs = await cwd(panes)
			return panes.map(({target,pid,...p})=>({...p,cwd:dirs.get(pid) || os.homedir()}))
		}
		const resolve = async () => {
			const panes = action === 'screen' ? await list() : await scan()
			const found = panes.find(p=>p.id === id && p.terminalId === terminalId)
			if (!found) throw changed()
			return found.target
		}
		const target = await resolve()
		const send = async (method, fields, address = target) => {
			const result = await request(method, {...address, ...fields})
			if (result.surface_id !== address.surface_id) throw changed()
			return result
		}
		if (action === 'screen') {
			const result = await send('surface.read_text', value === 'history' ? {scrollback:true,lines:400} : {})
			return result.text.slice(-250000)
		}
		if (action === 'key' && typeof value === 'string') {
			if (Object.hasOwn(keys, value)) await send('surface.send_key',{key:keys[value]})
			else if (/^[1-9yn]$/.test(value)) await send('surface.send_text',{text:value})
			else throw new Error('Unsupported key.')
			return true
		}
		if (action !== 'send' || typeof value !== 'string' || !value.trim() || Buffer.byteLength(value)>65536 ||
			/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(value)) throw new Error('Unsupported cmux input.')
		await send('surface.send_text',{text:value,paste:true})
		await new Promise(resolve=>setTimeout(resolve,120))
		await send('surface.send_key',{key:'enter'},await resolve())
		return true
	}
}

async function serve() {
	process.umask(0o077)
	await fs.mkdir(dir,{recursive:true,mode:0o700})
	const stat = await fs.lstat(dir)
	if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error('Deck Link needs a private directory.')
	await rpc('system.ping',{})
	const handler = bridge()
	const server = net.createServer(socket => {
		socket.setTimeout(5500,()=>socket.destroy())
		readLine(socket, 400000).then(handler).then(
			result => socket.end(JSON.stringify({result})+'\n'),
			err => socket.end(JSON.stringify({error:err.message})+'\n'))
	})
	server.on('error',e=>{console.error(e.message);process.exit(1)})
	try {
		const reply = await call(link,{action:'ping'},800)
		if (reply.result) return
	} catch (e) {
		if (e.code === 'ECONNREFUSED') await fs.unlink(link)
		else if (e.code !== 'ENOENT') throw e
	}
	server.listen(link,()=>console.log('Deck Link is active. Keep this tab open to share local agent sessions with Whisperer Deck.'))
}
if (process.argv[1] && await fs.realpath(process.argv[1]).catch(()=>null) === fileURLToPath(import.meta.url)) serve().catch(e=>{console.error(e.message);process.exitCode=1})
