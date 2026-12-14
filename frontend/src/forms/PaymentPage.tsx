import { SystemDocumentNumber } from '../components/base-form/SystemDocumentNumber'
import {useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent} from 'react'
import {apiRequest, currentUserKey, hasPermission} from '../api'
import {Field, Shortcut} from '../DefinitionControls'
import {localTodayIso} from '../dateCalendar'
import {text, type Language} from '../i18n'
import {BaseFormGridBoundary, type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import type {GridPage, GridQuery} from '../components/base-form/excelGrid'
import {FormCompositionSplitter} from '../components/base-form/FormCompositionSplitter'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {RialAmountPreview} from '../components/base-form/RialAmountPreview'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {TreasuryAccountLookup} from './TreasuryAccountLookup'
import {treasuryDefaults} from './TreasuryAccountModel'
import {CenterDeposits,type CenterDepositAccess} from './CenterDeposits'
import './invoiceWorkspace.css'

const endpoint = '/api/finance/payments'
type CashboxCheck = {id:string; number:string; sayadNumber?:string; owner:string; bank:string; amount:number; dueDate:string; rowVersion:string}
type Row = {id:string; method:string; amount:string|number; amountUSD?:number; exchangeRate?:number;
  account?:string; treasuryAccountId?:string; description?:string; checkId?:string; check?:CashboxCheck}
type Payment = {id:string; number:string; date:string; person:string; total:number; rowVersion:string; reversed:boolean}
type Detail = {header:Payment; lines:Row[]}
const newRow = ():Row => ({id:crypto.randomUUID(), method:'Cash', amount:''})
const fieldsSelector = 'input:not(:disabled):not([readonly]), select:not(:disabled)'
const amountOf = (row:Row) => Number(ungroupNumber(String(row.amount)))
const format = new Intl.NumberFormat('fa-IR')
const methodNames:Record<string,string> = {Cash:'نقدی', BankTransfer:'واریز بانکی', Check:'چک', ThirdPartyCheck:'چک شخص ثالث', USD:'دلار', Mixed:'ترکیبی'}
const directoryColumns:GridColumn<Payment>[] = [
  {id:'number',label:'شماره سند',width:260,type:'text',value:row=>row.number},
  {id:'date',label:'تاریخ',width:130,type:'date',value:row=>row.date},
  {id:'person',label:'گیرنده',width:205,type:'text',value:row=>row.person},
  {id:'total',label:'جمع ریالی',width:145,type:'number',value:row=>row.total},
]
const columns:GridColumn<Row>[] = [
  {id:'method',label:'روش پرداخت',width:145,type:'text',value:row=>methodNames[row.method]??row.method},
  {id:'amount',label:'مبلغ',width:155,type:'number',value:amountOf},
  {id:'account',label:'حساب / مرجع پرداخت',width:185,type:'text',value:row=>row.check?.number??row.checkId??row.account},
  {id:'description',label:'شرح',width:240,type:'text',value:row=>row.description},
]
const checkColumns:GridColumn<CashboxCheck>[] = [
  {id:'number',label:'شماره چک',width:135,type:'text',value:row=>row.number},
  {id:'sayadNumber',label:'صیادی',width:160,type:'text',value:row=>row.sayadNumber},
  {id:'owner',label:'صاحب چک',width:180,type:'text',value:row=>row.owner},
  {id:'bank',label:'بانک',width:135,type:'text',value:row=>row.bank},
  {id:'amount',label:'مبلغ ریالی',width:150,type:'number',value:row=>row.amount},
  {id:'dueDate',label:'سررسید',width:135,type:'date',value:row=>row.dueDate},
]
const preferences = {colors:false, typography:false, formSize:false, tablePresentation:true}

export default function PaymentPage({language,onClose}:{language:Language;onClose:()=>void}) {
  const title=text[language].payment
  const canPost=hasPermission('finance.create')&&hasPermission('finance.post')
  const canTransferCheck=hasPermission('checks.view')&&hasPermission('checks.edit')
  const [detail,setDetail]=useState<Detail>()
  const [centers,setCenters]=useState<CenterDepositAccess>()
  const [depositOpen,setDepositOpen]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    apiRequest<CenterDepositAccess>('/api/finance/center-deposits/centers',{signal:controller.signal}).then(result=>{
      if(result?.centers?.length&&!controller.signal.aborted){
        setCenters(result)
        if(!result.company){setDirectory(false);setDepositOpen(true)}
      }
    }).catch(e=>{if(!controller.signal.aborted&&e.status!==403&&e.status!==404)setError(e.message)})
    return ()=>controller.abort()
  },[])
  const [reversing,setReversing]=useState(false)
  async function reverse(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const reason=String(new FormData(event.currentTarget).get('reason')??'').trim()
    if(!detail||locked.current||!reason)return
    locked.current=true;setBusy(true);setError('')
    try{
      await apiRequest(endpoint+'/'+detail.header.id+'/reversal',{method:'POST',body:JSON.stringify({reason,rowVersion:detail.header.rowVersion})})
      setReversing(false)
      await open(detail.header.id)
    }catch(cause){setError((cause as Error).message)}
    finally{locked.current=false;setBusy(false)}
  }
  const [postedNumber,setPostedNumber]=useState('')
  const [date,setDate]=useState(localTodayIso),[person,setPerson]=useState(''),[description,setDescription]=useState('')
  const [rows,setRows]=useState<Row[]>(()=>[newRow()]),[directory,setDirectory]=useState(!canPost)
  const [checkTarget,setCheckTarget]=useState<string>()
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [preview,setPreview]=useState<{field:HTMLInputElement;value:string}>()
  const key=useRef(crypto.randomUUID()),locked=useRef(false),form=useRef<HTMLFormElement>(null)
  const entering=canPost&&!detail&&!postedNumber
  const display=detail?.lines??rows
  const total=detail?.header.total??rows.reduce((sum,row)=>sum+(row.method==='USD'?0:amountOf(row)||0),0)
  const usdTotal=display.reduce((sum,row)=>sum+(row.method==='USD'?(row.amountUSD??amountOf(row))||0:0),0)
  const focusDate=()=>requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>('[data-calendar-entry=active] .system-date-segment.day:not(:disabled)')?.focus())
  useEffect(()=>{focusDate()},[])
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>
    apiRequest<GridPage<Payment>>(endpoint+'/query',{method:'POST',body:JSON.stringify(request),signal}),[])
  const queryChecks=useCallback((request:GridQuery,signal?:AbortSignal)=>
    apiRequest<GridPage<CashboxCheck>>(endpoint+'/cashbox-checks/query',{method:'POST',body:JSON.stringify(request),signal}),[])
  useEffect(()=>{
    if(!entering)return
    const abort=new AbortController()
    treasuryDefaults('IRR',abort.signal).then(defaults=>{
      if(!abort.signal.aborted&&defaults.cash)setRows(current=>current.map(row=>row.method==='Cash'&&!row.treasuryAccountId?{...row,treasuryAccountId:defaults.cash!}:row))
    }).catch(()=>{})
    return ()=>abort.abort()
  },[entering])
  function reset(){
    key.current=crypto.randomUUID();setDetail(undefined);setPostedNumber('');setDate(localTodayIso())
    setPerson('');setDescription('');setRows([newRow()]);setError('');focusDate()
  }
  function patch(id:string,change:Partial<Row>){setRows(current=>current.map(row=>row.id===id?{...row,...change}:row))}
  function add(){
    if(rows.length>=100)return
    const row=newRow();setRows(current=>[...current,row])
    requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>(`[data-payment-row="${row.id}"] select`)?.focus())
  }
  async function open(id:string){
    setDetail(await apiRequest<Detail>(endpoint+'/'+id));setDirectory(false);setError('')
  }
  async function submit(event:FormEvent){
    event.preventDefault()
    if (locked.current || !entering) return
    if(!date||!person||rows.some(row=>{
      if(row.method==='ThirdPartyCheck')return !row.check
      if(row.method==='USD')return !/^\d{1,9}(\.\d{1,2})?$/.test(ungroupNumber(String(row.amount)))
        ||amountOf(row)<=0||!row.treasuryAccountId
      return !Number.isSafeInteger(amountOf(row))||amountOf(row)<=0||row.method==='BankTransfer'&&!row.treasuryAccountId
    })){
      setError('گیرنده، تاریخ، مبلغ و اطلاعات لازم هر روش پرداخت را مشخص کنید.');return
    }
    locked.current=true;setBusy(true);setError('');setPreview(undefined)
    try {
      const saved=await apiRequest<{id:string;documentNumber:string}>(endpoint,{method:'POST',
        body:JSON.stringify({requestId:key.current,personId:person,date,description,lines:rows.map(row=>({
          method:row.method,amountIRR:row.method==='USD'||row.method==='ThirdPartyCheck'?0:amountOf(row),
          amountUSD:row.method==='USD'?amountOf(row):undefined,checkId:row.check?.id,checkVersion:row.check?.rowVersion,
          account:row.account,treasuryAccountId:row.treasuryAccountId,description:row.description
        }))})})
      setPostedNumber(saved.documentNumber)
      await open(saved.id)
    }catch(reason){setError((reason as Error).message)}
    finally{locked.current=false;setBusy(false)}
  }
  function keyboard(event:KeyboardEvent<HTMLFormElement>){
    if(event.defaultPrevented||!entering||busy)return
    if(event.key==='F3'){event.preventDefault();form.current?.requestSubmit();return}
    if(event.key!=='Enter'||!(event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement)
      ||event.target.closest('.system-date-input,[role=combobox]'))return
    const fields=[...(form.current?.querySelectorAll<HTMLElement>(fieldsSelector)??[])]
      .filter(field=>field.getClientRects().length&&field.closest('[data-payment-entry], [data-payment-row]'))
    const next=fields[fields.indexOf(event.target)+1]
    if(next){event.preventDefault();next.focus()}
  }
  if(centers&&!centers.company)return <CenterDeposits language={language} access={centers} close={onClose}/>
  return <OperationalFormFrame formId="payments-preview" title={title} language={language} permissions={preferences} nativeLayout>
    {controls=><section className="invoice-sale-surface" aria-label={title}>
      <header className="invoice-sale-title"><strong>{title}</strong>{controls.actions}{controls.tools}</header>
      <form ref={form} className="invoice-sale-form" data-entry-active={entering&&!busy||undefined}
        data-entry-focus-key="payment" noValidate onSubmit={submit} onKeyDown={keyboard}>
        <FormCompositionSplitter language={language} editor={<div className="invoice-sale-header" data-payment-entry data-entry-grid>
          <div data-field-id="payment-date" data-enter-target="payment-person">
            <DualCalendarInput language={language} value={detail?.header.date??date} onChange={setDate} disabled={!entering||busy}/>
          </div>
          <Field className="system-document-number-host" label="شماره سند"><SystemDocumentNumber label="شماره سند" value={detail?.header.number??postedNumber}/></Field>
          <div data-field-id="payment-person"><Field label="گیرنده" container="div">{entering?<SystemLookup field="payment-person" label="گیرنده" language={language}
            settings={{sourceId:'persons'}} required value={person} onChange={setPerson} disabled={busy}
            onSelected={()=>form.current?.querySelector<HTMLInputElement>('[name=payment-description]')?.focus()}/>:<input readOnly value={detail?.header.person??''}/>}</Field></div>
          {entering&&<Field label="شرح"><input name="payment-description" value={description} maxLength={500}
            onChange={event=>setDescription(event.target.value)} disabled={busy}/></Field>}
        </div>} grid={<div className="invoice-sale-lines">
          <BaseFormGridBoundary title="اقلام پرداخت" gridId="payment-lines" language={language} columns={columns} rows={display}
            fillViewport columnPreferencesStorageKey={currentUserKey()+':payment-lines'} operational={{allowColumnReordering:true}}
            renderCell={(row,column)=>{
              if(!entering)return column==='amount'
                ?row.method==='USD'?`${format.format(row.amountUSD??0)} دلار · ${format.format(amountOf(row))} ریال`:`${format.format(amountOf(row))} ریال`
                :columns.find(col=>col.id===column)?.value(row)?.toString()
              return <div data-payment-row={row.id}>
                {column==='method'?<select aria-label="روش پرداخت" value={row.method} disabled={busy}
                  onChange={event=>patch(row.id,{method:event.target.value,amount:'',account:undefined,treasuryAccountId:undefined,check:undefined})}>
                  <option value="Cash">نقدی</option><option value="BankTransfer">واریز بانکی</option><option value="USD">دلار</option>
                  {canTransferCheck&&<option value="ThirdPartyCheck">چک شخص ثالث از صندوق</option>}</select>
                :column==='amount'&&row.method==='ThirdPartyCheck'?<output>{row.check?format.format(row.check.amount)+' ریال':'—'}</output>
                :column==='amount'?<GroupedNumberInput aria-label={row.method==='USD'?'مبلغ (دلار)':'مبلغ (ریال)'} value={String(row.amount)} disabled={busy}
                  inputMode={row.method==='USD'?'decimal':'numeric'}
                  onFocus={event=>{const value=ungroupNumber(event.currentTarget.value);if(row.method!=='USD'&&/^\d{1,15}$/.test(value))setPreview({field:event.currentTarget,value})}}
                  onBlur={()=>setPreview(undefined)} onValueChange={amount=>patch(row.id,{amount})}
                  onInput={event=>{const field=event.currentTarget,value=ungroupNumber(field.value)
                    setPreview(row.method!=='USD'&&/^\d{1,15}$/.test(value)?{field,value}:undefined)}}/>
                :column==='account'&&row.method==='ThirdPartyCheck'?<button type="button" disabled={busy}
                  onClick={()=>setCheckTarget(row.id)}>{row.check?.number??'انتخاب چک از صندوق'}</button>
                :column==='account'?<TreasuryAccountLookup kind={row.method==='BankTransfer'?'Bank':'Cashbox'} currency={row.method==='USD'?'USD':'IRR'}
                  field={'payment-treasury-'+row.id} label="حساب پرداخت" language={language} disabled={busy}
                  value={row.treasuryAccountId??''} onChange={treasuryAccountId=>patch(row.id,{treasuryAccountId:treasuryAccountId||undefined})}/>
                :<input aria-label={column==='account'?'حساب / مرجع واریز':'شرح ردیف'} disabled={busy}
                  maxLength={column==='account'?120:500} value={column==='account'?row.account??'':row.description??''}
                  onChange={event=>patch(row.id,column==='account'?{account:event.target.value}:{description:event.target.value})}/>}
              </div>
            }}
            rowActions={entering?row=>[{id:'remove',label:'حذف ردیف',run:()=>{if(!busy)setRows(current=>current.length>1?current.filter(x=>x.id!==row.id):[newRow()])}}]:undefined}/>
          {preview&&<RialAmountPreview amount={preview.value} anchor={preview.field}/>}
        </div>}/>
        <div className="laboratory-invoice-summary sale-invoice-summary">
          <div className="invoice-summary-card"><span>جمع پرداخت</span><output>{format.format(total)} ریال{usdTotal>0&&
            <> · {format.format(usdTotal)} دلار{entering&&' با نرخ قطعی تاریخ سند محاسبه می‌شود'}</>}</output></div>
        </div>
        {error&&<p role="alert">{error}</p>}
      </form>
      <footer className="shortcut-bar laboratory-footer">
        {entering?<><Shortcut primary code="F3" label="ثبت پرداخت" disabled={busy} onClick={()=>form.current?.requestSubmit()}/>
          <Shortcut code="" label="افزودن ردیف" disabled={busy||rows.length>=100} onClick={add}/></>
          :canPost&&<Shortcut code="" label="جدید" disabled={busy} onClick={reset}/>}
        {detail?.header.reversed?<strong>باطل‌شده</strong>:detail&&hasPermission('finance.edit')&&hasPermission('finance.post')&&
          (!detail.lines.some(line=>line.checkId)||canTransferCheck)&&<Shortcut code="" label="ابطال پرداخت" disabled={busy} onClick={()=>{setError('');setReversing(true)}}/>}
        {centers&&<Shortcut code="" label="واریز مراکز" disabled={busy} onClick={()=>setDepositOpen(true)}/>}
        <Shortcut code="" label="اسناد پرداخت" disabled={busy} onClick={()=>setDirectory(true)}/>
        <Shortcut code="Esc" label="خروج" disabled={busy} onClick={onClose}/>
      </footer>
      {depositOpen&&centers&&<CenterDeposits language={language} access={centers} close={()=>setDepositOpen(false)}/>}
      {reversing&&detail&&<FormDocumentDialog language={language} title={'ابطال پرداخت · '+detail.header.number} onClose={()=>{if(!busy)setReversing(false)}}>
        <form className="cr-correction" onSubmit={reverse}>
          <label>دلیل ابطال<textarea name="reason" required autoFocus maxLength={500} disabled={busy}/></label>
          {error&&<p role="alert">{error}</p>}
          <div className="form-document-settings-buttons">
            <button className="primary" disabled={busy} type="submit">ابطال پرداخت</button>
            <button type="button" disabled={busy} onClick={()=>setReversing(false)}>انصراف</button>
          </div>
        </form>
      </FormDocumentDialog>}
      {directory&&<FormDocumentDialog title="اسناد پرداخت" language={language} onClose={()=>setDirectory(false)}>
        <BaseFormGridBoundary title="اسناد پرداخت" gridId="payment-directory" language={language} columns={directoryColumns}
          rows={[]} remoteQuery={query} operational={{allowColumnReordering:true}} columnPreferencesStorageKey={currentUserKey()+':payment-directory'}
          renderCell={(row,column)=>column==='number'?<button className="invoice-number-link" type="button" onClick={()=>void open(row.id).catch(reason=>setError(reason.message))}>{row.number}</button>
            :directoryColumns.find(col=>col.id===column)?.value(row)?.toString()}/>
        {error&&<p role="alert">{error}</p>}
      </FormDocumentDialog>}
      {checkTarget&&<FormDocumentDialog title="انتخاب چک از صندوق" language={language} onClose={()=>setCheckTarget(undefined)}>
        <BaseFormGridBoundary title="چک‌های قابل واگذاری" gridId="payment-cashbox-checks" language={language} columns={checkColumns}
          rows={[]} remoteQuery={queryChecks} operational={{allowColumnReordering:true}}
          columnPreferencesStorageKey={currentUserKey()+':payment-cashbox-checks'}
          renderCell={(row,column)=>column==='number'?<button className="invoice-number-link" type="button" onClick={()=>{
            patch(checkTarget,{check:row,amount:row.amount})
            setCheckTarget(undefined)
          }}>{row.number}</button>:checkColumns.find(col=>col.id===column)?.value(row)?.toString()}/>
      </FormDocumentDialog>}
    </section>}
  </OperationalFormFrame>
}
