// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Aleksandar Balinda
// Antigravity (agy / Gemini) harness adapter helper for claude-board.
// Zero npm dependencies: Node 22+ built-ins only.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

const run = promisify(execFile)
const HOME = os.homedir()

export const AGY_BRAIN_ROOT = path.join(HOME, '.gemini', 'antigravity-cli', 'brain')
export const AGY_SETTINGS_FILE = path.join(HOME, '.gemini', 'antigravity-cli', 'settings.json')
export const AGY_MODES = new Set(['auto', 'default', 'accept-edits', 'plan'])
export const AGY_MODE_LIST = [
	{ id: 'auto', label: 'auto' },
	{ id: 'default', label: 'ask each time' },
	{ id: 'accept-edits', label: 'accept edits' },
	{ id: 'plan', label: 'plan' },
]

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
const EFFORT_SUFFIX_RE = /^(.*)-(low|medium|high|xhigh|max)$/i

const FALLBACK_AGY_MODELS = [
	{ id: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)' },
	{ id: 'gemini-4-neon-xhigh', displayName: 'Gemini 4 Neon (XHigh)' },
	{ id: 'gemini-4-neon-medium', displayName: 'Gemini 4 Neon (Medium)' },
	{ id: 'gemini-4-neon-low', displayName: 'Gemini 4 Neon (Low)' },
	{ id: 'gemini-4-carbon-high', displayName: 'Gemini 4 Carbon (High)' },
	{ id: 'gemini-4-carbon-medium', displayName: 'Gemini 4 Carbon (Medium)' },
	{ id: 'gemini-4-carbon-low', displayName: 'Gemini 4 Carbon (Low)' },
	{ id: 'gemini-4-hydrogen-high', displayName: 'Gemini 4 Hydrogen (High)' },
	{ id: 'gemini-4-hydrogen-xhigh', displayName: 'Gemini 4 Hydrogen (XHigh)' },
	{ id: 'gemini-4-hydrogen-medium', displayName: 'Gemini 4 Hydrogen (Medium)' },
	{ id: 'gemini-4-hydrogen-low', displayName: 'Gemini 4 Hydrogen (Low)' },
	{ id: 'gemini-pro-orchestrator-neon', displayName: 'Orchestrator (Neon)' },
	{ id: 'gemini-pro-orchestrator', displayName: 'Orchestrator (Carbon)' },
	{ id: 'gemini-pro-orchestrator-argon', displayName: 'Orchestrator (Argon)' },
	{ id: 'claude-opus-5-5-high', displayName: 'Claude Opus 5.5 (High)' },
	{ id: 'claude-opus-5-5-medium', displayName: 'Claude Opus 5.5 (Medium)' },
	{ id: 'claude-opus-5-5-low', displayName: 'Claude Opus 5.5 (Low)' },
	{ id: 'claude-sonnet-5-5-high', displayName: 'Claude Sonnet 5.5 (High)' },
	{ id: 'claude-sonnet-5-5-medium', displayName: 'Claude Sonnet 5.5 (Medium)' },
	{ id: 'claude-sonnet-5-5-low', displayName: 'Claude Sonnet 5.5 (Low)' },
]

const FAMILY_META = {
	'gemini-4-neon': { label: 'Neon', tier: 'DAILY', hint: 'Gemini 4 Neon · fast & capable.', quotaGroup: 'Gemini Models', rank: 1 },
	'gemini-4-carbon': { label: 'Carbon', tier: 'DEEP', hint: 'Gemini 4 Carbon · deep reasoning.', quotaGroup: 'Gemini Models', rank: 2 },
	'gemini-4-hydrogen': { label: 'Hydrogen', tier: 'LITE', hint: 'Gemini 4 Hydrogen · fast & light.', quotaGroup: 'Gemini Models', rank: 3 },
	'gemini-pro-orchestrator-neon': { label: 'Orch · Neon', tier: 'ORCH', hint: 'Multi-step planner + Neon executor.', quotaGroup: 'Gemini Models', rank: 4 },
	'gemini-pro-orchestrator': { label: 'Orch · Carbon', tier: 'ORCH', hint: 'Multi-step planner + Carbon executor.', quotaGroup: 'Gemini Models', rank: 5 },
	'gemini-pro-orchestrator-argon': { label: 'Orch · Argon', tier: 'ORCH', hint: 'Multi-step planner + Argon executor.', quotaGroup: 'Gemini Models', rank: 6 },
	'claude-opus-5-5': { label: 'Opus 5.5', tier: '3P', hint: 'Claude Opus via Antigravity.', quotaGroup: 'Claude and GPT models', rank: 7 },
	'claude-sonnet-5-5': { label: 'Sonnet 5.5', tier: '3P', hint: 'Claude Sonnet via Antigravity.', quotaGroup: 'Claude and GPT models', rank: 8 },
}

// ---------- CLI binary lookup (cached 60 s)

const binCache = new Map()

export async function findBinary(name) {
	const hit = binCache.get(name)
	if (hit && hit.at > Date.now() - 60_000) return hit.path
	const dirs = [
		...(process.env.PATH || '').split(path.delimiter).filter(Boolean),
		path.join(HOME, '.local', 'bin'),
		path.join(HOME, '.gemini', 'bin'),
		'/opt/homebrew/bin',
		'/usr/local/bin',
		'/usr/bin',
	]
	const seen = new Set()
	let found = null
	for (const dir of dirs) {
		if (seen.has(dir)) continue
		seen.add(dir)
		const candidate = path.join(dir, name)
		try {
			await fs.access(candidate, fsConstants.X_OK)
			found = candidate
			break
		} catch {}
	}
	binCache.set(name, { at: Date.now(), path: found })
	return found
}

// ---------- Model catalog & family grouping

function stripAnsi(text) {
	return String(text || '')
		.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
		.replace(/\x1b\][^\x07]*\x07/g, '')
}

export function parseAgyModelsOutput(stdout) {
	const clean = stripAnsi(stdout).replace(/\r/g, '\n')
	const models = []
	const seen = new Set()
	for (const rawLine of clean.split('\n')) {
		const line = rawLine.trim()
		if (!line) continue
		const m = /^([a-z0-9][a-z0-9._-]{2,})\s{2,}(.+)$/i.exec(line)
		if (!m) continue
		const id = m[1].trim()
		const displayName = m[2].trim()
		if (!id || seen.has(id)) continue
		seen.add(id)
		models.push({ id, displayName })
	}
	return models
}

function stripEffortParen(displayName) {
	return String(displayName || '').replace(/\s*\((?:Low|Medium|High|XHigh|Max)\)\s*$/i, '').trim()
}

export function buildAgyFamilies(rawModels) {
	const list = Array.isArray(rawModels) && rawModels.length ? rawModels : FALLBACK_AGY_MODELS
	const map = new Map()
	let order = 100

	for (const entry of list) {
		const id = entry.id
		const displayName = entry.displayName || id
		const m = EFFORT_SUFFIX_RE.exec(id)
		if (m) {
			const family = m[1].toLowerCase()
			const effort = m[2].toLowerCase()
			const meta = FAMILY_META[family]
			if (!map.has(family)) {
				const fullLabel = stripEffortParen(displayName) || family
				map.set(family, {
					family,
					label: meta?.label || fullLabel.replace(/^Gemini\s+\d+(?:\.\d+)?\s+/i, '').replace(/^Claude\s+/i, '') || fullLabel,
					fullLabel,
					tier: meta?.tier || (/^claude-/i.test(family) ? '3P' : 'MODEL'),
					hint: meta?.hint || fullLabel,
					quotaGroup: meta?.quotaGroup || (/^claude-|^gpt-/i.test(family) ? 'Claude and GPT models' : 'Gemini Models'),
					efforts: [],
					_rank: meta?.rank ?? order++,
				})
			}
			const fam = map.get(family)
			if (!fam.efforts.some((e) => e.effort === effort)) {
				fam.efforts.push({ effort, modelId: id, displayName })
			}
		} else {
			const family = id.toLowerCase()
			const meta = FAMILY_META[family]
			if (!map.has(family)) {
				map.set(family, {
					family,
					label: meta?.label || displayName,
					fullLabel: displayName,
					tier: meta?.tier || (/orchestrator/i.test(id) ? 'ORCH' : 'MODEL'),
					hint: meta?.hint || displayName,
					quotaGroup: meta?.quotaGroup || (/^claude-|^gpt-/i.test(id) ? 'Claude and GPT models' : 'Gemini Models'),
					fixedModelId: id,
					efforts: [],
					_rank: meta?.rank ?? order++,
				})
			}
		}
	}

	const families = [...map.values()]
		.sort((a, b) => a._rank - b._rank)
		.map(({ _rank, ...fam }) => {
			fam.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a.effort) - EFFORT_ORDER.indexOf(b.effort))
			return fam
		})

	const byId = new Map()
	for (const fam of families) {
		if (fam.fixedModelId) {
			byId.set(fam.fixedModelId.toLowerCase(), {
				modelId: fam.fixedModelId,
				family: fam.family,
				label: fam.label,
				fullLabel: fam.fullLabel,
				effort: null,
				fixed: true,
			})
		} else {
			for (const e of fam.efforts) {
				byId.set(e.modelId.toLowerCase(), {
					modelId: e.modelId,
					family: fam.family,
					label: fam.label,
					fullLabel: e.displayName || fam.fullLabel,
					effort: e.effort,
					fixed: false,
				})
			}
		}
	}

	const presetCandidates = [
		['gemini-4-neon-high', 'Neon · high'],
		['gemini-4-neon-xhigh', 'Neon · xhigh'],
		['gemini-4-carbon-high', 'Carbon · high'],
		['gemini-4-hydrogen-medium', 'Hydrogen · med'],
	]
	const presets = []
	for (const [modelId, label] of presetCandidates) {
		const hit = byId.get(modelId)
		if (hit) presets.push({ modelId: hit.modelId, family: hit.family, effort: hit.effort, label })
	}

	return { families, presets, models: list }
}

export function resolveAgyModel(idOrDisplayName, catalog) {
	const raw = String(idOrDisplayName || '').trim()
	if (!raw) return null
	const lower = raw.toLowerCase()
	const families = catalog?.families || buildAgyFamilies(FALLBACK_AGY_MODELS).families

	for (const fam of families) {
		if (fam.fixedModelId) {
			if (fam.fixedModelId.toLowerCase() === lower || fam.fullLabel.toLowerCase() === lower || fam.label.toLowerCase() === lower) {
				return { modelId: fam.fixedModelId, family: fam.family, label: fam.label, effort: null, fixed: true }
			}
		} else {
			for (const e of fam.efforts) {
				if (e.modelId.toLowerCase() === lower || (e.displayName && e.displayName.toLowerCase() === lower)) {
					return { modelId: e.modelId, family: fam.family, label: fam.label, effort: e.effort, fixed: false }
				}
			}
		}
	}

	// Fallback heuristic for unknown model IDs or display names like "Gemini 4 Neon (High)"
	const idMatch = EFFORT_SUFFIX_RE.exec(raw)
	if (idMatch) {
		const famKey = idMatch[1].toLowerCase()
		const meta = FAMILY_META[famKey]
		return {
			modelId: raw,
			family: famKey,
			label: meta?.label || famKey.replace(/^gemini-\d+-/i, '').replace(/^claude-/i, ''),
			effort: idMatch[2].toLowerCase(),
			fixed: false,
		}
	}
	const parenMatch = /^(.+?)\s*\((low|medium|high|xhigh|max)\)\s*$/i.exec(raw)
	if (parenMatch) {
		const base = parenMatch[1].trim()
		const effort = parenMatch[2].toLowerCase()
		const matchedFam = families.find((f) => f.fullLabel.toLowerCase() === base.toLowerCase() || f.label.toLowerCase() === base.toLowerCase())
		if (matchedFam) {
			const eHit = matchedFam.efforts.find((e) => e.effort === effort)
			return {
				modelId: eHit?.modelId || `${matchedFam.family}-${effort}`,
				family: matchedFam.family,
				label: matchedFam.label,
				effort,
				fixed: false,
			}
		}
		return { modelId: raw, family: base.toLowerCase(), label: base.replace(/^Gemini\s+\d+\s+/i, ''), effort, fixed: false }
	}
	return { modelId: raw, family: lower, label: raw, effort: null, fixed: true }
}

async function readAgySettings() {
	try {
		return JSON.parse(await fs.readFile(AGY_SETTINGS_FILE, 'utf8'))
	} catch {
		return {}
	}
}

let catalogCache = { at: 0, ttl: 0, value: null, inFlight: null }

export async function getAgyCatalog() {
	const now = Date.now()
	if (catalogCache.value && now - catalogCache.at < catalogCache.ttl) {
		return catalogCache.value
	}
	if (!catalogCache.inFlight) {
		catalogCache.inFlight = (async () => {
			const agyBin = await findBinary('agy')
			let rawModels = FALLBACK_AGY_MODELS
			let fromCli = false
			if (agyBin) {
				try {
					const { stdout } = await run(agyBin, ['models'], { timeout: 6000, maxBuffer: 1024 * 1024 })
					const parsed = parseAgyModelsOutput(stdout)
					if (parsed.length) {
						rawModels = parsed
						fromCli = true
					}
				} catch {}
			}
			const { families, presets, models } = buildAgyFamilies(rawModels)
			const settings = await readAgySettings()
			const defResolved = resolveAgyModel(settings.model, { families }) || resolveAgyModel('gemini-4-neon-high', { families })
			const catalog = {
				families,
				presets,
				models,
				modes: AGY_MODE_LIST,
				defaultModel: defResolved
					? {
							modelId: defResolved.modelId,
							family: defResolved.family,
							label: defResolved.label,
							effort: defResolved.effort || 'default',
							displayName: settings.model || defResolved.label,
						}
					: { modelId: 'gemini-4-neon-high', family: 'gemini-4-neon', label: 'Neon', effort: 'high', displayName: 'Gemini 4 Neon (High)' },
			}
			catalogCache = { at: Date.now(), ttl: fromCli ? 10 * 60_000 : 60_000, value: catalog, inFlight: null }
			return catalog
		})().catch(() => {
			catalogCache.inFlight = null
			return null
		})
	}
	const result = await catalogCache.inFlight
	if (result) return result
	const { families, presets, models } = buildAgyFamilies(FALLBACK_AGY_MODELS)
	return {
		families,
		presets,
		models,
		modes: AGY_MODE_LIST,
		defaultModel: { modelId: 'gemini-4-neon-high', family: 'gemini-4-neon', label: 'Neon', effort: 'high', displayName: 'Gemini 4 Neon (High)' },
	}
}

// ---------- Live Quota / Usage (state files first, cached `agy usage --json` fallback)

function normalizeBucket(id, b = {}) {
	const rawFrac = b.remaining_fraction ?? b.remainingFraction
	const remainingFraction = typeof rawFrac === 'number' && Number.isFinite(rawFrac) ? Math.max(0, Math.min(1, rawFrac)) : null
	const window = b.window || (id.endsWith('-5h') ? '5h' : id.endsWith('-weekly') ? 'weekly' : '')
	const name = b.name || (window === '5h' ? 'Five Hour Limit Remaining' : window === 'weekly' ? 'Weekly Limit Remaining' : id)
	return {
		id,
		name,
		window,
		remainingFraction,
		resetTime: b.reset_time ?? b.resetTime ?? null,
		disabled: Boolean(b.disabled),
	}
}

export function normalizeQuotaPayload(rawQuota) {
	if (!rawQuota || typeof rawQuota !== 'object') return null
	if (Array.isArray(rawQuota.groups) && rawQuota.groups.length) {
		const groups = rawQuota.groups
			.filter((g) => g && Array.isArray(g.buckets))
			.map((g) => ({
				name: g.name || 'Models',
				buckets: g.buckets.map((b) => normalizeBucket(b.id || '', b)),
			}))
		return groups.length ? { groups, updatedAt: Date.now() } : null
	}
	// Flat map from agy-title.sh JSON: { "gemini-5h": {...}, "gemini-weekly": {...}, "3p-5h": {...}, "3p-weekly": {...} }
	const gemini = []
	const thirdParty = []
	const other = []
	for (const [id, b] of Object.entries(rawQuota)) {
		if (!b || typeof b !== 'object') continue
		const bucket = normalizeBucket(id, b)
		if (/^gemini/i.test(id)) gemini.push(bucket)
		else if (/^3p|^claude|^gpt/i.test(id)) thirdParty.push(bucket)
		else other.push(bucket)
	}
	const sortBuckets = (arr) => arr.sort((a, b) => (a.window === '5h' ? 0 : 1) - (b.window === '5h' ? 0 : 1))
	const groups = []
	if (gemini.length) groups.push({ name: 'Gemini Models', buckets: sortBuckets(gemini) })
	if (thirdParty.length) groups.push({ name: 'Claude and GPT models', buckets: sortBuckets(thirdParty) })
	if (other.length) groups.push({ name: 'Other Models', buckets: sortBuckets(other) })
	return groups.length ? { groups, updatedAt: Date.now() } : null
}

let usageCache = { at: 0, data: null, inFlight: null }

async function readRecentStateFileQuota(stateDir) {
	if (!stateDir) return null
	let entries
	try {
		entries = await fs.readdir(stateDir)
	} catch {
		return null
	}
	const cutoff = Date.now() - 5 * 60_000
	let newest = null
	for (const name of entries) {
		if (!name.endsWith('.agy.json')) continue
		const file = path.join(stateDir, name)
		try {
			const stat = await fs.stat(file)
			if (stat.mtimeMs < cutoff) continue
			if (newest && stat.mtimeMs <= newest.at) continue
			const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
			const norm = normalizeQuotaPayload(parsed?.quota)
			if (norm) newest = { at: stat.mtimeMs, data: { ...norm, updatedAt: stat.mtimeMs, source: 'state' } }
		} catch {}
	}
	return newest?.data || null
}

function triggerCliUsageRefresh() {
	if (usageCache.inFlight) return usageCache.inFlight
	usageCache.inFlight = (async () => {
		const agyBin = await findBinary('agy')
		if (!agyBin) return null
		try {
			const { stdout } = await run(agyBin, ['usage', '--json'], { timeout: 6000, maxBuffer: 1024 * 1024 })
			const parsed = JSON.parse(stdout)
			const groupsRaw = parsed?.command?.data || parsed?.data || parsed
			const norm = normalizeQuotaPayload(groupsRaw)
			if (norm) {
				usageCache = { at: Date.now(), data: { ...norm, source: 'cli' }, inFlight: null }
				return usageCache.data
			}
		} catch {}
		usageCache.at = Date.now() - 90_000 // retry after 30s on failure
		usageCache.inFlight = null
		return usageCache.data
	})()
	return usageCache.inFlight
}

export async function getAgyUsage({ stateDir, force = false, awaitFetch = false } = {}) {
	if (!force) {
		const fromState = await readRecentStateFileQuota(stateDir)
		if (fromState) {
			usageCache = { at: Date.now(), data: fromState, inFlight: usageCache.inFlight }
			return fromState
		}
		if (usageCache.data && Date.now() - usageCache.at < 2 * 60_000) {
			return usageCache.data
		}
	}
	const p = triggerCliUsageRefresh()
	if (awaitFetch) return (await p) || usageCache.data
	// If we already have cached data, return it immediately while refreshing in background.
	if (usageCache.data) return usageCache.data
	// Cold cache: wait briefly (up to 2.5s) so fast CLIs populate immediately without blocking slow networks.
	await Promise.race([p, new Promise((resolve) => setTimeout(resolve, 2500))])
	return usageCache.data
}

// ---------- Pane state, status, & prompt parsing

export function safeJson(raw) {
	if (!raw) return null
	try {
		return JSON.parse(raw)
	} catch {
		return null
	}
}

export function isAgyPane(pane, agyState, agyHook, launchedEntry) {
	if (agyState || agyHook) return true
	if (launchedEntry?.harness === 'agy') return true
	if (pane.command === 'agy' || /(?:^|\/)agy$/i.test(pane.command || '')) return true
	if (/^(?:[^\p{L}\p{N}]*\s*)?(?:agy\b|Antigravity\b)/iu.test(pane.title || '')) return true
	return false
}

function unquoteArg(v) {
	if (typeof v !== 'string') return v
	const s = v.trim()
	if (s.startsWith('"') && s.endsWith('"')) {
		try {
			return JSON.parse(s)
		} catch {}
	}
	return s
}

function homePath(file) {
	return file?.startsWith(HOME) ? `~${file.slice(HOME.length)}` : file
}

export function agyToolSummary(name, rawArgs = {}) {
	const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
	const first = (text) => String(text || '').split('\n')[0].slice(0, 160)
	const pick = (...keys) => {
		for (const k of keys) {
			if (args[k] !== undefined && args[k] !== null && args[k] !== '') return unquoteArg(args[k])
		}
		return null
	}
	if (name === 'run_command') return first(pick('CommandLine', 'command', 'toolSummary'))
	const filePath = pick('Path', 'file_path', 'path', 'TargetFile')
	if (filePath && typeof filePath === 'string') return homePath(filePath)
	const summary = pick('toolSummary', 'query', 'Description', 'description', 'Prompt', 'url', 'Url', 'Pattern', 'pattern')
	if (summary && typeof summary === 'string') return first(summary)
	const anyStr = Object.values(args)
		.map(unquoteArg)
		.find((v) => typeof v === 'string' && v.trim())
	return first(anyStr || '')
}

function agyEditDiffPreview(rawArgs = {}) {
	const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
	let oldStr = unquoteArg(args.Target)
	let newStr = unquoteArg(args.Replacement)
	if (typeof oldStr !== 'string' && typeof newStr !== 'string' && Array.isArray(args.Edits) && args.Edits.length) {
		oldStr = unquoteArg(args.Edits[0]?.Target)
		newStr = unquoteArg(args.Edits[0]?.Replacement)
	}
	if (typeof oldStr !== 'string' && typeof newStr !== 'string') return null
	const oldLines = String(oldStr || '').split('\n').slice(0, 12).map((l) => `- ${l}`)
	const newLines = String(newStr || '').split('\n').slice(0, 12).map((l) => `+ ${l}`)
	return [...oldLines, ...newLines].join('\n').slice(0, 1800)
}

function hookToolNote(agyHookData) {
	const tc = agyHookData?.toolCall || agyHookData?.tool_call
	const name = tc?.name || agyHookData?.tool_name || agyHookData?.toolName
	if (!name) return null
	const summary = agyToolSummary(name, tc?.args || tc?.input || agyHookData?.tool_input || {})
	return summary ? `${name}: ${summary}` : name
}

export function agyStatusOf(pane, agyStateFile, agyHookFile, launchedEntry) {
	const st = safeJson(agyStateFile?.raw)
	const hk = safeJson(agyHookFile?.raw)
	const agentState = String(st?.agent_state || '').toLowerCase()
	const toolNote = hookToolNote(hk)

	if (st) {
		if (st.tool_confirmation_pending === true || agentState === 'reviewing') {
			return { status: 'needs-you', note: toolNote ? `Confirm ${toolNote}` : 'Needs your confirmation' }
		}
		if (agentState === 'authenticating') {
			return { status: 'needs-you', note: 'Sign-in required — run agy login' }
		}
		if (agentState === 'error') {
			return { status: 'needs-you', note: st.error_message || 'Error — check session' }
		}
		if (agentState === 'working' || agentState === 'tool_use' || agentState === 'initializing') {
			const hookFresh = hk && agyHookFile && agyHookFile.at >= agyStateFile.at - 15_000
			const hookEvent = String(hk?.hook_event_name || hk?.event || hk?.hookEventName || '')
			const activeNote = hookFresh && hookEvent !== 'PostToolUse' && hookEvent !== 'Stop' && toolNote ? toolNote : 'Thinking'
			return { status: 'working', note: activeNote }
		}
		if (agentState === 'idle') {
			return { status: 'done', note: 'Waiting for your next prompt' }
		}
	}

	if (hk) {
		const ev = String(hk.hook_event_name || hk.event || hk.hookEventName || '')
		if (ev === 'Stop' || ev === 'SessionStart') return { status: 'done', note: ev === 'Stop' ? 'Finished its turn' : 'Ready' }
		if (ev === 'Notification') return { status: 'needs-you', note: hk.message || 'Needs your answer' }
		if (ev === 'PreToolUse' || ev === 'PreInvocation' || ev === 'PostToolUse') {
			return { status: 'working', note: toolNote || 'Thinking' }
		}
	}

	if (launchedEntry?.harness === 'agy') return { status: 'working', note: 'Starting Antigravity…' }
	return { status: 'running', note: pane.command || 'agy' }
}

export function agyModelStateSync(pane, agyStateData, t, catalog, launchedEntry, pendingSwitchEntry) {
	const fromStateId = agyStateData?.model?.id || agyStateData?.model?.display_name
	const fromTxId = t?.modelId
	const fromLaunch = launchedEntry?.model
	const rawModel = fromStateId || fromTxId || fromLaunch || catalog?.defaultModel?.modelId || 'gemini-4-neon-high'
	const resolved = resolveAgyModel(rawModel, catalog)
	const effort =
		(resolved?.fixed ? null : agyStateData?.model?.effort || resolved?.effort || launchedEntry?.effort || catalog?.defaultModel?.effort || 'default')
	return {
		model: resolved?.label || rawModel || 'Gemini',
		modelId: resolved?.modelId || rawModel || null,
		effort: effort || 'default',
		pendingSwitch: pendingSwitchEntry || null,
	}
}

// ---------- Transcript path & incremental JSONL parser

export function isAllowedAgyTranscriptPath(file) {
	if (!file) return false
	const resolved = path.resolve(file)
	return resolved.startsWith(`${AGY_BRAIN_ROOT}${path.sep}`) && resolved.endsWith(`${path.sep}transcript.jsonl`)
}

export function resolveAgyTranscriptPath(agyStateData, agyHookData) {
	const direct = agyStateData?.transcript_path || agyHookData?.transcript_path
	if (direct && isAllowedAgyTranscriptPath(direct)) return path.resolve(direct)
	const cid = agyStateData?.conversation_id || agyStateData?.session_id || agyHookData?.conversation_id || agyHookData?.sessionId
	if (cid && /^[a-z0-9-]+$/i.test(String(cid))) {
		const candidate = path.join(AGY_BRAIN_ROOT, String(cid), '.system_generated', 'logs', 'transcript.jsonl')
		if (isAllowedAgyTranscriptPath(candidate)) return candidate
	}
	return null
}

function cleanUserInput(content) {
	const raw = String(content || '')
	const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(raw)
	if (reqMatch) return reqMatch[1].trim()
	return raw
		.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
		.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
		.replace(/<\/?USER_REQUEST>/g, '')
		.trim()
}

function stripTimestamps(content) {
	return String(content || '')
		.replace(/^(?:Created At|Completed At):[^\n]*\n?/gim, '')
		.trim()
}

function clipResultText(text) {
	const lines = String(text || '').split('\n')
	const sliced = lines.slice(0, 40).join('\n')
	return sliced.length > 4000 ? `${sliced.slice(0, 3985)}\n… (truncated)` : lines.length > 40 ? `${sliced}\n… (+${lines.length - 40} lines)` : sliced
}

export function addAgyRecord(t, line, maxItems = 600) {
	if (!line || !line.includes('"type"')) return
	let d
	try {
		d = JSON.parse(line)
	} catch {
		return
	}
	if (!t.pendingTools) t.pendingTools = []
	const at = Date.parse(d.created_at) || null
	const push = (item) => {
		t.items.push({ n: t.seq++, at, ...item })
		if (t.items.length > maxItems) t.items.splice(0, t.items.length - maxItems)
	}

	if (d.type === 'USER_INPUT') {
		if (d.source && d.source !== 'USER_EXPLICIT') return
		const text = cleanUserInput(d.content)
		if (text) push({ kind: 'user', text })
		return
	}

	if (d.type === 'SYSTEM_MESSAGE') {
		if (/compacted/i.test(String(d.content || ''))) {
			push({ kind: 'note', text: 'Conversation compacted' })
		}
		return
	}

	if (d.type === 'PLANNER_RESPONSE') {
		if (d.model) {
			t.modelId = d.model
			const resolved = resolveAgyModel(d.model)
			if (resolved) {
				t.model = resolved.label
				if (resolved.effort) t.effort = resolved.effort
			}
		}
		if (typeof d.content === 'string' && d.content.trim()) {
			push({ kind: 'assistant', text: d.content.trim() })
		}
		for (const tc of d.tool_calls || []) {
			if (!tc?.name) continue
			const diff = tc.name === 'edit_file' ? agyEditDiffPreview(tc.args) : null
			const item = {
				kind: 'tool',
				name: tc.name,
				summary: agyToolSummary(tc.name, tc.args),
				...(diff ? { diff } : {}),
				status: 'running',
			}
			push(item)
			t.pendingTools.push(t.items[t.items.length - 1])
		}
		return
	}

	if (d.type === 'GENERIC' && d.source === 'MODEL') {
		const tool = t.pendingTools.shift()
		if (!tool) return
		const body = stripTimestamps(d.content)
		const isError =
			String(d.status || '').toUpperCase() === 'ERROR' ||
			/Command exited with code [1-9]|^Error:/im.test(body)
		tool.status = isError ? 'error' : 'ok'
		tool.result = clipResultText(body)
	}
}

// ---------- Prompt / approval parser for agy

export function parseAgyPrompt(screen, agyStateData, agyHookData, parseNumberedPrompt) {
	// If ask_question or numbered options are visible on screen, prefer numbered choice prompt.
	const numbered = parseNumberedPrompt ? parseNumberedPrompt(screen) : null
	if (numbered && numbered.options?.length) {
		return { kind: 'choice', ...numbered }
	}
	const pending = agyStateData?.tool_confirmation_pending === true || String(agyStateData?.agent_state || '').toLowerCase() === 'reviewing'
	if (!pending) return null

	const rawLines = String(screen || '')
		.split('\n')
		.map((l) => l.replace(/[│┃┌┐└┘├┤┬┴┼╭╮╰╯─━═]/g, ' ').replace(/\s+$/, '').trim())
		.filter(Boolean)
	const tail = rawLines.slice(-18).filter((l) => !/^(?:y\s*allow|n\s*reject|esc\s*cancel|press\s+y|ctx\s+\d+%)/i.test(l))

	const toolNote = hookToolNote(agyHookData)
	const qLine = [...tail].reverse().find((l) => /\?$|^(?:Allow|Approve|Confirm|Run|Execute|Edit|Write|Delete)\b/i.test(l))
	const question = qLine || (toolNote ? `Allow ${toolNote}?` : 'Confirm tool action?')
	const context = tail.filter((l) => l !== question).slice(-6)
	if (!context.length && toolNote && !question.includes(toolNote)) context.push(toolNote)

	const options = [
		{ key: 'y', label: 'Allow', style: 'primary' },
		{ key: 'n', label: 'Reject', style: 'danger' },
	]
	const fingerprint = crypto
		.createHash('sha1')
		.update(JSON.stringify(['confirm', question, context, options]))
		.digest('hex')
		.slice(0, 12)
	return { kind: 'confirm', question, context, options, fingerprint }
}
