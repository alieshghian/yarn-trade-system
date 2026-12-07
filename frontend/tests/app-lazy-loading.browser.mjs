import assert from 'node:assert/strict'
import { connectChromeDevTools } from './chrome-devtools.mjs'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { checkTradeBalances } from './trade-balances.scenarios.mjs'

// Run against `npm run preview`; the browser profile and workspace are disposable.
const base = process.env.APP_TEST_URL || 'http://127.0.0.1:4173'
const executable = process.env.FORM_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
assert.ok(executable, 'Install Chrome/Edge or set FORM_TEST_BROWSER')
const temporaryRoot = resolve(tmpdir())
const profile = resolve(await mkdtemp(join(temporaryRoot, 'yarn-lazy-test-')))
assert.ok(profile.startsWith(temporaryRoot + sep), 'Browser profile must remain in the temporary directory')
const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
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
    const deadline = new Error('CDP timeout: ' + method)
    const timer = setTimeout(() => { pending.delete(id); reject(deadline) }, 20000)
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
  const clickTab = async label => {
    const expression = `Array.from(document.querySelectorAll('.form-tabs > button')).find(button => Array.from(button.childNodes).some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim() === ${JSON.stringify(label)}))`
    await until(`!!(${expression})`, label + ' tab')
    await evaluate(`(${expression}).click()`)
  }
  if (process.argv.includes('--trade-circulation')) {
    const response = await fetch(base + '/api/auth/development-session', { headers: { Origin: base } })
    assert.ok(response.ok, 'restored development session')
    const { accessToken } = await response.json()
    assert.ok(accessToken)
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.origin === ${JSON.stringify(base)}) {
        sessionStorage.setItem('accessToken', ${JSON.stringify(accessToken)});
        sessionStorage.setItem('global-trade-workspace-v1', JSON.stringify({
          active:'partners',openTabs:['partners','reports','inventory','checks']
        }));
        window.reportDownloads = [];
        window.reportPrints = [];
        window.movementQueries = [];
        const request = window.fetch;
        window.fetch = (input, options) => {
          const url = new URL(typeof input === 'string' ? input : input.url, location.origin);
          if (url.pathname === '/api/reports/stock/activity/query')
            movementQueries.push(Object.fromEntries(url.searchParams));
          return request(input, options);
        };
        const createUrl = URL.createObjectURL;
        URL.createObjectURL = blob => {
          reportDownloads.push({type:blob.type,size:blob.size});
          return createUrl(blob);
        };
        const appendElements = Element.prototype.append;
        Element.prototype.append = function (...nodes) {
          appendElements.apply(this, nodes);
          for (const node of nodes) {
            if (node instanceof HTMLIFrameElement && node.style.position === 'fixed' && node.contentWindow)
              node.contentWindow.print = () => { reportPrints.push(node.contentDocument.body.innerText); node.remove(); };
          }
        };
      }
    ` })
    await send('Page.navigate', { url: base + '/' })
    const grid = id => `document.querySelector('[data-grid-id=${id}]')`
    const partnerRow = grid('trade-partner-balances') + "?.querySelector('tbody tr[data-record-id]')"
    await until(`!!(${partnerRow})`, 'partner balance rows')
    await evaluate(`(${partnerRow}).querySelector('td').click()`)
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 })
    await until(`!!${grid('trade-partner-entries')}`, 'Enter opens partner ledger')
    for (const [label, gridId] of [['تعهدات خرید و سررسید','trade-partner-commitments'],['گردش سود و زیان','trade-partner-profit']]) {
      await evaluate(`Array.from(document.querySelectorAll('nav button')).find(e=>e.textContent===${JSON.stringify(label)}).click()`)
      await until(`!!${grid(gridId)}`, label)
    }
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await until(`!${grid('trade-partner-profit')}`, 'Escape closes detail')
    await clickTab('موجودی انبار')
    const pickWarehouse = grid('trade-warehouse-activity') + "?.querySelector('input[type=checkbox][aria-label^=\"انتخاب انبار\"]')"
    await until(`!!(${pickWarehouse})`, 'warehouse selection')
    await evaluate(`(${pickWarehouse}).click()`)
    assert.ok(await evaluate(`(${pickWarehouse}).checked`))
    await until(`!!${grid('trade-warehouse-stock')}`, 'warehouse item table')
    await clickTab('موجودی کالاها')
    const productRow = grid('trade-stock') + "?.querySelector('tbody tr[data-record-id]')"
    await until(`!!(${productRow})`, 'goods balance rows')
    const stockColumns = ['incoming','outgoing','quantity','ordered','inTransit','customs','expected']
    assert.ok(await evaluate(`${JSON.stringify(stockColumns)}.every(id => !!${grid('trade-stock')}.querySelector('th[data-column='+id+']') && !!document.querySelector('[data-stock-total='+id+']'))`))
    await evaluate(`Array.from(${grid('trade-stock')}.querySelectorAll('tbody tr[data-record-id] .invoice-number-link')).find(cell=>cell.textContent==='1010').click()`)
    await until(`!!${grid('trade-stock-movements')}?.querySelector('tbody tr[data-record-id]')`, 'item movement ledger')
    const movementGrid = grid('trade-stock-movements')
    const movementPanel = "document.querySelector('.stock-movement-dialog')"
    const openMovement = `Array.from(${grid('trade-stock')}.querySelectorAll('tbody tr[data-record-id] .invoice-number-link')).find(cell=>cell.textContent==='1010').click()`
    assert.ok(await evaluate(`${movementPanel}.querySelector('h2').textContent.includes('کد کالا 1010') &&
      ['incoming','outgoing','balance','documentDate'].every(id=>${movementGrid}.querySelector('th[data-column='+id+']')) &&
      !${movementGrid}.querySelector('th[data-column=code],th[data-column=product]')`))
    assert.ok(await evaluate("!movementQueries[0].to && !movementQueries[0].from"))
    assert.deepEqual(await evaluate(`(()=>{
      const range=${movementPanel}.querySelector('.report-date-range');
      const toggles=range.querySelectorAll('input[type=checkbox]'), toggle=toggles[0];
      const start=range.querySelector('.stock-date-bound[aria-label="از"] .laboratory-dual-date');
      return { toggles:toggles.length, checked:toggle.checked, onRight:toggle.getBoundingClientRect().left>start.getBoundingClientRect().right,
        disabled:Array.from(range.querySelectorAll('input.system-date-segment')).every(segment=>segment.disabled) };
    })()`), { toggles:1, checked:false, onRight:true, disabled:true }, 'one checkbox right of From enables both dates')
    assert.ok(await evaluate(`(()=>{const toolbar=${movementGrid}.querySelector('.grid-toolbar');
      return toolbar.querySelector('[data-toolbar-part=title]').getBoundingClientRect().bottom <=
        toolbar.querySelector('.grid-search-panel').getBoundingClientRect().top;
    })()`), 'search is below the title within the same toolbar')
    await until(`['incoming','outgoing','balance'].every(id=>{
      const column=${movementGrid}.querySelector('th[data-column='+id+']');
      const total=${movementGrid}.querySelector('.stock-ledger-summary-strip [data-stock-total='+id+']'), heading=column.querySelector('.column-heading');
      const cell=${movementGrid}.querySelector('td[data-column='+id+']');
      return total && !column.contains(total) && total.getBoundingClientRect().bottom<=heading.getBoundingClientRect().top+1 &&
        Math.abs(total.getBoundingClientRect().right-column.getBoundingClientRect().right)<1 &&
        total.querySelectorAll('output').length===2 && !total.textContent.includes('کیلوگرم') &&
        parseFloat(getComputedStyle(total).fontSize)>parseFloat(getComputedStyle(cell).fontSize) && Number(getComputedStyle(total).fontWeight)>=700;
    })`,'bold numeric totals align from the right, outside the column headings')
    assert.ok(await evaluate(`(()=>{const label=${movementGrid}.querySelector('.stock-ledger-total-labels');
      const color=${movementGrid}.querySelector('th[data-column=color]');
      return Math.abs(label.getBoundingClientRect().right-color.getBoundingClientRect().right)<1 &&
        [...label.children].map(node=>node.textContent).join('|')==='جمع کل:|جمع فیلترشده:';
    })()`))
    const drag = async (x,y,toX,toY) => {
      await send('Input.dispatchMouseEvent',{ type:'mouseMoved',x,y })
      await send('Input.dispatchMouseEvent',{ type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1 })
      await send('Input.dispatchMouseEvent',{ type:'mouseMoved',x:toX,y:toY,button:'left',buttons:1 })
      await send('Input.dispatchMouseEvent',{ type:'mouseReleased',x:toX,y:toY,button:'left',buttons:0,clickCount:1 })
    }
    const verifyIndependentGrid = async gridHost => {
      const grip = gridHost + ".querySelector('th[data-column]:last-child .base-grid-resizer')";
      await until('!!' + grip, 'last column has the standard resize grip');
      await evaluate(grip + ".scrollIntoView({block:'nearest',inline:'nearest'})");
      await evaluate(`{ const wrap=${gridHost}.querySelector('.base-grid-table-wrap'); wrap.scrollLeft = getComputedStyle(wrap).direction === 'rtl' ? -wrap.scrollWidth : wrap.scrollWidth; }`);
      const dimensions = () => evaluate('(()=>{const grid=' + gridHost + ';const table=grid.querySelector(\'.base-grid-table\');' +
        "const measure=node=>node.getBoundingClientRect().toJSON();const columns=[...table.querySelectorAll('th[data-column]')];" +
        "return {table:measure(table),widths:columns.map(column=>measure(column).width),toolbar:measure(grid.querySelector('.grid-toolbar')),rtl:getComputedStyle(table).direction==='rtl'};})()");
      const before = await dimensions();
      const point = await evaluate('(()=>{const r=' + grip + '.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');
      const hit = await evaluate(`(()=>{const node=document.elementFromPoint(${point.join(',')});const wrap=${gridHost}.querySelector('.base-grid-table-wrap');
        return [node?.className,node?.closest('th')?.dataset.column,wrap.getBoundingClientRect().left,wrap.clientLeft,wrap.scrollLeft]})()`)
      assert.match(String(hit[0]),/base-grid-resizer/,'actual last-column separator is reachable '+JSON.stringify({gridHost,point,hit}));
      await drag(...point,point[0]+(before.rtl?28:-28),point[1]);
      const after = await dimensions();
      assert.ok(after.table.width<before.table.width-12,'last column detaches the data table ' + JSON.stringify({gridHost,before,after}));
      assert.deepEqual(after.toolbar,before.toolbar,'the title, search and tools keep their rectangle');
      assert.ok(after.widths.slice(0,-1).every((width,index)=>Math.abs(width-before.widths[index])<1.1),'other columns keep their visible widths');
      assert.equal(await evaluate(gridHost+".querySelector('[data-grid-width-handle]')===null"),true);
    };
    const panelSize = () => evaluate(`[...${movementPanel}.getClientRects()].map(r=>[r.width,r.height])[0]`)
    const beforeSize = await panelSize()
    const handlePoint = id => evaluate(`(()=>{const r=${movementPanel}.querySelector('[data-report-resize-handle="${id}"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
    const grip = await handlePoint('window:bottom-left')
    assert.ok(await evaluate(`document.elementFromPoint(${grip.join(',')})?.matches('[data-report-resize-handle="window:bottom-left"]')`), 'resize handle is reachable')
    await drag(...grip, grip[0]+45, grip[1]-35)
    const shrunk = await panelSize()
    assert.ok(shrunk[0]<beforeSize[0] && shrunk[1]<beforeSize[1], 'pointer resizes window width and height ' + JSON.stringify({beforeSize,shrunk}))
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'ArrowLeft', code:'ArrowLeft', windowsVirtualKeyCode:37 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'ArrowLeft', code:'ArrowLeft', windowsVirtualKeyCode:37 })
    const keyboardSize = await panelSize()
    assert.ok(keyboardSize[0]>shrunk[0], 'keyboard resizes window')
    for (const [edge, dx, dy, fixed, grow] of [['left',-20,0,1,true],['right',-20,0,1,false],['top',0,20,0,false],['bottom',0,20,0,true]]) {
      const before = await panelSize()
      const point = await handlePoint('window:' + edge)
      await drag(...point,point[0]+dx,point[1]+dy)
      const after = await panelSize()
      assert.equal(after[fixed],before[fixed],edge+' grip keeps the other dimension fixed')
      assert.equal(after[1-fixed]>before[1-fixed],grow,edge+' grip changes its dimension')
    }
    const savedSize = await panelSize()
    const titleHeader = movementPanel + ".querySelector('.form-document-dialog-header')"
    const headerColor = `getComputedStyle(${titleHeader}).backgroundColor`
    const startingColor = await evaluate(headerColor)
    const bodyColor = `getComputedStyle(${movementPanel}.querySelector('.stock-movement-frame')).backgroundColor`
    const initialBodyColor = await evaluate(bodyColor)
    assert.ok(await evaluate(`[...${movementPanel}.querySelectorAll('.laboratory-calendar-label')].every(label=>label.getBoundingClientRect().top >= ${titleHeader}.getBoundingClientRect().bottom)`), 'calendar captions clear the title')
    await evaluate(`${movementPanel}.querySelector('button[aria-label="تنظیمات فرم"]').click()`)
    assert.equal(await evaluate(`getComputedStyle(${movementPanel}).outlineStyle`),'solid')
    assert.ok(await evaluate("document.querySelector('.stock-movement-dialog > [data-report-resize-handle]') !== null"));
    const tableViewport = movementGrid + ".querySelector('.base-grid-table-wrap')";
    const findControl = (scope, label) => `Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})`
    const changeColor = async (target, color) => {
      await evaluate(`${movementPanel}.querySelector('button[aria-label="تنظیمات فرم"]')?.click()`)
      await until(`!!${movementPanel}.querySelector('.operational-settings-tools')`, 'settings mode is rendered')
      await evaluate(`(()=>{const node=${target},r=node.getBoundingClientRect();
        node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+8,clientY:r.top+8}));
      })()`)
      const appearance = "document.querySelector('.designer-context-menu [data-grid-submenu=appearance]')"
      await until(`!!${appearance}`, 'shared appearance menu opens')
      const selectedRegion = await evaluate("document.querySelector('.designer-context-menu strong').textContent")
      await evaluate(`${appearance}.click()`)
      const background = findControl("document.querySelector('[data-context-group=appearance]')", 'رنگ پس‌زمینه…')
      await until(`!!(${background})`, 'shared background command is visible')
      await evaluate(`(${background}).click()`)
      const swatch = "document.querySelector('.excel-color-popover [aria-label=\"#0070c0\"]')"
      await until(`!!${swatch}`, 'shared Excel palette opens')
      await evaluate(`${swatch}.click()`)
      await until(`${color}==='rgb(0, 112, 192)'`, 'preview applies to ' + selectedRegion)
    }
    await changeColor(movementPanel + ".querySelector('.stock-report-dates')", bodyColor)
    await evaluate(`(${findControl(movementPanel, 'خروج بدون ذخیره')}).click()`)
    await until(`${bodyColor}===${JSON.stringify(initialBodyColor)}`, 'cancel restores the original form color')
    await changeColor(titleHeader, headerColor)
    await evaluate(`(${findControl(movementPanel, 'خروج بدون ذخیره')}).click()`)
    await until(`${headerColor}===${JSON.stringify(startingColor)}`, 'cancel restores the original header color')
    await changeColor(titleHeader, headerColor)
    await evaluate(`(${findControl(movementPanel, 'ذخیره تنظیمات')}).click()`)
    await verifyIndependentGrid(movementGrid);
    const scrollLayout = await evaluate(`(()=>{const viewport=${tableViewport};
      const table=viewport.querySelector('table');
      return {scroll:viewport.scrollWidth,client:viewport.clientWidth,mode:getComputedStyle(viewport).overflowX,
        table:table.getBoundingClientRect().width,minimum:table.style.minWidth};
    })()`)
    assert.ok((parseFloat(scrollLayout.minimum)>scrollLayout.client || scrollLayout.scroll<=scrollLayout.client) && scrollLayout.mode==='auto',
      'when the columns fit, the inset table has no horizontal overflow ' + JSON.stringify(scrollLayout))
    const ledgerTotals = '[data-stock-total=incoming]'
    const total = await evaluate(`${movementGrid}.querySelector('${ledgerTotals} [data-total=all]').textContent`)
    assert.ok(await evaluate(`!!${movementGrid}.querySelector('[data-stock-total=balance] [data-total=filtered]')`))
    await evaluate(`${movementPanel}.querySelector('[aria-label="نوع گردش"] input').click()`)
    await until(`movementQueries.at(-1)?.movement==='outgoing' && ${movementGrid}.querySelector('${ledgerTotals} [data-total=filtered]').textContent.endsWith('۰') && !${movementGrid}.querySelector('tbody tr[data-record-id]')`, 'outgoing filter changes rows and totals')
    assert.equal(await evaluate(`${movementGrid}.querySelector('${ledgerTotals} [data-total=all]').textContent`),total)
    await evaluate(`${movementPanel}.querySelector('[aria-label="نوع گردش"] input').click()`)
    await until(`!!${movementGrid}.querySelector('tbody tr[data-record-id]')`, 'both movement types are available again')
    const tableWrap = movementGrid + ".querySelector('.base-grid-table-wrap')"
    await evaluate(`${tableWrap}.scrollTop=90`)
    assert.ok(await evaluate(`${tableWrap}.scrollTop>0 && ${movementPanel}.scrollTop===0`), 'the table scrolls within its own viewport')
    await evaluate(`${tableWrap}.scrollTop=0`)
    await evaluate(`${movementPanel}.querySelector('[aria-label="فیلترهای گردش"] button').click()`)
    const filter = "document.querySelector('.shared-excel-filter-menu')"
    await until(`!!${filter}?.querySelector('.filter-values > label input')`, 'top warehouse shortcut opens the standard filter with values')
    assert.ok(await evaluate(`(()=>{const r=${filter}.getBoundingClientRect();return ${filter}.contains(document.elementFromPoint(r.left+20,r.top+20))})()`), 'warehouse choices are above the modal')
    await evaluate(`${filter}.querySelector('.filter-values-select-all input').click();`)
    await evaluate(`(${findControl(filter, 'تأیید')}).click()`)
    await until(`!${movementGrid}.querySelector('tbody tr[data-record-id]') && ${movementGrid}.querySelector('${ledgerTotals} [data-total=filtered]').textContent.endsWith('۰')`, 'the warehouse filter also updates filtered totals')
    assert.equal(await evaluate(`${movementGrid}.querySelector('${ledgerTotals} [data-total=all]').textContent`),total)
    await evaluate(`${movementGrid}.querySelector('[data-grid-tool=clearFilters] button').click()`)
    await until(`!!${movementGrid}.querySelector('tbody tr[data-record-id]')`, 'standard filter reset restores ledger rows')
    const columnGrip = `${movementGrid}.querySelector('th[data-column=date] .base-grid-resizer')`
    const beforeWidth = await evaluate(`Number(${columnGrip}.getAttribute('aria-valuenow'))`)
    const colPoint = await evaluate(`(()=>{const r=${columnGrip}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
    await drag(...colPoint, colPoint[0]-24, colPoint[1])
    const savedWidth = await evaluate(`Number(${columnGrip}.getAttribute('aria-valuenow'))`)
    assert.ok(savedWidth>beforeWidth, 'shared column handle resizes the ledger')
    const reorder = await evaluate(`(()=>{
      const source=${movementGrid}.querySelector('th[data-column=date]').getBoundingClientRect();
      const target=${movementGrid}.querySelector('th[data-column=reference]').getBoundingClientRect();
      return [source.x+source.width/2,source.y+source.height/2,target.x+target.width/3,source.y+source.height/2];
    })()`)
    await drag(...reorder)
    await until(`${movementGrid}.querySelector('th[data-column]').dataset.column==='reference'`, 'column order changes')
    await evaluate(`${movementGrid}.querySelector('[data-toolbar-part=columns] summary').click()`)
    const colorVisibility = "Array.from(document.querySelectorAll('.grid-column-visibility-list label')).find(label=>label.textContent.trim()==='رنگ')?.querySelector('input')"
    await until(`!!(${colorVisibility})`, 'standard column visibility chooser')
    await evaluate(`(${colorVisibility}).click(); ${movementGrid}.querySelector('[data-toolbar-part=columns] summary').click()`)
    await until(`!${movementGrid}.querySelector('th[data-column=color]')`, 'column visibility changes')
    const dateGroup = label => `${movementPanel}.querySelector('.stock-date-bound[aria-label="${label}"]')`
    const dateAppearance = editor => evaluate(`(()=>{
      const root=${editor}; const selectors=['.laboratory-calendar-label','.system-date-field','.system-date-segment.day','.system-date-toggle','.laboratory-date-conversion'];
      const read=node=>{const box=node.getBoundingClientRect(),style=getComputedStyle(node);
        return {width:box.width,height:box.height,fontSize:style.fontSize,weight:style.fontWeight,outline:style.outlineStyle,
          border:style.borderTopWidth,shadow:style.boxShadow,selection:getComputedStyle(node,'::selection').backgroundColor};};
      return [read(root),...selectors.flatMap(selector=>[...root.querySelectorAll(selector)].map(read))];
    })()`)
    const selectedWithoutOutline = `(()=>{
      const part=document.activeElement, style=getComputedStyle(part);
      return part.value.length>0&&part.selectionStart===0&&part.selectionEnd===part.value.length&&
        style.outlineStyle==='none'&&style.borderTopWidth==='0px'&&style.boxShadow==='none'&&
        getComputedStyle(part,'::selection').backgroundColor==='rgb(197, 233, 208)';
    })()`
    const pressEnter = async () => {
      await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 })
      await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 })
    }
    await until(`!!${dateGroup('از')}.querySelector('input[type=checkbox]:enabled')`, 'first transaction date loads')
    const firstMovement = await evaluate(`fetch('/api/reports/stock/activity/first-date?' + new URLSearchParams(Object.entries(movementQueries[0])),
      {headers:{Authorization:'Bearer '+sessionStorage.getItem('accessToken')}}).then(response => response.json())`)
    assert.match(firstMovement.firstDate, /^\d{4}-\d{2}-\d{2}$/)
    await evaluate(`${dateGroup('از')}.querySelector('input[type=checkbox]').click()`)
    await until(`movementQueries.at(-1)?.from===${JSON.stringify(firstMovement.firstDate)} && !!movementQueries.at(-1)?.to`, 'one checkbox sends the first movement date and today')
    let ledgerDateAppearance
    for (const [label, parameter] of [['از','from'],['تا','to']]) {
      if (label === 'تا') await evaluate(`${dateGroup(label)}.querySelector('[data-calendar-entry=active] input.day:enabled').focus()`)
      const activeSegment = segment => `document.activeElement===${dateGroup(label)}.querySelector('[data-calendar-entry=active] input.${segment}')`
      await until(activeSegment('day'), label + ' checkbox activates day entry')
      assert.ok(await evaluate(selectedWithoutOutline),'activating a date selects the displayed day without an outline')
      if (label === 'از') {
        ledgerDateAppearance = await dateAppearance(dateGroup(label) + ".querySelector('.laboratory-dual-date')")
        const calendarSwitch = dateGroup(label) + ".querySelector('.laboratory-date-conversion')"
        await evaluate(`${calendarSwitch}.click()`)
        await until(`${activeSegment('day')} && !!document.activeElement.closest('.calendar-gregorian')`, 'switch makes Gregorian entry active')
        assert.ok(await evaluate(selectedWithoutOutline),'Gregorian day uses the same green selection')
        await evaluate(`${calendarSwitch}.click()`)
        await until(`${activeSegment('day')} && !!document.activeElement.closest('.calendar-persian')`, 'switch returns to Jalali entry')
      }
      await send('Input.insertText',{text:'1'})
      await pressEnter()
      await until(activeSegment('month'), 'one-digit day advances on Enter')
      assert.ok(await evaluate(selectedWithoutOutline),'Enter selects the month with the shared green highlight')
      await send('Input.insertText',{text:'01'})
      await pressEnter()
      await until(activeSegment('year'), 'Enter advances from the month to the year')
      assert.ok(await evaluate(selectedWithoutOutline), 'Enter selects the year with the shared green highlight')
      await send('Input.insertText',{text:'1400'})
      await pressEnter()
      await until(`movementQueries.at(-1)?.${parameter}==='2021-03-21'`, label + ' date refreshes the selected item')
    }
    await evaluate(`{ const toggle=${dateGroup('از')}.querySelector('input[type=checkbox]'); toggle.focus(); toggle.click(); }`)
    await until("!movementQueries.at(-1)?.from && !movementQueries.at(-1)?.to", 'unchecking removes both date limits')
    await until(`!!${movementGrid}.querySelector('tbody tr[data-record-id]')`, 'unfiltered ledger is restored')
    await evaluate(`${movementPanel}.querySelector('.form-document-dialog-close').focus()`)
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await until(`!${movementPanel}`, 'ledger closes')
    await evaluate(openMovement)
    await until(`!!${movementGrid}.querySelector('tbody tr[data-record-id]')`, 'ledger reopens')
    assert.deepEqual(await panelSize(), savedSize, 'window size persists')
    assert.ok(await evaluate(movementGrid+".querySelector('table').style.width!=='100%'"),'last column sizing persists')
    assert.equal(await evaluate(headerColor), 'rgb(0, 112, 192)', 'saved appearance survives reopening')
    assert.equal(await evaluate(`Number(${columnGrip}.getAttribute('aria-valuenow'))`), savedWidth)
    assert.equal(await evaluate(`${movementGrid}.querySelector('th[data-column]').dataset.column`), 'reference')
    assert.ok(await evaluate(`!${movementGrid}.querySelector('th[data-column=color]')`), 'column visibility persists')
    const ledgerFileCount = await evaluate('reportDownloads.length')
    for (const [tool, mime] of [['export','spreadsheetml'],['pdf','application/pdf']]) {
      await evaluate(`${movementGrid}.querySelector('[data-grid-tool=${tool}] button').click()`)
      await until(`reportDownloads.slice(${ledgerFileCount}).some(file=>file.type.includes('${mime}')&&file.size>100)`, 'ledger creates ' + tool)
    }
    const ledgerPrintCount = await evaluate('reportPrints.length')
    await evaluate(`${movementGrid}.querySelector('[data-grid-tool=print] button').click()`)
    await until(`reportPrints.length>${ledgerPrintCount} && reportPrints.at(-1).includes('مانده (کیلوگرم)')`, 'ledger prints its own data')
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await until(`!!${grid('trade-item-warehouses')}?.querySelector('tbody tr[data-record-id]')`, 'warehouse detail for selected item')
    assert.ok(await evaluate(`['incoming','outgoing','quantity'].every(id=>!!${grid('trade-item-warehouses')}.querySelector('th[data-column='+id+']')) && !${grid('trade-item-warehouses')}.querySelector('th[data-column=ordered]')`))
    const stockLayout = await evaluate(`(()=>{
      const top = ${grid('trade-stock')}, bottom = ${grid('trade-item-warehouses')};
      const tools = ['export','print','pdf','clearFilters'];
      return {
        separated:top.getBoundingClientRect().bottom <= bottom.getBoundingClientRect().top + 1,
        detailVisible:bottom.querySelector('tbody tr[data-record-id]').getBoundingClientRect().bottom <= bottom.getBoundingClientRect().bottom,
        tools:[top,bottom].every(table=>tools.every(tool=>table.querySelector('[data-grid-tool='+tool+'] button')))
      };
    })()`)
    assert.deepEqual(stockLayout, { separated:true, detailVisible:true, tools:true }, 'both standard tables fit and have independent toolbar controls')
    const reportSplit = `${grid('trade-stock')}.closest('.form-composition-split')`
    const splitHeights = () => evaluate(`[...${reportSplit}.children].map(node=>node.getBoundingClientRect().height)`)
    const initialSplit = await splitHeights()
    const splitPoint = await evaluate(`(()=>{const r=${reportSplit}.querySelector('.base-form-splitter').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
    await drag(...splitPoint, splitPoint[0], splitPoint[1]-24)
    const draggedSplit = await splitHeights()
    assert.ok(draggedSplit[0]<initialSplit[0] && draggedSplit[2]>initialSplit[2])
    assert.ok(Math.abs((initialSplit[0]+initialSplit[2])-(draggedSplit[0]+draggedSplit[2]))<1, 'splitter transfers height between grids')
    await evaluate(`${reportSplit}.querySelector('.base-form-splitter').focus()`)
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'ArrowDown', code:'ArrowDown', windowsVirtualKeyCode:40 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'ArrowDown', code:'ArrowDown', windowsVirtualKeyCode:40 })
    const keyboardSplit=await splitHeights()
    assert.ok(keyboardSplit[0]>draggedSplit[0] && keyboardSplit[2]<draggedSplit[2])

    await verifyIndependentGrid(grid('trade-stock'))
    await verifyIndependentGrid(grid('trade-item-warehouses'))
    const reportFrame = `${grid('trade-stock')}.closest('.operational-form-frame')`
    await evaluate(`${reportFrame}.querySelector('button[aria-label="تنظیمات فرم"]').click()`)
    const exterior = () => evaluate(`${reportFrame}.getBoundingClientRect().toJSON()`)
    const originalFrame = await exterior()
    assert.ok(await evaluate(`getComputedStyle(${reportFrame}).outlineStyle==='solid'`), 'settings show the shared green form outline')
    for (const [edge, dx, dy] of [['left',26,0],['right',-26,0],['top',0,20],['bottom',0,-20]]) {
      const before = await exterior()
      const point = await evaluate(`(()=>{const r=${reportFrame}.querySelector('[aria-label="Resize form ${edge}"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
      assert.equal(await evaluate(`document.elementFromPoint(${point.join(',')})?.getAttribute('aria-label')`), 'Resize form ' + edge)
      await drag(...point,point[0]+dx,point[1]+dy)
      const after = await exterior()
      assert.ok(dx ? after.width < before.width && after.height === before.height : after.height < before.height && after.width === before.width, 'the report frame resizes from ' + edge + ' ' + JSON.stringify({before,after}))
    }
    await evaluate(`Array.from(${reportFrame}.querySelectorAll('button')).find(button=>button.textContent==='خروج بدون ذخیره').click()`)
    assert.deepEqual(await exterior(), originalFrame, 'cancel restores the prior report frame')
    for (const id of ['trade-stock','trade-item-warehouses']) {
      for (const [tool, mime] of [['export','spreadsheetml'],['pdf','application/pdf']]) {
        const count = await evaluate('reportDownloads.length')
        await evaluate(`${grid(id)}.querySelector('[data-grid-tool=${tool}] button').click()`)
        await until(`reportDownloads.slice(${count}).some(file=>file.type.includes('${mime}')&&file.size>100)`, id + ' creates ' + tool)
      }
      const count = await evaluate('reportPrints.length')
      await evaluate(`${grid(id)}.querySelector('[data-grid-tool=print] button').click()`)
      await until(`reportPrints.length>${count} && reportPrints.at(-1).includes('${id === 'trade-stock' ? 'جمع در انتظار ورود' : 'کد انبار'}')`, id + ' prints its own data')
    }
    await evaluate("Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='سفارش و حمل همهٔ کالاها').click()")
    await until(`${grid('trade-stock-pipeline')}?.textContent.includes('سفارش و حمل همهٔ کالاها')`, 'pipeline includes goods without stock')
    await evaluate(`${grid('trade-stock-pipeline')}.closest('[role=dialog]').querySelector('.form-document-dialog-close').focus()`)
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await until(`!${grid('trade-stock-pipeline')}`, 'pipeline closes before using another report')
    await clickTab('مدیریت چک')
    await until("document.body.innerText.includes('گردش چک')", 'check circulation report')
    const state = "document.querySelector('.form-tab-pane.active select')"
    await evaluate(`(()=>{const e=${state};e.value='bank';e.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await until(`${grid('trade-checks')}?.textContent.includes('نزد بانک')`, 'check report bank view')
    await until(`${grid('trade-checks')}?.previousElementSibling?.classList.contains('invoice-summary-strip')`, 'bank report totals have loaded before resizing')
    await verifyIndependentGrid(grid('trade-checks'))
    for (const route of ['persons', 'brands', 'warehouses', 'yarns', 'dispatchOrders']) {
      await evaluate(`window.dispatchEvent(new CustomEvent('open-operational-form',{detail:${JSON.stringify(route)}}))`)
      const definitionGrid = "document.querySelector('.form-tab-pane.active .base-grid-boundary')"
      await until(`!!${definitionGrid}?.querySelector('th[data-column]:last-child .base-grid-resizer')`, route + ' uses the shared grid-width controls')
      await verifyIndependentGrid(definitionGrid)
    }
    const purchaseTarget = await send('Target.createTarget', { url: 'about:blank' }, true)
    session = (await send('Target.attachToTarget', { targetId: purchaseTarget.targetId, flatten: true }, true)).sessionId
    await send('Runtime.enable')
    await send('Page.enable')
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.origin === ${JSON.stringify(base)}) sessionStorage.setItem('accessToken', ${JSON.stringify(accessToken)});
    ` })
    await send('Page.navigate',{url:base+'/?form=commerce'})
    const purchase = "document.querySelector('[data-registered-yarn-purchase-preview]')"
    await until(`!!${purchase}?.querySelector('[data-runtime-action=create]:enabled')`, 'registered purchase is ready')
    await evaluate(`${purchase}.querySelector('[data-runtime-action=create]:enabled').click()`)
    const purchaseDate = purchase + ".querySelector('[data-field-id=invoiceDate] .laboratory-dual-date')"
    const purchaseDay = purchaseDate + ".querySelector('input.day:enabled')"
    await until(`!!${purchaseDay}`, 'approved purchase date is editable')
    await evaluate(`${purchaseDay}.focus()`)
    assert.ok(await evaluate(selectedWithoutOutline), 'purchase date uses the same green text selection')
    const approvedDateAppearance = await dateAppearance(purchaseDate)
    assert.equal(ledgerDateAppearance.length,approvedDateAppearance.length)
    const dateDifferences = []
    for (const [index, approved] of approvedDateAppearance.entries()) {
      const {width,height,...style} = ledgerDateAppearance[index]
      const {width:approvedWidth,height:approvedHeight,...approvedStyle} = approved
      if (Math.abs(width-approvedWidth)>=.11 || Math.abs(height-approvedHeight)>=.11 ||
        JSON.stringify(style)!==JSON.stringify(approvedStyle))
        dateDifferences.push({index,ledger:ledgerDateAppearance[index],purchase:approved})
    }
    assert.deepEqual(dateDifferences,[],'ledger and approved purchase date dimensions and appearance match')
    assert.deepEqual(errors, [])
    console.log('PASS restored partner ledger, commitments, profit, warehouse selection, goods drill-down and checks')
  } else if (process.argv.includes('--trade-balances')) {
    await checkTradeBalances({ base, send, evaluate, until, clickTab })
    assert.deepEqual(errors, [])
  } else {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.search.includes('demo=1') && !sessionStorage.getItem('global-trade-workspace-v1'))
      sessionStorage.setItem('global-trade-workspace-v1', JSON.stringify({active:'dashboard',openTabs:['dashboard','formLaboratory','settings','persons','brands','yarns','purchaseOrders','commerce','users','dataBackup','businessContract']}));
    const realFetch = window.fetch;
    window.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.endsWith('/api/user-settings') && (!options?.method || options.method === 'GET'))
        return Promise.resolve(new Response(JSON.stringify({preferredLanguage:'fa',sessionTimeoutMinutes:30,theme:'system',compactMode:false,fontFamily:'vazirmatn',fontSize:'normal'}), {status:200,headers:{'Content-Type':'application/json'}}));
      if (url.endsWith('/api/business-contract') && (!options?.method || options.method === 'GET'))
        return Promise.resolve(Response.json({contract:null,hasOperationalTransactions:false,state:'Missing',partners:[],investors:[]}));
      if (url.includes('/api/')) return Promise.resolve(new Response('{}', {status:503,headers:{'Content-Type':'application/json'}}));
      return realFetch(input, options);
    };
  ` })
  await send('Page.navigate', { url: base + '/?demo=1' })
  await until("document.querySelector('.form-tabs > button.active')?.textContent.includes('داشبورد')", 'restored dashboard')
  await until("document.querySelector('[data-grid-id=dashboard-recent-purchases] tbody tr[data-record-id]')?.textContent.includes('PUR-2024-003')", 'dashboard sample purchases use the shared grid')
  assert.ok(await evaluate("['clearFilters','pdf','print','export'].every(id=>document.querySelector('[data-grid-id=dashboard-recent-purchases] [data-grid-tool='+id+'] button'))"),'dashboard shows the shared toolbar')
  assert.equal(await evaluate("document.querySelectorAll('.form-tabs > button').length"), 11, 'restored tabs remain visible')
  const resources = () => evaluate("performance.getEntriesByType('resource').map(entry => entry.name)")
  let loaded = await resources()
  assert.ok(!loaded.some(url => /\/assets\/(?:FormLaboratoryPage|UserSettingsPage|PersonsPage|BrandsPage|YarnsOperationalRoute|ApprovedYarnsPage|YarnsPage|PurchaseOrdersPage|CommercePage|UsersPage|DataBackupPage|BusinessContractPage)-/.test(url)), 'inactive restored tabs do not fetch their pages at startup')
  console.log('PASS restored inactive tabs do not load their page code')

  await clickTab('تنظیمات کاربر')
  await until("!!document.querySelector('.form-tab-pane.active .settings-page [data-preference=theme]')", 'settings page')
  loaded = await resources()
  assert.ok(loaded.some(url => /\/assets\/UserSettingsPage-/.test(url)), 'settings code loads on selection')
  const input = "document.querySelector('.form-tab-pane.active .settings-page [data-preference=theme]')"
  await evaluate(`(()=>{const e=${input};e.value='ocean';e.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await until(`${input}.value === 'ocean'`, 'unsaved settings value')
  await clickTab('داشبورد')
  await clickTab('تنظیمات کاربر')
  assert.equal(await evaluate(`${input}.value`), 'ocean', 'switching tabs preserves the mounted page and unsaved input')
  console.log('PASS page code loads on selection and tab state survives switching')

  await send('Network.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Network.setBlockedURLs', { urls: ['*FormLaboratoryPage-*.js'] })
  await clickTab('آزمایشگاه فرم‌ها')
  await until("document.querySelector('.form-tab-pane.active [role=alert]')?.textContent.includes('بارگیری این صفحه انجام نشد')", 'page load error')
  await clickTab('تنظیمات کاربر')
  assert.equal(await evaluate(`${input}.value`), 'ocean', 'a failed page load keeps other tabs and their unsaved state available')
  assert.ok(errors.every(error => /Failed to fetch dynamically imported module.*FormLaboratoryPage-/.test(error)), 'only the intentionally blocked import may fail')
  errors.length = 0
  await send('Network.setBlockedURLs', { urls: [] })
  console.log('PASS an unavailable page leaves other tabs and their state usable')

  const designId = 'form-laboratory.persons-synthetic'
  await send('Page.navigate', { url: base + '/?demo=1&formDesign=' + encodeURIComponent(designId) })
  await until(`document.querySelector('.form-tab-pane.active .laboratory-form-access input')?.value.includes(${JSON.stringify('formDesign=' + designId)})`, 'direct laboratory address')
  loaded = await resources()
  assert.ok(loaded.some(url => /\/assets\/FormLaboratoryPage-/.test(url)), 'laboratory code loads when directly opened')
  for (const [label, moduleName] of [
    ['تعریف اشخاص', 'PersonsPage'], ['تعریف برند', 'BrandsPage'], ['تعریف نخ', 'YarnsOperationalRoute'],
    ['سفارش خرید نخ', 'PurchaseOrdersPage'], ['خرید نخ', 'CommercePage'], ['تعریف کاربران', 'UsersPage'],
    ['تهیه و بازخوانی اطلاعات', 'DataBackupPage'], ['قرارداد و قواعد کسب‌وکار', 'BusinessContractPage'],
  ]) {
    await clickTab(label)
    await until(`performance.getEntriesByType('resource').some(entry => entry.name.includes('/assets/${moduleName}-'))`, moduleName + ' code')
    await until("!!document.querySelector('.form-tab-pane.active > :not([role=status])')", moduleName + ' page')
    assert.equal(await evaluate("document.querySelector('.form-tab-pane.active')?.textContent.includes('بارگیری این صفحه انجام نشد')"), false, moduleName + ' renders without a page load error')
    if (moduleName === 'PersonsPage') {
      const persons = '.form-tab-pane.active .persons-page'
      await until(`document.querySelectorAll('${persons} .base-grid-boundary :is([data-toolbar-part=columns],[data-toolbar-part=expand],[data-toolbar-part=reset],[data-grid-tool=export]) svg').length===4 && !!document.querySelector('${persons} tbody tr.is-selected')`, 'Persons production toolbar and rows')
      const golden = JSON.parse(await readFile(new URL('./persons-golden-geometry.json', import.meta.url)))
      await send('Emulation.setDeviceMetricsOverride', golden.capture)
      const measure = () => evaluate(`(async () => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        const p = document.querySelector('${persons}');
        const get = selector => p.querySelector(selector);
        const bounds = selector => get(selector).getBoundingClientRect();
        const origin = p.getBoundingClientRect();
        const footer = bounds('.shortcut-bar');
        return {
          headerHeight: bounds('thead th').height, headingHeight: bounds('.column-heading').height,
          headingFontSize: getComputedStyle(get('.column-title')).fontSize,
          headingPadding: getComputedStyle(get('.column-title')).padding,
          filterWidth: bounds('.excel-filter-trigger').width,
          rowHeight: bounds('tbody tr').height, toolbarHeight: bounds('.grid-toolbar').height,
          toolbarOffset: bounds('.grid-toolbar').top - origin.top,
          formHeaderOffset: bounds('.person-section-head').top - origin.top,
          formHeaderHeight: bounds('.person-section-head').height, editorHeight: bounds('.person-editor').height,
          modeBadgeInlineEndInset: bounds('.mode-badge').left - origin.left,
          fieldHeight: bounds('[data-field=personCode]').height,
          fieldOffset: bounds('[data-field=personCode]').top - origin.top,
          fieldLabelFontSize: getComputedStyle(get('.person-code-field > span')).fontSize,
          footerVisible: footer.bottom <= innerHeight && footer.top >= 0,
          footerBottomInset: origin.bottom - footer.bottom
        };
      })()`)
      const editorMetrics = ['formHeaderOffset','formHeaderHeight','editorHeight','fieldHeight','fieldOffset','fieldLabelFontSize','footerVisible','footerBottomInset']
      const preserved = geometry => Object.fromEntries(editorMetrics.map(key => [key, geometry[key]]))
      const currentEditor = await measure()
      assert.deepEqual(preserved(currentEditor), preserved(golden.measurements), 'Golden Persons desktop geometry')
      assert.ok(currentEditor.modeBadgeInlineEndInset > golden.measurements.modeBadgeInlineEndInset && await evaluate(`!!document.querySelector('${persons} [data-form-document-header] .mode-badge')`), 'Mode badge stays inside the shared inset header')
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('${persons} .base-grid-boundary :is([data-toolbar-part=columns],[data-toolbar-part=expand],[data-toolbar-part=reset],[data-grid-tool=export]) :is(button,summary)')].filter(tool => {
        const r = tool.getBoundingClientRect();
        return !tool.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }).map(tool => tool.dataset.toolbarPart)`), [], 'Application inbox rail leaves all Persons toolbar controls clickable')
      const verifiedGrid = await measure()
      assert.ok(verifiedGrid.headerHeight >= 40 && verifiedGrid.filterWidth > 0 && verifiedGrid.toolbarHeight > 42,
        'Persons production shared table geometry')
      console.log('PASS Persons Golden editor geometry survives the shared toolbar')
      const shortcut = `document.querySelector('${persons} .shortcut-settings button')`
      await evaluate(`${shortcut}.click()`)
      await until(`${shortcut}.getAttribute('aria-expanded')==='true'`, 'Production shortcut popup')
      await clickTab('داشبورد')
      await clickTab('تعریف اشخاص')
      assert.equal(await evaluate(`${shortcut}.getAttribute('aria-expanded')`), 'false', 'Switching tabs closes Persons shortcut settings')
      console.log('PASS Persons shortcuts close on application tab switches')
      if (process.env.PERSONS_PRODUCTION_SCREENSHOT) {
        const screenshot = await send('Page.captureScreenshot', { format: 'png' })
        await writeFile(process.env.PERSONS_PRODUCTION_SCREENSHOT, Buffer.from(screenshot.data, 'base64'))
      }
      await evaluate(`document.querySelector('${persons} button[aria-label="تنظیمات فرم"]').click()`)
      await until(`!!document.querySelector('${persons} .operational-settings-tools')&&!document.querySelector('${persons} .shortcut-settings [aria-expanded="true"]')`, 'Persons production appearance settings')
      await evaluate(`[...document.querySelectorAll('${persons} .operational-settings-header-actions button')].find(button=>button.textContent==='خروج بدون ذخیره').click()`)
      for (const width of [760, 480]) {
        await send('Emulation.setDeviceMetricsOverride', { ...golden.capture, width, height: 800 })
        const available = await evaluate(`(async () => {
          await new Promise(requestAnimationFrame);
          const p = document.querySelector('${persons}');
          const fields = p.querySelector('.person-form-grid');
          const code = fields.querySelector('[data-field=personCode]');
          const toolbar = p.querySelector('.grid-toolbar');
          const footer = p.querySelector('.shortcut-bar');
          return {
            columns: getComputedStyle(fields).gridTemplateColumns.split(' ').length,
            codeUsable: code.getBoundingClientRect().width > 80,
            actionsContained: toolbar.scrollWidth <= toolbar.clientWidth,
            footerReachable: (() => { footer.scrollIntoView({ block: 'end' }); return footer.getBoundingClientRect().top < innerHeight; })()
          };
        })()`)
        assert.deepEqual(available, { columns: width <= 520 ? 1 : 2, codeUsable:true, actionsContained:true, footerReachable:true }, `Persons responsive layout at ${width}px`)
      }
      await send('Emulation.setDeviceMetricsOverride', golden.capture)
      console.log('PASS Persons fields, toolbar and footer remain reachable at both narrow widths')
    }
    if (moduleName === 'BusinessContractPage') {
      const create = "document.querySelector('.form-tab-pane.active [data-create-action=true]')"
      const save = "document.querySelector('.form-tab-pane.active [data-save-action=true]')"
      await until(`!!${create}`, 'Missing contract offers Create')
      await evaluate(`${create}.click()`)
      await until(`!!${save} && !${create}`, 'New contract offers Save')
      await evaluate(`${save}.nextElementSibling.click()`)
      await until(`!!${create} && !${save}`, 'Cancel discards draft and retains contract tab')
      console.log('PASS Business Contract Create and Cancel keep the operational tab usable')
    }
  }
  console.log('PASS all remaining page modules load when selected')
  assert.deepEqual(errors, [], 'browser must not report uncaught exceptions')
  console.log('PASS direct form address opens the requested laboratory form')
  }
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({id: ++sequence, method:'Browser.close'}))
  else browser.kill()
  await new Promise(resolveExit => { if (browser.exitCode !== null) resolveExit(); else { browser.once('exit', resolveExit); setTimeout(resolveExit, 5000) } })
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}
