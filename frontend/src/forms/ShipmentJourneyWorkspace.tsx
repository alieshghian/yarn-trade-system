import { useCallback, useMemo, useRef, useState } from 'react'
import { apiRequest, currentUserKey } from '../api'
import { localTodayIso } from '../dateCalendar'
import type { Language } from '../i18n'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { Shortcut } from '../DefinitionControls'
import { ownsFormShortcut } from '../formInteraction'
import type { GridPage, GridQuery } from '../components/base-form/excelGrid'
import { ShipmentLoadingEntry, type Translate } from './ShipmentLoadingEntry'
import { ShipmentClearanceCosts } from './ShipmentClearanceCosts'
import { WarehouseIntake } from './WarehouseIntake'
import { DirectPurchaseEntry } from './DirectPurchaseEntry'
import './shipmentJourney.css'

type Stage='loaded'|'shipped'|'arrived'|'cleared'
const stages:Stage[]=['loaded','shipped','arrived','cleared']
type Row={id:string;billId:string;billNumber:string;containerNumber:string;containerType:string;loadingNumber:string|null;
  arrivalNumber:string|null;origin:string|null;destination:string|null;netKg:number;grossKg:number;cbm:number;eventDate:string|null}
type Selection={containerIds:string[];billIds:string[]}
type InvoiceDraft={id:string;internalNumber:string;supplier:string;directPurchase:boolean}
const empty:Selection={containerIds:[],billIds:[]}
const phase='/api/yarn-purchase-phase1/journeys/'
const permissions={colors:false,typography:false,formSize:false,tablePresentation:true}
const options={allowColumnReordering:true,protectExportSnapshot:true,intrinsicToolbarHeight:true}
function post<T>(path:string,body:unknown,signal?:AbortSignal) {
  return apiRequest<T>(phase+path,{method:'POST',body:JSON.stringify(body),signal})
}
export default function ShipmentJourneyWorkspace({language,onClose}:{language:Language;onClose:()=>void}) {
  const t:Translate=useCallback((fa,en,zh)=>language==='fa'?fa:language==='zh'?zh:en,[language])
  const titles={loaded:t('بارگیری‌شده','Loaded','已装载'),shipped:t('حمل‌شده','Shipped','已发运'),arrived:t('اعلام ورود شده','Arrived','已到达'),cleared:t('ترخیص‌شده','Cleared','已清关')}
  const actions={loaded:t('ثبت تاریخ حمل','Record dispatch','登记发运'),shipped:t('ثبت اعلام ورود','Register arrival','登记到达'),arrived:t('ثبت ترخیص','Record clearance','登记清关')}
  const [stage,setStage]=useState<Stage>('loaded')
  const [loading,setLoading]=useState(false)
  const [costRow,setCostRow]=useState<Row>()
  const [receiptRow,setReceiptRow]=useState<Row>()
  const [selection,setSelection]=useState<Selection>(empty)
  const [review,setReview]=useState<Row[]>()
  const [invoiceBill,setInvoiceBill]=useState('')
  const [issuedDrafts,setIssuedDrafts]=useState<InvoiceDraft[]>([])
  const [loadingInvoice,setLoadingInvoice]=useState<InvoiceDraft>()
  const [date,setDate]=useState(localTodayIso)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [revision,setRevision]=useState(0)
  const lock=useRef(false)
  const [target,setTarget]=useState<Stage>('shipped')
  const title=t('بارگیری و پیگیری حمل','Loading and transport','装载和运输跟踪')
  const columns=useMemo<GridColumn<Row>[]>(()=>{
    const make=(key:keyof Row,label:string,type:'text'|'number'='text'):GridColumn<Row>=>({id:key,label,type,width:150,value:row=>row[key]})
    return [make('loadingNumber',t('شماره بارگیری','Loading no.','装载单号')),make('billNumber',t('شماره بارنامه','Waybill','运单号')),
      make('containerNumber',t('کانتینر / تراک','Container / truck','集装箱号 / 车号')),make('containerType',t('نوع وسیله','Type','设备类型')),
      make('origin',t('مبدأ','Origin','始发地')),make('destination',t('مقصد','Destination','目的地')),
      make('netKg',t('وزن خالص','Net kg','净重 kg'),'number'),make('grossKg',t('وزن ناخالص','Gross kg','毛重 kg'),'number'),
      make('cbm','CBM','number'),make('eventDate',t('تاریخ مرحله','Stage date','阶段日期')),make('arrivalNumber',t('پرونده ورود / ترخیص','Arrival / clearance no.','到达/清关单号'))]
  },[t])
  const remote=useCallback((q:GridQuery,signal?:AbortSignal)=>post<GridPage<Row>>(stage+'/query',q,signal),[stage])
  function toggle(key:keyof Selection,id:string) {
    setSelection(s=>({...s,[key]:s[key].includes(id)?s[key].filter(x=>x!==id):[...s[key],id]}))
  }
  async function submit(confirm:boolean,next:Stage) {
    if(lock.current||!next)return
    lock.current=true;setBusy(true);setError('');setMessage('')
    try {
      if(confirm&&review){
        const result=await post<{count:number;number:string|null}>(next+'/confirm',{containerIds:review.map(r=>r.id),date})
        setMessage([titles[next],result.number,result.count].filter(Boolean).join(' · '))
        setReview(undefined);setSelection(empty);setStage(next);setRevision(n=>n+1)
      }else{
        const rows=await post<Row[]>(next+'/selection',{...selection,source:stage})
        setTarget(next);setDate(localTodayIso());setReview(rows)
      }
    }catch(e){setError((e as Error).message)}finally{lock.current=false;setBusy(false)}
  }
  async function issueInvoices(){
    if(lock.current || !invoiceBill)return
    lock.current=true;setBusy(true);setError('')
    try {
      const drafts=await post<InvoiceDraft[]>('bills/'+invoiceBill+'/invoice-drafts?date='+date,{})
      setIssuedDrafts(drafts)
      setMessage(drafts.map(x=>x.supplier+' · '+x.internalNumber).join(' / '))
      setInvoiceBill('')
    }catch(e){setError((e as Error).message)}finally{lock.current=false;setBusy(false)}
  }
  return <FormDocumentDialog language={language} title={title} onClose={onClose} panelClassName="shipment-workspace">
    <OperationalFormFrame nativeLayout formId="shipment-journeys" language={language} title={title} permissions={permissions}>
      {controls=><section className="shipment-surface" dir={language==='fa'?'rtl':'ltr'}>
        {loading?<ShipmentLoadingEntry language={language} t={t} saved={number=>{
          setLoading(false);setStage('loaded');setSelection(empty);setMessage(number);setRevision(n=>n+1)
        }}/>:<>
        <nav className="shipment-actions">{stages.map(value=><button type="button" disabled={busy||!!review}
          aria-pressed={stage===value} key={value} onClick={()=>{setStage(value);setSelection(empty);setError('')}}>{titles[value]}</button>)}
          {controls.actions}{controls.tools}<button type="button" disabled={busy||!!review} onClick={()=>{setLoading(true);setMessage('');setError('')}}>{t('بارگیری جدید','New loading','新建装载单')}</button></nav>
        <BaseFormGridBoundary key={stage} gridId={'shipment-'+stage} title={titles[stage]} language={language} columns={columns} rows={[]}
          operational={options} remoteQuery={remote} remoteQueryScope={revision} columnPreferencesStorageKey={'shipment:'+currentUserKey()+':'+stage}
          renderCell={(row,key)=>{
            if(stage==='cleared'&&key==='containerNumber')return <button type="button" title={t('رسید ورود به انبار','Warehouse receipt','入库单')} onClick={()=>setReceiptRow(row)}>{row.containerNumber}</button>
            if((stage==='cleared'||stage==='arrived')&&key==='arrivalNumber')
              return <button type="button" title={t('هزینه‌ها و مدارک','Costs and documents','费用和单据')} onClick={()=>setCostRow(row)}>{row.arrivalNumber}</button>
            if(key!=='containerNumber'&&key!=='billNumber')return row[key as keyof Row]??'—'
            const bill=key==='billNumber',id=bill?row.billId:row.id
            return <label onClick={e=>e.stopPropagation()}><input type="checkbox" disabled={busy||!!review||!bill&&selection.billIds.includes(row.billId)}
              checked={selection[bill?'billIds':'containerIds'].includes(id)||!bill&&selection.billIds.includes(row.billId)}
              onChange={()=>toggle(bill?'billIds':'containerIds',id)}/> <bdi>{row[key]}</bdi></label>
          }}/>
        <footer>{stage!=='cleared'&&<button className="primary" disabled={busy||!!review||selection.billIds.length+selection.containerIds.length===0}
          onClick={()=>void submit(false,stages[stages.indexOf(stage)+1])}>{actions[stage]}</button>}
          <button type="button" disabled={busy||!!review||selection.billIds.length!==1||selection.containerIds.length>0}
            onClick={()=>{setDate(localTodayIso());setError('');setInvoiceBill(selection.billIds[0])}}>{t('صدور فاکتور از بارنامه','Invoice from waybill','从运单开票')}</button>
          {stage==='loaded'&&<button disabled={busy||!!review||selection.billIds.length+selection.containerIds.length===0}
            onClick={()=>void submit(false,'arrived')}>{actions.shipped}</button>}</footer>
        </>}
        {loading&&<button type="button" onClick={()=>setLoading(false)}>{t('بازگشت به گزارش','Return to report','返回报表')}</button>}
        {message&&<p role="status">{message}</p>}
        {!loading&&issuedDrafts.length>0&&<nav className="shipment-actions">
          {issuedDrafts.map(draft=><button type="button" key={draft.id} onClick={()=>setLoadingInvoice(draft)}>
            {draft.directPurchase?t('فاکتور خرید غیرشراکتی','Non-partnership purchase invoice','非合伙采购发票')
              :t('فاکتور خرید شراکتی','Partnership purchase invoice','合伙采购发票')} · {draft.supplier} · <bdi>{draft.internalNumber}</bdi>
          </button>)}
        </nav>}
        {!review&&!invoiceBill&&error&&<p role="alert">{error}</p>}
        {invoiceBill&&<FormDocumentDialog language={language} title={t('فاکتور خرید هر فروشنده','Purchase draft per supplier','按供应商生成采购发票')} onClose={()=>{if(!busy)setInvoiceBill('')}}>
          <DualCalendarInput language={language} value={date} onChange={setDate}/>
          {error&&<p role="alert">{error}</p>}
          <button type="button" disabled={busy||!date} onClick={()=>void issueInvoices()}>{t('ایجاد پیش‌نویس فاکتورها','Create invoice drafts','生成发票草稿')}</button>
        </FormDocumentDialog>}
        {costRow&&<ShipmentClearanceCosts id={costRow.id} number={costRow.containerNumber} t={t} language={language} onClose={()=>setCostRow(undefined)}/>}
        {receiptRow&&<WarehouseIntake id={receiptRow.id} number={receiptRow.containerNumber} t={t} language={language} onClose={()=>setReceiptRow(undefined)}/>}
        {loadingInvoice&&<DirectPurchaseEntry key={loadingInvoice.id} id={loadingInvoice.id} direct={loadingInvoice.directPurchase}
          t={t} language={language} onClose={()=>setLoadingInvoice(undefined)}/>}
        {review&&stage!=='cleared'&&<FormDocumentDialog language={language} title={target==='arrived'?actions.shipped:actions[stage]} onClose={()=>{if(!busy)setReview(undefined)}}>
          <form onSubmit={event=>{event.preventDefault();if(!busy&&date)void submit(true,target)}} onKeyDown={event=>{
            if(event.key==='F3'&&ownsFormShortcut(event.currentTarget,event.nativeEvent)){
              event.preventDefault()
              event.currentTarget.requestSubmit()
            }
          }}>
          <DualCalendarInput language={language} value={date} onChange={setDate}/>
          <ul className="shipment-review">{review.map(r=><li key={r.id}><bdi>{r.billNumber} / {r.containerNumber}</bdi> · {r.destination}</li>)}</ul>
          {error&&<p role="alert">{error}</p>}
          <footer className="shortcut-bar" data-operational-action-bar>
            <Shortcut primary code="F3" runtimeAction="save"
              label={t('تأیید و ثبت','Confirm and save','确认保存')+' ('+review.length+')'} disabled={busy||!date}
              onClick={()=>void submit(true,target)}/>
          </footer>
          </form>
        </FormDocumentDialog>}
      </section>}
    </OperationalFormFrame>
  </FormDocumentDialog>
}
