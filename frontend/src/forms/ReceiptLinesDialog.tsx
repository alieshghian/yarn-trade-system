import {useCallback,useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react'
import type {Language} from '../i18n'
import {treasuryDefaults} from './TreasuryAccountModel'
import {currentUserKey} from '../api'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {EnterOrderButton,type EnterOrder} from './ReceiptEnterOrder'
import {ReceiptRow,ReceiptValidationPreview,receiptDetailColumns,type RowIssue} from './CustomerReceiptRows'
import {validReceiptBankName,dueIso,newLine,receiptLineStarted,validAmount,type Line,type ReceiptSection,type ReceiptSectionDraft} from './CustomerReceiptModel'
import type {ChequeQrFields} from './CustomerChequeScan'
import type {Translate} from './CustomerReceiptLabels'
import './receipt-payment-lines.css'

const entering = 'input:not([type=hidden],[readonly],:disabled), select:not(:disabled), textarea:not(:disabled)'
const rowMethod = {bank:'BankTransfer',own:'Check',third:'ThirdPartyCheck'} as const
const maxLines = 100

export function ReceiptPosition({customerName,balance,total,loading}:{customerName:string;balance?:string;total:bigint;loading?:boolean}) {
  if(!customerName)return null
  if(balance===undefined)return <p className="payment-position" role="status">{loading?'در حال دریافت ماندهٔ حساب…':'ماندهٔ حساب در دسترس نیست.'}</p>
  const next=BigInt(balance)-total
  const label=next>0n?'بدهکاری':next<0n?'بستانکاری':'ماندهٔ حساب'
  return <div className="payment-position" data-debtor={next>0n||undefined} aria-live="polite">
    <span className="receipt-position-label" title={customerName}>{label} {customerName} ·</span>{' '}
    <span className="receipt-position-amount"><bdi>{(next<0n?-next:next).toLocaleString('fa-IR')}</bdi> ریال</span>
  </div>
}

type Props = {
  centerId?:string
  section:ReceiptSection; initial:ReceiptSectionDraft; language:Language; t:Translate
  customerId:string; customerName:string; balance?:string; otherTotal:bigint
  otherPhotos:File[]; validate:(row:Line, rows:Line[], field?:string)=>RowIssue|undefined
  cancel:()=>void; confirm:(rows:Line[])=>void; pause:(section:ReceiptSectionDraft)=>void
}

export function ReceiptLinesDialog({centerId,section,initial,language,t,customerId,customerName,balance,otherTotal,otherPhotos,validate,cancel,confirm,pause}:Props) {
  const [rows,setRows]=useState(()=>initial.rows.length?initial.rows:[newLine(rowMethod[section])])
  const rowsRef=useRef(rows)
  const [issue,setIssue]=useState<RowIssue>()
  const [error,setError]=useState('')
  const [edited,setEdited]=useState(false)
  const [width,setWidth]=useState<number>()
  const area=useRef<HTMLFormElement>(null)
  const submitButton=useRef<HTMLButtonElement>(null)
  const detailColumns=receiptDetailColumns(section,t)
  const cheque=section!=='bank'
  const entryStart=cheque?'scan':'amount'
  const preference='customer-receipt:enter:'+currentUserKey()
  const [locked,setLocked]=useState<EnterOrder|null>(()=>{const value=localStorage.getItem(preference);return value==='down'||value==='across'?value:null})
  const [direction,setDirection]=useState<EnterOrder>(locked??'across')
  const title=t(rowMethod[section])
  const started=rows.filter(receiptLineStarted)
  const complete=started.filter(row=>!validate(row,rows))
  const amount=complete.reduce((sum,row)=>sum+BigInt(row.amount),0n)
  const pending=started.length-complete.length
  const target=validAmount(initial.target)?BigInt(initial.target):undefined
  const set=useCallback((next:Line[])=>{rowsRef.current=next;setRows(next);setEdited(true);setIssue(undefined);setError('')},[])
  const patch=useCallback((id:string,changes:Partial<Line>)=>{
    set(rowsRef.current.map(row=>row.id===id?{...row,...changes,autoAdded:false}:row))
  },[set])
  const bankDefault=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(section!=='bank')return
    const abort=new AbortController()
    treasuryDefaults('IRR',abort.signal).then(defaults=>{
      if(abort.signal.aborted||!defaults.bank)return
      bankDefault.current=defaults.bank
      if(initial.rows.length&&initial.rows[0].cashOrBankAccount)return
      const first=rowsRef.current[0]
      if(first?.method==='BankTransfer'&&!first.treasuryAccountId)patch(first.id,{treasuryAccountId:defaults.bank})
    }).catch(()=>{})
    return ()=>abort.abort()
  },[section,initial,patch])
  function fields(row:HTMLElement|null){
    return [...(row?.querySelectorAll<HTMLElement>(entering)??[])].filter(input=>input.getClientRects().length>0)
  }
  function focus(id:string,step=entryStart) {
    requestAnimationFrame(()=>{
      const row=area.current?.querySelector<HTMLElement>('[data-receipt-row="'+id+'"]')??null
      const controls=fields(row)
      const control=step==='photo'?row?.querySelector<HTMLInputElement>('[data-receipt-cell=photo] input[type=file]'):
        controls.find(input=>input.closest<HTMLElement>('[data-receipt-cell]')?.dataset.receiptCell===step&& !input.matches('[type=file]'))??controls[0]
      control?.focus()
      if(step==='amount'&&cheque&&control instanceof HTMLInputElement)control.select()
    })
  }
  useLayoutEffect(()=>{
    const originalOpener=document.activeElement?.closest('.customer-receipt')
    const update=()=>{const size=originalOpener?.getBoundingClientRect().width;if(size)setWidth(size)}
    update()
    const observer=new ResizeObserver(update)
    if(originalOpener)observer.observe(originalOpener)
    focus(rowsRef.current[0].id)
    return ()=>observer.disconnect()
  },[])
  function nextChequeField(row:Line, after?:string) {
    const information = [
      ['bank', validReceiptBankName(row.bankName)],
      ['branchCode', true],
      ['checkNumber', Boolean(row.checkNumber.trim())],
      ['account', Boolean(row.accountNumber.trim())],
      ['sayadNumber', Boolean(row.sayadNumber.trim())],
      ['dueDate', Boolean(dueIso(row.due))],
      ['owner', row.method!=='ThirdPartyCheck'||Boolean(row.ownerName.trim())],
    ] as const
    const start=after?information.findIndex(([field])=>field===after)+1:0
    return information.slice(start).find(([,filled])=>!filled)?.[0]??'amount'
  }
  function acceptChequeScan(id:string,fields:ChequeQrFields) {
    const row=rowsRef.current.find(item=>item.id===id)
    if(!row)return
    const values=Object.fromEntries(Object.entries(fields).filter(([field])=>!String(row[field as keyof ChequeQrFields]??'').trim()))
    if(Object.keys(values).length)patch(id,values)
    focus(id,nextChequeField({...row,...values}))
  }
  function nextRow(index:number,step=entryStart) {
    const adjacent=rowsRef.current[index+1]
    if(adjacent){focus(adjacent.id,step);return}
    if(rowsRef.current.length>=maxLines){area.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus();return}
    const fresh=newLine(rowMethod[section])
    if(section==='bank')fresh.treasuryAccountId=bankDefault.current
    set([...rowsRef.current,fresh])
    focus(fresh.id,step)
  }
  function fail(problem:RowIssue) {setIssue(problem);focus(problem.id,problem.field)}
  function validateRows() {
    const active=rowsRef.current.filter(receiptLineStarted)
    for(const row of active){
      const problem=validate(row,rowsRef.current)
      if(problem){fail(problem);return}
    }
    if(target!==undefined && target!==active.reduce((sum,row)=>sum+BigInt(row.amount),0n)) {
      setError('جمع ردیف‌ها باید با مبلغ واردشده در سند برابر باشد.')
      return
    }
    confirm(active)
  }
  function attachments(id:string,files:File[]) {
    const lines=rowsRef.current
    const row=lines.find(item=>item.id===id)
    if(!row||!files.length)return false
    if(files.some(file=>!['image/png','image/jpeg'].includes(file.type)||!file.size||file.size>25_000_000)){
      setError(t('fileError'));return false
    }
    const existing=[...otherPhotos,...lines.flatMap(item=>item.photos.map(photo=>photo.file))]
    for(const file of files){
      if(existing.some(item=>item.name===file.name&&item.size===file.size&&item.lastModified===file.lastModified)){
        setError(t('duplicatePhoto'));return false
      }
      existing.push(file)
    }
    patch(id,{photos:[...row.photos,...files.map(file=>({key:crypto.randomUUID(),file}))]})
    if(!cheque){
      const index=rowsRef.current.findIndex(item=>item.id===id)
      const updated=rowsRef.current[index]
      if(index===rowsRef.current.length-1&&!validate(updated,rowsRef.current))nextRow(index)
    }
    return true
  }
  function navigate(event:KeyboardEvent<HTMLFormElement>) {
    if(event.defaultPrevented||event.nativeEvent.isComposing||event.metaKey||event.altKey)return
    if(event.key==='F3'){event.preventDefault();event.stopPropagation();if(!event.repeat)validateRows();return}
    if(event.ctrlKey&&event.key==='Delete'){event.preventDefault();clearRows();return}
    const input=event.target as HTMLElement
    const row=input.closest<HTMLElement>('[data-receipt-row]')
    const step=input.closest<HTMLElement>('[data-receipt-cell]')?.dataset.receiptCell
    if(!row||!step||step==='scan'||!input.matches(entering)||input.matches('[type=file]')||event.ctrlKey)return
    const enter=event.key==='Enter'
    if(!enter&&!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return
    if(!enter&&input instanceof HTMLInputElement&&input.selectionStart!==null&&
      input.selectionStart===input.selectionEnd &&
      (event.key==='ArrowLeft'&&input.selectionStart>0||event.key==='ArrowRight'&&input.selectionEnd<input.value.length))return
    event.preventDefault();event.stopPropagation()
    const index=rowsRef.current.findIndex(item=>item.id===row.dataset.receiptRow)
    const current=rowsRef.current[index]
    if(!current)return
    if(enter){
      const problem=validate(current,rowsRef.current,step)
      if(problem){fail(problem);return}
      if(!cheque&&!event.shiftKey&&step==='trackingNumber'&&direction==='across'){
        const incomplete=validate(current,rowsRef.current)
        if(incomplete)fail(incomplete)
        else nextRow(index)
        return
      }
      if(cheque&&!event.shiftKey){
        if(step==='amount'){
          const incomplete=validate(current,rowsRef.current)
          if(incomplete)fail(incomplete)
          else nextRow(index)
        }else focus(current.id,nextChequeField(current,step))
        return
      }
    }
    const backward=event.shiftKey&&enter||event.key==='ArrowUp'||event.key===(language==='fa'?'ArrowRight':'ArrowLeft')
    const shift=backward?-1:1
    const vertical=event.key==='ArrowUp'||event.key==='ArrowDown'||(enter&&direction==='down')
    if(!vertical){
      const list=fields(row)
      const next=list[list.indexOf(input)+shift]
      if(next){next.focus();return}
    }
    const adjacent=rowsRef.current[index+shift]
    if(adjacent){focus(adjacent.id,vertical?step:'amount');return}
    if(!enter||backward)return
    const problem=validate(current,rowsRef.current)
    if(problem){fail(problem);return}
    nextRow(index,vertical?step:entryStart)
  }
  function clearRows() {
    if(rowsRef.current.some(receiptLineStarted)&&!window.confirm('همهٔ ردیف‌های این پنجره حذف شوند؟'))return
    const fresh=newLine(rowMethod[section])
    set([fresh]);focus(fresh.id)
  }
  function remove(id:string) {
    const previous=rowsRef.current
    const remaining=previous.filter(row=>row.id!==id)
    if(!remaining.length)remaining.push(newLine(rowMethod[section]))
    set(remaining);focus(remaining[Math.min(previous.findIndex(row=>row.id===id),remaining.length-1)].id)
  }
  function lockDirection() {
    const next=locked?null:direction
    if(next)localStorage.setItem(preference,next)
    else localStorage.removeItem(preference)
    setLocked(next)
  }
  return <FormDocumentDialog language={language} title={title} workspace panelClassName="payment-lines-dialog receipt-payment-lines"
    dirty={edited} onClose={cancel} renderBody={()=> <form ref={area} className="receipt-detail-form" data-form-scope="" data-workspace-save-scope="" style={width?{maxWidth:width}:undefined}
      onKeyDown={navigate} onSubmit={e=>{e.preventDefault();validateRows()}} noValidate>
      <header className="payment-lines-header">
        <div className="payment-destination"><label><span>پرداخت‌کننده · {title}</span><input readOnly value={customerName}/></label></div>
        <ReceiptPosition customerName={customerName} balance={balance} total={otherTotal+amount}/>
        <label><span>ارز دریافت</span><input readOnly value="ریال ایران · IRR"/></label>
        <div className="payment-totals">
          <span aria-live="polite">جمع مبلغ {complete.length?<bdi className="payment-total-amount">{amount.toLocaleString(language)}</bdi>:'—'}
            {target!==undefined&&<small> · مبلغ سند {target.toLocaleString(language)}</small>}</span>
          {!cheque&&<div className="payment-enter-order" role="group" aria-label="ترتیب اینتر"><span>ترتیب اینتر</span>
            <EnterOrderButton order={direction} locked={!!locked} disabled={false} toggleLock={lockDirection}
              changeDirection={()=>setDirection(current=>current==='across'?'down':'across')}/></div>}
          <span aria-live="polite">تعداد <bdi>{complete.length}</bdi> فقره
            {pending>0&&<small className="payment-incomplete-count"> · {pending} ردیف ناتمام</small>}</span>
        </div>
      </header>
      <div className="payment-lines-body cr-grid" data-receipt-details={section}>
        <table className="payment-entry-table" data-currency="IRR" aria-label={title}>
          <colgroup><col className="payment-number-column"/>{detailColumns.map(([column])=><col key={column} className={column==='amount'?'payment-amount-column':undefined} data-receipt-column={column}/>)}
            <col className="payment-proof-column"/><col className="payment-action-column"/></colgroup>
          <thead><tr><th scope="col">ردیف</th>
            {detailColumns.map(([column,label])=><th key={column} scope="col" data-receipt-column={column} title={label}>{label}</th>)}
            <th scope="col">پیوست</th><th scope="col">عملیات</th></tr></thead>
          <tbody>{rows.map((row,index)=><ReceiptRow centerId={centerId} key={row.id} row={row} index={index}
            language={language} t={t} disabled={false} customerId={customerId} issue={issue?.id===row.id?issue:undefined}
            patch={patch} commit={()=>{}} remove={remove} selectPhotos={attachments} onChequeScan={acceptChequeScan} focusCell={focus}/>)}</tbody>
        </table>
        <div className="payment-table-actions"><button type="button" className="quiet payment-delete-row"
          aria-keyshortcuts="Control+Delete" disabled={!started.length} onClick={clearRows}>حذف همهٔ ردیف‌ها</button></div>
        {error&&submitButton.current&&<ReceiptValidationPreview message={error} anchor={submitButton.current}/>}
      </div>
      <footer className="payment-lines-footer">
        <button type="button" className="quiet" onClick={()=>pause({rows:rows.filter(receiptLineStarted),target:initial.target})}>ادامه در فرصت بعد</button>
        <button type="button" className="quiet" onClick={cancel}>انصراف</button>
        <button ref={submitButton} type="submit" className="primary" data-save-action="true" aria-keyshortcuts="F3">تأیید ردیف‌ها (F3)</button>
      </footer>
    </form>}/>
}
