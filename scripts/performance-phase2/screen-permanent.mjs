import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'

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
for (let offset = 0; offset < concurrency; offset += 8) {
  tokens.push(...await Promise.all(Array.from({ length: Math.min(8, concurrency - offset) }, async (_, i) => {
    const path = concurrency === 1 ? '/api/auth/development-session' : '/api/auth/performance-session/' + (offset + i + 1)
    const response = await get(enrollment.ui, path)
    assert.equal(response.status, 200, 'Expected an authenticated Performance session')
    const { accessToken } = await response.json()
    assert.ok(accessToken)
    return accessToken
  })))
}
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
  const { label, path, body, want, status, code } = workloads[index % workloads.length]
  const headers = { Authorization: 'Bearer ' + tokens[index % tokens.length], 'Content-Type': 'application/json' }
  const started = performance.now()
  try {
    const response = await get(enrollment.ui, path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers })
    const bytes = await response.arrayBuffer()
    const elapsed = performance.now() - started
    const payload = JSON.parse(Buffer.from(bytes).toString())
    const timing = response.headers.get('server-timing') ?? ''
    const getTiming = name => Number(new RegExp(name + ';dur=([0-9]+(?:[.][0-9]+)?)').exec(timing)?.[1])
    const api = getTiming('api'), sql = getTiming('sql')
    const matches = response.status === status && (body ? (payload.items?.length > 0) === want : !code || payload.code === code)
    const error = !matches ? 'UnexpectedResponse' : !Number.isFinite(api) || !Number.isFinite(sql) ? 'MissingTiming' : null
    return { label, elapsed, api, sql, status: response.status, records: payload.total, bytes: bytes.byteLength, error }
  } catch (error) {
    return { label, elapsed: performance.now() - started, error: error.name }
  }
}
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
  cohorts: Object.fromEntries(workloads.map(({ label }) => [label, summarize(samples.filter(s => s.label === label))])) }
writeFileSync(join(state, 'evidence', 'screen-' + Date.now() + '.json'), JSON.stringify({ summary, samples }, null, 2), { flag: 'wx' })
console.log(JSON.stringify(summary))
if (summary.overall.errors || (process.env.PERF_SEARCH_ACCEPTANCE === '1' && route === 'yarn-code' && summary.overall.p95EndToEndMs > 200))
  process.exitCode = 1
