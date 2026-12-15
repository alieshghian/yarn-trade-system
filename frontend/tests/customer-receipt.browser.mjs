import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { connectChromeDevTools } from './chrome-devtools.mjs'

// Serve the development frontend at its registered sale route. All API traffic is
// blocked at the browser network layer; the UI receives only the fixtures below.
const origin = process.env.FORM_TEST_URL || 'http://127.1.0.1:5173'
const chrome = process.env.FORM_TEST_BROWSER || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync)
assert.ok(chrome, 'Chrome or Edge is required for receipt browser verification')
const profile = await mkdtemp(join(tmpdir(), 'yarn-receipt-test-'))
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-gpu',
  '--disable-background-networking', '--remote-debugging-port=0', '--window-size=1600,1000',
  '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

function installFixtures() {
  const viewOnly = new URLSearchParams(location.search).has('receiptViewOnly')
  const permissions = viewOnly ? ['finance.view'] : ['finance.view', 'finance.create', 'finance.post', 'checks.view', 'checks.create',
    'persons.view', 'sales.view', 'sales.create', 'warehouses.view', 'dashboard.view', 'commerce.view']
  const payment = {id:'00000000-0000-4000-8000-000000000307', number:'PAY-307', date:'2026-01-01',
    person:'گیرنده آزمون', total:1200, rowVersion:'AAAAAAAAAAE=', reversed:false}
  if (new URLSearchParams(location.search).get('form')==='payments') permissions.push('finance.edit','center.approve','center.transfer','center.withdraw')
  sessionStorage.setItem('accessToken', 'isolated-browser-test')
  sessionStorage.setItem('permissions', JSON.stringify(permissions))
  localStorage.setItem('language', 'fa')
  const customer = { id: '00000000-0000-4000-8000-000000000101', code: '101', name: 'مشتری آزمون' }
  const recipient = { id: '00000000-0000-4000-8000-000000000702', code: '702', name: 'صاحب حساب آزمون' }
  const saleId = '00000000-0000-4000-8000-000000000201'
  const receiptPath = '/api/finance/customer-receipts'
  const json = (body, status = 200) => Response.json(body, { status })
  const documents = viewOnly ? [JSON.parse(sessionStorage.getItem('receiptTestPosted'))] : []
  const photos = new Map()
  let losePost = new URLSearchParams(location.search).get('form')==='sales'
  let loseUpload = losePost
  window.receiptUploads = []
  window.receiptRequests = []
  window.directoryScopes = []
  const day = offset => {
    const now = new Date()
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()+offset)).toISOString().slice(0,10)
  }
  window.testDay = day
  window.fetch = async (target, options = {}) => {
    const url = new URL(target instanceof Request ? target.url : target, location.href)
    const path = url.pathname
    const method = options.method || 'GET'
    const centerPath='/api/finance/center-deposits'
    if(path===centerPath+'/centers'&&url.searchParams.has('centerId'))return json([
      {id:'company',company:true,name:'صندوق شرکت',code:'99'},{id:'agent',company:false,name:'صندوق مرکز',code:'10'}])
    if(path===centerPath+'/balances/sample')return json([{dueIRR:-1200}])
    if(path===centerPath+'/payment/confirm'&&method==='POST'){window.received=true;return new Response(null,{status:204})}
    if(path===centerPath+'/centers')return json({company:true,centers:[{id:'sample',code:'1',name:'مرکز نمونه'}]})
    if(path===centerPath+'/query'){
      const q=JSON.parse(options.body)
      if(q.outputIds&&window.revoke){window.denials++;return new Response(null,{status:403})}
      if(q.outputIds){window.verifiedExports=(window.verifiedExports??0)+1;return new Response(null,{status:204})}
      const items=url.searchParams.has('orderId')?[{id:'payment',lineNumber:1,recipient:'گیرنده نمونه',nationalCode:'0123456789',amount:1200,paidOn:day(-1)}]:
        [{id:'order',centerId:'sample',center:'مرکز نمونه',total:1200,count:1,confirmed:0,paid:1200,remaining:1200}]
      return json({items,total:1,page:1,pageSize:25,outputPolicy:'finance:rows'})
    }
    const payments='/api/finance/payments'
    if(path===payments+'/query')return json({items:[payment],total:1,page:1,pageSize:25})
    if(path===payments+'/'+payment.id)return json({header:payment,lines:[{id:'cash',method:'Cash',amount:1200}]})
    if(path===payments+'/'+payment.id+'/reversal'&&method==='POST'){
      window.reversal=JSON.parse(options.body)
      payment.reversed=true
      return json({id:payment.id})
    }
    if (path === '/api/user-access') return json({ id: customer.id, displayName: 'Receipt test',
      email: 'receipt@example.test', roles: ['Administrator'], preferredLanguage: 'fa', permissions })
    if (path === '/api/sales/entry-view') return json({ document: { id: saleId, saleNumber: 'S-TEST',
      saleDate: day(-5), customerId: customer.id, warehouseId: customer.id,
      rowVersion: 'AAAAAAAAAAE=', status: 'Posted', release: { stage: 'Issued' }, items: [] } })
    if (path === '/api/sales/reserve-number') return json({number:'S-TEST-NEXT',sellerId:null})
    if (path.startsWith('/api/master-data/persons/')) return json({id:customer.id, personCode:customer.code, displayName:customer.name})
    if (path.endsWith('/receipt-buyers/'+customer.id) || path.endsWith('/buyers/'+customer.id)) return json(customer)
    if (path === receiptPath+'/latest') return json(documents.at(-1)??null)
    if (path === receiptPath+'/customer-position') return json({balanceIRR:'0'})
    if (path === receiptPath+'/next-number') return json({number:'D1001'})
    if (path === receiptPath+'/cheque-branches') return json([{branchCode:'1100101',branchName:'تهران مرکزی'}])
    if (path === receiptPath+'/cheque-accounts' || path === receiptPath+'/cheque-banks') return json([])
    if (path === '/api/system-lookups/persons' && url.searchParams.get('q')==='702') return json({items:[recipient],total:1})
    if (path.includes('/system-lookups/') && path.includes('by-code')) return json(customer)
    if (path.includes('/system-lookups/')) return json({ items: [customer], total: 1, page: 1, pageSize: 25 })
    if (path === receiptPath && method === 'POST') {
      const body = JSON.parse(options.body)
      window.receiptRequests.push(body)
      const previous = documents.find(d=>d.requestId===body.requestId)
      if (previous) return json(previous)
      const bankThird=body.lines.filter(line=>line.method==='ThirdPartyBankTransfer').reduce((n,line)=>n+line.amountIRR,0)
      const saved = { ...body, id: crypto.randomUUID(), documentNumber: 'R-TEST',
        saleNumber: body.saleId ? 'S-TEST' : null, customerName: customer.name,
        baseDate: body.saleId ? day(-5) : body.documentDate,
        totalIRR: body.lines.reduce((sum, line) => sum + line.amountIRR, 0),
        cashIRR: bankThird?0:2000, bankIRR: bankThird, thirdPartyBankIRR:bankThird, checkIRR: bankThird?0:3000,
        checkCount: bankThird?0:2, checkWeightedDays: body.saleId ? 35 : 30,
        checkWeightedDate: day(30), weightedDays: body.saleId ? 23 : 18, weightedDate: day(18),
        lines: body.lines.map((line, i) => ({...line, id: crypto.randomUUID(), lineNumber: i+1,
          depositRecipientName:line.depositRecipientId===recipient.id?recipient.name:null,
          checkId: line.method.endsWith('Check') ? crypto.randomUUID() : null})) }
      documents.push(saved)
      sessionStorage.setItem('receiptTestPosted',JSON.stringify(saved))
      if (losePost) {
        losePost=false
        throw new TypeError('Fixture: receipt response lost')
      }
      return json(saved)
    }
    if (path === receiptPath) return json({items:documents, total:documents.length, page:1, pageSize:25})
    if (path === receiptPath+'/query' && method === 'POST') {
      const scope = url.searchParams.get('saleId')
      window.directoryScopes.push(scope)
      const query = JSON.parse(options.body)
      const items = documents.filter(d=>(!scope||d.saleId===scope)&&d.documentNumber.includes(query.search||''))
      return json({items,total:items.length,page:query.page,pageSize:query.pageSize})
    }
    if (path.startsWith(receiptPath+'/checks/')) {
      const checkId = path.split('/')[5]
      const list = photos.get(checkId) ?? []
      if (method === 'POST') {
        const info = { id: crypto.randomUUID(), originalFileName:options.body.get('file').name,
          description:options.body.get('description') }
        list.push(info)
        photos.set(checkId,list)
        window.receiptUploads.push([documents[0].lines.find(l => l.checkId === checkId)?.checkNumber,info.originalFileName])
        if (loseUpload && window.receiptUploads.length===2) {
          loseUpload=false
          throw new TypeError('Fixture: photo response lost')
        }
        return json(info)
      }
      return json(list)
    }
    if (path.startsWith(receiptPath + '/')) {
      const document = documents.find(d => d.id === path.slice(receiptPath.length + 1))
      return document ? json(document) : json({}, 404)
    }
    if (path === '/api/work-items' || path.includes('menu-registration')) return json([])
    if (path === '/api/purchases') return json({items:[],total:0})
    if (path === '/api/presence/heartbeat') return json({})
    return json({error: 'No synthetic fixture for ' + method + ' ' + path}, 404)
  }
}

let socket, sessionId, sequence = 0
const pending = new Map()
const errors = []
function send(method, params = {}) {
  const id = ++sequence
  const timer = AbortSignal.timeout(15000)
  return new Promise((resolve, reject) => {
    const fail = () => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }
    timer.addEventListener('abort', fail, { once: true })
    pending.set(id, msg => {
      timer.removeEventListener('abort', fail)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
    })
    socket.send(JSON.stringify({id, method, params, sessionId}))
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true})
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
async function until(expression, label) {
  const deadline = Date.now()+18000
  while (Date.now()<deadline) {
    if (await evaluate(expression)) return
    await pause(80)
  }
  throw new Error(label + '\n' + JSON.stringify(errors) + '\n' +
    await evaluate('JSON.stringify({focus:document.activeElement?.outerHTML.slice(0,400),text:document.body.innerText.slice(-1800)})'))
}
let receipt
const button = (text, scope = 'document') =>
  `[...(${scope}?.querySelectorAll('button')??[])].find(b => b.getClientRects().length && !b.disabled && b.textContent.includes(${JSON.stringify(text)}))`
async function click(expression, label) {
  await until(`Boolean(${expression})`, label)
  await evaluate(`(${expression}).click()`)
}
async function key(keyName) {
  const code = {Enter:13,Tab:9,F3:114}[keyName]
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', {type, key:keyName,code:keyName,windowsVirtualKeyCode:code})
}
async function typeValue(expression, value) {
  await evaluate(`{const input=${expression}; input.focus(); input.select()}`)
  await send('Input.insertText', {text:value})
  await key('Tab')
}

async function runReceipt(mode) {
  const field = (row, name, tag='input') =>
    `${receipt}.querySelectorAll('[data-receipt-row]')[${row}].querySelector('[data-receipt-cell=${name}] ${tag}')`
  const geometry = await evaluate(`['.cr-header','table','.cr-breakdown'].map(selector=>{
    const r=${receipt}.querySelector(selector).getBoundingClientRect();return [r.top,r.bottom,r.width]})`)
  assert.ok(geometry.every(([top,bottom,width])=>bottom>top && width>0) &&
    geometry[0][1]<=geometry[1][0]+1 && geometry[1][1]<=geometry[2][0]+1,'header, payment rows and breakdown render in vertical order')
  const dayInput = `${receipt}.querySelector('[data-calendar-entry=active] input.system-date-segment.day:not(:disabled)')`
  await until(`!!(${dayInput})`, 'editable receipt date')
  await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
  await evaluate(`(${dayInput}).focus()`)
  await until(`document.activeElement===(${dayInput})`, 'day segment focused')
  for (const segment of ['month','year']) {
    await key('Enter')
    await until(`document.activeElement.matches('.system-date-segment.${segment}')`, 'date Enter to '+segment)
  }
  await key('Enter')
  await until(`document.activeElement.dataset.field === '${mode==='sales'?'receipt-description':'receipt-customer'}'`,'Enter exits date to the next writable field')
  if (mode === 'finance') {
    await until(`!!${receipt}.querySelector('[data-receipt-buyer] [data-field="receipt-customer"]:not(:disabled)')`, 'customer field ready')
    await send('Input.insertText',{text:'101'})
    await until(`document.activeElement.dataset.field==='receipt-customer' && document.activeElement.value==='101' && Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')`, 'search while focus stays in receipt customer field')
    await key('Enter')
  }
  const firstAmount=field(0,'amount')
  await evaluate(`${firstAmount}.focus()`)
  const originalCell=await evaluate(`JSON.stringify(${firstAmount}.closest('td').getBoundingClientRect())`)
  await send('Input.insertText',{text:'3544443'})
  await until("document.querySelector('.rial-amount-preview:popover-open')?.innerText.includes('۳٬۵۴۴٬۴۴۳')",'large rial preview with grouped Persian digits')
  assert.match(await evaluate("document.querySelector('.rial-amount-preview').innerText"),/تومان.*۳ ریال/)
  assert.equal(await evaluate(`JSON.stringify(${firstAmount}.closest('td').getBoundingClientRect())`),originalCell,'preview does not move the row')
  await typeValue(firstAmount,'2000')
  await until("!document.querySelector('.rial-amount-preview:popover-open')",'amount preview closes on focus change')
  for (const [row, kind, amount, number, days] of [
    [1,'Check','1000','11001',10], [2,'ThirdPartyCheck','2000','22002',40],
  ]) {
    await click(button('افزودن ردیف',receipt),'add receipt line')
    await evaluate(`{const select=${field(row,'kind','select')}; select.value='${kind}'; select.dispatchEvent(new Event('change',{bubbles:true}))}`)
    await typeValue(field(row,'amount'),amount)
    await typeValue(field(row,'checkNumber'),number)
    const due = await evaluate(`new Intl.DateTimeFormat('fa-IR-u-nu-latn',{timeZone:'UTC',year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(testDay(${days})))`)
    await typeValue(field(row,'dueDate'),due)
    await typeValue(field(row,'bank'),'Test bank')
    if(row===1){
      await typeValue(field(row,'branchCode'),'1100101')
      await until(`Boolean(document.getElementById(${field(row,'branchCode')}.getAttribute('list'))?.querySelector('option[value="1100101"]'))`,'official branch through code suggestions')
      await evaluate(`${field(row,'branchCode')}.blur()`)
      await until(`${field(row,'branch')}.value==='تهران مرکزی'`,'official branch name fills from the exact code')
      assert.equal(await evaluate(`document.activeElement===${field(row,'branch')}`),true,'late branch lookup preserves keyboard focus')
    }
    if (kind === 'ThirdPartyCheck') await typeValue(field(row,'owner'),'Separate drawer')
    if (row === 2) await typeValue(field(row,'sayadNumber'),'1234567890123456')
    await evaluate(`(async()=>{
      window.BarcodeDetector = class {
        async detect() { return [{rawValue:'۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۷'}] }
      };
      const fileInput=${field(row,'photo')}, canvas=document.createElement('canvas');
      canvas.width=1;canvas.height=1;
      const ctx=canvas.getContext('2d');ctx.fillStyle='${row===1?'red':'blue'}';ctx.fillRect(0,0,1,1);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      const transfer=new DataTransfer();
      transfer.items.add(new File([blob],'${number}.png',{type:'image/png'}));
      fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('change',{bubbles:true}));
    })()`)
    if (row === 1) await until(`${field(row,'sayadNumber')}?.value==='1234567890123457'`,'cheque photo fills a unique Sayad code')
    else assert.equal(await evaluate(`${field(row,'sayadNumber')}.value`),'1234567890123456','photo preserves the manually entered code')
  }
  const normalized = `${receipt}.innerText.replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[,٬]/g,'')`
  const offset = mode==='sales' ? 5 : 0
  for (const [label,days] of [['checksDue',30+offset],['allDue',18+offset]]) {
    const text = `${receipt}.querySelector('[data-receipt-total=${label}] dd').innerText.replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c))`
    await until(`(${text}).endsWith('${days} روز')`,'displayed '+label+' maturity '+days)
  }
  await until(`(${normalized}).includes('5000')`,'displayed receipt total before POST')
  await click(button('ذخیره پیش‌نویس',receipt),'save local receipt draft')
  await until(`(${receipt}.innerText).includes('پیش‌نویس روی این دستگاه ذخیره شد')`,'draft confirmation')
  assert.equal(await evaluate('window.receiptRequests.length'),0,'draft leaves the server untouched')
  if (mode==='finance') {
    await send('Page.reload')
    await until(`${receipt}?.innerText.includes('ادامهٔ پیش‌نویس')`,'restored standalone draft')
    assert.equal(await evaluate(`${field(2,'owner')}.value`),'Separate drawer')
    await evaluate(`${field(2,'owner')}.focus()`)
    await key('F3')
  } else {
    await click(button('ثبت دریافت',receipt),'post receipt')
    for (const reason of ['receipt response lost','photo response lost']) {
      await until(`${receipt}.innerText.includes('${reason}')`, reason)
      await click(button('ادامهٔ ثبت',receipt),'retry after '+reason)
    }
  }
  await until('window.receiptUploads.length===2','both row photos uploaded')
  const attempts = await evaluate('window.receiptRequests')
  const [submitted] = attempts
  if(mode==='sales') assert.deepEqual(attempts,[submitted,submitted],'lost response retries the identical frozen request, photo retry never reposts')
  assert.equal(submitted.customerId,'00000000-0000-4000-8000-000000000101')
  assert.equal(submitted.saleId,mode==='sales'?'00000000-0000-4000-8000-000000000201':null)
  assert.deepEqual(submitted.lines.map(l=>[l.method,l.amountIRR]),[['Cash',2000],['Check',1000],['ThirdPartyCheck',2000]])
  assert.equal(submitted.lines[2].ownerName,'Separate drawer')
  assert.equal(submitted.lines[1].sayadNumber,'1234567890123457')
  assert.equal(submitted.lines[2].sayadNumber,'1234567890123456')
  assert.equal(submitted.lines[1].branchName,'تهران مرکزی')
  assert.deepEqual(await evaluate('window.receiptUploads'),[['11001','11001.png'],['22002','22002.png']])
  await until(`${receipt}.innerText.includes('R-TEST') || !!${receipt}.querySelector('input[value="R-TEST"]')`,'saved receipt appears')
  await click(button('اسناد دریافت',receipt),'receipt directory')
  await click(button('R-TEST','document.querySelector(".invoice-directory")'),'open saved receipt')
  await until(`${receipt}.dataset.recordMode==='view' && !document.querySelector('.invoice-directory')`,'opened posted document')
  assert.equal(await evaluate('window.directoryScopes.at(-1)'),submitted.saleId)
  assert.equal(await evaluate('window.receiptRequests.length'),attempts.length,'viewing the saved receipt does not post it again')
  console.log(`PASS ${mode}: real rendered form, 3 mixed lines, 5000 IRR, weighted ${30+offset}/${18+offset} days, row photos, draft and post (synthetic API).`)
}

verification: try {
  socket = await connectChromeDevTools(browser, profile, chrome)
  socket.addEventListener('message', ({data}) => {
    const msg = JSON.parse(data)
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)
    if (msg.method === 'Page.javascriptDialogOpening' && msg.params.type==='beforeunload')
      void send('Page.handleJavaScriptDialog',{accept:true})
    const resolve = pending.get(msg.id)
    if (resolve) { pending.delete(msg.id); resolve(msg) }
  })
  const {targetId} = await send('Target.createTarget',{url:'about:blank'})
  ;({sessionId} = await send('Target.attachToTarget',{targetId,flatten:true}))
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['*/api/*','*/health*']})
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${installFixtures.toString()})()`})
  if(process.argv.includes('--shared-cash')){
    for(const mode of ['finance','sales']){
      await send('Page.navigate',{url:origin+'/?form='+mode})
      if(mode==='sales'){
        await click(button('حواله و صدور فاکتور'),'sale workflow')
        await click(button('دریافت وجه','document.querySelector("[role=dialog]")'),'receipt from invoice')
      }
      const root=mode==='sales'?'document.querySelector("[role=dialog] [data-customer-receipt]")':'document.querySelector(".form-tab-pane.active [data-customer-receipt]")'
      await click(button('دریافت جدید',root),'new receipt '+mode)
      if(mode==='finance'){
        const payer=root+'.querySelector("[data-field=receipt-customer-code]:not(:disabled)")'
        await until('!!'+payer,'payer')
        await evaluate(payer+'.focus()')
        await send('Input.insertText',{text:'101'})
        await until("Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')",'payer options')
        await key('Enter')
        await until("document.activeElement.dataset.receiptAmount==='cash'",'buyer chosen')
      }
      const amount=root+'.querySelector("[data-receipt-amount=cash]:not(:disabled)")'
      await until('!!'+amount,'cash entry')
      await evaluate(amount+'.focus()')
      await send('Input.insertText',{text:'2000'})
      await key('F3')
      if(mode==='sales')await click(button('ادامهٔ ثبت',root),'retry lost response')
      await until(root+".dataset.recordMode==='view' && window.receiptRequests.length>0",'posted receipt '+mode)
      const requests=await evaluate('window.receiptRequests')
      assert.equal(requests.length,mode==='sales'?2:1)
      if(mode==='sales')assert.deepEqual(requests[1],requests[0])
      assert.equal(requests[0].customerId,'00000000-0000-4000-8000-000000000101')
      assert.equal(requests[0].saleId,mode==='sales'?'00000000-0000-4000-8000-000000000201':null)
      assert.deepEqual(requests[0].lines.map(l=>[l.method,l.amountIRR]),[['Cash',2000]])
      assert.deepEqual(errors,[])
      console.log('PASS shared cash F3 '+mode+' synthetic API')
    }
    break verification
  }
  if(process.argv.includes('--payment-reversal')){
    await send('Page.navigate',{url:origin+'/?form=payments'})
    await click('document.querySelector(".action-icon.payment")?.closest("button:not(:disabled)")','open payment from dashboard')
    await click(button('اسناد پرداخت'),'payment directory')
    await click(button('PAY-307'),'select payment')
    await click(button('ابطال پرداخت'),'open reversal')
    const reason='document.querySelector("textarea[name=reason]")'
    await until('Boolean('+reason+')','reversal reason')
    await typeValue(reason,'عودت وجه')
    await click(button('ابطال پرداخت','document.querySelector("form.cr-correction")'),'confirm payment reversal')
    await until("document.body.innerText.includes('باطل‌شده')",'show reversed status')
    assert.deepEqual(await evaluate('window.reversal'),{rowVersion:'AAAAAAAAAAE=',reason:'عودت وجه'})
    assert.deepEqual(errors,[])
    console.log('PASS payment reversal: real rendered form, version and reason, synthetic API')
    await click(button('واریز مراکز'),'center deposits')
    await click(button('مانده مرکز'),'center balance')
    await until("document.querySelector('form.cr-correction bdi[dir=ltr]')?.innerText==='-1,200'",'signed center balance')
    await click(button('بازگشت','document.querySelector("form.cr-correction")'),'return to orders')
    await click(button('پرداخت به مرکز'),'transfer')
    await until("document.body.innerText.includes('حساب مبدأ')&&document.body.innerText.includes('حساب مقصد')",'transfer accounts')
    await click(button('بازگشت','document.querySelector("form.cr-correction")'),'return from transfer')
    await evaluate(`{
      window.outputs=[]
      const create=URL.createObjectURL.bind(URL)
      URL.createObjectURL=b=>{if(b.size)window.outputs.push(b.type);return create(b)}
      new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)
        if(node instanceof HTMLIFrameElement)node.contentWindow.print=()=>window.outputs.push('print')
      }).observe(document,{subtree:true,childList:true})
    }`)
    for(const [grid,link] of [['orders','مرکز نمونه'],['lines','گیرنده نمونه']]){
      const selector='document.querySelector("[data-grid-id=center-deposit-'+grid+']")'
      await until('Boolean('+button(link,selector)+')',grid+' loaded')
      for(const [label,type] of [['خروجی اکسل','spreadsheet'],['دریافت PDF','pdf'],['چاپ سند','print']]){
        await click(selector+'.querySelector(\'[aria-label="'+label+'"]:not(:disabled)\')',label)
        await until('window.outputs.filter(t=>t.includes("'+type+'")).length==='+ (grid==='orders'?1:2),grid+' '+type)
      }
      const published=await evaluate('window.outputs.length')
      await evaluate('window.denials=0;window.revoke=true')
      let blocked=0
      for(const label of ['خروجی اکسل','دریافت PDF','چاپ سند']){
        await click(selector+'.querySelector(\'[aria-label="'+label+'"]:not(:disabled)\')',label+' revoked')
        await until('window.denials==='+ (++blocked)+' && !'+selector+'.querySelector(\'[aria-busy="true"]\')',grid+' rejected '+label)
        assert.equal(await evaluate('window.outputs.length'),published,'no output on revoked '+label)
      }
      await evaluate('window.revoke=false')
      if(grid==='orders')await click(button(link,selector),'open deposit lines')
    }
    assert.equal(await evaluate('window.verifiedExports'),6)
    await click(button('گیرنده نمونه'),'review incoming payment')
    await click(button('تأیید واریز','document.querySelector("form.cr-correction")'),'confirm incoming payment')
    await until("window.received===true",'confirm route')
    assert.deepEqual(errors,[])
    console.log('PASS order and line grids: verified Excel/PDF/print via synthetic API')
    break verification
  }
  if (process.argv.includes('--amount-preview')) {
    await send('Page.navigate',{url:origin+'/?form=finance'})
    const receipt = "document.querySelector('.form-tab-pane.active [data-customer-receipt]')"
    await click(button('دریافت جدید',receipt),'open a new receipt')
    const payer = receipt + '.querySelector("[data-field=receipt-customer-code]:not(:disabled)")'
    await until('!!'+payer,'editable payer lookup')
    await evaluate(payer+'.focus()')
    await send('Input.insertText',{text:'101'})
    await until("Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')",'payer lookup result')
    await key('Enter')
    await until("document.activeElement.dataset.receiptAmount==='cash'",'payer selection completed')
    const bank = receipt + '.querySelector("[data-receipt-amount=bank]:not(:disabled)")'
    await until('!!'+bank,'editable bank amount')
    await evaluate(bank+'.focus()')
    await send('Input.insertText',{text:'3544443'})
    await key('Enter')
    const amount = 'document.querySelector("[data-receipt-details=bank] [data-receipt-cell=amount] input:not(:disabled)")'
    await until('!!'+amount,'editable bank receipt row')
    const preview = "document.querySelector('.rial-amount-preview:popover-open')"
    const bounds = 'JSON.stringify('+amount+'.closest("td").getBoundingClientRect())'
    const initialBounds = await evaluate(bounds)
    for (const [value,heading,equivalent] of [
      ['2','۲ ریال',null],['9','۹ ریال',null],['10','۱۰ ریال','یک تومان'],
      ['12','۱۲ ریال','یک تومان و ۲ ریال'],
      ['3544443','۳٬۵۴۴٬۴۴۳ ریال','سیصد و پنجاه و چهار هزار و چهارصد و چهل و چهار تومان و ۳ ریال'],
    ]) {
      await evaluate(amount+'.focus();'+amount+'.select()')
      await send('Input.insertText',{text:value})
      await until(preview+'?.querySelector("strong")?.innerText==='+JSON.stringify(heading),'preview for '+value+' rials')
      assert.equal(await evaluate(preview+'.querySelector(":scope > div")?.innerText ?? null'),equivalent)
      assert.equal(await evaluate(bounds),initialBounds,'amount preview must preserve row geometry')
    }
    await key('Tab')
    await until('!'+preview,'preview closes when focus leaves the amount')
    console.log('PASS bank receipt rows: exact previews for 2, 9, 10, 12 and 3544443 rials with stable geometry')
    break verification
  }
  for (const mode of ['finance','sales']) {
    receipt = mode==='sales' ? 'document.querySelector(\'[role=dialog][aria-label="دریافت وجه"] [data-customer-receipt]\')'
      : 'document.querySelector(".form-tab-pane.active [data-customer-receipt]")'
    await send('Page.navigate',{url:origin+'/?form='+mode})
    if (mode === 'sales') {
      await click(button('حواله و صدور فاکتور'), 'sale workflow footer')
      await click(button('دریافت وجه','document.querySelector("[role=dialog]")'), 'receipt from sale workflow')
    }
    await until(`Boolean(${receipt}?.querySelector('[data-receipt-row]'))`, mode+' editable receipt')
    await until(`${receipt}.getBoundingClientRect().height>0`, mode+' visible receipt')
    await runReceipt(mode)
    if(mode==='sales'){
      await click(button('بستن',receipt),'close receipt')
      await click("document.querySelector('[role=dialog][aria-modal=true] .form-document-dialog-close')",'return to sale')
      await click(button('جدید','document.querySelector(".invoice-sale-surface")'),'new sale')
      const customer='document.querySelector(".invoice-sale-surface [data-field=buyer]")'
      await until(`!${customer}?.disabled && Boolean(${customer})`,'editable sales customer')
      await evaluate(`${customer}.focus()`)
      await send('Input.insertText',{text:'101'})
      await until(`document.activeElement===${customer} && Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')`,'sale customer lookup stays in field')
      assert.equal(await evaluate("Boolean(document.querySelector('[data-component-popup] .component-clear-choice'))"),false)
      await key('Enter')
      await until("document.activeElement.dataset.field==='seller'",'customer Enter advances to seller')
      for (const [field,next] of [['seller','warehouse'],['warehouse','sku'],['sku','packages']]){
        await send('Input.insertText',{text:'101'})
        await until("Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')",'results for '+field)
        await key('Enter')
        await until(next==='packages'?"Boolean(document.activeElement.closest('[data-sale-cell=packages]'))":`document.activeElement.dataset.field==='${next}'`,'Enter advances to '+next)
      }
      assert.equal(await evaluate("getComputedStyle(document.activeElement.closest('td')).backgroundColor"),'rgb(255, 255, 224)')
      for (const value of ['100','1500','1600','1120000']){
        await send('Input.insertText',{text:value})
        await key('Enter')
      }
      await until("document.activeElement.dataset.field==='sku' && document.querySelector('.sale-invoice-summary').innerText.includes('1,680,000,000')",'committed line and invoice totals')
      assert.match(await evaluate("document.querySelector('.invoice-sale-lines tbody tr').innerText"),/1,120,000/)
    }
    assert.deepEqual(errors, [], 'rendered receipt failed with a browser exception')
  }
  await send('Page.navigate',{url:origin+'/?form=finance&receiptViewOnly=1'})
  receipt = 'document.querySelector(".form-tab-pane.active [data-customer-receipt]")'
  await click(button('R-TEST','document.querySelector(".invoice-directory")'),'view-only receipt directory')
  await until(`${receipt}?.querySelector('input[value="R-TEST"]') && !document.querySelector('.invoice-directory')`,'view-only receipt details')
  assert.equal(await evaluate(`${receipt}.querySelectorAll('[data-receipt-row]').length`),0)
  assert.equal(await evaluate(`Boolean(${button('ثبت دریافت',receipt)})`),false)
  await key('F3')
  assert.deepEqual(await evaluate('window.receiptRequests'),[])
  assert.deepEqual(errors,[])
  console.log('PASS finance.view-only: automatic directory, posted details, no editing or submission.')
  await send('Page.navigate',{url:origin+'/?form=finance'})
  await until(`Boolean(${receipt}?.querySelector('[data-field="receipt-customer"]:not(:disabled)') &&
    document.activeElement.matches('.system-date-segment.day'))`,'editable standalone deposit receipt with initial date focus')
  await evaluate(`${receipt}.querySelector('[data-field="receipt-customer"]').focus()`)
  await send('Input.insertText',{text:'101'})
  await until("document.activeElement.dataset.field==='receipt-customer' && Boolean(document.querySelector('[data-component-popup] [role=option]')) && !document.querySelector('[data-component-popup][aria-busy=true]')",'customer result')
  await key('Enter')
  const row=`${receipt}.querySelector('[data-receipt-row]')`
  await evaluate(`{const select=${row}.querySelector('select');select.value='ThirdPartyBankTransfer';select.dispatchEvent(new Event('change',{bubbles:true}))}`)
  await typeValue(`${row}.querySelector('[data-receipt-cell=amount] input')`,'1200')
  await until(`Boolean(${row}.querySelector('[data-receipt-cell=depositRecipient] .system-lookup'))`,'shared account holder lookup')
  await evaluate(`${row}.querySelector('[data-receipt-cell=depositRecipient] [data-field]').focus()`)
  await send('Input.insertText',{text:'702'})
  await until("document.activeElement.value==='702' && Array.from(document.querySelectorAll('[data-component-popup] [role=option]')).some(option=>(option.querySelector('textarea')?.value??option.innerText).includes('صاحب حساب آزمون'))",'different account holder is selectable')
  await key('Enter')
  await until("Boolean(document.activeElement.closest('[data-receipt-cell=destination]'))",'account holder Enter advances to the destination account')
  await send('Input.insertText',{text:'حساب ۱۲'})
  await key('F3')
  await until(`${receipt}.dataset.recordMode==='view' && ${receipt}.innerText.includes('صاحب حساب آزمون')`,'posted receipt retains the third-party account holder')
  const deposit=await evaluate('window.receiptRequests.at(-1)')
  assert.equal(deposit.lines[0].depositRecipientId,'00000000-0000-4000-8000-000000000702')
  assert.equal(deposit.lines[0].cashOrBankAccount,'حساب ۱۲')
  assert.notEqual(deposit.customerId,deposit.lines[0].depositRecipientId)
  assert.deepEqual(errors,[])
  console.log('PASS third-party bank deposit: shared lookup, Enter, F3 and posted account holder.')
} finally {
  socket?.close()
  if (browser.exitCode === null && browser.signalCode === null) {
    const closed = once(browser, 'exit')
    browser.kill()
    await closed
  }
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
