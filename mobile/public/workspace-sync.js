// SPDX-License-Identifier: MIT
// The server and browser share the wire schema. No URLs, pane titles, shell
// commands, credentials, split layouts, drafts or chat contents leave this device.
const createWorkspaceSync = (() => {
	const key = /^[a-f0-9]{32}$/
	const id = /^[a-zA-Z0-9_-]{1,64}$/
	const version = /^\d{12}-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
	const exact = (object, fields) => object && typeof object === 'object' &&
		Object.keys(object).length === fields.length && fields.every(field => Object.hasOwn(object, field))

	function valid(snapshot) {
		if (!exact(snapshot, ['version', 'selected', 'spaces']) ||
			typeof snapshot.version !== 'string' || !version.test(snapshot.version) ||
			!Array.isArray(snapshot.spaces) || !snapshot.spaces.length || snapshot.spaces.length > 100) return false
		const spaces = new Set(), tabs = new Set()
		for (const space of snapshot.spaces) {
			if (!exact(space, ['id', 'name', 'active', 'tabs']) ||
				typeof space.id !== 'string' || !id.test(space.id) || spaces.has(space.id) ||
				typeof space.name !== 'string' || !space.name.trim() || space.name.length > 48 ||
				/[\x00-\x1f]/.test(space.name) || !Array.isArray(space.tabs)) return false
			spaces.add(space.id)
			for (const ref of space.tabs) {
				if (typeof ref !== 'string' || !key.test(ref) || tabs.has(ref) || tabs.size >= 2000) return false
				tabs.add(ref)
			}
			if (space.active !== null && !space.tabs.includes(space.active)) return false
		}
		return spaces.has(snapshot.selected)
	}

	const project = ({ spaces, selected }) => ({
		selected, spaces: spaces.map(({ id, name, tabs, active }) => ({ id, name, tabs: [...tabs], active: active || null })),
	})
	const same = (a, b) => a && b && JSON.stringify(project(a)) === JSON.stringify(project(b))
	const next = snapshot => {
		const counter = snapshot ? Number(snapshot.version.slice(0, 12)) + 1 : 1
		return String(counter).padStart(12, '0') + '-' + crypto.randomUUID()
	}

	function create({ desktop, onChange }) {
		let local, base, latest, editing = false, warned = false
		let lastCheck = 0, hosts = '', generation = 0, running, timer
		// This lookup stays on the desktop. It lets it keep an offline peer's
		// tabs in the next snapshot without disclosing its address to other peers.
		const cache = 'deck-workspace-keys-v1'
		const receipt = 'deck-workspace-replica-v1'
		const pending = 'deck-workspace-outbox-v1'
		let resumeFrom
		let known = new Map()
		try { known = new Map(JSON.parse(localStorage.getItem(cache))) } catch {}
		// Keep the last acknowledged desktop revision across restarts. A peer
		// that slept through a deletion must not bring it back on the next boot.
		let acknowledged
		try {
			const data = JSON.parse(localStorage.getItem(receipt))
			if (valid(data)) {
				acknowledged = data
				if (localStorage.getItem(pending) === data.version) resumeFrom = data.version
			}
		} catch {}

		function encode(view) {
			if (!view) return null
			const result = project(view)
			for (const space of result.spaces) {
				space.tabs = space.tabs.map(id => known.get(id))
				space.active = known.get(space.active) || null
				// Wait for any still-connecting machine instead of publishing a
				// partial workspace that would silently remove existing tabs.
				if (space.tabs.some(ref => !ref)) return null
			}
			return result
		}

		function read() {
			if (!latest || !S.authed) return null
			const byRef = new Map(allSessions().map(s => [s.workspaceKey, readingKey(s)]))
			const result = project(latest)
			for (const space of result.spaces) {
				space.tabs = space.tabs.map(ref => byRef.get(ref)).filter(Boolean)
				space.active = byRef.get(space.active) || null
			}
			return result
		}

		function save(view, { initial = false } = {}) {
			if (!desktop()) return
			const copy = project(view)
			if (same(local, copy)) return
			if (initial && resumeFrom) editing = true
			if (!initial && local) {
				editing = true
				// A relaunch can interrupt the debounce or a slow network write.
				// Retry only against the revision this device actually edited.
				if (acknowledged && same(encode(base), acknowledged)) {
					try { localStorage.setItem(pending, acknowledged.version) } catch {}
				}
			}
			local = copy
			if (initial || !base) base = local
			if (!initial) schedule()
		}

		function schedule() {
			clearTimeout(timer)
			timer = setTimeout(() => refresh(true), 180)
		}

		function remember() {
			if (!desktop() || !local) return
			const refs = new Map()
			for (const s of allSessions()) {
				if (typeof s.workspaceKey === 'string' && key.test(s.workspaceKey)) refs.set(readingKey(s), s.workspaceKey)
			}
			for (const space of [...local.spaces, ...base.spaces]) {
				for (const id of space.tabs) if (!refs.has(id) && known.has(id)) refs.set(id, known.get(id))
			}
			if (refs.size === known.size && [...refs].every(([id, ref]) => known.get(id) === ref)) return
			known = refs
			try { localStorage.setItem(cache, JSON.stringify([...known])) } catch {}
		}

		async function exchange(nodes, epoch) {
			const validHost = ({ node, url }) => epoch === generation && S.authed &&
				NodeManager.nodes.get(node.id) === node && node.url === url && node.status === 'online'
			const get = async node => {
				const url = node.url
				try {
					const { snapshot } = await api('workspaces', undefined, node.id)
					if (snapshot === null || valid(snapshot)) {
						const item = { node, url, snapshot }
						// Let a phone render a connected host without waiting for a
						// slow or sleeping Mac. Never regress on an older late reply.
						if (validHost(item) && !desktop() && snapshot && (!latest || snapshot.version > latest.version)) {
							latest = snapshot
							onChange()
						}
						return item
					}
				} catch {} // Offline or pre-upgrade board. Do not assume it is empty.
			}
			const results = (await Promise.all(nodes.map(get))).filter(item => item && validHost(item))
			if (!results.length || !desktop()) return
			remember()
			const view = local, candidate = encode(view)
			if (!candidate) return
			if (!latest && acknowledged && (resumeFrom || same(candidate, acknowledged) || same(encode(base), acknowledged))) latest = acknowledged
			for (const { snapshot } of results) {
				if (snapshot && (!latest || snapshot.version > latest.version)) latest = snapshot
			}
			const current = same(candidate, latest)
			// Bootstrap only on empty replicas. A stale desktop, a newly installed
			// app, or an older tab cannot undo someone else's rename or deletion.
			if (latest && !current && (!editing || (resumeFrom !== latest.version && !same(encode(base), latest)))) {
				if (editing && !warned) {
					warned = true
					toast('Another desktop changed the shared workspaces. Your changes remain on this device.')
				}
				return
			}
			if (!latest && !editing && candidate.spaces.length === 1 &&
				candidate.spaces[0].name === 'Main' && !candidate.spaces[0].tabs.length) return
			// Entire replacement snapshots include deletions. Lamport version plus
			// a random tie-breaker converges on reconnect without clock assumptions.
			const snapshot = current ? latest : { version: next(latest), ...candidate }
			if (!valid(snapshot)) return
			let accepted = current
			await Promise.all(results.map(async item => {
				if (!validHost(item) || item.snapshot?.version === snapshot.version) return
				try {
					const response = await api('workspaces', { base: item.snapshot?.version || null, snapshot }, item.node.id)
					if (!validHost(item) || !valid(response?.snapshot)) return
					if (response.snapshot.version === snapshot.version && same(response.snapshot, snapshot)) accepted = true
					if (!latest || response.snapshot.version > latest.version) latest = response.snapshot
				} catch {} // Retry a disconnected replica on the next refresh.
			}))
			if (epoch !== generation || !S.authed) return
			if (accepted && latest?.version === snapshot.version) {
				if (acknowledged?.version !== latest.version) {
					acknowledged = latest
					try { localStorage.setItem(receipt, JSON.stringify(latest)) } catch {}
				}
				base = view
				editing = local !== view
				resumeFrom = null
				try {
					if (editing) localStorage.setItem(pending, latest.version)
					else localStorage.removeItem(pending)
				} catch {}
				warned = false
			}
		}

		function refresh(force = false) {
			if (!S.authed || document.hidden) return
			if (running) {
				if (force) schedule()
				return running
			}
			const nodes = NodeManager.online()
			const group = JSON.stringify(nodes.map(n => [n.id, n.url]))
			if (!force && hosts === group && Date.now() - lastCheck < 10000) return
			hosts = group
			lastCheck = Date.now()
			if (!nodes.length) return
			const epoch = generation
			running = exchange(nodes, epoch).finally(() => {
				if (epoch === generation) running = null
			})
			return running
		}

		function reset() {
			generation++
			clearTimeout(timer)
			local = base = latest = acknowledged = running = resumeFrom = null
			hosts = ''
			editing = warned = false
			known.clear()
			try { localStorage.removeItem(cache); localStorage.removeItem(receipt); localStorage.removeItem(pending) } catch {}
		}

		return { refresh, read, save, reset }
	}
	return Object.assign(create, { valid })
})()

if (typeof module !== 'undefined') module.exports = createWorkspaceSync
