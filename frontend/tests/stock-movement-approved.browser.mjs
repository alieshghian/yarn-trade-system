import { reportToolbarIssues, verifyCalendarLockBadge, verifyReportToolbarDrag } from './report-toolbar.scenarios.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against `npm run preview`; the browser profile and workspace are disposable.
const base = process.env.APP_TEST_URL || 'http://127.1.0.1:5173'
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER')
const temporaryRoot = resolve(tmpdir())
const profile = resolve(await mkdtemp(join(temporaryRoot, 'yarn-lazy-test-')))
assert.ok(profile.startsWith(temporaryRoot + sep), 'Browser profile must remain in the temporary directory')
const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket, session, sequence = 0
const pending = new Map(), errors = [], ledgerQueries = []
const pause = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms))

try {
  const endpoint = await new Promise((resolveEndpoint, reject) => {
    let logs = ''
    const timer = setTimeout(() => reject(new Error('Chrome did not expose DevTools: ' + logs)), 15000)
    browser.once('exit', code => { clearTimeout(timer); reject(new Error('Chrome startup exited ' + code + ': ' + logs)) })
    browser.once('error', reject)
    browser.stderr.on('data', chunk => {
      logs += String(chunk)
      const match = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) { clearTimeout(timer); resolveEndpoint(match[1]) }
    })
  })
  socket = new WebSocket(endpoint)
  await new Promise((resolveOpen, reject) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog',{accept:true});
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text)
    if (data.method === 'Network.requestWillBeSent' && data.params.request.url.includes('/api/reports/stock/activity/query')) {
      const body = data.params.request.postData
      if (body) ledgerQueries.push(JSON.parse(body))
    }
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
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable')
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async (expression, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) { if (await evaluate(expression)) return; await pause(100) }
    throw new Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(0,1500)'))
  }



  const health = await fetch('http://127.0.0.1:5224/health/yarn-purchase-restore').then(response => response.json())
  assert.equal(health.database, 'YarnTrade_LocalPurchaseRestore_ac221c709d')
  const login = await fetch(base + '/api/auth/development-session', { headers: { Origin: base } })
  assert.ok(login.ok)
  const { accessToken } = await login.json()
  assert.ok(accessToken)
  const get = async (path, body) => {
    const response = await fetch(base + '/api/reports/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(response.ok, path + ': ' + response.status)
    return response.json()
  }
  const data = await get('stock/activity/query', { pageSize: 1 })
  const code = data.items[0]?.code
  assert.ok(code, 'The restored reporting fixture must have real stock movement')
  const scope = 'stock/activity/query?' + new URLSearchParams({ code })
  const [ascending, descending, incoming, options, empty] = await Promise.all([
    get(scope, { pageSize: 1, sort: [{ id: 'date', direction: 'asc' }] }),
    get(scope, { pageSize: 1, sort: [{ id: 'date', direction: 'desc' }] }),
    get(scope + '&movement=incoming', { pageSize: 5 }),
    get(scope, { optionsColumn: 'Warehouse' }),
    get(scope, { search: 'no-stock-movement-for-this-search-63c5', searchMode: 'exact' }),
  ])
  assert.equal(ascending.items.length, 1)
  assert.equal(descending.items.length, 1)
  assert.ok(ascending.items[0].date <= descending.items[0].date)
  assert.ok(incoming.items.every(row => row.incoming > 0))
  assert.ok(options.filterValues?.length, 'Server column values are available')
  assert.equal(empty.total, 0)
  if (ascending.total > 1) {
    const next = await get(scope, { pageSize: 1, page: 2, sort: [{ id: 'date', direction: 'asc' }] })
    assert.notEqual(next.items[0].id, ascending.items[0].id)
  }
  const injection = 'sessionStorage.setItem("accessToken",' + JSON.stringify(accessToken) + ')'
  await send('Page.addScriptToEvaluateOnNewDocument', { source: injection })
  await send('Page.navigate', { url: base + '/tests/stock-movement-approved.html?code=' + encodeURIComponent(code) })
  const dialog = "document.querySelector('.stock-movement-approved')"
  await until('!!' + dialog + '?.querySelector("tbody tr[data-row-key],tbody tr td[data-column=incoming]")', 'Real stock grid rendered')
  const metrics = () => evaluate('(()=>{ const d='+dialog+', p=d.querySelector("[data-report-row-id]"), r=p.getBoundingClientRect();const fields=[...p.querySelectorAll("[data-field-id] > :is(.designer-input-part,.designer-label-part)")].map(e=>{const b=e.getBoundingClientRect();return {id:e.parentElement.dataset.fieldId,l:b.left-r.left,t:b.top-r.top,w:b.width,h:b.height}});return {fields,width:r.width,height:r.height,release:d.querySelector("[data-design-release]").dataset.designRelease,tools:[...d.querySelectorAll("[data-grid-tool]")].map(e=>e.dataset.gridTool), rows:d.querySelectorAll("tbody tr").length};})()')
  const initial = await metrics()
  assert.equal(initial.release, 'de7f9545-9e17-49e9-9901-80fbd134d9d6')
  assert.ok(initial.rows >= 1 && initial.rows <= 100)
  assert.equal(initial.fields.length, 6)
  for (const tool of ['export', 'pdf', 'print']) assert.ok(initial.tools.includes(tool))
  for (const box of initial.fields) assert.ok(box.l >= -1 && box.l+box.w <= initial.width+1, JSON.stringify(box))
  const checkedGeometry = await evaluate(`(async () => {
    const { default: design } = await import('/src/forms/stock-movement-approved-presentation.json')
    const { fitStockMovementFilters } = await import('/src/forms/stockMovementPresentation.ts')
    const panel = document.querySelector('.stock-movement-approved [data-report-row-id]')
    const root = panel.querySelector('.stock-movement-approved-fields').getBoundingClientRect()
    const ids = design.fields.map(field => field.id).filter(id => !["incoming", "outgoing"].includes(id))
    const { canvas, shift } = fitStockMovementFilters(design.canvas, panel.clientWidth, true, ids, true)
    const fields = canvas.fields
    const originY = Math.min(0, fields.dateFrom.input.top - 22, ...Object.values(fields).map(box => box.label.top))
    const issues = []
    for (const id of ids) {
      for (const part of ['input','label']) {
        const expected = { ...fields[id][part] }
        if (part === 'input' && id === 'dateRangeEnabled')
          expected.top = fields[id].label.top + (fields[id].label.height - expected.height) / 2
        const rect = panel.querySelector('[data-field-id=' + id + '] .designer-' + part + '-part').getBoundingClientRect()
        const actualBox = [rect.left-root.left, rect.top-root.top, rect.width, rect.height]
        const expectedBox = [expected.left+shift, expected.top-originY, expected.width, expected.height]
        if (expectedBox.some((n,i)=>Math.abs(n-actualBox[i])>0.1)) issues.push({ id, part, actualBox, expectedBox })
      }
    }
    const parts = id => Array.from(panel.querySelectorAll('[data-field-id=' + id + '] > :is(.designer-input-part,.designer-label-part)')).map(node => node.getBoundingClientRect())
    const overlapping = (a,b) => a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1
    const overlap = ['dateFrom','dateTo'].some(id => parts(id).some(date=>parts('dateRangeEnabled').some(range=>overlapping(date,range))))
    return { issues, overlap }
  })()`)
  assert.deepEqual(checkedGeometry.issues, [], 'Every approved field and label matches its projected Canvas rectangle')
  assert.equal(checkedGeometry.overlap, false, 'The date range control stays clear of both endpoints')
  const toolbarIssues = `(${reportToolbarIssues.toString()})(${dialog})`
  const totalsLayout = toolbarIssues+'.length===0'
  await until(totalsLayout,'initial totals track their columns and clear the filters').catch(async error=>{
    throw new Error((await evaluate(toolbarIssues)).join('; '),{cause:error})
  })
  await verifyReportToolbarDrag(evaluate,send,dialog)
  const totalsToolbar = dialog + '.querySelector(".grid-toolbar:has([data-total-anchor])")'
  const toolbarHeight=await evaluate(totalsToolbar+'.getBoundingClientRect().height')
  const pointFor = target => evaluate(`(()=>{const rect=${target}.getBoundingClientRect();return {x:rect.x+rect.width/2,y:rect.y+rect.height/2}})()`)
  const clickAt = async target => {
    const point=await pointFor(target)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point})
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    const visiblePoint=`(()=>{const button=${target};const r=button.getBoundingClientRect()
      const x=r.left+r.width/2,y=r.top+r.height/2
      return button.contains(document.elementFromPoint(x,y))?{x,y}:false
    })()`
    await until(visiblePoint,'the physical pointer can reach '+target)
    const settled=await evaluate(visiblePoint)
    assert.ok(settled,'the pointer target remains visible')
    for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...settled})
  }
  const resizeTotalColumn = async (id,delta) => {
    const grip=dialog+`.querySelector('th[data-column="${id}"] .base-grid-resizer')`
    await evaluate(grip+'.scrollIntoView({block:"nearest",inline:"nearest"})')
    const previous=await evaluate(grip+'.getAttribute("aria-valuenow")')
    const point=await pointFor(grip)
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point})
    const moved={x:point.x+delta,y:point.y}
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...moved})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...moved})
    await until(grip+'.getAttribute("aria-valuenow")!=='+JSON.stringify(previous),'column width really changed: '+id)
    await until(totalsLayout,'totals follow resize of '+id)
    assert.ok(Math.abs((await evaluate(totalsToolbar+'.getBoundingClientRect().height'))-toolbarHeight)<1,'horizontal resize leaves the toolbar height fixed')
  }
  await resizeTotalColumn('incoming',-140)
  await resizeTotalColumn('outgoing',115)
  const searchGeometry = () => evaluate(`(() => {
    const search = ${dialog}.querySelector('.grid-search-panel')
    const field = search.querySelector('input[type="search"]').getBoundingClientRect()
    const button = search.querySelector('button.grid-search-reverse').getBoundingClientRect()
    return { gap: field.left - button.right, centerDelta: (field.top + field.bottom - button.top - button.bottom) / 2 }
  })()`)
  const wideSearch = await searchGeometry()
  assert.ok(Math.abs(wideSearch.centerDelta) < 1 && wideSearch.gap >= 0 && wideSearch.gap <= 10, JSON.stringify(wideSearch))
  const toggles = await evaluate(`['incoming','outgoing'].map(id => {
    const control = ${dialog}.querySelector('[data-field-id=' + id + ']')
    const input = control.querySelector('input[type="checkbox"]')
    const label = control.querySelector('.designer-label-part')
    const tick = input.getBoundingClientRect(), text = label.getBoundingClientRect()
    return { id, centerDelta: (tick.top + tick.bottom - text.top - text.bottom) / 2,
      widthScale: tick.width / Number.parseFloat(getComputedStyle(input).width) }
  })`)
  for (const toggle of toggles) {
    assert.ok(Math.abs(toggle.centerDelta) < 1, JSON.stringify(toggle))
    assert.ok(Math.abs(toggle.widthScale - 1.2) < 0.02, JSON.stringify(toggle))
  }
  assert.deepEqual(await evaluate('['+['incoming','outgoing'].map(id=>'getComputedStyle('+dialog+'.querySelector("tbody tr[data-record-id] td[data-column='+id+']")).backgroundColor').join(',')+']'), ['rgb(216, 239, 207)', 'rgb(249, 227, 216)'])
  const gregorian = await evaluate(dialog + '.querySelector("[data-field-id=dateFrom] [data-calendar-kind=gregorian] .laboratory-calendar-label").textContent')
  assert.equal(gregorian, 'Date')
  assert.equal(await evaluate('!!' + dialog + '.querySelector("[data-field-id=dateTo] .laboratory-calendar-label")'), false)
  const movementAmounts = await evaluate('Array.from('+dialog+'.querySelectorAll("tbody tr[data-record-id]")).map(row=>["incoming","outgoing"].map(key=>row.querySelector("td[data-column="+key+"]")?.innerText.trim()))')
  assert.ok(movementAmounts.length && movementAmounts.every(amounts=>amounts.filter(Boolean).length===1), JSON.stringify(movementAmounts))
  if (process.env.STOCK_MOVEMENT_SCREENSHOT) {
    const { writeFile } = await import('node:fs/promises')
    const shot = await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
    await writeFile(process.env.STOCK_MOVEMENT_SCREENSHOT,Buffer.from(shot.data,'base64'))
  }
  const unobscured = () => evaluate('(()=>{const d='+dialog+';return ["dateFrom","dateTo","dateRangeEnabled","incoming","outgoing"].map(id=>{const f=d.querySelector("[data-field-id="+id+"]");const part=f.querySelector("input[type=checkbox],.laboratory-date-conversion");const b=part.getBoundingClientRect();const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return {id,hit:hit?.closest("[data-field-id]")?.dataset.fieldId??hit?.closest("[data-toolbar-part]")?.dataset.toolbarPart??hit?.className}})})()')
  assert.deepEqual((await unobscured()).filter(item=>item.id!==item.hit), [], 'Every filter is visible and clickable above the toolbar layers')
  const range = dialog + '.querySelector("[data-field-id=dateRangeEnabled] input")'
  const pressSpace = async () => {
    const key = {key:' ',code:'Space',windowsVirtualKeyCode:32}
    await send('Input.dispatchKeyEvent',{type:'keyDown',text:' ',unmodifiedText:' ',...key})
    await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
  }
  const searchField = dialog + '.querySelector("input[type=search]")'
  await evaluate(searchField+'.focus()')
  await pressSpace()
  assert.equal(await evaluate(searchField+'.value'), ' ')
  assert.equal(await evaluate(range+'.checked'), false, 'Space in search never enables the range')
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8})
  await evaluate(`(() => {
    const menuButton=document.createElement('button')
    menuButton.textContent='Menu'
    menuButton.id='fixture-menu-button'
    document.body.append(menuButton)
    menuButton.focus()
  })()`)
  await pressSpace()
  await until(range+'.checked', 'Space enables the range from a menu outside the dialog')
  await until('!!' + dialog + '?.querySelector("[data-field-id=dateFrom] .system-date-segment.day:enabled")','Date enabled after real first-date request')
  const activeStart = dialog + '.querySelector(\'[data-field-id=dateFrom] [data-calendar-entry=active]\')'
  const activeSegment = segment => activeStart + '.querySelector(".system-date-segment.' + segment + '")'
  await until('document.activeElement===' + activeSegment('day'), 'Enabling the date range focuses the first day')
  await evaluate('document.querySelector("#fixture-menu-button").remove()')
  assert.equal(await evaluate('getComputedStyle(' + activeSegment('day') + ').boxShadow'), 'none')
  assert.equal(await evaluate('getComputedStyle(' + activeSegment('day') + ', "::selection").backgroundColor'), 'rgb(197, 233, 208)')
  for (const [part,next] of [['day','month'],['month','year']]) {
    const digits = await evaluate(activeSegment(part) + '.value.replace(/[۰-۹]/g,digit=>"۰۱۲۳۴۵۶۷۸۹".indexOf(digit)).padStart(2,"0")')
    await send('Input.insertText',{text:digits})
    await until('document.activeElement===' + activeSegment(next), 'Completed ' + part + ' advances to ' + next)
  }
  assert.ok(await evaluate(`(() => {
    const panel = ${dialog}
    const from = panel.querySelector('[data-field-id=dateFrom] .designer-input-part').getBoundingClientRect()
    const to = panel.querySelector('[data-field-id=dateTo] .designer-input-part').getBoundingClientRect()
    const range = panel.querySelector('[data-field-id=dateRangeEnabled] .designer-label-part').getBoundingClientRect()
    const centersMatch = Math.abs((from.top+from.bottom+to.top+to.bottom)/4-(range.top+range.bottom)/2)<1
    const captions = Array.from(panel.querySelectorAll('.stock-date-endpoint-caption'))
    return centersMatch && captions.length===2 && captions.every(label => {
      const node=label.firstChild, chars=document.createRange()
      chars.setStart(node,0);chars.setEnd(node,node.length-1)
      const wordLeft=chars.getBoundingClientRect().left
      chars.setStart(node,node.length-1);chars.setEnd(node,node.length)
      return chars.getBoundingClientRect().right<=wordLeft+1
    })
  })()`), 'The range sits midway between the dates and each Persian colon appears left of its word')
  const calendars = () => evaluate('Array.from('+dialog+'.querySelectorAll("[data-field-id=dateFrom] [data-calendar-kind],[data-field-id=dateTo] [data-calendar-kind]")).map(e=>e.dataset.calendarKind)')
  const initialCalendar = await calendars()
  await evaluate(dialog + '.querySelector("[data-field-id=dateFrom] .laboratory-date-conversion").click()')
  assert.deepEqual(await calendars(), [initialCalendar[1],initialCalendar[0],initialCalendar[3],initialCalendar[2]])
  await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1000, deviceScaleFactor: 1, mobile: false })
  await until('('+dialog+'.getBoundingClientRect().width)<1060', 'Compact window')
  await pause(250)
  const compact = await metrics()
  const narrowSearch = await searchGeometry()
  assert.ok(Math.abs(narrowSearch.centerDelta) < 1 && narrowSearch.gap >= 0 && narrowSearch.gap <= 10, JSON.stringify(narrowSearch))
  assert.deepEqual(compact.fields.map(f=>f.t), initial.fields.map(f=>f.t), 'Width must not move field vertical coordinates')
  for (const box of compact.fields) assert.ok(box.l >= -1 && box.l+box.w <= compact.width+1, JSON.stringify(box))
  assert.deepEqual((await unobscured()).filter(item=>item.id!==item.hit), [], 'The compact toolbar leaves all filters clickable')
  await until(totalsLayout,'the compact window keeps the totals aligned without overlaps')
  const search = dialog + '.querySelector("input[type=search]")'
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
  assert.ok(await evaluate('document.activeElement === '+search), 'F1 focuses the report search')
  const row = dialog + '.querySelector("tbody tr[data-record-id]")'
  await until('Boolean('+row+')','report rows are available after resizing the viewport')
  const firstRecord = await evaluate(row + '.dataset.recordId')
  await evaluate(row + '.querySelector("td").click()')
  assert.equal(await evaluate(dialog + '.querySelector("tbody tr[aria-selected=true]").dataset.recordId'), firstRecord)
  const sticky = await evaluate('(()=>{const wrap='+dialog+'.querySelector(".base-grid-table-wrap");const header=wrap.querySelector("th"), top=header.getBoundingClientRect().top;wrap.scrollTop=96;return {scroll:wrap.scrollTop, top, next:header.getBoundingClientRect().top}})()')
  assert.ok(sticky.scroll > 0 && Math.abs(sticky.top-sticky.next) <= 1, JSON.stringify(sticky))
  await evaluate(dialog + '.querySelector(".base-grid-table-wrap").scrollTop=0')
  await evaluate(dialog + '.querySelector(".excel-filter-trigger").click()')
  await until('!!document.querySelector(".shared-excel-filter-menu input[type=search]")', 'Real column filter overlay')
  assert.ok(await evaluate('document.activeElement===document.querySelector(".shared-excel-filter-menu input[type=search]")'))
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
  await until('!document.querySelector(".shared-excel-filter-menu")', 'Column filter closed')
  await evaluate(`(() => {
    window.stockFiles = []
    window.stockPrints = []
    const makeUrl = URL.createObjectURL
    URL.createObjectURL = blob => { window.stockFiles.push({ type:blob.type,size:blob.size }); return makeUrl(blob) }
    const append = Element.prototype.append
    Element.prototype.append = function (...nodes) {
      append.apply(this,nodes)
      for (const node of nodes) {
        if (node instanceof HTMLIFrameElement && node.style.position === 'fixed' && node.contentWindow)
          node.contentWindow.print = () => { window.stockPrints.push(node.contentDocument.body.innerText); node.remove() }
      }
    }
  })()`)
  for (const [tool, mime] of [['export','spreadsheetml'],['pdf','pdf']]) {
    const button = dialog + '.querySelector("[data-grid-tool='+tool+'] button")'
    await evaluate(button + '.click()')
    await until(`window.stockFiles.some(file=>file.type.includes('${mime}')&&file.size>100)`, 'Generated report ' + tool)
  }
  await evaluate(dialog + '.querySelector("[data-grid-tool=print] button").click()')
  await until('window.stockPrints.some(print=>print.includes("مانده (کیلوگرم)"))', 'Print output contains the ledger header')
  const split = dialog + '.querySelector(".grid-toolbar-splitter")'
  const tracks = () => evaluate('(()=>{const d='+dialog+';return [d.querySelector(".grid-toolbar").getBoundingClientRect().height,d.querySelector(".base-grid-table-wrap").getBoundingClientRect().height]})()')
  const savedTracks = await tracks()
  await evaluate(split + '.focus()')
  const resizeWithKey = async direction => {
    const key = 'Arrow' + direction
    for (const type of ['keyDown','keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, code:key, windowsVirtualKeyCode:direction==='Down'?40:38 })
  }
  await resizeWithKey('Down')
  await resizeWithKey('Down')
  await until(totalsLayout, 'Growing the toolbar keeps the footer visible')
  const expandedTracks = await tracks()
  assert.ok(expandedTracks[0]>savedTracks[0]&&expandedTracks[1]<savedTracks[1], JSON.stringify({savedTracks,expandedTracks}))
  await resizeWithKey('Up')
  await until(totalsLayout, 'Shrinking the toolbar keeps the footer visible')
  const raised = await tracks()
  assert.ok(raised[0]<expandedTracks[0]&&raised[1]>expandedTracks[1], JSON.stringify({expandedTracks,raised}))
  const assertPreferences = () => evaluate("localStorage.getItem('yarn-trade:operational-form-preferences:v1:stock-movement-regression:stock-movement-dialog')")
  assert.match(await assertPreferences(), /toolbarHeight/)
  const previousDocument = await evaluate('performance.timeOrigin')
  await send('Page.reload')
  await until('performance.timeOrigin!==' + previousDocument, 'Reload replaced the document')
  await until('!!' + dialog + '?.querySelector("tbody tr[data-record-id]")', 'Stock form reopened')
  assert.ok(Math.abs((await tracks())[0] - raised[0]) <= 1, 'Personal splitter height persists')
  await evaluate(dialog + '.querySelector(".form-settings-button").click()')
  await until('!!' + dialog + '?.querySelector("[data-personal-edit=true]")', 'Personal appearance settings')
  const panelPoint = await evaluate(`(()=>{const r=(${totalsToolbar}).getBoundingClientRect();return {x:r.right-8,y:r.top+8}})()`)
  for (const type of ['mousePressed','mouseReleased'])
    await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...panelPoint})
  const greenHandle = 'document.querySelector(' + JSON.stringify('.stock-movement-approved .grid-toolbar .operational-region-resize-handle[data-resize-kind=toolbarHeight]') + ')'
  await until("!!" + greenHandle, 'The green resize handle is visible in personal settings')
  const dragGreen = async distance => {
    const point = await evaluate(`(()=>{const handle=${greenHandle};const box=handle.getBoundingClientRect();
      const x=box.left+box.width/2,y=box.top+box.height/2
      return {x,y,hit:handle.contains(document.elementFromPoint(x,y))}
    })()`)
    assert.ok(point.hit, 'The full green handle is clickable inside the toolbar')
    const {x,y}=point
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y:y+distance,button:'left',buttons:1})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y:y+distance,button:'left',buttons:0,clickCount:1})
  }
  const beforeGreen = await tracks()
  await dragGreen(40)
  await until(totalsToolbar + '.getBoundingClientRect().height>' + beforeGreen[0], 'Dragging the green handle grows the toolbar')
  await until(totalsLayout,'The green resize handle keeps the footer visible after growing')
  const afterGreen = await tracks()
  assert.ok(afterGreen[0]>beforeGreen[0]&&afterGreen[1]<beforeGreen[1],JSON.stringify({beforeGreen,afterGreen}))
  await dragGreen(-140)
  await until(totalsToolbar + '.getBoundingClientRect().height<' + afterGreen[0], 'Dragging the green handle shrinks the toolbar')
  await until(totalsLayout,'The green resize handle stops at the visible footer')
  assert.ok((await tracks())[0]<afterGreen[0])

  const dataCell = dialog + '.querySelector("tbody tr[data-record-id] td[data-column=documentDate]")'
  const rightClick = async (target, modifiers = 0) => {
    const point = await evaluate(`(() => {
      const node = ${target}
      node.scrollIntoView({block:'nearest',inline:'nearest'})
      const rect = node.getBoundingClientRect()
      return {x:rect.x+rect.width/2,y:rect.y+rect.height/2}
    })()`)
    for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{ type,button:'right',clickCount:1,modifiers,...point })
  }
  const cellMenu = "document.querySelector('.base-grid-cell-context-menu')"
  const chooseCellAction = label => evaluate(`[...${cellMenu}.querySelectorAll('button')].find(button=>button.textContent===${JSON.stringify(label)}).click()`)
  await rightClick(dataCell, 1)
  await until('!!document.querySelector(".designer-context-menu [data-grid-submenu=appearance]")','Alt-right-click still formats the data column')
  await rightClick(dataCell)
  await until('!!' + cellMenu, 'Row actions take precedence while personal settings are open')
  assert.equal(await evaluate('!!document.querySelector(".designer-context-menu")'), false)
  const actions = await evaluate(`[...${cellMenu}.querySelectorAll('button')].map(button=>button.textContent)`)
  for (const action of ['کپی سلول','فقط همین مقدار','به‌جز همین مقدار','مرتب‌سازی صعودی','مرتب‌سازی نزولی']) assert.ok(actions.includes(action), action)
  await send('Browser.grantPermissions', {origin:base, permissions:['clipboardReadWrite','clipboardSanitizedWrite']}, true)
  const copiedDate = await evaluate(`${cellMenu}.querySelector('strong').textContent.split(': ').at(-1)`)
  await chooseCellAction('کپی سلول')
  await until(`navigator.clipboard.readText().then(value=>value===${JSON.stringify(copiedDate)})`, 'Cell copy writes the selected date')
  await rightClick(dataCell)
  await until('!!' + cellMenu, 'Row menu opens before using Space')
  await evaluate(cellMenu + '.querySelector("button").focus()')
  await pressSpace()
  await until(range+'.checked', 'Space enables the range with focus inside the row menu')
  await until('document.activeElement?.matches("[data-field-id=dateFrom] .system-date-segment.day")', 'Date focus takes precedence over the row menu action')
  await evaluate(range+'.click()')
  for (const [mode, label] of [['include','فقط همین مقدار'],['exclude','به‌جز همین مقدار']]) {
    await until('!!' + dataCell, 'Stock rows before applying ' + mode + ' filter')
    const queryStart = ledgerQueries.length
    await rightClick(dataCell)
    await until('!!' + cellMenu, 'Row menu for ' + mode)
    await chooseCellAction(label)
    const deadline = Date.now() + 15000
    while (!ledgerQueries.slice(queryStart).some(body=>body.filters?.documentDate?.selectionMode===mode) && Date.now()<deadline) await pause(100)
    assert.ok(ledgerQueries.slice(queryStart).some(body=>body.filters?.documentDate?.selectionMode===mode && body.filters.documentDate.selectedValues.length===1), mode+' filter reaches the stock report API')
    await until('!!' + dialog + '?.querySelector("th .excel-filter-trigger.active")', 'Date column indicates the active filter')
  }
  const menuPoint = await evaluate('(()=>{const r='+dialog+'.querySelector(".form-document-dialog-header .laboratory-banner-title").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{ type,button:'right',clickCount:1,...menuPoint })
  await until('!!document.querySelector(".designer-context-menu [data-grid-submenu=appearance]")','Color and typography commands')
  assert.ok(await evaluate('!!document.querySelector(".designer-context-menu [data-grid-submenu=text]")'))
  await evaluate('document.querySelector(".designer-context-menu [data-grid-submenu=appearance]").click()')
  await until('[...document.querySelectorAll("[data-context-group=appearance] button")].some(e=>e.textContent.includes("رنگ پس‌زمینه"))', 'Background color command')
  await evaluate('[...document.querySelectorAll("[data-context-group=appearance] button")].find(e=>e.textContent.includes("رنگ پس‌زمینه")).click()')
  await until('!!document.querySelector(\'[aria-label="#0070c0"]\')', 'Shared color palette')
  await evaluate('document.querySelector(\'[aria-label="#0070c0"]\').click()')
  await evaluate('[...'+dialog+'.querySelectorAll("button")].find(e=>e.textContent.trim()==="ذخیره تنظیمات").click()')
  await until('!' + dialog + '?.querySelector("[data-personal-edit=true]")', 'Personal settings saved')
  assert.match(await assertPreferences(), /#0070c0/i)
  await send('Emulation.clearDeviceMetricsOverride')
  await send('Page.navigate',{url:base+'/tests/stock-movement-approved.html?workspace=1&code='+encodeURIComponent(code)})
  const group='document.querySelector(".sidebar .navigation-node[data-nav-id=definitions] > button[aria-expanded]")'
  const asideClick='document.querySelector(".sidebar [data-fixture-toggle-menu]")'
  await until('Boolean('+group+' && '+dialog+')','real sidebar and report render in the same workspace')
  assert.ok(await evaluate(`(()=>{
    const button=${group},icon=button.querySelector('svg'),rect=button.getBoundingClientRect();
    const label=button.querySelector('b'), leaf=document.querySelector('.sidebar [data-nav-route=dashboard] b')
    const font=getComputedStyle(label)
    return icon.getBoundingClientRect().width>=16 &&
      !button.querySelector(':scope > span') &&
      icon.getBoundingClientRect().left>=label.getBoundingClientRect().right && font.color==='rgb(255, 255, 255)' &&
      Number(font.fontWeight)>=700 && parseFloat(font.fontSize)>parseFloat(getComputedStyle(leaf).fontSize) &&
      button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))
  })()`),'a visible sidebar arrow and button remain clickable with the report open')
  const expanded=await evaluate(group+'.getAttribute("aria-expanded")')
  await clickAt(group)
  await until(group+'.getAttribute("aria-expanded")!=='+JSON.stringify(expanded),'a real sidebar click changes the group state')
  assert.equal(await evaluate(group+'.querySelector("path").getAttribute("d")'),expanded==='true'?'M14 3v14L4 10z':'M3 6h14l-7 9z')
  if (expanded==='true') await clickAt(group)
  await until(`(()=>{const button=${group}, child=button.parentElement.querySelector(':scope > .navigation-node > button > b')
    if (!child) return false
    const scale=button.getBoundingClientRect().width/button.offsetWidth
    const indent=button.querySelector('b').getBoundingClientRect().right-child.getBoundingClientRect().right
    return Math.abs(indent-35*scale)<1
  })()`,'child labels retain their indent while the group label moves right')
  await clickAt(asideClick)
  await until('document.querySelector(".app-shell").classList.contains("sidebar-collapsed")','the sidebar can collapse while the report is open')
  const dashboard='document.querySelector(".sidebar [data-nav-route=dashboard]")'
  await until('Boolean('+dashboard+')','dashboard route is visible')
  await clickAt(dashboard)
  await until('document.querySelector("[data-fixture-route=dashboard]") && '+dialog+'.getClientRects().length===0','changing tabs hides the old report')
  const warehouses=await get('warehouse-activity/query',{pageSize:5,sort:[{id:'incoming',direction:'desc'}]})
  const warehouse=warehouses.items[0]
  assert.ok(warehouse?.id,'the restored stock fixture includes an actual warehouse')
  const otherWarehouse = warehouses.items[1]?.id ?? '2f85db38-4168-4057-a3b9-e64634194728'
  const reportsUrl = base+'/tests/stock-movement-approved.html?workspace=1&code='+encodeURIComponent(code)
  const warehouseUrl = ids => reportsUrl+'&'+new URLSearchParams([
    ['warehouseLedger','1'],['warehouseCode',String(warehouse.warehouse)],...ids.map(id=>['warehouse',id]),
  ])
  const openLedger = async (url, title) => {
    await send('Page.navigate',{url})
    await until('location.href==='+JSON.stringify(url)+' && Boolean('+dialog+'?.querySelector(".laboratory-date-conversion")) && document.body.innerText.includes('+JSON.stringify(title)+')',title)
  }
  const productTitle = 'ریز گردش · کد کالا'
  const warehouseTitle = 'ریز گردش · انبار '+warehouse.warehouse
  const switches = dialog+'.querySelectorAll(".laboratory-date-conversion")'
  const warehouseColumn = dialog+'?.querySelector("th[data-column=warehouse]")'
  await openLedger(reportsUrl,productTitle)
  await evaluate("localStorage.setItem('yarn-trade:dual-calendar-order:v1:stock-movement-regression','en')")
  await openLedger(reportsUrl,productTitle)
  await verifyCalendarLockBadge(evaluate,send,until,switches,async()=>{
    await openLedger(warehouseUrl([warehouse.id]),warehouseTitle)
    assert.deepEqual(await evaluate('Array.from('+switches+',button=>button.dataset.orderLocked)'),['false','false'],
      'locking the stock item date must not lock the warehouse date')
    await openLedger(reportsUrl,productTitle)
  })
  for (const [ids,title] of [[[],'ریز گردش · همهٔ انبارها'],[[warehouse.id,otherWarehouse],'ریز گردش · انبارهای انتخاب‌شده']]) {
    await openLedger(warehouseUrl(ids),title)
    await until('Boolean('+warehouseColumn+')','all or multiple warehouses keep the warehouse column')
  }
  await openLedger(warehouseUrl([warehouse.id]),warehouseTitle)
  await until('Boolean('+dialog+'?.querySelector("th[data-column=code]"))','warehouse movement shows item codes')
  assert.ok(await evaluate('!('+warehouseColumn+')'),'a single warehouse omits its redundant warehouse column')
  const scoped=await get('stock/activity/query?'+new URLSearchParams({warehouses:warehouse.id}),{pageSize:20})
  assert.ok(scoped.items.length && scoped.items.every(row=>String(row.warehouse)===String(warehouse.warehouse)),
    'warehouse scope limits activity to that warehouse before paging')
  await until(totalsLayout,'warehouse movement uses the same aligned totals')
  await clickAt(asideClick)
  await until('document.querySelector(".app-shell").classList.contains("sidebar-collapsed")','warehouse movement leaves the menu usable')
  console.log('PASS report viewport leaves real sidebar navigation available and totals track multiple column widths without overlap')
  console.log(JSON.stringify({ release: initial.release, api: { rows: data.total, scopeRows: ascending.total, optionCount: options.filterValues.length }, visibleRows: initial.rows, dimensions: [initial.width,compact.width], checks: ['runtime-controls','release-identity','calendar-sync','responsive-field-placement','server-paging','server-search','server-sort','server-filter-options','bounded-browser-rendering','sticky-header-controls','row-selection-binding','keyboard-and-focus','save-reload','approved-appearance','protected-export','print','column-filter-overlay','row-context-menu','row-context-copy','row-context-filter','row-context-inverse-filter','date-range-space','date-range-search-space'] }, null, 2))
} catch(error){console.error(error);console.error(errors);process.exitCode=1}
finally{
 socket?.close();browser.kill();await new Promise(done=>browser.exitCode!==null?done():browser.once('exit',done));assert.ok(profile.startsWith(temporaryRoot+sep));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
