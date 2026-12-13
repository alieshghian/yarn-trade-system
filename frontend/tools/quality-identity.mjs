import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
}

export function qualityIdentity(root, observeFile) {
  const checkout = realpathSync(root)
  const commit = git(checkout, ['rev-parse', 'HEAD']).trim()
  const tracked = git(checkout, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'NuGet.Config', 'global.json', 'Directory.Build.*', 'Directory.Packages.props',
    'AGENTS.md', 'frontend/src', 'frontend/tests', 'frontend/tools', 'frontend/package.json',
    'frontend/package-lock.json', 'frontend/vite.config.ts', 'frontend/tsconfig*.json',
    'frontend/index.html', 'frontend/public', 'src', 'tests', 'scripts', '.github/workflows',
    'runapp1.bat', 'runapp2.bat',
  ]).split('\0').filter(Boolean)
  const source = createHash('sha256')
  for (const name of [...new Set(tracked)].sort()) {
    const file = join(checkout, name)
    const bytes = existsSync(file) ? readFileSync(file) : null
    const digest = bytes === null ? null : hash(bytes)
    source.update(JSON.stringify([name, digest]))
    observeFile?.(name, digest, bytes?.length ?? 0)
  }
  return { commit, checkout: hash(checkout), source: source.digest('hex') }
}

export function verifyReleaseReceipt(receipt, identity, approvals, required, readEvidence) {
  if (receipt?.format !== 1 || receipt.mode !== 'all' || receipt.status !== 'RELEASE PASS') return false
  if ((approvals.requiredPending ?? (approvals.partial + approvals.unverified)) !== 0) return false
  return verifySuiteEvidence(receipt, identity, required, readEvidence)
}

export function verifyDevelopmentReceipt(receipt, identity, _approvals, required, readEvidence) {
  return receipt?.format === 1 && receipt.mode === 'development' && receipt.status === 'DEVELOPMENT PASS' &&
    verifySuiteEvidence(receipt, identity, required, readEvidence)
}

function verifySuiteEvidence(receipt, identity, required, readEvidence) {
  if (!required.length) return false
  if (Object.keys(identity).some(key => receipt.identity?.[key] !== identity[key])) return false
  if (!Array.isArray(receipt.suites) || receipt.suites.length !== required.length) return false
  const byId = new Map(receipt.suites.map(suite => [suite?.id, suite]))
  if (byId.size !== required.length) return false
  return required.every(suite => {
    const record = byId.get(suite.id)
    if (!record || !/^[a-f0-9]{64}$/.test(record.sha256) || record.status !== 'passed') return false
    try {
      const evidence = readEvidence(record.id)
      if (!evidence || hash(evidence) !== record.sha256) return false
      const parsed = JSON.parse(evidence)
      return Array.isArray(parsed) && suite.required.every(name => parsed.includes(name))
    } catch {
      return false
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { commit, checkout, source } = qualityIdentity(fileURLToPath(new URL('../../', import.meta.url)))
  console.log([commit, checkout, source].join('.'))
}
