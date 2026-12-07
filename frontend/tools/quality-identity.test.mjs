import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { verifyReleaseReceipt } from './quality-identity.mjs'

const identity = { commit: 'commit', checkout: 'checkout', source: 'source' }
const required = [{ id: 'date', required: ['calendar keyboard'] }]
const evidence = JSON.stringify(['calendar keyboard'])
const suites = [{ id: 'date', status: 'passed', sha256: createHash('sha256').update(evidence).digest('hex') }]
const valid = { format: 1, mode: 'all', status: 'RELEASE PASS', identity, suites }
const coverage = { partial: 0, unverified: 0 }
const verify = (receipt, current = identity, currentCoverage = coverage, read = () => evidence) =>
  verifyReleaseReceipt(receipt, current, currentCoverage, required, read)

test('release receipt binds the checkout, source, full test scope and hashed required evidence', () => {
  assert.equal(verify(valid), true)
  assert.equal(verify({...valid, mode: 'startup'}), false)
  assert.equal(verify({...valid, suites: []}), false)
  assert.equal(verify({...valid, suites: [{...suites[0], status: 'skipped'}]}), false)
  assert.equal(verify(valid, {...identity, checkout: 'elsewhere'}), false)
  assert.equal(verify(valid, {...identity, source: 'changed'}), false)
  assert.equal(verify(valid, identity, {...coverage, partial: 1}), false)
  assert.equal(verify(valid, identity, coverage, () => JSON.stringify(['different'])), false)
})
