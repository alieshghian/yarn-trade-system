import { laboratoryDatabaseName } from '../laboratoryPreview'
import {calendarPartsToIso, isoToCalendarParts, localTodayIso} from '../dateCalendar'
import {ungroupNumber} from '../components/base-form/groupedNumber'

export type SaleSource = {id:string; salesCenterId?:string; customerId:string; saleDate:string; saleNumber:string}
export type Method = 'Cash' | 'BankTransfer' | 'ThirdPartyBankTransfer' | 'Check' | 'ThirdPartyCheck'
export const validReceiptBankName = (value:string) => value.trim().length<=250 && /\p{L}/u.test(value)
export const isCheck = (method:Method) => method === 'Check' || method === 'ThirdPartyCheck'
export const isBankTransfer = (method:Method) => method === 'BankTransfer' || method === 'ThirdPartyBankTransfer'
export type Line = {
  id:string; method:Method; amount:string; cashOrBankAccount:string; checkNumber:string
  sayadNumber:string; ownerName:string; bankName:string; branchName:string; accountNumber:string
  branchCode?:string; drawerNationalCode?:string; depositRecipientId?:string; treasuryAccountId?:string; externalDepositRecipientName?:string; externalDepositRecipientNationalCode?:string; voucherNumber?:string; trackingNumber?:string
  due:string; description:string; photos:{key:string; file:File}[]; autoAdded?:boolean
}
export type ReceiptSection = "bank" | "own" | "third"
export type ReceiptSectionDraft = { rows: Line[]; target: string }
export const receiptSection = (method: Method): ReceiptSection | "cash" =>
  method === "Cash" ? "cash" : method === "Check" ? "own" : method === "ThirdPartyCheck" ? "third" : "bank"
export function receiptLineStarted(row:Line) {
  if(row.method==='BankTransfer'&&row.treasuryAccountId)
    return Boolean(row.amount||row.trackingNumber||row.voucherNumber||row.description||row.photos.length)
  return Boolean(row.amount||row.description||row.cashOrBankAccount||row.voucherNumber||row.trackingNumber||
    row.externalDepositRecipientName||row.externalDepositRecipientNationalCode||row.checkNumber||row.sayadNumber||
    row.bankName||row.due||row.ownerName||row.branchCode||row.branchName||row.accountNumber||
    row.drawerNationalCode||row.depositRecipientId||row.photos.length)
}

export type Draft = {
  treasuryCashboxId?:string
  requestId:string; customerId:string; documentDate:string; description:string; sale?:SaleSource
  lines:Line[]; sections?:Partial<Record<ReceiptSection,ReceiptSectionDraft>>;
  inputAmounts?:Partial<Record<ReceiptSection,string>>; submitting?:boolean; postedId?:string
}
export function newLine(method:Method='Cash'):Line {
  return {id:crypto.randomUUID(), method, amount:'',cashOrBankAccount:'',checkNumber:'',sayadNumber:'',
    ownerName:'',bankName:'',branchName:'',accountNumber:'',due:'',description:'',photos:[]}
}
export const newDraft = (sale?:SaleSource):Draft => ({
  requestId:crypto.randomUUID(), customerId:sale?.customerId ?? '', documentDate:localTodayIso(),
  description:'', sale, lines:[newLine()]
})
export function persianDate(iso:string | null) {
  const date = isoToCalendarParts(iso || '', 'persian')
  if (!date) return ''
  return [date.year, date.month, date.day].map(n => String(n).padStart(2,'0')).join('/')
    .replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])
}
// Cheque maturities can be in the future, unlike the document date.
export function dueIso(raw:string) {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(ungroupNumber(raw))
  return match && calendarPartsToIso({year:+match[1],month:+match[2],day:+match[3]}, 'persian')
}
const dayMs = 86_400_000
export function validAmount(raw:string) {
  return /^\d{1,18}$/.test(raw) && BigInt(raw)>0n
}
function weighted(base:number, daysAmount:bigint, total:bigint) {
  if (!total || !Number.isFinite(base)) return null
  const abs = daysAmount < 0n ? -daysAmount : daysAmount
  const rounded = (2n*abs + total) / (2n*total)
  const days = Number(daysAmount) / Number(total)
  const iso = new Date((base + Number(daysAmount < 0n ? -rounded : rounded))*dayMs).toISOString().slice(0,10)
  return {days,iso}
}
export function receiptTotals(draft:Draft) {
  const base = Date.parse(draft.sale?.saleDate ?? draft.documentDate)/dayMs
  let cash=0n, bank=0n, thirdPartyBank=0n, checks=0n, weightedChecks=0n, count=0, complete=true
  for (const row of draft.lines) {
    if(isCheck(row.method) && (!row.autoAdded || row.amount))count++
    if (!validAmount(row.amount)) continue
    const amount = BigInt(row.amount)
    if (row.method === 'Cash') cash += amount
    else if (isBankTransfer(row.method)) {
      bank += amount
      if(row.method==='ThirdPartyBankTransfer')thirdPartyBank += amount
    }
    else {
      checks += amount
      const iso = dueIso(row.due)
      if (iso && Number.isFinite(base)) weightedChecks += amount*BigInt(Date.parse(iso)/dayMs-base)
      else complete=false
    }
  }
  const immediateDays = Date.parse(draft.documentDate)/dayMs - base
  return {cash,bank,thirdPartyBank,checks,count,total:cash+bank+checks,
    checksDue:complete ? weighted(base,weightedChecks,checks) : null,
    allDue:complete && Number.isInteger(immediateDays)
      ? weighted(base,weightedChecks+(cash+bank)*BigInt(immediateDays),cash+bank+checks) : null}
}
export function lineBody(row:Line) {
  const check = isCheck(row.method)
  const bank=isBankTransfer(row.method)
  const amount=BigInt(row.amount)
  return {method:row.method, amountIRR:amount>BigInt(Number.MAX_SAFE_INTEGER)?amount.toString():Number(amount), description:row.description.trim() || null,
    cashOrBankAccount:isBankTransfer(row.method) ? row.cashOrBankAccount.trim() : null,
    ...(isBankTransfer(row.method) && row.trackingNumber?.trim() ? { trackingNumber: row.trackingNumber.trim() } : {}),
    depositRecipientId:row.method==='ThirdPartyBankTransfer' ? row.depositRecipientId||undefined : undefined,
    ...(row.treasuryAccountId ? {treasuryAccountId:row.treasuryAccountId} : {}),
    ...(row.method==='ThirdPartyBankTransfer'&&row.externalDepositRecipientName?.trim() ? {
      externalDepositRecipientName:row.externalDepositRecipientName.trim(),
      externalDepositRecipientNationalCode:ungroupNumber(row.externalDepositRecipientNationalCode??'')||undefined
    } : {}),
    checkNumber:check ? ungroupNumber(row.checkNumber) : null, sayadNumber:check ? ungroupNumber(row.sayadNumber)||null : null,
    dueDate:check ? dueIso(row.due) : null, bankName:check||bank ? row.bankName.trim()||null : null,
    branchName:check||bank ? row.branchName.trim()||null : null, accountNumber:check ? ungroupNumber(row.accountNumber)||null : null,
    ownerName:row.method==='ThirdPartyCheck' ? row.ownerName.trim() : null,
    branchCode:check?ungroupNumber(row.branchCode??'')||null:null,
    drawerNationalCode:row.method==='ThirdPartyCheck'?ungroupNumber(row.drawerNationalCode??'')||null:null}
}
export type SavedLine = ReturnType<typeof lineBody> & {id:string; lineNumber:number; checkId:string|null;voucherNumber?:string;amountIRRExact?:string;depositRecipientName?:string}
export type ReceiptSummary = {id:string; documentNumber:string; customerId:string; customerName:string; documentDate:string; saleNumber?:string; totalIRR:number;totalIRRExact?:string;status?:'Posted'|'Reversed'}
export type Receipt = ReceiptSummary & {rowVersion?:string;baseDate:string; description?:string; saleId?:string; lines:SavedLine[];
  cashIRR:number; bankIRR:number; checkIRR:number;cashIRRExact?:string;bankIRRExact?:string;checkIRRExact?:string; checkCount:number; checkWeightedDays:number|null;
  thirdPartyBankIRR?:number; thirdPartyBankIRRExact?:string;
  checkWeightedDate:string|null; weightedDays:number|null; weightedDate:string|null}

// IndexedDB keeps row photos and the idempotency key together across reloads.
type Snapshot = {revision:number; draft:Draft}
async function database():Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open(laboratoryDatabaseName('global-trade-customer-receipts'),1)
    open.onupgradeneeded = () => open.result.createObjectStore('drafts')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}
export async function readDraft(key:string):Promise<Snapshot|undefined> {
  const db = await database()
  try {
    return await new Promise<Snapshot|undefined>((resolve,reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}
export async function writeDraft(key:string, revision:number, draft:Draft|null):Promise<number> {
  const db = await database()
  try {
    return await new Promise<number>((resolve,reject) => {
      const tx = db.transaction('drafts','readwrite')
      const store = tx.objectStore('drafts')
      const previous = store.get(key)
      previous.onsuccess = () => {
        if ((previous.result?.revision ?? 0)!==revision) { tx.abort(); return }
        if (draft) store.put({revision:revision+1,draft},key)
        else store.delete(key)
      }
      tx.oncomplete = () => resolve(draft ? revision+1 : 0)
      tx.onabort = () => reject(tx.error ?? new Error('DRAFT_CHANGED'))
    })
  } finally { db.close() }
}
