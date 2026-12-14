import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {setTimeout as delay} from 'node:timers/promises'

const state = 'C:/project/global-trade-testing'
const enrollment = JSON.parse(readFileSync(join(state,'registration.json'),'utf8').replace(/^\uFEFF/,''))
assert.equal(enrollment.catalog,'GlobalTrade_Performance')
assert.equal(enrollment.ui,'http://127.0.0.1:5175')
assert.equal(enrollment.api,'http://127.0.0.1:5225')
const concurrency = Number(process.argv[2] ?? 1)
assert.ok(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 100)
const get = (origin,path,options) => fetch(origin+path,{...options,signal:AbortSignal.timeout(10000)})
const [apiId,uiId,proof] = await Promise.all([
  get(enrollment.api,'/health/source').then(r=>r.text()),
  get(enrollment.ui,'/__yarntrade/source').then(r=>r.text()),
  get(enrollment.ui,'/health/performance-db').then(r=>r.json())
])
assert.match(apiId,/^[a-f0-9]{40}\.[a-f0-9]{64}\.[a-f0-9]{64}$/)
assert.equal(uiId,apiId)
assert.equal(proof.toLowerCase(),enrollment.databaseGuid.toLowerCase())
const route = process.argv[3] ?? (concurrency === 1 ? 'container' : 'stock')
assert.ok(['container', 'stock', 'yarn-code'].includes(route), 'Choose container, stock or yarn-code')
assert.ok(concurrency === 1 || route !== 'container', 'Container reporting requires the synthetic administrator at this stage')
const tokens = []
const enrollmentStarted = performance.now()
let rateLimited = 0
async function enroll(index) {
  const path = concurrency === 1 ? '/api/auth/development-session' : '/api/auth/performance-session/' + (index + 1)
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await get(enrollment.ui, path)
    if (response.status === 429) {
      rateLimited++
      const retryAfter = response.headers.get('retry-after')
      const seconds = Number(retryAfter)
      await response.body?.cancel()
      assert.ok(retryAfter && Number.isInteger(seconds) && seconds >= 0 && seconds <= 60,
        'Performance enrollment rate limited without a valid Retry-After')
      await delay(Math.max(1000, seconds * 1000 + 100))
      continue
    }
    assert.equal(response.status, 200, 'Expected an authenticated Performance session')
    const { accessToken } = await response.json()
    assert.ok(accessToken)
    return accessToken
  }
  throw Error('Performance enrollment reached its retry limit before the measured workload')
}
for (let offset = 0; offset < concurrency; offset += 8)
  tokens.push(...await Promise.all(Array.from({ length: Math.min(8, concurrency - offset) }, (_, i) => enroll(offset + i))))
const enrollmentMs = performance.now() - enrollmentStarted
assert.equal(new Set(tokens).size, concurrency)
const reportPath = route === 'container' ? '/api/yarn-purchase-phase1/container-report/query' : '/api/reports/stock/overview/query'
const match = route === 'container' ? 'PERF-C-1' : 'PERF-1'
const workloads = route === 'yarn-code' ? [
  { label: 'exact', path: '/api/system-lookups/yarns/by-code?code=PERF-1', status: 200, code: 'PERF-1' },
  { label: 'empty', path: '/api/system-lookups/yarns/by-code?code=PERF-NOT-FOUND', status: 404 },
] : [
  { label: 'results', path: reportPath, status: 200, body: { page: 1, pageSize: 25 }, want: true },
  { label: 'empty', path: reportPath, status: 200, body: { page: 1, pageSize: 25, search: 'PERF-NOT-FOUND', searchMode: 'exact' }, want: false },
  { label: 'filtered', path: reportPath, status: 200, body: { page: 1, pageSize: 25, search: match, searchMode: 'exact' }, want: true },
]
async function request(index) {
  const { label, path, body, want, status = 200, code } = workloads[index % workloads.length]
  const headers = { Authorization: 'Bearer ' + tokens[index % tokens.length], 'Content-Type': 'application/json' }
  const started = performance.now()
  try {
    const response = await get(enrollment.ui, path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers })
    const bytes = await response.arrayBuffer()
    const elapsed = performance.now() - started
    const payload = JSON.parse(Buffer.from(bytes).toString())
    const timing = response.headers.get('server-timing') ?? ''
    const getTiming = name => Number(new RegExp(name + ';dur=([0-9]+(?:[.][0-9]+)?)').exec(timing)?.[1])
    const api = getTiming('api'), sql = getTiming('sql'), access = getTiming('access'), connect = getTiming('connect')
    const matches = response.status === status && (body ? (payload.items?.length > 0) === want : !code || payload.code === code)
    const error = !matches ? 'UnexpectedResponse' : !Number.isFinite(api) || !Number.isFinite(sql) ? 'MissingTiming' : null
    return { label, elapsed, api, sql, access, connect, status: response.status, records: payload.total, bytes: bytes.byteLength, error }
  } catch (error) {
    return { label, elapsed: performance.now() - started, error: error.name }
  }
}
// Retain the first requests as separate evidence. Warm measurements start after both
// lookup branches have executed under the same authenticated HTTP path.
const warmup = []
if (route === 'yarn-code') {
  for (let i = 0; i < 8; i++) warmup.push(await request(i))
  assert.ok(warmup.every(row => !row.error), 'Lookup warm-up returned an invalid answer')
}
// One complete wave opens the client/proxy sockets at the requested concurrency.
// Preserve errors and latencies in that wave separately from steady search samples.
const firstWave = route === 'yarn-code'
  ? await Promise.all(Array.from({ length: concurrency }, (_, index) => request(index)))
  : []
const samples = []
for (let offset = 0; offset < 100; offset += concurrency) {
  const size = Math.min(concurrency, 100 - offset)
  samples.push(...await Promise.all(Array.from({ length: size }, (_, i) => request(offset + i))))
}
const p95 = (rows, key) => rows.map(x => x[key]).sort((a, b) => a - b)[Math.ceil(rows.length * .95) - 1] ?? null
const summarize = rows => {
  const successful = rows.filter(row => !row.error)
  return {
    count: rows.length, success: successful.length, errors: rows.length - successful.length,
    timeouts: rows.filter(row => row.error === 'TimeoutError').length,
    p95EndToEndMs: p95(rows, 'elapsed'), p95ApiToHeadersMs: p95(successful, 'api'), p95EfCommandMs: p95(successful, 'sql'),
  }
}
const summary = { identity: apiId, route, concurrency, authenticatedAccounts: concurrency, overall: summarize(samples),
  enrollment: { elapsedMs: enrollmentMs, rateLimited },
  warmup: warmup.map(({ label, elapsed, api, sql, access, connect, status }) => ({ label, elapsed, api, sql, access, connect, status })),
  firstWave: firstWave.length ? summarize(firstWave) : null,
  cohorts: Object.fromEntries(workloads.map(({ label }) => [label, summarize(samples.filter(s => s.label === label))])) }
writeFileSync(join(state, 'evidence', 'screen-' + Date.now() + '.json'), JSON.stringify({ summary, firstWave, samples }, null, 2), { flag: 'wx' })
console.log(JSON.stringify(summary))
if (summary.overall.errors || summary.firstWave?.errors || (process.env.PERF_SEARCH_ACCEPTANCE === '1' && route === 'yarn-code' && summary.overall.p95EndToEndMs > 200))
  process.exitCode = 1
