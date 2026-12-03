import {revealMenuExpression} from '../../frontend/tests/form-context-navigation.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'

// No new dependency. A fresh headless browser owns only this disposable profile.
const base = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER; browser checks must not silently skip')
const profile = await mkdtemp(join(tmpdir(), 'yarn-form-regression-'))
const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-crash-reporter', '--disable-breakpad', '--window-size=1900,1300', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore','ignore','pipe'] })
let socket, session, sequence = 0, navigationLoaded,expectedDialog=false
const pending = new Map(), errors = [], results = []
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
try {
  const endpoint = await new Promise((resolve, reject) => {
    let logs = ''
    const timer = setTimeout(() => reject(new Error('Chrome did not expose DevTools: ' + logs)), 15000)
    browser.once('exit', code => { clearTimeout(timer); reject(new Error('Chrome startup exited ' + code + ': ' + logs)) })
    browser.once('error', reject)
    browser.stderr.on('data', chunk => { logs += String(chunk); const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]) } })
  })
  socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once:true }); socket.addEventListener('error', reject, { once:true }) })
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    if(data.method==='Page.loadEventFired')navigationLoaded?.()
    if(data.method==='Page.javascriptDialogOpening'){const accept=expectedDialog;expectedDialog=false;if(!accept)errors.push('Unexpected browser dialog: '+data.params.message);void send('Page.handleJavaScriptDialog',{accept})}
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text)
    const call = pending.get(data.id)
    if (call) { pending.delete(data.id); data.error ? call.reject(new Error(JSON.stringify(data.error))) : call.resolve(data.result) }
  })
  const send = (method, params = {}, browserLevel = false) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 15000)
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } })
    socket.send(JSON.stringify({ id, method, params, ...(!browserLevel && session ? { sessionId:session } : {}) }))
  })
  const loadedNavigation=async(method,params={})=>{
    let timer
    const loaded=new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('New document did not finish loading: '+method)),20000);navigationLoaded=resolve})
    try{await send(method,params);await loaded}finally{clearTimeout(timer);navigationLoaded=undefined}
  }
  const navigatePage=params=>loadedNavigation('Page.navigate',params)
  const target = await send('Target.createTarget', { url:'about:blank' }, true)
  session = (await send('Target.attachToTarget', { targetId:target.targetId, flatten:true }, true)).sessionId
  await send('Runtime.enable'); await send('Page.enable')
  const evaluate = async expression => {
    const value = await send('Runtime.evaluate', { expression, returnByValue:true, awaitPromise:true }).catch(error=>{throw new Error(error.message+' '+expression.slice(0,160))})
    if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text)
    return value.result.value
  }
  const until = async (expression, label = expression) => {
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) { if (await evaluate(expression)) return; await pause(100) }
    console.error('DOM_DIAGNOSTIC', await evaluate("JSON.stringify({fields:[...document.querySelectorAll('[data-field-id]')].map(e=>[e.dataset.fieldId,e.closest('.laboratory-form-frame')!==null]),bodyStart:document.body.textContent.slice(0,600),body:document.body.textContent.slice(-2500)})"), errors)
    throw new Error('Browser assertion timed out: ' + label)
  }
  const node = (text, selector = 'button') => `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.getClientRects().length && (e.getAttribute('aria-label')===${JSON.stringify(text)} || e.textContent.trim()===${JSON.stringify(text)}))`
  const clickExpression = async (expression, button = 'left', modifiers=0) => {
    await revealMenuExpression(expression,{evaluate,send,pause})
    await until(`!!(${expression})`, expression)
    const point = await evaluate(`(async()=>{const e=${expression};e.scrollIntoView({block:'nearest',inline:'nearest'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const current=${expression};const r=current.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...point })
    await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button, modifiers, clickCount:1 })
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button, modifiers, clickCount:1 })
    await pause(100)
  }
  const click = (text, selector) => clickExpression(node(text, selector))
  const check = async (name, expression) => { assert.ok(await evaluate(expression), name); results.push(name); console.log('PASS ' + name) }

  await navigatePage({url:base+'/tests/form-designer.html'});
  const manageForms = '('+node('مدیریت فرم‌ها')+' ?? '+node('مدیریت فرم‌ها و انتخاب فرم فعال')+')';
  await until('!!'+manageForms,'Laboratory form management');
  await evaluate(manageForms+'.click()');
  await until('!!('+node('ثبت خرید نخ — دموی جدید')+')');
  await evaluate(node('ثبت خرید نخ — دموی جدید')+'.click()');
  const openPurchase = node('بازکردن','[data-design-id="form.new.yarn-purchase-demo-20261115-9f36c2"] button');
  await until('!!('+openPurchase+')','the purchase design was saved');
  await evaluate('('+openPurchase+').click()');
  const purchasePair = "document.querySelector('.form-composition-split:has(>[data-document-section-id=\"demo.items\"])')";
  await until('!!('+purchasePair+')','the actual invoice editor, splitter and invoice items are mounted');
  const purchaseMeasure = () => evaluate(`(()=>{const pair=${purchasePair},[editor,handle,grid]=pair.children,r=e=>e.getBoundingClientRect();return {editor:r(editor).height,grid:r(grid).height,total:r(pair).height,grip:{x:r(handle).x+r(handle).width/2,y:r(handle).y+r(handle).height/2},hit:handle.contains(document.elementFromPoint(r(handle).x+r(handle).width/2,r(handle).y+r(handle).height/2)),rows:grid.querySelectorAll('tbody tr').length}})()`);
  const dragPurchase = async (dy) => {
    await evaluate(purchasePair+".querySelector('.base-form-splitter').scrollIntoView({block:'nearest'})");
    const {grip,hit}=await purchaseMeasure();assert.ok(hit,'invoice divider is visibly interactive');
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...grip,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:grip.x,y:grip.y+dy,button:'left',buttons:1});
    const live=await purchaseMeasure();
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:grip.x,y:grip.y+dy,button:'left',clickCount:1});
    return live;
  };
  await evaluate(`window.invoiceTable=(${purchasePair}).querySelector('table');true`);
  const invoiceBefore=await purchaseMeasure();
  assert.ok(invoiceBefore.rows>0);
  const invoiceGrown=await dragPurchase(42);
  assert.ok(invoiceGrown.editor>=invoiceBefore.editor+25 && invoiceGrown.grid<=invoiceBefore.grid-25,'downward drag grows the fields and reduces the table live');
  const invoiceRestored=await dragPurchase(-42);
  assert.ok(Math.abs(invoiceRestored.editor-invoiceBefore.editor)<1,'upward drag restores the original editor height');
  assert.ok(Math.abs(invoiceRestored.total-invoiceBefore.total)<1,'the pair keeps the same external height');
  await check('purchase invoice splitter resizes both panes without remounting the table',`window.invoiceTable===(${purchasePair}).querySelector('table')`);
  await evaluate("document.querySelector('.laboratory-operational-preview-toggle').click()");
  await until("!!document.querySelector('[data-operational-preview]')",'purchase design enters visual preview');
  const previewInvoice=await purchaseMeasure();
  const previewGrown=await dragPurchase(25);
  assert.ok(previewGrown.editor>=previewInvoice.editor+20 && previewGrown.grid<=previewInvoice.grid-20,'the purchase splitter also resizes in visual preview');
  await check('purchase preview keeps the same invoice table and rows',`window.invoiceTable===(${purchasePair}).querySelector('table') && (${purchasePair}).querySelectorAll('tbody tr').length===${invoiceBefore.rows}`);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:results.length,results}));
} catch(error){console.error(error);process.exitCode=1} finally {socket?.close();browser.kill();await new Promise(resolve=>browser.exitCode!==null?resolve():browser.once('exit',resolve));assert.equal(dirname(resolve(profile)),resolve(tmpdir()),'cleanup stays in its temporary directory');await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
