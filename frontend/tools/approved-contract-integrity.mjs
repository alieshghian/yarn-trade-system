import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'

export const frontend = new URL('../', import.meta.url)
export const root = new URL('../../', import.meta.url)
export const registryFile = 'frontend/tests/approved-form-contracts.json'
const protectedTestSources = 'frontend/tests/approved-test-sources.json'
export const lanes = ['unit', 'production', 'integration', 'theme-security', 'brands-operational', 'approved-yarns', 'product-group-operational', 'person-brand-lookup', 'warehouses', 'operational-runtime']
export const readRegistry = async () => JSON.parse(await readFile(new URL(registryFile, root)))

export function assertAppendOnly(base, current) {
  if (base.developmentChecks) assert.deepEqual(current.developmentChecks.slice(0, base.developmentChecks.length), base.developmentChecks)
  assert.equal(current.version, base.version, 'Registry format changed without a compatibility migration')
  assert.deepEqual(current.suites.slice(0, base.suites.length), base.suites, 'Previously registered checks are immutable')
  assert.deepEqual(current.forms.slice(0, base.forms.length), base.forms, 'Previously protected contracts are immutable')
}

export function assertGitBase(registry, ref) {
  if (!ref) return
  assert.match(ref, /^[a-f0-9]{40}$/i, 'Approval comparison requires a commit ID')
  if (/^0+$/.test(ref)) return
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  if (!git(['ls-tree', ref, '--', registryFile])) return // First introduction to this branch.
  assertAppendOnly(JSON.parse(git(['show', `${ref}:${registryFile}`])), registry)
  if (git(['ls-tree', ref, '--', protectedTestSources])) {
    const baseline = JSON.parse(git(['show', ref + ':' + protectedTestSources]))
    const current = JSON.parse(readFileSync(new URL(protectedTestSources, root), 'utf8'))
    assert.deepEqual(current.entries.slice(0, baseline.entries.length), baseline.entries, 'Protected test-source revisions are append-only')
  }
}

export function digest(bytes, format) {
  return createHash('sha256').update(format === 'json' ? JSON.stringify(JSON.parse(bytes)) : bytes).digest('hex')
}

function checkedPath(file, pattern) {
  assert.match(file, pattern)
  assert.ok(!file.split('/').some(segment => segment === '..' || segment === '.'), `Invalid registered path: ${file}`)
  return new URL(file, frontend)
}

export async function verifyProtectedTestSources(registry, { checkout = root } = {}) {
  const manifest = JSON.parse(await readFile(new URL(protectedTestSources, checkout), 'utf8'))
  assert.equal(manifest.format, 1)
  const latest = new Map()
  for (const entry of manifest.entries) {
    const prior = latest.get(entry.file)
    assert.equal(entry.revision, (prior?.revision ?? 0) + 1, 'Invalid protected test revision: ' + entry.file)
    assert.match(entry.file, /^frontend\/(src|tests)\/[\w./-]+\.(?:(?:test|browser|scenarios)\.mjs|fixture\.tsx?)$/)
    assert.ok(!entry.file.split('/').some(part => part === '.' || part === '..'))
    assert.match(entry.sha256, /^[a-f0-9]{64}$/)
    if (prior) {
      assert.equal(entry.previousSha256, prior.sha256)
      assert.ok(entry.change?.trim(), 'A revised test needs its behavior and evidence recorded')
    }
    latest.set(entry.file, entry)
  }
  for (const suite of [...registry.suites,...(registry.developmentChecks ?? [])].filter(suite => suite.file)) {
    const entry = latest.get('frontend/' + suite.file)
    assert.ok(entry, 'Required test source is unprotected: ' + suite.file)
  }
  for (const entry of latest.values()) {
    const source = await readFile(new URL(entry.file, checkout), 'utf8')
    assert.equal(digest(source.replace(/\r\n/g, '\n')), entry.sha256, 'Protected test source drift: ' + entry.file)
  }
}

export async function validateRegistry(registry) {
  assert.equal(registry.version, 1)
  assert.ok(registry.forms.length)
  assert.ok(registry.suites.length)
  const suites = new Set()
  const used = new Set()
  const assets = new Map()
  const revisions = new Map()
  const latest = new Map()
  for (const suite of registry.suites) {
    assert.match(suite.id, /^[a-z0-9][a-z0-9.-]+$/)
    assert.ok(!suites.has(suite.id), `Duplicate suite ${suite.id}`)
    suites.add(suite.id)
    assert.ok(lanes.includes(suite.lane), `Unscheduled lane ${suite.lane}`)
    assert.ok(suite.required.length, `No required evidence for ${suite.id}`)
    assert.equal(new Set(suite.required).size, suite.required.length, `Duplicate evidence for ${suite.id}`)
    assert.ok(suite.required.every(name => typeof name === 'string' && name.trim() === name && name.length))
    if (suite.lane === 'integration' || suite.lane === 'theme-security') {
      assert.ok(!suite.file, `Unexpected script for .NET suite ${suite.id}`)
      assert.ok(suite.required.every(name => /^\w+$/.test(name)), `Expected .NET method names for ${suite.id}`)
    } else {
      const extension = suite.lane === 'unit' ? 'test' : 'browser'
      await readFile(checkedPath(suite.file, new RegExp(`^(src|tests)/[\\w./-]+\\.${extension}\\.mjs$`)))
    }
  }
  for (const form of registry.forms) {
    assert.match(form.id, /^[a-z][a-z0-9.-]+$/)
    assert.equal(form.revision, (revisions.get(form.id) ?? 0) + 1, `${form.id} needs the next revision`)
    revisions.set(form.id, form.revision)
    assert.ok(['approved', 'protected-reference', 'operational-evidence'].includes(form.status))
    assert.ok(form.provenance.trim())
    assert.ok(form.dependencies.length && form.dependencies.every(value => typeof value === 'string' && value.trim()))
    assert.ok(form.capabilities.length)
    if (form.status === 'approved') assert.ok(form.assets.length, `${form.id} lacks authenticated reference assets`)
    const ids = new Set()
    for (const capability of form.capabilities) {
      assert.match(capability.id, /^[a-z][a-z0-9.-]+$/)
      assert.ok(!ids.has(capability.id), `Duplicate capability: ${form.id}/${capability.id}`)
      ids.add(capability.id)
      assert.ok(capability.contract.trim(), `Missing contract for ${form.id}/${capability.id}`)
      if (capability.gapKind === 'owner-reference') {
        assert.equal(capability.status, 'partial', 'A missing owner reference must remain partial')
      } else if (capability.gapKind === 'outside-approved-contract') {
        assert.equal(form.id + '/' + capability.id, 'business-contract.rules/grid-tools',
          'Only the documented unapproved grid controls are outside the approved contract')
        assert.equal(capability.status, 'unverified')
        assert.equal(capability.checks.length, 0)
      } else assert.equal(capability.gapKind, undefined, 'Unknown coverage gap kind')
      if (capability.status === 'unverified') {
        assert.equal(capability.checks.length, 0)
        continue
      }
      assert.ok(['covered', 'partial'].includes(capability.status), 'Invalid evidence status for ' + capability.id)
      if (capability.status === 'partial') assert.ok(capability.gap?.trim(), 'Missing evidence gap for ' + capability.id)
      assert.ok(capability.checks.length, `Required test missing for ${form.id}/${capability.id}`)
      for (const id of capability.checks) {
        assert.ok(suites.has(id), `Undiscovered test ${id} for ${form.id}/${capability.id}`)
        used.add(id)
      }
    }
    const previous = latest.get(form.id)
    if (previous) {
      for (const required of previous.capabilities) {
        const successor = form.capabilities.find(capability => capability.id === required.id)
        assert.ok(successor, 'Successor dropped capability ' + form.id + '/' + required.id)
        assert.ok(required.checks.every(check => successor.checks.includes(check)), 'Successor dropped required evidence for ' + form.id + '/' + required.id)
        assert.ok(required.status !== 'covered' || successor.status === 'covered', 'Successor demoted verified capability ' + form.id + '/' + required.id)
      }
    }
    latest.set(form.id, form)
    for (const asset of form.assets) {
      assert.ok(['json', 'bytes'].includes(asset.format))
      assert.match(asset.sha256, /^[a-f0-9]{64}$/)
      if (!assets.has(asset.file)) {
        const bytes = await readFile(checkedPath(asset.file, /^(tests|src)\/[\w./-]+$/))
        assets.set(asset.file, digest(bytes, asset.format))
      }
      assert.equal(assets.get(asset.file), asset.sha256, `Protected artifact drift: ${asset.file}`)
    }
  }
  assert.deepEqual([...used].sort(), [...suites].sort(), 'An unreferenced check cannot satisfy the approved gate')
  const capabilities = [...latest.values()].flatMap(form => form.capabilities)
  const counts = Object.fromEntries(['covered', 'partial', 'unverified'].map(status =>
    [status, capabilities.filter(capability => capability.status === status).length]))
  const ownerReference = capabilities.filter(capability => capability.gapKind === 'owner-reference').length
  const outsideApprovedContract = capabilities.filter(capability => capability.gapKind === 'outside-approved-contract').length
  const requiredPending = counts.partial + counts.unverified - outsideApprovedContract
  return { forms: latest.size, assets: assets.size, suites: suites.size, capabilities: capabilities.length,
    ...counts, ownerReference, outsideApprovedContract, requiredPending }
}

export function requireEvidence(suite, output) {
  for (const expected of suite.required) {
    assert.ok(output.has(expected), `Missing PASS evidence for ${suite.id}: ${expected}`)
  }
}

export function browserEvidence(output) {
  return new Set(output.split(/\r?\n/).filter(line => line.startsWith('PASS ')).map(line => line.slice(5)))
}

export function tapEvidence(output) {
  assert.ok(/^# tests [1-9]\d*$/m.test(output), 'Node discovered zero tests')
  assert.ok(/^# skipped 0$/m.test(output), 'Required Node test was skipped or omitted')
  assert.ok(/^# todo 0$/m.test(output), 'Required Node test was marked todo')
  return new Set([...output.matchAll(/^ok \d+ - (.*)$/gm)].map(match => match[1].trim()))
}

export function trxEvidence(xml) {
  const results = [...xml.matchAll(/<UnitTestResult\s[^>]+>/g)].map(match => match[0])
  assert.ok(results.length, 'No .NET test results were discovered')
  const evidence = new Set()
  for (const result of results) {
    assert.equal(/\boutcome="([^"]+)"/.exec(result)?.[1], 'Passed', `Non-passing .NET result: ${result.slice(0, 200)}`)
    const name = /\btestName="([^"]+)"/.exec(result)?.[1]
    assert.ok(name)
    evidence.add(name.split('(')[0].trim().split('.').at(-1))
  }
  return evidence
}
