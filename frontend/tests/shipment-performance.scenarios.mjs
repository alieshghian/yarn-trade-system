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

    if (process.argv.includes('--screen-requests')) {
      const latency = await evaluate(`(async()=>{const times=[], sizes=[];for(let i=0;i<100;i++){
        const t=performance.now();const reply=await fetch(${JSON.stringify(queryPath)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({page:1+i%2,pageSize:100,search:i%2?'BL-LARGE':''})});
        const text=await reply.text(), page=JSON.parse(text);if(!reply.ok||page.total!==(i%2?140:300))throw Error('wrong fixture page');
        times.push(performance.now()-t);sizes.push(new TextEncoder().encode(text).length);
      }return {times,sizes}})()`)
      console.log(JSON.stringify({ kind: 'mock-http', requests: latency.times.length, p95Ms: p95(latency.times), largestBytes: Math.max(...latency.sizes) }))
    }

    await screenInvoicePerformance({ send, evaluate, until })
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
  for (const count of [50, 250, 251, 1000]) for (const editable of [false, true]) {
    const table = "document.querySelector('[data-grid-id=shipment-performance-invoice]')"
    const scope = "document.querySelector('[data-shipment-performance-invoice]')"
    await evaluate(`window.invoiceStats=window.shipmentPerformanceFixture.mountInvoice(${count},${editable})`)
    await until('window.invoiceStats.commits>0 && ' + table + '?.querySelector(".invoice-container-gauge")', 'invoice graphics ' + count)
    await send('HeapProfiler.collectGarbage')
    const { usedSize: heapBefore } = await send('Runtime.getHeapUsage')
    const observation = await evaluate(`(async()=>{
      const table=${table}, host=${scope}, frames=[];
      const frame=()=>new Promise(requestAnimationFrame);
      const wrap=table.querySelector('.base-grid-table-wrap');
      const start=performance.now();for(let i=0;i<10;i++){
        wrap.scrollTop=i%2?0:Math.min(800,wrap.scrollHeight-wrap.clientHeight);
        await frame();frames.push(await frame());
      }
      const layout=table.querySelectorAll('tbody tr[data-record-id]').length;
      const milliseconds=frames.slice(1).map((value,index)=>value-frames[index]);
      return {elapsedMs:performance.now()-start,framePairMs:milliseconds,rows:layout,
        gauges:table.querySelectorAll('.invoice-container-gauge').length,dom:host.querySelectorAll('*').length,...window.invoiceStats};
    })()`)
    await send('HeapProfiler.collectGarbage')
    const { usedSize: heapAfter } = await send('Runtime.getHeapUsage')
    assert.equal(observation.rows === count, editable || count <= 250)
    assert.ok(observation.gauges > 0)
    console.log(JSON.stringify({ kind: 'invoice-browser', count, editable, ...observation, heapBefore, heapAfter }))
  }
  await evaluate('window.shipmentPerformanceFixture.unmountInvoice()')
  console.log('PASS synthetic invoice render thresholds in view and entry modes')
}
