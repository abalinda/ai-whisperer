import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const directory = review => path.join(os.homedir(), '.config', review ? 'whisperer-review' : 'whisperer-cmux')
export const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
const source = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8')
export const evidenceCode = source('./evidence.cjs')
const probe = fileURLToPath(new URL('./probe.cjs', import.meta.url))
const remoteProbe = 'node -e ' + quote(evidenceCode + '\n' + source('./probe.cjs'))
const sample = fileURLToPath(new URL('./resources.cjs', import.meta.url))
const remoteSample = 'node -e ' + quote(source('./resources.cjs'))

// Keep this grammar and the digest in sync with WhispererRoute. Never send
// the target, command, CLI output or the address of another host to the UI.
export function machines(config = {}) {
	if (!config || typeof config !== 'object' || Array.isArray(config) ||
		Object.keys(config).some(k => !['boat', 'hetzner'].includes(k))) throw new Error('Invalid machines.json')
	const hosts = [{ node: 'mac', label: 'Mac', exe: process.execPath, args: [probe] }]
	if ('boat' in config) {
		if (typeof config.boat !== 'string' || !/^bx_[A-Za-z0-9_-]{1,64}$/.test(config.boat)) throw new Error('Invalid Boat box ID')
		hosts.push({ node: 'boat', label: 'boat.dev', target: config.boat })
	}
	if ('hetzner' in config) {
		if (typeof config.hetzner !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,126}$/.test(config.hetzner)) throw new Error('Invalid SSH alias')
		hosts.push({ node: 'hetzner', label: 'Hetzner', target: config.hetzner })
	}
	return hosts.map(host => host.node === 'mac' ? host : {
		...host, ...transport(host, remoteProbe),
		route: createHash('sha256').update(host.node + ':' + host.target).digest('hex').slice(0, 32),
	})
}

export function readTargets(dir) {
	try {
		const file = path.join(dir, 'machines.json')
		if (!fs.existsSync(file)) return machines()
		if (fs.statSync(file).size > 4096) throw new Error('Invalid configuration')
		return machines(JSON.parse(fs.readFileSync(file, 'utf8')))
	} catch {
		return [{ ...machines()[0], configurationInvalid: true }]
	}
}

export function transport(host, command, tty = false) {
	if (host.node === 'boat') {
		return { exe: 'boat', args: ['ssh', '--no-update', ...(tty ? ['-t'] : []), host.target, '--', command] }
	}
	if (host.node === 'hetzner') {
		return { exe: 'ssh', args: [tty ? '-tt' : '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5',
			'-o', 'ForwardAgent=no', host.target, command] }
	}
	throw new Error('Unknown remote')
}

export const resourceCommand = host => host.node === 'mac'
	? { exe: process.execPath, args: [sample] } : transport(host, remoteSample)
