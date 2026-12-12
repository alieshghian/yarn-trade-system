import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'

// Use the same date conversion and digit normalization as the rendered form.
function source(path, dependencies={}) {
  let code=readFileSync(new URL(path,import.meta.url),'utf8')
  for(const [name,url] of Object.entries(dependencies))code=code.replace("'"+name+"'",JSON.stringify(url))
  return 'data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(code)).toString('base64')
}
const calendar=source('../dateCalendar.ts',{'./persianDate':source('../persianDate.ts')})
const {newDraft,newLine,receiptLineStarted,receiptTotals,persianDate,dueIso,validAmount,lineBody}=await import(source('./CustomerReceiptModel.ts',{
  '../laboratoryPreview':source('../laboratoryPreview.ts'),'../dateCalendar':calendar,'../components/base-form/groupedNumber':source('../components/base-form/groupedNumber.ts')
}))

test('mixed receipt weights cash and bank on the receipt date and cheques on their maturities',()=>{
  const draft=newDraft({id:'s',customerId:'b',saleDate:'2025-01-01',saleNumber:'S1'})
  draft.documentDate='2025-01-11'
  draft.lines=['Cash','BankTransfer','Check','ThirdPartyCheck'].map((method,index)=>({
    ...newLine(method),amount:'1000',due:index===2?persianDate('2025-01-21'):persianDate('2025-02-10')
  }))
  const totals=receiptTotals(draft)
  assert.deepEqual(totals.checksDue,{iso:'2025-01-31',days:30})
  assert.deepEqual(totals.allDue,{iso:'2025-01-21',days:20})
  assert.equal(totals.total,4000n)
  delete draft.sale
  assert.deepEqual(receiptTotals(draft).allDue,{iso:'2025-01-21',days:10})
})
test('exact rial arithmetic, date offsets and negative midpoints',()=>{
  const draft=newDraft()
  draft.documentDate='2025-01-11'
  draft.lines=['2025-01-10','2025-01-11'].map(iso=>({...newLine('Check'),amount:'400000000000000001',due:persianDate(iso)}))
  assert.equal(receiptTotals(draft).total,800000000000000002n)
  assert.deepEqual(receiptTotals(draft).allDue,{iso:'2025-01-10',days:-0.5})
  assert.equal(String(lineBody(draft.lines[0]).amountIRR),'400000000000000001')
  assert.equal(validAmount('1e4'),false)
  assert.equal(validAmount('1.5'),false)
  assert.equal(validAmount('000'),false)
})
test('incomplete maturities suppress both dates, cash only has no cheque maturity',()=>{
  const draft=newDraft();draft.documentDate='2025-01-11'
  draft.lines=[{...newLine(),amount:'5'}]
  assert.equal(receiptTotals(draft).checksDue,null)
  assert.equal(receiptTotals(draft).allDue.days,0)
  draft.lines.push({...newLine('ThirdPartyCheck'),amount:'3',due:'۱۴۰۳/۱۳/۴۵'})
  assert.equal(receiptTotals(draft).checksDue,null)
  assert.equal(receiptTotals(draft).allDue,null)
  assert.equal(dueIso('۱۴۰۳/۱۳/۴۵'),null)
})
test('method-specific wire data preserves cheque digits and strips obsolete cheque fields on transfer',()=>{
  const row={...newLine('ThirdPartyCheck'),amount:'9000',checkNumber:'۰۰۱۲۳',ownerName:'  دیگری ',due:persianDate('2027-01-11')}
  assert.equal(lineBody(row).ownerName,'دیگری')
  assert.equal(lineBody(row).checkNumber,'00123')
  assert.equal(lineBody(row).dueDate,'2027-01-11')
  const transfer=lineBody({...row,method:'BankTransfer',cashOrBankAccount:' بانک '})
  assert.equal(transfer.cashOrBankAccount,'بانک')
  assert.equal(transfer.ownerName,null)
  assert.equal(transfer.dueDate,null)
  assert.equal(transfer.checkNumber,null)
})

test('third-party deposits remain bank payments at the receipt date and keep the recipient separate',()=>{
  const draft=newDraft()
  draft.documentDate='2025-01-11'
  const transfer={...newLine('ThirdPartyBankTransfer'),amount:'1200',cashOrBankAccount:' حساب ۱۲ ',depositRecipientId:'other'}
  draft.lines=[{...newLine('BankTransfer'),amount:'300'},transfer]
  assert.equal(receiptTotals(draft).total,1500n)
  assert.equal(receiptTotals(draft).bank,1500n)
  assert.equal(receiptTotals(draft).thirdPartyBank,1200n)
  assert.equal(receiptTotals(draft).checks,0n)
  assert.deepEqual(receiptTotals(draft).allDue,{iso:'2025-01-11',days:0})
  assert.equal(lineBody(transfer).depositRecipientId,'other')
  assert.equal(lineBody(transfer).cashOrBankAccount,'حساب ۱۲')
  assert.equal(lineBody({...transfer,method:'BankTransfer'}).depositRecipientId,undefined)
})

test('default bank metadata does not count as an unfinished receipt row',()=>{
  const row={...newLine('BankTransfer'),treasuryAccountId:'default-bank',cashOrBankAccount:'2344',bankName:'بانک سپه',branchName:'مرکزی'}
  assert.equal(receiptLineStarted(row),false)
  assert.equal(receiptLineStarted({...row,amount:'1200'}),true)
  assert.equal(receiptLineStarted({...row,trackingNumber:'TR-01'}),true)
})
