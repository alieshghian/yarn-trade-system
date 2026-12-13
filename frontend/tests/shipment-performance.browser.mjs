import { connectChromeDevTools } from './chrome-devtools.mjs'
import assert from 'node:assert/strict'
import { assertControlledInvoicePerformance, screenInvoicePerformance, screenShipmentPerformance } from './shipment-performance.scenarios.mjs'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against the local Development frontend and API.
const base = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const optimized = process.env.FORM_TEST_OPTIMIZED_PERFORMANCE === '1'
if (optimized) {
  assert.equal(base, 'http://127.0.0.1:5175', 'Optimized acceptance requires the permanent test UI')
  assert.equal(process.env.FORM_TEST_CONTROLLED_PERFORMANCE, '1')
  assert.ok(process.argv.includes('--controlled-only'), 'Use the controlled fixture in the optimized build')
  const fixture = await fetch(base + '/tests/grid-reset-validation.html', { signal: AbortSignal.timeout(10000) })
  assert.ok(fixture.ok && (await fixture.text()).includes('/assets/'), 'The fixture must come from the optimized build')
}
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER')
const temporaryRoot = resolve(tmpdir())
const profile = resolve(await mkdtemp(join(temporaryRoot, 'yarn-registered-preview-test-')))
assert.ok(profile.startsWith(temporaryRoot + sep), 'Browser profile must remain in the temporary directory')
const controlledTrace = process.env.FORM_TEST_CONTROLLED_PERFORMANCE === '1' ? join(profile,'invoice-compositor.json') : undefined
const traceOptions = controlledTrace ? ['--trace-startup=devtools.timeline,disabled-by-default-devtools.timeline.frame',
  '--trace-startup-format=json','--trace-startup-duration=180','--trace-startup-file='+controlledTrace] : []
const browser = spawn(executable, [...traceOptions,'--headless=new', '--no-first-run', '--no-default-browser-check', ...(process.env.FORM_TEST_CONTROLLED_PERFORMANCE === '1' ? [] : ['--disable-gpu']), '--window-size=1600,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket, session, sequence = 0
const pending = new Map(), errors = []
const pause = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms))

try {
  socket = await connectChromeDevTools(browser, profile, executable)
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text)
    const call = pending.get(data.id)
    if (call) { pending.delete(data.id); data.error ? call.reject(new Error(JSON.stringify(data.error))) : call.resolve(data.result) }
  })
  const send = (method, params = {}, browserLevel = false) => new Promise((resolveCall, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 20000)
    pending.set(id, { resolve: value => { clearTimeout(timer); resolveCall(value) }, reject: error => { clearTimeout(timer); reject(error) } })
    socket.send(JSON.stringify({ id, method, params, ...(!browserLevel && session ? { sessionId: session } : {}) }))
  })
  const target = await send('Target.createTarget', { url: 'about:blank' }, true)
  session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, true)).sessionId
  await send('Runtime.enable'); await send('Page.enable')
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      .catch(error => { throw new Error('Browser evaluation failed: '+expression+' — '+error.message, {cause:error}) })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async (expression, label) => {
    const deadline = Date.now() + 35000
    while (Date.now() < deadline) {
      try { if (await evaluate("Boolean("+expression+")")) return }
      catch (error) { if (!/Inspected target navigated|Execution context was destroyed|Cannot find context/i.test(String(error))) throw error }
      await pause(100)
    }
    throw new Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(0,1500)'))
  }

  if (process.argv.includes('--shipping')) {
    await screenShipmentPerformance({ base, send, evaluate, until, socket })
  } else {
    await send('Page.navigate', { url: base + '/tests/grid-reset-validation.html' })
    await until("document.querySelector('#local [data-column=name]')", 'existing synthetic fixture host')
    if (optimized) await until("window.shipmentPerformanceFixture", "compiled invoice fixture")
    else await evaluate("import('/tests/shipment-performance.fixture.tsx').then(module=>{window.shipmentPerformanceFixture=module})")
    const controlled = process.env.FORM_TEST_CONTROLLED_PERFORMANCE === '1'
    const onlyControlled = process.argv.includes('--controlled-only')
    if (onlyControlled) assert.ok(controlled,'Controlled acceptance must be explicitly enabled')
    if (!onlyControlled) await screenInvoicePerformance({ send, evaluate, until })
    if (controlled) {
      if (!onlyControlled) {
        await send('Page.navigate', { url: base + '/tests/grid-reset-validation.html' })
        await until("document.querySelector('#local [data-column=name]')", 'controlled fixture host')
        await evaluate("import('/tests/shipment-performance.fixture.tsx').then(module=>{window.shipmentPerformanceFixture=module})")
      }
      const readTrace = async () => {
        const closed = new Promise(resolve=>browser.once('close',resolve))
        const closing = send('Browser.close',{},true).catch(()=>{})
        let timer
        try {
          await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Browser did not flush compositor trace on close')),15000)})])
          return JSON.parse(await readFile(controlledTrace,'utf8')).traceEvents
        } finally {clearTimeout(timer);void closing}
      }
      await assertControlledInvoicePerformance({send,evaluate,until,readTrace})
    }
  }
  assert.deepEqual(errors, [])
} finally {
  socket?.close()
  browser.kill()
  await pause(900)
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
