// Run only on the machine that owns the panes. Never return terminal text,
// hook payloads, pane titles, full paths, command arguments or error output.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const separator = '::WHISPERER::'
const fields = ['pane_id', 'pid', 'session_created', 'pane_current_command', 'pane_current_path', 'session_name']

function tmux(...args) {
	return execFileSync('tmux', args, { timeout: 1200, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
}

function hook(id, suffix, since) {
	for (const root of ['.claude-board', '.ai-whisperer']) {
		const file = path.join(os.homedir(), root, 'state', id.slice(1) + suffix + '.json')
		try {
			const stat = fs.lstatSync(file)
			if (!stat.isFile() || stat.mtimeMs < since || stat.size > 256 * 1024) continue
			const raw = fs.readFileSync(file, 'utf8')
			// The hook limits payload size. Large events can end mid-field.
			const field = (name) => raw.match(new RegExp('"' + name + '"\\s*:\\s*"([A-Za-z_]+)"'))?.[1]
			return {
				event: field('hook_event_name') || field('hookEventName') || field('event'),
				idle: field('notification_type') === 'idle_prompt',
				agent: field('agent_state')?.toLowerCase(),
				confirm: /"tool_confirmation_pending"\s*:\s*true/.test(raw),
			}
		} catch {}
	}
}

function classify(id, command, created) {
	if (/^-?(?:zsh|bash|fish|sh|dash|login)$/.test(command)) return ['shell', 'shell']
	if (/^codex(?:[-.].*)?$/.test(command)) {
		let tail = ''
		try { tail = tmux('capture-pane', '-p', '-J', '-t', id).trimEnd().split('\n').slice(-16).join('\n') } catch {}
		if (/trust all and continue|continue without trusting|press enter to (?:confirm|continue)|would you like to (?:run|make|allow)|do you trust|sign in with chatgpt|^\s*›\s*\d+\./im.test(tail)) return ['codex', 'needs-you']
		if (/esc to (?:interrupt|cancel)/i.test(tail)) return ['codex', 'working']
		return ['codex', /^\s*›/m.test(tail) ? 'done' : 'running']
	}
	// Hook files outlive the foreground process when a shell reuses a pane.
	const claude = /^(?:claude(?:$|[-.])|\d+\.\d+)/.test(command)
	const agy = claude ? undefined : hook(id, '.agy', created)
	const gemini = /^(agy|antigravity)$/i.test(command) || !!agy
	const event = hook(id, gemini ? '.agy-hook' : '', created)
	const harness = gemini ? 'agy' : event || claude ? 'claude' : 'shell'
	if (agy?.confirm || ['reviewing', 'authenticating', 'error'].includes(agy?.agent)) return [harness, 'needs-you']
	if (['working', 'tool_use', 'initializing'].includes(agy?.agent)) return [harness, 'working']
	if (agy?.agent === 'idle' || event?.idle || ['Stop', 'SessionStart'].includes(event?.event)) return [harness, 'done']
	if (event?.event === 'Notification') return [harness, 'needs-you']
	if (event?.event && event.event !== 'SessionEnd') return [harness, 'working']
	return [harness, 'running']
}

function probe() {
	let listing
	try {
		listing = tmux('list-panes', '-a', '-F', fields.map(key => '#{' + key + '}').join(separator))
	} catch (error) {
		if (/no server running|error connecting to .*No such file or directory/.test(error.stderr)) return []
		throw error
	}
	const sessions = []
	for (const line of listing.split('\n')) {
		const [id, pid, seconds, command, directory, session, extra] = line.split(separator)
		if (!session || extra !== undefined || !/^%\d+$/.test(id) || !/^\d+$/.test(seconds) || !/^\d+$/.test(pid)) continue
		const created = Number(seconds) * 1000
		const [harness, status] = classify(id, command, created)
		// Distinguish equal directory names without sending full paths to the Mac.
		const project = path.basename(directory)
		const projectID = createHash('sha256').update(directory).digest('hex').slice(0, 24)
		sessions.push({ id, pid: Number(pid), created, harness, status, project, projectID, session })
	}
	return sessions
}

try { process.stdout.write(JSON.stringify(probe())) } catch { process.exitCode = 1 }
