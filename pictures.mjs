// SPDX-License-Identifier: MIT
// Board pictures live only on the machine running the agent, outside its checkout.
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

const MAX_BYTES = 2 * 1024 * 1024
const DAY = 24 * 60 * 60 * 1000
const pngStart = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex')

function decode(data) {
	if (typeof data !== 'string' || data.length > 4 * Math.ceil(MAX_BYTES / 3) + 32) throw new Error('Picture too large (2 MB maximum).')
	const header = /^data:image\/(png|jpeg);base64,/.exec(data)
	if (!header) throw new Error('Expected a PNG or JPEG picture.')
	const encoded = data.slice(header[0].length)
	const bytes = Buffer.from(encoded, 'base64')
	const png = header[1] === 'png'
	const valid = png
		? bytes.length > 45 && bytes.subarray(0, 16).equals(pngStart) && bytes.subarray(-12).equals(pngEnd)
		: bytes.length > 32 && bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff && bytes.readUInt16BE(bytes.length - 2) === 0xffd9
	if (!valid || bytes.length > MAX_BYTES || bytes.toString('base64') !== encoded) throw new Error('Invalid PNG or JPEG picture.')
	return { bytes, ext: png ? 'png' : 'jpg' }
}

export async function withPictures(dir, pictures, text, send) {
	if (!Array.isArray(pictures) || !pictures.length || pictures.length > 4) throw new Error('Attach one to four pictures.')
	if (typeof text !== 'string' || /^\s*[!/]/.test(text)) throw new Error('Use a regular message with pictures, not a command.')
	const decoded = pictures.map(decode)
	await fs.mkdir(dir, { recursive: true, mode: 0o700 })
	const paths = []
	try {
		for (const { bytes, ext } of decoded) {
			const file = path.join(dir, randomBytes(16).toString('hex') + '.' + ext)
			const handle = await fs.open(file, 'wx', 0o600)
			paths.push(file)
			try {
				await handle.writeFile(bytes)
			} finally {
				await handle.close()
			}
		}
		const prompt = [text.trim(), 'Please inspect the attached pictures at these local paths:\n' + paths.join('\n')].filter(Boolean).join('\n\n')
		return await send(prompt, paths)
	} catch (error) {
		await Promise.allSettled(paths.map((file) => fs.unlink(file)))
		throw error
	}
}

export async function expirePictures(dir) {
	const cutoff = Date.now() - DAY
	const entries = await fs.readdir(dir).catch((error) => {
		if (error.code === 'ENOENT') return []
		throw error
	})
	for (const name of entries) {
		if (!/^[a-f0-9]{32}\.(?:jpg|png)$/.test(name)) continue
		const file = path.join(dir, name)
		const info = await fs.lstat(file)
		if (info.isFile() && info.mtimeMs < cutoff) await fs.unlink(file)
	}
}
