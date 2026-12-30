// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// Draw the app icons (a ">_" prompt) as PNG files in public/. Run on any Node 22+: node gen-icons.mjs
import { deflateSync, crc32 } from 'node:zlib'
import { writeFileSync } from 'node:fs'

function png(size, pixel) {
	const raw = Buffer.alloc((size * 4 + 1) * size)
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			// 4x4 supersampling for smooth edges.
			let r = 0, g = 0, b = 0, a = 0
			for (let sy = 0; sy < 4; sy++)
				for (let sx = 0; sx < 4; sx++) {
					const [pr, pg, pb, pa] = pixel((x + (sx + 0.5) / 4) / size, (y + (sy + 0.5) / 4) / size)
					r += pr * pa; g += pg * pa; b += pb * pa; a += pa
				}
			const o = y * (size * 4 + 1) + 1 + x * 4
			raw[o] = a ? r / a : 0; raw[o + 1] = a ? g / a : 0; raw[o + 2] = a ? b / a : 0; raw[o + 3] = (a / 16) * 255
		}
	const chunk = (type, data) => {
		const head = Buffer.alloc(8)
		head.writeUInt32BE(data.length)
		head.write(type, 4)
		const crc = Buffer.alloc(4)
		crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])))
		return Buffer.concat([head, data, crc])
	}
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
	return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function segmentDistance(px, py, ax, ay, bx, by) {
	const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
	return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)))
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
function glyph(x, y, { bg, chevron, underscore }) {
	const stroke = 0.04
	const inChevron = Math.min(segmentDistance(x, y, 0.3, 0.33, 0.47, 0.5), segmentDistance(x, y, 0.47, 0.5, 0.3, 0.67)) < stroke
	const inUnderscore = x > 0.53 && x < 0.73 && y > 0.6 && y < 0.68
	if (inChevron) return [...chevron, 1]
	if (inUnderscore) return [...underscore, 1]
	return bg ? [...bg, 1] : [0, 0, 0, 0]
}

const app = { bg: hex('#e8ece5'), chevron: hex('#1c211b'), underscore: hex('#b35c12') }
const badge = { bg: null, chevron: [255, 255, 255], underscore: [255, 255, 255] }
writeFileSync('public/icon-192.png', png(192, (x, y) => glyph(x, y, app)))
writeFileSync('public/icon-512.png', png(512, (x, y) => glyph(x, y, app)))
writeFileSync('public/badge-96.png', png(96, (x, y) => glyph(x, y, badge)))
console.log('icons written')
