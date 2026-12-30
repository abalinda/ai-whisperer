// SPDX-License-Identifier: MIT
// One asset runs in both the page and an AudioWorklet. Browsers without a
// worklet continue to use the full MediaRecorder clip.
if (typeof AudioWorkletProcessor !== 'undefined') {
	class VoicePCM extends AudioWorkletProcessor {
		constructor() {
			super()
			this.frame = new Int16Array(1600)
			this.offset = this.phase = this.sum = this.count = 0
			this.port.onmessage = () => {
				this.stopped = true
				if (this.offset) this.port.postMessage(this.frame.slice(0, this.offset).buffer)
				this.port.postMessage('stop')
			}
		}
		process(inputs) {
			if (this.stopped) return false
			for (const value of inputs[0][0] || []) {
				this.sum += value
				this.count++
				this.phase += 16000
				if (this.phase < sampleRate) continue
				this.phase -= sampleRate
				this.frame[this.offset++] = Math.max(-32768, Math.min(32767, Math.round(32768 * this.sum / this.count)))
				this.count = this.sum = 0
				if (this.offset === this.frame.length) {
					this.port.postMessage(this.frame.buffer, [this.frame.buffer])
					this.frame = new Int16Array(1600)
					this.offset = 0
				}
			}
			return true
		}
	}
	registerProcessor('voice-pcm', VoicePCM)
} else {
	const moduleURL = document.currentScript.src
	window.startVoiceStream = async (audio, source, url, token, partial) => {
		if (!audio.audioWorklet || audio.sampleRate < 16000) return null
		let processor, socket, timer, ready = false, stopped = false, ended = false
		let resolve
		const result = new Promise((r) => { resolve = r })
		const finish = (text = '') => {
			if (ended) return
			ended = true
			clearTimeout(timer)
			processor?.disconnect()
			socket?.close()
			resolve(text)
		}
		try {
			const loaded = audio.audioWorklet.addModule(moduleURL).then(() => true)
			if (!await Promise.race([loaded, new Promise(r => setTimeout(() => r(false), 450))])) return null
			processor = new AudioWorkletNode(audio, 'voice-pcm', { channelCount: 1, channelCountMode: 'explicit' })
			const queue = []
			const wsURL = new URL(url, location.href)
			wsURL.protocol = wsURL.protocol === 'https:' ? 'wss:' : 'ws:'
			socket = new WebSocket(wsURL)
			timer = setTimeout(() => finish(), 7000)
			const send = (frame) => {
				if (ended) return
				if (queue.length > 75 || socket.bufferedAmount > 256000) return finish()
				if (!ready) queue.push(frame)
				else if (socket.readyState === WebSocket.OPEN) socket.send(frame === 'stop' ? '{"type":"stop"}' : frame)
				else finish()
			}
			socket.onopen = () => socket.send(JSON.stringify({ token: token || undefined }))
			socket.onmessage = (event) => {
				let data
				try { data = JSON.parse(event.data) } catch { return finish() }
				if (data.type === 'ready' && !ready) {
					ready = true
					if (!stopped) clearTimeout(timer)
					for (const frame of queue.splice(0)) send(frame)
				} else if (data.type === 'partial' && !stopped) partial(data.text)
				else if (data.type === 'final' && stopped) finish(data.text)
				else if (data.type === 'error') finish()
			}
			socket.onerror = socket.onclose = processor.onprocessorerror = () => finish()
			processor.port.onmessage = ({ data }) => send(data)
			source.connect(processor)
			processor.connect(audio.destination) // Silent output keeps the processor scheduled.
			return {
				cancel: () => finish(),
				stop() {
					if (!ended && !stopped) {
						stopped = true
						clearTimeout(timer)
						timer = setTimeout(() => finish(), 10000)
						processor.port.postMessage('stop')
					}
					return result
				},
			}
		} catch {
			finish()
			return null
		}
	}
}
