import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { frontend } from './approved-contract-integrity.mjs'

const origin = 'http://127.0.0.1:5175'
const restoredDatabase = '477634b1-6254-44ce-9656-0a9ce6d36c86'
const queryPaths = new Set([
  '/api/yarn-purchase-phase1/directory',
  '/api/yarn-purchase-phase1/shipment-roster/check',
  '/api/sales/query',
  '/api/dispatch-orders/query',
  '/api/reports/stock/overview/query',
  '/api/reports/warehouse-activity/query',
  '/api/reports/stock/activity/query',
])
const reservations = new Map([
  ['/api/yarn-purchase-phase1/reserve-invoice-number', { number: 'K9000001' }],
  ['/api/sales/reserve-number', { number: 'S9000001', sellerId: '00000000-0000-4000-8000-000000000001' }],
])

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
  assert.ok(response.ok, 'Operational verification could not read ' + new URL(url).pathname)
  return response
}

export async function verifyApprovedOperationalTarget(identity, { development = false, permanent = false } = {}) {
  const configured = permanent ? 'http://127.0.0.1:5225' : process.env.APPROVED_OPERATIONAL_API_URL ?? (development ? 'http://127.0.0.1:5224' : undefined)
  assert.ok(configured, 'Set APPROVED_OPERATIONAL_API_URL to the source-stamped, isolated restored API')
  const target = new URL(configured)
  assert.ok(target.protocol === 'http:' && target.hostname === '127.0.0.1' &&
    configured.replace(/\/$/, '') === target.origin, 'Operational verification requires a loopback API origin')
  const stamp = [identity.commit, identity.checkout, identity.source].join('.')
  assert.equal(await (await get(target.origin + '/health/source')).text(), stamp, 'API source stamp mismatch')
  if (permanent) {
    const enrollment = JSON.parse(readFileSync('C:/project/global-trade-testing/registration.json','utf8').replace(/^\uFEFF/,''))
    assert.equal(enrollment.catalog,'GlobalTrade_Performance')
    assert.equal(enrollment.marker,'Performance-v1')
    assert.equal(enrollment.api,target.origin)
    const actual = await (await get(target.origin + '/health/performance-db')).json()
    assert.equal(actual.toLowerCase(),enrollment.databaseGuid.toLowerCase(),'Wrong permanent Performance database')
    return { target, stamp }
  }
  const health = await (await get(target.origin + '/health/yarn-purchase-restore')).json()
  assert.equal(health.databaseGuid?.toLowerCase(), restoredDatabase, 'Operational verification database is not isolated')
  return { target, stamp }
}

export async function withApprovedOperationalRuntime(identity, run, options) {
  const { target, stamp } = await verifyApprovedOperationalTarget(identity, options)
  const root = fileURLToPath(frontend)
  const { createServer } = await import('vite')
  const prior = { proxy: process.env.VITE_API_PROXY_TARGET, stamp: process.env.YARN_TRADE_SOURCE_ID,
    testSite: process.env.VITE_GLOBAL_TRADE_TEST_SITE }
  let server
  try {
    process.env.VITE_API_PROXY_TARGET = target.origin
    process.env.YARN_TRADE_SOURCE_ID = stamp
    if (options?.permanent) process.env.VITE_GLOBAL_TRADE_TEST_SITE = '1'
    server = await createServer({
      root,
      define: { 'import.meta.env.VITE_APPROVED_OPERATIONAL_FIXTURE': JSON.stringify('1') },
      plugins: [{
        name: 'approved-operational-read-only',
        enforce: 'pre',
        configureServer(vite) {
          vite.middlewares.use((request, response, next) => {
            const path = new URL(request.url, origin).pathname
            if (!path.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next()
            if (request.method === 'POST' && reservations.has(path)) {
              response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reservations.get(path)))
              return
            }
            if (request.method === 'POST' && path === '/api/presence/heartbeat') {
              response.writeHead(204).end()
              return
            }
            if (request.method === 'POST' && (queryPaths.has(path) || /^\/api\/yarn-purchase-phase1\/invoices\/[a-f0-9-]{36}\/items\/query$/i.test(path))) return next()
            response.writeHead(405, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Write disabled by operational verification' }))
          })
        },
      }],
      server: { host: '127.0.0.1', port: 5175, strictPort: true },
    })
    await server.listen()
    for (const endpoint of ['/__yarntrade/source', '/health/source']) {
      assert.equal(await (await get(origin + endpoint)).text(), stamp, 'Operational runtime source stamp mismatch')
    }
    await run({ ...process.env, FORM_TEST_URL: origin, FORM_TEST_INVOICE_LAYOUT: '1' })
  } finally {
    try { await server?.close() } finally {
      if (prior.proxy === undefined) delete process.env.VITE_API_PROXY_TARGET
      else process.env.VITE_API_PROXY_TARGET = prior.proxy
      if (prior.stamp === undefined) delete process.env.YARN_TRADE_SOURCE_ID
      else process.env.YARN_TRADE_SOURCE_ID = prior.stamp
      if (prior.testSite === undefined) delete process.env.VITE_GLOBAL_TRADE_TEST_SITE
      else process.env.VITE_GLOBAL_TRADE_TEST_SITE = prior.testSite
    }
  }
}
