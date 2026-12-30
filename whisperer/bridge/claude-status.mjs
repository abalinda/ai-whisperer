// Optional second consumer of status-line JSON. Produces no display output.
// The existing renderer and the user's Claude configuration stay untouched.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { directory } from './routes.mjs'
import { statusLimits } from './limits.mjs'

try {
	let input = ''
	process.stdin.setEncoding('utf8')
	for await (const chunk of process.stdin) {
		if (input.length + chunk.length > 1024 * 1024) throw new Error()
		input += chunk
	}
	const limits = statusLimits(JSON.parse(input))
	if (limits.groups.length) {
		const rate_limits = {}
		for (const row of limits.groups[0].buckets) {
			rate_limits[row.id] = { used_percentage: 100 * (1 - row.remainingFraction),
				resets_at: row.resetAt === undefined ? undefined : row.resetAt / 1000 }
		}
		const dir = directory(process.argv.includes('--review'))
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
		const stat = fs.lstatSync(dir)
		if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) throw new Error()
		const tmp = path.join(dir, '.' + randomUUID())
		try {
			fs.writeFileSync(tmp, JSON.stringify({ rate_limits }), { mode: 0o600, flag: 'wx' })
			fs.renameSync(tmp, path.join(dir, 'claude-limits.json'))
		} finally { fs.rmSync(tmp, { force: true }) }
	}
} catch { /* A missing reading must not disrupt the status line. */ }
