// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// Service worker for ai-whisperer: shows push notifications and answers from them. No caching:
// the board is live data, and a stale copy would show wrong session states.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
	const data = event.data ? event.data.json() : {}
	const actions = []
	if (data.answer && data.nodeId === 'primary') actions.push({ action: 'answer', title: data.answer.label || 'Yes' })
	if (data.pane) actions.push({ action: 'open', title: 'Open' })
	const shown = self.registration.showNotification(data.title || "AI Whisperer", {
		body: data.body || '',
		tag: data.tag || 'board',
		renotify: true,
		requireInteraction: data.kind === 'needs-you',
		icon: 'icon-192.png',
		badge: 'badge-96.png',
		data,
		actions,
	})
	const badge = 'setAppBadge' in navigator ? (data.badge ? navigator.setAppBadge(data.badge) : navigator.clearAppBadge()) : null
	event.waitUntil(Promise.all([shown, badge]).catch(() => {}))
})

async function answer(data) {
	if (data.nodeId !== 'primary') return open(data)
	const res = await fetch('api/answer', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-board': '1' },
		body: JSON.stringify({ pane: data.pane, key: data.answer.key, fingerprint: data.fingerprint }),
		signal: AbortSignal.timeout(8000),
	}).catch(() => null)
	if (res?.ok) return
	const error = res ? await res.json().catch(() => ({})) : {}
	await self.registration.showNotification(`${data.title || "AI Whisperer"}: not answered`, {
		body: error.error || 'Open the board to answer.',
		tag: data.tag,
		icon: 'icon-192.png',
		badge: 'badge-96.png',
		data: { ...data, answer: null },
		actions: [{ action: 'open', title: 'Open' }],
	})
}

async function open(data) {
	const url = new URL('./', self.registration.scope)
	const paneKey = data.nodeId && data.pane ? data.nodeId + ':' + data.pane : null
	if (paneKey) url.hash = 'p=' + encodeURIComponent(paneKey)
	const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
	for (const client of windows) {
		if (!client.url.startsWith(self.registration.scope)) continue
		await client.focus()
		client.postMessage({ open: data.pane, nodeId: data.nodeId })
		return
	}
	await self.clients.openWindow(url.href)
}

self.addEventListener('notificationclick', (event) => {
	const data = event.notification.data || {}
	event.notification.close()
	event.waitUntil(event.action === 'answer' && data.answer ? answer(data) : open(data))
})
