import assert from 'node:assert/strict'

export async function checkTradeBalances({ base, send, evaluate, until, clickTab }) {
  const origin = new URL(base)
  assert.ok(['http://127.1.0.1:5173','http://127.0.0.1:5173'].includes(origin.origin), 'Reports test requires the restored development preview')
  const session = await fetch(new URL('/api/auth/development-session', origin), { headers: { Origin: origin.origin } })
  assert.ok(session.ok, 'Development session is available')
  const { accessToken } = await session.json()
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    sessionStorage.setItem('accessToken', ${JSON.stringify(accessToken)});
    if (!sessionStorage.getItem('global-trade-workspace-v1')) sessionStorage.setItem('global-trade-workspace-v1',
      JSON.stringify({active:'reports',openTabs:['reports','inventory','partners']}));
    window.downloads = [];
    window.printedRows = [];
    const blob = URL.createObjectURL;
    URL.createObjectURL = (content) => {
      downloads.push({type:content.type,size:content.size});
      return blob(content);
    };
    const nativeAppend = Element.prototype.append;
    Element.prototype.append = function (...nodes) {
      nativeAppend.apply(this, nodes);
      for (const node of nodes) {
        if (node instanceof HTMLIFrameElement && node.style.position === 'fixed' && node.contentWindow)
          node.contentWindow.print = () => { printedRows.push(node.contentDocument.body.innerText); node.remove(); };
      }
    };
    const nativeFetch = window.fetch;
    window.fetch = (input, options) => {
      if (String(input).includes('/api/reports/partner-balances/sample-partner/entries/query')) {
        return Promise.resolve(Response.json({items:[{id:'sample-entry',date:'2025-02-01',description:'تسویه آزمایشی',
          debitIRR:0,creditIRR:0,debitUSD:10,creditUSD:0}],total:1,page:1,pageSize:100}));
      }
      if (String(input).split('?')[0].endsWith('/api/reports/partner-balances/query')) {
        const q = JSON.parse(options.body);
        const candidate = {id:'sample-partner', code:'1055', partner:'شریک آزمایشی', debitIRR:200, creditIRR:2400,
          balanceIRR:2200, debitUSD:10, creditUSD:58, balanceUSD:48, purchaseContributionUSD:50,
          importContributionUSD:8, settlementUSD:10};
        if (q.optionsColumn) return Promise.resolve(Response.json({items:[],total:0,filterValues:[candidate[q.optionsColumn]]}));
        const matches = (!q.search || [candidate.code,candidate.partner].some(value=>value.includes(q.search))) &&
          Object.entries(q.filters??{}).every(([key,filter])=>{
            if (!filter.selectedValues) return true;
            const selected = filter.selectedValues.includes('string:'+candidate[key]);
            return filter.selectionMode==='exclude' ? !selected : selected;
          });
        return Promise.resolve(Response.json({items:q.page===1&&matches?[candidate]:[],total:matches?1:0,page:q.page,pageSize:q.pageSize}));
      }
      return nativeFetch(input,options);
    };
  ` })
  await send('Page.navigate', { url: base + '/' })
  const active = '.form-tab-pane.active .trade-balance-report'
  const grid = `document.querySelector('${active} :is([data-grid-id=trade-stock],[data-grid-id=trade-warehouse-stock],[data-grid-id=trade-partner-balances])')`
  const header = column => `${grid}.querySelector('th[data-column="${column}"]')`
  const setSearch = async value => {
    await evaluate(`(() => {const e=${grid}.querySelector('input[type=search]');e.focus();e.select()})()`)
    if (value) await send('Input.insertText', { text: value })
    else for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', { type, key:'Backspace', code:'Backspace' })
    await until(`${grid}.querySelector('input[type=search]').value===${JSON.stringify(value)}`, 'report search receives the replacement text')
  }
  const checkGeometry = async firstColumn => {
    const resize = `${header(firstColumn)}.querySelector('.base-grid-resizer')`
    const before = Number(await evaluate(`${resize}.getAttribute('aria-valuenow')`))
    const {x,y} = await evaluate(`(() => {const r=${resize}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x-26,y,buttons:1})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x-26,y,button:'left',clickCount:1})
    await until(`Number(${resize}.getAttribute('aria-valuenow')) > ${before}`, firstColumn + ' resizes')
    return Number(await evaluate(`${resize}.getAttribute('aria-valuenow')`))
  }
  const reorder = async firstColumn => {
    const {x,y,targetX} = await evaluate(`(() => {
      const source=${header(firstColumn)}.getBoundingClientRect();
      const target=${header(firstColumn)}.nextElementSibling.getBoundingClientRect();
      return {x:source.x+source.width/2,y:source.y+source.height/2,targetX:target.x+target.width/3}
    })()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:targetX,y,buttons:1})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:targetX,y,button:'left',clickCount:1})
    await until(`${grid}.querySelector('th[data-column]').dataset.column!=='${firstColumn}'`, firstColumn + ' reorders')
  }
  for (const [tab, path, firstColumn] of [
    ['موجودی کالاها','stock','code'], ['موجودی انبار','warehouse-stock','warehouse'], ['حساب شرکا','partner-balances','code'],
  ]) {
    await clickTab(tab)
    await until(`${grid}?.dataset.gridId==='trade-${path}' && !!${grid}.querySelector('tbody tr[data-record-id]')`, tab + ' renders data')
    const record = `${grid}.querySelector('tbody tr[data-record-id]')`
    const sample = await evaluate(`${record}.querySelector('td[data-column="code"]').textContent.trim()`)
    await setSearch('NO-MATCH-ZZZ')
    await until(`!${record}`, tab + ' search excludes rows')
    await setSearch(sample)
    await until(`!!${record}`, tab + ' search restores matching rows')
    const list = path==='partner-balances' ? 'balanceUSD' : path==='stock' ? 'quantity' : 'valueUSD'
    assert.ok(await evaluate(`!!${record}.querySelector('td[data-column="${list}"]').textContent.trim()`))
    const width = await checkGeometry(firstColumn)

    await evaluate(`${header(firstColumn)}.querySelector('.excel-filter-trigger').click()`)
    await until("document.activeElement?.type==='search' && Boolean(document.activeElement.closest('[data-grid-filter-owner]'))", tab + ' filter owns search focus')
    const filter = "document.querySelector('[data-grid-filter-owner]')"
    await until(`!!${filter}.querySelector('.filter-values > label input')`, tab + ' loads SQL column values')
    await evaluate(`${filter}.querySelector('.filter-values-select-all input').click()`)
    await evaluate(`[...${filter}.querySelectorAll('button')].find(button=>button.textContent.trim()==='تأیید').click()`)
    await until(`!${record}`, tab + ' confirming column filter excludes rows')
    await evaluate(`${grid}.querySelector('[data-grid-tool=clearFilters] button').click()`)
    await until(`!!${record}`, tab + ' clearing filters reloads rows')
    await reorder(firstColumn)

    const before = await evaluate('downloads.length')
    for (const [tool, mime] of [['export','spreadsheetml'],['pdf','application/pdf']]) {
      const button = `${grid}.querySelector('[data-grid-tool=${tool}] button')`
      await until(`${button} && !${button}.disabled`, tab + ' ' + tool + ' available')
      await evaluate(`${button}.click()`)
      await until(`downloads.slice(${before}).some(blob=>blob.type.includes('${mime}')&&blob.size>100)`, tab + ' ' + tool + ' produces a file')
    }
    const printed = await evaluate('printedRows.length')
    await evaluate(`${grid}.querySelector('[data-grid-tool=print] button').click()`)
    await until(`printedRows.length>${printed} && printedRows.at(-1).includes(${JSON.stringify(sample)})`, tab + ' print contains report data')
    console.log(`PASS ${path} search, filter, width ${width}, reorder, Excel, PDF and print`)
  }
  await evaluate(`${grid}.querySelector('td[data-column="partner"] button').click()`)
  const detail = "document.querySelector('[data-grid-id=trade-partner-entries]')"
  await until(`${detail}?.querySelector('tbody tr[data-record-id]')?.textContent.includes('تسویه آزمایشی')`, 'Partner ledger shows posted detail')
  assert.ok(await evaluate(`['export','pdf','print'].every(tool=>${detail}.querySelector('[data-grid-tool='+tool+'] button'))`))
  const savedReports = await evaluate("Object.keys(localStorage).filter(key=>key.startsWith('trade-balances:'))")
  assert.ok(['stock','warehouse-stock','partner-balances'].every(path=>savedReports.some(key=>key.endsWith(':'+path))))
}
