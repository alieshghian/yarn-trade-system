import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const browserFixture = process.argv.includes('--fixture')
const base = browserFixture ? process.env.FORM_TEST_URL || 'http://127.1.0.1:5173' : 'http://127.0.0.1:5175'
const { YARN_PARTNER_ACCESS, YARN_PARTNER_REFRESH, YARN_PARTNER_FIXTURE, YARN_PARTNER_EVIDENCE } = process.env
if (!browserFixture) {
  assert.ok(YARN_PARTNER_ACCESS && YARN_PARTNER_REFRESH && YARN_PARTNER_FIXTURE && YARN_PARTNER_EVIDENCE,
    'Run the guarded partner test script to provision the disposable browser fixture.')
  const health = await fetch(base + '/health/yarn-phase1b').then(response => response.json())
  assert.equal(health.database, 'YarnTrade_Phase1_20261127_173e8f')
  assert.equal(health.server.toUpperCase(), 'DESKTOP-GPMG5JH')
  assert.equal(health.databaseGuid.toLowerCase(), 'b0640345-dafc-4a46-9d63-9b9a2e168285')
}
const fixture = browserFixture ? {
  containerId: 'public-container', visibleInvoice: 'PUR-PARTNER-FIXTURE',
  privateInvoice: 'PRIVATE-FIXTURE', sharedFile: 'packing-fixture.pdf', privateFile: 'private-fixture.pdf',
} : JSON.parse(YARN_PARTNER_FIXTURE)

const evidence = YARN_PARTNER_EVIDENCE ? resolve(YARN_PARTNER_EVIDENCE) : await mkdtemp(join(tmpdir(), 'partner-table-evidence-'))
await mkdir(evidence, { recursive: true })
await writeFile(join(evidence, 'fixture.json'), JSON.stringify(fixture))
const profile = await mkdtemp(join(tmpdir(), 'yarn-partner-acceptance-'))
const chrome = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(chrome, 'Chrome or Edge is required.')
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--window-size=1800,1200',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true })
let socket
try {
  const endpoint = await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('Chrome did not start.')), 15000)
    browser.once('error', reject)
    browser.stderr.on('data', chunk => {
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk))
      if (match) { clearTimeout(deadline); resolve(match[1]) }
    })
  })
  socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let sequence = 0, sessionId
  const requests = new Map()
  const downloadStarts = new Map(), completed = []
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Browser.downloadWillBegin') downloadStarts.set(data.params.guid, data.params.suggestedFilename)
    if (data.method === 'Browser.downloadProgress' && data.params.state === 'completed') completed.push(data.params.guid)
    const request = requests.get(data.id)
    if (!request) return
    requests.delete(data.id)
    if (data.error) request.reject(new Error(data.error.message))
    else request.resolve(data.result)
  })
  const send = (method, params = {}, browserLevel = false) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { requests.delete(id); reject(new Error('Timeout: ' + method)) }, 15000)
    requests.set(id, { resolve(value) { clearTimeout(timer); resolve(value) }, reject(error) { clearTimeout(timer); reject(error) } })
    socket.send(JSON.stringify({ id, method, params, ...(!browserLevel && sessionId ? { sessionId } : {}) }))
  })
  const target = await send('Target.createTarget', { url: 'about:blank' }, true)
  sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, true)).sessionId
  await send('Page.enable')
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: evidence, eventsEnabled: true }, true)
  if (!browserFixture) await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if(location.origin===${JSON.stringify(base)}&&!sessionStorage.getItem('accessToken')){
      sessionStorage.setItem('accessToken',${JSON.stringify(YARN_PARTNER_ACCESS)});
      sessionStorage.setItem('refreshToken',${JSON.stringify(YARN_PARTNER_REFRESH)});
      sessionStorage.setItem('currentUser','partner-browser-fixture');
    }
  ` })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Browser evaluation failed.')
    return result.result.value
  }
  const pause = () => new Promise(resolve => setTimeout(resolve, 100))
  const until = async (predicate, name) => {
    const limit = Date.now() + 12000
    do {
      if (await predicate()) return
      await pause()
    } while (Date.now() < limit)
    throw new Error('Browser assertion timed out: ' + name)
  }
  const selector = expression => 'document.querySelector(' + JSON.stringify(expression) + ')'
  const visible = expression => until(() => evaluate('!!(' + selector(expression) + ')'), expression)
  const point = async (expression, factor = 0.5) => evaluate(`(async()=>{const node=${selector(expression)};
    node.scrollIntoView({block:'nearest',inline:'nearest'}); await new Promise(requestAnimationFrame);
    const r=node.getBoundingClientRect(); return {x:r.x+r.width*${factor},y:r.y+r.height/2}})()`)
  const mouse = (type, where) => send('Input.dispatchMouseEvent', { type, ...where, button: 'left', clickCount: 1 })
  const click = async expression => {
    const where = await point(expression)
    await mouse('mousePressed', where)
    await mouse('mouseReleased', where)
  }
  const download = async (trigger, extension) => {
    const index = completed.length
    await click(trigger)
    await until(() => completed.length > index, 'download ' + extension)
    const id = completed[index]
    assert.ok(downloadStarts.get(id)?.endsWith(extension))
    return readFile(join(evidence, id))
  }
  await send('Page.navigate', { url: base + (browserFixture ? '/tests/yarn-partner-report.html' : '/phase1-yarn-purchase.html?view=partner') })
  await visible('main select')
  await evaluate(`(()=>{const field=document.querySelector('main select'), id=${JSON.stringify(fixture.containerId)};
    if(field.value!==id){field.value=id;field.dispatchEvent(new Event('change',{bubbles:true}))}})()`)
  const table = id => '[data-grid-id="partner-' + id + '"]'
  const gridBodies = id => evaluate(selector(table(id) + ' tbody') + '?.textContent')
  for (const id of ['cargo', 'inventory']) {
    const grid = table(id)
    await until(async () => (await gridBodies(id))?.includes(fixture.visibleInvoice), id + ' scoped rows')
    assert.ok(!(await gridBodies(id)).includes(fixture.privateInvoice), 'Private rows are absent.')
    const headers = () => evaluate(`[...document.querySelectorAll('${grid} th[data-column]')].map(e=>[e.dataset.column,e.getBoundingClientRect().width])`)
    const original = await headers()
    const first = original[0][0], second = original[1][0]
    const grip = grid + ' th[data-column="' + first + '"] .base-grid-resizer'
    const from = await point(grip)
    await mouse('mousePressed', from)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 29, y: from.y, buttons: 1 })
    await mouse('mouseReleased', { x: from.x + 29, y: from.y })
    await until(async () => Math.abs((await headers())[0][1] - original[0][1] - 29) < 2, id + ' width')
    assert.ok((await headers()).slice(1).every((item, index) => Math.abs(item[1] - original[index+1][1]) < 1))
    const start = await point(grid + ' th[data-column="' + first + '"] .column-title', 0.5)
    const to = await point(grid + ' th[data-column="' + second + '"] .column-title', 0.82)
    await mouse('mousePressed', start)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, buttons: 1 })
    await mouse('mouseReleased', to)
    await until(async () => (await headers())[0][0] === second, id + ' column order')
    const after = await headers()
    await click(grid + ' [data-grid-tool="print"] button')
    await visible('.partner-print-surface')
    const preview = await evaluate(selector('.partner-print-surface') + '.textContent')
    assert.ok(preview.includes(fixture.visibleInvoice) && !preview.includes(fixture.privateInvoice))
    const printed = Buffer.from((await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })).data, 'base64')
    assert.ok(printed.subarray(0, 8).toString().startsWith('%PDF-1.'))
    await writeFile(join(evidence, id + '-print.pdf'), printed)
    await click('.form-document-dialog-close')
    const xlsx = await download(grid + ' [data-grid-tool="export"] button', '.xlsx')
    assert.ok(xlsx.toString().includes(fixture.visibleInvoice) && !xlsx.toString().includes(fixture.privateInvoice))
    await writeFile(join(evidence, id + '.xlsx'), xlsx)
    assert.equal(await evaluate('document.querySelectorAll(' + JSON.stringify(grid + ' [data-grid-tool="pdf"] button') + ').length'), 1)
    const pdf = await download(grid + ' [data-grid-tool="pdf"] button', '.pdf')
    assert.ok(pdf.subarray(0, 8).toString().startsWith('%PDF-1.') && pdf.includes(Buffer.from('/DCTDecode')))
    await writeFile(join(evidence, id + '.pdf'), pdf)
    await send('Page.reload')
    await visible('main select')
    await evaluate(`(()=>{const field=document.querySelector('main select'), id=${JSON.stringify(fixture.containerId)};
      if(field.value!==id){field.value=id;field.dispatchEvent(new Event('change',{bubbles:true}))}})()`)
    await visible(grid + ' thead')
    assert.deepEqual(await headers(), after)
    console.log('PASS ' + id + ': partner scope, isolated resize, persistent order, Excel, print preview, PDF')
  }
  await until(() => evaluate('!![...document.querySelectorAll("main li button")].find(button=>button.textContent==='
    + JSON.stringify(fixture.sharedFile) + ')'), 'authorized packing list')
  assert.ok(!await evaluate('document.body.textContent.includes(' + JSON.stringify(fixture.privateFile) + ')'))
  const fileLink = 'main li button'
  const packing = await download(fileLink, '.pdf')
  assert.ok(packing.subarray(0, 8).toString().startsWith('%PDF-1.'))
  await writeFile(join(evidence, 'packing-list.pdf'), packing)
  console.log('PASS partner packing-list download. Private file absent.')
} finally {
  socket?.close()
  browser.kill()
}
