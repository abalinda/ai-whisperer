// Run only on the machine that owns the panes. Never return terminal text,
// hook payloads, pane titles, full paths, command arguments or error output.
const describeCheckout = typeof observe === 'function' ? observe : require('./evidence.cjs')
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
			const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
			if (!raw || typeof raw !== 'object' || Date.now() - stat.mtimeMs > 12 * 60 * 60_000) continue
			return {
				event: raw.hook_event_name || raw.hookEventName || raw.event,
				idle: raw.notification_type === 'idle_prompt',
				agent: typeof raw.agent_state === 'string' ? raw.agent_state.toLowerCase() : undefined,
				confirm: raw.tool_confirmation_pending === true,
			}
		} catch {}
	}
}

function classify(id, command, created) {
	if (/^-?(?:zsh|bash|fish|sh|dash|login)$/.test(command)) return ['shell', 'shell']
	if (/^codex(?:[-.].*)?$/.test(command)) {
		const event = hook(id, '.codex', created)
		if (event?.event === 'PermissionRequest' || event?.confirm) return ['codex', 'needs-you']
		if (event?.event === 'Stop' || event?.idle) return ['codex', 'done']
		if (['UserPromptSubmit', 'PreToolUse', 'PostToolUse'].includes(event?.event)) return ['codex', 'working']
		let tail = []
		try { tail = tmux('capture-pane', '-p', '-J', '-t', id).trimEnd().split('\n').slice(-16).map(x => x.trim()).filter(Boolean) } catch {}
		// A transcript can quote an old prompt. Only a live, anchored footer is actionable.
		const active = tail.findLastIndex(line => /esc to (?:interrupt|cancel)/i.test(line))
		const request = tail.findLastIndex(line => /^(?:press enter to (?:confirm|continue)\b|›\s*\d+[.)]\s+|enter to (?:confirm|continue)\b)/i.test(line))
		const ready = tail.findLastIndex(line => /^›(?:\s*$|\s+[^\d])/.test(line))
		// Codex also draws its input placeholder directly under a live progress
		// line. Older transcript text or an intervening response isn't a footer.
		const progressAboveInput = active >= 0 && ready === active + 1 &&
			/^(?:[•◦]\s*)?working\s*\([^)]*esc to (?:interrupt|cancel)\s*\)$/i.test(tail[active])
		if (active > request && (active > ready || progressAboveInput)) return ['codex', 'working']
		if (ready >= 0 && ready > request) return ['codex', 'done']
		if (request >= 0 && request >= tail.length - 4) return ['codex', 'needs-you']
		if (tail.some(line => /trust all and continue|continue without trusting|press enter to (?:confirm|continue)|would you like to (?:run|make|allow)|do you trust|sign in with chatgpt/i.test(line))) return ['codex', 'check']
		return ['codex', 'running']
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
	if (event?.event === 'Notification' || event?.event === 'PermissionRequest') return [harness, 'needs-you']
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
	const checkouts = new Map()
	const deadline = Date.now() + 1600
	for (const line of listing.split('\n')) {
		const [id, pid, seconds, command, directory, session, extra] = line.split(separator)
		if (!session || extra !== undefined || !/^%\d+$/.test(id) || !/^\d+$/.test(seconds) || !/^\d+$/.test(pid)) continue
		const created = Number(seconds) * 1000
		const [harness, status] = classify(id, command, created)
		// Distinguish equal directory names without sending full paths to the Mac.
		const project = path.basename(directory)
		if (!checkouts.has(directory)) {
			// A slow checkout should not hold the whole machine hostage.
			const projectID = require('node:crypto').createHash('sha256').update(directory).digest('hex').slice(0, 24)
			checkouts.set(directory, Date.now() < deadline ? describeCheckout(directory) : { projectID })
		}
		sessions.push({ id, pid: Number(pid), created, harness, status, project, ...checkouts.get(directory), session })
	}
	return sessions
}

try { process.stdout.write(JSON.stringify(probe())) } catch (error) {
	process.exitCode = error.code === 'ENOENT' ? 127 : error.code === 'ETIMEDOUT' ? 124 : 1
}
