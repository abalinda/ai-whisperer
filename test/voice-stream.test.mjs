// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import WebSocket from '../vendor/ws/index.js'
import { openVoiceSocket } from '../voice-stream.mjs'

async function endpoint(t) {
	const server = new WebSocket.Server({ host: '127.0.0.1', port: 0 })
	t.after(() => {
		for (const client of server.clients) client.terminate()
		server.close()
	})
	await once(server, 'listening')
	return { server, url: 'http://127.0.0.1:' + server.address().port }
}

async function exercise(t, mode) {
	const service = await endpoint(t)
	const board = await endpoint(t)
	const audio = Buffer.from([23, 1, 66, 2])
	const seen = []
	service.server.on('connection', (ws, req) => {
		assert.equal(req.headers.authorization, 'Bearer only-to-voiceio')
		assert.equal(req.url, '/ws/transcribe')
		ws.send(JSON.stringify({ type: 'ready', sample_rate: 16000, format: 'pcm_s16le', channels: 1 }))
		ws.on('message', (data, binary) => {
			if (binary) {
				seen.push(data)
				ws.send(JSON.stringify({ type: 'partial', text: 'testing' }))
			} else {
				assert.equal(data.toString(), '{"type":"stop"}')
				ws.send(JSON.stringify({ type: 'final', text: 'testing done', raw: 'excluded', cut_short: mode === 'cut' }))
			}
		})
	})
	board.server.on('connection', (ws) => openVoiceSocket(ws, async () => mode === 'offline' ? null : {
		url: service.url, token: 'only-to-voiceio',
	}))
	const client = new WebSocket(board.url.replace('http:', 'ws:'))
	const received = []
	client.on('message', (data) => {
		const event = JSON.parse(data)
		received.push(event)
		if (event.type === 'ready') client.send(mode === 'odd' ? audio.subarray(1) : audio)
		if (event.type === 'partial') client.send('{"type":"stop"}')
	})
	await once(client, 'close')
	assert.deepEqual(seen, ['odd', 'offline'].includes(mode) ? [] : [audio])
	return received
}

test('VoiceIO relays PCM, preview and final without leaking credentials or raw transcript', { timeout: 4000 }, async t => {
	assert.deepEqual(await exercise(t, 'normal'), [
		{ type: 'ready' }, { type: 'partial', text: 'testing' }, { type: 'final', text: 'testing done' },
	])
})
for (const mode of ['cut', 'odd', 'offline']) {
	test('VoiceIO requests buffered fallback if stream is ' + mode, { timeout: 4000 }, async t => {
		const events = await exercise(t, mode)
		assert.equal(events.at(-1).type, 'error')
		assert(!events.some(event => event.type === 'final'))
	})
}

test('Audio worklet resamples different microphone rates and flushes the final short frame', async () => {
	const source = await readFile(new URL('../public/voice-stream.js', import.meta.url), 'utf8')
	for (const sampleRate of [16000, 44100, 48000]) {
		const frames = []
		let worklet
		vm.runInNewContext(source, {
			sampleRate,
			AudioWorkletProcessor: class { port = { postMessage(data) { frames.push(data) } } },
			registerProcessor(_, Processor) { worklet = new Processor() },
		})
		worklet.process([[new Float32Array(sampleRate * 0.25).fill(0.5)]])
		worklet.port.onmessage()
		assert.equal(frames.pop(), 'stop')
		assert.deepEqual(frames.map(frame => frame.byteLength), [3200, 3200, 1600])
		assert.equal(new Int16Array(frames[0])[0], 16384)
	}
})
