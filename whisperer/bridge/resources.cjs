// One sample per open inspector, independent of session polling.
const os = require('node:os')
const fs = require('node:fs')
const stats = { load: os.loadavg()[0], memoryFree: os.freemem(), memoryTotal: os.totalmem(), uptime: os.uptime() }
try {
	const volume = fs.statfsSync(os.homedir())
	stats.diskFree = volume.bavail * volume.bsize
	stats.diskTotal = volume.blocks * volume.bsize
} catch {}
process.stdout.write(JSON.stringify(stats))
