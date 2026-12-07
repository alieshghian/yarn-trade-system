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
    if (data.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog',{accept:true});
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
    while (Date.now() < deadline) { if (await evaluate(expression)) return; await pause(100) }
    throw new Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(0,1500)'))
  }


  const scatteredLedger=process.argv.includes('--scattered-stock-ledger');
  const narrowLedger=process.argv.includes('--narrow-stock-ledger');
  const responsiveReport=process.argv.includes('--responsive-stock-ledger');
  if (scatteredLedger || narrowLedger || responsiveReport) await send('Emulation.setDeviceMetricsOverride',{width:responsiveReport ? 1900 : 1600,height:1800,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:base+'/tests/design-reopen.html'+(responsiveReport?'?route=stockMovement&responsiveReport=1':narrowLedger?'?route=stockMovement&narrowLedger=1':scatteredLedger?'?route=stockMovement&scatteredLedger=1':process.argv.includes('--legacy-stock-ledger')?'?route=stockMovement&legacyLedger=1':'')});
  await until("!!document.querySelector('.laboratory-form-manager')",'Laboratory design loaded');
  const manager="document.querySelector('[aria-label=\"مدیریت فرم‌ها و انتخاب فرم فعال\"]')";
  const clickManager=async()=>{const target="Array.from(document.querySelectorAll('button')).find(b=>['مدیریت فرم‌ها و انتخاب فرم فعال','مدیریت فرم‌ها','فرم‌های مستقل'].includes(b.textContent.trim())&&b.getBoundingClientRect().width>0)";await until('!!('+target+')','Manager button');await evaluate('('+target+').click()');await until('!!'+manager,'Manager open')};
  if(process.argv.includes('--dispatch-layout')) {
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=dispatchOrders] [data-catalog-menu-layout]').click()");
    await until('!'+manager,'Menu layout design opened');
    const layout = "document.querySelector('.laboratory-form-frame')";
    await until(`!!${layout}?.querySelector('[data-field-id=documentDate] .laboratory-dual-date')`,'Dispatch uses the actual switchable date');
    const columns = await evaluate(`${layout}.querySelector('[data-table-id=dispatch-order-lines]').querySelectorAll('th[data-column]').length`);
    assert.equal(columns,4);
    assert.ok(await evaluate(`${layout}.querySelector('[data-field-id=releaseNumber]').textContent.includes('شمارهٔ حوالهٔ انبار')`));
    assert.ok(await evaluate(`!${layout}.querySelector('[data-table-id=dispatch-orders],[data-table-id=dispatch-release-lines]')`));
    assert.ok(await evaluate(`['number','documentDate','customerId','releaseNumber','allowImmediateIssue'].every(id=>{
      const input=${layout}.querySelector('[data-field-id='+id+'] .designer-input-part');
      return input && getComputedStyle(input).position==='absolute' && input.getBoundingClientRect().width>0;
    })`),'the saved header geometry is selectable in Laboratory');
    assert.deepEqual(errors,[]);
    console.log('PASS Dispatch menu layout uses editable invoice geometry, the actual date component and one four-column table');
  } else if(process.argv.includes('--legacy-stock-ledger')) {
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=stockMovement] button').click()");
    const combined = "document.querySelector('[data-field-id=dateRange] .report-date-range')";
    await until('!!'+combined,'Saved combined date range opened');
    const documentId = "document.querySelector('[data-managed-form-id]').dataset.managedFormId";
    const old = await evaluate(documentId);
    await evaluate("document.querySelector('.laboratory-form-frame .form-settings-button').click()");
    const part = "document.querySelector('[data-field-id=dateRange] .designer-input-part')";
    await evaluate("document.querySelector('[data-field-id=dateRange] .laboratory-field-select').click()");
    const inspect = '('+function(){
      const target=document.querySelector('[data-field-id=dateRange] .designer-input-part');
      const frame=target.getBoundingClientRect();
      const children=[...target.querySelectorAll('.report-date-range,.laboratory-calendar-label,.system-date-field,.laboratory-date-conversion')].map(node=>node.getBoundingClientRect());
      const origin=target.closest('.laboratory-form-grid').getBoundingClientRect().top;
      return {top:frame.top-origin,height:frame.height,controlTop:children[0].top-origin,outline:getComputedStyle(target).outlineStyle,
        outside:children.map((box,index)=>({index,x:box.x-frame.x,y:box.y-frame.y,w:box.width,h:box.height})).filter(box=>box.x < -1 || box.x+box.w>frame.width+1 || box.y < -1 || box.y+box.h>frame.height+1 || box.h<=0),
        contained:children.every(box=>box.left>=frame.left-1 && box.right<=frame.right+1 && box.top>=frame.top-1 && box.bottom<=frame.bottom+1 && box.height>0)};
    }+')()';
    const dragDate = async (target, dy, whileDragging) => {
      const point=await evaluate('(()=>{const node='+target+';node.scrollIntoView({block:"center",inline:"nearest"});const r=node.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.x,y:point.y+dy});
      await pause(125);
      if(whileDragging)await whileDragging();
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x,y:point.y+dy});
    };
    const initial=await evaluate(inspect);
    assert.ok(initial.contained && initial.outline==='solid',JSON.stringify(initial));
    await dragDate(part+".querySelector('.designer-move-handle')",45,async()=>{
      const live=await evaluate(inspect);
      assert.ok(live.contained && Math.abs(live.controlTop-initial.controlTop-45)<1,JSON.stringify({initial,live}));
    });
    const moved=await evaluate(inspect);
    assert.ok(moved.contained && Math.abs(moved.top-initial.top-45)<1,JSON.stringify({initial,moved}));
    await dragDate(part+".querySelector('.designer-edge-bottom')",-36,async()=>{
      const live=await evaluate(inspect);
      assert.ok(live.contained && Math.abs(live.height-(initial.height-36))<1,JSON.stringify({initial,live}));
    });
    const resized=await evaluate(inspect);
    assert.ok(resized.contained && Math.abs(resized.height-(initial.height-36))<1 && Math.abs(resized.top-moved.top)<1,JSON.stringify({resized,moved}));
    const panel="document.querySelector('[data-toolbar-resizable=true]')";
    const divider="document.querySelector('.grid-toolbar-splitter')";
    const height=()=>evaluate(panel+'.getBoundingClientRect().height');
    const oldHeight=await height();
    await dragDate(divider,-42);
    assert.ok(await height()<oldHeight-25,'saved blank Canvas height must not hold the report panel open');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='جداکردن تاریخ‌های این طرح').click()");
    await until("!!document.querySelector('[data-field-id=dateFrom] .laboratory-dual-date')",'Existing draft dates split');
    assert.equal(await evaluate(documentId),old);
    assert.ok(await evaluate("!!document.querySelector('[data-field-id=dateTo] .laboratory-dual-date') && !!document.querySelector('[data-field-id=dateRangeEnabled] input')"));
    await evaluate("document.querySelector('.laboratory-history-button[aria-label=واگرد]').click()");
    await until('!!'+combined,'Undo restores combined date range');
    assert.deepEqual(errors,[]);
    console.log('PASS legacy range moves and shrinks inside its outline, the panel compacts, and splitting remains reversible');
  } else if(responsiveReport) {
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=stockMovement] button').click()");
    const report = "document.querySelector('[data-table-id=trade-stock-movements] [data-report-workspace]')";
    await until(`${report}?.dataset.reportView==='compact'`,'Open menu uses compact report');
    const read = () => evaluate(`(() => {
      const grid=${report}, box=node=>node.getBoundingClientRect();
      const toolbar=grid.querySelector('.grid-toolbar');
      const panel=box(toolbar);
      const main=box(document.querySelector('.app-shell > main'));
      const table=box(grid.querySelector('table'));
      const viewport=box(grid.querySelector('.base-grid-table-wrap'));
      const search=box(grid.querySelector('.grid-search-panel'));
      const date=box(grid.querySelector('[data-field-id=dateFrom] .designer-input-part'));
      const anchors=[...grid.querySelectorAll('[data-stock-total]')].map(node=>{
        const column=box(grid.querySelector('th[data-column='+node.dataset.stockTotal+']'));
        const total=box(node);
        return {width:column.width, gap:Math.abs(total.left-column.left), size:Math.abs(total.width-column.width),
          collision:search.left<total.right && search.right>total.left && search.top<total.bottom && search.bottom>total.top};
      });
      return {main:main.width, grid:box(grid).width, toolbar:panel.width, table:table.width,
        tableStyle:[grid.querySelector('table').style.width,grid.querySelector('table').style.minWidth],columns:[...grid.querySelectorAll('th[data-column]')].map(node=>box(node).width),
        inset:box(grid).right-table.right, leftGap:table.left-viewport.left,
        dateInside:date.left>=panel.left && date.right<=panel.right,
        vertical:[panel.height, toolbar.scrollTop, ...['incoming','outgoing','dateFrom','dateTo'].map(id=>box(grid.querySelector('[data-field-id='+id+'] .designer-input-part')).top-panel.top)],
        overflowY:getComputedStyle(toolbar).overflowY,
        anchors};
    })()`);
    const assertAnchors = result => {
      assert.ok(result.dateInside && result.inset>=7,JSON.stringify(result));
      assert.ok(result.anchors.every(anchor=>anchor.gap<1 && anchor.size<1 && !anchor.collision),JSON.stringify(result));
    };
    const collapse = () => evaluate("document.querySelector('[data-toggle-report-sidebar]').click()");
    const savedToolbar = () => evaluate(`(() => {
      const records=window.testDesignRecords().recovery.documents;
      const id=document.querySelector('[data-managed-form-id]').dataset.managedFormId;
      return records[id].current.form.schema.tables.find(table=>table.id==='trade-stock-movements').settings.toolbar.header.width;
    })()`);
    const originalToolbarWidth=await savedToolbar();
    const compact=await read();
    assertAnchors(compact);
    await collapse();
    await until(`${report}.dataset.reportView==='wide' && document.querySelector('.app-shell > .sidebar').getBoundingClientRect().width<63`,'Closed menu uses wide report');
    await pause(250);
    const wide=await read();
    assertAnchors(wide);
    assert.deepEqual(wide.vertical,compact.vertical);
    assert.equal(wide.overflowY,'clip',JSON.stringify(wide));
    assert.equal(compact.overflowY,'clip',JSON.stringify(compact));
    await send('Emulation.setDeviceMetricsOverride',{width:1190,height:1800,deviceScaleFactor:1,mobile:false});
    await until(report+'.clientWidth < '+(800),'Viewport narrows with no height change');
    await pause(250);
    const narrower=await read();
    assertAnchors(narrower);
    assert.deepEqual(narrower.vertical,wide.vertical);
    assert.equal(narrower.overflowY,'clip');
    assert.ok(narrower.vertical.slice(2,4).every(top=>top+24<narrower.vertical[0]),JSON.stringify(narrower));
    await send('Emulation.setDeviceMetricsOverride',{width:1900,height:1800,deviceScaleFactor:1,mobile:false});
    await until(report+'.clientWidth >= '+(wide.grid-1),'Viewport returns to its former width');
    assert.equal(await savedToolbar(),originalToolbarWidth);
    assert.ok(wide.toolbar>compact.toolbar+150 && wide.table>compact.table+130,JSON.stringify({compact,wide}));
    assert.ok(wide.anchors.every((anchor,index)=>anchor.width>compact.anchors[index].width));
    const grip=await evaluate(`(() => {
      const grip=${report}.querySelector('th[data-column=balance] .base-grid-resizer');
      grip.scrollIntoView({block:'nearest',inline:'nearest'});
      const box=grip.getBoundingClientRect();
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    })()`);
    const beforeResize=await read();
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...grip});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:grip.x+24,y:grip.y});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:grip.x+24,y:grip.y});
    await pause(180);
    const resized=await read();
    assertAnchors(resized);
    assert.ok(Math.abs(beforeResize.anchors[2].width-resized.anchors[2].width-24)<2,JSON.stringify({beforeResize,resized}));
    assert.ok(beforeResize.anchors.slice(0,2).every((anchor,index)=>Math.abs(anchor.width-resized.anchors[index].width)<1));
    await evaluate(report+".querySelector('[data-toolbar-part=expand] button').click()");
    await until(`${report}.classList.contains('is-expanded')`,'Report goes fullscreen');
    await collapse();
    await until(`${report}.dataset.reportView==='compact' && document.querySelector('.app-shell > .sidebar').getBoundingClientRect().width>249`,'Fullscreen follows an opened sidebar');
    await pause(250);
    const fullscreen=await read();
    assertAnchors(fullscreen);
    assert.ok(Math.abs(fullscreen.grid-fullscreen.main+24)<1,JSON.stringify(fullscreen));
    assert.deepEqual(errors,[]);
    console.log('PASS responsive report follows the menu and keeps an inset table with column-aligned totals');
  } else if(narrowLedger) {
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=stockMovement] button').click()");
    const layout = "document.querySelector('.grid-toolbar[data-toolbar-resizable=true]')";
    await until(`!!${layout}?.querySelector('[data-field-id=dateTo]')`,'Saved narrow report panel opened');
    await evaluate("document.querySelector('.laboratory-form-frame .form-settings-button').click()");
    await evaluate(layout+".querySelector('.grid-toolbar-panel-select').click()");
    await until(layout+".dataset.designerToolSelected==='true'",'Saved report panel selected');
    const readPanel = () => evaluate(`(() => {
      const panel=${layout}, frame=panel.getBoundingClientRect();
      const bounds = node => node.getBoundingClientRect();
      const search = bounds(panel.querySelector('.grid-search-panel'));
      const totals = [...panel.querySelectorAll('.stock-ledger-summary-strip [data-toolbar-part]')].map(bounds);
      const overlaps = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left) > 1 &&
        Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top) > 1;
      const dateBounds = ['dateFrom','dateTo'].map(id=>bounds(panel.querySelector('[data-field-id='+id+'] .designer-input-part')));
      const controls = [...panel.querySelectorAll('[data-report-row-id] :is(.designer-input-part,.designer-label-part)')]
        .filter(node=>node.getClientRects().length);
      const outside = controls.flatMap(node=>{const box=bounds(node);return box.left<frame.left-1 || box.right>frame.right+1 ? [[node.closest('[data-field-id]').dataset.fieldId,box.left,box.right]] : []});
      const input = bounds(panel.querySelector('.grid-search-control'));
      const options = [...panel.querySelectorAll('[data-toolbar-part^="searchOption:"]')].map(bounds);
      const captions = ['persian','gregorian'].map(kind=>{
        const slot = panel.querySelector('[data-field-id=dateFrom] [data-calendar-kind='+kind+']');
        const label = slot.querySelector('.laboratory-calendar-label');
        const text = document.createRange();
        text.selectNodeContents(label);
        return {text:label.textContent,dir:label.dir,offset:text.getBoundingClientRect().left-bounds(slot).left};
      });
      const style = getComputedStyle(panel);
      return {
        frame: [frame.left,frame.right], scrollLeft:panel.scrollLeft, scrollWidth:panel.scrollWidth,
        clientWidth:panel.clientWidth, overflow:style.overflowX,
        outline:style.outlineStyle, pseudo:getComputedStyle(panel,'::before').content,
        contained:outside.length===0, outside,
        dateRight:dateBounds.map(date=>Math.round(frame.right-date.right-panel.scrollLeft)),
        searchArea:getComputedStyle(panel.querySelector('.grid-search-panel')).gridArea,
        searchOverlaps:totals.some(total=>overlaps(search,total)), searchOptionsBelow:options.every(option=>option.top>=input.bottom-1), captions,
        dateGaps: ['dateFrom','dateTo'].map((id,index)=>bounds(panel.querySelector('[data-field-id='+id+'] .designer-label-part')).left-dateBounds[index].right)
      };
    })()`);
    const initial = await readPanel();
    assert.ok(initial.contained && !initial.searchOverlaps && initial.searchOptionsBelow,JSON.stringify(initial));
    assert.ok(['clip','hidden'].includes(initial.overflow));
    assert.deepEqual(initial.captions.map(caption=>caption.text),['تاریخ','Date']);
    assert.equal(initial.captions[1].dir,'ltr');
    assert.ok(initial.dateGaps.every(gap=>Math.abs(gap-3)<1),JSON.stringify(initial.dateGaps));
    const dateField = id => layout+".querySelector('[data-field-id="+id+"]')";
    const activeCalendar = id => dateField(id)+".querySelector('[data-calendar-entry=active]').dataset.calendarKind";
    const bothUse = kind => ['dateFrom','dateTo'].map(id=>activeCalendar(id)+"==="+JSON.stringify(kind)).join(' && ');
    await evaluate(dateField('dateFrom')+".querySelector('.laboratory-date-conversion').click()");
    await until(bothUse('gregorian'),'Switching From changes both calendars');
    await evaluate(dateField('dateTo')+".querySelector('.laboratory-date-conversion').click()");
    await until(bothUse('persian'),'Switching To changes both calendars back');
    assert.ok(Math.abs(initial.captions[1].offset)<1,JSON.stringify(initial.captions));
    assert.equal(initial.outline,'solid');
    assert.equal(initial.pseudo,'none');
    await evaluate(layout+'.scrollLeft=-10000');
    const scrolled = await readPanel();
    assert.deepEqual(scrolled.frame,initial.frame);
    assert.ok(scrolled.scrollLeft===0 && scrolled.contained,JSON.stringify(scrolled));
    await evaluate(layout+'.scrollLeft=0');
    await evaluate(layout+".parentElement.style.width='740px'");
    await until(`${layout}.querySelector('.laboratory-form-grid').clientWidth < 740`,'Report canvas fits the narrower panel');
    const resized = await readPanel();
    assert.ok(resized.contained && !resized.searchOverlaps && resized.searchArea.startsWith('3 /'),JSON.stringify(resized));
    assert.equal(resized.scrollLeft,0);
    await evaluate(layout+".parentElement.style.removeProperty('width')");
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=stockMovement] button').click()");
    await until(`${layout}?.clientWidth > 800`,'Saved report viewport reopened');
    const reopened = await readPanel();
    assert.ok(reopened.contained && !reopened.searchOverlaps,JSON.stringify(reopened));
    assert.deepEqual(reopened.dateRight,initial.dateRight);
    assert.deepEqual(errors,[]);
    console.log('PASS narrow report keeps its selection frame, search and totals separate and all filters in reach without horizontal scrolling');
  } else if(scatteredLedger) {
    await clickManager();
    await evaluate(manager+".querySelector('[data-catalog-route=stockMovement] button').click()");
    const header="document.querySelector('.grid-toolbar[data-toolbar-resizable=true]')";
    await until(`!!${header}?.querySelector('[data-field-id=incoming]')`,'Saved scattered layout opened');
    await evaluate("document.querySelector('.laboratory-form-frame .form-settings-button').click()");
    const clickTarget = async (target, dy=0) => {
      const {x,y,hit}=await evaluate(`(() => {const node=${target};node.scrollIntoView({block:'center',inline:'nearest'});const r=node.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;const top=document.elementFromPoint(x,y);return {x,y,hit:node.contains(top) ? true : top?.outerHTML.slice(0,200)}})()`);
      assert.equal(hit,true,JSON.stringify({target,x,y,hit}));
      await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});
      if(dy) await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x,y:y+dy});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y:y+dy});
    };
    const geometry = () => evaluate(`(() => {
      const panel=${header},box=panel.getBoundingClientRect();
      const top=id=>panel.querySelector('[data-field-id='+id+'] .designer-input-part').getBoundingClientRect().top;
      const hit=node=>{const r=node.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return node.contains(hit) ? true : {top:r.top,hit:hit?.outerHTML.slice(0,200)}};
      const search=panel.querySelector('.grid-search-panel').getBoundingClientRect();
      const filter=panel.querySelector('[data-field-id=incoming] .designer-input-part').getBoundingClientRect();
      const toolbarControls=[...panel.querySelectorAll('.system-date-field,.grid-search-options,[data-total]')].map(node=>node.getBoundingClientRect());
      return {y:box.top-panel.parentElement.getBoundingClientRect().top,height:box.height,gap:top('incoming')-top('dateFrom'),
        contained:toolbarControls.every(rect=>rect.top>=box.top-1 && rect.bottom<=box.bottom+1),
        searchClear:filter.right<=search.left || search.right<=filter.left || filter.bottom<=search.top || search.bottom<=filter.top,
        buttons:['export','reset'].map(id=>hit(panel.querySelector('[data-toolbar-part='+id+'] button')))};
    })()`);
    await clickTarget(header+".querySelector('.grid-toolbar-panel-select')");
    const start=await geometry();
    assert.ok(start.y>=-1 && start.buttons.every(value=>value===true) && start.gap>120,JSON.stringify(start));
    await clickTarget(header+".querySelector(':scope > .designer-edge-bottom')",-260);
    await until(`!!${header}.querySelector('[data-toolbar-compacted]')`,'Own handle brings distant fields closer together');
    const compact=await geometry();
    assert.ok(start.height-compact.height>80 && start.gap-compact.gap>50 && compact.contained && compact.searchClear &&
      compact.buttons.every(value=>value===true),JSON.stringify({start,compact}));
    await clickTarget(header+".querySelector(':scope > .grid-tool-move-handle')",8);
    const shifted=await geometry();
    assert.ok(shifted.y>6,JSON.stringify({shifted,tableHeight:await evaluate(`${header}.closest('.base-grid-boundary').querySelector('.base-grid-table-wrap').clientHeight`)}));
    assert.deepEqual(errors,[]);
    console.log('PASS saved negative position recovers, header actions are reachable, and direct resize closes internal Canvas gaps');
  } else if(process.argv.includes('--stock-ledger')) {
  await clickManager();
  const ledgerDesign=manager+".querySelector('[data-catalog-route=stockMovement] button')";
  const menuLayout=manager+".querySelector('[data-catalog-route=stockMovement] [data-catalog-menu-layout]')";
  await evaluate(menuLayout+'.click()');await until('!'+manager,'Stock ledger design opened');
  const field = id => "document.querySelector(" + JSON.stringify("[data-field-id=" + id + "]") + ")";
  const ids = ['dateRangeEnabled', 'dateFrom', 'dateTo', 'incoming', 'outgoing'];
  await until(`!!${field('dateTo')} && document.body.innerText.includes('گردش موجودی')`, 'Independent ledger filters');
  for (const id of ['dateFrom', 'dateTo'])
    assert.equal(await evaluate(field(id)+".querySelectorAll('.laboratory-dual-date').length"),1);
  assert.equal(await evaluate(field('dateFrom')+".querySelector('[data-calendar-kind=gregorian] .laboratory-calendar-label').textContent"),'Date');
  assert.equal(await evaluate(field('dateTo')+".querySelectorAll('.laboratory-calendar-label').length"),0);
  for (const id of ['dateRangeEnabled', 'incoming', 'outgoing'])
    assert.equal(await evaluate(field(id)+".querySelectorAll('input[type=checkbox]').length"),1);
  const firstDay = field('dateFrom')+".querySelector('[data-calendar-entry=active] .system-date-segment.day')";
  await evaluate("document.querySelector('[aria-label=\"آزمایش کامپوننت‌ها\"]').click()");
  await until(firstDay+'.disabled','Date filter starts inactive');
  await evaluate(field('dateRangeEnabled')+".querySelector('input[type=checkbox]').click()");
  await until('!'+firstDay+'.disabled && document.activeElement=== '+firstDay,'Independent toggle activates date fields and focuses the first day');
  assert.equal(await evaluate('getComputedStyle('+firstDay+').boxShadow'), 'none');
  assert.equal(await evaluate('getComputedStyle('+firstDay+', "::selection").backgroundColor'), 'rgb(197, 233, 208)');
  await send('Input.insertText',{text:'4'});
  await until("document.activeElement.matches('[data-field-id=dateFrom] [data-calendar-entry=active] .system-date-segment.month')",'A decisive day advances to month');
  await send('Input.insertText',{text:'2'});
  await until("document.activeElement.matches('[data-field-id=dateFrom] [data-calendar-entry=active] .system-date-segment.year')",'A decisive month advances to year');
  await evaluate("document.querySelector('[aria-label=\"آزمایش کامپوننت‌ها\"]').click()");
  assert.ok(await evaluate("!!document.querySelector('[data-table-id=trade-stock-movements] .stock-ledger-summary-strip')"));
  assert.ok(await evaluate(`(() => {
    const table = document.querySelector('[data-table-id=trade-stock-movements]');
    const editor = table.querySelector('.grid-toolbar .laboratory-editor');
    return editor && getComputedStyle(editor).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(editor.querySelector('.laboratory-form-grid')).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      ['export','reset','print','pdf','columns','expand'].every(part => table.querySelector('[data-toolbar-part="'+part+'"] :is(button,summary)')) &&
      table.querySelectorAll('[data-toolbar-part^="ledgerTotal:"]').length === 8;
  })()`), 'filters and individually registered actions and totals share the toolbar');
  await evaluate("document.querySelector('.laboratory-form-frame .form-settings-button').click()");
  const selector = id => field(id)+".querySelector('.laboratory-field-select')";
  const hit = async element => evaluate(`(() => {const node=${element}; node.scrollIntoView({block:'nearest',inline:'nearest'});const r=node.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const drag = async (target, dx, dy) => {
    const point = await hit(target);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.x+dx,y:point.y+dy});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x+dx,y:point.y+dy});
  };
  const click = async (target, modifiers = 0) => {
    const point = await hit(target);
    for (const type of ['mousePressed','mouseReleased'])
      await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,modifiers,...point});
  };
  const inputPart = id => field(id)+".querySelector('.designer-input-part')";
  const labelPart = id => field(id)+".querySelector('.designer-label-part')";
  const bounds = node => evaluate(`(() => {const r=${node}.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()`);
  await click(labelPart('dateRangeEnabled'));
  await click(labelPart('incoming'), 2);
  await click(inputPart('outgoing')+".querySelector('input')", 2);
  await until(`${selector('incoming')}.ariaPressed==='true' && ${selector('outgoing')}.ariaPressed==='true' && ${selector('dateRangeEnabled')}.ariaPressed==='true'`,'Ctrl selects all three paired checkboxes');
  const pairedIds = ['incoming','outgoing','dateRangeEnabled'];
  const trackedIds = [...pairedIds, 'dateFrom'];
  const original = await Promise.all(trackedIds.map(id => bounds(inputPart(id))));
  const originalLabels = await Promise.all(pairedIds.map(id => bounds(labelPart(id))));
  const assertCenteredTick = async id => {
    const input = await bounds(inputPart(id));
    const label = await bounds(labelPart(id));
    const tick = await bounds(inputPart(id)+".querySelector('input[type=checkbox]')");
    assert.ok(Math.abs((tick[1]+tick[3]/2)-(label[1]+label[3]/2))<1,id+' stays on the text centerline');
    assert.ok(Math.abs(tick[2]-input[2]*1.2)<1 && Math.abs(tick[3]-input[3]*1.2)<1,id+' enlarges just the checkbox');
  };
  for (const id of pairedIds) await assertCenteredTick(id);
  await drag(inputPart('dateRangeEnabled')+".querySelector('.designer-move-handle')", 0, 10);
  const moved = await Promise.all(trackedIds.map(id => bounds(inputPart(id))));
  assert.deepEqual(moved[3],original[3]);
  const movedLabels = await Promise.all(pairedIds.map(id => bounds(labelPart(id))));
  pairedIds.forEach((id,index) => {
    assert.ok(Math.abs(moved[index][1]-original[index][1]-10)<1, id);
    assert.ok(Math.abs(movedLabels[index][1]-originalLabels[index][1]-10)<1, id);
    assert.ok(Math.abs(moved[index][0]-movedLabels[index][0]-movedLabels[index][2]-5)<1, id);
  });
  const undo = "document.querySelector('.laboratory-history-button[aria-label=واگرد]')";
  await evaluate(undo+'.click()');
  assert.deepEqual(await Promise.all(trackedIds.map(id => bounds(inputPart(id)))),original);
  await click(selector('incoming'));
  for (const id of ids.filter(id => id !== 'incoming')) await click(selector(id), 2);
  await until(ids.map(id=>selector(id)+".ariaPressed==='true'").join(' && '),'Ctrl selects all five ledger filters');
  await drag(inputPart('incoming')+".querySelector('.designer-edge-bottom')", 0, 8);
  const resized = await Promise.all(ids.map(id => bounds(inputPart(id))));
  assert.deepEqual(resized.map(r=>Math.round(r[3])),[32,42,42,32,32]);
  const actual = await Promise.all(ids.map(id => bounds(inputPart(id)+".querySelector('.system-date-field,input[type=checkbox]')")));
  for (const id of ['dateFrom','dateTo']) {
    const index = ids.indexOf(id);
    assert.ok(Math.abs(actual[index][3]-resized[index][3])<1,'visible date height follows its design rectangle');
  }
  for (const id of pairedIds) await assertCenteredTick(id);
  await evaluate(undo+'.click()');
  const panel = "document.querySelector('[data-table-id=trade-stock-movements] .grid-toolbar[data-toolbar-part=header]')";
  await click(panel+".querySelector('.grid-toolbar-panel-select')");
  await until(panel+".dataset.designerToolSelected==='true' && !!"+panel+".querySelector(':scope > .designer-edge-bottom')",'Yellow panel selects and exposes resize handles');
  const table = "document.querySelector('[data-table-id=trade-stock-movements] .base-grid-table-wrap')";
  const divider = "document.querySelector('[data-table-id=trade-stock-movements] .grid-toolbar-splitter')";
  const heights = async () => [Math.round((await bounds(panel))[3]),Math.round((await bounds(table))[3])];
  const normalHeight = await heights();
  await drag(panel+".querySelector(':scope > .designer-edge-bottom')", 0, -Math.floor(normalHeight[0]*2/3));
  const fitted = await heights();
  assert.ok(fitted[0] < normalHeight[0], JSON.stringify({normalHeight,fitted}));
  assert.equal(fitted[1]-normalHeight[1], normalHeight[0]-fitted[0]);
  assert.equal(await evaluate(panel+".style.getPropertyValue('--toolbar-overflow')"),'visible');
  assert.ok(await evaluate(`(() => {
    const header = ${panel};
    const viewport = header.getBoundingClientRect();
    return [...header.querySelectorAll('.system-date-field,.grid-search-options,[data-total]')].every(node => {
      const rect = node.getBoundingClientRect();
      return rect.top >= viewport.top-1 && rect.bottom <= viewport.bottom+1;
    });
  })()`), 'Direct handle keeps dates, search modes and totals inside the yellow panel');
  const beforeSplit = await heights();
  const compactHeight = Math.round(beforeSplit[0]/3);
  const splitPoint = await hit(divider);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...splitPoint});
  const compactPoint = {x:splitPoint.x,y:splitPoint.y+compactHeight-beforeSplit[0]};
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...compactPoint});
  await until(panel+'.getBoundingClientRect().height <= '+(compactHeight+1),'Toolbar becomes a third as tall during drag');
  assert.deepEqual(await heights(), [compactHeight,beforeSplit[1]+beforeSplit[0]-compactHeight]);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...compactPoint});
  await until('getComputedStyle('+panel+').overflowY === "auto"','Splitter saves scroll mode');
  assert.ok(await evaluate(panel+'.scrollHeight > '+panel+'.clientHeight'),'Content remains scrollable in the compact panel');
  assert.ok(await evaluate(`(() => {const toolbar=${panel}; toolbar.scrollTop=25; return toolbar.scrollTop>0})()`),'Compact panel scrolls to retained controls');
  await evaluate(undo+'.click()');
  assert.deepEqual(await heights(),beforeSplit);
  assert.equal(await evaluate(panel+".style.getPropertyValue('--toolbar-overflow')"),'visible');
  await evaluate(undo+'.click()');
  assert.deepEqual(await heights(),normalHeight);
  await drag(divider, 0, -26);
  const afterSplit = await heights();
  assert.deepEqual(afterSplit, [normalHeight[0]-26,normalHeight[1]+26]);
  await evaluate(divider+'.focus()');
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
  const savedSplit = await heights();
  assert.deepEqual(savedSplit,[afterSplit[0]+8,afterSplit[1]-8]);
  await drag(divider,0,66);
  const contentsBounds = async id => {
    const [left, top, width, height] = await bounds(inputPart(id));
    const [scrollLeft, scrollTop] = await evaluate(`[${panel}.scrollLeft,${panel}.scrollTop]`);
    return [left + scrollLeft, top + scrollTop, width, height];
  };
  const lowerStart=await contentsBounds('incoming');
  const beforeLowerDate=await contentsBounds('dateFrom');
  await click(selector('incoming'));
  await drag(inputPart('incoming')+".querySelector('.designer-move-handle')",0,60);
  const lower=await contentsBounds('incoming');
  assert.ok(Math.abs(lower[1]-lowerStart[1]-60)<1,JSON.stringify({lowerStart,lower}));
  assert.deepEqual(await contentsBounds('dateFrom'),beforeLowerDate);
  await evaluate(undo+'.click()');
  await evaluate(undo+'.click()');
  const total = "document.querySelector('[data-toolbar-part=\"ledgerTotal:all:incoming\"] > output')";
  await evaluate(total+".click()");
  await until("!!"+total+"?.parentElement.querySelector('.grid-tool-move-handle')",'Actual total selects its own Designer target');
  await until("!!document.querySelector('[data-tool-settings=\"ledgerTotal:all:incoming\"][data-selected=true]')",'Total exposes size and appearance settings');
  const rect = await evaluate("(() => {const r=document.querySelector('[data-toolbar-part=reset] > button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...rect});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:rect.x+20,y:rect.y+14});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:rect.x+20,y:rect.y+14});
  await until("Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-toolbar-part=reset]')).transform).m42)>3",'Filter button moves from the actual control');
  const ledgerId=await evaluate("document.querySelector('[data-managed-form-id]').dataset.managedFormId");
  await clickManager();await evaluate(ledgerDesign+'.click()');await until('!'+manager,'Saved stock ledger design reopened');
  assert.equal(await evaluate("document.querySelector('[data-managed-form-id]').dataset.managedFormId"),ledgerId);
  assert.equal((await heights())[0],savedSplit[0]);
  const readTable = () => evaluate('('+function(){
    const report=document.querySelector('[data-table-id=trade-stock-movements]');
    const grid=report.querySelector('.base-grid-table-wrap');
    const data=grid.querySelector('table');
    const box=node=>{const r=node.getBoundingClientRect();return [r.left,r.top,r.width,r.height]};
    return { gap:data.getBoundingClientRect().left-grid.getBoundingClientRect().left,
      columns:[...data.querySelectorAll('th[data-column]')].map(node=>box(node)[2]),
      title:box(report.querySelector('[data-toolbar-part=title]')),
      date:box(report.querySelector('[data-field-id=dateFrom] .designer-input-part')),
      balance:box(report.querySelector('[data-toolbar-part="ledgerTotal:all:balance"]')) };
  }+')()');
  const beforeWidth=await readTable();
  await drag(table+".querySelector('th[data-column=balance] .base-grid-resizer')",24,0);
  await pause(180);
  const afterWidth=await readTable();
  assert.ok(afterWidth.gap>=beforeWidth.gap+22,JSON.stringify({beforeWidth,afterWidth}));
  assert.deepEqual(afterWidth.columns.slice(0,-1).map(Math.round),beforeWidth.columns.slice(0,-1).map(Math.round));
  assert.ok(Math.abs(afterWidth.columns.at(-1)-beforeWidth.columns.at(-1)+24)<1.1);
  assert.ok(Math.abs(afterWidth.balance[2]-beforeWidth.balance[2]+24)<1.1);
  assert.deepEqual(afterWidth.title,beforeWidth.title);
  assert.deepEqual(afterWidth.date,beforeWidth.date);
  await click(panel+".querySelector('.grid-toolbar-panel-select')");
  await drag(panel+".querySelector(':scope > .designer-edge-bottom')",0,-60);
  await until(panel+".style.getPropertyValue('--toolbar-overflow')==='visible'",'Report panel fits content after direct resize');
  // A plain body drag replaces a Ctrl group and can use the space alongside the totals.
  await click(selector('incoming'));
  await click(selector('outgoing'), 2);
  const lowStart = await bounds(inputPart('incoming'));
  const lowLabel = await bounds(labelPart('incoming'));
  const stationaryOutgoing = await bounds(inputPart('outgoing'));
  const fittedFrame = await bounds(panel);
  const lowerBy = Math.round(fittedFrame[1]+fittedFrame[3]-lowStart[1]-lowStart[3]-12);
  assert.ok(lowerBy>30,JSON.stringify({fittedFrame,lowStart}));
  await drag(labelPart('incoming'), 0, lowerBy);
  for (const [part,before] of [[inputPart('incoming'),lowStart],[labelPart('incoming'),lowLabel]]) {
    const after=await bounds(part);
    assert.ok(Math.abs(after[1]-before[1]-lowerBy)<1,JSON.stringify({before,after,lowerBy}));
  }
  assert.deepEqual(await bounds(inputPart('outgoing')),stationaryOutgoing);
  assert.equal((await bounds(panel))[3],fittedFrame[3]);
  assert.deepEqual(errors,[]);
  console.log('PASS stock ledger date bounds, Ctrl selection, group move and resize, panel selection, pointer and keyboard splitter, Undo and saved height');
  } else {
  const count=()=>evaluate("(()=>{const r=window.testDesignRecords();return new Set([...r.forms.forms.map(f=>f.id),...Object.keys(r.recovery.documents)]).size})()");
  await clickManager();
  assert.equal(await count(),2);
  assert.ok(await evaluate(manager+".querySelector('[data-design-id=recent][aria-current=true]').textContent.includes('فرم جاری — در حال کار')"));
  assert.equal(await evaluate(manager+".querySelectorAll('[data-design-id]').length"),2);
  assert.equal(await evaluate(manager+".querySelectorAll('details:not([open]) [data-design-id]').length"),1,'Earlier duplicate is collapsed');
  const reopen=manager+".querySelector('[data-catalog-route=brands] button')";
  for(let i=0;i<3;i++){
   await evaluate(reopen+'.click()');await until('!'+manager,'Design opened');
   await clickManager();assert.equal(await count(),2,'Viewing must not create a document');
  }
  await evaluate(manager+".querySelector('.laboratory-management-sticky button').click()");
  await evaluate("document.querySelector('.laboratory-managed-close').click()");
  await until("!document.querySelector('.laboratory-managed-close')",'Design closed with backup');
  await clickManager();
  await evaluate(reopen+'.click()');await until('!'+manager,'Same design reopened after close');
  assert.equal(await count(),2);
  await clickManager();
  await evaluate(manager+".querySelectorAll('[data-catalog-route=brands] button')[1].click()");
  await until('!'+manager,'Explicit new edition opened');
  await until("Object.keys(window.testDesignRecords().recovery.documents).length===3",'New edition recovered');
  const created=await evaluate("Object.values(window.testDesignRecords().recovery.documents).map(d=>d.current.form).find(f=>f.designEdition?.number===2)");
  assert.equal(created.designEdition.sourceFormId,'recent');assert.equal(created.schema.settings.specific.values.operationalSource.route,'brands');
  assert.equal(await count(),3);
  await clickManager();
  assert.ok(await evaluate(manager+".querySelector('[aria-current=true]').textContent.includes('نسخهٔ طراحی: 2')"));
  await evaluate(reopen+'.click()');await until('!'+manager,'New edition reused');assert.equal(await count(),3);
  assert.deepEqual(errors,[]);
  console.log('PASS actual Laboratory reopen x3, close/reopen: no extra document; explicit edition 2; current indicator; collapsed legacy history');
  }
} catch(error){console.error(error);console.error(errors);process.exitCode=1}
finally{
 socket?.close();browser.kill();await new Promise(done=>browser.exitCode!==null?done():browser.once('exit',done));assert.ok(profile.startsWith(temporaryRoot+sep));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}

