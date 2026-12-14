import { Agent } from 'node:http'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendRoot = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(frontendRoot, '..')
const samplerDirectory = resolve(projectRoot, 'desktop/YarnTrade.ColorSampler')
const samplerProject = resolve(samplerDirectory, 'YarnTrade.ColorSampler.csproj')
const samplerExecutable = resolve(samplerDirectory, 'bin/Debug/net10.0-windows/YarnTrade.ColorSampler.exe')

async function samplerIsListening(timeoutMs = 500) {
  try {
    const response = await fetch('http://127.0.0.1:5174/health', { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return false
    const health = await response.json() as { service?: string }
    return health.service === 'yarn-trade-color-sampler'
  } catch { return false }
}

async function waitForSampler(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await samplerIsListening()) return true
    await new Promise(resolveDelay => setTimeout(resolveDelay, 200))
  }
  return false
}

function windowsColorSamplerPlugin() {
  let processHandle: ReturnType<typeof spawn> | undefined
  let startInProgress: Promise<boolean> | undefined

  const ensureSampler = () => {
    if (startInProgress) return startInProgress
    startInProgress = (async () => {
      if (await samplerIsListening()) return true
      const executableTime = existsSync(samplerExecutable) ? statSync(samplerExecutable).mtimeMs : 0
      const sourceFiles = readdirSync(samplerDirectory).filter(name => name.endsWith('.cs') || name.endsWith('.csproj') || name.endsWith('.manifest'))
      const needsBuild = executableTime === 0 || sourceFiles.some(name => statSync(resolve(samplerDirectory, name)).mtimeMs > executableTime)
      if (needsBuild) execFileSync('dotnet', ['build', samplerProject], { cwd: projectRoot, stdio: 'inherit' })
      processHandle = spawn(samplerExecutable, ['--background'], { cwd: projectRoot, windowsHide: true, stdio: 'ignore' })
      processHandle.once('error', error => console.error('Could not start the Yarn Trade color sampler:', error.message))
      processHandle.once('exit', () => { processHandle = undefined })
      return waitForSampler()
    })().finally(() => { startInProgress = undefined })
    return startInProgress
  }

  return {
    name: 'yarn-trade-windows-color-sampler',
    configureServer(server) {
      if (process.platform !== 'win32') return
      server.middlewares.use('/__yarntrade/color-sampler/start', (request, response, next) => {
        if (request.method !== 'POST') { next(); return }
        void ensureSampler().then(ready => {
          response.statusCode = ready ? 204 : 503
          response.end()
        }).catch(error => {
          console.error('Could not prepare the Yarn Trade color sampler:', error)
          response.statusCode = 503
          response.end()
        })
      })
      void ensureSampler().then(ready => { if (!ready) console.error('The Yarn Trade color sampler did not open port 5174.') }).catch(error => console.error('Could not prepare the Yarn Trade color sampler:', error))
      server.httpServer?.once('close', () => { if (processHandle && !processHandle.killed) processHandle.kill() })
    }
  }
}

function manualRefreshPlugin(): Plugin {
  return {
    name: 'yarn-trade-manual-refresh',
    configureServer(server) {
      // Old pages and Vite's CSS client may still attempt the upgrade.
      // End those sockets explicitly alongside the separate color-sampler proxy.
      server.httpServer?.prependListener('upgrade', (request, socket) => {
        const protocol = request.headers['sec-websocket-protocol']
        if (protocol !== 'vite-hmr' && protocol !== 'vite-ping') return
        socket.once('error', () => socket.destroy())
        socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      })
    },
  }
}

function optimizedInvoiceFixture(): Plugin {
  return {
    name: 'optimized-invoice-test-fixture',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{
        tag: 'script', attrs: { type: 'module' },
        children: 'import * as fixture from "/tests/shipment-performance.fixture.tsx"; window.shipmentPerformanceFixture = fixture;',
        injectTo: 'body',
      }],
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const proxyTarget = env.VITE_API_PROXY_TARGET || 'http://127.1.0.1:5223'
  const testSite = process.env.VITE_GLOBAL_TRADE_TEST_SITE === '1'
  const apiProxyAgent = testSite ? new Agent({ keepAlive: true, maxSockets: 120, maxFreeSockets: 32 }) : undefined
  const optimizedFormTest = process.env.VITE_OPTIMIZED_FORM_TEST === '1'
  if (optimizedFormTest && (!testSite || mode !== 'production'))
    throw new Error('The optimized browser fixture requires the permanent test site and production build mode.')
  if (testSite && proxyTarget !== 'http://127.0.0.1:5225')
    throw new Error('The permanent test site requires the loopback test API on port 5225.')
  if (env.VITE_RESTORED_PREVIEW === '1' && proxyTarget !== 'http://127.0.0.1:5224')
    throw new Error('The restored preview requires the isolated API on 127.0.0.1:5224.')
  // The main and restored development sites can run concurrently in this checkout.
  const cacheDir = 'node_modules/.vite/' + createHash('sha256').update(proxyTarget).digest('hex').slice(0,12)

  return {
    cacheDir,
    ...(optimizedFormTest ? {
      build: { rollupOptions: { input: resolve(frontendRoot, 'tests/grid-reset-validation.html') } }
    } : {}),
    plugins: [react(), manualRefreshPlugin(), ...(optimizedFormTest ? [optimizedInvoiceFixture()] : []), ...(testSite ? [] : [windowsColorSamplerPlugin()]), {
      name: 'global-trade-development-source',
      configureServer(server) {
        if (apiProxyAgent) server.httpServer?.once("close", () => apiProxyAgent.destroy())
        const stamp = process.env.YARN_TRADE_SOURCE_ID
        if (!stamp || !/^[0-9a-f]{40}\.[0-9a-f]{64}\.[0-9a-f]{64}$/.test(stamp)) return
        server.middlewares.use('/__yarntrade/source', (_request, response) => {
          response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(stamp)
        })
      },
    }],
    // Keep source watching for manual refreshes without interrupting open workspaces.
    server: { port: 5173, strictPort: true, hmr: false, ws: false, proxy: {
      '/api': { target: proxyTarget, ...(apiProxyAgent ? { agent: apiProxyAgent } : {}), configure(proxy) {
        // Overwrite client input with the real browser socket peer; LAN clients cannot inherit loopback trust.
        proxy.on('proxyReq', (request, incoming) => request.setHeader('X-YarnTrade-Development-Client', incoming.socket.remoteAddress ?? 'unknown'))
      } },
      '/color-sampler': { target: 'ws://127.0.0.1:5174', ws: true },
      '/health': proxyTarget
    } }
  }
})
