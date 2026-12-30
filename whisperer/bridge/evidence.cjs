// This file also runs on the destination inside the fixed, read-only probe.
// Only the opaque checkout ID, branch, revision and comparison key leave it.
function observe(directory) {
	const { createHash } = require('node:crypto')
	const { execFileSync } = require('node:child_process')
	const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 24)
	const projectID = digest(directory)
	const result = { projectID }
	const git = (...args) => execFileSync('git', ['--no-optional-locks', '--no-pager', '-C', directory, ...args],
		{ stdio: ['ignore', 'pipe', 'pipe'], timeout: 300, maxBuffer: 8192, encoding: 'utf8',
			env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' } }).trimEnd()
	try {
		const [root, revision] = git('rev-parse', '--show-toplevel', '--verify', 'HEAD').split('\n')
		if (!root || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) return result
		result.repositoryID = digest(root)
		result.revision = revision
		result.branch = git('rev-parse', '--abbrev-ref', 'HEAD')
	} catch (error) {
		// Missing Git or a timeout is not evidence of an unchanged repository.
		if (!/not a git repository/i.test(error.stderr ?? '')) return result
	}
	result.evidence = digest(JSON.stringify(result))
	return result
}

module.exports = observe
