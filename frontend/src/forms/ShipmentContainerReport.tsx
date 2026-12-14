import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {apiRequest,currentUserKey,downloadAttachment,hasPermission} from '../api'
import {localTodayIso} from '../dateCalendar'
import {formatPersianDate} from '../persianDate'
import type {Language} from '../i18n'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {Shortcut} from '../DefinitionControls'
import {ownsFormShortcut} from '../formInteraction'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import type {Translate} from './ShipmentLoadingEntry'
import {ShipmentClearanceCosts} from './ShipmentClearanceCosts'
import {ShipmentDomesticTransport} from './ShipmentDomesticTransport'
import {WarehouseIntake} from './WarehouseIntake'
import './shipmentJourney.css'

const Purchase=lazy(()=>import('./YarnPurchaseRegisteredPreview').then(module=>({default:module.YarnPurchaseRegisteredPreview})))
const path='/api/yarn-purchase-phase1/container-report'
const options={allowColumnReordering:true,protectExportSnapshot:true,intrinsicToolbarHeight:true}
const customization={colors:false,typography:false,formSize:false,tablePresentation:true}
const dateColumns=new Set(['loadedOn','shippedOn','arrivedOn','clearedOn','domesticSentOn','receivedOn'])
type Stage='arrived'|'cleared'
type ReportRow={
  id:string;billId:string;supplier:string;containerNumber:string;billNumber:string;purchaseKind:string
  loadedOn:string|null;shippedOn:string|null;arrivedOn:string|null;clearedOn:string|null
  domesticSentOn:string|null;receivedOn:string|null;netKg:number;dispatchedKg:number;receivedKg:number
  resolvedKg:number;remainingKg:number;status:string
}
type Transition={id:string;containerNumber:string;status:'registered'|'unchanged'|'missing'|'notEligible'|'invalidDate'}
type Invoice={id:string;number:string;supplier:string;purchaseKind:string}
type Attachment={id:string;name:string;category:string}
type Documents={invoices:Invoice[];attachments:Attachment[]}

function ContainerDocuments({row,language,t,onClose,onInvoice,onCosts,onDomestic,onReceipt}:{
  row:ReportRow;language:Language;t:Translate;onClose:()=>void;onInvoice:(invoice:Invoice)=>void
  onCosts?:()=>void;onDomestic?:()=>void;onReceipt?:()=>void
}){
  const [data,setData]=useState<Documents>()
  const [error,setError]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    apiRequest<Documents>(path+'/'+row.id+'/documents',{signal:controller.signal}).then(setData)
      .catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[row.id])
  const columns:GridColumn<Invoice>[]=[
    {id:'number',label:t('شماره فاکتور','Invoice','发票号'),type:'text',width:155,value:invoice=>invoice.number},
    {id:'supplier',label:t('تأمین‌کننده','Supplier','供应商'),type:'text',width:240,value:invoice=>invoice.supplier},
  ]
  return <FormDocumentDialog language={language} workspace title={t('اسناد حمل','Shipment documents','运输文件')+' · '+row.containerNumber}
    onClose={onClose} panelClassName="shipment-workspace">
    <div className="shipment-surface">
      <BaseFormGridBoundary columns={columns} rows={data?.invoices??[]} language={language}
        title={t('فاکتورهای خرید','Purchase invoices','采购发票')} gridId="container-report-invoices"
        columnPreferencesStorageKey={currentUserKey()+':container-report-invoices'} operational={options}
        renderCell={(invoice,key)=>key==='number'?<button type="button" onClick={()=>onInvoice(invoice)}><bdi>{invoice.number}</bdi></button>:invoice.supplier}/>
      <ul>{data?.attachments.map(file=><li key={file.id}><button type="button"
        onClick={()=>downloadAttachment(file.id,file.name).catch(e=>setError(e.message))}>{file.name} · {file.category}</button></li>)}</ul>
      <footer className="shortcut-bar" data-operational-action-bar>
        {row.arrivedOn&&onCosts&&<button type="button" onClick={onCosts}>{t('هزینه‌ها و مدارک ترخیص','Clearance costs and documents','清关费用和文件')}</button>}
        {row.clearedOn&&hasPermission('inventory.view')&&<>
          {onDomestic&&<button type="button" onClick={onDomestic}>{t('بارنامه‌های داخلی و رسیدها','Domestic waybills and receipts','国内运单和收货')}</button>}
          {row.receivedOn&&!row.domesticSentOn&&onReceipt&&<button type="button" onClick={onReceipt}>{t('رسید انبار','Warehouse receipt','入库单')}</button>}
        </>}
      </footer>
      {error&&<p role="alert">{error}</p>}
    </div>
  </FormDocumentDialog>
}

export default function ShipmentContainerReport({language,onClose}:{language:Language;onClose:()=>void}){
  const t:Translate=useCallback((fa,en,zh)=>language==='fa'?fa:language==='zh'?zh:en,[language])
  const title=t('گزارش کانتینرها','Container report','集装箱报表')
  const [selected,setSelected]=useState<Record<string,ReportRow>>({})
  const [stage,setStage]=useState<Stage>()
  const [review,setReview]=useState<ReportRow[]>([])
  const [results,setResults]=useState<Transition[]>([])
  const [date,setDate]=useState(localTodayIso)
  const [revision,setRevision]=useState(0)
  const [showCompleted,setShowCompleted]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [documentRow,setDocumentRow]=useState<ReportRow>()
  const [invoice,setInvoice]=useState<Invoice>()
  const [detail,setDetail]=useState<{kind:'domestic'|'costs'|'receipt';row:ReportRow}>()
  const lock=useRef(false),form=useRef<HTMLFormElement>(null)
  const canEdit=!showCompleted&&hasPermission('commerce.edit')&&hasPermission('purchases.edit')
  const labels={
    arrived:t('ثبت اعلام ورود','Register arrival','登记到达'),
    cleared:t('ثبت ترخیص','Record clearance','登记清关')
  }
  const statusLabels:Record<string,string>={
    loaded:t('بارگیری‌شده','Loaded','已装载'),shipped:t('حمل‌شده','Shipped','已发运'),
    arrived:t('اعلام ورود شده','Arrived','已到达'),cleared:t('ترخیص‌شده','Cleared','已清关'),
    dispatched:t('ارسال داخلی','Domestic dispatch','国内发运'),partial:t('تحویل جزئی','Partial receipt','部分收货'),
    received:t('تحویل کامل','Delivery complete','收货完成')
  }
  const columns=useMemo<GridColumn<ReportRow>[]>(()=>{
    const column=(id:keyof ReportRow,label:string,type:'text'|'number'='text',width=145):GridColumn<ReportRow>=>
      ({id,label,type,width,value:row=>row[id]})
    return [
      column('supplier',t('نام تأمین‌کننده','Supplier','供应商'),'text',225),column('containerNumber',t('شماره کانتینر','Container number','集装箱号')),
      column('billNumber',t('شماره بارنامه','Waybill number','运单号')),column('purchaseKind',t('نوع خرید','Purchase type','采购类型'),'text',200),
      column('loadedOn',t('بارگیری','Loading','装载')),column('shippedOn',t('حمل','Dispatch','运输')),column('arrivedOn',t('اعلام ورود','Arrival','到达')),
      column('clearedOn',t('ترخیص','Clearance','清关')),column('domesticSentOn',t('بارنامهٔ داخلی','Domestic waybill','国内运单')),
      column('receivedOn',t('رسید انبار','Warehouse receipt','入库')),
      column('netKg',t('بارگیری‌شده (کیلوگرم)','Loaded (kg)','装载重量'),'number'),
      column('dispatchedKg',t('ارسال داخلی (کیلوگرم)','Dispatched (kg)','发运重量'),'number'),
      column('receivedKg',t('تحویل‌شده (کیلوگرم)','Received (kg)','实收重量'),'number'),
      column('remainingKg',t('ماندهٔ تحویل (کیلوگرم)','Pending (kg)','待收重量'),'number'),
      column('resolvedKg',t('کسری تعیین‌تکلیف‌شده','Resolved shortage','已处理短缺'),'number'),
      column('status',t('وضعیت','Status','状态')),
    ]
  },[t])
  const remote=useCallback((query:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<ReportRow>>(
    path+'/query?'+new URLSearchParams({language,completed:String(showCompleted)}),
    {method:'POST',body:JSON.stringify(query),signal}),[language,showCompleted])
  function toggleCompleted(){
    setSelected({})
    setShowCompleted(current=>!current)
  }
  function openStage(next:Stage,row?:ReportRow) {
    setReview(row&&!selected[row.id]?[row]:Object.values(selected))
    setStage(next);setDate(localTodayIso());setResults([]);setError('')
  }
  async function confirm(){
    if(!stage||!review.length||lock.current)return
    setBusy(true);setError('');lock.current=true
    try {
      const outcomes=await apiRequest<Transition[]>(path+'/'+stage+'/confirm',{method:'POST',
        body:JSON.stringify({containerIds:review.map(row=>row.id),date})})
      setResults(outcomes);setSelected({});setRevision(number=>number+1)
    }catch(e){setError((e as Error).message)}finally{setBusy(false);lock.current=false}
  }
  const resultLabels={
    registered:t('ثبت شد','Registered','已登记'),unchanged:t('قبلاً ثبت شده','Already registered','已登记'),
    missing:t('پیدا نشد','Not found','未找到'),notEligible:t('وضعیت نامجاز','Ineligible stage','状态不适用'),
    invalidDate:t('تاریخ نامعتبر','Invalid date','无效日期'),
  }
  return <OperationalFormFrame nativeLayout formId="shipment-container-report" language={language} title={title} permissions={customization}>
    {controls=><section className="shipment-surface" dir={language==='fa'?'rtl':'ltr'}>
      <header className="shipment-actions">{controls.actions}{controls.tools}
        <button type="button" aria-pressed={showCompleted} onClick={toggleCompleted}>
          {showCompleted?t('محموله‌های جاری','Current shipments','在途货运'):t('سوابق تکمیل‌شده','Completed shipments','已完成货运')}
        </button>
        {canEdit&&(['arrived','cleared'] as const).map(next=><button key={next} type="button" disabled={Object.keys(selected).length===0}
          onClick={()=>openStage(next)}>{labels[next]}</button>)}
        <button type="button" aria-label={t('بستن فرم','Close form','关闭表单')} onClick={onClose}>×</button>
      </header>
      <BaseFormGridBoundary rows={[]} columns={columns} language={language} title={title} gridId="shipment-container-report" remoteQuery={remote}
        remoteQueryScope={String(showCompleted)+":"+revision} reportWorkspace operational={options} columnPreferencesStorageKey={currentUserKey()+':shipment-container-report'}
        columnVisibilityStorageKey={currentUserKey()+':shipment-container-report:visible'}
        onRowDoubleClick={setDocumentRow}
        rowActions={row=>[
          ...(!canEdit?[]:(['arrived','cleared'] as const).map(next=>({id:next,label:labels[next],run:()=>openStage(next,row)}))),
          {id:'documents',label:t('اسناد مرتبط','Related documents','相关单据'),run:()=>setDocumentRow(row)}
        ]} renderCell={(row,key)=>{
          if(key==='status')return statusLabels[row.status]??row.status
          if(dateColumns.has(key))return <bdi>{formatPersianDate(row[key as keyof ReportRow]?.toString())}</bdi>
          if(key!=='containerNumber')return row[key as keyof ReportRow]??'—'
          return <span>
            {canEdit&&<input type="checkbox" aria-label={row.containerNumber} checked={!!selected[row.id]}
              onClick={event=>event.stopPropagation()} onChange={event=>{
                const checked=event.target.checked
                setSelected(current=>{
                  const updated={...current}
                  if(checked)updated[row.id]=row
                  else delete updated[row.id]
                  return updated
                })
              }}/>}
            <button type="button" onClick={()=>setDocumentRow(row)}><bdi>{row.containerNumber}</bdi></button>
          </span>
        }}/>
      {stage&&<FormDocumentDialog workspace language={language} title={labels[stage]} onClose={()=>{if(!busy)setStage(undefined)}}>
        <form ref={form} onSubmit={event=>{event.preventDefault();if(results.length===0)void confirm()}} onKeyDown={event=>{
          if(event.key==='F3'&&ownsFormShortcut(event.currentTarget,event.nativeEvent)){event.preventDefault();event.currentTarget.requestSubmit()}
        }}>
          <DualCalendarInput language={language} value={date} onChange={setDate} disabled={results.length>0} entryActive/>
          <ul className="shipment-review">{review.map(row=><li key={row.id}>
            <bdi>{row.containerNumber}</bdi>{results.length>0&&' · '+resultLabels[results.find(outcome=>outcome.id===row.id)?.status??'missing']}
          </li>)}</ul>
          {error&&<p role="alert">{error}</p>}
          {results.length===0&&<Shortcut primary code="F3" runtimeAction="save" label={labels[stage]} disabled={busy||!date}
            onClick={()=>form.current?.requestSubmit()}/>}
        </form>
      </FormDocumentDialog>}
      {documentRow&&<ContainerDocuments row={documentRow} language={language} t={t} onClose={()=>setDocumentRow(undefined)} onInvoice={setInvoice}
        onCosts={showCompleted?undefined:()=>setDetail({kind:'costs',row:documentRow})}
        onDomestic={showCompleted?undefined:()=>setDetail({kind:'domestic',row:documentRow})}
        onReceipt={showCompleted?undefined:()=>setDetail({kind:'receipt',row:documentRow})}/>}
      {detail?.kind==='costs'&&<ShipmentClearanceCosts id={detail.row.id} number={detail.row.containerNumber} t={t} language={language} onClose={()=>setDetail(undefined)}/>}
      {detail?.kind==='domestic'&&<ShipmentDomesticTransport id={detail.row.id} number={detail.row.containerNumber} language={language} t={t}
        onClose={()=>setDetail(undefined)} onChanged={()=>setRevision(number=>number+1)}/>}
      {detail?.kind==='receipt'&&<WarehouseIntake id={detail.row.id} number={detail.row.containerNumber} language={language} t={t}
        onClose={()=>{setDetail(undefined);setSelected({});setRevision(number=>number+1)}}/>}
      {invoice&&<FormDocumentDialog workspace title={invoice.number} language={language} onClose={()=>setInvoice(undefined)} panelClassName="shipment-workspace">
        <Suspense fallback={null}><Purchase language={language} userId={currentUserKey()} initialInvoiceId={invoice.id} viewOnly operational
          onClose={()=>setInvoice(undefined)}/></Suspense>
      </FormDocumentDialog>}
    </section>}
  </OperationalFormFrame>
}
