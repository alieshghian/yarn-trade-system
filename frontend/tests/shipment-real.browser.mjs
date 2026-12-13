import { connectChromeDevTools } from './chrome-devtools.mjs'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against the local Development frontend and API.
const fixedPorts = process.env.YARN_LOGISTICS_FIXED_PORTS === '1'
const frontendPort = 5175
const base = 'http://127.0.0.1:' + frontendPort
const api=new URL(process.env.YARN_LOGISTICS_API)
assert.equal(api.protocol,'http:')
assert.equal(api.hostname,'127.0.0.1')
assert.ok(fixedPorts ? api.port === '5225' : api.port && !['5224','5225'].includes(api.port))
const database=await fetch(api.origin+'/health/shipping-test-db')
assert.equal(await database.json(),process.env.YARN_LOGISTICS_DB_PROOF,'Only the current disposable test catalog may receive writes')
process.env.VITE_API_PROXY_TARGET=api.origin
if (fixedPorts) process.env.VITE_GLOBAL_TRADE_TEST_SITE='1'
delete process.env.VITE_RESTORED_PREVIEW
const server=await createServer({define:{'import.meta.env.VITE_APPROVED_OPERATIONAL_FIXTURE':JSON.stringify('1')},
  server:{host:'127.0.0.1',port:frontendPort,strictPort:true}})
await server.listen()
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
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable')
  const mutations = []
  socket.addEventListener('message', ({data}) => {
    const event = JSON.parse(data)
    const request = event.params?.request
    if (event.method !== 'Network.requestWillBeSent' || request?.method !== 'POST' || !request.postData) return
    const {pathname} = new URL(request.url)
    if (/\/domestic-receipts\/[^/]+\/change$/.test(pathname))
      mutations.push({path:pathname,body:JSON.parse(request.postData)})
  })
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
    throw new Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(-2400)'))
  }

  await send('Page.navigate',{url:base})
  const dialog='Array.from(document.querySelectorAll("[role=dialog]")).at(-1)'
  const button=(label,scope='document')=>'[...('+scope+')?.querySelectorAll("button")??[]].find(b=>b.getClientRects().length&&b.textContent.trim()==='+JSON.stringify(label)+')'
  const click=async(expression,label=expression)=>{
    await until(expression+'?.disabled===false',label)
    await evaluate(expression+'.click()')
  }
  const close=()=>click('('+dialog+')?.querySelector(".form-document-dialog-close")')
  const key=async(key,code=key,number=key==='F3'?114:13)=>{
    await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:number})
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:number})
  }
  const capture=async name=>{
    if(output)await writeFile(join(output,name+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  }
  await click('document.querySelector(".development-login button")','Development login')
  const route=async(label,id)=>{
    await click('[...document.querySelectorAll(".sidebar button")].find(b=>b.textContent.includes('+JSON.stringify(label)+'))','menu '+label)
    await until('document.querySelector(".form-tabs [data-workspace-route='+id+'][aria-current=page]")','active tab '+label)
  }
  const row=(grid,text)=>'[...document.querySelectorAll("[data-grid-id='+grid+'] tr[data-record-id]")].find(r=>r.getClientRects().length&&r.textContent.includes('+JSON.stringify(text)+'))'
  const chooseRow=async(grid,text)=>{
    const match=row(grid,text)
    await until(match,'row '+text)
    await evaluate(match+'?.querySelector("td").click()')
  }
  const setInputs=values=>evaluate(`(()=>{
    const form=Array.from(document.querySelectorAll('[role=dialog]')).at(-1).querySelector('form')
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    for(const [selector,value] of Object.entries(${JSON.stringify(values)})) {
      const input=form.querySelector(selector)
      if(!input)throw Error('Missing input '+selector)
      setter.call(input,value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }
  })()`)
  const pick=async(field,option,term)=>{
    const input='('+dialog+')?.querySelector("[data-field='+field+']")'
    await until(input,'lookup '+field)
    await evaluate(input+'.focus()')
    await send('Input.insertText',{text:term})
    const cell='[...document.querySelectorAll("[role=option]")].find(e=>e.textContent.includes('+JSON.stringify(option)+'))'
    await until(cell,'lookup option '+option)
    await evaluate(cell+'.click()')
  }
  await route('بارگیری و حمل','shipmentLoading')
  let loaded=row('shipment-loaded','SHIP-BOX-E2E')
  await until(loaded,'loaded container')
  await evaluate(loaded+'?.querySelector("[data-column=containerNumber] input").click()')
  await click(button('ثبت تاریخ حمل'))
  await until('('+dialog+')?.querySelector(".system-date-segment.day")','dispatch date')
  await evaluate('('+dialog+')?.querySelector(".system-date-segment.day").focus()')
  await key('F3')
  await until(row('shipment-shipped','SHIP-BOX-E2E'),'dispatched container')
  await capture('01-shipping-real')

  await route('ورود کالا و ترخیص','shipmentClearance')
  let shipped=row('shipment-shipped','SHIP-BOX-E2E')
  await until(shipped,'clearance shipped container')
  await evaluate(shipped+'?.querySelector("[data-column=containerNumber] input").click()')
  await click(button('ثبت اعلام ورود'))
  await until('('+dialog+')?.querySelector(".system-date-segment.day")','arrival date')
  await evaluate('('+dialog+')?.querySelector(".system-date-segment.day").focus()')
  await key('F3')
  let arrived=row('shipment-arrived','SHIP-BOX-E2E')
  await until(arrived,'arrived container')
  await evaluate(arrived+'?.querySelector("[data-column=containerNumber] input").click()')
  await click(button('ثبت ترخیص'))
  await until('('+dialog+')?.querySelector(".system-date-segment.day")','clearance date')
  await evaluate('('+dialog+')?.querySelector(".system-date-segment.day").focus()')
  await key('F3')
  await until(row('shipment-cleared','SHIP-BOX-E2E'),'cleared container')
  await capture('02-clearance-real')
  await click(button('ارسال داخلی',row('shipment-cleared','SHIP-BOX-E2E')))
  await click(button('بارنامهٔ داخلی جدید',dialog))
  await pick('shipment-domestic-warehouse','انبار آزمایش حمل','انبار آزمایش حمل')
  await until('('+dialog+')?.querySelector(".shipment-lines tbody tr")','allocated cargo')
  await setInputs({'[name=waybill]':'LOCAL-E2E','[aria-label="وزن خالص"]':'30','[aria-label="وزن ناخالص"]':'31','[aria-label="تعداد بسته"]':'1'})
  await evaluate('('+dialog+')?.querySelector("[name=waybill]").focus()')
  await key('F3')
  await chooseRow('shipment-domestic-waybills','LOCAL-E2E')
  await click(button('ثبت رسید بارنامه',dialog))
  await until('('+dialog+')?.querySelector(".shipment-lines tbody tr")','receipt form')
  await setInputs({'[aria-label="وزن خالص"]':'28','[aria-label="وزن ناخالص"]':'29','[aria-label="تعداد بسته"]':'1',
    '[aria-label="کسری خالص قطعی"]':'2','[aria-label="کسری ناخالص قطعی"]':'2','[aria-label="علت مغایرت"]':'کسری آزمون'})
  await evaluate('('+dialog+')?.querySelector(\'[aria-label="وزن خالص"]\').focus()')
  await key('Enter')
  assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),'وزن ناخالص')
  await key('F3')
  await until("("+row('shipment-domestic-waybills','LOCAL-E2E')+")?.querySelector('[data-column=receivedKg]')?.textContent.includes('28')",'received quantity refreshed')
  await chooseRow('shipment-domestic-waybills','LOCAL-E2E')
  const request=async(path,body)=>evaluate(`(async()=>{
    const response=await fetch(${JSON.stringify(path)},{
      method:${JSON.stringify(body===undefined?'GET':'POST')},
      headers:{Authorization:'Bearer '+sessionStorage.getItem('accessToken'),'Content-Type':'application/json'},
      body:${JSON.stringify(body===undefined?undefined:JSON.stringify(body))}
    })
    return {status:response.status,body:await response.json()}
  })()`)
  const history=()=>click(button('سابقهٔ رسید و مغایرت',dialog))
  await history()
  await chooseRow('shipment-receipt-history','ثبت‌شده')
  const originalId=await evaluate(row('shipment-receipt-history','ثبت‌شده')+'.dataset.recordId')
  const originalPath='/api/yarn-purchase-phase1/domestic-receipts/'+originalId
  const original=await request(originalPath+'/lines')
  assert.equal(original.status,200)
  assert.equal(original.body[0].netKg,28)
  const invalid=await request(originalPath+'/change',{id:crypto.randomUUID(),reason:'آزمون برگشت تراکنش',
    replacement:{id:crypto.randomUUID(),date:new Date().toISOString().slice(0,10),
      lines:original.body.map(line=>({...line,netKg:900,grossKg:901}))}})
  assert.equal(invalid.status,409)
  await click(button('اصلاح رسید',dialog))
  await until('('+dialog+')?.querySelector(\'[aria-label="وزن خالص"]\')?.value==="28"','original receipt populated')
  await setInputs({'[name=changeReason]':'اصلاح آزمون','[aria-label="وزن خالص"]':'27','[aria-label="وزن ناخالص"]':'28',
    '[aria-label="کسری خالص قطعی"]':'3','[aria-label="کسری ناخالص قطعی"]':'3'})
  await evaluate('('+dialog+')?.querySelector("[name=changeReason]").focus()')
  await key('F3')
  await chooseRow('shipment-domestic-waybills','LOCAL-E2E')
  await history()
  await chooseRow('shipment-receipt-history','ثبت‌شده')
  await click(button('برگشت رسید',dialog))
  await setInputs({'[name=reason]':'برگشت آزمون'})
  await evaluate('('+dialog+')?.querySelector("[name=reason]").focus()')
  await key('F3')
  await until(row('shipment-receipt-history','برگشت‌شده'),'receipt reversed')
  const lastChange=mutations.at(-1)
  assert.equal(lastChange.body.reason,'برگشت آزمون')
  assert.equal((await request(lastChange.path,lastChange.body)).status,200)
  assert.equal((await request(lastChange.path,{...lastChange.body,id:crypto.randomUUID()})).status,409)
  for(const label of ['ثبت مشاهدهٔ اضافه','ثبت مشاهدهٔ آسیب']){
    await click(button(label,dialog))
    await pick('domestic-observation-line','نخ آزمون حمل','نخ آزمون حمل')
    await setInputs({'[name=net]':'1','[name=gross]':'1','[name=reason]':label+' آزمون'})
    await evaluate('('+dialog+')?.querySelector("[name=reason]").focus()')
    await key('F3')
    await until(row('shipment-receipt-observations',label),'observation recorded')
  }
  await capture('03-receipt-history-real')
  await close();await close()
  await route('گزارش کانتینرها','containerReport')
  const reported=row('shipment-container-report','SHIP-BOX-E2E')
  await until(reported,'container summary')
  const values=await evaluate('[...'+reported+'.querySelectorAll("td")].map(td=>td.textContent.trim())')
  assert.ok(values.includes('SHIP-BILL-E2E'))
  assert.ok(values.includes('ارسال داخلی'))
  await capture('04-container-report-real')
  assert.deepEqual(errors,[])
  console.log('PASS live browser, HTTP and isolated SQL shipping receipt sequence')

}finally{socket?.close();browser.kill();await server.close();await pause(900);await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})}


