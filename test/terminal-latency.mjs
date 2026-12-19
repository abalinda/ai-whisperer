// SPDX-License-Identifier: MIT
// node test/terminal-latency.mjs [ssh HOST | boat SANDBOX_ID]
// A temporary private terminal, never a pane from a running Deck server.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { realpathSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from '../vendor/ws/index.js'
import { installSockets, openTerminal } from '../terminal.mjs'

const [mode, target] = process.argv.slice(2)
const deadline = setTimeout(() => { throw Error('Latency probe timed out') }, 120000)
deadline.unref()
const listen = async server => {
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	return server.address().port
}

async function measure(port, hello, count) {
	const origin = 'http://127.0.0.1:' + port
	const socket = new WebSocket('ws://127.0.0.1:' + port + '/api/terminal', { origin, perMessageDeflate: false })
	const ready = new Promise((resolve, reject) => {
		socket.on('error', reject)
		socket.on('open', () => socket.send(JSON.stringify(hello)))
		socket.on('message', (_, binary) => { if (binary) resolve() })
		socket.on('close', code => reject(Error('WebSocket closed ' + code)))
	})
	await ready
	await sleep(60)
	const echo = [], ping = [], bursts = []
	const summary = values => {
		values.sort((a,b) => a-b)
		const percentile = p => Number(values[Math.ceil(p * values.length) - 1].toFixed(3))
		return { n: values.length, p50: percentile(.5), p95: percentile(.95) }
	}
	async function sample(length) {
		let received = 0
		const byte = Buffer.from('x')
		const done = new Promise(resolve => {
			function match(data, binary) {
				if (!binary) return
				for (const value of data) if (value === 120) received++
				if (received === length) {
					socket.off('message', match)
					resolve()
				}
			}
			socket.on('message', match)
		})
		const start = performance.now()
		for (let i = 0; i < length; i++) socket.send(byte)
		await done
		return performance.now() - start
	}
	try {
		for (let i = 0; i < 3; i++) await sample(1)
		for (let i = 0; i < count; i++) {
			const pong = once(socket, 'pong')
			const start = performance.now()
			socket.ping()
			await pong
			ping.push(performance.now() - start)
			echo.push(await sample(1))
		}
		for (let i = 0; i < Math.min(30, count); i++) bursts.push(await sample(32))
		return { ping: summary(ping), echo: summary(echo), burst32: summary(bursts) }
	} finally {
		socket.close()
	}
}

async function serve() {
	const tmp = process.env.HOME
	if (!/^\/tmp\/deck-bench\.\w+$/.test(tmp) || process.cwd() !== realpathSync(tmp)) throw Error('Run from a private scratch directory')
	delete process.env.TMUX
	const binary = execFileSync('sh', ['-c','command -v tmux'], {encoding:'utf8'}).trim()
	const args = ['-S', tmp + '/socket', '-f', '/dev/null']
	const tmux = (...cmd) => execFileSync(binary, [...args, ...cmd], {encoding:'utf8'}).trim()
	writeFileSync('tmux', '#!/bin/sh\nexec "' + binary + '" -S "' + tmp + '/socket" -f /dev/null "$@"\n', {mode:0o700})
	process.env.PATH = tmp + ':' + process.env.PATH
	process.env.SHELL = '/bin/sh'
	process.on('exit', () => spawnSync(binary, [...args, 'kill-server']))
	for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.on(signal, () => process.exit(1))
	tmux('new-session','-d','-s','bench','-x','180','-y','34','stty raw -echo && exec cat')
	const [serverPid,sessionId,created,windowId] = tmux('display-message','-p','-t','%0','#{pid} #{session_id} #{session_created} #{window_id}').split(' ')
	const pane = {serverPid,sessionId,created:Number(created)*1000,windowId,session:'bench',terminalId:'bench'}
	const hello = {pane:'%0',session:pane.session,terminalId:pane.terminalId,created:pane.created,cols:180,rows:34,token:randomBytes(24).toString('hex')}
	const server = http.createServer()
	installSockets(server, {
		isAllowedOrigin: o => /^http:\/\/127\.0\.0\.1:\d+$/.test(o),
		isAuthed: async req => req.headers.authorization === 'Bearer ' + hello.token,
		terminal: (ws,h) => openTerminal(ws,h,async id => id === '%0' ? pane : null),
	})
	const port = await listen(server)
	const local = await measure(port, hello, 150)
	const result = { version: tmux('-V'), node: process.version, local }
	if (!target) { console.log(JSON.stringify(result)); return }
	const tunnel = net.connect(port,'127.0.0.1')
	await once(tunnel,'connect')
	tunnel.setNoDelay()
	process.stdout.write(JSON.stringify({result,hello}) + '\n')
	process.stdin.pipe(tunnel).pipe(process.stdout)
	await once(tunnel,'close')
}

async function run() {
	const remote = mode === 'ssh' || mode === 'boat'
	if (mode && (!remote || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(target || ''))) throw Error('Expected ssh HOST or boat SANDBOX_ID')
	const payload = execFileSync('tar', ['--format=ustar', '-czf', '-', 'test/terminal-latency.mjs', 'terminal.mjs', 'vendor/ws'], {
		cwd: new URL('../', import.meta.url),
		env: { ...process.env, COPYFILE_DISABLE: '1' },
	}).toString('base64')
	const setup = 'set -eu; umask 077; d=$(mktemp -d /tmp/deck-bench.XXXXXXXX); trap \'rm -rf "$d"\' EXIT; cd "$d"; ' +
		'printf %s ' + payload + ' | base64 -d | tar xzf -; HOME="$d" node test/terminal-latency.mjs --serve' + (remote ? ' tunnel' : '')
	const [exe,...args] = mode === 'ssh' ? ['ssh','-T','-o','BatchMode=yes',target,setup] :
		mode === 'boat' ? ['boat','ssh','--no-update',target,'--',setup] : ['sh','-c',setup]
	const child = spawn(exe,args,{stdio:['pipe','pipe','inherit']})
	const closed = once(child,'close')
	let bridge
	try {
		// The one-line handshake can span SSH packets. The remote bridge won't
		// send any WebSocket traffic until the local client has connected.
		let line = ''
		while (!line.endsWith('\n')) {
			const [buf] = await Promise.race([once(child.stdout,'data'), closed.then(()=>{throw Error('Host did not reply')})])
			line += buf.toString()
			if (line.length > 4096) throw Error('Invalid probe handshake')
		}
		let msg
		try { msg = JSON.parse(line) } catch { throw Error('Invalid probe handshake') }
		if (!remote) return console.log(msg)
		bridge = net.createServer(client => {
			bridge.close()
			client.setNoDelay()
			client.pipe(child.stdin)
			child.stdout.pipe(client)
		})
		const port = await listen(bridge)
		const viaSSH = await measure(port, msg.hello, 30)
		console.log({...msg.result,viaSSH})
	} finally {
		bridge?.close()
		child.stdin.end()
		await closed
	}
}

if (mode === '--serve') await serve().then(()=>process.exit(0))
else await run()
