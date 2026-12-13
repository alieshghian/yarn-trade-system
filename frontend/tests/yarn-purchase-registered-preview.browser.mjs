import { reportToolbarIssues, verifyCalendarLockBadge, verifyReportToolbarDrag } from './report-toolbar.scenarios.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against the local Development frontend and API.
const base = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER')
const temporaryRoot = resolve(tmpdir())
const profile = resolve(await mkdtemp(join(temporaryRoot, 'yarn-registered-preview-test-')))
assert.ok(profile.startsWith(temporaryRoot + sep), 'Browser profile must remain in the temporary directory')
const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket, session, sequence = 0
const pending = new Map(), errors = []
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
  const confirmations = []
  let acceptIncompleteRows = true
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if (data.method === 'Page.javascriptDialogOpening') {
      confirmations.push(data.params.message)
      void send('Page.handleJavaScriptDialog',{accept:acceptIncompleteRows || !data.params.message.includes('فقط ردیف‌های کامل ثبت می‌شوند')})
    }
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
  const reload = async () => {
    const previousDocument = await evaluate('performance.timeOrigin')
    await send('Page.reload')
    await until(`performance.timeOrigin!==${previousDocument}`,'reload replaced the browser document')
  }






 const press = async (key, code, windowsVirtualKeyCode) => {
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode})
 }
 if(process.env.FORM_TEST_DIRECT_COLOR==='1') await send('Page.addScriptToEvaluateOnNewDocument',{source:"window.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.closest?.('td[data-column=yarnColorCode]'))window.lookupStart=performance.now()},true)"})
 await send('Network.enable')
 const personIdentityTest=process.env.FORM_TEST_PERSON_IDENTITY==='1'
 if(personIdentityTest){
  await send('Fetch.enable',{patterns:[{urlPattern:'*/api/master-data/persons/*/identity-candidates'}]})
  socket.addEventListener('message',async({data})=>{
   const event=JSON.parse(data)
   if(event.method!=='Fetch.requestPaused')return
   const {requestId}=event.params
   const sample=[{id:'33333333-3333-4333-8333-333333333333',personCode:'P019',displayName:'علی نمونه',
    isActive:true,jobCode:'EMPLOYEE',sameContact:true,sameName:false,sameNationalCode:false}]
   await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
    body:Buffer.from(JSON.stringify(sample)).toString('base64')})
  })
 }
 const packingDetailTest=process.env.FORM_TEST_PACKING_DETAIL==='1'
 const mixedLoadingTest=process.env.FORM_TEST_MIXED_LOADING_INVOICE==='1'
 const directPurchaseTest=process.env.FORM_TEST_DIRECT_PURCHASE==='1'||packingDetailTest||mixedLoadingTest
 let capturedDirectPost,capturedPacking,capturedFreight,capturedPartnership
 if(directPurchaseTest){
  const id='11111111-2222-4333-8444-555555555555'
  const date=new Date().toISOString().slice(0,10)
  const source={id,yarnId:packingDetailTest?null:id,colorId:packingDetailTest?null:id,colorCode:'1400',description:'نخ نمونه',
   containerNumber:'C-DIRECT',netKg:90,grossKg:93,packages:3,cbm:3}
  const yarn={id,code:'1010',name:'نخ ۱۰۱۰'}
  const bill={...source,billId:id,billNumber:'B-DIRECT',loadingNumber:'L1001',containerType:'40HC',netKg:90,grossKg:93}
  await send('Fetch.enable',{patterns:[{urlPattern:'*/journeys/loaded/query'},
   {urlPattern:'*/journeys/bills/*/invoice-drafts?*'},{urlPattern:'*/invoices/*/direct-purchase'},
   {urlPattern:'*/invoices/*/freight-shares'},{urlPattern:'*/invoices/*/direct-purchase/freight'},
   ...(packingDetailTest?[{urlPattern:'*/direct-purchase/lines/*/packing-details'},{urlPattern:'*/system-lookups/yarn*'}]:[]),
   ...(mixedLoadingTest?[{urlPattern:'*/invoices/*/partnership-loading'},{urlPattern:'*/invoices/*/partner-invoice'}]:[])]})
  socket.addEventListener('message',async({data})=>{
   const event=JSON.parse(data)
   if(event.method!=='Fetch.requestPaused')return
   const {requestId,request}=event.params,url=new URL(request.url)
   let result
   if(url.pathname.endsWith('/loaded/query'))result={items:[bill],total:1,page:1,pageSize:25}
   else if(url.pathname.endsWith('/invoice-drafts'))result=[{id,internalNumber:'K1001',supplier:'تأمین‌کننده نمونه',directPurchase:true},
    ...(mixedLoadingTest?[{id:'33333333-3333-4333-8333-333333333333',internalNumber:'K1002',supplier:'تأمین‌کننده نمونه',directPurchase:false}]:[])]
   else if(url.pathname.endsWith('/freight-shares'))result=[{bill:'B-DIRECT',containerId:id,containerNumber:'C-DIRECT',amount:null,currency:null,
    tariff:{bill:'B-DIRECT',type:'40HC',base:null,extra:null,partial:false},totalCbm:'4',totalWeight:'120',shared:true,frozen:false,reconfirmationRequired:false,
    items:[{id,rowVersion:'AAAAAAAAAAE=',goods:source.description,invoiceNumber:'K1001',supplier:'تأمین‌کننده اول',cbm:'3',weight:'90',percent:null,suggestedPercent:'75'},
     {id:'22222222-2222-4333-8444-555555555555',rowVersion:'AAAAAAAAAAE=',goods:'نخ دیگر',invoiceNumber:'K1003',supplier:'تأمین‌کننده دوم',
      cbm:'1',weight:'30',percent:null,suggestedPercent:'25'}]}]
   else if(url.pathname.endsWith('/direct-purchase/freight')){
    capturedFreight=JSON.parse(request.postData)
    result={rowVersion:'AAAAAAAAAAI='}
   }
   else if(url.pathname.endsWith('/packing-details'))result=capturedPacking=JSON.parse(request.postData)
   else if(url.pathname.includes('/system-lookups/'))result=/\/(by-code|[0-9a-f-]{36})$/.test(url.pathname)?yarn:{items:[yarn],total:1}
   else if(url.pathname.endsWith('/partner-invoice'))result=capturedPartnership=JSON.parse(request.postData)
   else if(url.pathname.endsWith('/partnership-loading'))result={
    header:{internalNumber:'K1002',billOfLadingNumber:'B-DIRECT',invoiceDate:date,rowVersion:'AAAAAAAAAAE=',
     status:capturedPartnership?'Posted':'Draft',supplier:'تأمین‌کننده نمونه'},lines:[source],
    recorded:capturedPartnership?{supplierInvoiceNumber:capturedPartnership.partnerInvoiceNumber,supplierInvoiceDate:date,
     currencyCode:'CNY',goodsUsd:30,finalizedLinesJson:JSON.stringify([{Id:id,Amount:210.125}])}:null}
   else if(request.method==='POST')result=capturedDirectPost=JSON.parse(request.postData)
   else result={header:{internalNumber:'K1001',billOfLadingNumber:'B-DIRECT',invoiceDate:date,rowVersion:'AAAAAAAAAAE=',
    status:capturedDirectPost?'Posted':'Draft',supplier:'تأمین‌کننده نمونه'},lines:capturedPacking?capturedPacking.lines.map((line,index)=>({...source,
      ...line,id:index===0?id:'22222222-2222-4333-8444-555555555555'})):[source],
    recorded:capturedDirectPost?{supplierInvoiceNumber:capturedDirectPost.supplierInvoiceNumber,supplierInvoiceDate:date,
     currencyCode:'USD',goodsUsd:180,finalizedLinesJson:JSON.stringify([{Id:id,Amount:180}])}:null}
   try {
    await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
     body:Buffer.from(JSON.stringify(result)).toString('base64')})
   } catch (error) {
    if(!String(error).includes('Invalid InterceptionId'))errors.push(String(error))
   }
  })
 }
 const releaseAcceptance = process.env.FORM_TEST_PURCHASE_RELEASE_DIR
 const releaseRouteSmoke = process.env.FORM_TEST_PURCHASE_RELEASE_ROUTE === '1'
 const shipmentReportsTest=process.env.FORM_TEST_SHIPMENT_REPORTS==='1'
 const intakeTest=process.env.FORM_TEST_WAREHOUSE_INTAKE==='1'
 let capturedArrival
 if(shipmentReportsTest && !intakeTest){
  await send('Fetch.enable',{patterns:[{urlPattern:'*/journeys/arrived/confirm'}]})
  socket.addEventListener('message',async({data})=>{
   const event=JSON.parse(data)
   if(event.method!=='Fetch.requestPaused')return
   const {requestId,request}=event.params
   capturedArrival=JSON.parse(request.postData)
   await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
    body:Buffer.from(JSON.stringify({number:'T9001',count:capturedArrival.containerIds.length})).toString('base64')})
  })
 }
 if(intakeTest){
  const cargo={id:'11111111-2222-4333-8444-555555555555',product:'نخ نمونه',billNumber:'B-INTAKE',lineNumber:1,packageCount:10,netWeightKg:200,grossWeightKg:220}
  const vehicle={...cargo,containerNumber:'C-INTAKE',billId:cargo.id,arrivalNumber:'T1001',containerType:'40HC',netKg:200,grossKg:220,cbm:1}
  await send('Fetch.enable',{patterns:[{urlPattern:'*/journeys/cleared/query'},{urlPattern:'*/containers/*/receipt*'}]})
  socket.addEventListener('message',async({data})=>{
   const event=JSON.parse(data)
   if(event.method!=='Fetch.requestPaused')return
   const {requestId,request}=event.params,url=new URL(request.url)
   const page=items=>({items,total:items.length,page:1,pageSize:25})
   const result=url.pathname.endsWith('/cleared/query')?page([vehicle]):url.pathname.endsWith('/receipt/query')?page([cargo]):
    request.method==='GET'?{container:{rowVersion:'AAAAAAAAAAE='},receipt:null,discrepancies:[]}:null
   if(!result)errors.push('Unexpected write during receipt UI test')
   await send('Fetch.fulfillRequest',{requestId,responseCode:result?200:409,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(result)).toString('base64')})
  })
 }
 const testMergedWaybill = process.env.FORM_TEST_MERGED_WAYBILL === '1'
 if (testMergedWaybill) {
  const reference = process.env.FORM_TEST_TRANSPORT_INVOICE
  await send('Emulation.setDeviceMetricsOverride',{width:1920,height:1280,deviceScaleFactor:1,mobile:false})
  await send('Fetch.enable',{patterns:[{urlPattern:'*/api/yarn-purchase-phase1/invoices/*/allocations?*',requestStage:'Response'}]})
  socket.addEventListener('message', async ({data}) => {
   const event = JSON.parse(data)
   if (event.method !== 'Fetch.requestPaused') return
   const {requestId,responseStatusCode} = event.params
   try {
    if (responseStatusCode !== 200) return
    const body = await send('Fetch.getResponseBody',{requestId})
    const page = JSON.parse(body.base64Encoded ? Buffer.from(body.body,'base64').toString('utf8') : body.body)
    if (page.items.length !== 3 || !page.items.some(item => item.containerNumber === reference+'-SEA')) return
    const roster = [...JSON.parse(page.items[0].billRosterJson), 'R05', 'R06', 'R07', 'R08', 'R09', 'R10']
    const items = page.items.flatMap((item,index) => {
     const partitions = [2,3,1][index]
     return Array.from({length:partitions}, (_,part) => {
      const share = total => Math.floor(total / partitions) + (part === partitions - 1 ? total % partitions : 0)
      return {...item,id:item.id+'-'+part,netWeightKg:share(item.netWeightKg),
       grossWeightKg:share(item.grossWeightKg),commercialCbm:item.commercialCbm/partitions,billRosterJson:JSON.stringify(roster)}
     })
    })
    await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
     body:Buffer.from(JSON.stringify({...page,items,total:items.length})).toString('base64')})
   } catch (error) {
    errors.push(String(error))
   } finally {
    await send('Fetch.continueRequest',{requestId}).catch(()=>undefined)
   }
  })
 }
 const writes = []
 let savedDraft
 socket.addEventListener('message', ({data}) => {
  const event = JSON.parse(data)
  if (event.method !== 'Network.requestWillBeSent') return
  const {method, url} = event.params.request
  const path = new URL(url).pathname
  if (path !== '/api/yarn-purchase-phase1/reserve-invoice-number' && !['GET','HEAD','OPTIONS'].includes(method) && /\/api\/(yarn-purchase-phase1|purchases|attachments|form-design-backups)(?:\/|\?|$)/.test(url))
   writes.push({method, path})
  if (method === 'POST' && path === '/api/yarn-purchase-phase1/drafts')
   savedDraft = JSON.parse(event.params.request.postData)
 })
   const purchaseVisualDir = process.env.FORM_TEST_PURCHASE_VISUAL_DIR
   const capturePurchaseVisual = async name => {
     if (!purchaseVisualDir) return
     await mkdir(purchaseVisualDir,{recursive:true})
     const {data}=await send('Page.captureScreenshot',{format:'png'})
     await writeFile(join(purchaseVisualDir,name+'.png'),Buffer.from(data,'base64'))
   }

 async function verifyPurchaseEntryKinds() {
   const reserveKinds = {partnership:'K9000011',partner:'KP9000011',free:'KF9000011'}
   const purchaseKindReservation = async ({data}) => {
    const event=JSON.parse(data)
    if(event.method!=='Fetch.requestPaused')return
    const {request,requestId}=event.params
    const url=new URL(request.url)
    if(url.pathname==='/api/navigation' && request.method==='GET'){
     return send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
      body:Buffer.from(JSON.stringify({nodes:[{id:'commerce',parentId:null,routeId:'commerce',icon:'commerce',label:'',enabled:true}],
       preferences:{order:[],hidden:[],collapsed:[],pinned:[]},rowVersion:''})).toString('base64')})
    }
    const kind=url.searchParams.get('kind')
    if(!reserveKinds[kind]) return send('Fetch.continueRequest',{requestId})
    const reservation={number:reserveKinds[kind],...(kind==='partner' ? {
     supplierId:'99999999-9999-9999-9999-999999999888',supplierCode:'888',supplierName:'QA Brand',
    } : {})}
    await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
     body:Buffer.from(JSON.stringify(reservation)).toString('base64')})
   }
   socket.addEventListener('message',purchaseKindReservation)
   try {
    await send('Fetch.enable',{patterns:[{urlPattern:'*/api/navigation'},{urlPattern:'*/api/yarn-purchase-phase1/reserve-invoice-number?kind=*'}]})
    await send('Page.navigate',{url:'about:blank'})
    await until('location.href==="about:blank"','the disposable page releases its invoice draft')
    await send('Storage.clearDataForOrigin',{origin:base,storageTypes:'indexeddb'})
    await send('Page.navigate',{url:base+'/?form=commerce'})
    const goodsGroup=`Array.from(document.querySelectorAll('.sidebar .navigation-node > button[aria-expanded]')).find(button=>button.querySelector('b')?.textContent==='عملیات کالا')?.parentElement`
    await until('Boolean('+goodsGroup+')','goods operations is available')
    await evaluate(goodsGroup+".querySelector(':scope > button[aria-expanded=false]')?.click()")
    const menuOptions=goodsGroup+`.querySelectorAll(':scope > .navigation-node > [data-purchase-entry]')`
    await until(menuOptions+'.length===3','the three purchases are direct children of goods operations')
    assert.deepEqual(await evaluate(`Array.from(${menuOptions}, button=>[button.querySelector('b').textContent, button.hasAttribute('aria-expanded')])`),
      [['خرید شراکتی',false],['خرید از شریک',false],['خرید آزاد',false]])
    const settings='document.querySelector('+JSON.stringify('.navigation-tools button[aria-label="مدیریت منو"]')+')'
    await until('Boolean('+settings+')','global navigation settings are available')
    await evaluate(settings+'.click()')
    const editor='document.querySelector(".navigation-editor")'
    const editorPurchases=editor+`?.querySelectorAll('[data-editor-purchase-entry]')`
    await until(editorPurchases+'?.length===3','global navigation settings list all purchase entries')
    assert.deepEqual(await evaluate(`Array.from(${editorPurchases}, row=>row.querySelector('button').textContent.trim().slice(2))`),
      ['خرید شراکتی','خرید از شریک','خرید آزاد'])
    assert.ok(await evaluate(`Array.from(${editor}.querySelectorAll('[data-editor-nav-group] > button')).some(button=>
      button.textContent.trim()==='عملیات کالا' && Number(getComputedStyle(button).fontWeight)>=700)`))
    assert.equal(await evaluate(`Array.from(${editor}.querySelectorAll('.navigation-editor-row button')).some(button=>
      button.textContent.trim().slice(2)==='خرید نخ')`),false)
    await evaluate(editor+'.querySelector("header button").click()')
    for (const [kind,title] of [['partnership','ثبت خرید شراکتی'],['partner','ثبت خرید از شریک'],['free','ثبت خرید آزاد']]) {
     const option=`document.querySelector('[data-purchase-entry="${kind}"]')`
     await until(option,'the purchase menu exposes '+kind)
     assert.equal(await evaluate('document.querySelectorAll("[data-purchase-entry]").length'),3)
     await evaluate(option+'.click()')
     const variant=`document.querySelector('[data-purchase-entry-kind="${kind}"]')`
     await until(variant+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','the selected form opens')
     assert.match(await evaluate(variant+'.querySelector("[data-form-document-header]").textContent'),new RegExp(title))
     assert.ok(await evaluate(`(() => {const slot=(${variant}).querySelector('[data-field-id=invoiceDate] [data-calendar-kind=gregorian]');const label=slot.querySelector('.laboratory-calendar-label'), field=slot.querySelector('.system-date-field');const text=document.createRange();text.selectNodeContents(label);return label.textContent==='Date'&&Math.abs(text.getBoundingClientRect().left-field.getBoundingClientRect().left)<1&&label.getBoundingClientRect().bottom<=field.getBoundingClientRect().top})()`),kind+' Gregorian caption is above its field and aligned with the left edge')
     const gear=variant+'.querySelector(".form-document-header .form-settings-button")'
     const appearance=variant+'.querySelector("[data-form-settings-option=appearance]")'
     const operations=variant+'.querySelector("[data-form-settings-option=operational]")'
     await evaluate(gear+'.click()')
     await until(appearance+' && '+operations,'the same gear exposes appearance and operations')
     assert.equal(await evaluate(appearance+'===document.activeElement'),true)
     assert.equal(await evaluate('Boolean(document.querySelector("[role=dialog]"))'),false)
     await evaluate(appearance+'.click()')
     await until(variant+'.querySelector("[data-personal-edit=true] .operational-settings-tools")','panel appearance uses the shared editor')
     if (kind==='partnership') {
      const title=variant+'.querySelector(".form-document-header .laboratory-banner-title strong")'
      const point=await evaluate(`(() => {const r=(${title}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
      for (const type of ['mousePressed','mouseReleased'])
       await send('Input.dispatchMouseEvent',{ type,button:'right',clickCount:1,...point })
      const textMenu='document.querySelector(".designer-context-menu [data-grid-submenu=text]")'
      await until(textMenu+' && document.querySelector(".designer-context-menu [data-grid-submenu=appearance]")','the header supports font and colors')
      await evaluate(textMenu+'.click()')
      const font='document.querySelector("[data-context-group=text] button")'
      await until(font,'the shared font command is available')
      await evaluate(font+'.click()')
      await until('document.querySelector(".operational-font-dialog")','the standard font panel opens')
      await evaluate('[...document.querySelectorAll(".operational-font-dialog footer button")][0].click()')
     }
     await evaluate(`[...(${variant}).querySelectorAll(".operational-settings-header-actions button")].find(button=>button.textContent==="خروج بدون ذخیره").click()`)
     await until(gear,'leaving appearance restores the settings gear')
     await evaluate(gear+'.click()')
     await evaluate(operations+'.click()')
     await until('document.querySelector("[role=dialog]")?.textContent.includes("حداقل گونی")','operational settings open their own dialog')
     assert.equal(await evaluate('Boolean('+variant+'.querySelector("[data-personal-edit=true]"))'),false)
     await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(button=>button.textContent==="انصراف").click()')
     await until('!document.querySelector("[role=dialog]")','operational settings close without editing appearance')
     await evaluate(variant+'.querySelector("[data-runtime-action=create]").click()')
     await until(variant+'.querySelector("[data-system-document-number]")?.value==='+JSON.stringify(reserveKinds[kind]),'the allocated document sequence is visible')
     assert.equal(await evaluate('Boolean('+variant+'.querySelector(\'[data-field-id="payer"]\'))'),kind==='partnership')
     if (kind==='partner') {
      const seller=variant+'.querySelector(\'input[data-field="supplierId"]\')'
      assert.equal(await evaluate(seller+'.readOnly'),true)
      assert.match(await evaluate(seller+'.value'),/888.*QA Brand/)
     }
     const reference=variant+'.querySelector("[data-field-id=externalInvoiceNumber] input:not([type=hidden])")'
     await evaluate(reference+'.focus()')
     await send('Input.insertText',{text:reserveKinds[kind]})
     await until(reference+'?.value==='+JSON.stringify(reserveKinds[kind]),'each tab accepts its own supplier invoice reference')
     await capturePurchaseVisual('purchase-entry-'+kind)
    }
    for (const kind of Object.keys(reserveKinds)) {
     const tab='document.querySelector('+JSON.stringify('.form-tabs [data-workspace-route="commerce:'+kind+'"]')+')'
     const entry='document.querySelector('+JSON.stringify('.form-tab-pane.active [data-purchase-entry-kind="'+kind+'"]')+')'
     await evaluate(tab+'.click()')
     await until(entry+'?.querySelector("[data-system-document-number]")?.value==='+JSON.stringify(reserveKinds[kind]),'switching tabs restores the mounted '+kind+' entry')
     assert.equal(await evaluate(entry+'.querySelector("[data-field-id=externalInvoiceNumber] input:not([type=hidden])").value'),reserveKinds[kind])
     assert.equal(await evaluate(entry+'.querySelector("[data-field-id=externalInvoiceNumber] input:not([type=hidden])")===document.activeElement'),true)
    }
    const first='document.querySelector('+JSON.stringify('.form-tabs [data-workspace-route="commerce:partnership"]')+')'
    await evaluate(first+'.querySelector("[aria-label=close]").click()')
    await until('!('+first+')','closing a background purchase removes only that tab')
    assert.equal(await evaluate('Boolean(document.querySelector(".form-tab-pane.active [data-purchase-entry-kind=free]"))'),true)
    assert.equal(await evaluate('Boolean(document.querySelector(".form-tabs [data-workspace-route=\\"commerce:partner\\"]"))'),true)
   } finally {
    await send('Fetch.disable')
    socket.removeEventListener('message',purchaseKindReservation)
   }
   console.log('PASS the three purchase tabs preserve independent pending edits, focus, document series, payer and supplier rules')
 }
 async function verifyLocalizedSearchPlacement() {
   for (const [language, side] of [['fa','left'],['en','right'],['zh','right']]) {
     await send('Page.navigate',{url:base+'/tests/form-designer.html?language='+language})
     const panel='document.querySelector(".grid-search-panel")'
     await until(panel+'?.querySelector(".grid-search-reverse")','Laboratory search appears in '+language)
     const placement=await evaluate(`(() => {const panel=${panel},field=panel.querySelector('input[type=search]'),button=panel.querySelector('.grid-search-reverse'),input=field.getBoundingClientRect(),reverse=button.getBoundingClientRect();return {placeholder:field.placeholder,side:reverse.width&&input.width?(reverse.right<=input.left+.1?'left':reverse.left>=input.right-.1?'right':'overlap'):'hidden'}})()`)
     assert.equal(placement.placeholder,{fa:'جست‌وجو… (F1)',en:'Search… (F1)',zh:'搜索… (F1)'}[language])
     assert.equal(placement.side,side,language+' reverse-search button position')
   }
   console.log('PASS reverse-search button sits left in Persian and right in English and Chinese')
 }
 async function verifyReportRoutes() {
   await send('Page.navigate',{url:'about:blank'})
   await until('location.href==="about:blank"','a fresh document starts the report navigation')
   const sessionResponse = await fetch(base+'/api/auth/development-session',{headers:{Origin:base}})
   assert.ok(sessionResponse.ok,'restored development session is available')
   const {accessToken}=await sessionResponse.json()
   const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`
     if(location.origin===${JSON.stringify(base)}){
       sessionStorage.setItem('accessToken',${JSON.stringify(accessToken)});
       sessionStorage.setItem('global-trade-workspace-v1',JSON.stringify({active:'dashboard',openTabs:['dashboard']}));
     }
   `})
   let interrupted = false
   const interruptReport = async ({data}) => {
     const event = JSON.parse(data)
     if (event.method !== 'Fetch.requestPaused') return
     const {request, requestId} = event.params
     if (!interrupted && !new URL(request.url).searchParams.has('retry')) {
       interrupted = true
       await send('Fetch.failRequest',{requestId,errorReason:'ConnectionFailed'})
     } else await send('Fetch.continueRequest',{requestId})
   }
   socket.addEventListener('message',interruptReport)
   try {
     await send('Fetch.enable',{patterns:[{urlPattern:'*/src/forms/TradeBalances.tsx*'}]})
     await send('Page.navigate',{url:base+'/'})
     const reportsGroup = "[...document.querySelectorAll('.sidebar .navigation-node > button[aria-expanded]')].find(button => button.querySelector('b')?.textContent?.replace(/[\\s\\u200c]+/g,'') === 'گزارشها')"
     const openMenu = async route => {
       const menu = 'document.querySelector('+JSON.stringify('[data-nav-route="'+route+'"]')+')'
       await until('(() => { if ('+menu+') return true; const group = '+reportsGroup+'; if (group?.getAttribute("aria-expanded")==="false") group.click(); return false })()', 'report navigation '+route)
       await evaluate(menu+'.click()')
     }
     await openMenu('inventory')
     const error = 'document.querySelector(".form-tab-pane.active .workspace-page-error")'
     await until(error+'?.querySelector("pre")?.textContent.includes("TradeBalances")','the interrupted report exposes the loading error')
     assert.equal(interrupted,true)
     await evaluate(error+'.querySelector("button").click()')
     for (const [route,id] of [['inventory','trade-warehouse-stock'],['reports','trade-stock'],['partners','trade-partner-balances']]) {
       if (route !== 'inventory') await openMenu(route)
       const grid = 'document.querySelector('+JSON.stringify('.form-tab-pane.active [data-grid-id="'+id+'"]')+')'
       await until(grid+'?.querySelector(".grid-search-reverse")','the active report renders '+id)
       const placement = await evaluate(`(() => {const panel=(${grid}).querySelector('.grid-search-panel'), input=panel.querySelector('input[type=search]'), button=panel.querySelector('.grid-search-reverse');const field=input.getBoundingClientRect(), reverse=button.getBoundingClientRect();return {fieldLeft:field.left,fieldWidth:field.width,reverseRight:reverse.right,reverseWidth:reverse.width,direction:getComputedStyle(panel).direction,areas:getComputedStyle(panel).gridTemplateAreas}})()`)
       assert.ok(placement.reverseWidth>0&&placement.fieldWidth>0&&placement.reverseRight<=placement.fieldLeft+0.1,id+' reverse-results button is left of the search field '+JSON.stringify(placement))
     }
     await capturePurchaseVisual('report-search-after')
     await openMenu('reports')
     const rowLink='document.querySelector(".form-tab-pane.active [data-grid-id=trade-stock] tbody .invoice-number-link")'
     const dialog='document.querySelector("[data-workspace-dialog] .stock-movement-dialog")'
     const tab=route=>'document.querySelector('+JSON.stringify('.form-tabs [data-workspace-route="'+route+'"]')+')'
     const menu='document.querySelector(".sidebar [data-nav-route=partners]")'
     const clickVisible=async expression=>{
       const target='(() => { const button='+expression+'; if (!button) return null; const r=button.getBoundingClientRect(); const x=r.left+r.width/2,y=r.top+r.height/2; return button.contains(document.elementFromPoint(x,y)) ? {x,y} : null })()'
       const settledPoint=async()=>{
         const deadline=Date.now()+5000
         let previous
         while(Date.now()<deadline){
           const point=await evaluate(target)
           // Collapsing the sidebar can replace the button after the first scroll.
           // Keep the same visibility, stability and physical hit-test requirements.
           if (!point) await evaluate('('+expression+')?.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"})')
           if(point && previous && Math.abs(point.x-previous.x)<.5 && Math.abs(point.y-previous.y)<.5) return point
           previous=point
           await pause(40)
         }
         assert.fail('No stable visible pointer target: '+expression)
       }
       await evaluate('('+expression+')?.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"})')
       await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await settledPoint()})
       const settled=await settledPoint()
       for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...settled})
     }
     const isVisible=dialog+'?.getClientRects().length'
     await openMenu('inventory')
     const picker='document.querySelector(".form-tab-pane.active [data-grid-id=trade-warehouse-activity] tbody input[type=checkbox]")'
     const openLedger='document.querySelector(".form-tab-pane.active [data-open-warehouse-ledger]")'
     const ledgerWarehouseColumn=dialog+'?.querySelector("th[data-column=warehouse]")'
     const closeLedger=async()=>{
       await clickVisible(dialog+'?.querySelector(".form-document-dialog-close")')
       await until('!('+isVisible+')','warehouse movement closes')
     }
     await until('Boolean('+picker+')','a real warehouse can be selected')
     const toggleWarehouse=async()=>{
       await evaluate(picker+'.focus({preventScroll:true})')
       assert.ok(await evaluate('document.activeElement==='+picker),'the warehouse checkbox is keyboard-accessible')
       for(const type of ['keyDown','keyUp'])
         await send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32})
     }
     await toggleWarehouse()
     assert.ok(await evaluate(picker+'.checked'))
     await clickVisible(openLedger)
     await until(isVisible+' && Boolean('+dialog+'?.querySelector("th[data-column=code]"))','the single warehouse ledger opens')
     assert.ok(await evaluate('!('+ledgerWarehouseColumn+')'),'a warehouse already named in the title is omitted from the table')
     await closeLedger()
     await toggleWarehouse()
     await clickVisible(openLedger)
     await until(isVisible+' && Boolean('+ledgerWarehouseColumn+')','the all-warehouse ledger keeps the warehouse column')
     await closeLedger()
     await openMenu('reports')
     await until(rowLink,'the stock overview shows a product with a movement report')
     await clickVisible(rowLink)
     await until(isVisible,'the movement report opens from the visible stock grid')
     const toolbarIssues=`(${reportToolbarIssues.toString()})(${dialog})`
     const footerFits=toolbarIssues+'.length===0'
     const verifyFooter=async label=>{
       await until(footerFits,label).catch(async error=>{
         throw new Error((await evaluate(toolbarIssues)).join('; '),{cause:error})
       })
     }
     await verifyFooter('approved report toolbar geometry')
     await verifyReportToolbarDrag(evaluate,send,dialog)
     await verifyCalendarLockBadge(evaluate,send,until,dialog+'.querySelectorAll(".laboratory-date-conversion")')
     await capturePurchaseVisual('workspace-report')
     const confined=`(()=>{const panel=(${dialog})?.closest('[data-workspace-dialog]');const header=document.querySelector('main>.workspace-header');const content=document.querySelector('.tabbed-content');if(!panel||!header||!content)return false;const r=panel.getBoundingClientRect(),d=(${dialog}).getBoundingClientRect(),h=header.getBoundingClientRect(),c=content.getBoundingClientRect();return r.top>=h.bottom-.1&&r.left>=c.left-.1&&r.right<=c.right+.1&&d.top>=r.top-.1&&d.bottom<=r.bottom+.1&&d.left>=r.left-.1&&d.right<=r.right+.1})()`
     assert.ok(await evaluate(confined),'the report and its backdrop fit below the tabs and beside the menu')
     await send('Emulation.setDeviceMetricsOverride',{width:1080,height:740,deviceScaleFactor:1,mobile:false})
     try {
       await until(confined,'the report stays inside the resized workspace')
       await verifyFooter('the narrow report keeps the entire footer visible')
       const viewport=dialog+'.querySelector(".base-grid-table-wrap")'
       await evaluate(`(()=>{const grid=${viewport};grid.scrollLeft=getComputedStyle(grid).direction==='rtl'?-grid.scrollWidth:grid.scrollWidth})()`)
       await until(footerFits+' && Boolean('+dialog+'?.querySelector("[data-stock-total]:not([hidden]) [data-total=filtered]"))',
         'stock totals remain fully visible when their columns scroll into view')
       await clickVisible(tab('inventory'))
       await until(tab('inventory')+'.classList.contains("active")&&!('+isVisible+')','a physical tab click hides the background report')
       await clickVisible(tab('reports'))
       await until(isVisible,'the existing movement report returns with its tab')
       await clickVisible('document.querySelector(".sidebar .collapse-sidebar")')
       await until('document.querySelector(".app-shell").classList.contains("sidebar-collapsed") && '+confined,'collapsing the sidebar preserves workspace bounds')
       await clickVisible(menu)
       await until(tab('partners')+'.classList.contains("active")&&!('+isVisible+')','a physical sidebar click works while the report is open')
     } finally {
       await send('Emulation.clearDeviceMetricsOverride')
     }
     console.log('PASS open workspace report leaves the top tabs and sidebar clickable')
   } finally {
     await send('Fetch.disable')
     socket.removeEventListener('message',interruptReport)
     await send('Page.removeScriptToEvaluateOnNewDocument',{identifier})
   }
   console.log('PASS interrupted report loads on retry and all three reports place reverse results left of the search input')
 }
 const saleEntryTest=process.env.FORM_TEST_SALE_ENTRY==='1'
 if(shipmentReportsTest || releaseAcceptance || releaseRouteSmoke){
  const origin=new URL(base).origin
  const health=await fetch(origin+'/health/yarn-purchase-restore').then(response=>response.json())
  assert.equal(health.databaseGuid,'477634b1-6254-44ce-9656-0a9ce6d36c86')
  const response=await fetch(origin+'/api/auth/development-session',{headers:{Origin:origin}})
  assert.ok(response.ok,'Restored preview development session')
  const {accessToken}=await response.json()
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`
   sessionStorage.setItem('accessToken',${JSON.stringify(accessToken)});
   sessionStorage.setItem('global-trade-workspace-v1',JSON.stringify({active:'commerce',openTabs:['commerce']}));
  `})
 }
 if(releaseAcceptance) await send('Page.navigate',{url:base+'/tests/yarn-purchase-release.html?invoice=a58343ed-dd13-42ec-b32c-05a8409809c8'})
 else await send('Page.navigate', {url:base+'/?form='+(personIdentityTest?'persons':process.env.FORM_TEST_INVOICE_OPEN==='1'?'dashboard':saleEntryTest?'sales':'commerce')})
 if(!shipmentReportsTest && !releaseAcceptance && !releaseRouteSmoke){
  await until("document.querySelector('.development-login button')",'Development login')
  await evaluate("document.querySelector('.development-login button').click()")
 }
 const scope = "document.querySelector('[data-registered-yarn-purchase-preview]')"
 const openPurchaseSupplierSearch = async () => {
  const supplier = scope+'?.querySelector("[data-field-id=supplierId] .system-lookup[data-lookup-source=purchase-suppliers]")'
  const arrow = supplier+'?.querySelector(".number-chevron:not(:disabled)")'
  const search = supplier+'?.querySelector("textarea[role=combobox][data-field=supplierId][aria-expanded=true]:not([readonly]):not(:disabled)")'
  await until(arrow,'purchase supplier picker is enabled')
  await evaluate(arrow+'.click()')
  await until(search+' && document.activeElement === '+search,'opening supplier lookup focuses its editable inline search')
  return search
 }
 const checkDateInk = async expression => {
  const style = await evaluate(`(() => {const s=getComputedStyle(${expression});return [s.color,Number(s.fontWeight),s.outlineStyle,s.borderTopWidth,s.boxShadow]})()`)
  assert.equal(style[0],'rgb(0, 0, 0)')
  assert.ok(style[1]>=700,'date digits are bold')
  assert.deepEqual(style.slice(2),['none','0px','none'],'date focus stays within the text selection')
 }
 async function measureDigits(selector){
  const count=await evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
  assert.ok(count>=4)
  const latencies=[]
  for(let i=0;i<count;i++){
   await evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${i}].focus()`)
   for(const digit of '20000'){
    const before=await evaluate('performance.now()')
    await send('Input.insertText',{text:digit})
    const after=await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()))))')
    latencies.push(after-before)
   }
   assert.equal(await evaluate('document.activeElement.value'),'20,000')
  }
  latencies.sort((a,b)=>a-b)
  console.log(JSON.stringify({fields:count,digits:latencies.length,keyboardToSecondFrameP95Ms:latencies[Math.ceil(latencies.length*.95)-1],maxMs:latencies.at(-1)}))
 }
 if(releaseAcceptance){
   const design=JSON.parse(await readFile(join(releaseAcceptance,'approved-design.json'),'utf8'))
   const saved=design.designerDraft.sectionCanvases['demo.header'].fields
   const header=scope+'.querySelector(\'.laboratory-form-grid[data-section-id="demo.header"]\')'
   await until(scope+'?.querySelector("tbody tr[data-record-id]")','approved form and actual purchase lines')
   const geometry=await evaluate(`(() => {
    const grid=${header},p=grid.getBoundingClientRect()
    const shift=Number(grid.dataset.canvasViewShift??0)-Number(grid.dataset.canvasCoordinateOrigin??0)
    return Object.fromEntries([...grid.querySelectorAll('[data-field-id]')].map(field => [field.dataset.fieldId,Object.fromEntries(['input','label'].flatMap(part => {
      const element=field.querySelector('.designer-'+part+'-part')
      if(!element?.getClientRects().length)return []
      const r=element.getBoundingClientRect()
      return [[part,{left:r.left-p.left-shift,top:r.top-p.top,width:r.width,height:r.height}]]
    }))]))
   })()`)
   const violations=[]
   let measured=0
   for(const [id,parts] of Object.entries(geometry))for(const [part,bounds] of Object.entries(parts)){
    assert.ok(saved[id]?.[part],id+' '+part)
    for(const [key,value] of Object.entries(bounds)){
     measured++
     if(Math.abs(value-saved[id][part][key])>0.1)violations.push([id,part,key,value,saved[id][part][key]])
    }
   }
   assert.deepEqual(violations,[],'approved Canvas geometry')
   assert.ok(measured>=40,'all visible header fields checked')
   const host=scope+'?.querySelector(".base-grid-virtual-wrap")'
   assert.equal(await evaluate(host+'.querySelector("table").getAttribute("aria-rowcount")'),'10002')
   const rows=host+'?.querySelectorAll("tbody tr[data-record-id]")'
   const firstRow=rows+'?.[0]'
   const first=await evaluate(firstRow+'.dataset.recordId')
   assert.ok(await evaluate(rows+'.length')<120)
   await evaluate(firstRow+'.querySelector("td").click()')
   await until(firstRow+'?.getAttribute("aria-selected")==="true"','row selection binding')
   const head=host+'.querySelector("th")'
   assert.equal(await evaluate('getComputedStyle('+head+').position'),'sticky')
   await evaluate('('+host+').scrollTop=1200')
   await until(firstRow+'?.dataset.recordId!=='+JSON.stringify(first),'first virtual scroll')
   const headerTop=await evaluate(head+'.getBoundingClientRect().top')
   const scrolledFirst=await evaluate(firstRow+'.dataset.recordId')
   await evaluate('('+host+').scrollTop=2100')
   await until(firstRow+'?.dataset.recordId!=='+JSON.stringify(scrolledFirst),'virtual range followed scroll')
   const nextHeaderTop=await evaluate(head+'.getBoundingClientRect().top')
   assert.ok(Math.abs(nextHeaderTop-headerTop)<1,'header stays accessible after scroll: '+JSON.stringify([headerTop,nextHeaderTop]))
   const trigger=host+'.querySelector("th .excel-filter-trigger")'
   await evaluate(trigger+'.click()')
   await until("document.querySelector('.excel-filter-menu')",'sticky header filter opens')
   await until('performance.getEntriesByType("resource").some(entry=>entry.name.endsWith("/items/query"))','filter options queried on server')
   await evaluate("document.querySelector('.excel-filter-menu .filter-command b').closest('button').click()")
   await until(host+'.querySelector("tbody tr[data-grid-index][data-record-id]")','column sort switches the table to server paging')
   assert.equal(await evaluate(host+'.querySelector("table").getAttribute("aria-rowcount")'),'10002')
   await evaluate('('+host+').scrollTop=6500')
   await until(host+'.querySelector("tbody tr[data-grid-index][data-record-id][data-row-index]")?.dataset.rowIndex>100','sorting keeps later server pages reachable')
   assert.ok(await evaluate(rows+'.length')<120)
   await reload()
   await until(firstRow+'?.dataset.recordId==='+JSON.stringify(first),'restored scroll origin')
   const id=scope+'.querySelector("[data-field-id=internalNumber] input").value'
   const invoice=await evaluate(id)
   assert.ok(invoice)
   const snapshot=await send('Page.captureScreenshot',{format:'png'})
   await writeFile(join(releaseAcceptance,'operational-preview.png'),Buffer.from(snapshot.data,'base64'))
   await press('F6','F6',117)
   await until("document.querySelector('.invoice-directory table tbody tr[data-record-id]')",'F6 real invoice search')
   await reload()
   await until(scope+'?.querySelector("tbody tr[data-record-id]")','same saved invoice after reload')
   assert.equal(await evaluate(id),invoice)
   await send('Page.navigate',{url:base+'/tests/yarn-purchase-release.html?view&invoice=a58343ed-dd13-42ec-b32c-05a8409809c8'})
   await until(scope+'?.querySelector("tbody tr[data-record-id]")','read-only form displayed')
   assert.equal(await evaluate('Boolean('+scope+'?.querySelector("[data-designer-active], [data-runtime-action=create], [data-runtime-action=save], [data-runtime-action=edit]"))'),false)
   await press('Insert','Insert',45)
   await press(' ','Space',32)
   await press('F3','F3',114)
   assert.equal(await evaluate(scope+'.querySelector("[data-runtime-mode]").dataset.runtimeMode'),'view')
   assert.deepEqual(writes.filter(request=>!request.path.endsWith('/directory')&&!request.path.endsWith('/query')),[])
   assert.deepEqual(errors,[])
   await writeFile(join(releaseAcceptance,'operational-browser.json'),JSON.stringify({
    formId:design.form.id,releaseId:design.integrationHandoff.releaseId,digest:JSON.parse(await readFile(join(releaseAcceptance,'baseline-manifest.json'),'utf8')).digest,
    measuredCoordinates:measured,roundTrip:'saved invoice read before and after reload',view:'real API without editing',
    browserRows:10001,checks:['approved-appearance','runtime-controls','keyboard-and-focus','row-selection-binding','sticky-header-controls','bounded-browser-rendering']
   },null,2))
   console.log('PASS precise approved purchase Canvas, saved invoice reload, real large grid, F6 and read-only view')
 } else if(releaseRouteSmoke){
   const formId='form.new.yarn-purchase-demo-20261115-9f36c2'
   await until(scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','existing purchase menu opens operational editor')
   assert.ok(await evaluate(scope+'.querySelector(".form-runtime-banner").textContent.includes("عملیاتی")'))
   assert.equal(await evaluate(scope+'.dataset.registeredYarnPurchasePreview'),'9631b776-5de9-4bb1-b050-5c048e95e550')
   assert.equal(await evaluate(`Boolean(document.querySelector('.pending-form-design-menu [data-form-id="${formId}"]'))`),false)
   await send('Page.navigate',{url:base+'/?formDesign='+formId})
   await until("document.querySelector('.form-tab-pane.active [data-purchase-operational-view=true] [data-runtime-mode=view]')",'Laboratory approved form opens operational view')
   assert.equal(await evaluate("Boolean(document.querySelector('.form-tab-pane.active [data-designer-active], .form-tab-pane.active [data-runtime-action=create]'))"),false)
   await evaluate("[...document.querySelectorAll('.form-tab-pane.active button')].find(button=>button.textContent==='بازگشت به آزمایشگاه').click()")
   await until("document.querySelector('.form-tab-pane.active [data-synthetic-only=true]')",'returns to Laboratory')
   assert.deepEqual(errors,[])
   console.log('PASS exact operational purchase route, pending item hidden, and Laboratory view only')
 } else if(process.env.FORM_TEST_ROUTE_AUDIT==='1'){
   await until("document.querySelector('.form-tabs [data-workspace-route]')",'authenticated workspace')
   const catalog=['dashboard','persons','brands','warehouses','productGroups','formLaboratory','yarns','purchaseOrders','commerce','purchases','inventory','sales','finance','checks','partners','reports','users','dataBackup','businessContract','settings']
   for(const route of catalog){
     const result=await evaluate(`(async()=>{
       const start=performance.now(),route=${JSON.stringify(route)}
       window.dispatchEvent(new CustomEvent('open-operational-form',{detail:route}))
       for(let i=0;i<500;i++){
         await new Promise(resolve=>requestAnimationFrame(resolve))
         const tab=document.querySelector('.form-tabs [data-workspace-route="'+route+'"].active')
         const pane=document.querySelector('.form-tab-pane.active')
         if(tab&&pane?.querySelector('table,form,section,article,.panel:not([role=status]),.form-laboratory-page,.settings-shortcuts')&&pane.innerText.trim().length>4){
           return {route,shellMs:Math.round(performance.now()-start),hasGrid:!!pane.querySelector('table'),alert:!!pane.querySelector('.workspace-page-error')}
         }
       }
       return {route,unverified:true}
     })()`)
     console.log(JSON.stringify(result))
     assert.ok(!result.unverified && !result.alert, `Scaled browser route failed: ${route}`)
   }
 }else if(process.env.FORM_TEST_INVOICE_OPEN==='1'){
   await until("document.querySelector('.form-tabs [data-workspace-route]')",'authenticated workspace')
   for(const route of ['commerce','sales','commerce','sales']){
     const sample=await evaluate(`(async()=>{
       const route=${JSON.stringify(route)}, start=performance.now()
       window.dispatchEvent(new CustomEvent('open-operational-form',{detail:route}))
       let shellMs
       for(let i=0;i<1000;i++){
         await new Promise(resolve=>requestAnimationFrame(resolve))
         const pane=document.querySelector('.form-tab-pane.active')
         const frame=pane?.querySelector('.invoice-opening-frame,.invoice-sale-surface,[data-registered-yarn-purchase-preview]')
         if(!frame||!document.querySelector('.form-tabs [data-workspace-route="'+route+'"].active'))continue
         shellMs??=Math.round(performance.now()-start)
         const id=frame.querySelector('[data-field-id=internalNumber] input')?.value
         if(id)return {route,shellMs,documentMs:Math.round(performance.now()-start),id}
       }
       return {route,shellMs,timedOut:true}
     })()`)
     console.log(JSON.stringify(sample))
     assert.ok(sample.id,'saved document opens in '+route)
   }
 }else if(process.env.FORM_TEST_SEARCH_LAYOUT_ONLY==='1'){
   await verifyLocalizedSearchPlacement()
 }else if(process.env.FORM_TEST_REPORT_ROUTES==='1'){
   await verifyReportRoutes()
 }else if(process.env.FORM_TEST_PURCHASE_TYPES==='1'){
   await until(scope+'?.querySelector("[data-runtime-action=create]")','the development sign-in and purchase form are ready')
   await verifyPurchaseEntryKinds()
 }else if(process.env.FORM_TEST_INVOICE_LAYOUT==='1'){
   const invoice=scope+"?.querySelector('[data-field-id=internalNumber] input')"
   await until(scope+"?.querySelector('[data-operational-entry=true] [data-runtime-action=previous]:not(:disabled)') && "+invoice+"?.value",'latest saved purchase')
   const savedAppearance = await evaluate(`(() => {
     const form = ${scope};
     const number = ${invoice};
     const button = form?.querySelector('.laboratory-footer [data-runtime-action=previous]:not(:disabled)');
     if (!number || !button) return false;
     const label = number.closest('[data-field-id=internalNumber]').querySelector('.designer-label-part');
     const style = getComputedStyle(number), rect = button.getBoundingClientRect();
     return { top:rect.top, bottom:rect.bottom, height:rect.height, viewport:innerHeight, background:style.backgroundColor, border:style.borderTopColor, weight:Number(style.fontWeight), font:parseFloat(style.fontSize), label:parseFloat(getComputedStyle(label).fontSize), readOnly:number.readOnly, disabled:number.disabled };
   })()`);
   const {top,bottom,height,viewport,background,border,weight,font,label} = savedAppearance;
   assert.ok(top >= 0 && bottom <= viewport && height > 0 && background === 'rgba(0, 0, 0, 0)' && border === 'rgba(0, 0, 0, 0)' && weight >= 700 && font >= label + 2,
     'the saved invoice footer is visible and the assigned number is bold and unboxed: ' + JSON.stringify(savedAppearance))
   const paymentWidths=await evaluate(`[...(${scope}).querySelectorAll('[data-invoice-loading-peer=paymentTerms] .designer-input-part,[data-invoice-loading-peer=payer] .designer-input-part,[data-field-id="field.8625c812-66b0-4d45-9252-bd3f7ccab843"] .designer-input-part')].map(e=>e.getBoundingClientRect().width).sort((a,b)=>a-b)`)
   assert.equal(paymentWidths.length,3)
   assert.ok(paymentWidths.every((width,index)=>Math.abs(width-[99,114,147][index])<1),'purchase leaves room for loading preview: '+JSON.stringify(paymentWidths))
   const assertDocumentNumber = async selector => {
     const field=await evaluate(`(() => {
       const root=document.querySelector(${JSON.stringify(selector)})
       const number=root?.querySelector('[data-system-document-number]')
       const label=root?.querySelector('[data-document-number-label]')
       if (!number || !label) return null
       const n=number.getBoundingClientRect(), l=label.getBoundingClientRect(), style=getComputedStyle(number)
       return { colon:label.textContent.endsWith(':'), align:style.textAlign, dir:number.dir,
         sameRow:Math.abs((n.top+n.bottom-l.top-l.bottom)/2)<3,
         labelOnRight:l.left>=n.right-.5, readOnly:number.readOnly }
     })()`)
     assert.deepEqual(field,{colon:true,align:'right',dir:'ltr',sameRow:true,labelOnRight:true,readOnly:true},selector)
   }
   await assertDocumentNumber('[data-registered-yarn-purchase-preview] [data-field-id=internalNumber]')
   const initial=await evaluate(invoice+'.value')
   await capturePurchaseVisual('after-purchase-browse')
   const walk=Number(process.env.FORM_TEST_PURCHASE_HISTORY_COUNT||0)
   if(walk>1){
     const seen=[initial]
     let large=0
     for(let i=1;i<walk;i++){
       await press('PageUp','PageUp',33)
       await until(invoice+"?.value && "+invoice+'.value!=='+JSON.stringify(seen.at(-1)),'previous document '+i)
       const key=await evaluate(invoice+'.value')
       assert.ok(!seen.includes(key),'unique number across history')
       seen.push(key)
       const table=scope+"?.querySelector('table[aria-rowcount]')"
       const total=await evaluate("Number("+table+"?.getAttribute('aria-rowcount'))-1")
       if(total>10000){
         assert.ok(await evaluate(table+".querySelectorAll('tbody tr[data-record-id]').length<120"),'bounded invoice rows')
         await evaluate("(()=>{const w="+table+".closest('.base-grid-table-wrap');w.scrollTop=w.scrollHeight})()")
         await until(table+"?.querySelector('[data-row-index=\""+(total-1)+"\"]')",'final line available')
         large++
       }
     }
     for(let i=seen.length-2;i>=0;i--){
       await press('PageDown','PageDown',34)
       try{
         await until(invoice+'.value==='+JSON.stringify(seen[i]),'forward document '+i)
       }catch(error){
         console.error({expected:seen[i],observed:await evaluate(invoice+'.value'),active:await evaluate("document.activeElement?.outerHTML.slice(0,200)"),keys:seen.slice(27)})
         throw error
       }
     }
     if(process.env.FORM_TEST_LARGE_PURCHASES)assert.equal(large,Number(process.env.FORM_TEST_LARGE_PURCHASES),'wide invoices traversed')
     console.log(JSON.stringify({roundTripDocuments:seen.length,largeInvoices:large}))
   }
   await press('PageUp','PageUp',33)
   await until(invoice+'.value!=='+JSON.stringify(initial),'previous saved purchase')
   await press('PageDown','PageDown',34)
   await until(invoice+'.value==='+JSON.stringify(initial),'latest saved purchase restored')
   await press('F6','F6',117)
   await until("document.querySelector('.invoice-directory .invoice-number-link')",'purchase directory')
   await press('Escape','Escape',27)
   await evaluate(scope+".querySelector('[data-runtime-action=create]').click()")
   await until(scope+"?.querySelector('[data-runtime-action=save]')",'purchase entry')
   await until(scope+"?.querySelector('[data-runtime-mode=create] [data-field-id=internalNumber] input')?.offsetWidth",'purchase entry input geometry')
   const captureHeader=scopeSelector=>evaluate(`Object.fromEntries(['invoiceDate','internalNumber','supplierId','externalInvoiceNumber'].map(id=>{
     const slot=document.querySelector(${JSON.stringify(scopeSelector)}+' [data-field-id="'+id+'"]')
     const el=slot.querySelector('.laboratory-dual-date,.system-lookup,.laboratory-code-control,.system-document-number')??slot.querySelector('input')
     const r=el.getBoundingClientRect(), l=slot.querySelector('.designer-label-part,.invoice-header-field>span:first-child')?.getBoundingClientRect()
     return [id,{x:r.x,y:r.y,w:r.width,h:r.height,label:l&&{x:l.x-r.x,y:l.y-r.y,w:l.width,h:l.height}}]
   }))`)
   const purchase=await captureHeader('[data-registered-yarn-purchase-preview]')
   const saveButton=scope+'?.querySelector(".laboratory-footer [data-runtime-action=save]")'
   await until(saveButton+' && !'+saveButton+'.disabled','the purchase save button is ready during entry')
   await evaluate(saveButton+'.click()')
   const saveAlert=scope+'?.querySelector(".purchase-save-alert[role=alert]")'
   await until(saveAlert+'?.textContent.includes("تأمین")','saving an incomplete purchase names the missing header field')
   assert.ok(await evaluate(`(() => {const r=(${saveAlert}).getBoundingClientRect();return r.bottom<=innerHeight&&r.top>=0&&r.height>0})()`),
     'the validation reason can be seen next to the save bar')
   console.log('PASS purchase save reports validation errors in view')
   await capturePurchaseVisual('after-purchase-entry')
   const captureAppearance=(selector,isPurchase)=>evaluate(`(() => {
     const root=document.querySelector(${JSON.stringify(selector)}), reference=${isPurchase}
     const get=s=>root.querySelector(s)
     const style=(node,keys)=>node&&Object.fromEntries(keys.map(key=>[key,getComputedStyle(node)[key]]))
     const surface=get(reference?'.laboratory-form-frame':'.invoice-sale-surface')??root
     const field=get('[data-field-id=externalInvoiceNumber] input:not([type=hidden])')
     return {
       surface:style(surface,['backgroundColor','backgroundImage','borderTopLeftRadius','color']),
       banner:style(get(reference?'.form-laboratory-banner':'.invoice-sale-title'),['backgroundColor','borderTopLeftRadius']),
       editor:style(get(reference?'.form-document-editor':'.invoice-sale-editor'),['backgroundColor','borderTopLeftRadius']),
       grid:style(get(reference?'.form-document-grid':'.invoice-sale-lines'),['backgroundColor','borderTopLeftRadius']),
       number:style(get('[data-field-id=internalNumber] input'),['backgroundColor','borderTopLeftRadius','fontSize','borderTopWidth']),
       reference:style(field,['backgroundColor','borderTopLeftRadius','fontSize','borderTopWidth']),
       label:style(get('[data-field-id=internalNumber] :is(.designer-label-part,label > span)'),['fontSize','fontWeight']),
       heading:style(get('.base-grid-table th[data-column]'),['height','backgroundColor','color','borderRightColor']),
       row:style(get('.base-grid-table tbody td'),['height','borderRightColor']),
       footer:style(get('.laboratory-footer'),['backgroundColor','minHeight','overflowX','gap']),
       search:style(get('.grid-toolbar input[type=search]'),['backgroundColor','borderTopLeftRadius','height']),
     }
   })()`)
   const purchaseStyle=await captureAppearance('[data-registered-yarn-purchase-preview]',true)
   const currentViewport = await evaluate('({width:innerWidth,height:innerHeight})')
   await send('Emulation.setDeviceMetricsOverride',{width:2200,height:currentViewport.height,deviceScaleFactor:1,mobile:false})
   const purchaseEdges = `(() => {
     const editor = document.querySelector('[data-registered-yarn-purchase-preview] .form-document-editor')
     const rect = id => editor.querySelector('[data-field-id="'+id+'"] .designer-input-part').getBoundingClientRect()
     const leftFields = ['internalNumber','externalInvoiceNumber','field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc'].map(rect)
     const date = rect('invoiceDate'), terms = rect('paymentTerms')
     const indicator = rect('demo.containerLoadIndicator'), panel = editor.querySelector('.laboratory-form-grid').getBoundingClientRect()
     return {left:Math.min(...leftFields.map(field=>field.left))-panel.left,right:panel.right-date.right,
       gapLeft:indicator.left-Math.max(...leftFields.map(field=>field.right)),gapRight:terms.left-indicator.right,
       previewWidth:indicator.width,panelWidth:panel.width}
   })()`
   await until(`(${purchaseEdges}).panelWidth>1700 && (${purchaseEdges}).left < 48`,'wide purchase header follows the available viewport')
   const edges = await evaluate(purchaseEdges)
   await capturePurchaseVisual('after-purchase-wide')
   assert.ok(Math.abs(edges.left - 20) <= 1 && Math.abs(edges.right - 20) <= 1, JSON.stringify(edges))
   assert.ok(edges.gapLeft >= 12 && edges.gapRight >= 12 && edges.previewWidth > 420, JSON.stringify(edges))
   await send('Emulation.clearDeviceMetricsOverride')
   const supplierSearch = await openPurchaseSupplierSearch()
   await send('Input.insertText',{text:'XINSLI'})
   assert.ok(await evaluate(supplierSearch+' === document.activeElement && '+supplierSearch+'.value === "XINSLI"'),'typing immediately reaches the focused supplier search')
   const supplierResult = `[...document.getElementById((${supplierSearch}).getAttribute('aria-controls')).querySelectorAll('[role=option] textarea')].find(input=>input.value.includes('XINSLI'))`
   await until(supplierResult,'the linked list renders the matching supplier')
   await evaluate(supplierResult+'.closest("[role=option]").click()')
   await until(scope+'?.querySelector("[data-field-id=supplierId] textarea[aria-expanded=false]")?.value.includes("XINSLI")','the filtered supplier is selected in the invoice')
   console.log('PASS purchase supplier combobox receives focus, searches and selects the matching supplier')
   const attachment = scope+'.querySelector(\'[data-field-id="field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc"] button[data-enter-control]\')'
   await evaluate(attachment+'.focus()')
   await press('Enter','Enter',13)
   const yarnCode = scope+'?.querySelector("td[data-column=yarnCode] textarea")'
   const colorCode = scope+'?.querySelector("td[data-column=yarnColorCode] textarea")'
   const packaging = scope+'?.querySelector("select[data-invoice-row-editor=packaging]")'
   const popup = 'document.querySelector("[data-component-popup]")'
   await until(yarnCode+' === document.activeElement','invoice enters the yarn code cell')
   await send('Input.insertText',{text:'1010'})
   await until(popup,'typing the yarn code opens its search list')
   await press('Enter','Enter',13)
   await until(colorCode+' === document.activeElement','exact yarn code advances to its color')
   assert.equal(await evaluate('Boolean('+popup+')'),false,'confirmed yarn search vanishes on entering the color cell')
   const {yarnId,defaultPackaging} = await evaluate(`(async () => {
     const {apiRequest}=await import('/src/api.ts')
     const yarn=await apiRequest('/api/system-lookups/yarns/by-code?code=1010')
     const record=await apiRequest('/api/yarns/'+(yarn.recordId??yarn.id))
     return {yarnId:yarn.recordId??yarn.id,defaultPackaging:record.definition.packaging.find(option=>option.isDefault)?.packagingName}
   })()`)
   assert.ok(defaultPackaging,'item 1010 has an approved default in its definition')
   await until(packaging+'?.value === '+JSON.stringify(defaultPackaging),'item 1010 inherits its own saved packaging default')
   await press('Enter','Enter',13)
   const colorSearch = 'document.querySelector("[data-component-popup] .component-choice-search")'
   await until(colorSearch+' === document.activeElement','color chooser opens with its search focused')
   await send('Input.insertText',{text:'1400'})
   const colorResult = '[...document.querySelectorAll("[data-component-popup] [role=option]")].find(option=>/[۱1][۴4][۰0][۰0]$/.test(option.textContent.trim()))'
   await until(colorResult,'color 1400 appears for the selected yarn')
   await evaluate(colorResult+'.click()')
   await until(packaging+' === document.activeElement && !'+popup,'choosing the color closes the popup and advances to packaging')
   assert.equal(await evaluate(packaging+'.value'),defaultPackaging,'choosing a color preserves the default packaging')
   const manualPackaging = await evaluate(`(() => {
     const control=${packaging}
     const other=Array.from(control.options).find(option=>option.value&&option.value!==control.value)
     control.value=other.value
     control.dispatchEvent(new Event("change",{bubbles:true}))
     return other.value
   })()`)
   await until(packaging+'?.value === '+JSON.stringify(manualPackaging),'the operator can override the default for this row')
   await evaluate(yarnCode+'.focus();'+yarnCode+'.select()')
   await send('Input.insertText',{text:'101'})
   await until(popup+' && '+yarnCode+' === document.activeElement','typing reopens the invoice yarn search')
   await evaluate(packaging+'.focus()')
   await until('!'+popup+' && '+packaging+' === document.activeElement','focus outside the inline picker closes it without pulling focus back')
   assert.equal(await evaluate(packaging+'.value'),manualPackaging,'closing an unrelated lookup preserves the manual packaging')
   console.log('PASS invoice yarn and color popups close on confirmation and outside focus')

   // Supply an isolated draft in the browser so no invoice or cargo is written to the API.
   const containerNumber='QACONT901', waybill='QA-WAYBILL-901'
   const cargo={yarnItemId:yarnId,yarnCode:'1010',yarn:'QA yarn',yarnColorCode:'1400',packaging:defaultPackaging,
     packageCount:30,netWeight:1000,grossWeight:1100,unitPriceCNY:20,cbm:3.56}
   const draft={mode:'create',recordId:null,values:{internalNumber:'K9990901',invoiceDate:'2026-12-01',
     '__invoiceItems:demo.items':JSON.stringify({rows:[
       {...cargo,id:'qa-original',transportMode:'SEA',equipmentType:'40HQ',containerNumber,billOfLading:waybill},
       {...cargo,id:'qa-truck',transportMode:'ROAD',equipmentType:'TRUCK',containerNumber:'QATRUCK901',billOfLading:'QA-ROAD-901'},
       {...cargo,id:'qa-continuing',transportMode:'SEA',netWeight:1020,grossWeight:1130,inlineNew:1},
     ],shipment:{rosters:[{number:waybill,containers:[containerNumber]}]},editors:{containerNumber:{type:'text'}},invoiceSummary:true,operational:true,transportModes:true})}}
   let freightPreview
   let previewSucceeds = false
   let presetFreight = false
   let submittedShipment
   const purchaseApi="(await import('/src/api.ts')).apiRequest"
   // This synthetic cargo has no purchase order. Scope the optional setting to its intercepted requests.
   const settingsForSave={...await evaluate(`(async()=> (${purchaseApi})('/api/yarn-purchase-phase1/form-settings'))()`),requireOrder:false}
   const interceptDraft=async({data})=>{
     const event=JSON.parse(data)
     if(event.method!=='Fetch.requestPaused')return
     const {requestId,request}=event.params
     if(request.url.endsWith('/shipment-drafts')){
       submittedShipment=JSON.parse(request.postData)
       return send('Fetch.fulfillRequest',{requestId,responseCode:409,
         responseHeaders:[{name:'Content-Type',value:'application/json'}],
         body:Buffer.from(JSON.stringify({error:'QA shipment captured'})).toString('base64')})
     }
     if(request.url.endsWith('/shipment-freight-preview')){
       freightPreview=JSON.parse(request.postData)
       const response=previewSucceeds ? freightPreview.map(({id})=>({
         id,baseUsd:presetFreight?'300':null,extraUsd:null,existingAmount:presetFreight?'300':null,
         cargo:presetFreight?[{id:'previous-cargo',goods:'Previous cargo',invoiceNumber:'PREVIOUS',cbm:'68',weight:'100',gross:'120'}]:[],
       })) : {error:'QA: خطای ثبت کرایه'}
       return send('Fetch.fulfillRequest',{requestId,responseCode:previewSucceeds?200:409,
         responseHeaders:[{name:'Content-Type',value:'application/json'}],
         body:Buffer.from(JSON.stringify(response)).toString('base64')})
     }
     if(request.method!=='GET')return send('Fetch.continueRequest',{requestId})
     const result=request.url.endsWith('/form-settings') ? settingsForSave : {draft,version:'c2VlZA=='}
     await send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],
       body:Buffer.from(JSON.stringify(result)).toString('base64')})
   }
   socket.addEventListener('message',interceptDraft)
   await send('Fetch.enable',{patterns:['entry-draft','form-settings'].map(endpoint=>({urlPattern:'*/api/yarn-purchase-phase1/'+endpoint}))})
   await reload()
   const item = id => scope+'?.querySelector('+JSON.stringify('tr[data-record-id="'+id+'"]')+')'
   const continued=item('qa-continuing')
   await until(item('qa-original')+'?.nextElementSibling==='+item('qa-truck')+' && '+item('qa-truck')+'?.nextElementSibling==='+continued+' && Boolean('+continued+')',
     'the isolated draft starts with the truck between the existing cargo and the pending continuation')
   await capturePurchaseVisual('before-continuation')
   await evaluate(continued+'.querySelector("td[data-column=yarnCode]").click()')
   const equipmentEditor=continued+'?.querySelector("button[data-invoice-row-editor=containerNumber]")'
   await until(equipmentEditor,'the pending row can be assigned')
   await evaluate(equipmentEditor+'.click()')
   const numberEntry='document.querySelector(".invoice-equipment-fields input")'
   const confirmEquipment='document.querySelector(".invoice-shipment-form button[type=submit]")'
   await until(numberEntry+'?.value==='+JSON.stringify(containerNumber)+' && document.activeElement==='+confirmEquipment,
     'the only eligible previously loaded container is prefilled and ready to confirm')
   await press('Enter','Enter',13)
   const original=item('qa-original'), truck=item('qa-truck')
   await until('!'+confirmEquipment+' && '+original+'?.nextElementSibling==='+continued+' && '+continued+'?.nextElementSibling==='+truck+
     ' && '+original+'?.querySelector("td[data-column=containerNumber]")?.rowSpan===2'+
     ' && '+original+'?.querySelector("td[data-column=billOfLading]")?.rowSpan===2',
     'one confirmation groups nonadjacent cargo and merges the container and bill cells around the separate truck')
   assert.equal(await evaluate(continued+'.querySelector("td[data-column=netWeight]").textContent.trim()'),'1,020','the continued cargo retains its own values')
   await capturePurchaseVisual('after-continuation')
   const smallContainer='QACONT920'
   const sea={...cargo,transportMode:'SEA',equipmentType:'40HQ',containerNumber,billOfLading:waybill}
   const snapshot=JSON.parse(draft.values['__invoiceItems:demo.items'])
   snapshot.rows=[
     {...sea,id:'qa-a1'},
     {...sea,id:'qa-a2'},
     {...cargo,id:'qa-road',transportMode:'ROAD',equipmentType:'TRUCK',containerNumber:'QATRUCK901',billOfLading:'QA-ROAD-901'},
     {...sea,id:'qa-a3'},
     {...sea,id:'qa-small',equipmentType:'20GP',containerNumber:smallContainer},
     {...sea,id:'qa-a4'},
     {...cargo,id:'qa-pending-1',transportMode:'SEA',netWeight:1020,grossWeight:1130,inlineNew:1},
     {...cargo,id:'qa-pending-2',transportMode:'SEA',netWeight:1030,grossWeight:1140,inlineNew:1},
   ]
   snapshot.shipment.rosters[0].containers.push(smallContainer)
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await reload()
   const body=scope+'?.querySelector("tbody")'
   const ids=body+' && Array.from(('+body+').querySelectorAll("tr[data-record-id]"),row=>row.dataset.recordId)'
   const expectOrder=(expected)=>'JSON.stringify('+ids+')==='+JSON.stringify(JSON.stringify(expected))
   const groupSpan=(id,column,count)=>item(id)+'?.querySelector("td[data-column='+column+']")?.rowSpan==='+count
   const loaded=['qa-a1','qa-a2','qa-a3','qa-a4']
   await until(expectOrder([...loaded,'qa-small','qa-road','qa-pending-1','qa-pending-2'])+' && '+
     groupSpan('qa-a1','containerNumber',4)+' && '+groupSpan('qa-a1','billOfLading',5),
     'a legacy draft immediately consolidates four scattered lines, keeps the 20-foot container separate and puts the truck last')
   await capturePurchaseVisual('restored-scattered-containers')
   const chooseContinuation=async id=>{
     const row=item(id)
     await evaluate(row+'.querySelector("td[data-column=yarnCode]").click()')
     const button=row+'?.querySelector("button[data-invoice-row-editor=containerNumber]")'
     await until(button,'the next line can choose its container')
     await evaluate(button+'.click()')
     const choice='[...document.querySelectorAll("[data-equipment-candidate]:not(:disabled)")].find(button=>button.querySelector("bdi")?.textContent==='+JSON.stringify(containerNumber)+')'
     await until(choice,'the partially loaded container remains eligible')
     await evaluate(choice+'.click()')
     await until('document.activeElement==='+confirmEquipment,'confirmation is focused for the selected container')
     await press('Enter','Enter',13)
   }
   await chooseContinuation('qa-pending-1')
   loaded.push('qa-pending-1')
   await until(expectOrder([...loaded,'qa-small','qa-road','qa-pending-2'])+' && '+
     groupSpan('qa-a1','containerNumber',5)+' && '+groupSpan('qa-a1','billOfLading',6)+
     ' && document.activeElement.closest("tr")?.dataset.recordId==="qa-pending-2"',
     'the first confirmation finishes grouping before the next outstanding line receives focus')
   await chooseContinuation('qa-pending-2')
   loaded.push('qa-pending-2')
   const expectedPrefix=[...loaded,'qa-small','qa-road']
   await until('('+ids+')?.length===9 && JSON.stringify(('+ids+').slice(0,8))==='+JSON.stringify(JSON.stringify(expectedPrefix))+
     ' && '+groupSpan('qa-a1','containerNumber',6)+' && '+groupSpan('qa-a1','billOfLading',7)+
     ' && document.activeElement.closest("tr")?.dataset.recordId===('+ids+').at(-1)',
     'the second confirmation expands both merged cells before opening a fresh line')
   assert.equal(await evaluate(item('qa-pending-2')+'.querySelector("td[data-column=netWeight]").textContent.trim()'),'1,030')
   assert.equal(await evaluate(item('qa-small')+'.querySelector("td[data-column=containerNumber]").rowSpan'),1)
   assert.equal(await evaluate(item('qa-road')+'.querySelector("td[data-column=billOfLading]").rowSpan'),1)
   await capturePurchaseVisual('after-repeated-continuation')
   console.log('PASS restored and repeatedly completed purchase rows remain grouped by shipment')
   snapshot.rows=[
     {...sea,id:'qa-full',netWeight:22000,grossWeight:24000,packageCount:600,cbm:72},
     {...cargo,id:'qa-new-equipment',transportMode:'SEA',inlineNew:1},
   ]
   snapshot.shipment.rosters[0].containers=[containerNumber]
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await reload()
   const newItem=item('qa-new-equipment')
   await until(newItem,'the draft has a full container and one pending allocation')
   const fixedHeader=scope+'?.querySelector("[data-field-id=internalNumber]")?.getBoundingClientRect().toJSON()'
   const previousHeader=await evaluate(fixedHeader)
   await evaluate(newItem+'.querySelector("td[data-column=yarnCode]").click()')
   const newEquipment=newItem+'?.querySelector("button[data-invoice-row-editor=containerNumber]")'
   await until(newEquipment,'the pending allocation can open equipment selection')
   await evaluate(newEquipment+'.click()')
   const typeField='document.querySelector("[data-equipment-type] input")'
   await until(numberEntry+'===document.activeElement && '+typeField+'?.value==="40HQ"',
     'after a full container the new number and High Cube default are available immediately')
   const dialogRoot='document.querySelector(".invoice-shipment-form")'
   assert.equal(await evaluate(numberEntry+'.closest("label").textContent.trim()'),'شماره کانتینر جدید')
   assert.equal(await evaluate(dialogRoot+'.querySelectorAll("[data-equipment-candidate]:disabled").length'),1)
   assert.deepEqual(await evaluate(fixedHeader),previousHeader,'the dialog preserves invoice header coordinates')
   await evaluate('void (window.qaNewEquipmentForm='+dialogRoot+')')
   await send('Input.insertText',{text:'QANEW40NUMBER'})
   await capturePurchaseVisual('full-container-inline-type')
   await press('Enter','Enter',13)
   await until(typeField+'===document.activeElement','number Enter moves directly to the visible type selector')
   await press('Enter','Enter',13)
   const typeList='document.querySelector('+JSON.stringify('[data-component-popup][data-component-definition="base-form.value-list"]')+')'
   await until(typeList,'type Enter opens the shared list')
   const options=typeList+'.querySelectorAll(".person-number-row .number-row-value")'
   assert.deepEqual(new Set(await evaluate('[...('+options+')].map(option=>option.textContent)')),new Set(['20GP','40GP','40HQ']))
   await evaluate(typeList+'.querySelector(".person-primary").focus()')
   for(let step=0;step<3;step++){
     if(await evaluate('document.activeElement.closest(".person-number-row")?.querySelector(".number-row-value")?.textContent==="20GP"'))break
     await press('ArrowDown','ArrowDown',40)
   }
   assert.equal(await evaluate('document.activeElement.closest(".person-number-row")?.querySelector(".number-row-value")?.textContent'),'20GP')
   await press('Enter','Enter',13)
   await until(confirmEquipment+'===document.activeElement && '+typeField+'?.value==="20GP"','type Enter accepts 20 feet and focuses confirmation')
   assert.equal(await evaluate(dialogRoot+'===window.qaNewEquipmentForm && '+numberEntry+'.value==="QANEW40NUMBER"'),true,'number and type stay together in the original dialog')
   await press('Enter','Enter',13)
   const seaBillDialog='document.querySelector('+JSON.stringify('[role=dialog][aria-label="کانتینرهای بارنامه"]')+')'
   await until(seaBillDialog+' && '+newItem+'?.querySelector("[data-invoice-container=QANEW40NUMBER]") && '+
     seaBillDialog+'.querySelector("input[type=number]")===document.activeElement',
     'equipment confirmation directly opens the linked waybill and focuses its editable container count')
   assert.equal(await evaluate(seaBillDialog+'.querySelector("input").value'),waybill,'the existing sea waybill number is retained')
   assert.deepEqual(await evaluate('[...('+seaBillDialog+').querySelectorAll(".invoice-shipment-slots input")].map(field=>field.value)'),
     [containerNumber, 'QANEW40NUMBER'],'the new equipment is already in its own slot under the same waybill')
   assert.equal(await evaluate(seaBillDialog+'.querySelector("input[type=number]").value'),'2')
   await capturePurchaseVisual('auto-waybill')
   await evaluate(seaBillDialog+'.querySelector("button[type=submit]").click()')
   await until('!'+seaBillDialog+' && '+groupSpan('qa-full','billOfLading',2),'saving the same waybill includes the new container')
   const activeCode='document.activeElement'
   await until(`${activeCode}.matches('td[data-column=yarnCode] textarea') &&
     ${activeCode}.closest('tr').dataset.recordId!==${JSON.stringify('qa-new-equipment')} &&
     ${activeCode}.closest('tr').dataset.recordId!==${JSON.stringify('qa-full')}`,
     'confirming the expanded waybill focuses the actual code input of the newly created line')
   const blankColumns=['yarnCode','yarn','yarnColorCode','packaging','packageCount','netWeight','grossWeight',
     'unitPriceCNY','lineAmount','transportMode','containerNumber','billOfLading']
   const rowFields=await evaluate(`(() => {
     const row=document.activeElement.closest('tr')
     return Object.fromEntries(${JSON.stringify(blankColumns)}.map(column=>{
       const cell=row.querySelector('td[data-column='+column+']')
       return [column,cell?.querySelector('textarea,input,select')?.value ?? cell?.textContent.trim()]
     }))
   })()`)
   assert.deepEqual(rowFields,Object.fromEntries(blankColumns.map(column=>[column,''])),
     'every data cell is empty before starting the next row, including calculated amount and transport')
   await send('Input.insertText',{text:'101'})
   assert.equal(await evaluate('document.activeElement.value'),'101','typing immediately goes into the new product code')
   await press('Escape','Escape',27)
   await capturePurchaseVisual('blank-invoice-next-row')
   console.log('PASS expanded waybill opens a blank next line with typing focus on the product code')
   await evaluate(newItem+'.querySelector("td[data-column=yarnCode]").click()')
   const transport=newItem+'?.querySelector("[data-invoice-row-editor=transportMode]")'
   await until(transport,'the assigned sea row stays editable')
   assert.deepEqual(await evaluate('[...('+transport+').options].filter(option=>!option.disabled).map(option=>option.value)'),['SEA'],
     'an invoice with sea cargo excludes road and rail')
   snapshot.rows=[{...cargo,id:'qa-road-first',transportMode:'ROAD',inlineNew:1}]
   snapshot.shipment.rosters=[]
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await reload()
   const roadItem=item('qa-road-first')
   await until(roadItem,'a separate road draft starts without a sea waybill')
   await evaluate(roadItem+'.querySelector("td[data-column=yarnCode]").click()')
   const roadEquipment=roadItem+'?.querySelector("button[data-invoice-row-editor=containerNumber]")'
   await until(roadEquipment,'the road row can choose a truck')
   await evaluate(roadEquipment+'.click()')
   await until(dialogRoot+'?.querySelector("input")===document.activeElement','road equipment entry is focused')
   await send('Input.insertText',{text:'QANEWTRUCK'})
   await press('Enter','Enter',13)
   const truckBillDialog='document.querySelector('+JSON.stringify('[role=dialog][aria-label="بارنامهٔ تراک"]')+')'
   const truckBillNumber=truckBillDialog+'?.querySelector("input")'
   await until(truckBillNumber+'===document.activeElement','truck confirmation immediately opens the focused waybill number input')
   assert.equal(await evaluate(truckBillNumber+'.value'),'')
   await send('Input.insertText',{text:'QA-WAYBILL-TRUCK-NEW'})
   assert.equal(await evaluate(truckBillNumber+'.value'),'QA-WAYBILL-TRUCK-NEW','typing reaches the waybill without an extra Enter')
   await press('Escape','Escape',27)
   await until('!'+truckBillDialog,'close the isolated truck waybill editor')
   console.log('PASS equipment confirmation opens the waybill editor and focuses its first editable field without another Enter')
   console.log('PASS a full container offers a same-dialog number and type with 40HQ default and Enter selection')
   const supplier=await evaluate(`(async()=>{
     const {getSystemLookupSource}=await import('/src/components/base-form/systemLookupSources.tsx')
     const result=await getSystemLookupSource('purchase-suppliers').search('XINSLI',1,[],new AbortController().signal)
     return result.items.find(item=>!item.disabled)?.id
   })()`)
   assert.ok(supplier,'a real supplier is available for the isolated save')
   Object.assign(draft.values,{supplierId:supplier,payer:'شریک چینی',paymentTerms:'120'})
   snapshot.rows=[{...sea,id:'qa-save'},{id:'qa-old-empty',inlineNew:1,transportMode:'SEA',packageCount:0,unitPriceCNY:0}]
   snapshot.shipment.rosters=[{number:waybill,containers:[containerNumber]}]
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await send('Fetch.enable',{patterns:['entry-draft','form-settings','shipment-freight-preview'].map(endpoint=>({urlPattern:'*/api/yarn-purchase-phase1/'+endpoint}))})
   await reload()
   await until(item('qa-save'),'the isolated purchase with a legacy placeholder is ready to save')
   await evaluate('document.querySelector(".form-tab-pane.active [data-runtime-action=save]").click()')
   await until('document.querySelector(".purchase-save-alert")?.textContent.includes("خطای ثبت کرایه")',
     'the freight API error is visible after clicking Save')
   assert.deepEqual(freightPreview.map(({number,billNumber})=>({number,billNumber})),[{number:containerNumber,billNumber:waybill}],
     'legacy transport defaults on the blank row do not block the real cargo from reaching save')
   console.log('PASS legacy blank row does not block purchase save and the API failure is visible')
   previewSucceeds=true
   const equipmentRows=Array.from({length:7},(_,index)=>({...sea,id:'qa-cost-'+index,
     containerNumber:'QAFOB'+index,equipmentType:index<5?'40HQ':'20GP'}))
   const deletedTruck={...cargo,id:'qa-delete-truck',transportMode:'ROAD',equipmentType:'TRUCK',
     containerNumber:'QADROPPED',billOfLading:'QA-REMOVED-BILL'}
   snapshot.rows=[...equipmentRows,deletedTruck,{...equipmentRows[0],id:'qa-delete-shared'}]
   snapshot.shipment.rosters=[{number:waybill,containers:[...equipmentRows.map(row=>row.containerNumber),'QA-FUTURE']},
     {number:deletedTruck.billOfLading,containers:[deletedTruck.containerNumber]}]
   snapshot.shipment.billAttachments={[deletedTruck.billOfLading]:'not an active attachment'}
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await send('Fetch.enable',{patterns:['entry-draft','form-settings','shipment-freight-preview','shipment-drafts'].map(endpoint=>({urlPattern:'*/api/yarn-purchase-phase1/'+endpoint}))})
   await reload()
   const deleteSelected=scope+' && [...('+scope+').querySelectorAll("button")].find(b=>b.textContent.trim()==="حذف ردیف انتخاب‌شده")'
   for(const id of ['qa-delete-truck','qa-delete-shared']){
     await until(item(id),'row to delete is present')
     await evaluate(item(id)+'.querySelector("td[data-column=yarnCode]").click()')
     await until('('+deleteSelected+')?.disabled===false','the selected invoice row is deletable')
     await evaluate('('+deleteSelected+').click()')
     await until('!'+item(id),'the selected invoice row has been deleted')
   }
   await evaluate('document.querySelector(".form-tab-pane.active [data-runtime-action=save]").click()')
   const freightForm='document.querySelector(".yarn-freight-dialog form")'
   await until(freightForm,'freight opens for the remaining cargo')
   assert.deepEqual(freightPreview.map(input=>input.number),equipmentRows.map(row=>row.containerNumber))
   const fields=await evaluate(`(() => {
     const form=${freightForm}
     return [...form.querySelectorAll('[data-freight-cost-scope]')].map(field=>({
       scope:field.dataset.freightCostScope,type:field.dataset.equipmentType,amount:field.querySelectorAll('input[data-freight-cost]').length,
       selects:field.querySelectorAll('select').length
     }))
   })()`)
   assert.deepEqual(fields,[{scope:'container',type:'40HQ',amount:2,selects:2},{scope:'container',type:'20GP',amount:2,selects:2}],
     'each active type shows total and uniform amounts with one currency and payer')
   assert.equal(await evaluate(freightForm+'.textContent.includes("تراک")'),false,'sea-only freight contains no truck label')
   assert.equal(await evaluate(freightForm+'.querySelectorAll("[data-freight-partial=keepOpen]").length'),7)
   assert.equal(await evaluate(freightForm+'.querySelectorAll("[data-freight-needed]").length'),2)
   assert.equal(await evaluate(freightForm+'.querySelectorAll("[data-freight-mode]").length'),0)
   const typeGroup=type=>`${freightForm}.querySelector('[data-freight-cost-scope=container][data-equipment-type="${type}"]')`
   const amountField=(group,mode)=>group+`.querySelector('[data-equipment-amount="${mode}"]')`
   const focused=control=>until(control+'===document.activeElement','Enter moves focus to '+control)
   const enter=()=>press('Enter','Enter',13)
   const enterAmount=async (control,amount)=>{
     await evaluate(control+'.focus();'+control+'.select()')
     await send('Input.insertText',{text:amount})
   }
   for(const [type,count] of [['40HQ',5],['20GP',2]]){
     const group=typeGroup(type)
     assert.match(await evaluate(group+'.querySelector("legend").textContent'),new RegExp(' · '+count+'$'))
     assert.equal(await evaluate(group+'.querySelectorAll("button").length'),0,'the main save applies the cost')
   }
   await evaluate(amountField(typeGroup('40HQ'),'total')+'.focus()')
   await enter()
   await focused(amountField(typeGroup('40HQ'),'per'))
   await send('Input.insertText',{text:'3000'})
   assert.match(await evaluate(typeGroup('40HQ')+'.querySelector("output").textContent'),/15000 CNY/)
   await enterAmount(amountField(typeGroup('20GP'),'total'),'444')
   await enter()
   await focused(typeGroup('20GP')+'.querySelector("select")')
   assert.deepEqual(await evaluate('[...'+typeGroup('20GP')+'.querySelectorAll("[data-fob-vehicle-share]")].map(input=>input.value)'),['222','222'])
   const fobCurrency=typeGroup('40HQ')+'.querySelector("select")'
   const fobWidths=typeGroup('40HQ')+'.querySelectorAll(".yarn-freight-fields input:not([type=checkbox]),.yarn-freight-fields select")'
   const fieldWidths=()=>evaluate('[...'+fobWidths+'].map(e=>e.getBoundingClientRect().width)')
   assert.equal(await evaluate(fobCurrency+'.value'),'CNY','FOB defaults to CNY')
   const cnyWidths=await fieldWidths()
   const setSelect=async (select,value)=>evaluate(`(()=>{const control=${select};control.value=${JSON.stringify(value)};control.dispatchEvent(new Event('change',{bubbles:true}))})()`)
   await setSelect(fobCurrency,'USD')
   assert.deepEqual(await fieldWidths(),cnyWidths,'the FOB tax option does not change the field widths')
   assert.match(await evaluate(typeGroup('40HQ')+'.querySelector("output").textContent'),/15000 USD/)
   await setSelect(fobCurrency,'CNY')
   await evaluate(freightForm+'.querySelectorAll("[data-freight-partial=keepOpen]").forEach(input=>input.click())')
   assert.ok(await evaluate(freightForm+'.querySelector("button[type=submit]").disabled'),'FOB cannot replace compulsory freight rates')
   const rateGroup=index=>freightForm+`.querySelectorAll(".yarn-freight-rate")[${index}]`
   const rateInput=index=>rateGroup(index)+'.querySelector("[data-freight-needed]")'
   const freightCurrency=rateGroup(0)+'.querySelector("[data-freight-currency]")'
   await evaluate(rateInput(0)+'.focus()')
   await send('Input.insertText',{text:'300'})
   await press('Enter','Enter',13)
   await focused(freightCurrency)
   assert.equal(await evaluate(freightCurrency+'.value'),'USD')
   await enter()
   await focused(rateGroup(0)+'.querySelector("[data-freight-vehicle-share]")')
   await setSelect(freightCurrency,'CNY')
   const shareInputs=rateGroup(0)+'.querySelectorAll("[data-freight-vehicle-share]")'
   const shareValues=()=>evaluate('[...'+shareInputs+'].map(input=>input.value)')
   assert.deepEqual(await shareValues(),['60','60','60','60','60'])
   const enterShare=async amount=>{
     await evaluate(shareInputs+'[0].focus();'+shareInputs+'[0].select()')
     await send('Input.insertText',{text:amount})
   }
   await evaluate(rateInput(1)+'.focus()')
   await enter()
   await focused(amountField(rateGroup(1),'per'))
   await send('Input.insertText',{text:'300'})
   assert.match(await evaluate(rateGroup(1)+'.querySelector("output").textContent'),/600 USD/)
   await enterShare('310')
   assert.ok(await evaluate(freightForm+'.querySelector("button[type=submit]").disabled'),'a mismatched total blocks the final save')
   await enterShare('100')
   assert.deepEqual(await shareValues(),['100','60','60','60','20'],'the last share compensates a manual change')
   await capturePurchaseVisual('freight-active-equipment-batches')
   await until('!'+freightForm+'.querySelector("button[type=submit]").disabled','rates and all active loading decisions enable Save')
   await evaluate(freightForm+'.querySelector("button[type=submit]").click()')
   await until('document.querySelector(".purchase-save-alert")?.textContent.includes("QA shipment captured")','the isolated final API request was captured')
   assert.equal(submittedShipment.invoice.items.length,7,'removed rows are absent from the final invoice')
   assert.deepEqual(submittedShipment.billRosters.map(roster=>roster.number),[waybill])
   assert.ok(submittedShipment.billRosters[0].containers.includes('QA-FUTURE'),'an unallocated number stays in the planning roster')
   assert.deepEqual(submittedShipment.containers.map(vehicle=>[vehicle.number,vehicle.costs?.map(cost=>[cost.scope,cost.amount,cost.currency,cost.payer]),vehicle.loadingDecision]),
     equipmentRows.map(({containerNumber},index)=>[containerNumber,[['container',index<5?'3000':'222','CNY','شریک چینی']],'keepOpen']))
   assert.deepEqual(submittedShipment.containers.map(vehicle=>[vehicle.freightAmount ?? vehicle.freightUsd,vehicle.freightCurrency ?? 'USD',vehicle.freightGroupTotal]),
     ['100','60','60','60','20'].map(amount=>[amount,'CNY','300']).concat([['300','USD',undefined],['300','USD',undefined]]))
   await evaluate('document.querySelector(".form-tab-pane.active [data-runtime-action=save]").click()')
   await until(freightForm,'freight can be reopened after the captured rejection')
   await enterAmount(amountField(rateGroup(1),'per'),'300')
   await evaluate(freightForm+'.querySelectorAll("[data-freight-partial=keepOpen]").forEach(input=>input.click())')
   for (const [group, selector, amounts] of [
     [rateGroup(0),'data-freight-vehicle-share',['31','32','33','34','35']],
     [typeGroup('40HQ'),'data-fob-vehicle-share',['0','101','203','307','409']],
   ]) {
     await evaluate(amountField(group,'total')+'.focus()')
     await enter()
     await focused(amountField(group,'per'))
     await enter()
     const shares=group+`.querySelectorAll('[${selector}]')`
     await focused(shares+'[0]')
     assert.deepEqual(await evaluate('[...'+shares+'].map(input=>input.value)'),Array(5).fill(''))
     for(const [index,amount] of amounts.entries()){
       await focused(shares+`[${index}]`)
       await send('Input.insertText',{text:amount})
       if (index < amounts.length-1) await enter()
     }
     assert.deepEqual(await evaluate('[...'+shares+'].map(input=>input.value)'),amounts)
     assert.match(await evaluate(group+'.querySelector("output").textContent'),selector.includes('fob') ? /1020 CNY/ : /165 USD/)
   }
   await capturePurchaseVisual('freight-individual-amounts')
   submittedShipment=null
   await evaluate(freightForm+'.querySelector("button[type=submit]").click()')
   for(let attempts=0; !submittedShipment && attempts<100; attempts++) await pause(50)
   assert.ok(submittedShipment,'the second isolated save submits the individual amounts')
   assert.deepEqual(submittedShipment.containers.slice(0,5).map(vehicle=>[
     vehicle.freightAmount,vehicle.freightCurrency,vehicle.freightGroupTotal,vehicle.costs?.[0]?.amount,
   ]),['31','32','33','34','35'].map((amount,index)=>[amount,'USD',undefined,['0','101','203','307','409'][index]]))
   snapshot.rows=equipmentRows.slice(0,2)
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   presetFreight=true
   await reload()
   await until(item('qa-cost-1'),'two same-size containers reload')
   assert.deepEqual(await evaluate(`[...(${scope}).querySelectorAll('button')].filter(
     button=>button.matches('[data-save-action]') || (button.closest('[data-form-document-header]') && /ذخیره/.test(button.textContent))
   ).map(button=>Boolean(button.closest('.laboratory-footer')))`),[true],'purchase record Save exists only in the standard footer')
   await press('F3','F3',114)
   await until(freightForm,'freight opens for two same-size containers')
   assert.equal(await evaluate(freightForm+'.querySelectorAll("[data-freight-needed],[data-freight-partial]").length'),0,
     'F3 still offers FOB review when the freight rate is already fixed and the containers are full')
   assert.equal(await evaluate(freightForm+'.querySelectorAll("[data-freight-cost]").length'),2,
     'two same-size containers show one set of FOB entry fields')
   assert.match(await evaluate(typeGroup('40HQ')+'.querySelector("legend").textContent'),/ · 2$/)
   await press('Escape','Escape',27)
   await until('!'+freightForm,'cancelling the freight dialog returns to the invoice')
   console.log('PASS freight excludes deleted cargo and scopes FOB amounts to active containers of the same type')
   const assertEquipmentCaption = async (id,type,text) => {
     const gauge=item(id)+'?.querySelector("[data-invoice-container]")'
     const caption=scope+`?.querySelector('[data-invoice-equipment-caption="${type}"][data-aligned]')`
     await until(gauge,'equipment number is present for '+type)
     await evaluate(gauge+'.focus()')
     await until(`(() => {
       const label=${caption}
       if(!label)return false
       const art=label.parentElement.querySelector('svg[role=img]')
       const frame=art.querySelector('[data-standard-container-frame],[data-compact-container-frame],[data-simple-container-frame]')??art
       const box=label.getBoundingClientRect(), edge=frame.getBoundingClientRect()
       return getComputedStyle(label).visibility==='visible' && Math.abs(box.right-edge.right)<1 &&
         box.bottom<=edge.top && edge.top-box.bottom<8
     })()`,'the '+type+' caption follows the right edge of the rendered equipment')
     assert.equal(await evaluate(caption+'.textContent'),text)
     assert.match(await evaluate(gauge+'.querySelector("[data-invoice-equipment-number]").textContent'),new RegExp(type==='TRUCK'?'تراک':type))
     await capturePurchaseVisual('equipment-caption-'+type)
   }
   await assertEquipmentCaption('qa-cost-0','40HQ','کانتینر ۴۰ فوت های‌کیوب')
   assert.equal(await evaluate(`(${scope}).querySelectorAll('[data-invoice-equipment-number="20GP"]').length`),0,
     'an invoice with only 40HQ has no 20GP label')
   snapshot.rows=[
     {...equipmentRows[0],equipmentType:'40HC'},
     {...equipmentRows[1],equipmentType:'40GP'},
     equipmentRows[5],
     deletedTruck,
   ]
   draft.values['__invoiceItems:demo.items']=JSON.stringify(snapshot)
   await reload()
   await assertEquipmentCaption('qa-cost-0','40HQ','کانتینر ۴۰ فوت های‌کیوب')
   await assertEquipmentCaption('qa-cost-1','40GP','کانتینر ۴۰ فوت استاندارد')
   await assertEquipmentCaption('qa-cost-5','20GP','کانتینر ۲۰ فوت')
   await assertEquipmentCaption('qa-delete-truck','TRUCK','تراک')
   console.log('PASS equipment number and artwork caption show the actual type at the right edge for all four equipment types')
   await send('Fetch.disable')
   socket.removeEventListener('message',interceptDraft)
   console.log('PASS single continuation prefill, one-step confirmation and immediate container and waybill grouping')
   await send('Page.navigate',{url:base+'/?form=sales'})
   await until("document.querySelector('.invoice-sale-surface .shortcut-bar button.primary')",'sales opens')
   await evaluate("document.querySelector('.invoice-sale-surface .shortcut-bar button.primary').click()")
   await until("document.querySelector('.invoice-sale-surface[data-runtime-mode=create] [data-positioned=true]')",'sale uses registered header')
   const sale=await captureHeader('.invoice-sale-surface')
   const saleStyle=await captureAppearance('.invoice-sale-surface',false)
   const verifyReference=(form,rects,styles)=>{
     for(const id of ['invoiceDate','internalNumber','supplierId','externalInvoiceNumber']){
       for(const axis of ['w','h'])assert.ok(Math.abs(rects[id][axis]-purchase[id][axis])<=0.1,form+' '+id+' '+axis)
       for(const axis of ['x','y']){
         const anchor = axis === 'x' && id === 'externalInvoiceNumber' ? 'internalNumber' :
           axis === 'x' && id === 'internalNumber' ? 'externalInvoiceNumber' : 'invoiceDate'
         assert.ok(Math.abs((rects[id][axis]-rects[anchor][axis])-(purchase[id][axis]-purchase[anchor][axis]))<=0.1,form+' '+id+' offset '+axis)
       }
       if(id!=='invoiceDate' && id!=='internalNumber' && id!=='externalInvoiceNumber')for(const axis of ['x','y','w','h'])assert.ok(Math.abs(rects[id].label[axis]-purchase[id].label[axis])<=0.1,form+' '+id+' label '+axis)
     }
     for(const name of Object.keys(purchaseStyle)) {
       // Sales and dispatch use that slot for a system-assigned warehouse release number.
       const reference = name === 'reference' ? 'number' : name
       assert.deepEqual(styles[name],purchaseStyle[reference],form+' '+name)
     }
   }
   const saleRoot='.form-tab-pane.active .invoice-sale-surface'
   const splitter=JSON.stringify(saleRoot+' .base-form-splitter')
   const tracks=()=>evaluate(`(() => {const handle=document.querySelector(${splitter});return [handle.previousElementSibling,handle.nextElementSibling].map(node=>node.getBoundingClientRect().height)})()`)
   const startTracks=await tracks()
   await evaluate(`document.querySelector(${splitter}).focus()`)
   await press('ArrowUp','ArrowUp',38)
   const raised=await tracks()
   assert.ok(Math.abs(startTracks[0]-raised[0]-8)<=.1 && Math.abs(raised[1]-startTracks[1]-8)<=.1, 'splitter transfers height to the table')
   await press('ArrowDown','ArrowDown',40)
   assert.ok((await tracks()).every((height,index)=>Math.abs(height-startTracks[index])<=.1),'splitter reverses without growing the form')
   const dragSplitter=async dy=>{
     const beforeDrag=await tracks()
     const point=await evaluate(`(() => {const r=document.querySelector(${splitter}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
     await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point})
     await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.x,y:point.y+dy})
     try {
       await until(`Math.abs(document.querySelector(${splitter}).previousElementSibling.getBoundingClientRect().height-${beforeDrag[0]+dy})<=.1`,
         'both pointer drags produce their requested movement before release')
     } finally {
       await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x,y:point.y+dy})
     }
   }
   await dragSplitter(-12)
   const dragged=await tracks()
   assert.ok(Math.abs(startTracks[0]-dragged[0]-12)<=.1 && Math.abs(dragged[1]-startTracks[1]-12)<=.1,'pointer transfers height to the table')
   await dragSplitter(12)
   const restoredTracks = await tracks()
   assert.ok(restoredTracks.every((height,index)=>Math.abs(height-startTracks[index])<=.1),'pointer restores both tracks: '+JSON.stringify({startTracks,dragged,restoredTracks}))
   console.log(JSON.stringify({purchase,sale,purchaseStyle,saleStyle}))
   verifyReference('sale',sale,saleStyle)
   await assertDocumentNumber(saleRoot+' [data-field-id=internalNumber]')
   await assertDocumentNumber(saleRoot+' [data-field-id=externalInvoiceNumber]')
   await send('Page.navigate',{url:base+'/?form=dispatchOrders'})
   await until("document.querySelector('.form-tabs [data-workspace-route=dispatchOrders].active') && document.querySelector('.form-tab-pane.active .invoice-sale-surface .shortcut-bar button.primary')",'dispatch form opens')
   await evaluate("document.querySelector('.form-tab-pane.active .invoice-sale-surface .shortcut-bar button.primary').click()")
   await until("document.querySelector('.form-tab-pane.active .invoice-sale-surface [data-positioned=true] [data-field=dispatch-customer]')",'dispatch uses the registered header')
   const dispatch=await captureHeader(saleRoot)
   const dispatchStyle=await captureAppearance(saleRoot,false)
   console.log(JSON.stringify({dispatch,dispatchStyle}))
   verifyReference('dispatch',dispatch,dispatchStyle)
   await assertDocumentNumber(saleRoot+' [data-field-id=internalNumber]')
   await assertDocumentNumber(saleRoot+' [data-field-id=externalInvoiceNumber]')
   await send('Emulation.setDeviceMetricsOverride',{width:820,height:900,deviceScaleFactor:1,mobile:false})
   const headerViewport=`document.querySelector(${JSON.stringify(saleRoot+' .invoice-header-viewport')})`
   await until(`${headerViewport}.scrollWidth>${headerViewport}.clientWidth`,'narrow dispatch header owns horizontal scrolling')
   const scrolled=await evaluate(`(() => {
     const header=${headerViewport}, table=document.querySelector(${JSON.stringify(saleRoot+' .base-grid-table-wrap')})
     const footer=document.querySelector(${JSON.stringify(saleRoot+' .laboratory-footer')})
     const tableStart=table.scrollLeft, footerStart=footer.getBoundingClientRect().bottom
     header.scrollLeft=getComputedStyle(header).direction==='rtl'?-80:80
     return Math.abs(header.scrollLeft)>0 && table.scrollLeft===tableStart && footer.getBoundingClientRect().bottom===footerStart
   })()`)
   assert.ok(scrolled,'header scrolling leaves the grid and footer in place')
   await send('Emulation.clearDeviceMetricsOverride')
   console.log('PASS purchase, sale and dispatch header geometry, appearance, splitter and invoice browsing')
   await send('Emulation.clearDeviceMetricsOverride')
   for(const route of ['payments','finance']){
     await send('Page.navigate',{url:base+'/?form='+route})
     const renderedNumber='.form-tab-pane.active [data-system-document-number-field]'
     await until('document.querySelector('+JSON.stringify(renderedNumber)+')',route+' renders its document number')
     await assertDocumentNumber(renderedNumber)
   }
   console.log('PASS one right-aligned inline system number format in purchase, sale, release, receipt and payment')
   await verifyPurchaseEntryKinds()
   await verifyReportRoutes()
   await verifyLocalizedSearchPlacement()

 }else if (saleEntryTest) {
  const button="document.querySelector('.invoice-sale-surface .shortcut-bar button.primary')"
  await until("document.querySelector('.invoice-sale-header input[readonly]')?.value",'latest saved sale')
  const baseline=await evaluate("document.querySelector('.invoice-sale-header input[readonly]').value")
  const number="document.querySelector('.invoice-sale-header input[readonly]').value"
  await press('PageUp','PageUp',33)
  await until(number+'!=='+JSON.stringify(baseline),'previous saved sale')
  await press('PageDown','PageDown',34)
  await until(number+'==='+JSON.stringify(baseline),'next saved sale')
  if(process.env.FORM_TEST_SALE_HISTORY_COUNT==='3'){
    await press('PageUp','PageUp',33)
    await press('PageUp','PageUp',33)
    await until(number+"==='SAL-2025-001'",'two rapid previous keys reach oldest sample')
    await press('PageDown','PageDown',34)
    await press('PageDown','PageDown',34)
    await until(number+'==='+JSON.stringify(baseline),'two rapid next keys restore latest sale')
  }
  await press('F6','F6',117)
  await until("document.querySelector('.invoice-directory input[type=search]')",'search side panel')
  await until("document.querySelector('.invoice-directory .invoice-number-link')",'saved sale in directory')
  await press('Escape','Escape',27)
  await until(button,'sales report and new action')
  await evaluate(button+'.click()')
  const fields='.invoice-sale-lines tbody tr input[data-grouped-number]'
  await until(`document.querySelector(${JSON.stringify(fields)})`,'sales entry fields')
  await until("document.activeElement.matches('.system-date-segment.day:not(:disabled)')",'initial focus on day')
  for(const segment of ['month','year']){
    await press('Enter','Enter',13)
    await until("document.activeElement.matches('.system-date-segment."+segment+"')",'date advances to '+segment)
  }
  await press('Enter','Enter',13)
  await until("document.activeElement.closest('[data-field-id]')?.dataset.fieldId==='supplierId'",'date advances to buyer')
  const required=await evaluate(`[...document.querySelectorAll(${JSON.stringify(fields)})].map(x=>x.required)`)
  assert.deepEqual(required,[true,true,false,true])
  await measureDigits(fields)
  await evaluate("document.querySelector('[data-sale-cell=netKg] input').focus()")
  await press('ArrowLeft','ArrowLeft',37)
  await until("document.activeElement.closest('[data-sale-cell]')?.dataset.saleCell==='grossKg'",'physical left to gross weight')
  await press('ArrowRight','ArrowRight',39)
  await until("document.activeElement.closest('[data-sale-cell]')?.dataset.saleCell==='netKg'",'physical right to net weight')
  assert.deepEqual(errors,[])
  console.log('PASS sales report, numeric entry and net/gross validation')
 } else if (personIdentityTest) {
  const row="[data-grid-id=persons] tbody tr[data-record-id] td[data-column=personCode]"
  const edit='[data-field=personCode]'
  await until("document.querySelector('[data-nav-route=dashboard]')",'main menu')
  await evaluate("if(!document.querySelector('[data-nav-route=persons]')) document.querySelector('[data-nav-id=definitions]>button')?.click()")
  await until("document.querySelector('[data-nav-route=persons]')",'persons menu')
  await evaluate("document.querySelector('[data-nav-route=persons]').click()")
  await until(`document.querySelector(${JSON.stringify(row)}) && document.querySelector(${JSON.stringify(edit)})?.value`,'persons grid and editor')
  const bounds=`JSON.stringify(document.querySelector(${JSON.stringify(edit)}).getBoundingClientRect())`
  const before=await evaluate(bounds)
  await until(`(()=>{ const cell=document.querySelector(${JSON.stringify(row)}); if(!cell)return false;
    const r=cell.getBoundingClientRect();cell.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}));return true })()`,
    'person row context menu')
  const action="[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent.includes('بررسی پرونده‌های مشابه'))"
  await until(action,'administrator review action')
  await evaluate(action+'.click()')
  await until("document.querySelector('.person-identity-review tbody')?.textContent.includes('شماره تماس یکسان')",'candidate and reason')
  assert.equal(await evaluate(bounds),before)
  assert.equal(await evaluate("Boolean(document.querySelector('.person-identity-review').closest('[aria-modal=true]'))"),false)
  await press('Escape','Escape',27)
  await until("!document.querySelector('.person-identity-review')",'close review without modifying record')
  assert.deepEqual(errors,[])
  console.log('PASS administrator opens identity candidates from the persons grid without shifting the editor')
 } else if (directPurchaseTest) {
  const clickButton=(container,text)=>evaluate(`[...document.querySelectorAll(${JSON.stringify(container+' button')})].find(b=>b.textContent.includes(${JSON.stringify(text)})).click()`)
  await until("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('بارگیری و پیگیری حمل'))",'journey launcher')
  await clickButton('[data-registered-yarn-purchase-preview]','بارگیری و پیگیری حمل')
  await until("document.querySelector('.shipment-surface td[data-column=billNumber] input')",'selectable waybill')
  await evaluate("document.querySelector('.shipment-surface td[data-column=billNumber] input').click()")
  await clickButton('.shipment-surface footer','صدور فاکتور از بارنامه')
  await clickButton('[aria-label="فاکتور خرید هر فروشنده"]','ایجاد پیش‌نویس فاکتورها')
  await until("[...document.querySelectorAll('.shipment-actions button')].some(b=>b.textContent.includes('فاکتور خرید غیرشراکتی'))",'supplier invoice link')
  const invoiceTitle=mixedLoadingTest?'فاکتور خرید شراکتی':'فاکتور خرید غیرشراکتی'
  await clickButton('.shipment-actions',invoiceTitle)
  const dialog='[role=dialog][aria-label="'+invoiceTitle+'"]'
  const editor=dialog+' [data-field-id=supplier-number] input'
  const amount=dialog+' td[data-column=amount] input'
  await until(`document.querySelector(${JSON.stringify(editor)})`,'supplier document entry')
  if(mixedLoadingTest){
   const currency=dialog+' [data-field-id=currency] select'
   assert.equal(await evaluate(`document.querySelector(${JSON.stringify(currency)}).value`),'CNY')
   assert.equal(await evaluate(`document.querySelector(${JSON.stringify(currency)}).disabled`),true)
   await evaluate(`document.querySelector(${JSON.stringify(editor)}).focus()`)
   await send('Input.insertText',{text:'PART-210'})
   await evaluate(`document.querySelector(${JSON.stringify(amount)}).focus()`)
   await send('Input.insertText',{text:'210.125'})
   await press('F3','F3',114)
   await until(`document.querySelector(${JSON.stringify(dialog)})?.textContent.includes('ثبت قطعی شد')`,'posted partnership invoice')
   assert.equal(capturedPartnership.partnerInvoiceNumber,'PART-210')
   assert.equal(capturedPartnership.originalCny,'210.125000')
   assert.equal(capturedPartnership.lines[0].amountCny,'210.125')
   assert.deepEqual(errors,[])
   console.log('PASS mixed waybill separates direct and partnership invoices and posts partnership CNY through F3 (simulated API)')
  }else if(packingDetailTest){
   await clickButton(dialog,'تفکیک اقلام')
   const packing='[role=dialog][aria-label="تفکیک پکینگ‌لیست"]'
   const rows=packing+' tbody tr'
   const setText=async(selector,value)=>{
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    await send('Input.insertText',{text:value})
   }
   await until(`document.querySelectorAll(${JSON.stringify(rows)}).length===2`,'packing rows')
   for(const [index,values] of [['1',['1','25','26']],['2',['2','65','67']]]){
    const row=rows+':nth-child('+index+')'
    await until(`document.querySelector(${JSON.stringify(row+' td:first-child textarea')})`,'packing lookup input '+index)
    await setText(row+' td:first-child textarea','1010')
    await until("document.querySelector('[data-component-popup] [role=option]')?.textContent.includes('نخ')",'packing live lookup '+index)
    await press('ArrowDown','ArrowDown',40)
    await press('Enter','Enter',13)
    await until(`document.querySelector(${JSON.stringify(row+' td:first-child textarea')})?.value.includes('نخ')`,'packing yarn selected '+index)
    await until(`document.activeElement===document.querySelector(${JSON.stringify(row+' td:nth-child(2) input')})`,'Enter advances packing focus '+index)
    for (const [position,value] of values.entries())await setText(row+' td:nth-child('+(position+2)+') input',value)
   }
   assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(rows+' input[data-grouped-number]')}),input=>input.value)`),
    ['1','25','26','2','65','67'])
   const canSave=`!document.querySelector(${JSON.stringify(packing+' [data-save-action]')})?.disabled`
   await until(canSave,'packing quantities match loading summary')
   await press('F3','F3',114)
   await until(`!document.querySelector(${JSON.stringify(packing)})&&document.querySelectorAll(${JSON.stringify(dialog+' td[data-column="amount"] input')}).length===2`,'packing details reloaded')
   assert.deepEqual(capturedPacking.lines.map(row=>[row.packages,row.netKg,row.grossKg]),[[1,25,26],[2,65,67]])
   assert.deepEqual(errors,[])
   console.log('PASS packing list split, live item lookup, totals, F3 and reloaded invoice detail (simulated API)')
  }else{
  await clickButton(dialog,'کرایه و هزینه‌های حمل')
  await until("document.activeElement?.matches('[data-freight-needed]')",'initial freight amount focus')
  await send('Input.insertText',{text:'120'})
  await until("document.querySelector('.yarn-freight-dialog tbody')?.textContent.includes('تأمین‌کننده دوم')",
    'shared tariff shows every supplier')
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.yarn-freight-dialog tbody tr'),row=>row.lastElementChild.textContent.trim())"),['90','30'])
  const costInput='[data-freight-cost][aria-label="FOB تأمین‌کننده"]'
  await evaluate('document.querySelector(".yarn-freight-costs > details > summary").click()')
  await until(`document.querySelector(${JSON.stringify(costInput)})`,'other costs reveal supplier FOB on demand')
  await evaluate(`document.querySelector(${JSON.stringify(costInput)}).focus()`)
  await send('Input.insertText',{text:'14'})
  await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(costInput)}).closest('fieldset').querySelector('select');el.value='CNY';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await clickButton('[role=dialog]','تأیید و ذخیره')
  await until("!document.querySelector('[data-freight-needed]')",'freight edits saved')
  assert.equal(capturedFreight.freight[0].amount,'120')
  assert.equal(capturedFreight.freight[0].rows.length,2)
  assert.equal(capturedFreight.costs[0].costs[0].scope,'supplier')
  assert.equal(capturedFreight.costs[0].costs[0].currency,'CNY')
  await evaluate(`document.querySelector(${JSON.stringify(editor)}).focus()`)
  await send('Input.insertText',{text:'SUP-180'})
  await press('Enter','Enter',13)
  assert.equal(await evaluate("document.activeElement.closest('[data-field-id]')?.dataset.fieldId"),'currency')
  await evaluate(`document.querySelector(${JSON.stringify(amount)}).focus()`)
  await send('Input.insertText',{text:'180'})
  await press('F3','F3',114)
  await until(`document.querySelector(${JSON.stringify(dialog)})?.textContent.includes('ثبت قطعی شد')`,'posted read-only invoice')
  assert.equal(capturedDirectPost.supplierInvoiceNumber,'SUP-180')
  assert.equal(capturedDirectPost.rowVersion,'AAAAAAAAAAI=')
  assert.equal(capturedDirectPost.lines[0].amount,'180')
  assert.equal(capturedDirectPost.lines[0].colorId,'11111111-2222-4333-8444-555555555555')
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(editor)}).readOnly`),true)
  assert.deepEqual(errors,[])
  console.log('PASS waybill to direct supplier invoice, Enter, F3 and posted review (simulated API)')
  }
 } else if (shipmentReportsTest) {
  assert.ok(['http://127.1.0.1:5173','http://127.1.0.1:5175'].includes(new URL(base).origin))
  const identity=await evaluate("fetch('/health/yarn-purchase-restore').then(response=>response.json())")
  assert.equal(identity.databaseGuid,'477634b1-6254-44ce-9656-0a9ce6d36c86')
  const button = (parent,text) => `[...document.querySelectorAll(${JSON.stringify(parent+' button')})].find(b=>b.textContent.includes(${JSON.stringify(text)}))`
  const open=button('[data-registered-yarn-purchase-preview]','بارگیری و پیگیری حمل')
  await until(open,'journey workspace launcher')
  await evaluate(open+'.click()')
  const grid='.shipment-surface .base-grid-boundary'
  const first=grid+' tbody tr[data-record-id]'
  await until(`document.querySelector(${JSON.stringify(first)})`,'existing cargo in the shared grid')
  for(const key of ['billNumber','containerNumber','grossKg']) {
   assert.ok(await evaluate(`document.querySelector(${JSON.stringify(first+' td[data-column="'+key+'"]')})?.textContent.trim()`))
  }
  const tools=await evaluate(`[...document.querySelectorAll(${JSON.stringify(grid+' [data-grid-tool]')})].map(el=>el.dataset.gridTool)`)
  assert.ok(tools.includes('print')&&tools.includes('pdf'),JSON.stringify(tools))
  await evaluate(`document.querySelector(${JSON.stringify(first+' td[data-column="billNumber"] input')}).click()`)
  await evaluate(button('.shipment-surface footer','ثبت اعلام ورود')+'.click()')
  await until("document.querySelector('.shipment-review li')",'direct arrival from selected bill')
  assert.ok(await evaluate("document.querySelector('.shipment-review').innerText.trim()"))
  await press('Escape','Escape',27)
  await until("!document.querySelector('.shipment-review')",'dismiss without posting')
  if(!intakeTest){
   await evaluate(button('.shipment-surface footer','ثبت اعلام ورود')+'.click()')
   await until("document.querySelector('[role=dialog][aria-modal=true] form .shipment-review li')",'open again with selection intact')
   const count=await evaluate("document.querySelectorAll('.shipment-review li').length")
   await evaluate("document.querySelector('[role=dialog][aria-modal=true] form .system-date-segment.day:not(:disabled)').focus()")
   await press('F3','F3',114)
   await until("!document.querySelector('.shipment-review') && document.querySelector('.shipment-surface')?.innerText.includes('T9001')",'physical F3 registers the selected arrival')
   assert.equal(capturedArrival.containerIds.length,count)
  }
  for(const name of ['حمل‌شده','اعلام ورود شده','ترخیص‌شده']){
   await evaluate(button('.shipment-actions',name)+'.click()')
   await until(`document.querySelector(${JSON.stringify(grid+' input[type=search]')})`,'standard report search')
  }
  if(intakeTest){
   const vehicleButton=button(grid,'C-INTAKE')
   await until(vehicleButton,'cleared vehicle');await evaluate(vehicleButton+'.click()')
   const receipt='[role=dialog][aria-label*="C-INTAKE"]'
   const row=receipt+' tbody tr[data-record-id]'
   await until(`document.querySelector(${JSON.stringify(row)})`,'warehouse cargo in shared table')
   assert.equal(await evaluate(`document.querySelector(${JSON.stringify(receipt+' .shortcut-bar [data-runtime-action=save] kbd')}).textContent`),'F3')
   assert.equal(await evaluate(`document.querySelector(${JSON.stringify(receipt+' .shortcut-bar button:last-child kbd')}).textContent`),'Esc')
   await evaluate(`document.querySelector(${JSON.stringify(row+' td[data-column=product]')}).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
   const editor='[role=dialog][aria-label="نخ نمونه"]'
   await until(`document.querySelector(${JSON.stringify(editor+' input[name=net]')})`,'actual quantity editor')
   await evaluate(`document.querySelector(${JSON.stringify(editor+' input[name=net]')}).select()`)
   await send('Input.insertText',{text:'190'})
   await press('Enter','Enter',13)
   assert.equal(await evaluate('document.activeElement.name'),'gross')
   await evaluate(`document.querySelector(${JSON.stringify(editor+' input[name=reason]')}).focus()`)
   await send('Input.insertText',{text:'مغایرت توزین'})
   await evaluate(button(editor,'تأیید')+'.click()')
   await until(`document.querySelector(${JSON.stringify(row+' td[data-column=receivedNetKg]')})?.textContent.includes('190')`,'received and documented weights')
   assert.equal(await evaluate(`document.querySelector(${JSON.stringify(row+' td[data-column=netWeightKg]')}).textContent.trim()`),'200')
   assert.deepEqual(errors,[])
   console.log('PASS warehouse receipt shared grid, discrepancy, keyboard and pending quantity')
   await press('Escape','Escape',27)
   await evaluate(button('[role=alertdialog]','بستن بدون ثبت')+'.click()')
  }
  await evaluate(button('.shipment-actions','بارگیری جدید')+'.click()')
  await until("document.querySelector('.shipment-loading-entry input[name=billNumber]')",'loading form')
  assert.equal(await evaluate("document.querySelector('.shipment-loading-entry [data-lookup-source]').dataset.lookupSource"),'purchase-suppliers')
  assert.equal(await evaluate("document.querySelector('.shipment-loading-entry [data-save-action] kbd').textContent"),'F3')
  await measureDigits('.shipment-lines input[data-grouped-number]')
  assert.deepEqual(errors,[])
  console.log('PASS shared shipment reports, waybill selection, arrival review and loading form')
 } else if (process.env.FORM_TEST_PURCHASE_HEADER_ONLY === '1') {
  assert.ok(['http://127.1.0.1:5173','http://127.1.0.1:5175'].includes(new URL(base).origin))
  const identity=await evaluate(`fetch('/health/yarn-purchase-restore').then(response=>response.json())`)
  assert.equal(identity.databaseGuid,'477634b1-6254-44ce-9656-0a9ce6d36c86')
  await until(scope+'?.querySelector("[data-invoice-loading-peer=paymentTerms] .designer-input-part")','isolated purchase header')
  await until(`(${scope}).querySelector('.form-runtime-banner')?.textContent.includes('ثبت در پایگاه آزمایشی توسعه')`,'restored Development form')
  const header = await evaluate(`(${scope}).querySelector('.laboratory-form-grid[data-section-id="demo.header"]').outerHTML.includes('data-invoice-loading-peer')`)
  assert.ok(header)
  if (process.env.FORM_TEST_PURCHASE_MEASURE === '1') {
   await until(scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','purchase form ready')
   const timing = await evaluate(`({
    readyMs:Math.round(performance.now()),
    resources:performance.getEntriesByType('resource').map(e=>({path:new URL(e.name).pathname,ms:Math.round(e.duration),transfer:e.transferSize})),
   })`)
   console.log(JSON.stringify({readyMs:timing.readyMs,resources:timing.resources.length,
    api:timing.resources.filter(e=>e.path.startsWith('/api/')).sort((a,b)=>b.ms-a.ms).slice(0,12)}))
  }
  const fieldWidths = await evaluate(`[...(${scope}).querySelectorAll('[data-invoice-loading-peer=paymentTerms] .designer-input-part,[data-invoice-loading-peer=payer] .designer-input-part,[data-field-id="field.8625c812-66b0-4d45-9252-bd3f7ccab843"] .designer-input-part')].map(e=>e.getBoundingClientRect().width).sort((a,b)=>a-b)`)
  assert.equal(fieldWidths.length,3)
  const dateSwitch = await evaluate(`(() => {
    const button = (${scope}).querySelector('.laboratory-date-conversion')
    return [getComputedStyle(button).width,getComputedStyle(button).height,button.querySelector('path').getAttribute('d')]
  })()`)
  assert.deepEqual(dateSwitch,['32px','32px','M4 7h14m0 0-3-3m3 3-3 3M20 17H6m0 0 3 3m-3-3 3-3'])
  assert.ok(fieldWidths.every((width,index)=>Math.abs(width-[99,114,147][index])<1),JSON.stringify(fieldWidths))
  const destination = process.env.FORM_TEST_PURCHASE_VISUAL_DIR
  const capture = async name => {
    if (!destination) return
    await mkdir(destination,{recursive:true})
    const {data}=await send('Page.captureScreenshot',{format:'png'})
    await writeFile(join(destination,name+'.png'),Buffer.from(data,'base64'))
  }
  await capture('purchase-header')
  const reference=process.env.FORM_TEST_TRANSPORT_INVOICE
  if(reference){
   await until(scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','saved invoices finished loading')
   const invoiceNumber=scope+'.querySelector("[data-field-id=internalNumber] input")'
   const next=scope+'.querySelector("[data-runtime-action=next]:not(:disabled)")'
   for(let page=0;page<25&&await evaluate(invoiceNumber+'?.value')!==reference;page++){
    if(!await evaluate('Boolean('+next+')'))break
    const previous=await evaluate(invoiceNumber+'?.value')
    await evaluate(next+'.click()')
    await until(invoiceNumber+'?.value!=='+JSON.stringify(previous),'next saved test invoice')
   }
   assert.equal(await evaluate(invoiceNumber+'?.value'),reference,'read-only fixture invoice exists')
   if (testMergedWaybill) {
    const geometry = await evaluate(`(() => {
      const rows = [...(${scope}).querySelectorAll('tbody tr[data-record-id]')]
      const bill = rows[0].querySelector('td[data-column="billOfLading"]')
      const card = bill.querySelector('.invoice-bill-cell')
      const center = element => {
        const bounds = element.getBoundingClientRect()
        return (bounds.top+bounds.bottom)/2
      }
      const shapes = [...bill.querySelectorAll('.invoice-bill-container-shape')]
      const fill = bill.querySelector('.invoice-bill-fill')
      const label = bill.querySelector('.invoice-bill-number')
      const border = cell => getComputedStyle(cell).borderBottomStyle + '/' + getComputedStyle(cell).borderBottomWidth
      const containerCells = rows.flatMap(row=>[...row.querySelectorAll('td[data-column="containerNumber"]')])
      return {
        rows: rows.length, billSpan: bill.rowSpan, centered: Math.abs(center(bill)-center(card)) < 3,
        spans: containerCells.map(cell=>cell.rowSpan),
        gauges: containerCells.map(cell => {
          const gauge = cell.querySelector('.invoice-container-gauge')
          const number = gauge.querySelector('bdi')
          const numberRect = number.getBoundingClientRect()
          const body = gauge.getBoundingClientRect()
          return {
            weightCaption: gauge.querySelector('small').textContent,
            gross: rows.slice(rows.indexOf(cell.closest('tr')), rows.indexOf(cell.closest('tr'))+cell.rowSpan).reduce((sum,r)=>sum+Number(r.querySelector('td[data-column="grossWeight"]').textContent.replaceAll(',','')),0),
            numberFits: numberRect.top >= body.top && numberRect.bottom <= body.bottom && getComputedStyle(number).overflowY === 'visible',
            span:cell.rowSpan,height:gauge.getBoundingClientRect().height,
            icon:cell.querySelector('.invoice-container-documents-trigger svg').getBoundingClientRect().width
          }
        }),
        containersCentered: containerCells.every(cell => Math.abs(center(cell)-center(cell.querySelector('.invoice-container-gauge'))) < 3),
        slots: shapes.length, slotRows: [...new Set(shapes.map(shape=>shape.getBoundingClientRect().top))],
        labelAbove: label.getBoundingClientRect().bottom <= shapes[0].getBoundingClientRect().top,
        labelBackground: getComputedStyle(label).backgroundColor,
        matchingFill: getComputedStyle(fill).backgroundColor === getComputedStyle(containerCells[0].querySelector('.invoice-container-gauge > span')).backgroundColor,
        fillStartsAtRight: Math.abs(fill.getBoundingClientRect().right - fill.parentElement.getBoundingClientRect().right) <= 1,
        fillReachesBottom: Math.abs(fill.getBoundingClientRect().bottom - fill.parentElement.getBoundingClientRect().bottom) <= 1,
        plainCards: shapes.every(shape=>getComputedStyle(shape).backgroundImage === 'none'),
        boundaries: rows.map(row=>border(row.querySelector('td[data-column="lineNumber"]'))),
        billBorder: border(bill), billHasContainerBorder: bill.hasAttribute('data-group-end'),
        paperclipAtCellTop: Math.abs(bill.querySelector('[data-attachment-action=open]').getBoundingClientRect().top - bill.getBoundingClientRect().top) < 5,
        billIcon: bill.querySelector('[data-attachment-action=open] svg').getBoundingClientRect().width,
      }
    })()`)
    assert.equal(geometry.rows,6)
    assert.equal(geometry.billSpan,6)
    assert.deepEqual([...geometry.spans].sort((a,b)=>a-b),[1,2,3])
    assert.ok(geometry.gauges.every(gauge=>gauge.numberFits),JSON.stringify(geometry.gauges))
    for (const {weightCaption} of geometry.gauges) assert.match(weightCaption,/^بارگیری مجاز ([\d,]+ kg|—) · \d+%$/)
    const singleGauge = geometry.gauges.find(gauge=>gauge.span===1)
    for (const [span,multiplier] of [[2,1.3],[3,1.5]]) {
      const merged = geometry.gauges.find(gauge=>gauge.span===span)
      assert.ok(Math.abs(merged.height-(singleGauge.height+4)*multiplier)<1,JSON.stringify(geometry.gauges))
      assert.ok(merged.icon/singleGauge.icon >= 1.1 && merged.icon/singleGauge.icon <= 1.2,JSON.stringify(geometry.gauges))
    }
    assert.ok(geometry.centered && geometry.containersCentered,JSON.stringify(geometry))
    assert.equal(geometry.slots,10)
    assert.equal(geometry.slotRows.length,2)
    assert.equal(geometry.labelAbove,true)
    assert.equal(geometry.labelBackground,'rgba(0, 0, 0, 0)')
    assert.equal(geometry.matchingFill,true)
    assert.equal(geometry.fillStartsAtRight,true)
    assert.equal(geometry.fillReachesBottom,true)
    assert.equal(geometry.plainCards,true)
    assert.deepEqual(geometry.boundaries,geometry.spans.flatMap((span,index) => [
     ...Array(span-1).fill('solid/1px'), index === geometry.spans.length-1 ? 'double/3px' : 'solid/2px',
    ]))
    assert.equal(geometry.billBorder,'double/3px')
    assert.equal(geometry.billHasContainerBorder,false)
    assert.equal(geometry.paperclipAtCellTop,true)
    assert.equal(geometry.billIcon,geometry.gauges.find(gauge=>gauge.span===2).icon)
    const number = reference+'-SEA'
    const gauge = scope+'.querySelector('+JSON.stringify('[data-invoice-container="'+number+'"]')+')'
    const card = scope+'.querySelector('+JSON.stringify('.invoice-bill-slot button[aria-label^="'+number+'"]')+')'
    await evaluate(card+'.scrollIntoView({block:"nearest",inline:"center"})')
    const point = element => evaluate(`(() => {
     const bounds = (${element}).getBoundingClientRect()
     return {x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2}
    })()`)
    const linked = `${gauge}.hasAttribute("data-linked-container") && ${card}.parentElement.hasAttribute("data-linked-container")`
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(gauge)})
    await until(linked,'hovering the container highlights it in both columns')
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(card)})
    await until(linked+' && document.querySelector(".invoice-container-hover-info strong")?.textContent === '+JSON.stringify(number),'hovering the bill card reveals the whole linked container number')
    assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.invoice-container-hover-info strong')).fontSize) >
      parseFloat(getComputedStyle((${card}).querySelector('bdi')).fontSize)`))
    await capture('linked-container-hover')
    const location = await point(card)
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...location})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...location})
    await until(linked+' && document.querySelector(".invoice-shipment-details")','selected container stays linked when its details open')
    await press('Escape','Escape',27)
    await until('!document.querySelector(".invoice-shipment-details")','linked details closed')
    const inactive = scope+'.querySelector(".invoice-bill-slot:has(button:disabled)")'
    const inactiveNumber = await evaluate(inactive+'.querySelector("bdi").textContent')
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(inactive)})
    await until('document.querySelector(".invoice-container-hover-info strong")?.textContent === '+JSON.stringify(inactiveNumber),'inactive card also reveals its full number')
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:10,y:100})
    await evaluate(card+'.blur()')
    await until('!('+linked+')','container highlight clears after leaving both controls')
    console.log('PASS centered 2/3-row container groups, gauge heights, paperclip sizes and bill boundaries')
   }
   const savedContainer = scope+'.querySelector(".invoice-bill-slot[data-current-allocation] button")'
   await until(savedContainer,'saved bill cargo slot')
   if (destination) {
    await evaluate(savedContainer+'.scrollIntoView({block:"nearest",inline:"center"})')
    await capture('saved-compact-bill')
   }
   const containerNumber = await evaluate(savedContainer+'.textContent.trim()')
   await evaluate(savedContainer+'.click()')
   await until('document.querySelector("[role=dialog] .invoice-shipment-details")','saved container details')
   assert.ok(await evaluate('document.querySelector("[role=dialog]").textContent.includes('+JSON.stringify(containerNumber)+')'))
   await capture('saved-container-details')
   await press('Escape','Escape',27)
   await until('!document.querySelector(".invoice-shipment-details")','container details closed')
   const measure=async(suffix,type)=>{
    const selector=`[data-invoice-container="${reference}-${suffix}"]`
    await evaluate(`(${scope}).querySelector(${JSON.stringify(selector)}).focus()`)
    const svg=`(${scope}).querySelector('[data-transport-type="${type}"] svg')`
    await until(svg,'loading image '+type)
    const width=await evaluate(`(${svg}).getBoundingClientRect().width`)
    await capture('purchase-'+type.toLowerCase())
    return width
   }
   const blue=await measure('SEA','40HQ'), truck=await measure('TRUCK','TRUCK')
   const guide = 1.25 / (1.10 * 0.90)
   assert.ok(Math.abs(truck/blue-guide)<.01,JSON.stringify({truck,blue}))
   console.log(JSON.stringify({fieldWidths,truck,blue}))
  }
  assert.deepEqual(writes,[])
  console.log('PASS three field widths on the existing isolated commerce route, read-only')
 } else if (process.env.FORM_TEST_PURCHASE_DRAFT_RECOVERY === '1') {
  assert.equal(new URL(base).origin,'http://127.1.0.1:5175')
  const create = scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")'
  const invoice = scope+'?.querySelector("[data-field-id=internalNumber] input")'
  const supplierInvoice = scope+'?.querySelector("[data-field-id=externalInvoiceNumber] input")'
  const save = scope+'?.querySelector("[data-runtime-action=save]")'
  const editor = scope+'?.querySelector("[data-invoice-inline-entry]")'
  const sidebar = 'document.querySelector(".app-shell > .sidebar")'
  const workspace = 'document.querySelector(".app-shell > main")'
  const mode = scope+'?.querySelector("[data-runtime-mode]")?.dataset.runtimeMode'
  const frame = scope+'?.querySelector(".laboratory-form-frame")'
  const dashboard = 'document.querySelector(".form-tabs button.active[data-workspace-route=dashboard]")'
  const returnPurchase = 'document.querySelector("[data-nav-return-target][data-nav-route=commerce]")'
  const sidebarToggle = sidebar+'.querySelector(".collapse-sidebar")'
  await until(create,'isolated purchase is ready')
  if (process.env.FORM_TEST_COLLAPSED_SIDEBAR === '1') {
   await evaluate('document.querySelector(".app-shell:not(.sidebar-collapsed) > .sidebar .collapse-sidebar")?.click()')
   await until(sidebar+'.getBoundingClientRect().width <= 62','manually collapsed sidebar')
  }
  const preference = await evaluate('localStorage.getItem("sidebar-collapsed")')
  const browseSidebarWidth = await evaluate(sidebar+'.getBoundingClientRect().width')
  const browseFrameWidth = await evaluate(frame+'.getBoundingClientRect().width')
  const destination = process.env.FORM_TEST_PURCHASE_VISUAL_DIR
  const capture = async name => {
   if (!destination) return
   await mkdir(destination,{recursive:true})
   const {data} = await send('Page.captureScreenshot',{format:'png'})
   await writeFile(join(destination,name+'.png'),Buffer.from(data,'base64'))
  }
  const assertWideEntry = async () => {
   await until(mode+'==="create" && '+sidebarToggle+'?.getAttribute("aria-expanded")==="false" && '+sidebar+'.getBoundingClientRect().width <= 62','Create collapses the sidebar to the visible rail')
   const bounds = await evaluate(`(() => {
    const form = ${frame}, main = ${workspace}
    const footer = form.querySelector('[data-runtime-action=save]').getBoundingClientRect()
    const header = form.querySelector('.form-document-editor .laboratory-editor')
    return {
     frame: form.getBoundingClientRect().width, main: main.getBoundingClientRect().width, available: innerWidth - document.querySelector('.sidebar').getBoundingClientRect().width,
     footerBottom: footer.bottom, viewportBottom: innerHeight,
     headerOverflow: header ? header.scrollWidth - header.clientWidth : 0,
    }
   })()`)
   assert.ok(bounds.available-bounds.main < 2 && bounds.main-bounds.frame < 18,JSON.stringify(bounds))
   assert.ok(bounds.footerBottom <= bounds.viewportBottom,JSON.stringify(bounds))
   assert.ok(bounds.headerOverflow <= 1,JSON.stringify(bounds))
   assert.equal(await evaluate('localStorage.getItem("sidebar-collapsed")'),preference)
  }
  const assertBrowse = async width => {
   await until(`Math.abs((${sidebar}).getBoundingClientRect().width-${width}) < 1`,'previous sidebar width returns')
  }
  await evaluate(create+'.click()')
  await assertWideEntry()
  await capture('purchase-full-width-entry')
  await evaluate(sidebarToggle+'.click()')
  await until(sidebarToggle+'.getAttribute("aria-expanded")==="true" && '+sidebar+'.getBoundingClientRect().width > 220','the menu can be opened during Create')
  assert.equal(await evaluate(mode),'create')
  await evaluate(sidebarToggle+'.click()')
  await assertWideEntry()
  await evaluate('document.querySelector(".form-tabs > button:first-child").click()')
  await assertBrowse(browseSidebarWidth)
  await evaluate('document.querySelector(".form-tabs > button:last-child").click()')
  await assertWideEntry()
  await until(supplierInvoice+'&&!'+supplierInvoice+'.disabled','editable supplier invoice reference')
  const invoiceNumber = await evaluate(invoice+'.value')
  const reference = 'UNFINISHED-' + Date.now().toString(36)
  await evaluate(supplierInvoice+'.focus()')
  await send('Input.insertText',{text:reference})
  const lastField = scope+'.querySelector("[data-field-id=\'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc\'] button[data-enter-control]")'
  await evaluate(lastField+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','first invoice item')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches(".component-choice-search")','yarn variant lookup owns focus')
  await send('Input.insertText',{text:'1010 1400'})
  await until('document.querySelector("[data-fit-results] [role=option] .lookup-result-text")?.textContent.endsWith("۱۴۰۰") && !document.querySelector("[data-fit-results][aria-busy=true]") && !document.querySelector(".system-lookup-search-status [role=status]")','matching color variant')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=packaging]")','product selection reaches packaging')
  const count = scope+'?.querySelector("[data-invoice-row-editor=packageCount]")'
  await evaluate(count+'.focus();'+count+'.select()')
  await send('Input.insertText',{text:'1234'})
  await until(count+'.value.includes("234")','typed package count')
  const assertRestored = async () => {
   await until(save+'&&'+editor+'&&'+supplierInvoice+'.value==='+JSON.stringify(reference),'resume the same unsaved invoice')
   await assertWideEntry()
   assert.equal(await evaluate(invoice+'.value'),invoiceNumber)
   assert.equal(await evaluate(scope+'.querySelector("[data-record-id] td[data-column=yarnColorCode]").textContent.trim()'),'۱۴۰۰')
   assert.match(await evaluate(scope+'.querySelector("[data-record-id] td[data-column=packageCount]").textContent.trim()'),/1,234|1234/)
  }
  await reload()
  await assertRestored()
  await evaluate(`document.querySelector('.form-tabs .active [role=button][aria-label=close]').click()`)
  await until('!'+scope,'closing the workspace tab keeps the draft')
  await until(dashboard+' && '+returnPurchase+' === document.activeElement && '+sidebar+'.getBoundingClientRect().width > 220','closing opens Dashboard and focuses Purchase in the expanded menu')
  await evaluate(returnPurchase+'.click()')
  await assertRestored()
  const close = scope+'?.querySelector("[data-runtime-action=close]")'
  const dialog = `document.querySelector('[role=dialog][aria-label="بستن فاکتور خرید"]')`
  const choose = label => evaluate(`[...(${dialog}).querySelectorAll('button')].find(button=>button.textContent===${JSON.stringify(label)}).click()`)
  await evaluate(close+'.click()')
  await until(dialog,'invoice close choices')
  await choose('خروج و نگه‌داشتن پیش‌نویس')
  await until('!'+scope,'the purchase form closes')
  await until(dashboard+' && '+returnPurchase+' === document.activeElement','footer close returns to Dashboard')
  await evaluate(returnPurchase+'.click()')
  await assertRestored()
  await evaluate(close+'.click()')
  await until(dialog,'close options after reopening')
  await choose('بستن کامل')
  await until(dialog+'?.textContent.includes("قابل بازیابی نخواهد بود")','complete close warns before deleting')
  await press('Escape','Escape',27)
  await until('!'+dialog,'Escape cancels the discard warning')
  await assertRestored()
  await evaluate(close+'.click()')
  await until(dialog,'close before explicit discard')
  await choose('بستن کامل')
  await choose('تأیید حذف و بستن')
  await until('!'+scope,'confirmed discard closes the form')
  await until(dashboard+' && '+returnPurchase+' === document.activeElement','complete close returns to Dashboard')
  await capture('purchase-return-dashboard')
  await evaluate(returnPurchase+'.click()')
  await until(create,'no discarded draft is restored')
  await until(sidebar+'.getBoundingClientRect().width > 220','the expanded menu remains available in browse')
  if (preference !== '1') assert.ok(Math.abs(await evaluate(frame+'.getBoundingClientRect().width')-browseFrameWidth)<1)
  await capture('purchase-normal-workspace')
  await evaluate('window.dispatchEvent(new CustomEvent("open-operational-form",{detail:"settings"}))')
  const settings = 'document.querySelector(".form-tabs button.active[data-workspace-route=settings]")'
  await until(settings,'another form opens beside the purchase tab')
  await evaluate(settings+'.querySelector("[aria-label=close]").click()')
  await until(dashboard,'closing another form also opens Dashboard')
  await until('document.querySelector(".form-tabs button[data-workspace-route=commerce]")','the existing purchase tab remains open')
  await evaluate('window.dispatchEvent(new CustomEvent("open-operational-form",{detail:"settings"}))')
  await until('document.querySelector(".form-tab-pane.active .settings-shortcuts button:last-child")','settings footer exit')
  await evaluate('document.querySelector(".form-tab-pane.active .settings-shortcuts button:last-child").click()')
  await until(dashboard,'footer exit uses the same Dashboard destination')
  assert.deepEqual(writes,[],'local draft recovery does not submit an invoice')
  console.log('PASS isolated Chrome draft recovery after refresh and close, including invoice fields and item, with explicit discard confirmation')
 } else if (process.env.FORM_TEST_WAYBILL_ENTRY === '1') {
  assert.equal(new URL(base).origin,'http://127.1.0.1:5175')
  const create = scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")'
  await until(create,'isolated purchase create action')
  const gear = scope+ '?.querySelector(".form-document-header .form-settings-button")'
  if(process.env.FORM_TEST_MEASURE_TYPING==='1'){
   const search=scope+'.querySelector(".grid-search-control input[type=search]")'
   const term='NO-MATCH-LIVE-SEARCH'
   const prior=await evaluate(scope+'.querySelectorAll("tbody tr[data-record-id]").length')
   await evaluate(search+'.focus()')
   await send('Input.insertText',{text:term})
   await until(scope+'.querySelector("[data-virtual-metrics]") && '+scope+'.textContent.includes("رکوردی یافت نشد")','server search updates the saved invoice without Enter')
   assert.ok(writes.some(request=>request.path.endsWith('/items/query')),'the grid queried the invoice items endpoint')
   await evaluate(search+'.select()')
   await press('Backspace','Backspace',8)
   await until('!'+scope+'.querySelector("[data-virtual-metrics]") && '+scope+'.querySelectorAll("tbody tr[data-record-id]").length==='+prior,'clearing search restores the invoice')
  }
  const preference = `document.querySelector('[role=dialog][aria-label="تنظیمات ثبت خرید نخ"] input[type=checkbox]')`
  const checked = async () => {
    await evaluate(gear+'.click()')
    await until(preference+'&&!'+preference+'.disabled','purchase settings loaded from the API')
    return evaluate(preference+'.checked')
  }
  const setRequired = async value => {
    if (await evaluate(preference+'.checked') !== value) await evaluate(preference+'.click()')
    await evaluate(preference+'.closest("form").querySelector("button[type=submit]").click()')
    await until('!'+preference,'settings saved')
  }
  await until(gear,'purchase form header gear')
  const original = await checked()
  try {
   await setRequired(false)
   assert.equal(await checked(),false)
   await setRequired(true)
   assert.equal(await checked(),true)
  } finally {
   if (!(await evaluate('Boolean('+preference+')'))) await checked()
   await setRequired(original)
  }
  await evaluate(create+'.click()')
  if (process.env.FORM_TEST_CURRENT_CONTAINER === '1') {
   await openPurchaseSupplierSearch()
   await send('Input.insertText',{text:'bb'})
   const choice = '[...document.querySelectorAll("[role=option] textarea")].find(input=>input.value.endsWith("bb"))'
   await until(choice,'test supplier found')
   await evaluate(choice+'.closest("[role=option]").click()')
   const supplierInvoice = scope+'.querySelector("[data-field-id=externalInvoiceNumber] input")'
   await evaluate(supplierInvoice+'.focus()')
   await send('Input.insertText',{text:'PARTIAL-'+Date.now().toString(36)})
  }
  const lastField = scope+'.querySelector("[data-field-id=\'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc\'] button[data-enter-control]")'
  await until(lastField,'last invoice header field')
  await evaluate(lastField+'.focus()')
  await press('Enter','Enter',13)
  const mode = scope+'.querySelector("[data-invoice-row-editor=transportMode]")'
  await until(mode,'editable invoice row')
  const changeMode = value => evaluate(mode+'.value='+JSON.stringify(value)+';'+mode+'.dispatchEvent(new Event("change",{bubbles:true}))')
  const equipment = scope+'.querySelector("[data-invoice-row-editor=containerNumber]")'
  const bill = scope+'.querySelector("[data-invoice-row-editor=billOfLading]")'
  const form = 'document.querySelector("[role=dialog] .invoice-shipment-form")'
  const textBox = form+'?.querySelector("input")'
  const autoWaybill = kind => {
   const dialog='document.querySelector('+JSON.stringify('[role=dialog][aria-label="'+kind+'"]')+')'
   return until(dialog+'?.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement',
     'equipment confirmation opens '+kind+' with input focus')
  }
  const openCell = async (selector, initialFocus = textBox) => {
   await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))')
   await evaluate(selector+'.focus()')
   assert.equal(await evaluate('document.activeElement==='+selector),true)
   await press('Enter','Enter',13)
   await until(form+'&&'+initialFocus+'===document.activeElement','shipment editor opens on Enter with the expected initial focus')
  }
  const type = value => send('Input.insertText',{text:value})
  const suffix = Date.now().toString(36).toUpperCase()
  await changeMode('ROAD')
  await openCell(equipment)
  assert.equal(await evaluate(form+'.querySelectorAll("input,select").length'),1)
  await type('CANCELLED-'+suffix)
  await press('Escape','Escape',27)
  await until('!'+form+'&&document.activeElement==='+equipment,'Escape closes and restores the truck cell')
  await openCell(equipment)
  await type('TRUCK-'+suffix)
  await press('Enter','Enter',13)
  await autoWaybill('بارنامهٔ تراک')
  assert.ok(await evaluate(equipment+'.textContent.includes("TRUCK-")'),'the truck identifier is retained')
  await press('Escape','Escape',27)
  await until('!'+form,'return to edit the confirmed truck')
  await openCell(equipment)
  assert.equal(await evaluate(textBox+'.value'),'','reopening truck entry does not prefill a selected identifier')
  await press('Escape','Escape',27)
  await until('!'+form,'return to the same truck row')
  await openCell(bill)
  assert.equal(await evaluate(form+'.querySelectorAll("input").length'),1,'road waybill has no container count or slots')
  await type('ROAD-'+suffix)
  await press('Enter','Enter',13)
  await until('!'+form+'&&'+bill+'.textContent.includes("ROAD-")','Enter confirms a single-truck waybill')
  await until(scope+'.querySelector("[data-row-state=invalid]")','unfinished invoice row is red')
  assert.equal(await evaluate(scope+'.querySelectorAll("tbody tr[data-record-id]").length'),1)
  await openCell(bill)
  await evaluate(`[...(${form}).querySelectorAll('button')].find(button=>button.textContent.includes('برداشتن')).click()`)
  await until('!'+form+'&&!'+bill+'.textContent.includes("ROAD-")','mouse unlinks the road waybill')
  await changeMode('RAIL')
  await openCell(equipment)
  await type('RAIL'+suffix)
  await press('Enter','Enter',13)
  const railTypes = form+'?.querySelector("[data-equipment-type] input")'
  const typePopup = 'document.querySelector("[data-component-popup][data-component-definition=\\\"base-form.value-list\\\"]")'
  const typeChoices = typePopup+'?.querySelectorAll(".person-number-row .number-row-value")'
  await until(railTypes,'a new rail container shows its eligible types')
  await press('Enter','Enter',13)
  await until(typeChoices+'?.length','shared value list opens with rail types')
  assert.deepEqual(await evaluate('[...('+typeChoices+')].map(option=>option.textContent)'),['40HQ','40GP'])
  assert.ok(await evaluate('!'+typePopup+'.querySelector(".number-row-add,.number-row-edit,.new-number-row")'),'fixed types cannot be added or edited')
  await press('Escape','Escape',27)
  await until('!'+typePopup+' && '+form,'Escape closes only the shared type list')
  await press('Escape','Escape',27)
  await until('!'+form,'cancelling rail registration keeps the row editable')
  await changeMode('SEA')
  await evaluate(mode+'.focus()')
  await press('Enter','Enter',13)
  await until(form+'&&'+textBox+'===document.activeElement','transport Enter opens the container window immediately')
  await type('ب۱۲')
  assert.equal(await evaluate(textBox+'.value'),'')
  await press('ش','KeyA',65)
  assert.equal(await evaluate(textBox+'.value'),'A')
  await evaluate(textBox+'.select()')
  await type('SEA'+suffix)
  assert.equal(await evaluate(form+'.querySelector("[data-equipment-type]")'),null,'type is report-only in the picker')
  await press('Enter','Enter',13)
  await until('document.activeElement==='+railTypes,'Enter advances to the shared type selector')
  assert.equal(await evaluate(railTypes+'.value'),'40HQ')
  await press('Enter','Enter',13)
  await until(typeChoices+'?.length===3','all three sea types are offered')
  await evaluate(typePopup+'.querySelector(".person-primary").focus()')
  await press('ArrowDown','ArrowDown',40)
  assert.equal(await evaluate('document.activeElement.closest(".person-number-row").querySelector(".number-row-value").textContent'),'40GP')
  await press('ArrowUp','ArrowUp',38)
  await press('Enter','Enter',13)
  await until('document.activeElement==='+form+'.querySelector("button[type=submit]")','type Enter advances to Confirm')
  await press('Enter','Enter',13)
  await autoWaybill('کانتینرهای بارنامه')
  await press('Escape','Escape',27)
  await until('!'+form,'return to the invoice with the confirmed sea container')
  assert.equal(await evaluate('Boolean('+scope+'.querySelector("[data-invoice-row-editor=orderReference]"))'),false,'disabled order column is skipped')
  const product = scope+'.querySelector("[data-invoice-row-editor=yarnCode] textarea")'
  await evaluate(product+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches(".component-choice-search")','yarn lookup focuses')
  await type('1010 1400')
  await until('document.querySelector("[data-fit-results] [role=option] .lookup-result-text")?.textContent.endsWith("۱۴۰۰") && !document.querySelector("[data-fit-results][aria-busy=true]") && !document.querySelector(".system-lookup-search-status [role=status]")','matching color variant is ready for selection')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=packaging]")','item selected')
  if (process.env.FORM_TEST_MEASURE_TYPING === '1') {
   await until(scope+'.querySelector(".invoice-container-gauge small")?.textContent.includes("21,000 kg")','assigned empty equipment already shows the product allowance')
   assert.equal(await evaluate('Boolean('+scope+'.querySelector(".managed-form-workspace-sidebar"))'),false,'the purchase form must not mount the designer while editing an invoice')
   await evaluate(`window.addEventListener('keydown', event => {
    if (!/^\\d$/.test(event.key) || !event.target.matches('[data-invoice-row-editor]')) return
    const field = event.target
    const started = event.timeStamp
    window.__invoiceDigitFrame = new Promise(done => requestAnimationFrame(() => setTimeout(() => {
     done({ value: field.value, elapsed: performance.now() - started })
    }, 0)))
   }, true)`)
   const profileDigits = process.env.FORM_TEST_PROFILE_DIGITS === '1'
   if (profileDigits) { await send('Profiler.enable'); await send('Profiler.start') }
   for (const field of ['packageCount','netWeight','grossWeight','unitPriceCNY']) {
    const control = scope+'.querySelector("[data-invoice-row-editor='+field+']")'
    await evaluate(control+'.focus();'+control+'.select()')
    const timings = []
    let expected = ''
    for (const digit of '20000') {
     if (expected === '2') await pause(150)
     const key = {key:digit,code:'Digit'+digit,windowsVirtualKeyCode:digit.charCodeAt(0)}
     await send('Input.dispatchKeyEvent',{type:'keyDown',text:digit,timestamp:Date.now()/1000,...key})
     await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
     const {value, elapsed} = await evaluate('window.__invoiceDigitFrame')
     expected += digit
     assert.equal(value.replaceAll(',',''),expected,field)
     timings.push(Math.round(elapsed))
    }
    console.log(field+' physical digit to frame (ms): '+timings.join(', '))
    const sustained = timings.slice(1).sort((a,b)=>a-b)
    assert.ok(sustained[2] < 100, field+' repeated digits must respond within 100 ms in at least three out of four frames')
   }
   if (profileDigits) {
    const {profile} = await send('Profiler.stop')
    const nodes = new Map(profile.nodes.map(node=>[node.id,node]))
    const parents = new Map(profile.nodes.flatMap(node=>(node.children??[]).map(id=>[id,node.id])))
    const costs = new Map()
    profile.samples.forEach((id,index)=>{
     let node = nodes.get(id)
     while(node && !node.callFrame.url.includes('/src/')) node=nodes.get(parents.get(node.id))
     if(!node) return
     const key=node.callFrame.url.split('?')[0].split('/').pop()+':'+node.callFrame.functionName
     costs.set(key,(costs.get(key)??0)+profile.timeDeltas[index])
    })
    console.log('Sampled main-thread work (ms):', [...costs].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([k,v])=>[k,Math.round(v/1000)]))
   }
  }
  for (const [field,value] of [['packageCount','40'],['netWeight','1000'],['grossWeight','1100']]) {
   const control = scope+'.querySelector("[data-invoice-row-editor='+field+']")'
   await evaluate(control+'.focus();'+control+'.select()')
   await type(value)
  }
  if (process.env.FORM_TEST_CURRENT_CONTAINER === '1') {
   const price = scope+'.querySelector("[data-invoice-row-editor=unitPriceCNY]")'
   await evaluate(price+'.focus();'+price+'.select()')
   if (process.env.FORM_TEST_MEASURE_TYPING === '1') {
    const timings = []
    for (const digit of '17612345') {
     await evaluate("document.addEventListener('beforeinput',()=>{const start=performance.now();window.__digitPaint=new Promise(done=>requestAnimationFrame(()=>setTimeout(()=>done(performance.now()-start),0)))},{once:true,capture:true})")
     await type(digit)
     timings.push(Math.round(await evaluate('window.__digitPaint')))
    }
    console.log('Purchase price input-to-next-frame (ms):',timings.join(', '))
    await evaluate(price+'.select()')
   }
   await type('17.61')
  }
  const unmeasured = scope+'.querySelector("[data-transport-type=\'40HQ\'] [data-unmeasured-cargo]")'
  await until(unmeasured+'||'+scope+'.querySelector("[data-cargo-placement]")','carton shows its measured load or the missing coefficient notice')
  if (await evaluate('Boolean('+unmeasured+')')) {
   const visible = await evaluate(`(()=>{const note=${unmeasured};const art=note.parentElement.querySelector('svg').getBoundingClientRect();const panel=note.closest('.laboratory-form-grid').getBoundingClientRect();return note.getBoundingClientRect().top>=art.bottom && art.bottom<=panel.bottom})()`)
   assert.equal(visible,true,'unmeasured label is below the uncut container')
  }
  const packaging = scope+'.querySelector("[data-invoice-row-editor=packaging]")'
  await evaluate(packaging+'.value="گونی";'+packaging+'.dispatchEvent(new Event("change",{bubbles:true}))')
  await until(scope+'.querySelector("[data-cargo-placement]")','saved packaging supports volume calculation')
  await openCell(equipment)
  await press('Enter','Enter',13)
  await autoWaybill('کانتینرهای بارنامه')
  await until(scope+'.querySelector("[data-invoice-container]")','the in-progress container gauge appears without a completed waybill')
  await type('BILL-'+suffix)
  await press('Enter','Enter',13)
  const count = form+'?.querySelector("input[type=number]")'
  await until(count+'===document.activeElement','Enter on bill number focuses container count')
  await evaluate(count+'.select()')
  const rosterSize = Number(process.env.FORM_TEST_WAYBILL_ROSTER_SIZE || '4')
  assert.ok([3,4,5].includes(rosterSize))
  await type(String(rosterSize))
  assert.equal(await evaluate(form+'.querySelectorAll(".invoice-shipment-slots input").length'),rosterSize)
  await press('Enter','Enter',13)
  const slots = form+'.querySelectorAll(".invoice-shipment-slots input")'
  assert.equal(await evaluate(slots+'[1]===document.activeElement'),true)
  assert.equal(await evaluate(slots+'[1].hasAttribute("aria-invalid")'),false,'a blank slot is neutral before confirmation')
  await press('Enter','Enter',13)
  await until(slots+'[1].getAttribute("aria-invalid")==="true"','confirming a blank slot highlights the missing container')
  await type('SEA'+suffix)
  await until(slots+'[1].getAttribute("aria-invalid")==="true"','duplicate slot immediately marked')
  await evaluate(slots+'[2].focus()')
  await type('NEW-'+suffix)
  for (let index = 3; index < rosterSize; index++) {
   await evaluate(slots+'['+index+'].focus()')
   await type('EXTRA'+index+'-'+suffix)
  }
  await press('Enter','Enter',13)
  await until(form+'&&'+slots+'[1]===document.activeElement','duplicate prevents saving and receives focus')
  const existing = process.env.FORM_TEST_EXISTING_CONTAINER
  assert.ok(existing,'a registered container is required for the history regression')
  await evaluate(slots+'[1].select()')
  await type(existing)
  await press('Enter','Enter',13)
  await until(form+'?.querySelector("[role=alert]")?.textContent.includes("قبلاً")','container registered in another bill is rejected')
  await evaluate(slots+'[1].focus();'+slots+'[1].select()')
  await type('AVAILABLE'+suffix)
  await press('Enter','Enter',13)
  await until('!'+form+'&&'+scope+'.querySelector("[data-row-state=valid]")','Enter completes the valid row')
  const billAttachments = scope+'.querySelector(\'td[data-column="billOfLading"] [data-attachment-action=open]\')'
  assert.ok(await evaluate('Boolean('+billAttachments+')'))
  assert.equal(await evaluate(billAttachments+'.getBoundingClientRect().width'),await evaluate(scope+'.querySelector("td[data-column=containerNumber] .invoice-container-documents-trigger").getBoundingClientRect().width'))
  await evaluate(billAttachments+'.click()')
  const fileInput = 'document.querySelector(\'[role="dialog"] input[type="file"]\')'
  await until(fileInput,'draft waybill opens its own attachments')
  await evaluate(`(()=>{const input=${fileInput};const transfer=new DataTransfer();
    const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZfZkAAAAASUVORK5CYII='),value=>value.charCodeAt(0));
    transfer.items.add(new File([bytes], 'draft-waybill.png', {type:'image/png'}));
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
  await until('document.querySelector(\'[role="dialog"]\')?.textContent.includes("draft-waybill.png")','waybill retains the added draft file')
  await press('Escape','Escape',27)
  await until('!document.querySelector(\'[role="dialog"]\')','waybill attachments close')
  assert.equal(await evaluate(scope+'.querySelectorAll(".invoice-bill-containers button").length'),rosterSize)
  assert.equal(await evaluate(scope+'.querySelectorAll(".invoice-bill-containers button:disabled").length'),rosterSize-1)
  const compactBill = await evaluate(`(() => {
    const bill = (${scope}).querySelector('.invoice-bill-cell[data-complete-roster]')
    const header = bill.querySelector('.invoice-bill-number')
    const slots = [...bill.querySelectorAll('.invoice-bill-slot')]
    const current = bill.querySelector('.invoice-bill-slot[data-current-allocation]')
    return {
      number: header.textContent.trim(),
      lines: new Set(slots.map(slot => slot.getBoundingClientRect().top)).size,
      numbersInside: slots.every(slot => {
        const shape = slot.querySelector('.invoice-bill-container-shape')
        return shape.contains(slot.querySelector('.invoice-bill-container-number')) && parseFloat(getComputedStyle(shape).borderTopLeftRadius) === 4
      }),
      relativeHeight: slots[0].getBoundingClientRect().height / bill.closest('tr').getBoundingClientRect().height,
      pillRadius: parseFloat(getComputedStyle(header).borderTopLeftRadius),
      pillOverlap: header.getBoundingClientRect().bottom - slots[0].querySelector('.invoice-bill-container-shape').getBoundingClientRect().top,
      pillBackground: getComputedStyle(header).backgroundColor,
      height: bill.getBoundingClientRect().height,
      unknown: slots.filter(slot => slot.dataset.rosterLoad === 'unknown' && !slot.querySelector('.invoice-bill-fill')).length,
      tooltip: current.querySelector('button').getAttribute('aria-label'),
      fill: parseFloat(current.querySelector('.invoice-bill-fill').style.width),
      percentageShown: bill.textContent.includes('%'),
    }
  })()`)
  assert.equal(compactBill.number,'BILL-'+suffix)
  if (process.env.FORM_TEST_REFERENCE_RATE === '1') {
   const card = id => scope+'.querySelector('+JSON.stringify('[data-invoice-summary-card="'+id+'"] [data-summary-value]')+')'
   const amount = id => 'Number('+card(id)+'.textContent.replaceAll(",",""))'
   await until(amount('reference')+' > 0 && '+amount('effective')+' > 0 && '+amount('total-usd')+' > 0','live currency cards use the invoice date')
   const [cny, rate, usd] = await evaluate('['+['total-cny','effective','total-usd'].map(amount).join(',')+']')
   assert.equal(Math.round(cny / rate * 100),Math.round(usd * 100))
   assert.match(await evaluate(card('reference')+'.closest("[data-invoice-summary-card]").title'),/Frankfurter · \d{4}-\d{2}-\d{2}/)
  }
  assert.equal(compactBill.lines,1)
  assert.equal(compactBill.numbersInside,true)
  assert.ok(compactBill.relativeHeight > .75 && compactBill.relativeHeight <= 1,JSON.stringify(compactBill))
  assert.ok(compactBill.pillRadius >= 20 && compactBill.pillOverlap > 0,JSON.stringify(compactBill))
  assert.equal(compactBill.pillBackground,'rgba(0, 0, 0, 0)')
  assert.ok(compactBill.height <= 50,JSON.stringify(compactBill))
  assert.equal(compactBill.unknown,rosterSize-1)
  assert.match(compactBill.tooltip,/CBM/)
  assert.ok(compactBill.fill > 0 && compactBill.fill < 100)
  assert.equal(compactBill.percentageShown,false)
  assert.equal(await evaluate(scope+'.querySelectorAll("tbody tr[data-record-id]").length'),2)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','next row is focused at product entry')
  assert.ok(await evaluate('Boolean('+textBox+'===undefined)'))
  if (process.env.FORM_TEST_CURRENT_CONTAINER === '1') {
   const invoiceId = scope+'.querySelector("[data-field-id=internalNumber] input").value'
   assert.match(await evaluate(invoiceId),/^K\d{4,}$/)
   const chooseColorFromCode = async (directColor = false) => {
    await type('۱۰۱۰')
    await press('Enter','Enter',13)
    await until('document.activeElement.closest("td[data-column=yarnColorCode]")','typed master code focuses the color cell directly')
    const activeRow = 'document.activeElement.closest("tr")'
    assert.equal(await evaluate(activeRow+'.querySelector(\'td[data-column="yarnCode"] textarea\').value'),'1010')
    await until(activeRow+'.querySelector(\'td[data-column="yarn"] textarea\').value.includes("شنیل")','master name is filled before the color is chosen')
    if (directColor) {
     await type('۹۸۷۶۵۴۳۲۱')
     await press('Enter','Enter',13)
     await until('document.activeElement.getAttribute("aria-invalid")==="true" && document.activeElement.closest("td[data-column=yarnColorCode]")','unknown color stays in the color editor')
     await press('Tab','Tab',9)
     assert.ok(await evaluate('Boolean(document.activeElement.closest("td[data-column=yarnColorCode]"))'))
     const point=await evaluate('(()=>{const r='+packaging+'.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
     for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})
     await until('document.activeElement.closest("td[data-column=yarnColorCode]") && document.querySelector(".invoice-entry-issue")?.textContent.includes("۹۸۷۶۵۴۳۲۱")','clicking another column keeps the invalid product color and explains the error')
     await evaluate('document.activeElement.select()')
     await type('۱۴۰۰')
     await press('Enter','Enter',13)
    } else {
     await press('Enter','Enter',13)
     await until('document.activeElement.matches(".component-choice-search")','color search focuses')
     await type('1400')
     await until('document.querySelector("[data-fit-results] [role=option] .lookup-result-text")?.textContent.endsWith("۱۴۰۰") && !document.querySelector("[data-fit-results][aria-busy=true]") && !document.querySelector(".system-lookup-search-status [role=status]")','matching color scoped to the master')
     await press('Enter','Enter',13)
    }
    await until('document.activeElement.closest("td[data-column=packaging]")','back at packaging')
    assert.equal(await evaluate(activeRow+'.querySelector(\'td[data-column="yarnColorCode"] textarea\').value'),'۱۴۰۰')
    await evaluate(packaging+'.value="گونی";'+packaging+'.dispatchEvent(new Event("change",{bubbles:true}))')
   }
   await type('NOEXACTPRODUCT123456')
   await press('Enter','Enter',13)
   await until('document.activeElement.getAttribute("aria-invalid")==="true" && document.activeElement.closest("td[data-column=yarnCode]")','unknown code stays in the code editor')
   await evaluate('document.activeElement.select()')
   await chooseColorFromCode(true)
   await until(scope+'.querySelector("[data-loading-allowance]")?.textContent.includes("19,900 kg")','the next sack uses the remaining capacity of the previously loaded container before entering its weight')
   await until('Number('+scope+'.querySelector("[data-invoice-row-editor=unitPriceCNY]").value)>0','price proposed for the same product')
   const numeric = field => scope+'.querySelector("[data-invoice-row-editor='+field+']")'
   const enterNumber = async (field,value) => {
    const control = numeric(field)
    await evaluate(control+'.focus();'+control+'.select()')
    await type(value)
   }
   await enterNumber('packageCount','1')
   await enterNumber('netWeight','20000')
   await press('Enter','Enter',13)
   await until(numeric('netWeight')+'?.getAttribute("aria-invalid")==="true"','one package at 20000 kg is rejected at the weight field')
   const alert = 'document.querySelector("#invoice-entry-alert")'
   assert.ok(await evaluate(alert+'.getBoundingClientRect().bottom < '+numeric('netWeight')+'.getBoundingClientRect().top'))
   await enterNumber('packageCount','500')
   await press('Enter','Enter',13)
   await until('!'+alert,'correcting the number of packages clears the field error')
   await enterNumber('netWeight','18000')
   await enterNumber('grossWeight','22500')
   await changeMode('SEA')
   await evaluate(equipment+'.focus()')
   await press('Enter','Enter',13)
   await until(form,'current equipment dialog opens with its correction action')
   const unavailable = form+'.querySelector("button[aria-invalid=true]:disabled")'
   await until(unavailable,'over-capacity current container is unavailable')
   assert.equal(await evaluate(form+'.querySelector("[data-equipment-correct]")'),null,'weight correction follows a capacity check')
   assert.equal(await evaluate(form+'.querySelector("select")'),null,'existing equipment types are only reported')
   await evaluate(textBox+'.focus()')
   await type('۱')
   await press('Enter','Enter',13)
   assert.match(await evaluate(form+'.querySelector("[data-equipment-load-status=blocked]").textContent'),/٪.*CBM/)
   assert.equal(await evaluate(form+'.querySelectorAll(".equipment-preview .invoice-container-gauge").length'),1)
   assert.ok(await evaluate(`(() => {
    const preview=(${form}).querySelector(".equipment-preview");
    const tail=getComputedStyle(preview,"::before");
    const body=getComputedStyle(preview.querySelector(".invoice-container-gauge"));
    return tail.left==="0px" && tail.transform.startsWith("matrix(1, 0, 0, 1, -") &&
     tail.borderTopLeftRadius==="999px" && tail.top==="1px" && tail.bottom==="1px" && tail.borderLeftWidth==="0px" &&
     body.borderLeftColor==="rgb(0, 0, 0)" && body.borderLeftStyle==="solid" &&
     getComputedStyle(preview.querySelector("bdi")).backgroundColor==="rgba(0, 0, 0, 0)" &&
     getComputedStyle(preview.querySelector("small")).backgroundColor==="rgba(0, 0, 0, 0)"
   })()`))
   const forecast = form+'.querySelector(".equipment-preview")'
   const tailColor = 'getComputedStyle('+forecast+',"::before").backgroundColor'
   const blockedColor = await evaluate(tailColor)
   assert.match(await evaluate(forecast+'.querySelector("bdi").textContent'),/40HQ/)
   assert.equal(await evaluate('document.activeElement!=='+unavailable),true)
   const correct = `[...(${form}).querySelectorAll('button')].find(button=>button.textContent.includes('اصلاح وزن'))`
   await evaluate(correct+'.click()')
   await until('document.activeElement==='+numeric('grossWeight'),'gross-based capacity correction goes directly to gross weight')
   await enterNumber('grossWeight','19800')
   await press('Enter','Enter',13)
   await until(scope+'.querySelector("td[data-column=containerNumber][rowspan=\\\"2\\\"]") && document.activeElement.closest("td[data-column=yarnCode]")','valid weight finishes the row and merges the current container immediately')
   assert.equal(await evaluate(scope+'.querySelectorAll("[data-row-state=valid]").length'),2)
   await chooseColorFromCode()
   await enterNumber('packageCount','50')
   await enterNumber('netWeight','1500')
   await enterNumber('grossWeight','1750')
   await changeMode('SEA')
   await evaluate(equipment+'.focus()')
   await press('Enter','Enter',13)
   await until('document.activeElement==='+textBox,'container picker focuses its single input')
   await press('Enter','Enter',13)
   await until('document.activeElement==='+form+'.querySelector("button[type=submit]")','choosing current equipment focuses confirm')
   assert.equal(await evaluate(textBox+'.value'),'SEA'+suffix)
   assert.ok(await evaluate(form+'.querySelector("[data-equipment-load-status=allowed]").textContent.includes("مجاز")'))
   assert.notEqual(await evaluate(tailColor),blockedColor)
   await press('Enter','Enter',13)
   await until(scope+'.querySelector(\'td[data-column=containerNumber][rowspan="3"]\') && document.activeElement.closest("td[data-column=yarnCode]")','approved overage completes the row')
   assert.ok(!confirmations.some(message=>message.includes('بالاتر از ظرفیت مرجع')),'the inline confirmation replaces a second modal')
   await chooseColorFromCode(true)
   await enterNumber('packageCount','50')
   await enterNumber('netWeight','1500')
   await enterNumber('grossWeight','1750')
   await changeMode('SEA')
   await openCell(equipment)
   const available = `[...(${form}).querySelectorAll('[data-equipment-candidate]:not(:disabled)')].find(button=>button.querySelector('bdi').textContent===${JSON.stringify('AVAILABLE'+suffix)})`
   await until(available,'free equipment on the preceding bill is offered even once the current container is full')
   assert.equal(await evaluate(form+'.querySelectorAll("[data-equipment-candidate]").length'),rosterSize)
   assert.equal(await evaluate(form+'.querySelector("[data-equipment-candidate]").disabled'),true)
   await evaluate(form+'.querySelector("[data-equipment-candidate]").closest("li").dispatchEvent(new PointerEvent("pointerover",{bubbles:true}))')
   await until(form+'.querySelector(".equipment-preview bdi").textContent.includes('+JSON.stringify('SEA'+suffix)+')','hovering a full container brings up its recorded load')
   assert.equal(await evaluate(form+'.querySelector(".equipment-preview").hasAttribute("data-equipment-overage")'),false)
   assert.equal(await evaluate(available+'.querySelector(".equipment-choice-index").textContent'),'۲')
   assert.equal(await evaluate('getComputedStyle('+available+'.querySelector(".equipment-choice-index")).fontWeight'),'700')
   const third = form+'.querySelectorAll("[data-equipment-candidate]")[2]'
   await evaluate(third+'.click()')
   await until(third+'.getAttribute("aria-pressed")==="true" && document.activeElement===('+form+').querySelector("button[type=submit]")','clicking the third card selects it and focuses confirm')
   await evaluate(textBox+'.focus()')
   await type('۲')
   await press('Enter','Enter',13)
   assert.equal(await evaluate(textBox+'.value'),'AVAILABLE'+suffix)
   assert.equal(await evaluate(available+'.getAttribute("aria-pressed")'),'true')
   assert.match(await evaluate(form+'.querySelector("[data-equipment-load-status=normal]").textContent'),/آزاد در بارنامه/)
   await press('Enter','Enter',13)
   await until('!'+form+'&&document.activeElement.closest("td[data-column=yarnCode]")','using a free slot preserves the bill and advances to the next item')
   assert.equal(await evaluate(scope+'.querySelector('+JSON.stringify('td[data-column=billOfLading][rowspan="4"]')+')?.rowSpan'),4)
   await evaluate(scope+'.querySelectorAll(\'tbody tr[data-record-id]\')[2].querySelector(\'td[data-column="netWeight"]\').click()')
   await until(equipment,'third row can be edited')
   if(process.env.FORM_TEST_MEASURE_TYPING==='1'){
    const latencies=[]
    await evaluate(`window.addEventListener('keydown',e=>{
     if(e.code!=='NumpadEnter')return
     const next=window.__expectedNumericField
     window.__numericFrame=new Promise((done,reject)=>{
      const frame=()=>{
       if(document.activeElement.dataset.invoiceRowEditor===next) setTimeout(()=>done(Math.round(performance.now()-e.timeStamp)),0)
       else if(performance.now()-e.timeStamp<2500)requestAnimationFrame(frame)
       else reject(new Error('Enter did not reach '+next))
      }
      requestAnimationFrame(frame)
     })
    },true)`)
    for(let round=0;round<8;round++){
     await evaluate(numeric('packageCount')+'.focus();'+numeric('packageCount')+'.select()')
     let enteredPrefix=''
     for(const [field,digits,next] of [['packageCount','50','netWeight'],['netWeight',String(1500+(round%2)),'grossWeight'],['grossWeight','1750','unitPriceCNY']]){
      assert.equal(await evaluate('document.activeElement.dataset.invoiceRowEditor'),field)
      for(const digit of digits.slice(enteredPrefix.length)){
       const key={code:'Numpad'+digit,key:digit,isKeypad:true,location:3,windowsVirtualKeyCode:96+Number(digit)}
       await send('Input.dispatchKeyEvent',{type:'keyDown',text:digit,...key})
       await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
      }
      assert.equal(await evaluate('document.activeElement.value.replaceAll(",","")'),digits)
      await evaluate('window.__expectedNumericField='+JSON.stringify(next)+';window.__numericFrame=null')
      const key={code:'NumpadEnter',key:'Enter',isKeypad:true,location:3,windowsVirtualKeyCode:13}
      await send('Input.dispatchKeyEvent',{type:'keyDown',timestamp:Date.now()/1000,...key})
      await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
      enteredPrefix=next==='unitPriceCNY'?'':'1'
      if(enteredPrefix){
       const first={code:'Numpad1',key:'1',isKeypad:true,location:3,windowsVirtualKeyCode:97}
       await send('Input.dispatchKeyEvent',{type:'keyDown',text:'1',...first})
       await send('Input.dispatchKeyEvent',{type:'keyUp',...first})
       assert.equal(await evaluate('document.activeElement.value'),'1','the first digit after Enter goes to the next cell')
      }
      const ms=await evaluate('window.__numericFrame')
      assert.ok(Number.isFinite(ms)&&ms>=0,'captured keypad Enter')
      latencies.push(ms)
     }
    }
    latencies.sort((a,b)=>a-b)
    const p95=latencies[Math.ceil(latencies.length*.95)-1]
    console.log('Multi-container keypad Enter (ms)',{count:latencies.length,median:latencies[12],p95,max:latencies.at(-1)})
    assert.ok(p95<100,'p95 numeric Enter should stay below 100 ms')
    await enterNumber('netWeight','1500')
   }
   await openCell(equipment)
   await type('AVAILABLE'+suffix)
   await press('Enter','Enter',13)
   await until('document.activeElement===('+form+').querySelector("button[type=submit]")','the real container identifier selects the same card')
   await press('Enter','Enter',13)
   const gauges = scope+'.querySelectorAll(".invoice-container-gauge")'
   await until('!'+form+'&&'+equipment+'?.dataset.invoiceContainer==='+JSON.stringify('AVAILABLE'+suffix),'a single row moves to a different container')
   await evaluate(gauges+'[0].click()')
   const swap = form+'?.querySelector(\'select[aria-label="جابه‌جایی بار"]\')'
   await until(swap,'swap all cargo is available for two populated containers')
   await evaluate(`(()=>{const select=${swap};select.value=${JSON.stringify('AVAILABLE'+suffix)};select.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
   await evaluate(form+'.querySelector("button[type=submit]").click()')
   await until('!'+form+'&&'+gauges+'[0]?.dataset.invoiceContainer==='+JSON.stringify('AVAILABLE'+suffix),'confirming swaps both groups')
   await evaluate(scope+'.querySelectorAll(\'tbody tr[data-record-id]\')[3].querySelector(\'td[data-column="netWeight"]\').click()')
   await openCell(equipment)
   await evaluate(`[...(${form}).querySelectorAll('button')].find(button=>button.textContent==='کانتینر جدید').click()`)
   assert.equal(await evaluate('document.activeElement==='+textBox+' && !'+textBox+'.value'),true)
   await type('UNLISTED'+suffix)
   await press('Enter','Enter',13)
   await until('document.activeElement==='+railTypes,'Enter moves from a new number to its inline type')
   await press('Enter','Enter',13)
   await until(typeChoices+'?.length','the type choice opens in the shared list')
   await evaluate(typePopup+'.querySelector(".person-primary").focus()')
   await press('Enter','Enter',13)
   await press('Enter','Enter',13)
   await autoWaybill('کانتینرهای بارنامه')
   await press('Escape','Escape',27)
   await until('!'+form,'return to revise the row before completing its waybill')
   await evaluate(packaging+'.value="پالت";'+packaging+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await enterNumber('packageCount','20')
   await enterNumber('netWeight','20000')
   await enterNumber('grossWeight','21500')
   await evaluate(mode+'.focus()')
   await press('Enter','Enter',13)
   const truckAction = `[...(${form}).querySelectorAll('button')].find(button=>button.textContent==='حمل با تراک')`
   await until(truckAction,'a row above every container limit can switch to a suitable truck')
   assert.equal(await evaluate(form+'.querySelectorAll("[data-equipment-candidate],input").length'),0)
   await evaluate(truckAction+'.click()')
   await until(textBox+'===document.activeElement','switching to truck opens the truck-number field')
   const approveTruck = form+'?.querySelector("[data-equipment-load-status=allowed]")'
   assert.match(await evaluate(approveTruck+'.textContent'),/مجاز/)
   await type('FALLBACKTRUCK'+suffix)
   await press('Enter','Enter',13)
   await autoWaybill('بارنامهٔ تراک')
   assert.equal(await evaluate(textBox+'.value'),'')
   assert.equal(await evaluate(textBox+'.readOnly'),false)
   await type('BILL-'+suffix)
   await press('Enter','Enter',13)
   await until(textBox+'?.getAttribute("aria-invalid")==="true"','a sea waybill reused for a truck marks the waybill field invalid')
   assert.match(await evaluate(form+'.querySelector("[role=alert]").textContent'),/تکراری.*دریایی/)
   await evaluate(textBox+'.select()')
   await type('FALLBACKTRUCK'+suffix)
   await press('Enter','Enter',13)
   await until(textBox+'?.getAttribute("aria-invalid")==="true"','the truck number cannot be used as its own waybill')
   assert.match(await evaluate(form+'.querySelector("[role=alert]").textContent'),/شمارهٔ تراک متفاوت/)
   await evaluate(textBox+'.select()')
   await type('TRUCK-BILL-'+suffix)
   assert.equal(await evaluate(textBox+'.hasAttribute("aria-invalid")'),false)
   await press('Enter','Enter',13)
   await until('!'+form,'a distinct truck waybill is accepted alongside the sea bill')
   const truckCard = scope+'.querySelector("[data-truck-roster] .invoice-bill-container-shape")'
   assert.ok(await evaluate(`(() => {
    const shape=${truckCard}; const card=shape.getBoundingClientRect();const cell=shape.closest("td").getBoundingClientRect();
    return card.left>cell.left && card.right<cell.right && card.top>cell.top && card.bottom<cell.bottom
   })()`))
   await changeMode('ROAD')
   await openCell(equipment)
   await type('FALLBACKTRUCK'+suffix)
   await press('Enter','Enter',13)
   await autoWaybill('بارنامهٔ تراک')
   assert.equal(await evaluate(textBox+'.value'),'','a known truck does not prefill a new row’s waybill')
   await press('Escape','Escape',27)
   await until('!'+form,'return to the invoice after checking the blank waybill')
   const incomplete = '[...'+scope+'.querySelectorAll("tbody tr[data-record-id]")].at(-1)?.querySelector("[data-row-state=invalid]")'
   await until(incomplete,'an incomplete populated row is red before saving')
   const savedCount = await evaluate(scope+'.querySelectorAll("[data-row-state=valid]").length')
   assert.equal(savedCount,4,'the completed invoice rows are green')
   const firstRow = scope+'.querySelector("tbody tr[data-record-id]")'
   await evaluate(firstRow+'.querySelector("td[data-column=unitPriceCNY]").click()')
   const firstPrice = firstRow+'.querySelector("[data-invoice-row-editor=unitPriceCNY]")'
   await until(firstPrice,'first row price editor')
   const originalPrice = await evaluate(firstPrice+'.value')
   await evaluate(firstPrice+'.focus();'+firstPrice+'.select()')
   await press('Backspace','Backspace',8)
   await pause(650)
   assert.ok(await evaluate('Boolean('+firstRow+'.querySelector("[data-row-state=valid]"))'),'pausing in the price field leaves the committed row unchanged')
   await press('Enter','Enter',13)
   await until(firstRow+'.querySelector("[data-row-state=invalid]")','clearing the price makes the completed row red')
   await evaluate(firstPrice+'.focus();'+firstPrice+'.select()')
   await type(originalPrice)
   await press('Enter','Enter',13)
   await until(firstRow+'.querySelector("[data-row-state=valid]")','restoring a price makes the row green again')
   const freightDialog = 'document.querySelector('+JSON.stringify('[role=dialog][aria-label="کرایه حمل"]')+')'
   const warning = /فقط ردیف‌های کامل ثبت می‌شوند/
   acceptIncompleteRows = false
   await press('F3','F3',114)
   assert.ok(confirmations.some(message=>warning.test(message)),'saving asks before discarding incomplete rows')
   assert.ok(await evaluate('Boolean('+incomplete+') && !'+freightDialog),'cancelling preserves the incomplete row')
   acceptIncompleteRows = true
   await press('F3','F3',114)
   await until(freightDialog,'accepting the warning advances to freight for the complete rows')
   assert.equal(await evaluate(freightDialog+'.querySelectorAll("tbody tr").length'),0,'ordinary freight entry does not display allocations')
   assert.ok(await evaluate('document.activeElement.matches("[data-freight-needed]")'),'the first unset rate receives focus')
   const partialConsent = freightDialog+'.querySelectorAll("[data-freight-partial=keepOpen]")'
   assert.ok(await evaluate(partialConsent+'.length >= 2 && '+freightDialog+'.querySelector("button[type=submit]").disabled'),'each partially loaded container requires a separate decision')
   await evaluate(partialConsent+'[0].click()')
   assert.ok(await evaluate(freightDialog+'.querySelector("button[type=submit]").disabled'),'partial confirmation still requires a freight rate')
   const rateInputs = freightDialog+'.querySelectorAll("input[data-freight-needed]")'
   assert.equal(await evaluate(rateInputs+'.length'),2,'two sea containers of the same type share one rate, and the truck has its own rate')
   for (let index=0; index<2; index++) {
    await evaluate(rateInputs+'['+index+'].focus()')
    await type('15000')
   }
   assert.ok(await evaluate(freightDialog+'.querySelector("button[type=submit]").disabled'),'a second partial container still needs its own decision')
   await evaluate('Array.from('+partialConsent+').slice(1).forEach(choice=>choice.click())')
   assert.ok(await evaluate('!'+freightDialog+'.querySelector("button[type=submit]").disabled'))
   await press('Escape','Escape',27)
   await until('!'+freightDialog,'cancelling freight returns to the intact draft')
   assert.ok(await evaluate('Boolean('+incomplete+')'))
   await press('F3','F3',114)
   const defer = freightDialog+'?.querySelector("[data-freight-defer]")'
   await until(defer,'a partial shipment offers to save the complete invoice draft to the server')
   await evaluate(defer+'.click()')
   await until('!'+freightDialog,'deferring returns to the invoice')
   assert.ok(await evaluate('Boolean('+incomplete+')'),'deferring keeps the incomplete row instead of applying the server submission filter')
   assert.ok(await evaluate(`fetch('/api/yarn-purchase-phase1/entry-draft',{headers:{Authorization:'Bearer '+sessionStorage.getItem('accessToken')}})
     .then(response=>response.json()).then(({draft})=>draft.mode==='create' && draft.values.internalNumber===${invoiceId} &&
       Object.values(draft.values).some(value=>value.includes('FALLBACKTRUCK${suffix}')))`),'the server can read the entire saved draft')
   const truckGauge = scope+'.querySelector('+JSON.stringify('[data-invoice-container="FALLBACKTRUCK'+suffix+'"]')+')'
   await evaluate(truckGauge+'.closest("tr").querySelector("td[data-column=grossWeight]").click()')
   await until(numeric('grossWeight'),'the truck row can be corrected')
   await enterNumber('grossWeight','22500')
   const editedTruck = scope+'.querySelector("[data-invoice-row-editor=containerNumber]")'
   await evaluate(editedTruck+'.focus();'+editedTruck+'.click()')
   await until(form+'?.querySelector("[data-equipment-correct]")','truck over its hard limit opens directly at weight correction')
   assert.equal(await evaluate(form+'.querySelector("input,button[type=submit]")'),null)
  }
  console.log('PASS isolated Chrome settings, road/sea Enter, Escape, unlink, duplicate and registered container')
 } else if (process.env.FORM_TEST_INVOICE_ORDER_LOOKUP === '1') {
  assert.equal(new URL(base).origin,'http://127.1.0.1:5175')
  const create = scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")'
  await until(create,'isolated purchase create action')
  await evaluate(create+'.click()')
  const supplier = scope+'.querySelector("[data-field-id=supplierId] .system-lookup")'
  await openPurchaseSupplierSearch()
  await send('Input.insertText',{text:'bb'})
  await until('[...document.querySelectorAll("[role=option] textarea")].some(input=>input.value.endsWith("bb"))','test supplier found')
  await evaluate('[...document.querySelectorAll("[role=option] textarea")].find(input=>input.value.endsWith("bb")).closest("[role=option]").click()')
  await until(supplier+'.querySelector(".person-number-control textarea")?.value==="bb"','supplier set')
  const lastField = scope+'.querySelector("[data-field-id=\'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc\'] button[data-enter-control]")'
  await evaluate(lastField+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','first item focused')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches(".component-choice-search")','yarn lookup focused')
  await send('Input.insertText',{text:'1010 1400'})
  await until('document.querySelector("[data-fit-results] [role=option] .lookup-result-text")?.textContent.endsWith("۱۴۰۰")','matching color variant')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=packaging]")','item selected')
  const gear = scope+ '?.querySelector(".form-document-header .form-settings-button")'
  const setting = `document.querySelector('[role=dialog][aria-label="تنظیمات ثبت خرید نخ"] input[type=checkbox]')`
  const setRequired = async value => {
    await evaluate(gear+'.click()')
    await until(setting+'&&!'+setting+'.disabled','load saved settings')
    const previous = await evaluate(setting+'.checked')
    if (previous!==value) await evaluate(setting+'.click()')
    await evaluate(setting+'.closest("form").querySelector("button[type=submit]").click()')
    await until('!'+setting,'settings saved')
    return previous
  }
  const control = scope+'.querySelector("[data-invoice-row-editor=orderReference] textarea")'
  const original = await setRequired(true)
  try {
   await until(control,'required order uses the shared lookup')
   await evaluate(control+'.focus()')
   await press('Enter','Enter',13)
   await until('document.activeElement.matches(".component-choice-search")','order search focuses')
   const prefix = process.env.FORM_TEST_ORDER_PREFIX || 'TEST-ROW-QA'
   await send('Input.insertText',{text:prefix})
   const results = `[...document.querySelectorAll('[data-fit-results] [role=option]')]`
   await until(results+'.length===2&&'+results+'.every(row=>row.textContent.includes('+JSON.stringify(prefix)+'))','same-product orders from both suppliers')
   assert.deepEqual(await evaluate(results+'.map(row=>[row.textContent.includes("Z-MATCH"),row.getAttribute("aria-disabled")])'),[[true,null],[false,'true']])
   await evaluate(results+'[1].click()')
   assert.equal(await evaluate(control+'.value'),'')
   await press('ArrowDown','ArrowDown',40)
   await press('Enter','Enter',13)
   await until(control+'.value==='+JSON.stringify(prefix+'-Z-MATCH'),'keyboard can select only the matching supplier')
   await setRequired(false)
   await until('!'+control,'disabling the order requirement removes the editor without losing the invoice')
   assert.equal(await evaluate(scope+'.querySelectorAll("tbody tr[data-record-id]").length'),1)
  } finally { await setRequired(original) }
  console.log('PASS isolated Chrome order lookup ranking, disabled supplier, keyboard selection, and live setting')
 } else if (process.env.FORM_TEST_YARN_COLOR_LOOKUP === '1') {
  assert.equal(new URL(base).origin,'http://127.1.0.1:5175')
  const create = scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")'
  await until(create,'isolated purchase create action')
  const catalog = await evaluate(`(async()=>{
    const {apiRequest}=await import('/src/api.ts');
    const {items}=await apiRequest('/api/system-lookups/yarnVariants?q=1010');
    return ['۱۲۰۰','۱۴۰۰'].map(code=>items.find(item=>item.code==='1010'&&item.colorCode===code));
  })()`)
  assert.ok(catalog.every(Boolean),'the isolated catalog must have both 1200 and 1400 for code 1010')
  assert.notEqual(catalog[0].colorId,catalog[1].colorId)
  const header = await evaluate(`[...(${scope}).querySelectorAll('th[data-column]')].map(e=>e.dataset.column)`)
  assert.deepEqual(header.slice(header.indexOf('yarnCode'),header.indexOf('yarnCode')+3),['yarnCode','yarn','yarnColorCode'])
  await evaluate(create+'.click()')
  const lastField = scope+'.querySelector("[data-field-id=\'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc\'] button[data-enter-control]")'
  await until(lastField,'last invoice header field')
  await evaluate(lastField+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','first product code cell')
  if (process.env.FORM_TEST_DIRECT_COLOR==='1') {
   await send('Input.insertText',{text:'۱۰۱۰'})
   await press('Enter','Enter',13)
   const colorInput='document.querySelector("td[data-column=yarnColorCode] textarea")'
   await until('document.activeElement==='+colorInput,'code 1010 advances to color')
   const allowance = scope+'.querySelector("[data-loading-allowance]")'
   const pack = scope+'.querySelector("select[data-invoice-row-editor=packaging]")'
   await evaluate(pack+'.value="کارتن";'+pack+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await until(allowance+'?.textContent.includes("21,000 kg")','empty 40HQ shows the selected carton gross allowance before entering any weight')
   await evaluate(pack+'.value="پالت";'+pack+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await until(allowance+'?.textContent.includes("17,000 kg")','switching to pallet immediately shows its own allowance')
   await evaluate(pack+'.value="کارتن";'+pack+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await until(allowance+'?.textContent.includes("21,000 kg")','switching back restores the carton allowance without allocating the row')
   const timings=[]
   for(const color of ['1900','۱۸۰۰','۱۹۰۰','987654321']) {
     await evaluate(colorInput+'.focus();'+colorInput+'.select()')
     await send('Input.insertText',{text:color})
     await evaluate("performance.clearResourceTimings();window.colorAdvanceMs=null;window.lookupStart=undefined;document.addEventListener('focusin',window.colorFocusListener=e=>{if(e.target.closest('td[data-column=packaging]'))window.colorAdvanceMs=performance.now()-window.lookupStart},true)")
     await press('Enter','Enter',13)
     if(color==='987654321'){
       await until(colorInput+'.getAttribute("aria-invalid")==="true" && document.activeElement==='+colorInput,'unknown color retains focus')
       assert.match(await evaluate("document.querySelector('.invoice-entry-issue').textContent"),/رنگ 987654321 برای این کالا یافت نشد/)
     }else{
       await until('window.colorAdvanceMs!==null','valid color advances without another Enter')
       const shown=await evaluate(colorInput+'.value')
       assert.equal(shown.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)),color.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)))
     }
     await evaluate("document.removeEventListener('focusin',window.colorFocusListener,true)")
     const sample=await evaluate("({advanceMs:Math.round(window.colorAdvanceMs??0),lookups:performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).filter(p=>p.startsWith('/api/system-lookups/'))})")
     assert.equal(sample.lookups.length,1,JSON.stringify(sample))
     assert.ok(sample.lookups[0].endsWith('/'+catalog[0].id+'/by-color'),JSON.stringify(sample))
     if(color!=='987654321') assert.ok(Number.isFinite(sample.advanceMs) && sample.advanceMs>0,JSON.stringify(sample))
     timings.push({color,...sample})
   }
   console.log(JSON.stringify(timings))

  } else for (const [index, variant] of catalog.entries()) {
   if (index) {
    await press('ArrowRight','ArrowRight',39)
    await until('document.activeElement.closest("td[data-column=yarnColorCode]")','color cell opens the same catalog')
   }
   await press('Enter','Enter',13)
   await until('document.activeElement.matches(".component-choice-search")','variant search takes focus')
   await send('Input.insertText',{text:index ? '1400' : variant.code})
   const results = "[...document.querySelectorAll('[data-fit-results] [role=option] .lookup-result-text')]"
   const label = item => [item.code,item.name,item.colorCode].join(' — ')
   const match = `${results}.find(el=>el.textContent.trim()===${JSON.stringify(label(variant))})`
   await until(match,'variant has its own search result')
   if (!index) for (const option of catalog) assert.ok(await evaluate(`${results}.some(el=>el.textContent.trim()===${JSON.stringify(label(option))})`))
   if (index) await evaluate(`(${match}).closest('[role=option]').click()`)
   else {
    const first = await evaluate(`${results}[0].textContent.trim()`)
    if (first===label(variant)) await press('Enter','Enter',13)
    else await evaluate(`(${match}).closest('[role=option]').click()`)
   }
   await until('document.activeElement.closest("td[data-column=packaging]")','selection advances to packaging')
   const row = 'document.activeElement.closest("tr")'
   const cells = `['yarnCode','yarn','yarnColorCode'].map(id=>{const cell=(${row}).querySelector('td[data-column="'+id+'"]');return cell.querySelector('textarea,input')?.value??cell.textContent.trim()})`
   await until(`JSON.stringify(${cells})===${JSON.stringify(JSON.stringify([variant.code,variant.name,variant.colorCode]))}`,'all three cells show the selected variant')
  }
  assert.deepEqual(writes,[])
  console.log('PASS isolated purchase color column and variant selection without persisting an invoice', catalog.map(({code,colorCode})=>({code,colorCode})))
 } else if (process.env.FORM_TEST_TRANSPORT === '1') {
  assert.equal(new URL(base).origin,'http://127.1.0.1:5175','use the isolated Development preview')
  await until(scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','operational create action')
  const reference = process.env.FORM_TEST_TRANSPORT_INVOICE
  if (reference) {
   const invoiceNumber = scope+'.querySelector(\'[data-field-id="internalNumber"] input\')'
   for (let page = 0; page < 25 && await evaluate(invoiceNumber+'?.value') !== reference; page++) {
    const previous = await evaluate(invoiceNumber+'?.value')
    await evaluate(scope+'.querySelector("[data-runtime-action=next]").click()')
    await until(invoiceNumber+'?.value !== '+JSON.stringify(previous),'next saved test invoice')
   }
   assert.equal(await evaluate(invoiceNumber+'?.value'),reference,'saved test invoice')
   const readback = (await evaluate(`[...(${scope}).querySelectorAll('.laboratory-entry-invoice tbody tr')].map(row=>row.innerText)`)).join('\n')
   for (const entry of ['دریایی','زمینی','ریلی',reference+'-TRUCK']) assert.ok(readback.includes(entry), entry)
   const heights = await evaluate(`(async () => {
    const rows = [...(${scope}).querySelectorAll('.laboratory-entry-invoice tbody tr[data-record-id]')]
    const grouped = rows.filter(row => row.querySelector('[data-invoice-container]')?.closest('td').rowSpan === 1)
    const measure = () => grouped.map(row => row.getBoundingClientRect().height)
    const initial = measure()
    for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    return [initial, measure()]
   })()`)
   assert.equal(heights[0].length,3,'fixture contains three single-row shipments')
   assert.ok(heights[0].every(height => height >= 41 && height <= 44),JSON.stringify(heights))
   assert.deepEqual(heights[1],heights[0],'the capacity gauges must not grow their rows across animation frames')
   const presentation = await evaluate(`[...(${scope}).querySelectorAll('.laboratory-entry-invoice tbody tr[data-record-id]')].map(row => {
    const text = key => row.querySelector('td[data-column='+key+']')
    const table = row.closest('.base-grid-table-wrap').getBoundingClientRect()
    const gauge = row.querySelector('[data-invoice-container]').getBoundingClientRect()
    const container = row.querySelector('[data-invoice-container]')
    return {mode:text('transportMode').innerText,coefficient:container.title.includes(' CBM/t'),
      divider:getComputedStyle(text('lineNumber')).borderBottomStyle, visible:gauge.left<table.right&&gauge.right>table.left}
   })`)
   const roster = scope+'.querySelector("[data-complete-roster]")'
   assert.equal(await evaluate(roster+'.querySelectorAll(".invoice-bill-containers button").length'),4)
   assert.equal(await evaluate(roster+'.querySelectorAll(".invoice-bill-containers button:disabled").length'),1)
   assert.equal(await evaluate(roster+'.querySelectorAll("[data-attachment-action=open] svg").length'),1)
   assert.equal(await evaluate('Boolean('+scope+'.querySelector("th[data-column=cbm],th[data-column=cbmPerTon]"))'),false)
   assert.ok(presentation.every(row=>row.coefficient&&row.visible),JSON.stringify(presentation))
   const visual = process.env.FORM_TEST_PURCHASE_VISUAL_DIR
   const artwork = async (suffix,type) => {
    const gauge = `[data-invoice-container="${reference}-${suffix}"]`
    await evaluate(scope+'.querySelector('+JSON.stringify(gauge)+').focus()')
    const svg = `(${scope}).querySelector('[data-transport-type="${type}"] svg')`
    await until(svg,'straight loading view '+type)
    if (visual) {
     await mkdir(visual,{recursive:true})
     const {data} = await send('Page.captureScreenshot',{format:'png'})
     await writeFile(join(visual,type+'.png'),Buffer.from(data,'base64'))
    }
    return svg
   }
   const red = await artwork('RAIL','20GP')
   assert.ok(await evaluate(`Boolean((${red}).querySelector('image[href$="20GP_RED_CANDIDATE.png"]')&&(${red}).querySelector('[data-container-door="left"]')&&(${red}).querySelector('[data-side-cargo-row]'))`),'red container reuses the supplied photo and displays the actual cargo')
   await evaluate(`(${red}).closest('button').click()`)
   await until('document.querySelector(\'[role="dialog"] .invoice-standard-container-art [data-side-cargo-row]\')','the red loading view also opens with its cargo')
   await evaluate('document.querySelector("[role=dialog] .form-document-dialog-close").click()')
   const blue = await artwork('SEA','40HQ')
   const blueSize = await evaluate(`(()=>{const r=(${blue}).getBoundingClientRect();return [r.width,r.height]})()`)
   const lorry = await artwork('TRUCK','TRUCK')
   const truckSize = await evaluate(`(()=>{const svg=${lorry},box=svg.getBoundingClientRect(),body=svg.querySelector('[data-truck-body]').getBoundingClientRect();return [box.width,body.height]})()`)
   const heightRatio = truckSize[1]/blueSize[1]
   const priorHeightRatio = heightRatio * 1.10 * 0.90
   assert.ok(truckSize[0] >= blueSize[0]-1 && priorHeightRatio >= 1.14 && priorHeightRatio <= 1.24,JSON.stringify({blueSize,truckSize,heightRatio}))
   assert.ok(await evaluate(`(()=>{const art=${lorry};const label=art.closest('[data-compact-container-field]').querySelector('.invoice-container-caption');return label.getBoundingClientRect().bottom<=art.querySelector('[data-truck-body]').getBoundingClientRect().top})()`),'taller truck clears the field caption')
   const truck = '[data-invoice-container="'+reference+'-TRUCK"]'
   await evaluate(scope+'.querySelector('+JSON.stringify(truck)+').click()')
   await until('document.querySelector(\'[role="dialog"] [data-transport-type="TRUCK"]\')','truck loading preview')
   await evaluate('document.querySelector("[role=dialog] .form-document-dialog-close").click()')
   await evaluate(`(()=>{const form=(${scope}).querySelector('[data-runtime-mode]');form.tabIndex=-1;form.focus({preventScroll:true})})()`)
  }
  await press(' ','Space',32)
  await until(scope+'?.querySelector("[data-invoice-inline-entry]")','inline invoice entry')
  const payer = scope+'.querySelector("[data-field-id=payer] select")'
  assert.deepEqual(await evaluate(`[...(${payer}).options].map(option=>option.value)`),['','شریک چینی','خریدار'])
  assert.equal(await evaluate(payer+'.value'),'شریک چینی')
  assert.equal(await evaluate(payer+'.required'),true)
  await evaluate(payer+'.focus()')
  await press('Home','Home',36)
  await until(payer+'.validity.valueMissing','blank payer is invalid')
  await press('F3','F3',114)
  await until(`document.activeElement.closest('[data-field-id=supplierId]')&&(${payer}).closest('[data-field-id]').textContent.includes('انتخاب این فیلد الزامی است.')`,'save reports missing payer and focuses the first required field')
  assert.deepEqual(writes,[])
  await evaluate(payer+'.focus()')
  await press('End','End',35)
  await until(payer+'.value==="خریدار"','native select accepts the second payer')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("[data-field-id=paymentTerms]")','payer Enter moves to payment terms')
  assert.equal(await evaluate(payer+'.value'),'خریدار')
  const terms = scope+'.querySelector("[data-field-id=paymentTerms]")'
  const termDisplay = terms+'.querySelector("textarea[data-field=paymentTerms]")'
  const openTerms = () => evaluate(terms+'.querySelector(".number-chevron").click()')
  const termPopup = 'document.querySelector(\'[data-component-popup][aria-label="شرایط پرداخت"]\')'
  const termRows = `[...(${termPopup}).querySelectorAll('.person-number-row:not(.new-number-row)')]`
  const termRow = label => `${termRows}.find(row=>row.querySelector('textarea').value===${JSON.stringify(label)})`
  const closeTerms = () => until('!'+termPopup,'payment term popup closes')
  const termLabels = () => evaluate(`${termRows}.map(row=>row.querySelector('textarea').value)`)
  await openTerms()
  await until(termPopup,'shared payment terms list')
  assert.deepEqual(await termLabels(),['نقدی','۳۰ روزه','۶۰ روزه','۹۰ روزه','۱۲۰ روزه','۱۵۰ روزه','۱۸۰ روزه'])
  assert.equal(await evaluate(`(${termPopup}).querySelector('[data-list-move]')`),null)
  const termSearch = termPopup+'.querySelector("input[type=search]")'
  await evaluate(termSearch+'.focus()')
  await send('Input.insertText',{text:'۶۰'})
  await until(`${termRows}.length===1 && !!(${termRow('۶۰ روزه')})`,'search filters terms by day count')
  await evaluate(`(${termRow('۶۰ روزه')}).querySelector('textarea').click()`)
  await closeTerms()
  assert.equal(await evaluate(termDisplay+'.value'),'۶۰ روزه')
  await until('document.activeElement.matches("[data-enter-control]")','payment term selection advances to attachments')
  await evaluate(terms+'.querySelector(".number-add-button").click()')
  const newTerm = termPopup+'.querySelector(".new-number-row textarea")'
  await until(`(${newTerm})===document.activeElement`,'numeric payment term entry')
  assert.equal(await evaluate(newTerm+'.inputMode'),'numeric')
  await send('Input.insertText',{text:'۲۹'})
  await press('F3','F3',114)
  await until(`(${termPopup}).textContent.includes('حداقل ۳۰ روز')`,'reject custom terms under 30 days')
  await evaluate(newTerm+'.select()')
  await send('Input.insertText',{text:'45 روزه'})
  await press('F3','F3',114)
  await until(`(${termPopup}).textContent.includes('با عدد صحیح وارد کنید')`,'reject a typed day suffix')
  await evaluate(newTerm+'.select()')
  await send('Input.insertText',{text:'۴۵'})
  await press('F3','F3',114)
  await closeTerms()
  await openTerms()
  const editTerm = termRow('۴۵ روزه')+'.querySelector("[aria-label=ویرایش]")'
  await until(editTerm,'added payment term')
  await evaluate(editTerm+'.click()')
  await until('document.activeElement.matches(".person-number-row textarea:not([readonly])")','payment term edit')
  await evaluate('document.activeElement.select()')
  await send('Input.insertText',{text:'75'})
  await press('F3','F3',114)
  await closeTerms()
  await openTerms()
  await until(termRow('۷۵ روزه'),'edited payment term')
  await evaluate(`(${termRow('۷۵ روزه')}).querySelector('.person-primary').click()`)
  await press('F3','F3',114)
  await closeTerms()
  await evaluate(scope+'.querySelector("[data-runtime-action=close]").click()')
  await until(scope+'?.querySelector("[data-runtime-mode=view]")','leave the invoice draft')
  await reload()
  await until(scope+'?.querySelector("[data-runtime-action=create]:not(:disabled)")','reloaded invoice create action')
  await evaluate(scope+'.querySelector("[data-runtime-action=create]").click()')
  await until(termDisplay+'.value==="۷۵ روزه"','new invoice uses the saved default after browser reload')
  await openTerms()
  assert.ok((await termLabels()).includes('۷۵ روزه'))
  const removeTerm = termRow('۷۵ روزه')+'.querySelector(\'[aria-label="حذف"]\')'
  assert.equal(await evaluate(`getComputedStyle(${removeTerm}).color`),'rgb(180, 35, 24)')
  await evaluate(removeTerm+'.click()')
  if (await evaluate(`Boolean(${termRow('۷۵ روزه')})`)) await evaluate(removeTerm+'.click()')
  await press('F3','F3',114)
  await closeTerms()
  await until(termDisplay+'.value===""','deleting selected term clears the invoice field')
  await press('F3','F3',114)
  await until(`(${terms}).textContent.includes('انتخاب این فیلد الزامی است.')&&document.activeElement.closest('[data-field-id=supplierId]')`,'save reports missing payment terms and focuses the first required field')
  await openTerms()
  await evaluate(`(${termRow('۱۲۰ روزه')}).querySelector('textarea').click()`)
  await closeTerms()
  assert.deepEqual(writes,[])
  assert.equal(await evaluate(`[...(${scope}).querySelectorAll('button')].some(e=>['افزودن ردیف','پایان اصلاح ردیف'].includes(e.textContent.trim()))`),false)
  const day = scope+'.querySelector("[data-calendar-entry=active] input.day")'
  await evaluate(day+'.focus()')
  await checkDateInk(day)
  assert.equal(await evaluate('document.querySelectorAll("[role=dialog]").length'),0)
  const supplier = scope+'.querySelector(\'[data-field-id="supplierId"] .system-lookup[data-lookup-source="persons"]\')'
  await until(supplier,'shared supplier lookup')
  assert.equal(await evaluate(supplier+'.parentElement.querySelector("select")'),null)
  const openSupplier = () => evaluate(supplier+'.querySelector(".number-chevron").click()')
  await openSupplier()
  await until('document.activeElement.matches(".component-choice-search")&&document.activeElement.closest("[data-component-popup]")?.getAttribute("aria-label")?.includes("کننده")','supplier search owns focus')
  assert.equal(await evaluate('Boolean(document.activeElement.closest("[data-component-popup]").querySelector(".component-clear-choice"))'),false,'required supplier has no empty choice')
  await press('Insert','Insert',45)
  await until('document.querySelector(".system-lookup-create-dialog .persons-page")','approved Persons form opens from the lookup')
  await press('Escape','Escape',27)
  await until('!document.querySelector(".system-lookup-create-dialog")','return to the purchase draft')
  await openSupplier()
  await until('document.activeElement.matches(".component-choice-search")','supplier search owns focus after return')
  await send('Input.insertText',{text:'bb'})
  await until('[...document.querySelectorAll("[role=option] textarea")].some(input=>input.value.endsWith("bb"))','supplier loaded by server search')
  await evaluate('[...document.querySelectorAll("[role=option] textarea")].find(input=>input.value.endsWith("bb")).closest("[role=option]").click()')
  await until(supplier+'.querySelector(".person-number-control textarea")?.value==="bb"','supplier selected in the invoice')
  const attachment = scope+'.querySelector("[data-field-id=\'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc\'] button[data-enter-control]")'
  await evaluate(attachment+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','last header field enters the first product code cell')
  const rows = scope+'.querySelectorAll(".laboratory-entry-invoice tbody tr[data-record-id]")'
  assert.equal(await evaluate(rows+'.length'),1)
  assert.equal(await evaluate('getComputedStyle(document.activeElement.closest("td")).backgroundColor'),'rgb(255, 255, 224)')
  await press('ArrowLeft','ArrowLeft',37)
  await until('document.activeElement.closest("td[data-column=yarn]")','left arrow enters the product name cell')
  await press('ArrowRight','ArrowRight',39)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','right arrow returns to product code')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches(".component-choice-search")','shared product picker')
  assert.equal(await evaluate('Boolean(document.activeElement.closest("[data-component-popup]").querySelector(".component-clear-choice"))'),false)
  await press('Insert','Insert',45)
  await until('document.querySelector(".system-lookup-create-dialog .yarns-page[data-entry-active]")','Insert opens the operational Yarn Definition editor')
  await press('Escape','Escape',27)
  await until('!document.querySelector(".system-lookup-create-dialog")','Escape returns to the invoice without replacing its draft')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches(".component-choice-search")','the same product cell can reopen its lookup')
  const productResults = "[...document.querySelectorAll('[data-fit-results] [role=option] .lookup-result-text')]"
  await until(`${productResults}.length>0`,'product lookup returns API results')
  assert.ok(await evaluate(`${productResults}.every(el=>el.clientHeight>=el.scrollHeight-1&&el.clientWidth>=el.scrollWidth-1)`),'the full name fits inside each result')
  const code = process.env.FORM_TEST_INLINE_YARN_CODE || await evaluate(`${productResults}[0].textContent.split(' — ')[0]`)
  await evaluate(`(() => {
    const fetchSource = window.fetch
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.origin)
      if (url.pathname !== '/api/system-lookups/yarns' || url.searchParams.get('q') !== 'LOOKUP-LAYOUT') return fetchSource(input, options)
      const items = Array.from({length:20},(_,index)=>({id:'synthetic-'+index,code:'ROW-'+index,name:'Synthetic long yarn description that must wrap across multiple lines in the product results'}))
      return Promise.resolve(Response.json({items,total:items.length}))
    }
    window.restoreProductLookupTest = () => { window.fetch = fetchSource }
  })()`)
  await send('Input.insertText',{text:'LOOKUP-LAYOUT'})
  await until(`${productResults}.length===20`,'many product results are rendered')
  assert.ok(await evaluate(`(() => {
    const list=document.querySelector('[data-fit-results] .number-list-items')
    const viewport=list.getBoundingClientRect()
    const first=(${productResults})[0]
    const last=(${productResults}).at(-1)
    if (list.scrollHeight<=list.clientHeight || first.scrollHeight>first.clientHeight+1 || first.scrollWidth>first.clientWidth+1) return false
    list.scrollTop=list.scrollHeight
    return last.getBoundingClientRect().bottom<=viewport.bottom+1
  })()`),'long labels wrap and every result is accessible by scrolling')
  await evaluate('window.restoreProductLookupTest(); document.activeElement.select()')
  await send('Input.insertText',{text:code})
  const matchByCode = `${productResults}.find(e=>e.textContent.startsWith(${JSON.stringify(code+' — ')}))`
  await until(`!document.querySelector('[data-component-popup][aria-busy=true]')&&(${matchByCode})`,'search by product code')
  const description = await evaluate(`(${matchByCode}).textContent.split(' — ').slice(1).join(' — ')`)
  await evaluate(`(${matchByCode}).closest('[role=option]').querySelector('button').focus()`)
  await press('Enter','Enter',13)
  await until(`(${rows})[0].querySelector('td[data-column=yarn] [data-field]').value===${JSON.stringify(description)}`,'selecting by code updates the name')
  await until('document.activeElement.matches("[data-invoice-row-editor=packaging]")','selecting the product by Enter advances past both product cells')
  const activeCellGeometry = `(() => {
    const active=document.activeElement, cell=active.closest('td')
    const a=active.getBoundingClientRect(), c=cell.getBoundingClientRect()
    return getComputedStyle(cell).backgroundColor==='rgb(255, 255, 224)' &&
      getComputedStyle(active).backgroundColor==='rgba(0, 0, 0, 0)' &&
      ['left','right','top','bottom'].every(edge=>Math.abs(a[edge]-c[edge])<=1.5)
  })()`
  const initialRowHeight = await evaluate('document.activeElement.closest("tr").getBoundingClientRect().height')
  assert.ok(await evaluate(activeCellGeometry),'the packaging editor fills its yellow cell')
  const naturalProductCells = `[...document.activeElement.closest('tr').querySelectorAll('td:is([data-column=yarn],[data-column=yarnCode])')].every(cell=>
    [cell.querySelector('.person-number-control'),cell.querySelector('textarea')].every(el=>getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)'))`
  assert.ok(await evaluate(naturalProductCells),'selected product cells use the table background when focus leaves')
  await press('Enter','Enter',13)
  await until('document.activeElement.matches("[data-invoice-row-editor=packageCount]")','Enter moves to package count')
  assert.ok(await evaluate(activeCellGeometry),'the package count editor fills its yellow cell')
  await send('Input.insertText',{text:'300'})
  await press('Enter','Enter',13)
  await until('document.activeElement.matches("[data-invoice-row-editor=netWeight]")','Enter moves to weight')
  assert.ok(await evaluate(activeCellGeometry),'the weight editor fills its yellow cell')
  assert.equal(await evaluate('document.activeElement.closest("tr").getBoundingClientRect().height'),initialRowHeight)
  assert.ok(await evaluate(naturalProductCells))
  const net = scope+'.querySelector("[data-invoice-row-editor=netWeight]")'
  await evaluate(net+'.focus()')
  await send('Input.insertText',{text:'۱۹۰۰۰٫۵'})
  await evaluate(attachment+'.focus()')
  await press('Enter','Enter',13)
  await until('document.activeElement.closest("td[data-column=yarnCode]")','return from header into the same row')
  assert.equal(await evaluate(rows+'.length'),1)
  assert.equal(await evaluate(net+'.value'),'19,000.5')
  await evaluate(net+'.focus()')
  assert.deepEqual(await evaluate('([document.activeElement.selectionStart,document.activeElement.selectionEnd])'),[0,8])
  const testOrder = process.env.FORM_TEST_INLINE_ORDER
  if (testOrder) {
   assert.match(testOrder,/^TEST-INLINE-[0-9A-F]{10}$/,'save uses a dedicated synthetic order')
   const restore = await fetch('http://127.0.0.1:5224/health/yarn-purchase-restore').then(response=>response.json())
   assert.equal(restore.databaseGuid,'477634b1-6254-44ce-9656-0a9ce6d36c86','save requires the verified isolated database')
   const fill = async (column, value) => {
    await evaluate(scope+'.querySelector('+JSON.stringify('[data-invoice-row-editor='+column+']')+').focus()')
    await send('Input.insertText',{text:value})
   }
   await fill('netWeight','4')
   await press('Enter','Enter',13)
   await until('document.activeElement.matches("[data-invoice-row-editor=grossWeight]")','Enter moves to the next grid editor')
   await send('Input.insertText',{text:'5'})
   await fill('unitPriceCNY','12.5')
   const select = scope+'.querySelector("[data-invoice-row-editor=orderReference]")'
   await evaluate(select+'.value='+JSON.stringify(testOrder)+';'+select+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await evaluate(scope+'.querySelector("[data-invoice-row-editor=yarn] .number-chevron").click()')
   await until('document.activeElement.matches(".component-choice-search")','product lookup opens from the name cell')
   await send('Input.insertText',{text:description})
   const selected = code+' — '+description
   const matchByName = `${productResults}.find(e=>e.textContent===${JSON.stringify(selected)})`
   await until(`!document.querySelector('[data-component-popup][aria-busy=true]')&&(${matchByName})`,'search by name')
   await evaluate(`(${matchByName}).closest('[role=option]').click()`)
   await until('document.activeElement.matches("[data-invoice-row-editor=packaging]")','selecting by name also advances to packaging')
   const invoiceNumber = scope+'?.querySelector("[data-field-id=internalNumber] input")?.value'
   const reference = await evaluate(invoiceNumber)
   console.log('Isolated test invoice '+reference)
   await press('F3','F3',114)
   await until(scope+'?.querySelector("[data-runtime-mode=view]")','save returns to the invoice view')
   assert.ok(await evaluate('!document.querySelector(".yarn-freight-dialog")'),'an invoice without equipment does not open freight')
   assert.deepEqual(writes,[{method:'POST',path:'/api/yarn-purchase-phase1/drafts'}])
   assert.equal(savedDraft.paymentTerms,'120','persist a canonical day count')
   assert.equal(savedDraft.payer,'شریک چینی','persist the selected default payer')
   const hasSavedLine = `[...(${rows})].some(row=>row.querySelector('td[data-column=yarnCode]')?.innerText===${JSON.stringify(code)}&&row.querySelector('td[data-column=yarn]')?.innerText===${JSON.stringify(description)}&&row.querySelector('td[data-column=lineAmount]')?.innerText==='50')`
   await until(hasSavedLine,'save reloads the code, name and CNY line amount')
   await reload()
   await until(`(${invoiceNumber})===${JSON.stringify(reference)}&&(${hasSavedLine})`,'fresh page reload reads the same saved invoice')
   assert.equal(await evaluate(termDisplay+'.value'),'۱۲۰ روزه','display the localized day suffix after readback')
  } else {
   const mode = scope+'.querySelector("[data-invoice-row-editor=transportMode]")'
   await until(mode,'transport editor')
   assert.deepEqual(await evaluate('[...'+mode+'.options].map(option=>option.value)'),['','SEA','ROAD','RAIL'])
   assert.ok(await evaluate(`(${mode}).closest('td').nextElementSibling.dataset.column==='containerNumber'`),'transport is before the vehicle identifier')
   const vehicleNumber = scope+'.querySelector("[data-invoice-row-editor=containerNumber]")'
   const changeMode = code => evaluate(mode+'.value='+JSON.stringify(code)+';'+mode+'.dispatchEvent(new Event("change",{bubbles:true}))')
   const enterNumber = async (value,type) => {
    await evaluate(vehicleNumber+'.focus()')
    await press('Enter','Enter',13)
    const form = 'document.querySelector("[role=dialog] .invoice-shipment-form")'
    await until(form,'equipment editor opens from the cell by Enter')
    await evaluate(form+'.querySelector("input").focus()')
    await send('Input.insertText',{text:value})
    if(type) await evaluate(form+'.querySelector("select").value='+JSON.stringify(type)+';'+form+'.querySelector("select").dispatchEvent(new Event("change",{bubbles:true}))')
    await evaluate(form+'.querySelector("button[type=submit]").click()')
    await until('!'+form,'the new equipment is confirmed')
   }
   await changeMode('SEA')
   await enterNumber('DEMOSEA001','40HQ')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMOSEA001"] [data-container-door="left"]\')','number entry shows the container')
   await until(scope+'.querySelector("[data-unmeasured-cargo]")','unconfigured carton weight does not invent a CBM')
   for (const [field,weight] of [['netWeight','2000'],['grossWeight','2200']]) {
    await evaluate(scope+'.querySelector('+JSON.stringify('[data-invoice-row-editor='+field+']')+').focus()')
    await send('Input.insertText',{text:weight})
   }
   const packageEditor = scope+'.querySelector("[data-invoice-row-editor=packaging]")'
   await evaluate(packageEditor+'.value="گونی";'+packageEditor+'.dispatchEvent(new Event("change",{bubbles:true}))')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMOSEA001"] [data-cargo-placement]\')','the approved container places yarn from the saved packaging coefficient')
   assert.equal(await evaluate(scope+'.querySelector("[data-unmeasured-cargo]")'),null)
   await changeMode('ROAD')
   assert.match(await evaluate(vehicleNumber+'.textContent'),/شماره تراک|Truck number/)
   await until(scope+'.querySelector(\'[data-container-load-indicator][data-transport-type="TRUCK"] [data-truck-cab="right"]\')','switch to Road shows the truck before its number is entered')
   await until(scope+'.querySelector("[data-container-load-indicator] [data-truck-glass] [data-truck-cargo-row]")','truck displays the same cargo through the side')
   await enterNumber('DEMO-TRUCK-001')
   await changeMode('RAIL')
   await until(vehicleNumber+'.textContent.trim()==="DEMOSEA001"','switch to Rail restores the container number')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMOSEA001"] [data-container-door="left"]\')','switch back restores the container image')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMOSEA001"] [data-cargo-placement]\')','switch back restores the approved cargo layout')
   await changeMode('SEA')
   assert.equal(await evaluate(vehicleNumber+'.textContent.trim()'),'DEMOSEA001')
   await changeMode('ROAD')
   await until(vehicleNumber+'.textContent.trim()==="DEMO-TRUCK-001"','switch back to Road restores the truck number')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMO-TRUCK-001"] [data-truck-cab="right"]\')','truck renders with the restored number')
   await changeMode('SEA')
   await enterNumber('DEMO40GP001','40GP')
   await until(scope+'.querySelector(\'[data-container-load-indicator="DEMO40GP001"][data-transport-type="40GP"] [data-container-door="left"]\')','40GP renders the green container rather than the 40HQ artwork')
   assert.ok(await evaluate(`Boolean((${scope}).querySelector('[data-transport-type="40GP"] image[href$="40GP_GREEN_CANDIDATE.png"]'))`),'green container reuses the supplied photo')
   if (process.env.FORM_TEST_PURCHASE_VISUAL_DIR) {
    await mkdir(process.env.FORM_TEST_PURCHASE_VISUAL_DIR,{recursive:true})
    const {data} = await send('Page.captureScreenshot',{format:'png'})
    await writeFile(join(process.env.FORM_TEST_PURCHASE_VISUAL_DIR,'40GP.png'),Buffer.from(data,'base64'))
   }
   if (reference) {
    await changeMode('RAIL')
    await enterNumber(reference+'-RAIL','')
    await until(scope+'.querySelector("[data-invoice-row-editor=billOfLading]")?.textContent.trim()==='+JSON.stringify(reference+'-B'),'registered equipment assigns its bill to a new invoice')
    await until(scope+'.querySelector(\'[data-container-load-indicator][data-transport-type="20GP"] [data-container-door="left"]\')','registered 20GP renders without choosing its type again')
   }
   assert.deepEqual(writes,[])
  }
  console.log(testOrder ? 'PASS isolated purchase inline entry, F3, API save and fresh readback' : 'PASS isolated purchase inline entry, keyboard focus, lookup and transport editor')
 } else {
 const dates = scope + '?.querySelector(".laboratory-dual-date")'
 const capturePurchase = async mode => {
  const destination = process.env.FORM_TEST_PURCHASE_VISUAL_DIR
  if (!destination) return
  await evaluate('document.fonts.ready.then(()=>true)')
  const geometry = await evaluate(`(()=>{const form=${scope};const origin=form.getBoundingClientRect();
    const box=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {rect:[r.x-origin.x,r.y-origin.y,r.width,r.height],color:s.color,background:s.backgroundColor,fontSize:s.fontSize}}
    const parts=['.form-runtime-banner','.laboratory-form-frame','.laboratory-editor','.form-document-grid','.grid-toolbar-panels','.laboratory-entry-rows','.invoice-row-actions'];
    return {viewport:[innerWidth,innerHeight],parts:Object.fromEntries(parts.flatMap(selector=>{const e=form.querySelector(selector);return e?[[selector,box(e)]]:[]})),fields:Object.fromEntries([...form.querySelectorAll('.laboratory-designer-field[data-field-id]')].map(e=>[e.dataset.fieldId,Object.fromEntries(['label','input'].flatMap(part=>{const el=e.querySelector('.designer-'+part+'-part');return el?[[part,box(el)]]:[]}))])),
      table:[...form.querySelectorAll('th[data-column]')].map(e=>[e.dataset.column,box(e)]),
      actions:[...form.querySelectorAll('[data-runtime-action]')].map(e=>[e.dataset.runtimeAction,box(e)])}
  })()`)
  await mkdir(destination, {recursive:true})
  const {data} = await send('Page.captureScreenshot',{format:'png'})
  await writeFile(join(destination,mode+'.png'),Buffer.from(data,'base64'))
  await writeFile(join(destination,mode+'.json'),JSON.stringify(geometry,null,2))
  const baseline = process.env.FORM_TEST_PURCHASE_BASELINE_DIR
  if (baseline) {
    const expected = JSON.parse(await readFile(join(baseline,mode+'.json'),'utf8'))
    for (const key of ['viewport','fields','table','actions']) {
      assert.deepEqual(geometry[key],expected[key],mode+' '+key+' must retain its geometry, colors and font size')
    }
  }
 }
 await until(dates+'?.querySelector(".calendar-gregorian .year")?.textContent==="2026"','exact registered form with its Gregorian sample date')
 await capturePurchase('view')
 assert.equal(await evaluate('getComputedStyle('+dates+'.querySelector(".calendar-gregorian .year")).fontWeight'),'400')
 assert.equal(await evaluate('getComputedStyle('+dates+'.querySelector("[data-calendar-kind=gregorian] .laboratory-calendar-label")).fontWeight'),'400')
 assert.equal(await evaluate(scope+'.dataset.registeredYarnPurchasePreview'),'9631b776-5de9-4bb1-b050-5c048e95e550')
 assert.equal(await evaluate(dates+'.querySelectorAll(".laboratory-calendar-slot").length'),2)
 assert.match(await evaluate(dates+'.querySelector(".calendar-persian .year").value'),/^[۰-۹]{4}$/)
 assert.equal(await evaluate(dates+'.querySelector("[data-calendar-entry=equivalent] input")'),null)
 const create = scope + '.querySelector("[data-runtime-action=create]")'
 await until(create+' && !'+create+'.disabled','preview create action')
 await evaluate(create+'.click()')
 await until(dates+'?.querySelector("[data-calendar-entry=active] input.day:not(:disabled)")','editable date in the preview draft')
 await capturePurchase('entry')
 const swap = dates + '.querySelector(".laboratory-date-conversion")'
 const activeDay = dates + '.querySelector("[data-calendar-entry=active] input.day")'
 await evaluate(activeDay+'.focus();'+activeDay+'.select()')
 await send('Input.insertText',{text:'12'})
 assert.equal(await evaluate(activeDay+'.value'),'۱۲')
 await checkDateInk(activeDay)
 assert.equal(await evaluate('getComputedStyle('+dates+'.querySelector("[data-calendar-kind=gregorian] .laboratory-calendar-label")).fontWeight'),'400')
 assert.deepEqual(await evaluate(
  `[...(${dates}).querySelectorAll('.system-calendar-icon')].map(icon => [icon.offsetWidth,icon.offsetHeight])`),
  [[18,18],[18,18]],'both calendar indicators use the shared icon')
 const beforeSwap = await evaluate(dates+'.getBoundingClientRect().width')
 await evaluate(swap+'.click()')
 await until(dates+'?.querySelector("[data-calendar-entry=active] .calendar-gregorian input.day")===document.activeElement','Gregorian moves to the entry side and focuses day')
 await send('Input.insertText',{text:'12'})
 assert.equal(await evaluate(activeDay+'.value'),'12')
 await checkDateInk(activeDay)
 assert.equal(await evaluate(dates+'.getBoundingClientRect().width'),beforeSwap)
 assert.equal(await evaluate(scope+'.querySelector("[data-runtime-action=save]").disabled'),true)
 await press('F3','F3',114)
 assert.deepEqual(writes,[])
 await send('Page.navigate', {url:base+'/?form=commerce&legacyPurchase=1'})
 await until("document.querySelector('.commerce-page')",'legacy route can still be opened')
 assert.equal(await evaluate('Boolean('+scope+')'),false)
 console.log('PASS registered purchase preview, Gregorian/Jalali switch, live writes disabled, rollback route')
 }
} finally {
  if (browser.exitCode === null && browser.signalCode === null) {
    const exited = new Promise(resolveExit => browser.once('exit', () => resolveExit(true)))
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }))
    if (!await Promise.race([exited, pause(5000).then(() => false)])) {
      browser.kill()
      await Promise.race([exited, pause(5000)])
    }
  }
  socket?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
}



