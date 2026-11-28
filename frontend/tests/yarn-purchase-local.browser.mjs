import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [fixtureFile, evidenceFile] = process.argv.slice(2)
const fixture = JSON.parse(await readFile(fixtureFile, 'utf8'))
const base = 'http://127.0.0.1:5175'
const identity = await fetch('http://127.0.0.1:5224/health/yarn-purchase-restore').then(response => response.json())
assert.equal(identity.databaseGuid, '477634b1-6254-44ce-9656-0a9ce6d36c86')
const chrome = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(chrome, 'Chrome or Edge is required')
const profile = await mkdtemp(join(tmpdir(), 'yarn-purchase-local-'))
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--window-size=1800,1200',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true })
let socket
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Browser startup timed out')), 12000)
    browser.once('error', reject)
    browser.stderr.on('data', chunk => {
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk))
      if (match) { clearTimeout(timeout); resolve(match[1]) }
    })
  })
  socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let seq = 0
  let sessionId
  let step = 'starting'
  let reloading = false
  let unexpectedDialog
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const answer = JSON.parse(data)
    pending.get(answer.id)?.(answer)
    if (answer.method === 'Page.javascriptDialogOpening') {
      const expected = reloading && answer.params.type === 'beforeunload'
      if (!expected) unexpectedDialog = answer.params.type
      void cdp('Page.handleJavaScriptDialog', { accept: expected })
    }
  })
  const cdp = (method, params = {}, browserLevel = false) => new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timed out at ' + step)) }, 10000)
    pending.set(id, answer => {
      clearTimeout(timer)
      pending.delete(id)
      if (answer.error) reject(new Error(answer.error.message))
      else resolve(answer.result)
    })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId && !browserLevel ? { sessionId } : {}) }))
  })
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' }, true)
  ;({ sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }, true))
  const evaluate = async expression => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? expression)
    return result.result.value
  }
  const until = async (expression, label) => {
    step = label
    for (let retry = 0; retry < 180; retry++) {
      if (await evaluate(expression)) return
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error(label + ' timed out')
  }
  const press = async (key, code, windowsVirtualKeyCode) => {
    await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode })
  }
  await cdp('Page.enable')
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.origin === ${JSON.stringify(base)} && !sessionStorage.getItem('accessToken')) {
      const request = new XMLHttpRequest();
      request.open('GET', '/api/auth/development-session', false);
      request.send();
      if (request.status === 200) {
        const value = JSON.parse(request.responseText);
        sessionStorage.setItem('accessToken', value.accessToken);
        sessionStorage.setItem('refreshToken', value.refreshToken);
        sessionStorage.setItem('currentUser', 'yarn-purchase-browser-test');
      }
    }` })
  step = 'initial navigation'
  await cdp('Page.navigate', { url: base + '/?form=commerce&invoice=' + fixture.invoiceId })
  await until('!!document.querySelector(".yarn-purchase-candidate .base-grid-virtual-row[data-record-id]")', 'operational item grid')
  await until('[...document.querySelectorAll(".yarn-purchase-candidate [data-column=lineAmount]")].some(node => node.textContent === "12,345,678,901,234.123456")', 'exact displayed CNY')
  await until('[...document.querySelectorAll(".yarn-purchase-candidate input")].some(node => node.value === "TEST-DISPATCH-EDIT")', 'saved dispatch reference')
  assert.equal(await evaluate('!!document.querySelector(".yarn-purchase-candidate [data-action-id=demo-save]")'), false)
  await evaluate('document.querySelector(".yarn-purchase-candidate .base-grid-table-wrap").focus()')
  await press(' ', 'Space', 32)
  await until('!!document.querySelector("[role=dialog] [data-action-id=demo-save] button")', 'Space opens Create with F3')
  await press('Escape', 'Escape', 27)
  await until('!document.querySelector("[role=dialog] [data-action-id=demo-save]")', 'Escape removes Save')
  const grid = '.yarn-purchase-candidate .base-grid-table-wrap'
  await evaluate(`document.querySelector(${JSON.stringify(grid)}).scrollTop = 100000`)
  await until('[...document.querySelectorAll(".yarn-purchase-candidate .base-grid-virtual-row[data-record-id]")].some(row => +row.dataset.gridIndex > 1000)', 'SQL page requested by browser scroll')
  const bounded = await evaluate(`(() => {
    const wrap = document.querySelector(${JSON.stringify(grid)});
    const header = wrap.querySelector('thead');
    const headCell = header.querySelector('th');
    const viewport = wrap.getBoundingClientRect();
    const row = [...wrap.querySelectorAll('tr[data-record-id]')].find(item => {
      const rect = item.getBoundingClientRect();
      return rect.top >= headCell.getBoundingClientRect().bottom && rect.bottom <= viewport.bottom;
    });
    if (!row) return { rows: 0 };
    const x = viewport.right - 25, y = row.getBoundingClientRect().top + 8;
    return { rows: wrap.querySelectorAll('tr[data-record-id]').length,
      sticky: getComputedStyle(headCell).position === 'sticky' && Math.abs(headCell.getBoundingClientRect().top - viewport.top) < 4,
      rowId: row.dataset.recordId, x, y,
      options: !!header.querySelector('button'), scrollTop: wrap.scrollTop };
  })()`)
  assert.ok(bounded.rows > 0 && bounded.rows < 100, JSON.stringify(bounded))
  assert.ok(bounded.sticky && bounded.options && bounded.scrollTop > 0, JSON.stringify(bounded))
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', { type, x: bounded.x, y: bounded.y, button: 'left', clickCount: 1 })
  await until(`!!document.querySelector(".yarn-purchase-candidate tr[data-record-id='${bounded.rowId}'][aria-selected=true]")`, 'selected SQL row')
  step = 'selecting the draft'
  await evaluate(`(() => {
    const picker = document.querySelector('.yarn-purchase-candidate select[aria-label="فاکتور خرید"]');
    picker.value = ${JSON.stringify(fixture.browserDraftId)};
    if (!picker.value) throw new Error('Synthetic draft is missing from the invoice list');
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await until('!!document.querySelector(".yarn-purchase-candidate [data-action-id=edit-person] button:not(:disabled)")', 'editable saved draft')
  await evaluate('document.querySelector(".yarn-purchase-candidate .base-grid-table-wrap").focus()')
  await press('Insert', 'Insert', 45)
  await until('!!document.querySelector("[role=dialog] input[name=supplierDispatchReference]")', 'Insert opens draft editor')
  await evaluate('(() => {const input = document.querySelector("[role=dialog] input[name=supplierDispatchReference]"); input.focus(); input.select()})()')
  const savedReference = 'TEST-PHYSICAL-F3-' + Date.now()
  await cdp('Input.insertText', { text: savedReference })
  await press('F3', 'F3', 114)
  await until('!document.querySelector("[role=dialog] [data-action-id=demo-save]")', 'F3 saves and closes')
  step = 'reloading the saved draft'
  const beforeReload = await evaluate('performance.timeOrigin')
  reloading = true
  await cdp('Page.reload')
  await until('performance.timeOrigin !== ' + beforeReload + ' && [...document.querySelectorAll(".yarn-purchase-candidate input")].some(node => node.value === ' + JSON.stringify(savedReference) + ')', 'F3 persisted after reload')
  assert.equal(unexpectedDialog, undefined)
  const evidence = { formId: fixture.formId, releaseId: fixture.releaseId, digest: fixture.digest,
    invoiceId: fixture.invoiceId, exactCnyDisplay: true, headerReloaded: true, saveVisibilityAndShortcuts: true,
    remoteDataRows: fixture.rows, renderedRows: bounded.rows, stickyHeader: true, rowSelection: true, physicalF3SaveAndReload: true }
  if (evidenceFile) await writeFile(evidenceFile, JSON.stringify(evidence, null, 2))
  console.log(evidence)
} finally {
  socket?.close()
  browser.kill()
}
