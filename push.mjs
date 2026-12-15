// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// Web Push sender: RFC 8291 message encryption with the RFC 8188 aes128gcm coding, and RFC 8292 VAPID.
// Node built-ins only, like server.mjs. Keys and secrets are base64url strings, as PushSubscription.toJSON() gives them.
import crypto from 'node:crypto'

const RECORD_SIZE = 4096
// RFC 8291 section 4: a push service may refuse a body over 4096 octets; minus the 86-octet header, the 16-octet tag
// and the 1-octet delimiter, that leaves 3993 octets of plaintext.
const MAX_PLAINTEXT = 3993
const MAX_EXP_AHEAD = 12 * 3600

const b64u = (buf) => Buffer.from(buf).toString('base64url')
const fromB64u = (str) => Buffer.from(str, 'base64url')
const hkdf = (ikm, salt, info, length) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length))

// JWK export pads d, x and y to 32 bytes; ECDH.getPrivateKey() drops leading zero bytes.
export function generateVapidKeys() {
	const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
	const { d, x, y } = privateKey.export({ format: 'jwk' })
	return { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(x), fromB64u(y)])), privateKey: d }
}

// payload: a string or a Buffer. opts.salt (16 bytes) and opts.senderPrivateKey (d) are for fixed test vectors only.
export function encryptPayload(payload, { p256dh, auth }, opts = {}) {
	const plaintext = Buffer.from(payload)
	if (plaintext.length > MAX_PLAINTEXT) throw new RangeError(`push payload is ${plaintext.length} bytes, max ${MAX_PLAINTEXT}`)
	const uaPublic = fromB64u(p256dh)
	const salt = opts.salt ? fromB64u(opts.salt) : crypto.randomBytes(16)
	const sender = crypto.createECDH('prime256v1')
	if (opts.senderPrivateKey) sender.setPrivateKey(fromB64u(opts.senderPrivateKey))
	else sender.generateKeys()
	const asPublic = sender.getPublicKey()

	// RFC 8291 section 3.4: the IKM binds the auth secret and both public keys; RFC 8188 then derives CEK and nonce from it.
	const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic])
	const ikm = hkdf(sender.computeSecret(uaPublic), fromB64u(auth), keyInfo, 32)
	const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
	const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)

	const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce)
	// 0x02 marks the last record; this message is one record with no extra padding.
	const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
	const rs = Buffer.alloc(4)
	rs.writeUInt32BE(RECORD_SIZE)
	return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext])
}

// expSeconds is the JWT exp claim in Unix seconds. RFC 8292 section 2 allows up to 24 h ahead; this module caps it at 12 h.
export function vapidHeaders(endpoint, { publicKey, privateKey }, subject, expSeconds = Math.floor(Date.now() / 1000) + MAX_EXP_AHEAD - 60) {
	if (!/^(mailto:|https:)/.test(subject ?? '')) throw new TypeError('VAPID subject must be a mailto: or https: URL')
	if (expSeconds > Math.floor(Date.now() / 1000) + MAX_EXP_AHEAD) throw new RangeError('VAPID exp must be at most 12 h ahead')
	const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
	const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: expSeconds, sub: subject }))
	const pub = fromB64u(publicKey)
	const key = crypto.createPrivateKey({
		format: 'jwk',
		key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
	})
	// JWS (RFC 7518 section 3.4) wants the raw 64-byte r|s signature, not DER.
	const signature = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' })
	return { Authorization: `vapid t=${header}.${claims}.${b64u(signature)}, k=${publicKey}` }
}

// Returns the push service's answer instead of throwing on an HTTP error: on 404 or 410 the caller drops the subscription.
// A network error or the 10 s timeout still throws.
export async function sendPush(subscription, payload, vapid, { subject, ttl = 3600, urgency = 'high', topic } = {}) {
	const headers = {
		TTL: String(ttl),
		'Content-Encoding': 'aes128gcm',
		'Content-Type': 'application/octet-stream',
		Urgency: urgency,
		...vapidHeaders(subscription.endpoint, vapid, subject),
	}
	if (topic) headers.Topic = topic
	const res = await fetch(subscription.endpoint, {
		method: 'POST',
		headers,
		body: encryptPayload(payload, subscription.keys),
		signal: AbortSignal.timeout(10_000),
	})
	return { status: res.status, body: await res.text() }
}
