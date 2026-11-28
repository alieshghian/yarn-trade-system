import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = process.env.FORM_TEST_URL ?? 'http://127.1.0.1:5173'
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
  let unexpectedDialog
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const answer = JSON.parse(data)
    pending.get(answer.id)?.(answer)
    if (answer.method === 'Page.javascriptDialogOpening') {
      unexpectedDialog = answer.params.type
      void cdp('Page.handleJavaScriptDialog', { accept: false })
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
      try { if (await evaluate(expression)) return }
      catch (error) { if (!/navigated|context was destroyed|Cannot find context/i.test(error.message)) throw error }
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
  // Use read-only browser checks. Never press Save against the live database.
  const [releasePath, registrationPath, isolatedInvoiceId, packingListFixture] = process.argv.slice(2)
  assert.ok(releasePath && registrationPath, 'Pass the immutable server handoff and its menu registration')
  const readArtifact = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
  const release = await readArtifact(releasePath)
  const registration = (await readArtifact(registrationPath)).snapshot
  const digest = createHash('sha256').update(JSON.stringify(release.snapshot, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)).digest('hex')
  assert.equal(registration.state, 'registered')
  assert.equal(release.snapshot.form.id, registration.formId)
  assert.equal(release.releaseId, registration.releaseId)
  assert.equal(digest, release.digest)
  assert.equal(digest, registration.handoff.digest)
  assert.equal(release.snapshot.integrationHandoff.releaseId, registration.releaseId)
  assert.ok(releasePath.endsWith(registration.handoff.backupId + '.json'))
  console.log('PASS: server release, registration and SHA-256 match')
  if (isolatedInvoiceId) {
    const source = `sessionStorage.setItem('approvedTestDocument', ${JSON.stringify(JSON.stringify(release.snapshot.recoverySnapshot))})`
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source })
    await cdp('Page.navigate', { url: base + '/tests/yarn-approved-local.html?invoice=' + encodeURIComponent(isolatedInvoiceId) })
    await until('document.querySelector("[data-field-id=internalNumber] input")?.value?.startsWith("CBM-")', 'approved invoice fetched from isolated SQL')
    await evaluate('document.querySelector(".laboratory-form-frame-area").focus()')
    await press(' ', 'Space', 32)
    await until('document.querySelector("[data-runtime-mode]")?.dataset.runtimeMode === "create"', 'inline create mode')
    assert.equal(await evaluate('document.querySelector("[role=dialog]") === null'), true)
    await press('Escape', 'Escape', 27)
    await until('document.querySelector("[data-runtime-mode]")?.dataset.runtimeMode === "view" && document.querySelector("[data-field-id=internalNumber] input")?.value?.startsWith("CBM-")', 'cancel restores the previous invoice in place')
    await evaluate('document.querySelector(".laboratory-form-frame-area").focus()')
    await press('Insert', 'Insert', 45)
    await until('document.querySelector("[data-runtime-mode]")?.dataset.runtimeMode === "edit"', 'inline edit')
    await evaluate('document.querySelector("[data-field-id=externalInvoiceNumber] input").focus()')
    await press('Enter', 'Enter', 13)
    const expectedField = release.snapshot.form.schema.fields.find(field => field.focusOrder === 4)?.id
    assert.equal(await evaluate('document.activeElement.closest("[data-field-id]")?.dataset.fieldId'), expectedField)
    const reference = `document.querySelector('[data-field-id="${expectedField}"] input')`
    const marker = `E2E-${Date.now()}`
    await evaluate(`${reference}.select()`)
    await cdp('Input.insertText', { text: marker })
    await press('F3', 'F3', 114)
    await until('!!document.querySelector("[role=dialog][aria-label=\\"کرایه حمل کانتینرها\\"]")', 'F3 opens only freight dialog')
    assert.equal(await evaluate(`(() => { const dialog = document.querySelector('[role=dialog]'); return dialog.textContent.includes('USD') && !dialog.querySelector('select') })()`), true, 'Freight entry must have a fixed USD denomination')
    await evaluate(`document.querySelector('[role=dialog] button[type=submit]').click()`)
    await until('document.querySelector("[data-runtime-mode]")?.dataset.runtimeMode === "view"', 'save through real API')
    await evaluate('window.__oldPurchaseDocument = true')
    await cdp('Page.reload')
    await until(`!window.__oldPurchaseDocument && ${reference}?.value === ${JSON.stringify(marker)}`, 'saved header survives SQL reload')
    assert.ok(await evaluate('document.querySelectorAll("[data-invoice-summary-card]").length > 0'), await evaluate(`JSON.stringify({
      sections:[...document.querySelectorAll('[data-document-section-id]')].map(node=>node.dataset.documentSectionId),
      invoice:!!document.querySelector('.laboratory-entry-invoice'),
      body:document.body.innerText.slice(0,850)
    })`))
    console.log('PASS: approved component surface, inline Space, ordered Enter, freight dialog, real F3 save and SQL reload')
    const fields = release.snapshot.designerDraft.sectionCanvases['demo.header'].fields
    const rects = await evaluate(`(() => [...document.querySelectorAll('[data-section-id="demo.header"] [data-field-id]')].flatMap(field =>
      ['input', 'label'].flatMap(part => {
        const node = field.querySelector('.designer-' + part + '-part');
        if (!node || !node.getClientRects().length) return [];
        const {x, y, width, height} = node.getBoundingClientRect();
        return [{id:field.dataset.fieldId, part, left:x, top:y, width, height}];
      })))()`)
    const comparable = rects.filter(rect => fields[rect.id]?.[rect.part])
    const origin = comparable.find(rect => rect.id === 'internalNumber' && rect.part === 'input')
    assert.ok(origin && comparable.length >= 10, 'The approved editor and field parts must be visible')
    const expectedOrigin = fields[origin.id][origin.part]
    const deviations = comparable.flatMap(rect => {
      const expected = fields[rect.id][rect.part];
      return ['left', 'top', 'height', 'width'].flatMap(key => {
        const offset = key === 'left' || key === 'top' ? origin[key] - expectedOrigin[key] : 0
        const delta = Math.abs(rect[key] - expected[key] - offset)
        return delta > 0.1 ? [{ field:rect.id, part:rect.part, key, delta }] : []
      })
    })
    assert.deepEqual(deviations, [], 'Editor geometry must match the approved section Canvas')
    console.log(`PASS: ${comparable.length} field parts match the approved section Canvas`)
    if (packingListFixture) {
      await until('!!document.querySelector(".invoice-container-documents-trigger")', 'allocated container document button')
      const number = await evaluate('document.querySelector(".invoice-container-documents-trigger").parentElement.querySelector("[data-invoice-container]").dataset.invoiceContainer')
      const documentButton = `document.querySelector('[data-invoice-container="'+CSS.escape(${JSON.stringify(number)})+'"]')?.parentElement.querySelector('.invoice-container-documents-trigger')`
      const openPacking = async () => {
        await until(`!!(${documentButton})`, 'same allocated container document button')
        await evaluate(`(${documentButton}).click()`)
        await until(`!!document.querySelector('[role=dialog] [aria-label^="پکینگ لیست"]')`, 'existing packing-list control')
        await evaluate(`document.querySelector('[role=dialog] [aria-label^="پکینگ لیست"]').click()`)
      }
      await openPacking()
      const { root } = await cdp('DOM.getDocument')
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '.attachment-manager input[type=file]' })
      assert.ok(nodeId, 'Packing-list file picker is present')
      await cdp('DOM.setFileInputFiles', { nodeId, files: [packingListFixture] })
      const fileName = packingListFixture.split(/[\\/]/).at(-1)
      const found = `[...document.querySelectorAll('[data-attachment-file]')].some(button => button.textContent === ${JSON.stringify(fileName)})`
      await until(found, 'packing list persisted through the API')
      await evaluate('window.__oldPurchaseDocument = true')
      await cdp('Page.reload')
      await until('!window.__oldPurchaseDocument && !!document.querySelector(".invoice-container-documents-trigger")', 'reload the saved invoice')
      await openPacking()
      await until(found, 'packing list reloads from SQL')
      console.log('PASS: packing list upload and reload through the approved shared control')
    }
  } else {
  await cdp('Page.navigate', { url: base + '/?form=commerce' })
  await until(`Boolean(document.querySelector('.form-tab-pane.active .base-grid-table-wrap')
    && document.querySelector('.form-tab-pane.active :is([data-action-id="new-person"] button, button[data-action-id="new-person"]):not([disabled])'))`, 'purchase grid and its New action')
  const snapshot = await evaluate(`(() => ({
    extraWorkflowBar: Boolean(document.querySelector('.form-tab-pane.active .yarn-purchase-candidate-actions')),
    rollups: Boolean(document.querySelector('.form-tab-pane.active [data-invoice-summary-card]')),
  }))()`)
  await evaluate('document.querySelector(".form-tab-pane.active .base-grid-table-wrap").focus()')
  await press(' ', 'Space', 32)
  await until(`Boolean(document.querySelector('.form-tab-pane.active [data-entry-active="true"], [role="dialog"], [data-action-id="demo-save"]:not([disabled])'))`, 'Space enters create mode')
  const create = await evaluate(`(() => ({
    dialog: document.querySelector('[role="dialog"]')?.getAttribute('aria-label') ?? null,
    focusField: document.activeElement?.closest('[data-field-id]')?.getAttribute('data-field-id') ?? null,
    inlineEntry: Boolean(document.querySelector('.form-tab-pane.active [data-entry-active="true"]')),
  }))()`)
  console.log(JSON.stringify({ ...snapshot, ...create }))
  const failures = []
  if (snapshot.extraWorkflowBar) failures.push('unapproved workflow bar')
  if (!snapshot.rollups) failures.push('approved invoice summary cards are missing')
  if (create.dialog || unexpectedDialog) failures.push('Space opened an extra dialog')
  if (!create.inlineEntry) failures.push('Space did not enable inline entry')
  const firstField = release.snapshot.form.schema.fields
    .filter(field => !field.readOnly && field.kind !== 'hidden' && Number.isFinite(field.focusOrder))
    .sort((a, b) => a.focusOrder - b.focusOrder)[0]?.id
  if (create.focusField !== firstField) failures.push('initial focus differs from approved Enter order')
  assert.deepEqual(failures, [], 'Approved purchase surface and inline-create contract')
  }
} finally {
  socket?.close()
  browser.kill()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
}
