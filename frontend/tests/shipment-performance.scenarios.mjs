import assert from 'node:assert/strict'

const p95 = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1]

export async function screenShipmentPerformance({ base, send, evaluate, until, socket }) {
  const rows = Array.from({ length: 300 }, (_, i) => ({
    id: 'performance-' + i, billId: i >= 94 && i < 234 ? 'performance-large-bill' : 'bill-' + i,
    billNumber: i >= 94 && i < 234 ? 'BL-LARGE' : 'BL-' + String(i).padStart(3, '0'),
    containerNumber: 'BOX-' + i, containerType: '40HC', netKg: 35, grossKg: 40, cbm: .1,
  }))
  const queryPath = '/api/yarn-purchase-phase1/journeys/loaded/query'
  const requests = []
  let resolvedSelection
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] })
  const onRequest = async ({ data }) => {
    const event = JSON.parse(data)
    if (event.method !== 'Fetch.requestPaused') return
    const { requestId, request } = event.params
    const path = new URL(request.url).pathname
    let response
    if (path === queryPath) {
      const { page = 1, pageSize = 100, search } = JSON.parse(request.postData)
      const matching = search ? rows.filter(row => row.billNumber.includes(search)) : rows
      response = { items: matching.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: matching.length }
      requests.push(page)
    } else if (path === '/api/yarn-purchase-phase1/journeys/shipped/selection') {
      const { billIds, containerIds } = JSON.parse(request.postData)
      const selected = rows.filter(row => billIds.includes(row.billId) || containerIds.includes(row.id))
      resolvedSelection = { ids: billIds, rows: selected.length, netKg: selected.reduce((sum,row)=>sum+row.netKg,0) }
      response = selected
    } else if (path === '/api/navigation') {
      response = { nodes: [
        { id: 'dashboard', parentId: null, routeId: 'dashboard', icon: 'dashboard', label: '', enabled: true },
        { id: 'shipmentLoading', parentId: null, routeId: 'shipmentLoading', icon: 'inventory', label: 'بارگیری و حمل', enabled: true },
      ], preferences: { order: [], hidden: [], collapsed: [], pinned: [] }, rowVersion: '' }
    } else if (request.method === 'GET' || path === '/api/auth/development-session') {
      await send('Fetch.continueRequest', { requestId })
      return
    }
    await send('Fetch.fulfillRequest', { requestId, responseCode: response ? 200 : 409,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(response ?? {})).toString('base64') })
  }
  socket.addEventListener('message', onRequest)
  try {
    await send('Profiler.enable')
    await send('Profiler.start')
    await send('Page.navigate', { url: base + '/?form=shipmentLoading' })
    const login = "[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ورود سریع توسعه'))"
    await until(login, 'development login for shipment fixture')
    await evaluate(login + '.click()')
    const menu = "[...document.querySelectorAll('.sidebar button')].find(b=>b.textContent.includes('بارگیری و حمل'))"
    await until(menu, 'shipping route')
    await evaluate(menu + '.click()')
    const grid = "document.querySelector('.active [data-grid-id=shipment-loaded]')"
    const scroller = grid + "?.querySelector('.base-grid-virtual-wrap')"
    const row = i => grid + '?.querySelector(\'[data-record-id="performance-' + i + '"]\')'
    await until(row(0), 'first synthetic shipping page')
    const scrollAt = async index => {
      await evaluate(`(()=>{const grid=${grid};const wrap=${scroller};const current=grid.querySelector('[data-record-id]');wrap.scrollTop=${index}*current.getBoundingClientRect().height;})()`)
      await until(row(index), 'synthetic shipping row ' + index)
    }
    await scrollAt(99)
    await until(row(100), 'second page adjacent to row 100')
    const group = grid + '?.querySelector(\'input[aria-label="BL-LARGE"]\')'
    await until(group, 'visible merged waybill crossing page boundary')
    const startRequests = requests.length
    const interaction = await evaluate(`(async()=>{const t=performance.now();${group}.click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return performance.now()-t})()`)
    for (const index of [99, 100, 160, 230]) {
      await scrollAt(index)
      await until(row(index) + "?.querySelector('td[data-column=containerNumber] input:checked:disabled')", 'group selection persists on row ' + index)
    }
    const roster = await evaluate(`(()=>{const checkbox=${group};const cell=checkbox?.closest('td');return {span:cell?.rowSpan,cards:cell?.querySelectorAll('.invoice-bill-container-number').length,dom:${grid}.querySelectorAll('*').length}})()`)
    console.log(JSON.stringify({ kind: 'shipping-browser', rows: rows.length, groupSize: 140,
      checkedRows: [100, 101, 161, 231], roster, twoFrameClickMs: interaction, pages: [...requests],
      requestsAfterSelection: requests.length - startRequests }))

    const resolveSelection = "[...document.querySelectorAll('.active .shipment-surface footer button')].find(button=>button.textContent.includes('ثبت تاریخ حمل'))"
    await until(resolveSelection + '&&!(' + resolveSelection + ').disabled', 'enabled group action')
    await evaluate(resolveSelection + '.click()')
    await until("document.querySelectorAll('.shipment-review li').length===140", 'complete selection review')
    assert.deepEqual(resolvedSelection,{ids:['performance-large-bill'],rows:140,netKg:4900})
    console.log('PASS waybill selection resolves 140 containers and 4900 kg with simulated API')

    if (process.argv.includes('--screen-requests')) {
      const latency = await evaluate(`(async()=>{const times=[], sizes=[];for(let i=0;i<100;i++){
        const t=performance.now();const reply=await fetch(${JSON.stringify(queryPath)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({page:1+i%2,pageSize:100,search:i%2?'BL-LARGE':''})});
        const text=await reply.text(), page=JSON.parse(text);if(!reply.ok||page.total!==(i%2?140:300))throw Error('wrong fixture page');
        times.push(performance.now()-t);sizes.push(new TextEncoder().encode(text).length);
      }return {times,sizes}})()`)
      console.log(JSON.stringify({ kind: 'mock-http', requests: latency.times.length, p95Ms: p95(latency.times), largestBytes: Math.max(...latency.sizes) }))
    }

    if (!process.argv.includes('--shipping-only')) await screenInvoicePerformance({ send, evaluate, until })
    const { profile } = await send('Profiler.stop')
    const nodes = profile.nodes.filter(({ callFrame }) =>
      /containerAllocations|invoiceContainerNumber|shipmentRoster|consecutiveSpans|BaseFormGridBoundary/.test(callFrame.functionName))
    const counts = Object.create(null)
    for (const { id, callFrame } of nodes) counts[id] = callFrame.functionName
    const selfSamples = Object.create(null)
    for (const [index, id] of profile.samples.entries()) if (counts[id])
      selfSamples[counts[id]] = (selfSamples[counts[id]] ?? 0) + profile.timeDeltas[index] / 1000
    console.log(JSON.stringify({ kind: 'browser-cpu-profile', selfSampledMs: selfSamples }))
    console.log('PASS shipping selection across cached pages')
  } finally {
    socket.removeEventListener('message', onRequest)
    await send('Fetch.disable')
  }
}

export async function screenInvoicePerformance({ send, evaluate, until }) {
  await evaluate("import('/tests/shipment-performance.fixture.tsx').then(module=>{window.shipmentPerformanceFixture=module})")
  await send('Performance.enable')
  const baseline = process.argv.includes('--window-baseline')
  const browserMetrics = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const f3Only = process.argv.includes('--f3-only')
  const focusOnly = f3Only || process.argv.includes('--focus-only')
  const diagnoseLayout = process.argv.includes('--diagnose-layout')
  const phaseOnly = process.argv.includes('--react-phase')
  const sizes = focusOnly ? [] : diagnoseLayout ? [251] : phaseOnly ? [251,1000] : [50, 250, 251, 1000]
  for (const count of sizes) for (const editable of diagnoseLayout ? [false] : [false, true]) {
    const table = "document.querySelector('[data-grid-id=shipment-performance-invoice]')"
    const scope = "document.querySelector('[data-shipment-performance-invoice]')"
    await evaluate(`window.invoiceStats=window.shipmentPerformanceFixture.mountInvoice(${count},${editable})`)
    await until('window.invoiceStats.commits>0 && ' + table + '?.querySelector(".invoice-container-gauge")', 'invoice graphics ' + count)
    await evaluate(`(async()=>{const wrap=${table}.querySelector('.base-grid-table-wrap');
      for (const top of [800,0]) {wrap.scrollTop=top;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}})()`)
    await send('HeapProfiler.collectGarbage')
    const { usedSize: heapBefore } = await send('Runtime.getHeapUsage')
    if (diagnoseLayout) await evaluate(`(()=>{const original=Element.prototype.getBoundingClientRect;
      window.layoutReads={toolbar:0,other:0};
      Element.prototype.getBoundingClientRect=function(){
        const bucket=new Error().stack.includes('fitToolbarPanel')?'toolbar':'other';
        window.layoutReads[bucket]++;
        return original.call(this);
      };
      window.restoreLayoutReads=()=>{Element.prototype.getBoundingClientRect=original};
    })()`)
    const before = await browserMetrics()
    const warmed = await evaluate('({...window.invoiceStats})')
    if (phaseOnly) {await send('Profiler.enable');await send('Profiler.start')}
    const observation = await evaluate(`(async()=>{
      const table=${table}, host=${scope}, frames=[],positions=[];
      const frame=()=>new Promise(requestAnimationFrame);
      const wrap=table.querySelector('.base-grid-table-wrap');
      const start=performance.now();for(let i=0;i<10;i++){
        wrap.scrollTop=i%2?0:Math.min(800,wrap.scrollHeight-wrap.clientHeight);
        await frame();frames.push(await frame());
        positions.push(wrap.scrollTop);
      }
      const layout=table.querySelectorAll('tbody tr[data-record-id]').length;
      const milliseconds=frames.slice(1).map((value,index)=>value-frames[index]);
      return {elapsedMs:performance.now()-start,framePairMs:milliseconds,scrollPositions:positions,rows:layout,
        gauges:table.querySelectorAll('.invoice-container-gauge').length,dom:host.querySelectorAll('*').length,...window.invoiceStats};
    })()`)
    await send('HeapProfiler.collectGarbage')
    const { usedSize: heapAfter } = await send('Runtime.getHeapUsage')
    assert.equal(observation.rows === count, (baseline && editable) || count <= 250)
    if (!baseline && count > 250) assert.ok(observation.rows <= 80, 'Rendering stays bounded by the viewport')
    assert.ok(observation.gauges > 0)
    const after = await browserMetrics()
    if (phaseOnly) {
      const {profile} = await send('Profiler.stop')
      const frames = new Map(profile.nodes.map(node=>[node.id,node.callFrame.functionName]))
      const parents = new Map(profile.nodes.flatMap(node=>(node.children??[]).map(child=>[child,node.id])))
      const tracked = /BillRosterDisplay|shipmentRoster|containerAllocations|fitToolbarPanel|BaseFormGridBoundary|gridDisplayValue|InvoiceContainerGauge|revealNavigationRow|invoiceCellSpans/
      const stacks = {}
      for (const [index, sample] of profile.samples.entries()) {
        const functions = new Set()
        for (let cursor = sample; cursor; cursor = parents.get(cursor)) {
          const name = frames.get(cursor) ?? ''
          if (tracked.test(name)) functions.add(name)
        }
        for (const name of functions) stacks[name] = (stacks[name]??0) + profile.timeDeltas[index]/1000
      }
      console.log(JSON.stringify({ kind:'react-phase',count,editable,warmed,
        scrollCommits:observation.commits-warmed.commits,scrollReactMs:observation.renderMs-warmed.renderMs,inclusiveSampledMs:stacks }))
    }
    if (!baseline && count > 250) {
      assert.deepEqual(observation.scrollPositions, Array.from({length:10}, (_, index) => index % 2 ? 0 : 800),
        'Reading a different merged row must not rescale the scroll position')
    }
    if (diagnoseLayout) console.log(JSON.stringify(await evaluate('window.restoreLayoutReads();window.layoutReads')))
    const metrics = Object.fromEntries(['LayoutCount', 'LayoutDuration', 'RecalcStyleCount', 'RecalcStyleDuration'].map(name => [name, after[name] - before[name]]))
    console.log(JSON.stringify({ kind: 'invoice-browser', count, editable, ...observation, ...metrics, heapBefore, heapAfter }))
  }
  if (!baseline && !diagnoseLayout && !phaseOnly) {
    if (!f3Only) {
    await evaluate('window.invoiceStats=window.shipmentPerformanceFixture.mountInvoice(1000,true,true)')
    const root = "document.querySelector('[data-grid-id=shipment-performance-invoice]')"
    const row = index => root + `?.querySelector('[data-record-id="item-${index}"]')`
    const gross = row(0) + "?.querySelector('[data-column=grossWeight]')"
    await until('window.invoiceStats.commits>0 && ' + gross, 'editable window loaded')
    await evaluate(gross + '.click()')
    await until("document.activeElement?.closest('tr')?.dataset.recordId==='item-0' && document.activeElement?.tagName==='INPUT'", 'first row editor receives focus')
    await evaluate('window.invoiceFocusedControl=document.activeElement;true')
    await send('Input.insertText', {text:'42'})
    await until("window.invoiceStats.gross==='42'",'draft value held by the invoice model')
    await evaluate(`(()=>{const wrap=${root}.querySelector('.base-grid-virtual-wrap');wrap.scrollTop=wrap.scrollHeight})()`)
    await until(row(999), 'last row appears in its window')
    assert.ok(await evaluate("document.activeElement===window.invoiceFocusedControl"), 'A scroll cannot replace the focused input')
    const retained = await evaluate(root + ".querySelectorAll('tr[data-record-id]').length")
    assert.ok(retained <= 80, 'Retaining the editor must not expand the intervening rows')
    await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13})
    await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13})
    await until("document.activeElement?.closest('tr')?.dataset.recordId==='item-1'",'Enter focuses the next data row across windows')
    assert.equal(await evaluate('window.invoiceStats.rowCount'), 1000)
    assert.equal(await evaluate('window.invoiceStats.gross'), '42')
    await evaluate(`(async()=>{const wrap=${root}.querySelector('.base-grid-virtual-wrap');
      const step=async top=>{wrap.scrollTop=top;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))};
      const cycle=async()=>{await step(wrap.scrollHeight);await step(0)};
      await cycle();window.invoiceScrollCycle=cycle;
    })()`)
    await send('HeapProfiler.collectGarbage')
    const heapStart = await send('Runtime.getHeapUsage')
    const domStart = await send('Memory.getDOMCounters')
    await evaluate('(async()=>{for(let i=0;i<10;i++)await window.invoiceScrollCycle()})()')
    await send('HeapProfiler.collectGarbage')
    const heapFinish = await send('Runtime.getHeapUsage')
    const domFinish = await send('Memory.getDOMCounters')
    console.log(JSON.stringify({kind:'invoice-warmed-ten-round-trips', heapStart:heapStart.usedSize, heapFinish:heapFinish.usedSize, domStart, domFinish}))
    await evaluate(`(()=>{
      const create=URL.createObjectURL;
      window.invoiceDownload=null;
      URL.createObjectURL=blob=>{
        if(blob.type.includes('spreadsheetml')) void blob.text().then(text=>{
          window.invoiceDownload={rows:[...text.matchAll(/<row r=/g)].length-2,tail:text.includes('BOX-199'),draft:text.includes('>42</t>')};
          URL.createObjectURL=create;
        });
        return create.call(URL,blob);
      };
      ${root}.querySelector('[aria-label="خروجی اکسل"]').click();
    })()`)
    await until('window.invoiceDownload', 'real XLSX generation')
    assert.deepEqual(await evaluate('window.invoiceDownload'),{rows:1000,tail:true,draft:true})
    await evaluate('delete window.invoiceScrollCycle;delete window.invoiceDownload;delete window.invoiceFocusedControl')
    await evaluate(`(()=>{
      const append=HTMLElement.prototype.append;
      HTMLElement.prototype.append=function(...children){
        append.apply(this,children);
        for(const child of children)if(child instanceof HTMLIFrameElement && child.title.includes('فاکتور مصنوعی')){
          child.contentWindow.print=()=>{
            const body=child.contentDocument.querySelector('tbody');
            window.invoicePrint={rows:body.rows.length,tail:body.lastElementChild.textContent.includes('BOX-199'),draft:body.firstElementChild.textContent.includes('42')};
            child.remove();
          };
          HTMLElement.prototype.append=append;
        }
      };
      ${root}.querySelector('[aria-label="چاپ سند"]').click();
    })()`)
    await until('window.invoicePrint', 'actual printable document')
    assert.deepEqual(await evaluate('window.invoicePrint'),{rows:1000,tail:true,draft:true})
    await evaluate('delete window.invoicePrint')
    console.log('PASS Excel and print retain all invoice rows and the offscreen draft value')
    await evaluate(`(()=>{
      window.invoicePdf=null;
      const create=URL.createObjectURL, fill=CanvasRenderingContext2D.prototype.fillText, labels=[];
      CanvasRenderingContext2D.prototype.fillText=function(text,...rest){
        if(/^BOX-[0-9]+$/.test(String(text))) labels.push(String(text));
        return fill.call(this,text,...rest);
      };
      URL.createObjectURL=blob=>{
        if(blob.type==='application/pdf') void blob.text().then(text=>{
          window.invoicePdf={pdf:text.startsWith('%PDF-'), pages:Number(text.match(/[/]Count ([0-9]+)/)?.[1]),
            rows:labels.length,tail:labels.at(-1),first:labels[0]};
          URL.createObjectURL=create;
          CanvasRenderingContext2D.prototype.fillText=fill;
        });
        return create.call(URL,blob);
      };
      ${root}.querySelector('[aria-label="دریافت PDF"]').click();
    })()`)
    await until('window.invoicePdf', 'actual PDF generation for all rows')
    assert.deepEqual(await evaluate('window.invoicePdf'), {pdf:true,pages:40,rows:1000,tail:'BOX-199',first:'BOX-0'})
    await evaluate('delete window.invoicePdf')
    console.log('PASS PDF renders all 1000 invoice rows from the complete dataset')
    await evaluate('window.invoiceStats=window.shipmentPerformanceFixture.mountInvoice(1000,true,true,true)')
    await until("window.invoiceStats.commits>0 && window.invoiceStats.review().some(issue=>issue.id==='item-999')", 'save validation reaches the offscreen record')
    assert.equal(await evaluate("window.invoiceStats.review().find(issue=>issue.id==='item-999').column"),'grossWeight')
    assert.equal(await evaluate('Boolean('+row(999)+')'), false)
    await evaluate('window.invoiceStats.reveal()')
    await until("document.activeElement?.closest('tr')?.dataset.recordId==='item-999' && document.activeElement?.getAttribute('aria-invalid')==='true'",
      'save validation reveals and focuses the invalid offscreen editor')
    console.log('PASS invoice save validation reveals the invalid offscreen last row')
    }
    await evaluate('window.shipmentPerformanceFixture.mountPostedInvoiceFixture().then(stats=>{window.postingFixture=stats})')
    const formMode = "document.querySelector('[data-shipment-performance-invoice] [data-runtime-mode]')"
    const edit = "document.querySelector('[data-shipment-performance-invoice] [data-runtime-action=edit]:enabled')"
    await until(edit,'synthetic invoice can enter actual edit mode')
    await evaluate(edit+'.click()')
    await until(formMode+"?.dataset.runtimeMode==='edit'",'actual invoice enters edit mode')
    const pressF3 = async () => {
      await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'F3',code:'F3',windowsVirtualKeyCode:114})
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'F3',code:'F3',windowsVirtualKeyCode:114})
    }
    await pressF3()
    await until("document.activeElement?.closest('tr')?.dataset.recordId==='posting-999' && document.activeElement?.getAttribute('aria-invalid')==='true'",
      'F3 blocks submission and focuses its invalid offscreen row')
    assert.equal(await evaluate('window.postingFixture.calls'),0)
    await send('Input.insertText',{text:'42'})
    await pressF3()
    await pressF3()
    await until("window.postingFixture.state==='posted' && "+formMode+"?.dataset.runtimeMode==='view'",'one accepted final submission returns to view')
    assert.deepEqual(await evaluate('window.postingFixture'),{calls:1,rows:1000,unique:1000,lastGross:'42',state:'posted'})
    console.log('PASS F3 validates and submits all 1000 invoice rows exactly once to the synthetic adapter')
    if (!f3Only) console.log('PASS scrolling retains the invoice editor and Enter advances using complete draft rows')
  }
  await evaluate('window.shipmentPerformanceFixture.unmountInvoice()')
  if (!f3Only) console.log('PASS synthetic invoice render thresholds in view and entry modes')
}


// Controlled acceptance lane. Structural CI remains valid independently of this result.
export async function assertControlledInvoicePerformance({send,evaluate,until,socket}) {
  const table = "document.querySelector('[data-grid-id=shipment-performance-invoice]')"
  const wrap = table + "?.querySelector('.base-grid-virtual-wrap')"
  await evaluate("window.invoiceStats=window.shipmentPerformanceFixture.mountInvoice(1000,true,true)")
  await until('window.invoiceStats.commits>0 && '+wrap,'controlled invoice viewport')
  const point=await evaluate(`(()=>{const box=${wrap}.getBoundingClientRect();return {x:Math.round(box.left+box.width*.6),y:Math.round(Math.min(innerHeight-25,box.top+box.height*.7))}})()`)
  const wheel = direction => send('Input.synthesizeScrollGesture',{...point,yDistance:direction*520,speed:650,gestureSourceType:'mouse'})
  await wheel(-1)
  assert.ok(await evaluate(wrap+'.scrollTop')>0,'Wheel gesture did not move the invoice table')
  await wheel(1)
  await send('HeapProfiler.collectGarbage')
  const heapBefore=(await send('Runtime.getHeapUsage')).usedSize
  const domBefore=await send('Memory.getDOMCounters')
  let onTrace
  const tracingComplete=new Promise(resolve=>{
    onTrace=({data})=>{
      const event=JSON.parse(data)
      if(event.method==='Tracing.tracingComplete')resolve(event.params)
    }
    socket.addEventListener('message',onTrace)
  })
  let frameEvents=[]
  let traceIssue
  try {
    await send('Tracing.start',{categories:'disabled-by-default-devtools.timeline.frame',transferMode:'ReturnAsStream'},true)
    for(let i=0;i<10;i++){await wheel(-1);await wheel(1)}
    await send('Tracing.end',{},true)
    let deadline
    let trace
    try {trace=await Promise.race([tracingComplete,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('Frame trace did not complete')),12000)})])}
    finally {clearTimeout(deadline);socket.removeEventListener('message',onTrace)}
    assert.ok(trace.stream&&!trace.dataLossOccurred,'Missing trace stream or incomplete frame data')
    let json=''
    try {
      let eof=false
      while(!eof){
        const part=await send('IO.read',{handle:trace.stream,size:1048576},true)
        json+=part.base64Encoded?Buffer.from(part.data,'base64').toString('utf8'):part.data
        eof=part.eof
      }
    } finally {await send('IO.close',{handle:trace.stream},true)}
    frameEvents=JSON.parse(json).traceEvents.filter(event=>['DrawFrame','DroppedFrame'].includes(event.name))
  } catch (error) {
    traceIssue=String(error.message)
    socket.removeEventListener('message',onTrace)
  }
  // Use explicit compositor events. A long requestAnimationFrame interval is not a dropped-frame count.
  const framesByThread=new Map()
  for(const event of frameEvents){
    if(event.name==='FramePresented')continue
    const key=event.pid+':'+event.tid
    const group=framesByThread.get(key)??[]
    group.push(event);framesByThread.set(key,group)
  }
  const frames=[...framesByThread.values()].sort((a,b)=>b.length-a.length)[0]??[]
  const drawn=frames.filter(event=>event.name==='DrawFrame')
  const dropped=frames.filter(event=>event.name==='DroppedFrame')
  const seconds=(frames.at(-1)?.ts-frames[0]?.ts)/1e6
  await send('HeapProfiler.collectGarbage')
  const heapAfter=(await send('Runtime.getHeapUsage')).usedSize
  const domAfter=await send('Memory.getDOMCounters')
  const input=await evaluate(`(()=>{const el=${table}.querySelector('td[data-column=grossWeight]');const r=el.getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
  await evaluate(`(()=>{window.invoiceEventTimes=[];window.invoiceEventObserver=new PerformanceObserver(list=>{
    for(const entry of list.getEntries())if(entry.name==='click'&&entry.interactionId)window.invoiceEventTimes.push(entry.duration);
  });window.invoiceEventObserver.observe({type:'event',durationThreshold:16});})()`)
  for(let i=0;i<30;i++){
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...input,button:'left',clickCount:1})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...input,button:'left',clickCount:1})
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  }
  const times=await evaluate('window.invoiceEventObserver.disconnect();window.invoiceEventTimes')
  const interaction=times.length ? p95(times) : null
  const result={kind:'controlled-invoice-acceptance',traceIssue,drawn:drawn.length,dropped:dropped.length,seconds,
    fps:drawn.length/seconds,dropRate:dropped.length/frames.length,heapGrowth:heapAfter/heapBefore-1,
    domBefore,domAfter,measuredClickEvents:times.length,interactionP95Ms:interaction}
  console.log(JSON.stringify(result))
  assert.ok(!traceIssue&&drawn.length>=120&&Number.isFinite(seconds)&&seconds>0, traceIssue??'Missing usable compositor frame trace')
  assert.ok(result.fps>=57&&result.dropRate<=.05,'Compositor frame budget exceeded')
  assert.ok(times.length>=20&&interaction<100,'Interaction timing evidence is missing or beyond 100 ms')
  assert.ok(result.heapGrowth<=.10,'Post-GC heap growth exceeded 10%')
  assert.ok(domAfter.nodes<=domBefore.nodes&&domAfter.jsEventListeners<=domBefore.jsEventListeners,'Live DOM or event listeners grew')
  console.log('PASS controlled invoice performance thresholds')
}