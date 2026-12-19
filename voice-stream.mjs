// SPDX-License-Identifier: MIT
// Authenticated Deck client -> configured VoiceIO service. Neither endpoint
// receives the other's credentials. PCM is mono signed LE at 16 kHz.
import WebSocket from './vendor/ws/index.js'

export function openVoiceSocket(client, getConfig) {
	let upstream, ready = false, stopping = false, done = false, bytes = 0
	const timeout = setTimeout(() => fail('VoiceIO did not answer.'), 6000)
	const limit = setTimeout(() => fail('Voice recording timed out.'), 90_000)
	const cleanup = () => {
		done = true
		clearTimeout(timeout)
		clearTimeout(limit)
		if (upstream && upstream.readyState !== WebSocket.CLOSED) upstream.terminate()
	}
	const fail = (error) => {
		if (done) return
		cleanup()
		if (client.readyState === WebSocket.OPEN) {
			client.send(JSON.stringify({ type: 'error', error }))
			client.close(1011)
		}
	}
	client.once('close', cleanup)
	client.on('error', cleanup)
	client.on('message', (chunk, binary) => {
		if (done) return
		if (!ready || stopping || upstream.readyState !== WebSocket.OPEN || upstream.bufferedAmount > 128_000)
			return fail('Voice stream interrupted.')
		if (binary) {
			bytes += chunk.length
			if (!chunk.length || chunk.length % 2 || bytes > 62 * 32_000) return fail('Invalid PCM audio.')
			upstream.send(chunk)
		} else {
			if (!bytes || chunk.toString() !== '{"type":"stop"}') return fail('Invalid voice command.')
			stopping = true
			upstream.send('{"type":"stop"}')
		}
	})
	Promise.resolve().then(getConfig).then((config) => {
		if (done) return
		if (!config) return fail('Streaming voice is not configured.')
		const url = new URL(config.url + '/ws/transcribe')
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
		upstream = new WebSocket(url, {
			headers: config.token ? { Authorization: 'Bearer ' + config.token } : {},
			followRedirects: false, perMessageDeflate: false, handshakeTimeout: 4000, maxPayload: 65536,
		})
		upstream.on('error', () => fail('VoiceIO unavailable.'))
		upstream.on('close', () => fail('VoiceIO closed early.'))
		upstream.on('message', (data, binary) => {
			if (done || client.readyState !== WebSocket.OPEN) return
			if (binary || client.bufferedAmount > 128_000) return fail('Invalid voice stream.')
			let msg
			try { msg = JSON.parse(data.toString()) } catch {}
			if (!ready && msg?.type === 'ready' && msg.sample_rate === 16000 && msg.format === 'pcm_s16le' && msg.channels === 1) {
				ready = true
				clearTimeout(timeout)
				client.send('{"type":"ready"}')
			} else if (ready && typeof msg?.text === 'string' && msg.type === 'partial') {
				client.send(JSON.stringify({ type: 'partial', text: msg.text }))
			} else if (stopping && msg?.type === 'final' && typeof msg.text === 'string' && !msg.cut_short) {
				client.send(JSON.stringify({ type: 'final', text: msg.text }))
				client.close(1000)
				done = true
				clearTimeout(limit)
				upstream.close()
			} else fail('VoiceIO could not complete the stream.')
		})
	}).catch(() => fail('VoiceIO unavailable.'))
}
