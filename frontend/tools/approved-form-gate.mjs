import { digest, evidenceStore, unitKey } from './quality-evidence.mjs'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { qualityIdentity, verifyDevelopmentReceipt, verifyReleaseReceipt } from './quality-identity.mjs'
import { mkdir, mkdtemp, readFile, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { createServer as createSocket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertGitBase, browserEvidence, frontend, lanes, readRegistry, requireEvidence, root, tapEvidence, trxEvidence, validateRegistry, verifyProtectedTestSources,
} from './approved-contract-integrity.mjs'

const [mode = 'frontend', selection, extra] = process.argv.slice(2)
const fixtures = lanes.filter(lane => !['unit', 'production', 'integration', 'theme-security', 'operational-runtime'].includes(lane))
const permanentTestSite = process.platform === 'win32' && process.env.APPROVED_OPERATIONAL_PERFORMANCE === '1'
const npmCli = process.env.npm_execpath
const observed = new Map()
const developmentSuites = registry => [...registry.suites, ...registry.developmentChecks].map(suite =>
  suite.id === 'persons.rendered-geometry'
    ? { ...suite, required: ['Persons Golden editor geometry survives the shared toolbar', ...suite.required.slice(1)] }
    : suite)
const evidenceRoot = fileURLToPath(new URL('test-results/approved-gate/', frontend))
let runDirectory
let lockDirectory

function writeCommandLog(output) {
  appendFileSync(join(runDirectory, 'commands.log'), output)
}

function diagnosticLines(output) {
  return output.split(/\r?\n/).filter(line => /^(?:not ok |(?:[A-Za-z]*Error|Assertion failed)(?: \[\w+\])?:)|timed out|Missing PASS|^\s*error/i.test(line)).slice(-10)
}

const reused = new Map()
const identity = () => qualityIdentity(fileURLToPath(root))

function recordEvidence(suite, evidence) {
  requireEvidence(suite, evidence)
  observed.set(suite.id, [...evidence].sort())
}

async function writeReceipt(source, suites, coverage, development) {
  const receiptMode = development ? 'development' : 'all'
  const status = development ? 'DEVELOPMENT PASS' : 'RELEASE PASS'
  const directory = fileURLToPath(new URL(development ? 'test-results/development-gate/' : 'test-results/release-gate/', frontend))
  await mkdir(directory, { recursive: true })
  const evidenceDirectory = await mkdtemp(join(directory, 'release-'))
  const records = []
  for (const suite of suites) {
    const evidence = JSON.stringify(observed.get(suite.id))
    assert.ok(evidence, 'Missing executed suite: ' + suite.id)
    await writeFile(join(evidenceDirectory, suite.id + '.json'), evidence, { flag: 'wx' })
    records.push({ id: suite.id, status: 'passed', replay: reused.get(suite.id), sha256: createHash('sha256').update(evidence).digest('hex') })
  }
  const receipt = { format: 1, mode: receiptMode, status, identity: source, suites: records }
  if (development) {
    const { archiveDevelopmentSource } = await import('./quality-source-archive.mjs')
    receipt.sourceArchive = archiveDevelopmentSource(fileURLToPath(root), evidenceDirectory, source)
    receipt.run = runDirectory.split(/[\\/]/).at(-1)
    receipt.log = digest(await readFile(join(runDirectory,'commands.log')))
  }
  const verify = development ? verifyDevelopmentReceipt : verifyReleaseReceipt
  assert.ok(verify(receipt, identity(), coverage, suites, id => readFileSync(join(evidenceDirectory, id + '.json'))), 'Invalid acceptance receipt')
  const path = join(evidenceDirectory, 'receipt.json')
  await writeFile(path, JSON.stringify(receipt, null, 2), { flag: 'wx' })
  if (development) evidenceStore(join(evidenceRoot,'attestations')).save(digest(await readFile(path)),receipt.run)
  console.log(status, path)
}
const isBackend = lane => lane === 'integration' || lane === 'theme-security'
const devMode = ['changed','development','suite','form'].includes(mode)
const dotnet = devMode ? process.env.YARN_TRADE_DOTNET8 ?? 'dotnet' : 'dotnet'

function run(command, args, { cwd = frontend, env = process.env, waitForExit = false } = {}) {
  return new Promise((resolve, reject) => {
    writeCommandLog('\n> ' + [command, ...args].join(' ') + '\n')
    const started = Date.now()
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = ''
    let diagnostics = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; writeCommandLog(chunk) })
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; writeCommandLog(chunk) })
    child.once('error', reject)
    child.once(waitForExit ? 'exit' : 'close', (code, signal) => {
      if (waitForExit) {
        child.stdout.destroy()
        child.stderr.destroy()
      }
      appendFileSync(join(runDirectory, 'timings.jsonl'), JSON.stringify({ started, ms: Date.now()-started, command, task:args.slice(0,3), code, signal })+'\n')
      if (code === 0) resolve(output.replace(/\r\n/g, '\n'))
      else {
        const lines = diagnosticLines(output + '\n' + diagnostics)
        for (const line of lines) console.error(line)
        const error = new Error(`${args.join(' ')} failed (${signal ?? code}). Log: ${join(runDirectory, 'commands.log')}`)
        error.browserTransportTimeout = lines.length === 1 && /^Error: CDP timeout: (Runtime\.evaluate|Page\.navigate)$/.test(lines[0])
        reject(error)
      }
    })
  })
}

function npm(script, args) {
  if (!npmCli) throw new Error('Use npm run test:approved to run frontend suites.')
  return run(process.execPath, [npmCli, 'run', script, '--', ...args])
}

async function checkNode(suites, env, archivedGeometry) {
  const grouped = Map.groupBy(suites, suite => suite.file)
  for (const [file, checks] of grouped) {
    const unit = checks[0].lane === 'unit'
    const key = unit && devMode && unitKey(checks)
    const store = key && evidenceStore(join(evidenceRoot,'local'))
    if (key && process.env.APPROVED_TEST_FORCE !== '1') {
      const hit = store.load(key)
      if (hit && /^run-[a-zA-Z0-9]+$/.test(hit.run)) {
        const log = await readFile(join(evidenceRoot,hit.run,'commands.log')).catch(()=>null)
        if (log && log.length >= hit.end && digest(log.subarray(hit.start,hit.end)) === hit.hash) {
          const evidence = tapEvidence(hit.tap)
          for (const check of checks) {
            recordEvidence(check, evidence)
            reused.set(check.id, { key, run:hit.run, hash:hit.hash })
          }
          console.log('Reused verified unit evidence:',file,hit.run)
          continue
        }
      }
    }
    const logPath = join(runDirectory,'commands.log')
    const start = key && (await readFile(logPath).catch(()=>[])).length
    const args = unit ? ['--test', '--test-reporter=tap', file] : [file]
    if (checks.every(suite => suite.id === 'persons.keyboard-panel')) args.push('--keyboard-panel-only')
    const output = await run(process.execPath, args, { env }).catch(error => {
      if (mode !== 'development' || unit || !error.browserTransportTimeout) throw error
      console.error('Retrying browser transport once:', file)
      return run(process.execPath, args, { env })
    })
    const evidence = unit ? tapEvidence(output) : browserEvidence(output)
    if (file === 'tests/app-lazy-loading.browser.mjs' && archivedGeometry) evidence.add(archivedGeometry)
    for (const suite of checks) recordEvidence(suite, evidence)
    if (key) {
      assert.equal(unitKey(checks), key, 'Unit inputs changed during validation')
      const log = await readFile(logPath)
      store.save(key,{ run:runDirectory.split(/[\\/]/).at(-1), start, end:log.length,
        hash:digest(log.subarray(start)), tap:output })
    }
  }
}

const urlFor = server => `http://127.0.0.1:${server.httpServer.address().port}`

async function availablePort() {
  // Vite's development server treats zero as its default port.
  const socket = createSocket()
  await new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', resolve)
  })
  const { port } = socket.address()
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  return port
}

async function checkFixtures(suites) {
  const { createServer } = await import('vite')
  const { default: react } = await import('@vitejs/plugin-react')
  await Promise.all(['review-artifacts', 'artifacts/warehouse-check', 'artifacts/warehouse-floors', 'artifacts/yarn-operational-integration']
    .map(path => mkdir(new URL(path, root), { recursive: true })))
  const server = await createServer({
    root: fileURLToPath(frontend), configFile: false,
    cacheDir: fileURLToPath(new URL('.vite-approved', frontend)),
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'jsqr'] },
    plugins: [react(), {
      name: 'approved-form-fixture-boundary',
      configureServer(server) {
        server.middlewares.use('/api', (_request, response) => {
          response.writeHead(503, { 'Content-Type': 'application/json' }).end('{}')
        })
      },
    }],
    server: { host: '127.0.0.1', port: await availablePort(), strictPort: true, watch: null },
  })
  try {
    await server.listen()
    const url = urlFor(server)
    // Approved Yarn routing evidence is required in the central gate. The
    // standalone fixture also supports reviewing a design before activation.
    await checkNode(suites, {
      ...process.env, FORM_TEST_URL: url, APP_TEST_URL: url, FORM_TEST_EXPECT_ACTIVATED: '1',
    })
  } finally {
    await server.close()
  }
}

async function checkProduction(suites) {
  const { preview } = await import('vite')
  const temporary = await mkdtemp(join(tmpdir(), 'yarn-approved-build-'))
  let server
  try {
    const historicalEvidence = process.env.APPROVED_CURRENT_ONLY !== '1' && !['all', 'regression', 'development'].includes(mode) && suites.some(suite => suite.id === 'persons.rendered-geometry')
      ? await checkArchivedPersonsGeometry(preview, temporary) : undefined
    await npm('build', ['--outDir', temporary])
    server = await preview({
      root: fileURLToPath(frontend), configFile: false, build: { outDir: temporary },
      preview: { host: '127.0.0.1', port: await availablePort(), strictPort: true },
    })
    await checkNode(suites, { ...process.env, APP_TEST_URL: urlFor(server) }, historicalEvidence)
  } finally {
    if (server) await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  }
}

async function checkArchivedPersonsGeometry(preview, temporary) {
  // The approved bitmap describes the pre-unification grid. Exercise its original
  // renderer and assertions while the current renderer has its own parity checks.
  const recipe = 'dbf9cb3bb339aeec4803e45c3961142902e45ec2'
  const checkout = process.env.APPROVED_FORM_ARCHIVE_REPO ?? root
  const archive = join(temporary, 'historical.tar')
  const archiveRoot = join(temporary, 'historical')
  const historicalFrontend = join(archiveRoot, 'frontend')
  const dist = join(archiveRoot, 'dist')
  await mkdir(archiveRoot)
  await run('git', ['archive', '--format=tar', '--output=' + archive, recipe, 'frontend'], { cwd: checkout })
  await run('tar', ['-xf', archive, '-C', archiveRoot])
  await symlink(fileURLToPath(new URL('node_modules', frontend)), join(historicalFrontend, 'node_modules'), 'junction')
  await run(process.execPath, [npmCli, 'run', 'build', '--', '--outDir', dist], { cwd: historicalFrontend })
  const historicalServer = await preview({
    root: historicalFrontend, configFile: false, build: { outDir: dist },
    preview: { host: '127.0.0.1', port: await availablePort(), strictPort: true },
  })
  try {
    const output = await run(process.execPath, ['tests/app-lazy-loading.browser.mjs'], {
      cwd: historicalFrontend, env: { ...process.env, APP_TEST_URL: urlFor(historicalServer) },
    })
    const expected = 'Persons Golden screenshot and geometry survive shared grid styling'
    requireEvidence({ id: 'archived-persons-golden', required: [expected] }, browserEvidence(output))
    return expected
  } finally { await historicalServer.close() }
}

let backendBuilt = false
async function checkBackend(suites, lane, targeted) {
  const integration = lane === 'integration'
  const hostedDisposable = process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true'
  const sql = process.env.YARN_TRADE_SQL_TEST_CONNECTION
  if (integration && hostedDisposable && !sql) {
    throw new Error('Required YARN_TRADE_SQL_TEST_CONNECTION is missing for the hosted integration runner.')
  }
  const filter = targeted ? [...new Set(suites.flatMap(suite => suite.required))]
    .map(name => 'FullyQualifiedName~' + name).join('|') : integration ? 'FullyQualifiedName!~LocalDevelopment' :
    'FullyQualifiedName~Theme_design|FullyQualifiedName~UserSettingsRules|FullyQualifiedName~Shared_title_list'
  const temporary = await mkdtemp(join(tmpdir(), 'yarn-approved-trx-'))
  const phases = join(temporary, 'sql-phases.csv')
  try {
    await run(dotnet, [
      'test', 'tests/YarnTrade.Tests/YarnTrade.Tests.csproj', ...(backendBuilt ? ['--no-build'] : []), '--filter', filter,
      '--results-directory', temporary, '--logger', 'trx;LogFileName=approved.trx',
      '--logger', 'console;verbosity=minimal',
    ], { cwd: root, env: { ...process.env,
      ...(integration ? { YARN_SQL_PHASE_LOG: phases } : {}),
      ...(suites.some(suite => suite.id === 'shipping.receipt-live') ? {
        YARN_SHIPPING_BROWSER_TEST: '1',
        YARN_LOGISTICS_FRONTEND: fileURLToPath(frontend),
        YARN_LOGISTICS_TEST_SCRIPTS: fileURLToPath(new URL('scripts/yarn-purchase-phase1', root)),
        FORM_TEST_LOGISTICS_ARTIFACTS: runDirectory,
      } : {}),
      DOTNET_ROLL_FORWARD: process.env.DOTNET_ROLL_FORWARD ?? 'LatestPatch',
    } })
    backendBuilt = true
    const evidence = trxEvidence(await readFile(join(temporary, 'approved.trx'), 'utf8'))
    for (const suite of suites) recordEvidence(suite, evidence)
  } catch (error) {
    // The hosted runner is disposable. Expose identifiers, never TRX arguments or exception messages.
    const xml = await readFile(join(temporary, 'approved.trx'), 'utf8').catch(() => '')
    if (!xml) console.error('No TRX produced by dotnet test')
    for (const result of xml.matchAll(/<UnitTestResult\s([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/g)) {
      const outcome = /\boutcome="(\w+)"/.exec(result[1])?.[1]
      if (outcome === 'Passed') continue
      const name = /\btestName="([\w.]+)/.exec(result[1])?.[1]
      const kind = /<Message>\s*([\w.]+Exception)\b/.exec(result[2] ?? '')?.[1]
      const line = /[\\/]([\w.]+\.cs):line (\d+)/.exec(result[2] ?? '')
      console.error('.NET', outcome, name, kind ?? '', line ? line[1]+':'+line[2] : '')
    }
    throw error
  } finally {
    const rows = (await readFile(phases, 'utf8').catch(() => '')).split('\n').filter(row => /^\d+,\d+,\d+,\d+$/.test(row))
    if (rows.length) {
      const totals = [0,0,0,0]
      for (const row of rows) row.split(',').forEach((value,i) => { totals[i] += Number(value) })
      const summary = 'SQL fixture sums (ms) count/create/prepare/active/drop: '+[rows.length,...totals].join('/')
      console.log(summary)
      writeCommandLog('\n'+summary+'\n')
    }
    await rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  }
}

try {
  const registry = await readRegistry()
  const counts = await validateRegistry(registry)
  await verifyProtectedTestSources(registry)
  assertGitBase(registry, process.env.APPROVAL_BASE_REF)
  console.log('Approved contract coverage', JSON.stringify(counts))
  const argsValid = !extra && (['form', 'verify', 'changed', 'suite', 'verify-development'].includes(mode) ? Boolean(selection) : !selection)
  if (!argsValid || !['startup', 'development', 'verify-development', 'frontend', 'all', 'regression', 'release-check', 'form', 'verify', 'changed', 'suite', ...lanes].includes(mode)) {
    throw new Error('Usage: npm run test:approved -- [startup | development | verify-development <receipt> | frontend | regression | release-check | all | form <id> | suite <id> | changed <base SHA> | verify <receipt> | <CI lane>]')
  }
  if (mode === 'startup') {
    console.log('STARTUP READY', JSON.stringify(identity()))
    process.exit(0)
  }
  if (mode === 'verify' || mode === 'verify-development') {
    const receiptPath = resolve(selection)
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    const development = mode === 'verify-development'
    const verify = development ? verifyDevelopmentReceipt : verifyReleaseReceipt
    const suites = development ? developmentSuites(registry) : registry.suites
    assert.ok(verify(receipt, identity(), counts, suites, id => readFileSync(join(dirname(receiptPath), id + '.json'))), 'Invalid acceptance receipt')
    if (development) {
      assert.match(receipt.run, /^run-[a-zA-Z0-9]+$/)
      const signatures = evidenceStore(join(evidenceRoot,'attestations'))
      assert.equal(signatures.load(digest(readFileSync(receiptPath))),receipt.run,'Unrecognized local receipt')
      assert.equal(digest(readFileSync(join(evidenceRoot,receipt.run,'commands.log'))),receipt.log,'Development command log changed')
      if (receipt.sourceArchive) {
        const { verifySourceArchiveReference } = await import('./quality-source-archive.mjs')
        verifySourceArchiveReference(dirname(receiptPath), receipt.sourceArchive)
      }
    }
    console.log('Verified', receipt.status, receiptPath)
    process.exit(0)
  }
  if (mode === 'all' || mode === 'release-check') {
    assert.equal(counts.requiredPending, 0, 'Release coverage is incomplete')
    if (mode === 'release-check') {
      console.log('Release coverage preflight accepted')
      process.exit(0)
    }
  }
  const dev = developmentSuites(registry)
  assert.equal(new Set(dev.map(s => s.id)).size, dev.length)
  for (const check of registry.developmentChecks) assert.ok(lanes.includes(check.lane) && check.required.length)
  const before = ['all', 'regression', 'development'].includes(mode) ? identity() : undefined
  let suites = mode === 'development' ? dev : devMode ? [...registry.suites, ...registry.developmentChecks] : registry.suites
  if (mode === 'development' && process.env.APPROVAL_BASE_REF) {
    const { affectedSuites } = await import('./quality-impact.mjs')
    const ids = new Set(affectedSuites(fileURLToPath(root),process.env.APPROVAL_BASE_REF,registry).map(s=>s.id))
    suites.sort((a,b)=>Number(ids.has(b.id))-Number(ids.has(a.id)))
    console.log('Impacted checks first within each lane:',ids.size,'of',suites.length)
  }
  if (mode === 'changed') {
    assert.match(selection, /^[a-f0-9]{40}$/i, 'Affected validation requires a comparison commit SHA')
    const { affectedSuites } = await import('./quality-impact.mjs')
    const affected = new Set(affectedSuites(fileURLToPath(root), selection, registry).map(s => s.id))
    suites = suites.filter(s => affected.has(s.id))
    console.log('Selected checks', suites.map(suite => suite.id).join(', '))
  } else if (mode === 'suite') {
    suites = suites.filter(suite => suite.id === selection)
  } else if (mode === 'form') {
    const forms = registry.forms.filter(form => form.id === selection)
    if (!forms.length) throw new Error(`Unknown form: ${selection}`)
    const required = new Set(forms.flatMap(form => form.capabilities.flatMap(capability => capability.checks)))
    suites = suites.filter(suite => required.has(suite.id))
  } else if (mode === 'frontend') suites = suites.filter(suite => !isBackend(suite.lane) && suite.lane !== 'operational-runtime')
  else if (mode === 'production') suites = suites.filter(suite => ['unit', 'production'].includes(suite.lane))
  else if (!['all', 'regression', 'development'].includes(mode)) suites = suites.filter(suite => suite.lane === mode)
  if (mode === 'changed' && !suites.length) {
    console.log('Integrity verified; no executable files changed.')
    process.exit(0)
  }
  if (!suites.length) throw new Error(`No required suites selected for ${mode}`)
  await mkdir(evidenceRoot, { recursive: true })
  const lock = join(evidenceRoot, 'active')
  try { await mkdir(lock) } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error('Another approved-form validation holds the checkout lock: ' + lock)
  }
  lockDirectory = lock
  runDirectory = await mkdtemp(join(evidenceRoot, 'run-'))
  const groups = Map.groupBy(suites, suite => suite.lane)
  if (groups.has('integration') && !(process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true')) {
    assert.match(process.env.YARN_A4_LOCAL_CATALOG ?? '', /^YarnTrade_A4_Test_[a-f0-9]{32}$/,
      'Set YARN_A4_LOCAL_CATALOG to the approved existing test catalog')
    assert.match(process.env.YARN_A4_LOCAL_DATABASE_GUID ?? '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
      'Set YARN_A4_LOCAL_DATABASE_GUID to the approved existing test database GUID')
  }
  if (mode === 'development' && !process.env.DOTNET_ROLL_FORWARD &&
      (groups.has('theme-security') || groups.has('integration'))) {
    const runtimes = await run(dotnet, ['--list-runtimes'], { cwd: root })
    assert.ok(/^Microsoft\.NETCore\.App 8\./m.test(runtimes) && /^Microsoft\.AspNetCore\.App 8\./m.test(runtimes),
      'Install the .NET 8 SDK or the .NET 8 and ASP.NET Core 8 runtimes before running the development gate.')
  }
  if (mode === 'development') await run(process.execPath, ['--test',
    'tools/quality-execution.test.mjs','tools/quality-impact.test.mjs','tools/quality-identity.test.mjs'])
  // Fail on the actual interactive journey before starting the longer SQL lane.
  if (groups.has('operational-runtime') && mode === 'development' && !permanentTestSite) {
    const { withApprovedOperationalRuntime } = await import('./approved-operational-runtime.mjs')
    await withApprovedOperationalRuntime(before, env => checkNode(groups.get('operational-runtime'), env), {development:true})
    groups.delete('operational-runtime')
  }
  if (groups.has('unit')) await checkNode(groups.get('unit'))
  const browserSuites = suites.filter(suite => fixtures.includes(suite.lane))
  if (browserSuites.length) await checkFixtures(browserSuites)
  if (groups.has('production')) await checkProduction(groups.get('production'))
  for (const lane of ['theme-security', 'integration']) {
    if (groups.has(lane)) await checkBackend(groups.get(lane), lane, ['form', 'changed', 'suite', 'development'].includes(mode))
  }
  if (groups.has('operational-runtime')) {
    const { withApprovedOperationalRuntime } = await import('./approved-operational-runtime.mjs')
    const operational = () => withApprovedOperationalRuntime(before ?? identity(),
      env => checkNode(groups.get('operational-runtime'), env), {development:devMode, permanent:permanentTestSite})
    if (permanentTestSite) {
      const launcher = fileURLToPath(new URL('scripts/Invoke-GlobalTradeTest.ps1', root))
      const invoke = action => run('pwsh', ['-NoProfile','-File',launcher,'-Action',action], {cwd:root, waitForExit:action==='StartApi'})
      await invoke('StartApi')
      try { await operational() } finally { await invoke('Stop') }
    } else await operational()
  }
  if (before) assert.deepEqual(identity(), before, 'Effective source changed during validation')
  if (mode === 'all' || mode === 'development') {
    await writeReceipt(before, suites, counts, mode === 'development')
  } else console.log(`PASS central approved-form checks: ${mode}${selection ? ' ' + selection : ''}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  if (lockDirectory) await rmdir(lockDirectory)
}
