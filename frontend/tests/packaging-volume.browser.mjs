import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

// Run against `npm run preview`; the browser profile and workspace are disposable.
const base = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER')
const temporaryRoot = resolve(tmpdir())
const profile = resolve(await mkdtemp(join(temporaryRoot, 'yarn-focus-test-')))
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
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async (expression, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) { if (await evaluate("Boolean("+expression+")")) return; await pause(100) }
    throw new Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(0,1500)'))
  }





 await send('Page.navigate',{url:base+'/tests/packaging-volume.html'});await until("document.querySelector('[data-packaging-volume] .number-add-button')",'shared packaging list');
 const click=expr=>evaluate(expr+'.click()');
 const fill=async(label,value,index=0)=>evaluate("(()=>{const e=[...document.querySelectorAll('input[aria-label='+"+JSON.stringify(JSON.stringify(label))+"+']')]["+index+"];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(value)+");e.dispatchEvent(new Event('input',{bubbles:true}))})()");
 assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-packaging-volume] .person-number-control textarea')).backgroundColor"),await evaluate("getComputedStyle(document.querySelector('[data-title-standard] .person-number-control textarea')).backgroundColor"));
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");await until("document.querySelectorAll('.new-number-row .number-pair-inputs input').length===2",'two shared entry slots');assert.equal(await evaluate("document.querySelectorAll('.form-document-dialog').length"),0);
 const pairGeometry=await evaluate("(()=>{const inputs=[...document.querySelectorAll('.new-number-row .number-pair-inputs input')];return inputs.map(e=>{const r=e.getBoundingClientRect();return{width:r.width,x:r.left+r.width/2,y:r.top+r.height/2,hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===e}})})()");assert.ok(pairGeometry.every(r=>r.width>=55&&r.hit),'both paired inputs must be usable at a narrow 220px host');
 const compact=await evaluate("document.querySelector('[data-component-popup]').getBoundingClientRect().width");assert.ok(compact<300,'compact paired popup follows 220px field instead of the old fixed 420px minimum');assert.ok(pairGeometry[0].width<175,'packaging name uses less than half its previous 350px width');
 await evaluate("document.querySelector('[data-packaging-volume]').parentElement.style.width='320px'");await until("document.querySelector('[data-component-popup]').getBoundingClientRect().width>350",'popup grows with main field');await evaluate("document.querySelector('[data-packaging-volume]').parentElement.style.width='220px'");await until("document.querySelector('[data-component-popup]').getBoundingClientRect().width<300",'popup shrinks with main field');
 for (const [index, value] of [[0, 'پالت'], [1, '1.5']]) {
   const input = `document.querySelectorAll('.new-number-row .number-pair-inputs input')[${index}]`
   await until(`(()=>{const e=${input};const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e})()`, 'paired input hit target after resize')
   const point = await evaluate(`(()=>{const r=${input}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
   await send('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1})
   await send('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1})
   await until(`document.activeElement===${input}`, 'physical click focuses the intended packaging input')
   await send('Input.insertText', {text:value})
   assert.equal(await evaluate(`${input}.value`), value, 'physical keyboard input reaches its own packaging field')
 }
 assert.equal(await evaluate("document.querySelector('.number-pair-inputs input').value"),'پالت','real pointer and keyboard type in packaging input');
 const initialPopup=await evaluate("(()=>{const r=document.querySelector('[data-component-popup]').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()");
 const grip=await evaluate("(()=>{const r=document.querySelector('[data-popup-resize=left]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
 await send('Input.dispatchMouseEvent',{type:'mousePressed',...grip,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:grip.x-140,y:grip.y+100,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:grip.x-140,y:grip.y+100,button:'left',clickCount:1});
 await until("document.querySelector('[data-component-popup]').getBoundingClientRect().width>="+(initialPopup.width+130),'popup resize');
 const resizedWidth=await evaluate("document.querySelector('[data-component-popup]').getBoundingClientRect().width");
 await click("document.querySelector('.new-number-row .number-row-add')");await pause(70);await fill('نوع بسته‌بندی','کارتن',1);await fill('CBM هر تن','2',1);await click("document.querySelectorAll('.new-number-row .person-primary')[1]");
 const color=await evaluate("getComputedStyle(document.querySelector('.number-confirm')).backgroundColor");const buttonBox=await evaluate("(()=>{const r=document.querySelector('.number-confirm').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");await send('Input.dispatchMouseEvent',{type:'mouseMoved',...buttonBox});assert.equal(await evaluate("getComputedStyle(document.querySelector('.number-confirm')).backgroundColor"),color);
 await evaluate("window.rejectPackaging=true");await click("document.querySelector('.number-confirm')");await until("document.querySelector('[data-component-popup] [role=alert]')",'failed commit preserved');assert.equal(await evaluate("document.querySelectorAll('.new-number-row').length"),2);
 await evaluate("window.rejectPackaging=false");await send('Input.dispatchKeyEvent',{type:'keyDown',key:'F3',code:'F3',windowsVirtualKeyCode:114});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'F3',code:'F3',windowsVirtualKeyCode:114});await until("!document.querySelector('[data-component-popup]')",'shared F3 save');
 const records=await evaluate("JSON.parse(document.querySelector('[data-records]').textContent)");assert.equal(records.a.length,2);assert.equal(records.a[0].cbmPerTon,1.5);assert.equal(records.a[1].isDefault,true);assert.ok(await evaluate("document.querySelector('[data-packaging-volume] textarea').value.includes('کارتن')"));
 const fieldBefore=await evaluate("(()=>{const r=document.querySelector('[data-packaging-volume]').getBoundingClientRect();return {width:r.width,height:r.height}})()");assert.equal(await evaluate("document.querySelector('[data-packaging-volume] textarea').value"),'کارتن — 2');assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-packaging-volume] textarea')).whiteSpace"),'nowrap');
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");await until("document.querySelector('.new-number-row')",'edit saved coefficient');await fill('CBM هر تن','0',1);await click("document.querySelector('.number-confirm')");await until("document.querySelector('[role=alert]')?.textContent.includes('صفر')",'invalid coefficient rejected');await fill('CBM هر تن','۲٫۷۴',1);await send('Input.dispatchKeyEvent',{type:'keyDown',key:'F3',code:'F3',windowsVirtualKeyCode:114});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'F3',code:'F3',windowsVirtualKeyCode:114});await until("!document.querySelector('[data-component-popup]')",'corrected existing coefficient saved');assert.equal(await evaluate("document.querySelector('[data-packaging-volume] textarea').value"),'کارتن — 2.74');assert.deepEqual(await evaluate("(()=>{const r=document.querySelector('[data-packaging-volume]').getBoundingClientRect();return {width:r.width,height:r.height}})()"),fieldBefore,'selected details never grow field geometry');
 await click("document.querySelector('[data-master]')");await click("document.querySelector('[data-role]')");assert.equal(await evaluate("document.querySelector('[data-packaging-volume] textarea').value"),'');await click("document.querySelector('[data-packaging-volume] .number-chevron')");await until("document.querySelector('datalist')?.children.length===2",'shared reference suggestions');assert.ok(Math.abs(await evaluate("document.querySelector('[data-component-popup]').getBoundingClientRect().width")-resizedWidth)<2,'user popup size survives close and reopen on another product');await fill('نوع بسته‌بندی','پالت');await fill('CBM هر تن','3');await click("document.querySelector('.number-confirm')");await until("!document.querySelector('[data-component-popup]')",'second product saved');assert.equal(await evaluate("document.querySelectorAll('[data-packaging-volume] .number-add-button').length"),0,'ordinary user enters coefficients without permission to create reference types');const second=await evaluate("JSON.parse(document.querySelector('[data-records]').textContent)");assert.equal(second.b[0].packagingId,second.a[0].packagingId);assert.equal(second.b[0].cbmPerTon,3);await click("document.querySelector('[data-packaging-volume] .number-chevron')");await until("document.querySelectorAll('.new-number-row').length===2",'ordinary coefficient edit');await fill('CBM هر تن','4');await click("document.querySelector('.number-confirm')");await until("!document.querySelector('[data-component-popup]')",'ordinary user saves coefficient while default permission remains admin-only');const changed=await evaluate("JSON.parse(document.querySelector('[data-records]').textContent)");assert.equal(changed.b[0].id,second.b[0].id);assert.equal(changed.b[0].cbmPerTon,4);assert.equal(changed.b[0].isDefault,true);
 await click("document.querySelector('[data-role]')");await click("document.querySelector('[data-packaging-volume] .number-add-button')");await until("document.querySelectorAll('.new-number-row').length===2",'fixed reference entries');assert.ok(await evaluate("[...document.querySelectorAll('.number-pair-inputs input:first-child')].every(e=>e.readOnly)"));assert.equal(await evaluate("document.querySelectorAll('.new-number-row .number-row-remove').length"),0);await click("document.querySelector('.number-actions>.number-row-add')");await fill('نوع بسته‌بندی',' پالت ',2);await fill('CBM هر تن','4',2);await click("document.querySelector('.number-confirm')");assert.ok(await evaluate("!!document.querySelector('[data-component-popup]')"));await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await until("!document.querySelector('[data-component-popup]')",'shared Escape');assert.equal((await evaluate("JSON.parse(document.querySelector('[data-records]').textContent)")).b.length,1);
 await send('Page.navigate',{url:base+'/tests/form-designer.html?packagingRuntime'});await until("document.querySelector('[data-managed-form-id]')",'actual form');await click("[...document.querySelectorAll('button')].find(b=>b.textContent==='ورود اطلاعات آزمایشی')");await click("document.querySelector('[data-runtime-action=create]')");await until("document.querySelector('[data-runtime-mode]')?.dataset.runtimeMode==='create'",'parent create');await fill('نام','نخ نمونه');await click("document.querySelector('[data-packaging-volume] .number-add-button')");await until("document.querySelector('.new-number-row .number-pair-inputs')",'shared popup inside actual form');await fill('نوع بسته‌بندی','پالت');await fill('CBM هر تن','1.5');await fill('نوع بسته‌بندی','کارتن',1);await fill('CBM هر تن','2.74',1);await click("document.querySelector('.number-confirm')");await until("!document.querySelector('[data-component-popup]')",'stage actual details');await click("document.querySelector('[data-runtime-action=save]')");await until("document.querySelector('[data-runtime-mode]')?.dataset.runtimeMode==='view'",'parent saved');assert.equal(await evaluate("document.querySelectorAll('tbody tr[data-row-index]').length"),1);await click("document.querySelector('[data-packaging-volume] .number-chevron')");await until("document.querySelectorAll('[data-component-popup] .person-number-row').length===2",'persisted packaging rows');assert.equal(await evaluate("document.querySelectorAll('[data-component-popup] .number-confirm').length"),0);
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html'});await until("document.querySelector('[data-packaging-volume] .number-add-button')",'reload fixture');await click("document.querySelector('[data-packaging-volume] .number-add-button')");await until("document.querySelector('[data-component-popup]')",'reloaded popup');assert.ok(Math.abs(await evaluate("document.querySelector('[data-component-popup]').getBoundingClientRect().width")-resizedWidth)<2,'user popup size persists after reload');
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html?referenceLoad'});
 await until("document.querySelector('[data-packaging-volume] .number-add-button')",'reference weight fixture');
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");
 await until("document.querySelectorAll('.new-number-row').length===3",'three standard packaging rows available');
 const weights="document.querySelectorAll('.number-pair-inputs input:nth-child(2)')";
 const names="document.querySelectorAll('.number-pair-inputs input:first-child')";
 const column=(id,row=0)=>`document.querySelectorAll('[data-load-column="${id}"]')[${row}]`;
 assert.deepEqual(await evaluate(`Array.from(${names},input=>input.value)`),['گونی','کارتن','پالت']);
 assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.number-column-labels bdi'),label=>label.textContent)"),['Packaging','40HQ','TRUCK','40GP','20GP']);
 assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.number-column-labels small'),label=>label.textContent)"),['68 CBM / 27 t','80 CBM / 22 t','60 CBM / 27 t','30 CBM / 27 t']);
 assert.ok(await evaluate("(()=>{const labels=[...document.querySelectorAll('.number-column-labels bdi')];return labels.every(label=>Math.abs(label.getBoundingClientRect().top-labels[0].getBoundingClientRect().top)<1)&&labels.slice(1).every(label=>{const unit=label.nextElementSibling;return label.getBoundingClientRect().bottom<unit.getBoundingClientRect().top&&unit.getBoundingClientRect().width<=label.parentElement.getBoundingClientRect().width+1&&parseFloat(getComputedStyle(unit).fontSize)<parseFloat(getComputedStyle(label).fontSize)})})()"),'English titles align and smaller volume and weight captions fit underneath');
 const bounds=await evaluate(`(()=>{const cells=[${names}[0],${weights}[0],${column('TRUCK')},${column('40GP')},${column('20GP')}].map(e=>e.getBoundingClientRect().toJSON());const list=document.querySelector('.columnar-entry-list .number-list-items').getBoundingClientRect();return {cells,list:list.toJSON(),lastBottom:${weights}[2].getBoundingClientRect().bottom}})()`);
 assert.ok(bounds.cells.every((r,i)=>Math.abs(r.y-bounds.cells[0].y)<1&&(!i||r.right<=bounds.cells[i-1].left)&&r.left>=bounds.list.left)&&bounds.lastBottom<=bounds.list.bottom,`right-to-left cells and all three rows are visible: ${JSON.stringify(bounds)}`);
 const press=async(key,windowsVirtualKeyCode)=>{
   await send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode});
   await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode});
 };
 const enterTo=async(control)=>{await press('Enter',13);await until(`document.activeElement===${control}`,'Enter moves to '+control)};
 const fullySelected=control=>evaluate(`(()=>{const input=${control};return !!input.value&&input.selectionStart===0&&input.selectionEnd===input.value.length})()`);
 await until(`document.activeElement===${weights}[0]`,'popup starts on first High Cube weight');
 assert.equal(await fullySelected(`${weights}[0]`),true);
 await evaluate(`${names}[0].click()`);
 assert.ok(await evaluate(`document.activeElement===${weights}[0]`),'clicking a fixed packaging choice focuses its weight');
 assert.deepEqual(await evaluate(`Array.from(${weights},input=>input.value)`),['27','27','27']);
 assert.equal(await evaluate(`${column('TRUCK')}.value`),'22');
 assert.equal(await evaluate(`${column('40GP')}.value`),'24');
 assert.equal(await evaluate(`${column('20GP')}.value`),'12');
 assert.equal(await evaluate(`${column('40GP')}.hasAttribute('data-suggested')`),true);
 const expectHoverVolume = async (selector, volume) => {
   const point = await evaluate(`(() => {
     const cell = ${selector};
     const r = cell.getBoundingClientRect();
     const y = r.y + r.height / 2;
     return [.5,.25,.75].map(part => ({x:r.x+r.width*part,y})).find(p => document.elementFromPoint(p.x,p.y) === cell);
   })()`);
   assert.ok(point,'the weight cell has a visible pointer target');
   await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
   await evaluate(`window.packagingHoverTitle = null; window.addEventListener('mousemove',event => {
     if(event.target === ${selector}) window.packagingHoverTitle = event.target.title
   },{capture:true,once:true})`);
   await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
   await until('window.packagingHoverTitle !== null','pointer reaches the vehicle weight');
   const expected = volume.toLocaleString('fa',{minimumFractionDigits:3,maximumFractionDigits:3})+' CBM';
   assert.equal(await evaluate('window.packagingHoverTitle'),expected);
 };
 await expectHoverVolume(`${weights}[0]`,68);
 await expectHoverVolume(column('TRUCK'),55.407);
 await expectHoverVolume(column('40GP'),60.444);
 await expectHoverVolume(column('20GP'),30.222);
 await evaluate(`${column('TRUCK')}.focus()`);
 await send('Input.insertText',{text:'۲۲۰۰۰'});
 await until(`${column('TRUCK')}.getAttribute('aria-invalid')==='true'`,'kilograms are invalid in truck input');
 await expectHoverVolume(column('40GP'),60.444);
 await press('F3',114);
 await until("document.querySelector('[data-component-popup] [role=alert]')?.textContent.includes('۲۲ تن')",'truck above the cap cannot be saved');
 await evaluate(`${column('TRUCK')}.focus()`);
 await evaluate(`${column('TRUCK')}.select()`);
 await send('Input.insertText',{text:'۲۲'});
 await evaluate(`${weights}[0].focus();${weights}[0].select()`);
 await send('Input.insertText',{text:'۲۷۰۰۰'});
 await until(`${weights}[0].getAttribute('aria-invalid')==='true'&&${column('40GP')}.value===''&&${column('20GP')}.value===''`,'kilograms in High Cube never produce proposals');
 await press('F3',114);
 await until("document.querySelector('[data-component-popup] [role=alert]')?.textContent.includes('به تن')",'kilograms cannot be saved');
 await evaluate(`${weights}[0].select()`);
 await send('Input.insertText',{text:'۲۵'});
 await until(`${column('40GP')}.value==='22'&&${column('20GP')}.value==='11'`,'ton entries compute from fixed capacities');
 await until(`${column('TRUCK')}.title.includes('۵۹٫۸۴۰ CBM')`,'truck occupied volume displays three decimals');
 await evaluate(`${column('20GP')}.focus()`);
 assert.equal(await evaluate(`${weights}[0].value`),'۲۵');
 assert.equal(await evaluate(`${column('20GP')}.selectionEnd-${column('20GP')}.selectionStart`),2);
 await send('Input.insertText',{text:'10.5'});
 await until(`${column('20GP')}.getAttribute('aria-invalid')==='true'`,'fractional weight cannot be saved as an override');
 await evaluate(`${column('20GP')}.select()`);
 await send('Input.insertText',{text:'10'});
 await evaluate(`${weights}[0].focus()`);
 await enterTo(column('TRUCK'));
 assert.equal(await fullySelected(column('TRUCK')),true);
 await enterTo(`${weights}[1]`);
 assert.equal(await fullySelected(`${weights}[1]`),true);
 await send('Input.insertText',{text:'19'});
 await until(`${column('20GP',1)}.value==='8'`,'small fractional proposal rounds down');
 await enterTo(column('TRUCK',1));
 await enterTo(`${weights}[2]`);
 await send('Input.insertText',{text:'21'});
 await expectHoverVolume(`${weights}[2]`,68);
 await expectHoverVolume(column('40GP',2),61.524);
 await expectHoverVolume(column('20GP',2),29.143);
 await enterTo(column('TRUCK',2));
 await enterTo(`${names}[3]`);
 assert.equal(await evaluate(`${names}[3].readOnly`),false);
 await send('Input.insertText',{text:'بسته ویژه'});
 await until(`${weights}[3].value==='27'&&${column('TRUCK',3)}.value==='22'`,'new packaging type receives both defaults');
 await press('Enter',13);
 await until(`document.activeElement===${weights}[3]`,'Enter moves from packaging name to weight');
 await send('Input.insertText',{text:'24'});
 await press('F3',114);
 await until("!document.querySelector('[data-component-popup]')",'reference save');
 const saved=await evaluate("JSON.parse(document.querySelector('[data-records]').textContent).a");
 assert.deepEqual(saved.map(({loadReference,cbmPerTon})=>[loadReference.grossTons40Hq,cbmPerTon]),[[25,2.72],[19,3.579],[21,3.238],[24,2.833]]);
 assert.equal(saved[0].loadReference.referenceCbm40Hq,68);
 assert.equal(saved[0].loadReference.grossTonsOverrides.TRUCK,22);
 assert.equal(saved[0].loadReference.grossTonsOverrides['20GP'],10);
 assert.equal(saved[0].loadReference.grossTonsOverrides['40GP'],undefined);
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");
 await until(`${weights}[1]?.value==='19'`, 'reference weights repopulate on reopen');
 assert.equal(await evaluate(`${weights}[0].value`),'25');
 assert.equal(await evaluate(`${column('TRUCK')}.value`),'22');
 assert.equal(await evaluate("document.querySelectorAll('[data-load-column=CBM]').length"),0);
 assert.equal(await evaluate(`${column('20GP')}.value`),'10');
 const mainField="document.querySelector('[data-packaging-volume] textarea')";
 assert.equal(await evaluate(`${mainField}.value`),'گونی: 2.720');
 await click("document.querySelectorAll('.new-number-row .person-primary')[1]");
 await evaluate(`${weights}[1].focus()`);
 await send('Input.insertText',{text:'20'});
 await press('F3',114);
 await until(`${mainField}.value==='کارتن: 3.400'`,'main field displays recalculated coefficient of the new default');
 await click("document.querySelector('[data-view]')");
 await click("document.querySelector('[data-packaging-volume] .number-chevron')");
 await until("document.querySelectorAll('.number-read-only-summary li').length===4",'all saved packaging rows in view');
 const alignedSummary = `(() => {
   const field = document.querySelector('[data-packaging-volume] .person-number-control').getBoundingClientRect()
   const popup = document.querySelector('[data-component-popup]').getBoundingClientRect()
   return Math.abs(field.right - popup.right) < .1 && Math.abs(field.width - popup.width) < .1
 })()`;
 await until(alignedSummary,'saved editor dimensions do not affect the read-only popup width');
 await evaluate("document.querySelector('[data-packaging-volume]').parentElement.style.width='170px'");
 await until(alignedSummary,'read-only popup follows a live change to the field width');
 await evaluate("document.querySelector('[data-packaging-volume]').parentElement.style.width='220px'");
 await until(alignedSummary,'read-only popup follows the restored field width');
 assert.deepEqual(await evaluate("[...document.querySelectorAll('.number-read-only-summary li')].map(row=>row.textContent)"),['گونی: 2.720','کارتن: 3.400','پالت: 3.238','بسته ویژه: 2.833']);
 assert.equal(await evaluate("document.querySelectorAll('[data-component-popup] :is(input,textarea,button,[data-load-column],.number-column-labels)').length"),0,'view contains only the saved summary');
 await click("document.querySelector('.number-read-only-summary li')");
 await press('F3',114);
 assert.equal(await evaluate("!!document.querySelector('.number-read-only-summary')"),true,'view cannot select or save a row');
 await press('Escape',27);
 await until("!document.querySelector('[data-component-popup]')",'Escape closes the summary');
 assert.equal(await evaluate(`${mainField}.value`),'کارتن: 3.400');
 await click("document.querySelector('[data-master]')");
 await click("document.querySelector('[data-packaging-volume] .number-chevron')");
 await until("document.querySelector('.number-read-only-summary')?.textContent.includes('هیچ مقداری ثبت نشده')",'empty master has no invented coefficients');
 await send('Input.dispatchMouseEvent',{type:'mousePressed',x:4,y:4,button:'left',clickCount:1});
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:4,y:4,button:'left',clickCount:1});
 await until("!document.querySelector('[data-component-popup]')",'outside click closes the summary without changing the form');
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html?referenceLoad&legacyReference'});
 await until("document.querySelector('[data-packaging-volume] .number-add-button')",'legacy reference fixture');
 assert.equal(await evaluate(`${mainField}.value`),'گونی: 3.570');
 await click("document.querySelector('[data-view]')");
 await evaluate("Object.assign(document.querySelector('[data-packaging-volume]').parentElement.style,{position:'fixed',top:'calc(100vh - 50px)',left:'32px'})");
 await click("document.querySelector('[data-packaging-volume] .number-chevron')");
 await until("document.querySelector('.number-read-only-summary li')?.textContent==='گونی: 3.570'",'legacy saved coefficient does not need a vehicle reference');
 await until(alignedSummary,'summary stays aligned near the viewport bottom');
 assert.ok(await evaluate(`(() => {
   const field = ${mainField}.getBoundingClientRect()
   const popup = document.querySelector('[data-component-popup]').getBoundingClientRect()
   return popup.bottom <= field.top && popup.height < 80
 })()`),'one-row popup fits its content and opens above a low field');
 await press('Escape',27);
 await until("!document.querySelector('[data-component-popup]')",'legacy summary closes');
 await evaluate("Object.assign(document.querySelector('[data-packaging-volume]').parentElement.style,{position:'',top:'',left:''})");
 await click("document.querySelector('[data-view]')");
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");
 await until(`document.activeElement===${weights}[0]`,'legacy sack starts on High Cube weight');
 assert.ok(await evaluate("document.querySelector('[data-component-popup]').getBoundingClientRect().width >= 468"),'entry keeps the width required by the calculation columns');
 assert.deepEqual(await evaluate(`[${weights}[0].value,${weights}[0].placeholder,${column('TRUCK')}.value]`),['','27','22']);
 await enterTo(column('TRUCK'));
 assert.equal(await fullySelected(column('TRUCK')),true);
 await enterTo(`${weights}[1]`);
 await press('F3',114);
 await until("!document.querySelector('[data-component-popup]')",'preserve earlier packaging coefficient');
 const legacy=await evaluate("JSON.parse(document.querySelector('[data-records]').textContent).a.find(row=>row.packagingName==='گونی')");
 assert.equal(legacy.cbmPerTon,3.57);
 assert.equal(legacy.loadReference,undefined);
 await click("document.querySelector('[data-packaging-volume] .number-add-button')");
 await until(`document.activeElement===${weights}[0]`,'legacy reference opens for explicit entry');
 await send('Input.insertText',{text:'27'});
 await press('F3',114);
 await until(`${mainField}.value==='گونی: 2.519'`,'explicitly entering the displayed value updates the legacy coefficient');
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html?referenceLoad&legacyReference&longName'});
 await until("document.querySelector('.packaging-volume-summary')",'long name in the saved default');
 const summaryFits = () => evaluate(`(() => {
   const input = ${mainField}
   const control = input.parentElement
   const name = control.querySelector('.packaging-volume-summary-name')
   const number = control.querySelector('.packaging-volume-summary-number')
   const buttons = [...control.querySelectorAll('button')]
   const chevron = control.querySelector('.number-chevron').getBoundingClientRect()
   const buttonRects = () => JSON.stringify(buttons.map(button => button.getBoundingClientRect().toJSON()))
   const before = buttonRects()
   name.parentElement.style.display = 'none'
   const sameButtons = buttonRects() === before
   name.parentElement.style.removeProperty('display')
   const field = input.getBoundingClientRect()
   const nameRect = name.getBoundingClientRect()
   const numberRect = number.getBoundingClientRect()
   return {
     nameClips: name.firstElementChild.scrollWidth > name.firstElementChild.clientWidth,
     colon: name.lastElementChild.textContent === ':' && name.lastElementChild.getBoundingClientRect().right <= name.firstElementChild.getBoundingClientRect().left + 1,
     coefficient: number.textContent === '3.570' && number.scrollWidth <= number.clientWidth + 1,
     leftInset: numberRect.left >= chevron.right + 4 && numberRect.left >= field.left + 4,
     rightInset: numberRect.right < nameRect.left && nameRect.right <= field.right - 4,
     sameButtons,
   }
 })()`);
 const expectedSummary = {nameClips:true,colon:true,coefficient:true,leftInset:true,rightInset:true,sameButtons:true};
 assert.deepEqual(await summaryFits(),expectedSummary,'long name truncates independently of the coefficient and stacked controls');
 await click("document.querySelector('[data-view]')");
 assert.deepEqual(await summaryFits(),expectedSummary,'read-only summary keeps the full coefficient clear of the chevron');
 const verticalFit = () => evaluate(`(() => {
   const control = ${mainField}.parentElement
   const summary = control.querySelector('.packaging-volume-summary')
   summary.style.setProperty('--lab-line-height', '.8')
   const name = summary.querySelector('.packaging-volume-summary-name bdi')
   const number = summary.querySelector('.packaging-volume-summary-number')
   const field = control.getBoundingClientRect()
   const center = (field.top + field.bottom) / 2
   const textFits = (element, sample) => {
     const style = getComputedStyle(element)
     const probe = document.createElement('i')
     probe.style.cssText = 'display:inline-block;width:0;height:0'
     element.append(probe)
     const baseline = probe.getBoundingClientRect().bottom
     const rect = element.getBoundingClientRect()
     probe.remove()
     const ctx = document.createElement('canvas').getContext('2d')
     ctx.font = style.fontSize + ' ' + style.fontFamily
     const ink = ctx.measureText(sample)
     return Math.abs((rect.top + rect.bottom) / 2 - center) <= 1
       && baseline - ink.actualBoundingBoxAscent >= Math.max(rect.top, field.top)
       && baseline + ink.actualBoundingBoxDescent <= Math.min(rect.bottom, field.bottom)
   }
   const result = {name: textFits(name, 'گونی'), number: textFits(number, '3.570')}
   summary.style.removeProperty('--lab-line-height')
   return result
 })()`);
 assert.deepEqual(await verticalFit(),{name:true,number:true},'Persian glyphs and digits fit vertically in view');
 await click("document.querySelector('[data-view]')");
 assert.deepEqual(await verticalFit(),{name:true,number:true},'Persian glyphs and digits fit vertically in entry');
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html?referenceLoad&legacyReference&confirmedWeight'});
 await until(`${mainField}?.value==='گونی: 2.519'`,'confirmed 40HQ reference takes precedence over the old coefficient');
 assert.equal(await evaluate("document.querySelector('.packaging-volume-summary-number').textContent"),'2.519');
 await click("document.querySelector('[data-view]')");
 await click("document.querySelector('[data-packaging-volume] .number-chevron')");
 await until("document.querySelector('.number-read-only-summary li')?.textContent==='گونی: 2.519'",'view uses the same confirmed 40HQ coefficient');
 await send('Page.navigate',{url:base+'/tests/packaging-volume.html?truckPreview'});
 await until("document.querySelector('[data-transport-type=TRUCK] svg')",'shared truck preview renders');
 assert.ok(await evaluate(`(() => {
   const preview = document.querySelector('[data-transport-type=TRUCK]');
   const cab = preview.querySelector('[data-truck-cab]').getBoundingClientRect();
   const body = preview.querySelector('[data-truck-body]').getBoundingClientRect();
   return cab.width > 0 && body.width > 0 && cab.left > body.right
     && preview.querySelectorAll('[data-truck-wheel]').length === 4
     && preview.querySelector('[data-truck-glass] [data-truck-cargo-row="truck-cargo"]')
     && preview.querySelector('p').textContent.includes('CBM');
 })()`),'Persian preview renders the complete truck with the cab on the physical right');
 assert.deepEqual(errors,[]);console.log('PASS shared packaging controls, Enter/F3, per-product coefficients, retained 40HQ reference weights and derived proposals');
} finally {
  if (socket) socket.close()
  browser.kill()
  await new Promise(resolveExit => { if (browser.exitCode !== null) resolveExit(); else { browser.once('exit', resolveExit); setTimeout(resolveExit, 5000) } })
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}



