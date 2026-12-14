import { connectChromeDevTools } from './chrome-devtools.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against the local Development frontend and API.
const base = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const output = process.env.FORM_TEST_LOGISTICS_ARTIFACTS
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

  const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002'
  const common={billId:first,supplier:'فروشنده آزمون',billNumber:'TEST-BL',purchaseKind:'خرید آزاد',loadedOn:'2026-12-10',
    netKg:35,dispatchedKg:0,receivedKg:0,remainingKg:35,resolvedKg:0}
  const rows=[{...common,id:first,containerNumber:'BOX-A',shippedOn:'2026-12-11',status:'shipped'},
    {...common,id:second,containerNumber:'BOX-B',status:'loaded'}]
  const completedRequests=[]
  const completedRows=[{...common,id:'00000000-0000-4000-8000-000000000003',containerNumber:'BOX-DONE',
    receivedKg:35,remainingKg:0,status:'received'}]
  let submitted
  await send('Fetch.enable',{patterns:[{urlPattern:'*/api/yarn-purchase-phase1/container-report/*'},{urlPattern:'*/api/navigation'}]})
  socket.addEventListener('message',async({data})=>{
    const event=JSON.parse(data)
    if(event.method!=='Fetch.requestPaused')return
    const {requestId,request}=event.params
    const path=new URL(request.url).pathname
    let response
    if(path.endsWith('/navigation'))response={nodes:[
      {id:'dashboard',parentId:null,routeId:'dashboard',icon:'dashboard',label:'',enabled:true},
      {id:'formLaboratory',parentId:null,routeId:'formLaboratory',icon:'formLaboratory',label:'',enabled:true},
      {id:'goodsOperations',parentId:null,routeId:null,icon:'inventory',label:'عملیات کالا',enabled:true},
      {id:'shipping',parentId:'goodsOperations',routeId:null,icon:'inventory',label:'حمل و ترخیص',enabled:true},
      ...['shipmentLoading','shipmentClearance','containerReport'].map(id=>({id,parentId:'shipping',routeId:id,icon:id,label:'',enabled:true}))
    ],preferences:{order:[],hidden:[],collapsed:[],pinned:[]},rowVersion:''}
    if(path.endsWith('/container-report/query')){
      const completed=new URL(request.url).searchParams.get('completed')==='true'
      completedRequests.push(completed)
      const items=completed?completedRows:rows
      response={items,total:items.length,page:1,pageSize:25}
    }
    if(path.endsWith('/documents'))response={invoices:[],attachments:[]}
    if(path.endsWith('/confirm')){
      submitted=JSON.parse(request.postData)
      response=[{id:first,containerNumber:'BOX-A',status:'registered'},{id:second,containerNumber:'BOX-B',status:'notEligible'}]
    }
    await send('Fetch.fulfillRequest',{requestId,responseCode:response?200:409,responseHeaders:[{name:'Content-Type',value:'application/json'}],
      body:Buffer.from(JSON.stringify(response??{})).toString('base64')})
  })
  await send('Page.navigate',{url:base+'/?form=containerReport'})
  const login="[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ورود سریع توسعه'))"
  await until(login,'development login')
  await evaluate(login+'.click()')
  const menu="[...document.querySelectorAll('button')].find(b=>b.textContent.includes('گزارش کانتینرها')&&!b.closest('.form-tabs'))"
  await until(menu,'container report menu')
  await evaluate(menu+'.click()')
  const grid="document.querySelector('[data-grid-id=shipment-container-report]')"
  await until(grid+"?.textContent.includes('BOX-A')",'container report')
  assert.ok(completedRequests.length>0&&completedRequests.every(value=>!value),'History must be loaded on demand')
  const history="[...document.querySelectorAll('.shipment-actions button')].find(button=>button.textContent==='سوابق تکمیل‌شده')"
  await evaluate(history+'.click()')
  await until(grid+"?.textContent.includes('BOX-DONE')",'completed shipment history')
  assert.ok(completedRequests.includes(true),'History must be a server query')
  assert.equal(await evaluate(grid+".textContent.includes('BOX-A')"),false)
  const current="[...document.querySelectorAll('.shipment-actions button')].find(button=>button.textContent==='محموله‌های جاری')"
  await evaluate(current+'.click()')
  await until(grid+"?.textContent.includes('BOX-A')",'return to current shipments')
  assert.equal(completedRequests.at(-1),false)
  const order=await evaluate("[..."+grid+".querySelectorAll('th[data-column]')].map(th=>th.dataset.column)")
  assert.deepEqual(order.slice(0,4),['supplier','containerNumber','billNumber','purchaseKind'])
  for(const label of ['دریافت PDF','چاپ سند','خروجی اکسل'])
    assert.equal(await evaluate(grid+".querySelector('button[aria-label="+JSON.stringify(label)+"]')?.disabled"),false)
  await evaluate(`(()=>{
    window.shipmentOutputs=[]
    const createURL=URL.createObjectURL.bind(URL)
    URL.createObjectURL=object=>{
      if(object instanceof Blob)void object.slice(0,8).arrayBuffer().then(buffer=>window.shipmentOutputs.push([...new Uint8Array(buffer)]))
      return createURL(object)
    }
    const append=HTMLElement.prototype.append
    HTMLElement.prototype.append=function(...nodes){
      append.apply(this,nodes)
      for(const node of nodes)if(node instanceof HTMLIFrameElement && node.title==='گزارش کانتینرها')
        node.contentWindow.print=()=>{window.shipmentPrint=node.contentDocument.body.textContent;node.remove()}
    }
  })()`)
  await evaluate(grid+".querySelector('button[aria-label=\"خروجی اکسل\"]').click()")
  await until("window.shipmentOutputs.some(bytes=>bytes[0]===80&&bytes[1]===75)",'actual workbook ZIP data')
  await until(grid+"?.querySelector('button[aria-label=\"دریافت PDF\"]')?.getAttribute('aria-busy')!=='true'",'export toolbar unlocked')
  await evaluate(grid+".querySelector('button[aria-label=\"دریافت PDF\"]').click()")
  await until("window.shipmentOutputs.some(bytes=>String.fromCharCode(...bytes).startsWith('%PDF-'))",'actual PDF data')
  await evaluate(grid+".querySelector('button[aria-label=\"چاپ سند\"]').click()")
  await until("window.shipmentPrint?.includes('BOX-A')&&window.shipmentPrint?.includes('BOX-B')",'printed report contains both rows')
  const grip=grid+".querySelector('[data-column=supplier] .base-grid-resizer')"
  const width=await evaluate(grip+".getAttribute('aria-valuenow')")
  await evaluate(grip+".focus()")
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await until(grip+".getAttribute('aria-valuenow')!=="+JSON.stringify(width),'keyboard resize')
  await evaluate(grid+".querySelector('[aria-label=BOX-A]').click()")
  await evaluate(grid+".querySelector('[aria-label=BOX-B]').click()")
  if(output)await writeFile(join(output,'containers-after.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await evaluate(grid+`.querySelector('[data-record-id="${first}"] td[data-column=containerNumber]')
    .dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:360,clientY:410,button:2}))`)
  const contextAction="[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent==='ثبت اعلام ورود')"
  await until(contextAction,'context-menu transition')
  await evaluate(contextAction+'.click()')
  await until("document.querySelectorAll('.shipment-review li').length===2",'same group selected in context menu')
  await evaluate("document.querySelector('[role=dialog] button.form-document-dialog-close').click()")
  const operation="[...document.querySelectorAll('.shipment-actions button')].find(b=>b.textContent==='ثبت اعلام ورود')"
  await evaluate(operation+'.click()')
  const confirm="[...document.querySelectorAll('[role=dialog] [data-runtime-action=save]')].find(b=>b.textContent.includes('ثبت اعلام ورود'))"
  await until(confirm,'confirmation form')
  await evaluate(confirm+'.click()')
  await until("document.querySelector('.shipment-review')?.textContent.includes('وضعیت نامجاز')",'per-row mixed result')
  assert.deepEqual(submitted.containerIds.sort(),[first,second])
  if(output)await writeFile(join(output,'containers-group-result.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  console.log('PASS container report columns, keyboard width, Excel, PDF, print and mixed transition results')
  await evaluate("document.querySelector('[role=dialog] button.form-document-dialog-close').click()")
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('آزمایشگاه فرم‌ها')&&!b.closest('.form-tabs')).click()")
  await until("document.querySelector('[data-open-form-management]')",'Laboratory management')
  await evaluate("document.querySelector('[data-open-form-management]').click()")
  for(const route of ['shipmentLoading','shipmentClearance','containerReport'])
    await until("document.querySelector('[data-catalog-route="+route+"]')",'Laboratory catalog '+route)
  await evaluate("document.querySelector('[data-open-operational-layouts]').click()")
  await until("document.querySelector('[data-operational-layouts] select')",'current menu forms')
  const selectForm=route=>evaluate(`(()=>{
    const select=document.querySelector('[data-operational-layouts] select')
    select.value=${JSON.stringify(route)}
    select.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await selectForm('shipmentLoading')
  const content="document.querySelector('[data-operational-layout-frame]')?.contentDocument"
  const newLoading="["+content+"?.querySelectorAll('.shipment-actions button')??[]].flatMap(buttons=>[...buttons]).find(b=>b.textContent==='بارگیری جدید')"
  await until(newLoading,'same loading workspace')
  await evaluate(newLoading+'.click()')
  await until(content+"?.querySelector('.shipment-loading-entry input[name=billNumber]')",'same loading editor')
  await selectForm('shipmentClearance')
  await until(content+"?.querySelector('[data-grid-id=shipment-shipped]')?.textContent.includes('LAB-BOX-1')",'same clearance workspace')
  const shipGrid=content+"?.querySelector('[data-grid-id=shipment-shipped]')"
  const selected=shipGrid+".querySelector('tbody [data-column=containerNumber] input[type=checkbox]')"
  await until(selected,'visible container checkbox in the Laboratory')
  await evaluate(selected+'.click()')
  const labArrival="[...("+content+"?.querySelectorAll('.shipment-surface footer button')??[])].find(b=>b.textContent==='ثبت اعلام ورود')"
  await until(labArrival+'?.disabled===false','same clearance stage action')
  await evaluate(labArrival+'.click()')
  const date=content+"?.querySelector('[role=dialog] [data-calendar-entry=active] .system-date-segment.day:enabled')"
  await until(date,'shared segmented date in the Laboratory')
  await evaluate(date+'.focus()')
  assert.equal(await evaluate(content+".activeElement.classList.contains('day')"),true)
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'F3',code:'F3',windowsVirtualKeyCode:114})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'F3',code:'F3',windowsVirtualKeyCode:114})
  await until(content+"?.querySelector('[data-grid-id=shipment-arrived]')?.textContent.includes('LAB-BOX-1')",'F3 changes only Laboratory data')
  await selectForm('containerReport')
  const laboratoryGrid="document.querySelector('[data-operational-layout-frame]')?.contentDocument.querySelector('[data-grid-id=shipment-container-report]')"
  await until(laboratoryGrid+"?.textContent.includes('LAB-BOX-1')",'same report component with isolated records')
  assert.deepEqual(await evaluate("[..."+laboratoryGrid+".querySelectorAll('th[data-column]')].map(th=>th.dataset.column)"),order)
  for(const label of ['دریافت PDF','چاپ سند','خروجی اکسل'])
    assert.equal(await evaluate(laboratoryGrid+".querySelector('button[aria-label="+JSON.stringify(label)+"]')?.disabled"),false)
  if(output)await writeFile(join(output,'05-container-report-laboratory.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  assert.equal(await evaluate(laboratoryGrid+"?.textContent.includes('BOX-A')"),false)
  console.log('PASS shipment menu forms are registered in Laboratory and report preview uses isolated data')
  assert.deepEqual(errors,[])
}finally{socket?.close();browser.kill();await pause(900);await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
