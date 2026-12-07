import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import { apiRequest, currentUserKey, downloadAttachment } from '../api'
import { localTodayIso } from '../dateCalendar'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import type { Language } from '../i18n'
import type { Translate } from './ShipmentLoadingEntry'

type Cargo={id:string;supplier:string;description:string;netKg:number;cbm:number;purchaseKind:string;contractId:string|null}
type Expense={id:string;category:string;expenseDate:string;amount:number;currency:string;notes:string|null;sharesJson:string}
type Attachment={id:string;originalFileName:string}
export function ShipmentClearanceCosts({id,number,language,t,onClose}:{id:string;number:string;language:Language;t:Translate;onClose:()=>void}){
  const path='/api/yarn-purchase-phase1/journeys/'+id+'/expenses'
  const [data,setData]=useState<{cargo:Cargo[]}>()
  const query=useCallback((q:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<Expense>>(path+'/query',{method:'POST',signal,body:JSON.stringify(q)}),[path])
  const [date,setDate]=useState(localTodayIso)
  const [amount,setAmount]=useState('')
  const [currency,setCurrency]=useState('IRR')
  const [category,setCategory]=useState('')
  const [notes,setNotes]=useState('')
  const [manual,setManual]=useState<Record<string,string>>()
  const [selected,setSelected]=useState<Expense|null>(null)
  const [files,setFiles]=useState<Attachment[]>([])
  const [revision,setRevision]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const key=useRef(crypto.randomUUID())
  useEffect(()=>{
    const abort=new AbortController()
    apiRequest<NonNullable<typeof data>>(path,{signal:abort.signal}).then(setData).catch(e=>{if(!abort.signal.aborted)setError(e.message)})
    return ()=>abort.abort()
  },[path,revision])
  useEffect(()=>{
    setFiles([])
    if(!selected)return
    const abort=new AbortController()
    apiRequest<Attachment[]>('/api/attachments?entityType=YarnClearanceExpense&entityId='+selected.id,{signal:abort.signal})
      .then(setFiles).catch(e=>{if(!abort.signal.aborted)setError(e.message)})
    return ()=>abort.abort()
  },[selected,revision])
  const rows=data?.cargo??[]
  const byNet=rows.length>0&&rows.every(c=>c.purchaseKind==='PARTNERSHIP'&&c.contractId===rows[0].contractId)
  const total=rows.reduce((n,c)=>n+(byNet?c.netKg:c.cbm),0)
  function suggested(){
    let sum=0,previous=0
    return Object.fromEntries(rows.map(c=>{
      sum+=byNet?c.netKg:c.cbm
      const current=total?Math.round(Number(amount)*100*sum/total):0
      const share=(current-previous)/100
      previous=current
      return [c.id,share.toFixed(2)]
    }))
  }
  async function save(){
    setBusy(true);setError('')
    try {
      await apiRequest(path,{method:'POST',body:JSON.stringify({id:key.current,date,currency,category,amount:Number(amount),notes,
        manual:manual&&Object.fromEntries(Object.entries(manual).map(([id,v])=>[id,Number(v)]))})})
      key.current=crypto.randomUUID();setAmount('');setCategory('');setNotes('');setManual(undefined);setRevision(n=>n+1)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function attach(list:FileList|null){
    if(!selected||!list)return
    setBusy(true);setError('')
    try{for(const file of Array.from(list)){
      const body=new FormData()
      body.set('file',file);body.set('documentType',selected.category);body.set('entityId',selected.id);body.set('entityType','YarnClearanceExpense')
      await apiRequest('/api/attachments',{method:'POST',body})
    }}catch(e){setError((e as Error).message)}finally{setBusy(false);setRevision(n=>n+1)}
  }
  const categories=[t('پرداخت یکجا','Combined payment','合计付款'),t('ترخیصیه','Delivery order','提货单'),t('عوارض گمرکی','Customs duties','关税'),
    t('دموراژ','Demurrage','滞箱费'),t('انبارداری','Storage','仓储费'),t('مالیات ارزش افزوده','VAT','增值税'),
    t('حق‌العمل ترخیص‌کار','Broker fee','报关代理费'),t('بدون فیش رسمی','Without official receipt','无正式收据'),
    t('اموال تملیکی','Unclaimed goods fee','滞留货物费'),t('حمل تا کارخانه','Delivery to factory','运至工厂'),t('تخلیه','Unloading','卸货费')]
  const columns:GridColumn<Expense>[]=[
    {id:'category',width:175,type:'text',label:t('هزینه','Expense','费用'),value:r=>r.category},
    {id:'expenseDate',width:130,type:'text',label:t('تاریخ','Date','日期'),value:r=>r.expenseDate},
    {id:'amount',width:150,label:t('مبلغ','Amount','金额'),type:'number',value:r=>r.amount},
    {id:'currency',width:100,type:'text',label:t('ارز','Currency','币种'),value:r=>r.currency},
    {id:'notes',width:240,type:'text',label:t('شرح','Notes','说明'),value:r=>r.notes}]
  return <FormDocumentDialog language={language} title={t('هزینه‌های ترخیص','Clearance costs','清关费用')+' · '+number} onClose={()=>{if(!busy)onClose()}}>
    <DualCalendarInput value={date} onChange={setDate} language={language}/>
    <form className="shipment-header-fields" onSubmit={e=>{e.preventDefault();if(!busy)void save()}}>
      <label>{t('نوع هزینه','Category','费用类别')}<input required maxLength={120} list="journey-expense-categories" value={category} onChange={e=>setCategory(e.target.value)}/>
        <datalist id="journey-expense-categories">{categories.map(c=><option key={c} value={c}/>)}</datalist></label>
      <label>{t('مبلغ','Amount','金额')}<GroupedNumberInput step=".01" min=".01" required value={amount} onValueChange={v=>{setAmount(v);setManual(undefined)}}/></label>
      <label>{t('ارز','Currency','币种')}<select value={currency} onChange={e=>setCurrency(e.target.value)}>{['IRR','USD','CNY'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label>{t('شرح هزینه‌های مشمول','Included costs','所含费用')}<input value={notes} onChange={e=>setNotes(e.target.value)} maxLength={1000}/></label>
      <button type="button" disabled={!data||!(Number(amount)>0)} onClick={()=>setManual(manual?undefined:suggested())}>
        {manual?t('بازگشت به تقسیم خودکار','Automatic shares','自动分摊'):t('اصلاح دستی سهم‌ها','Edit shares','调整分摊')}</button>
      {manual&&rows.map(c=><label key={c.id}>{c.supplier} · {c.description}<GroupedNumberInput required min="0" step=".01" value={manual[c.id]} onValueChange={v=>setManual({...manual,[c.id]:v})}/></label>)}
      <button className="primary" disabled={!data||busy}>{t('ثبت هزینه','Save cost','保存费用')}</button>
    </form>
    <BaseFormGridBoundary language={language} gridId="shipment-expenses" title={number} columns={columns} rows={[]} remoteQuery={query} remoteQueryScope={revision}
      columnPreferencesStorageKey={'shipment-costs:'+currentUserKey()} onRowSelectionChange={setSelected} operational={{allowColumnReordering:true,protectExportSnapshot:true}}/>
    {selected&&<><label>{t('الصاق مدارک','Attach documents','添加凭证')}<input type="file" multiple disabled={busy} onChange={e=>void attach(e.target.files)}/></label>
      {files.map(f=><button key={f.id} onClick={()=>void downloadAttachment(f.id,f.originalFileName).catch(e=>setError(e.message))}>{f.originalFileName}</button>)}</>}
    {error&&<p role="alert">{error}</p>}
  </FormDocumentDialog>
}
