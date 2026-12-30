// SPDX-License-Identifier: MIT
import { readFile } from 'node:fs/promises'
import workspaceSync from './public/workspace-sync.js'

// Serialize compare-and-swap with the atomic file replacement. The caller's
// base is the last version it actually read from THIS host, not its primary.
export function createWorkspaceStore(file, write) {
	let queue = Promise.resolve()
	async function read() {
		let data
		try { data = await readFile(file, 'utf8') }
		catch (error) {
			if (error.code === 'ENOENT') return null
			throw error
		}
		const snapshot = JSON.parse(data)
		if (!workspaceSync.valid(snapshot)) throw new Error('Invalid saved workspaces.')
		return snapshot
	}
	async function update({ base, snapshot }) {
		if (!workspaceSync.valid(snapshot)) throw Object.assign(new Error('Invalid workspace snapshot.'), { status: 400 })
		const current = await read()
		if (base !== (current?.version ?? null) || (current && snapshot.version <= current.version)) {
			return { accepted: false, snapshot: current }
		}
		await write(snapshot)
		return { accepted: true, snapshot }
	}
	return {
		read: async () => ({ snapshot: await read() }),
		save(body) {
			const result = queue.then(() => update(body))
			queue = result.catch(() => {})
			return result
		},
	}
}
