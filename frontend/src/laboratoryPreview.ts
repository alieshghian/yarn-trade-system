type PreviewPreferences = {
  theme: string
  compactMode: boolean
  fontFamily: string
  fontSize: string
  registeredPurchase: boolean
  purchasePublished: boolean
  purchasePartnerReport: boolean
  purchaseReplacement: boolean
  demoMode: boolean
  appearanceAccount: string
}

const query = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)
export const laboratoryPreview = import.meta.env?.DEV && typeof window !== 'undefined' && window.parent !== window && query.has('laboratory-layout') ? {
  route: query.get('laboratory-layout')!,
  language: query.get('language') || 'fa',
  permissions: query.getAll('permission'),
  theme: query.get('theme') || 'system',
  compactMode: query.get('compactMode') === 'true',
  fontFamily: query.get('fontFamily') || 'vazirmatn',
  fontSize: query.get('fontSize') || 'normal',
  registeredPurchase: query.get('registeredPurchase') === 'true',
  purchasePublished: query.get('purchasePublished') === 'true',
  purchasePartnerReport: query.get('purchasePartnerReport') === 'true',
  purchaseReplacement: query.get('purchaseReplacement') === 'true',
  demoMode: query.get('demoMode') === 'true',
} : null

export function operationalLayoutUrl(route: string, language: string, permissions: readonly string[], preferences: PreviewPreferences) {
  const params = new URLSearchParams({ 'laboratory-layout': route, language })
  permissions.forEach(permission => params.append('permission', permission))
  Object.entries(preferences).forEach(([key, value]) => params.set(key, String(value)))
  return location.pathname + '?' + params
}

function temporaryStorage(seeds: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(seeds))
  return {
    get length() { return data.size },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(String(key), String(value)) },
    removeItem: key => { data.delete(key) },
    clear: () => { data.clear() },
  }
}

const databaseNames = new Map<string, string>()
export function laboratoryDatabaseName(name: string) {
  if (!laboratoryPreview) return name
  if (!databaseNames.has(name)) databaseNames.set(name, name + ':laboratory:' + crypto.randomUUID())
  return databaseNames.get(name)!
}

export function initializeLaboratoryPreview() {
  if (!laboratoryPreview) return
  window.addEventListener('pagehide', () => { for (const name of databaseNames.values()) indexedDB.deleteDatabase(name) }, { once: true })
  const { language, theme, compactMode, fontFamily, fontSize, permissions } = laboratoryPreview
  const appearance: Record<string, string> = {}
  const prefix = 'yarn-trade:operational-form-preferences:v1:'
  try {
    const owners = [window.parent.sessionStorage.getItem('currentUser') ?? 'anonymous', query.get('appearanceAccount')].filter(Boolean)
    for (const owner of owners) {
      const scoped = prefix + encodeURIComponent(owner!) + ':'
      for (let index = 0; index < window.parent.localStorage.length; index++) {
        const key = window.parent.localStorage.key(index)
        if (!key?.startsWith(scoped)) continue
        const value = window.parent.localStorage.getItem(key)
        if (value !== null) appearance[prefix + 'laboratory:' + key.slice(scoped.length)] = value
      }
    }
  } catch { /* Storage can be disabled by the browser. */ }
  Object.defineProperty(window, 'localStorage', { value: temporaryStorage({
    ...appearance,
    language, theme, 'compact-mode': compactMode ? '1' : '0', 'font-family': fontFamily, 'font-size': fontSize,
  }) })
  Object.defineProperty(window, 'sessionStorage', { value: temporaryStorage({
    currentUser: 'laboratory', permissions: JSON.stringify(permissions),
  }) })
}

const person = { id: 'laboratory-person', name: 'شخص نمونه', displayName: 'شخص نمونه', code: '1008', personCode: '1008', isActive: true }
const previewJobs = [
  { id: 'laboratory-job-customer', parameterType: 'Job', code: 'CUSTOMER', nameFa: 'مشتری', nameEn: 'Customer' },
  { id: 'laboratory-job-supplier', parameterType: 'Job', code: 'SUPPLIER', nameFa: 'تأمین‌کننده', nameEn: 'Supplier' },
  { id: 'laboratory-job-seller', parameterType: 'Job', code: 'SELLER', nameFa: 'فروشنده', nameEn: 'Seller' },
]
const previewParameters = [
  ...previewJobs,
  { id: 'laboratory-title-mr', parameterType: 'Title', code: 'MR', nameFa: 'آقا', nameEn: 'Mr', personType: 'Individual' },
  { id: 'laboratory-title-company', parameterType: 'Title', code: 'COMPANY', nameFa: 'شرکت', nameEn: 'Company', personType: 'Company' },
  { id: 'laboratory-nationality-ir', parameterType: 'Nationality', code: 'IR', nameFa: 'ایرانی', nameEn: 'Iranian' },
]
const createdPeople = new Map<string, typeof person & { job?: (typeof previewJobs)[number] }>()
const page = (items: unknown[] = []) => ({ items, total: items.length, page: 1, pageSize: 50, filterValues: [], colorValues: [] })
const receiptPath = '/api/finance/customer-receipts'
const orderPath = '/api/purchase-orders'
const previewCashbox='40000000-0000-0000-0000-000000000099'
const previewBank='40000000-0000-0000-0000-000000000100'
let previewTreasuryPrefixes={bank:null as string|null,rialCashbox:null as string|null,foreignCashbox:null as string|null}
let previewTreasuryCompany={name:'',identifier:''}
const previewTreasuryDefaults=new Map<string,unknown>()
const previewTreasury=new Map([
  [previewCashbox,{id:previewCashbox,code:'99',name:'صندوق پیش‌فرض',kind:'Cashbox',currencyCode:'IRR'}],
  [previewBank,{id:previewBank,code:'100',name:'بانک سپه – حساب نمونه',kind:'Bank',currencyCode:'IRR',
    accountNumber:'2344',bankName:'بانک سپه',branchName:'مرکزی',ownerName:'دارنده نمونه',bankAccountType:'Current',ownerType:'Person',ownerIdentifier:'0012345678'}],
])
const payments = new Map<string, { header: Record<string, unknown>; lines: unknown[] }>()
const receiptFiles = new Map<string, { id: string; originalFileName: string; description: string; file: File }[]>()
const receipts = new Map<string, Record<string, unknown>>()
const orders = new Map<string, Record<string, unknown>>()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const exampleLoad = {id:'lab-load-1',billId:'lab-bill-1',billNumber:'LAB-BL-1',containerNumber:'LAB-BOX-1',
  containerType:'40HC',supplier:'تأمین‌کنندهٔ نمونه',purchaseKind:'خرید آزاد',netKg:30,grossKg:31,cbm:1,
  loadedOn:'2025-01-01',shippedOn:'2025-01-02' as string|null,arrivedOn:null as string|null,clearedOn:null as string|null,stage:'shipped',
  loadingNumber:'L1001',arrivalNumber:null as string|null,origin:'چین',destination:'ایران'}
const previewLoadRows = new Map([[exampleLoad.id,exampleLoad]])

type PreviewCargo = {
  waybillLineId:string; netKg:number; grossKg:number; packages:number
  shortNetKg:number; shortGrossKg:number; shortPackages:number; reason?:string
}
type PreviewReceipt = {id:string;date:string;waybillId:string;changeId?:string;replacementId?:string;reason?:string;lines:PreviewCargo[]}
type PreviewWaybill = {
  id:string;containerId:string;number:string;sentOn:string;warehouse:string
  lines:{id:string;product:string;netKg:number;grossKg:number;packages:number}[]
}
type PreviewObservation = {id:string;kind:'Surplus'|'Damage';waybillLineId:string;netKg:number;grossKg:number;packages:number;reason:string}
const labWarehouse={id:'lab-warehouse',code:'LAB-WH',name:'انبار نمونهٔ حمل'}
const previewWaybills=new Map<string,PreviewWaybill>()
const previewReceipts=new Map<string,PreviewReceipt>()
const previewObservations=new Map<string,Map<string,PreviewObservation>>()
const domesticWaybills=(id:string)=>[...previewWaybills.values()].filter(row=>row.containerId===id)
const labReceipts=(id:string)=>[...previewReceipts.values()].filter(row=>row.waybillId===id)
const sumPreview=(rows:readonly PreviewCargo[],field:keyof Omit<PreviewCargo,'waybillLineId'|'reason'>)=>
  rows.reduce((sum,row)=>sum+row[field],0)
const domesticPreviewTotals=(waybill:PreviewWaybill)=>{
  const records=labReceipts(waybill.id).filter(row=>!row.changeId)
  const lines=records.flatMap(row=>row.lines)
  const sentKg=waybill.lines.reduce((sum,row)=>sum+row.netKg,0)
  const receivedKg=sumPreview(lines,'netKg'),shortKg=sumPreview(lines,'shortNetKg')
  return {sentKg,receivedKg,shortKg,remainingKg:sentKg-receivedKg-shortKg,receivedOn:records.at(-1)?.date??null}
}
function domesticPreviewRequest(route:string,method:string,body:Record<string,unknown>):Response|undefined {
  const [section,id,action]=route.split('/')
  const unavailable=()=>json({error:'عملیات در دادهٔ نمونه در دسترس نیست.'},404)
  if(section==='containers'&&(action==='domestic-waybills'||action==='domestic-cargo')){
    const container=previewLoadRows.get(id)
    if(!container||container.stage!=='cleared')return unavailable()
    const related=domesticWaybills(id)
    if(method==='GET'){
      if(action==='domestic-waybills')return json(related.map(row=>({...row,...domesticPreviewTotals(row)})))
      const sent=related.flatMap(row=>row.lines)
      return json([{id:id+'-cargo',product:'نخ نمونه',netKg:container.netKg,grossKg:container.grossKg,packages:1,
        accountedNetKg:sent.reduce((sum,row)=>sum+row.netKg,0),accountedGrossKg:sent.reduce((sum,row)=>sum+row.grossKg,0),
        accountedPackages:sent.reduce((sum,row)=>sum+row.packages,0)}])
    }
    if(method==='POST'&&action==='domestic-waybills'){
      const input=body as {id:string;number:string;date:string;lines:PreviewWaybill['lines']}
      if(!previewWaybills.has(input.id))previewWaybills.set(input.id,{id:input.id,containerId:id,number:input.number,sentOn:input.date,
        warehouse:labWarehouse.name,lines:input.lines.map((line,index)=>({...line,id:input.id+'-'+index,product:'نخ نمونه'}))})
      return json({id:input.id})
    }
  }
  if(section==='domestic-waybills'){
    const waybill=previewWaybills.get(id)
    if(!waybill)return unavailable()
    const related=labReceipts(id)
    if(action==='lines'&&method==='GET')return json(waybill.lines.map(row=>{
      const posted=related.filter(receipt=>!receipt.changeId).flatMap(receipt=>receipt.lines).filter(line=>line.waybillLineId===row.id)
      return {...row,accountedNetKg:sumPreview(posted,'netKg')+sumPreview(posted,'shortNetKg'),
        accountedGrossKg:sumPreview(posted,'grossKg')+sumPreview(posted,'shortGrossKg'),
        accountedPackages:sumPreview(posted,'packages')+sumPreview(posted,'shortPackages')}
    }))
    if(action==='receipts'){
      if(method==='GET')return json([...related].reverse().map(row=>({...row,netKg:sumPreview(row.lines,'netKg'),shortKg:sumPreview(row.lines,'shortNetKg')})))
      const input=body as PreviewReceipt
      if(!previewReceipts.has(input.id))previewReceipts.set(input.id,{...input,waybillId:id})
      return json({id:input.id})
    }
    if(action==='observations'){
      const records=previewObservations.get(id)??new Map<string,PreviewObservation>()
      if(method==='GET')return json([...records.values()].map(row=>({...row,product:waybill.lines.find(line=>line.id===row.waybillLineId)?.product})))
      const input=body as PreviewObservation
      if(!records.has(input.id))records.set(input.id,input)
      previewObservations.set(id,records)
      return json({id:input.id})
    }
  }
  if(section==='domestic-receipts'){
    const previous=previewReceipts.get(id)
    if(!previous)return unavailable()
    if(action==='lines'&&method==='GET')return json(previous.lines)
    if(action==='change'&&method==='POST'){
      const input=body as {id:string;reason:string;replacement?:PreviewReceipt}
      if(previous.changeId===input.id)return json({id:input.id})
      if(previous.changeId)return json({error:'این رسید قبلاً اصلاح یا برگشت شده است.'},409)
      previous.changeId=input.id
      previous.reason=input.reason
      if(input.replacement){
        previous.replacementId=input.replacement.id
        previewReceipts.set(input.replacement.id,{...input.replacement,waybillId:previous.waybillId})
      }
      return json({id:input.id})
    }
  }
}

// Preview requests stay in this window. Only fixture-supported operations are simulated.
export function laboratoryRequest(path: string, init: RequestInit): Response {
  init.signal?.throwIfAborted()
  const url = new URL(path, location.origin)
  const route = url.pathname
  const phase = '/api/yarn-purchase-phase1'
  const method = (init.method ?? 'GET').toUpperCase()
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : {}
  if (route.startsWith(phase+'/')) {
    const response=domesticPreviewRequest(route.slice(phase.length+1),method,body)
    if(response)return response
  }
  if (route.startsWith(phase+'/container-report/') || route.startsWith(phase+'/journeys/')) {
    const operation=route.slice(phase.length+1).split('/')
    const section=operation[0],stage=operation[1],action=operation[2]
    const rows=[...previewLoadRows.values()]
    const exampleOrder={id:'lab-load-order',orderNumber:'LAB-PO-1',supplierId:person.id,supplier:person.name,
      purchaseKind:'DIRECT',yarnItemId:'lab-shipment-product',productCode:'LAB-SKU',description:'نخ نمونه',remainingKg:60}
    if(section==='journeys'&&stage==='order-lines')return json(page([exampleOrder]))
    if(stage==='loading'&&method==='POST'){
      const n=previewLoadRows.size+1,id='lab-load-'+n
      const weights=(body.cargo??[]) as {netKg:number;grossKg:number;cbm:number}[]
      const total=(field:'netKg'|'grossKg'|'cbm')=>weights.reduce((sum,row)=>sum+row[field],0)
      previewLoadRows.set(id,{...exampleLoad,id,billId:'lab-bill-'+n,billNumber:body.billNumber,containerNumber:body.containerNumber,
        origin:body.origin,destination:body.destination,stage:'loaded',loadedOn:body.date,shippedOn:null,
        loadingNumber:'L'+(1000+n),netKg:total('netKg'),grossKg:total('grossKg'),cbm:total('cbm')})
      return json({id,number:'L'+(1000+n)})
    }
    if(section==='container-report'&&stage==='query')return json(page(rows.map(row=>{
      const waybills=domesticWaybills(row.id),totals=waybills.map(domesticPreviewTotals)
      const dispatchedKg=totals.reduce((sum,entry)=>sum+entry.sentKg,0)
      const receivedKg=totals.reduce((sum,entry)=>sum+entry.receivedKg,0)
      const resolvedKg=totals.reduce((sum,entry)=>sum+entry.shortKg,0)
      const remainingKg=row.netKg-receivedKg-resolvedKg
      const status=remainingKg===0?'received':receivedKg>0?'partial':dispatchedKg>0?'dispatched':row.stage
      return {...row,status,domesticSentOn:waybills.at(-1)?.sentOn??null,
        receivedOn:totals.flatMap(entry=>entry.receivedOn?[entry.receivedOn]:[]).at(-1)??null,
        dispatchedKg,receivedKg,resolvedKg,remainingKg}
    })))
    if(action==='documents')return json({invoices:[],attachments:[]})
    if(action==='query')return json(page(rows.filter(row=>row.stage===(stage==='warehousing'?'cleared':stage)).map(row=>({...row,eventDate:row.clearedOn??row.arrivedOn??row.shippedOn??row.loadedOn}))))
    if(action==='selection')return json(rows.filter(row=>body.containerIds?.includes(row.id)||body.billIds?.includes(row.billId)))
    if(action==='confirm'){
      const targets=rows.filter(row=>body.containerIds?.includes(row.id))
      const results=targets.map(row=>{
        if (stage==='shipped'&&row.stage==='loaded')row.shippedOn=body.date
        else if(stage==='arrived'&&row.stage==='shipped'){row.arrivedOn=body.date;row.arrivalNumber='T1001'}
        else if(stage==='cleared'&&row.stage==='arrived')row.clearedOn=body.date
        else return {id:row.id,containerNumber:row.containerNumber,status:'notEligible'}
        row.stage=stage
        return {id:row.id,containerNumber:row.containerNumber,status:'registered'}
      })
      return json(section==='container-report'?results:{count:results.length,number:'T1001'})
    }
    if(operation[3]==='existing-invoices')return json([])
    if(operation[3]==='invoice-drafts')return json([{id:'lab-loading-invoice',internalNumber:'KF1001',supplier:person.name,directPurchase:true}])
    if(action==='expenses')return json({cargo:[]})
    return json({error:'عملیات در دادهٔ نمونه در دسترس نیست.'},404)
  }
  if (route==='/api/yarns/lab-shipment-product')return json({definition:{
    colors:[],packaging:[{packagingId:'lab-carton',packagingName:'کارتن',cbmPerTon:2}]
  }})
  const treasuryPath = '/api/finance/treasury'
  if (route.startsWith(treasuryPath + '/')) {
    const key = route.slice(treasuryPath.length + 1)
    if (key === 'banks') return json(['بانک تجارت','بانک سپه','بانک ملت','بانک ملی ایران'].filter(name=>name.includes(url.searchParams.get('q')??'')))
    if (key === 'code-prefixes') {
      if(method==='PUT') previewTreasuryPrefixes=body
      return json(previewTreasuryPrefixes)
    }
    if (key === 'suggest-code') {
      const prefix=url.searchParams.get('kind')==='Bank'?previewTreasuryPrefixes.bank:
        url.searchParams.get('currency')==='IRR'?previewTreasuryPrefixes.rialCashbox:previewTreasuryPrefixes.foreignCashbox
      let next=1
      while(prefix&&[...previewTreasury.values()].some(row=>row.code===prefix+String(next).padStart(3,'0')))next++
      return json({code:prefix?prefix+String(next).padStart(3,'0'):''})
    }
    if (key === 'company') return json(previewTreasuryCompany)
    if (key.startsWith('defaults/')) {
      if(method==='PUT') previewTreasuryDefaults.set(key,body)
      return json(previewTreasuryDefaults.get(key) ?? (key.endsWith('/IRR') ? {cash:previewCashbox,cheque:previewCashbox,bank:null} : {cash:null,cheque:null,bank:null}))
    }
    if (key === 'lookup') {
      const term=url.searchParams.get('q')??''
      const items=[...previewTreasury.values()].filter(row=>row.kind===url.searchParams.get('kind') && (row.kind==='Cashbox'&&'cashboxCurrencies' in row&&typeof row.cashboxCurrencies==='string'
        ?row.cashboxCurrencies==='*'||row.cashboxCurrencies.split(',').includes(url.searchParams.get('currency')??'')
        :row.currencyCode===url.searchParams.get('currency')) && [row.code,row.name].some(value=>value.includes(term)))
      return json({items,total:items.length})
    }
    if (key === 'accounts/query') return json(page([...previewTreasury.values()]))
    if (key.endsWith('/movements')) return json(page())
    if (method==='POST'||method==='PUT') {
      const id=method==='PUT'?key.slice(9):crypto.randomUUID()
      if(body.kind==='Bank'&&body.ownerType==='Company'){
        if(!previewTreasuryCompany.identifier) previewTreasuryCompany={name:body.ownerName,identifier:body.ownerIdentifier}
        body.ownerName=previewTreasuryCompany.name;body.ownerIdentifier=previewTreasuryCompany.identifier
      }
      const item={...body,id}
      previewTreasury.set(id,item);return json(item)
    }
    return json(previewTreasury.get(key.slice(9))??{},previewTreasury.has(key.slice(9))?200:404)
  }
  const paymentPath = '/api/finance/payments'
  if (route === paymentPath && method === 'POST') {
    const id = body.requestId
    const existing = payments.get(id)
    if (existing) return json({ id, documentNumber: existing.header.number })
    const number = 'LAB-' + (payments.size + 1)
    payments.set(id, { header: { id, number, date: body.date, person: person.name, total: body.lines.reduce((sum: number, row: { amountIRR: number }) => sum + row.amountIRR, 0) }, lines: body.lines })
    return json({ id, documentNumber: number })
  }
  if (route === paymentPath + '/query') return json(page([...payments.values()].map(payment => payment.header)))
  if (method === 'GET' && route.startsWith(paymentPath + '/') && payments.has(route.slice(paymentPath.length + 1))) return json(payments.get(route.slice(paymentPath.length + 1)))
  const attachmentPath = /^\/api\/finance\/customer-receipts\/(?:checks|bank-lines)\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(route)
  if (attachmentPath) {
    const [, checkId, id] = attachmentPath
    const files = receiptFiles.get(checkId) ?? []
    if (id && method === 'GET') {
      const file = files.find(item => item.id === id)?.file
      return file ? new Response(file, { headers: { 'Content-Type': file.type } }) : json(null, 404)
    }
    if (method === 'GET') return json(files.map(({ file: _file, ...info }) => info))
    if (method === 'POST' && init.body instanceof FormData) {
      const file = init.body.get('file')
      if (file instanceof File) {
        const info = { id: crypto.randomUUID(), originalFileName: file.name, description: String(init.body.get('description') ?? '') }
        receiptFiles.set(checkId, [...files, { ...info, file }])
        return json(info)
      }
    }
  }
  if (route === phase + '/readiness') return json({ enabled: true, restored: true })
  if (route === '/api/commerce/workbench') return json({ people: page([person]), yarns: page(), orders: page(), warehouses: [] })
  if (route === phase + '/form-page' || route === phase + '/contracts') return json([])
  if (route === phase + '/form-settings') return json({})
  if (route === phase + '/reserve-invoice-number' && method === 'POST') return json({ number: 'LAB-1' })
  if (route === '/api/sales/reserve-number' && method === 'POST') return json({ number: 'LAB-1', sellerId: person.id })
  if (route === orderPath + '/partner-supplier') return json(person)
  if (route === '/api/master-data/parameters' && method === 'GET') return json(previewParameters)
  if (route === '/api/sequence-suggestions/person/role' && method === 'GET') {
    const job = url.searchParams.get('job')
    const offset = [...createdPeople.values()].filter(item => item.job?.code === job).length
    return json({ suggestion: job === 'SELLER' ? 'S' + String(offset + 1).padStart(3, '0') : String(offset + (job === 'SUPPLIER' ? 1001 : 10001)) })
  }
  if (route === '/api/field-validation/persons' && method === 'POST') return json({})
  if (route === '/api/master-data/persons/grid' && method === 'POST') return json(page([...createdPeople.values()]))
  if (route === '/api/master-data/persons' && method === 'POST') {
    const code = String(body.personCode ?? '').trim()
    const name = [body.firstName, body.lastName].filter(Boolean).join(' ').trim()
    const job = previewJobs.find(item => item.id === body.jobId)
    if (!code || !name || !job) return json({ error: 'کد، نام و نقش شخص را بررسی کنید.' }, 400)
    if ([...createdPeople.values()].some(item => item.code === code)) return json({ error: 'کد شخص تکراری است.' }, 409)
    const newPerson = { ...body, id: crypto.randomUUID(), code, personCode: code, name, displayName: name, job }
    createdPeople.set(newPerson.id, newPerson)
    return json(newPerson, 201)
  }
  if (route.startsWith('/api/system-lookups/')) {
    const lookup = ['receipt-buyers', 'persons', 'purchase-suppliers', 'payment-payees'].includes(route.split('/')[3])
    const source = route.split('/')[3]
    if(source==='warehouses'){
      if(route.endsWith('/'+labWarehouse.id)||route.endsWith('/by-code'))return json(labWarehouse)
      const term=url.searchParams.get('q')??''
      const items=[labWarehouse].filter(row=>row.name.includes(term)||row.code.includes(term))
      return json({items,total:items.length})
    }
    const role = source === 'receipt-buyers' ? 'CUSTOMER' : source === 'purchase-suppliers' ? 'SUPPLIER' : null
    const people = lookup ? [person, ...[...createdPeople.values()].filter(item => !role || item.job?.code === role)] : []
    if (route.split('/').length > 4) {
      const match = route.endsWith('/by-code') ? people.find(item => item.code === url.searchParams.get('code')?.toUpperCase()) :
        people.find(item => route.endsWith('/' + item.id))
      return json(match ?? null, match ? 200 : 404)
    }
    const query = url.searchParams.get('q')?.trim().toLowerCase()
    return json(page(query ? people.filter(item => item.name.toLowerCase().includes(query) || item.code.toLowerCase().includes(query)) : people))
  }
  if (route === receiptPath + '/customer-position' && method === 'GET') {
    const balance = [...receipts.values()].filter(receipt => receipt.status !== 'Reversed' && receipt.customerId === url.searchParams.get('customerId') &&
      String(receipt.documentDate) <= (url.searchParams.get('documentDate') ?? ''))
      .reduce((total, receipt) => total - BigInt(String(receipt.totalIRRExact)), 100000000n)
    return json({ balanceIRR: balance.toString() })
  }
  if (route === receiptPath + '/banks') {
    const query=url.searchParams.get('q')??''
    return json(['بانک سپه','بانک ملت','بانک ملی ایران'].filter(bank=>bank.includes(query)))
  }
  if (route.startsWith(receiptPath + '/cheque-')) return json([])
  if (route === receiptPath + '/next-number' && method === 'GET') return json({ number: 'D' + (1001 + receipts.size) })
  if (route === receiptPath && method === 'POST') {
    const id = body.requestId
    const existing = receipts.get(id)
    if (existing) return json(existing)
    const lines = body.lines.map((line: { method: string; amountIRR: string | number }, index: number) => ({ ...line, id: id + '-' + index, lineNumber: index + 1, checkId: /Check$/.test(line.method) ? crypto.randomUUID() : null }))
    const cash = lines.filter((line: { method: string }) => line.method === 'Cash')
    const bank = lines.filter((line: { method: string }) => /BankTransfer$/.test(line.method))
    const checks = lines.filter((line: { checkId: string | null }) => line.checkId)
    const sum = (rows: { amountIRR: string | number }[]) => rows.reduce((total, row) => total + BigInt(row.amountIRR), 0n).toString()
    const receipt = { ...body, id, documentNumber: 'D' + (1001 + receipts.size), customerName: createdPeople.get(body.customerId)?.name ?? person.name,
      status:'Posted', rowVersion:crypto.randomUUID(), baseDate: body.documentDate, totalIRRExact: sum(lines), cashIRRExact: sum(cash), bankIRRExact: sum(bank), checkIRRExact: sum(checks),
      checkCount: checks.length, checkWeightedDays: null, checkWeightedDate: null, weightedDays: null, weightedDate: null, lines }
    receipts.set(id, receipt)
    return json(receipt)
  }
  if (route === receiptPath + '/query' || route === receiptPath && method === 'GET') return json(page([...receipts.values()]))
  if (route === receiptPath + '/latest' && method === 'GET') {
    const saleId = url.searchParams.get('saleId')
    const latest = [...receipts.values()].filter(receipt => receipt.status!=='Reversed'&&(!saleId || receipt.saleId === saleId)).at(-1)
    return latest ? json(latest) : new Response(null, { status:204 })
  }
  const receiptChange = route.startsWith(receiptPath + '/') ? route.slice(receiptPath.length + 1).split('/') : []
  if (receiptChange[1]==='correction'&&method==='PUT'||receiptChange[1]==='reversal'&&method==='POST') {
    const existing=receipts.get(receiptChange[0])
    if(!existing)return json(null,404)
    if(existing.rowVersion!==body.rowVersion||existing.status==='Reversed')return json({error:'نسخهٔ سند تغییر کرده است.'},409)
    if(!body.reason?.trim())return json({error:'دلیل را وارد کنید.'},400)
    const savedLines=existing.lines as {id:string;amountIRR:string}[]
    const lines=receiptChange[1]==='correction'
      ? savedLines.map((line:{id:string;amountIRR:string})=>({...line,amountIRR:body.lines.find((item:{id:string})=>item.id===line.id)?.amountIRR??line.amountIRR}))
      : savedLines
    const documentDate=body.documentDate??existing.documentDate
    const totalIRRExact=lines.reduce((total:bigint,line:{amountIRR:string})=>total+BigInt(line.amountIRR),0n).toString()
    const changed={...existing,documentDate,totalIRRExact,totalIRR:Number(totalIRRExact),lines,rowVersion:crypto.randomUUID(),
      status:receiptChange[1]==='reversal'?'Reversed':'Posted'}
    receipts.set(receiptChange[0],changed)
    return json(changed)
  }
  if (route.startsWith(receiptPath + '/') && method === 'GET' && !route.includes('/attachments')) {
    const receipt = receipts.get(route.slice(receiptPath.length + 1))
    return receipt ? json(receipt) : json(null, 404)
  }
  if (route === orderPath && method === 'POST') {
    const id = crypto.randomUUID()
    const order = { ...body, id, orderNumber: 'LAB-' + (orders.size + 1), rowVersion: 'laboratory', status: 'Draft', items: body.items ?? [] }
    orders.set(id, order)
    return json(order)
  }
  if (route === orderPath && method === 'GET') {
    const kind = url.searchParams.get('kind')
    return json(page([...orders.values()].filter(order => !kind || order.kind === kind)))
  }
  const orderId = route.startsWith(orderPath + '/') ? route.slice(orderPath.length + 1) : ''
  const order = orders.get(orderId)
  if (order && method === 'GET') return json(order)
  if (order && method === 'PUT') {
    const updated = { ...order, ...body }
    orders.set(orderId, updated)
    return json(updated)
  }
  if (order && method === 'DELETE') {
    orders.delete(orderId)
    return new Response(null, { status: 204 })
  }
  if (route.endsWith('/query')) return json(page())
  if (method === 'GET') {
    if (route === '/api/presence/notice') return json(null)
    if (route === '/api/user-settings') return json({})
    if (route === '/api/attachments' || route.endsWith('/attachments') || route === '/api/work-items') return json([])
    return json(page(url.searchParams.get('role') === 'SUPPLIER' ? [person] : []))
  }
  return json({ error: 'این عملیات در داده‌های آزمایشی این فرم پیاده‌سازی نشده است.' }, 422)
}

