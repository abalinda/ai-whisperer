// Normalize only the allowance data the native inspector can display.
// A fraction, an execution policy and a credit balance are independent.
const flag = value => typeof value === 'boolean' ? value : undefined
const label = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9 _./()+-]{0,63}$/.test(value) ? value : undefined
const amount = value => typeof value === 'string' && /^\d{1,16}(?:\.\d{1,8})?$/.test(value) ? value : undefined
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined
const fraction = value => Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined
const remaining = value => Number.isFinite(value) ? fraction((100 - value) / 100) : undefined
const timestamp = seconds => Number.isFinite(seconds) && seconds > 0 && seconds < 1e11 ? Math.floor(seconds * 1000) : undefined
const stamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)
	? timestamp(Date.parse(value) / 1000) : timestamp(value)
export const unavailable = reason => ({ groups: [], reason })

export function codexLimits(result) {
	const limits = Object.entries(result?.rateLimitsByLimitId ?? {})
	const fallback = result?.rateLimits
	if (fallback && !limits.some(([key, item]) => key === (fallback.limitId || 'codex') ||
		(fallback.limitId && item?.limitId === fallback.limitId))) limits.unshift(['codex', fallback])
	const groups = []
	for (const [key, limit] of limits.slice(0, 32)) {
		if (!limit || typeof limit !== 'object') continue
		const buckets = []
		for (const id of ['primary', 'secondary']) {
			const win = limit[id]
			if (!win || typeof win !== 'object') continue
			buckets.push({ id, minutes: count(win.windowDurationMins) || undefined,
				remainingFraction: remaining(win.usedPercent), resetAt: timestamp(win.resetsAt), disabled: flag(win.disabled) })
		}
		const spend = limit.individualLimit
		const cap = spend?.limit === 'unlimited' ? undefined : amount(spend?.limit)
		const name = label(limit.limitName) || label(limit.limitId) || label(key)
		const controls = {
			spendControlReached: flag(limit.spendControlReached),
			unlimitedSpend: spend?.limit === 'unlimited' || (cap ? false : undefined),
			spendRemaining: cap && Number.isFinite(spend.remainingPercent) ? fraction(spend.remainingPercent / 100) : undefined,
			spendResetAt: cap ? timestamp(spend.resetsAt) : undefined,
			hasCredits: flag(limit.credits?.hasCredits), unlimitedCredits: flag(limit.credits?.unlimited),
			creditBalance: amount(limit.credits?.balance),
			reached: label(limit.rateLimitReachedType),
		}
		if (buckets.length || Object.values(controls).some(v => v !== undefined)) {
			groups.push({ name: name === 'codex' ? undefined : name, buckets, ...controls })
		}
	}
	return { groups, ordinaryUsageAllowed: flag(result?.ordinaryUsageAllowed),
		resetCredits: count(result?.rateLimitResetCredits?.availableCount), reason: groups.length ? undefined : 'empty' }
}

export function claudeLimits(screen) {
	const lines = screen.split('\n').map(line => line.trim())
	const buckets = []
	for (let i = 0; i < lines.length && buckets.length < 16; i++) {
		const heading = lines[i].split(/\s+·\s+/, 1)[0].match(/^Current (session|week|month)(?: \(([A-Za-z0-9 .+-]{1,32})\))?$/i)
		if (!heading) continue
		const line = lines[i + 1] ?? ''
		const row = line.match(/(?:^|[^\d.\-])(\d+(?:\.\d+)?)%\s*(used|left|remaining)\b/i)
		const disabled = /\bdisabled\b/i.test(line)
		if (!row && !disabled) continue
		const left = row && (row[2].toLowerCase() === 'used' ? remaining(Number(row[1])) : fraction(Number(row[1]) / 100))
		const resetLabel = lines[i + 2]?.match(/^Resets? ([A-Za-z0-9,:./_+() -]{1,72})(?: ·.*)?$/i)?.[1]
		buckets.push({ id: heading[1].toLowerCase(), name: label(heading[2]), disabled,
			remainingFraction: left ?? undefined, resetLabel })
	}
	if (buckets.length) return { groups: [{ buckets }] }
	if (/trust this folder|Is this a project you created/i.test(screen)) return unavailable('trust')
	if (/not logged in|please run \/login|sign in to Claude/i.test(screen)) return unavailable('login')
	return null
}

export function statusLimits(data) {
	const buckets = []
	for (const [id, minutes] of [['five_hour', 300], ['seven_day', 10080]]) {
		const value = data?.rate_limits?.[id]
		const remainingFraction = remaining(value?.used_percentage)
		if (remainingFraction === undefined) continue
		buckets.push({ id, minutes, remainingFraction, resetAt: timestamp(value.resets_at) })
	}
	return { groups: buckets.length ? [{ buckets }] : [] }
}

export function agyLimits(payload) {
	const raw = payload?.command?.data ?? payload?.data ?? payload
	const groups = []
	if (!Array.isArray(raw?.groups)) return unavailable('empty')
	for (const group of raw.groups.slice(0, 32)) {
		if (!Array.isArray(group?.buckets)) continue
		const buckets = []
		for (const row of group.buckets.slice(0, 32)) {
			if (!row || typeof row !== 'object') continue
			const id = label(row.id)
			const window = row.window ?? (id?.endsWith('-5h') ? '5h' : id?.endsWith('-weekly') ? 'weekly' : '')
			const minutes = window === '5h' ? 300 : window === 'weekly' ? 10080 : undefined
			buckets.push({ id, minutes, name: minutes ? undefined : label(row.name),
				remainingFraction: fraction(row.remaining_fraction ?? row.remainingFraction),
				remainingCount: count(row.remaining_count ?? row.remainingCount ?? row.remaining),
				limitCount: count(row.limit_count ?? row.limitCount ?? row.limit ?? row.total),
				disabled: flag(row.disabled), resetAt: stamp(row.reset_time ?? row.resetTime) })
		}
		if (buckets.length) groups.push({ name: label(group.name), buckets })
	}
	return groups.length ? { groups } : unavailable('empty')
}
