import { SystemDocumentNumber } from '../components/base-form/SystemDocumentNumber'
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {apiRequest, currentUserKey, hasPermission} from '../api'
import {Field, Shortcut} from '../DefinitionControls'
import {localTodayIso} from '../dateCalendar'
import {formatPersianDate} from '../persianDate'
import type {Language} from '../i18n'
import {ownsFormShortcut} from '../formInteraction'
import {BaseFormGridBoundary, type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import type {GridPage, GridQuery} from '../components/base-form/excelGrid'
import {FormCompositionSplitter} from '../components/base-form/FormCompositionSplitter'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {InvoiceNumberEditor} from '../components/base-form/InvoiceNumberEditor'
import {invoiceYarnLookupId, invoiceYarnVariantSource} from '../components/base-form/invoiceYarnLookup'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {getSystemLookupSource, rolePersonCreator, type LookupItem, type LookupPage} from '../components/base-form/systemLookupSources'
import {InvoiceHeaderCanvas} from './InvoiceHeaderCanvas'
import {dispatchHeaderCanvas,dispatchHeaderSources,dispatchLinePresentation,dispatchLineTitle,dispatchOrderTitle} from './dispatchOrderPresentation'
import DispatchEvidence from './DispatchEvidence'
import './invoiceWorkspace.css'
import '../components/base-form/invoicePrototype.css'

const root = '/api/dispatch-orders'
const goods = getSystemLookupSource('yarns')!
const buyers = {
  ...getSystemLookupSource('persons')!, id:'dispatch-buyers',
  Create:rolePersonCreator('CUSTOMER'),
  search:(q:string,page:number,fields:readonly string[],signal:AbortSignal) =>
    apiRequest<LookupPage>('/api/system-lookups/buyers?'+new URLSearchParams({q,page:String(page),fields:fields.join(',')}),{signal})
}
type DraftRow = {id:string; yarn?:LookupItem; color?:LookupItem; net:string}
type Header = {id:string;number:string;customerId:string;customer:string;documentDate:string;stage:string;rowVersion:string;
  releaseNumber?:string;releaseDate?:string;allowImmediateIssue:boolean;tolerancePercent:number}
type Item = {lineNumber:number;yarnId:string;colorId:string;code:string;name:string;color:string;netKg:number}
type Detail = {header:Header;items:Item[];picked:PickedView[];invoiceSource?:InvoiceSource|null;saleId?:string|null;canIssue?:boolean;canUploadEvidence?:boolean}
type Picked = {id?:string;orderLineNumber:number;warehouseId:string;packages:string|number;netKg:string|number}
type PickedView = {id:string;lineNumber:number;orderLineNumber:number;warehouse:string;packages:number;netKg:number}
type InvoiceSource = {invoiceNumber:string;lines:InvoiceSourceLine[]}
type InvoiceSourceLine = {yarnId:string;colorId:string;code:string;name:string;color:string;packages:number;netKg:number}
const newRow=():DraftRow=>({id:crypto.randomUUID(),net:''})
const numberFormat=new Intl.NumberFormat('fa-IR',{maximumFractionDigits:6})
const statusNames:Record<string,string>={WarehouseQueue:'در صف انبار',SalesApproval:'در انتظار تأیید فروش',ReadyToIssue:'آمادهٔ خروج',Issued:'خروج ثبت شد',Reversed:'برگشت ثبت شد',Cancelled:'باطل شد'}
const sellers:typeof buyers={
  ...buyers,id:'dispatch-sellers',Create:rolePersonCreator('SELLER'),
  search:(q,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/sellers?'+new URLSearchParams({q,page:String(page),fields:fields.join(',')}),{signal}),
  byId:(id,signal)=>apiRequest<LookupItem>('/api/system-lookups/sellers/'+encodeURIComponent(id),{signal})
}
const directoryColumns:GridColumn<Header>[]=[
  {id:'number',label:'شمارهٔ دستور',width:140,type:'text',value:row=>row.number},
  {id:'documentDate',label:'تاریخ',width:135,type:'date',value:row=>row.documentDate},
  {id:'customer',label:'مشتری',width:190,type:'text',value:row=>row.customer},
  {id:'releaseNumber',label:'شمارهٔ حواله',width:140,type:'text',value:row=>row.releaseNumber}
]
const columns:GridColumn<DraftRow>[]=[
  {id:'code',...dispatchLinePresentation.code,value:row=>row.yarn?.code},
  {id:'name',...dispatchLinePresentation.name,value:row=>row.yarn?.name},
  {id:'color',...dispatchLinePresentation.color,value:row=>row.color?.colorCode},
  {id:'net',...dispatchLinePresentation.net,value:row=>row.net}
]
const pickedColumns:GridColumn<PickedView>[]=[
  {id:'orderLineNumber',label:'ردیف دستور',width:125,type:'number',value:row=>row.orderLineNumber},
  {id:'warehouse',label:'انبار مبدأ',width:230,type:'text',value:row=>row.warehouse},
  {id:'packages',label:'تعداد بسته',width:135,type:'number',value:row=>row.packages},
  {id:'netKg',label:'وزن خالص واقعی',width:175,type:'number',value:row=>row.netKg}
]
const invoiceSourceColumns:GridColumn<InvoiceSourceLine & {id:string}>[]=[
  {id:'code',label:'کد کالا',width:125,type:'text',value:row=>row.code},
  {id:'name',label:'کالا',width:230,type:'text',value:row=>row.name},
  {id:'color',label:'کد رنگ',width:125,type:'text',value:row=>row.color},
  {id:'packages',label:'تعداد بسته',width:135,type:'number',value:row=>row.packages},
  {id:'netKg',label:'وزن خالص واقعی',width:175,type:'number',value:row=>row.netKg}
]

export default function DispatchOrderPage({language,selected,onClose,onChanged,onOpenSale}:{
  language:Language; selected?:{id:string; request:number;evidence?:boolean}; onClose:()=>void; onChanged:()=>void; onOpenSale?:(id:string)=>void
}) {
  const [detail,setDetail]=useState<Detail>()
  const [date,setDate]=useState(localTodayIso),[buyer,setBuyer]=useState(''),[permission,setPermission]=useState(false)
  const [rows,setRows]=useState<DraftRow[]>(()=>[newRow()]), [picked,setPicked]=useState<Picked[]>([])
  const [editing,setEditing]=useState(false),[preparing,setPreparing]=useState(false),[directory,setDirectory]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[showTolerance,setShowTolerance]=useState(false)
  const [showRelease,setShowRelease]=useState(false)
  const [evidenceFor,setEvidenceFor]=useState<string>()
  const [issueDate,setIssueDate]=useState<string>()
  const [showInvoiceSource,setShowInvoiceSource]=useState(false)
  const [saleSeller,setSaleSeller]=useState('')
  const [tolerance,setTolerance]=useState('5')
  const form=useRef<HTMLFormElement>(null), id=useRef(''), locked=useRef(false), currentOpen=useRef<AbortController|null>(null)
  const preparationForm=useRef<HTMLFormElement>(null)
  useLayoutEffect(()=>{
    if(preparing)preparationForm.current?.querySelector<HTMLInputElement>('[data-calendar-entry=active] input.system-date-segment.day:not(:disabled)')?.focus()
  },[preparing])
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>
    apiRequest<GridPage<Header>>(root+'/query',{method:'POST',body:JSON.stringify(request),signal}),[])
  const open=useCallback(async (key:string)=>{
    currentOpen.current?.abort()
    const request=new AbortController()
    currentOpen.current=request
    try {
      const data=await apiRequest<Detail>(root+'/'+key,{signal:request.signal})
      if(request.signal.aborted)return
      setDetail(data);setEditing(false);setPreparing(false);setDirectory(false);setError('')
    } catch (reason) { if(!request.signal.aborted)setError(String((reason as Error).message)) }
  },[])
  useEffect(()=>{
    if(selected){setEvidenceFor(selected.evidence?selected.id:undefined);void open(selected.id)}
    return()=>currentOpen.current?.abort()
  },[selected,open])
  const focused=(key:string,rowId?:string)=>requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>(
    key.startsWith('.')?key:`${rowId?`[data-dispatch-row="${rowId}"]`:''}[data-dispatch-cell="${key}"] :is(input,textarea):not(:disabled)`)?.focus())
  function start() {
    currentOpen.current?.abort()
    id.current=crypto.randomUUID();setDetail(undefined);setDate(localTodayIso());setBuyer('')
    setPermission(false);setRows([newRow()]);setEditing(true);setError('')
    focused('.system-date-segment.day:not(:disabled)[inputmode]')
  }
  function editRow(key:string,patch:Partial<DraftRow>) {
    setRows(old=>old.map(row=>row.id===key?{...row,...patch}:row))
  }
  function addRow(row:DraftRow, raw:string) {
    if(!row.yarn||!row.color||!Number.isFinite(Number(raw))||Number(raw)<=0||rows.length>=200)return
    const index=rows.findIndex(item=>item.id===row.id)
    if(index<0)return
    const next=rows[index+1]??newRow()
    setRows(old=>{
      const updated=old.map(item=>item.id===row.id?{...item,net:raw}:item)
      return old[index+1]?updated:[...updated,next]
    })
    focused('code',next.id)
  }
  async function action(run:()=>Promise<void>) {
    if(locked.current)return
    locked.current=true;setBusy(true);setError('')
    try {await run()}catch(reason){setError((reason as Error).message)}
    finally {locked.current=false;setBusy(false)}
  }
  function save() {
    const entered=rows.filter(row=>row.yarn||row.color||row.net)
    if(!buyer||!entered.length||entered.some(row=>!row.yarn||!row.color||Number(row.net)<=0)){
      setError('مشتری، کالا، رنگ و وزن خالص همهٔ ردیف‌های واردشده را مشخص کنید.')
      return
    }
    void action(async()=>{
      const saved=await apiRequest<{id:string}>(root,{method:'POST',body:JSON.stringify({id:id.current,customerId:buyer,date,
        allowImmediateIssue:permission,items:entered.map(row=>({yarnId:row.yarn!.id,colorId:row.color!.colorId,netKg:Number(row.net)}))})})
      await open(saved.id);onChanged()
    })
  }
  function prepare() {
    if(!detail)return
    setDate(localTodayIso());setPicked(detail.items.map(item=>({id:crypto.randomUUID(),orderLineNumber:item.lineNumber,warehouseId:'',packages:'',netKg:''})))
    setPreparing(true)
  }
  function savePreparation() {
    if(!detail)return
    void action(async()=>{
      await apiRequest(root+'/'+detail.header.id+'/prepare',{method:'POST',body:JSON.stringify({date,rowVersion:detail.header.rowVersion,
        items:picked.map(row=>({...row,packages:Number(row.packages),netKg:Number(row.netKg)}))})})
      await open(detail.header.id);onChanged()
    })
  }
  function issue() {
    if (!detail?.canIssue || !issueDate || busy) return
    void action(async () => {
      const {id: key, rowVersion} = detail.header
      await apiRequest(root+'/'+key+'/issue',{method:'POST',body:JSON.stringify({date:issueDate,rowVersion})})
      setIssueDate(undefined)
      await open(key)
      onChanged()
    })
  }
  const header=detail?.header
  const displayed=editing?rows:(detail?.items??[]).map(row=>({id:String(row.lineNumber),net:String(row.netKg),
    yarn:{id:row.yarnId,code:row.code,name:row.name}, color:{id:row.colorId,code:'',name:'',colorCode:row.color}}))
  const canCreate=hasPermission('sales.create')
  const documentDate=editing?date:header?.documentDate??''
  useEffect(()=>{
    if(editing||directory||preparing||showRelease||showTolerance)return
    const handle=(event:KeyboardEvent)=>{
      if(event.repeat||!ownsFormShortcut(form.current,event))return
      if(event.key==='F6'){event.preventDefault();setDirectory(true)}
      if(event.code==='Space'&&canCreate&&!busy&&!(event.target instanceof HTMLElement&&event.target.closest('button,input,[contenteditable=true]'))){
        event.preventDefault();start()
      }
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  },[editing,directory,preparing,showRelease,showTolerance,canCreate,busy])
  return <OperationalFormFrame nativeLayout frameNativeLayout formId="dispatch-order" title={dispatchOrderTitle} language={language}
    permissions={{colors:true,typography:true,formSize:true,tablePresentation:true}}>
    {controls=><section className="invoice-sale-surface purchase-invoice-appearance" dir={language==='fa'?'rtl':'ltr'} data-form-scope="">
      <header className="invoice-sale-title" style={controls.headerStyle} data-form-document-header><strong>{dispatchOrderTitle}</strong>{controls.actions}</header>
      {controls.tools}
      <form className="invoice-sale-form" ref={form} onSubmit={event=>{event.preventDefault();if(editing)save()}}
        onKeyDown={event=>{if(editing&&event.key==='F3'&&!event.defaultPrevented){event.preventDefault();save()}}}>
        <FormCompositionSplitter language={language} editor={<InvoiceHeaderCanvas editing={editing} referenceCanvas={dispatchHeaderCanvas} slots={[
          {source:dispatchHeaderSources.documentDate,content:<div data-field-id="dispatch-date" data-focus-order="1" data-enter-target="dispatch-customer">
            <DualCalendarInput value={documentDate} language={language} disabled={!editing||busy} onChange={setDate}/></div>},
          {source:dispatchHeaderSources.number,content:<Field className="invoice-header-field system-document-number-host" label="شمارهٔ دستور"><SystemDocumentNumber label="شمارهٔ دستور" value={header?.number??''}/></Field>},
          {source:dispatchHeaderSources.customerId,content:<div data-field-id="dispatch-customer" data-focus-order="2"><Field className="invoice-header-field" label="مشتری" container="div">{editing?<SystemLookup field="dispatch-customer" label="مشتری"
            language={language} required disabled={busy} value={buyer} onChange={setBuyer} sourceOverride={buyers}
            onSelected={()=>focused('.dispatch-immediate input')}/>:<input data-form-field-surface="single" value={header?.customer??''} readOnly/>}</Field></div>},
          {source:dispatchHeaderSources.releaseNumber,content:<Field className="invoice-header-field system-document-number-host" label="شمارهٔ حوالهٔ انبار"><SystemDocumentNumber label="شمارهٔ حوالهٔ انبار" value={header?.releaseNumber??''}/></Field>},
          {source:dispatchHeaderSources.allowImmediateIssue,content:<label className="dispatch-immediate"><input type="checkbox" checked={editing?permission:header?.allowImmediateIssue??false}
            disabled={!editing||busy} onChange={event=>setPermission(event.target.checked)}
            onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();focused('code')}}}/> اجازهٔ خروج پس از آماده‌سازی</label>}
        ]}/>} grid={<div className="invoice-sale-lines">
          <BaseFormGridBoundary title={dispatchLineTitle} gridId="dispatch-order-lines" language={language} fillViewport fillLocalBlankRows
            columnPreferencesStorageKey={currentUserKey()+':dispatch-order-lines'} rows={displayed} columns={columns}
            operational={{allowColumnReordering:true}} renderCell={(row,column)=>editing
              ? <DispatchCell row={row} column={column} language={language} disabled={busy}
                change={patch=>editRow(row.id,patch)} advance={key=>focused(key,row.id)} add={raw=>addRow(row,raw)}/>
              : column==='net'?numberFormat.format(Number(row.net)):columns.find(col=>col.id===column)?.value(row)?.toString()}
            rowActions={editing?row=>[{id:'remove',label:'حذف ردیف',run:()=>setRows(old=>old.length>1?old.filter(item=>item.id!==row.id):[newRow()])}]:undefined}/>
        </div>}/>
        <div className="laboratory-invoice-summary sale-invoice-summary"><div className="invoice-summary-card">
          <span>جمع وزن خالص درخواستی</span><output><bdi>{numberFormat.format(displayed.reduce((sum,row)=>sum+(Number(row.net)||0),0))}</bdi> کیلوگرم</output>
        </div></div>
      </form>
      {header&&<span role="status">{statusNames[header.stage]??header.stage}</span>}
      {error&&<p role="alert">{error}</p>}
      <footer className="shortcut-bar laboratory-footer">
        {editing?<Shortcut primary code="F3" label="ارسال به مدیر انبار" disabled={busy} onClick={save}/>:
          <>{canCreate&&<Shortcut primary code="Space" label="جدید" disabled={busy} onClick={start}/>}
          <Shortcut code="F6" label="جست‌وجوی دستور" onClick={()=>setDirectory(true)}/></>}
        {!editing&&header?.stage==='WarehouseQueue'&&hasPermission('inventory.edit')&&<Shortcut code="" label="آماده‌سازی حواله" onClick={prepare}/>}
        {!editing&&header?.releaseNumber&&<Shortcut code="" label="ریز حوالهٔ انبار" onClick={()=>{setSaleSeller('');setShowInvoiceSource(false);setShowRelease(true)}}/>}
        {!editing&&detail?.canIssue&&<Shortcut code="" label="ثبت خروج انبار" disabled={busy}
          onClick={()=>{setError('');setIssueDate(localTodayIso())}}/>}
        {!editing&&header&&(header.stage==='Issued'||header.stage==='Reversed')&&<Shortcut code="" label="مدرک خروج انبار"
          onClick={()=>setEvidenceFor(header.id)}/>}
        {!editing&&header?.stage==='SalesApproval'&&hasPermission('sales.edit')&&<Shortcut code="" label="تأیید خروج"
          onClick={()=>void action(async()=>{await apiRequest(root+'/'+header.id+'/approve',{method:'POST',body:JSON.stringify({rowVersion:header.rowVersion})});await open(header.id);onChanged()})}/>}
        {hasPermission('settings.view')&&<Shortcut code="" label="تلورانس وزن" onClick={()=>void action(async()=>{
          const result=await apiRequest<{percent:number}>(root+'/tolerance');setTolerance(String(result.percent));setShowTolerance(true)
        })}/>}
        <Shortcut code="Esc" label="خروج" onClick={onClose}/>
      </footer>
      {header&&header.id===evidenceFor&&header.releaseNumber&&<DispatchEvidence orderId={header.id} number={header.releaseNumber}
        language={language} canUpload={!!detail?.canUploadEvidence} onChanged={onChanged} onClose={()=>setEvidenceFor(undefined)}/>}
      {directory&&<FormDocumentDialog title="جست‌وجوی دستور حواله" language={language} panelClassName="invoice-directory" onClose={()=>setDirectory(false)}>
        <BaseFormGridBoundary title="دستورهای حواله" gridId="dispatch-orders" language={language} fillViewport columns={directoryColumns}
          columnPreferencesStorageKey={currentUserKey()+':dispatch-orders'} rows={[]} remoteQuery={query} operational={{allowColumnReordering:true}}
          renderCell={(row,column)=>column==='number'?<button className="invoice-number-link" type="button" onClick={()=>void open(row.id)}>{row.number}</button>:
            column==='documentDate'?formatPersianDate(row.documentDate):directoryColumns.find(col=>col.id===column)?.value(row)?.toString()}/>
      </FormDocumentDialog>}
      {preparing&&detail&&<FormDocumentDialog panelClassName="purchase-invoice-appearance invoice-dispatch-preparation"
        title={'آماده‌سازی '+header?.number} language={language} onClose={()=>{if(!busy)setPreparing(false)}}>
        <form ref={preparationForm} data-entry-grid data-entry-active={!busy} data-entry-focus-key="dispatch-preparation"
          onSubmit={event=>{event.preventDefault();savePreparation()}}
          onKeyDown={event=>{if(event.key==='F3'&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();event.currentTarget.requestSubmit()}}}>
        <div className="dispatch-preparation-date" data-focus-order={1} data-enter-target={picked.length?'dispatch-warehouse-0':undefined}>
          <DualCalendarInput value={date} onChange={setDate} language={language} disabled={busy}/>
        </div>
        {picked.map((row,index)=>{
          const requested=detail.items.find(item=>item.lineNumber===row.orderLineNumber)!
          const update=(patch:Partial<Picked>)=>setPicked(old=>old.map((value,i)=>i===index?{...value,...patch}:value))
          return <fieldset className="dispatch-preparation-row" key={row.id} disabled={busy}>
            <legend>{requested.code} · {requested.color} · {numberFormat.format(requested.netKg)} کیلوگرم درخواستی</legend>
            <div data-field-id={'dispatch-warehouse-'+index} data-focus-order={2+index*3}>
            <SystemLookup field={'dispatch-warehouse-'+index} label="انبار مبدأ" language={language} required
              settings={{sourceId:'warehouses'}} value={row.warehouseId} onChange={warehouseId=>update({warehouseId})}
              onSelected={()=>preparationForm.current?.querySelector<HTMLElement>(`[data-field-id="dispatch-packages-${index}"] input`)?.focus()}/>
            </div>
            <div data-field-id={'dispatch-packages-'+index} data-focus-order={3+index*3}>
              <Field label="تعداد بسته"><InvoiceNumberEditor data-form-field-surface="single" required value={row.packages} onValueChange={packages=>update({packages})} min={1} step={1}/></Field>
            </div>
            <div data-focus-order={4+index*3}>
              <Field label="وزن خالص واقعی"><InvoiceNumberEditor data-form-field-surface="single" required value={row.netKg} onValueChange={netKg=>update({netKg})} min={0.000001} step="0.000001"/></Field>
            </div>
            <button type="button" onClick={()=>setPicked(old=>[...old,{id:crypto.randomUUID(),orderLineNumber:row.orderLineNumber,warehouseId:'',packages:'',netKg:''}])}>افزودن مبدأ یا بسته</button>
            <button type="button" onClick={()=>setPicked(old=>old.filter(value=>value.id!==row.id))}>حذف</button>
          </fieldset>
        })}
        {error&&<p role="alert">{error}</p>}
        <footer className="shortcut-bar laboratory-footer"><button className="primary" type="submit" disabled={busy}><kbd>F3</kbd><span>ثبت حوالهٔ آماده‌شده</span></button></footer>
        </form>
      </FormDocumentDialog>}
      {issueDate!==undefined&&detail?.canIssue&&<FormDocumentDialog title={'ثبت خروج حوالهٔ '+detail.header.releaseNumber}
        language={language} onClose={()=>{if(!busy)setIssueDate(undefined)}}>
        <div onKeyDown={event=>{
          if(event.key!=='F3'||event.defaultPrevented)return
          event.preventDefault()
          event.stopPropagation()
          issue()
        }}>
          <DualCalendarInput value={issueDate} onChange={setIssueDate} language={language} disabled={busy}/>
          <Shortcut primary code="F3" label="تأیید خروج از انبار" disabled={busy||!issueDate} onClick={issue}/>
        </div>
        {error&&<p role="alert">{error}</p>}
      </FormDocumentDialog>}
      {showRelease&&detail&&<FormDocumentDialog panelClassName="purchase-invoice-appearance invoice-dispatch-release" title={'حوالهٔ انبار '+header?.releaseNumber} language={language} onClose={()=>setShowRelease(false)}>
        <p>شمارهٔ دستور <bdi>{header?.number}</bdi> · {header?.releaseDate&&formatPersianDate(header.releaseDate)}
          {detail.invoiceSource&&<> · شمارهٔ فاکتور پیشنهادی <bdi>{detail.invoiceSource.invoiceNumber}</bdi>{' '}
            <button type="button" aria-pressed={showInvoiceSource} onClick={()=>setShowInvoiceSource(value=>!value)}>اقلام فاکتور از حواله</button></>}
        </p>
        {showInvoiceSource&&detail.invoiceSource?
          <BaseFormGridBoundary key="dispatch-sale-source" title="اقلام تجمیع‌شدهٔ فاکتور" gridId="dispatch-sale-source" language={language}
            fillViewport columns={invoiceSourceColumns} rows={detail.invoiceSource.lines.map(row=>({...row,id:row.yarnId+':'+row.colorId}))}
            columnPreferencesStorageKey={currentUserKey()+':dispatch-sale-source'} operational={{allowColumnReordering:true}}/>:
          <BaseFormGridBoundary key="dispatch-release-lines" title="ریز اقلام آماده‌شده" gridId="dispatch-release-lines" language={language}
          fillViewport columns={pickedColumns} rows={detail.picked.map(row=>({...row,id:String(row.lineNumber)}))}
          columnPreferencesStorageKey={currentUserKey()+':dispatch-release-lines'} operational={{allowColumnReordering:true}}/>}
        {onOpenSale&&detail.saleId?<button type="button" onClick={()=>{setShowRelease(false);onOpenSale(detail.saleId!)}}>باز کردن فاکتور فروش</button>:
          onOpenSale&&header?.stage==='ReadyToIssue'&&hasPermission('sales.create')&&<>
            <SystemLookup field="dispatch-sale-seller" label="مسئول فروش" language={language} value={saleSeller}
              sourceOverride={sellers} onChange={setSaleSeller}/>
            <button type="button" disabled={busy} onClick={()=>void action(async()=>{
              const sale=await apiRequest<{id:string}>(root+'/'+header.id+'/sale',{method:'POST',
                body:JSON.stringify({rowVersion:header.rowVersion,sellerId:saleSeller||null})})
              setShowRelease(false);await open(header.id);onOpenSale(sale.id);onChanged()
            })}>ایجاد فاکتور از حواله</button>
            {error&&<p role="alert">{error}</p>}
          </>}
      </FormDocumentDialog>}
      {showTolerance&&<FormDocumentDialog title="تلورانس وزن دستور حواله" language={language} onClose={()=>setShowTolerance(false)}>
        <Field label="درصد مجاز"><InvoiceNumberEditor value={tolerance} onValueChange={setTolerance} min={0} max={100} step=".01"
          disabled={!hasPermission('settings.edit')||busy}/></Field>
        {hasPermission('settings.edit')&&<button type="button" disabled={busy} onClick={()=>void action(async()=>{
          if(!tolerance.trim())throw Error('درصد تلورانس را وارد کنید.')
          await apiRequest(root+'/tolerance',{method:'PUT',body:JSON.stringify({percent:Number(tolerance)})});setShowTolerance(false)
        })}>ذخیره</button>}{error&&<p role="alert">{error}</p>}
      </FormDocumentDialog>}
    </section>}
  </OperationalFormFrame>
}

function DispatchCell({row,column,language,disabled,change,advance,add}:{
  row:DraftRow;column:string;language:Language;disabled:boolean;change:(patch:Partial<DraftRow>)=>void;
  advance:(key:string)=>void;add:(raw:string)=>void
}) {
  if(column==='name')return row.yarn?.name
  const focus=(eventTarget:HTMLElement,key:string)=>{
    eventTarget.closest('tr')?.querySelector<HTMLElement>(`[data-dispatch-cell="${key}"] :is(input,textarea):not(:disabled)`)?.focus()
  }
  return <div data-sale-cell={column} data-dispatch-cell={column} data-dispatch-row={row.id}>
    {column==='code'&&<SystemLookup field="dispatch-sku" label="کد کالا" language={language} required disabled={disabled}
      sourceOverride={goods} settings={{selectedDisplay:'code'}} value={row.yarn?.id??''} displayItem={row.yarn}
      onChange={()=>{}} onSelected={yarn=>{if(row.yarn?.id!==yarn.id)change({yarn,color:undefined});advance('color')}}/>}
    {column==='color'&&row.yarn&&<DispatchColor row={row} language={language} disabled={disabled}
      select={color=>{change({color});advance('net')}}/>}
    {column==='net'&&<InvoiceNumberEditor value={row.net} aria-label="وزن خالص" min={0.000001} step="0.000001" disabled={disabled}
      onValueChange={net=>change({net})} onKeyDown={event=>{
        if(event.key==='Enter'){event.preventDefault();event.stopPropagation();if(event.currentTarget.reportValidity())add(event.currentTarget.value.replace(/,/g,''))}
        if(event.key===(language==='fa'?'ArrowRight':'ArrowLeft'))focus(event.currentTarget,'color')
      }}/>}
  </div>
}

function DispatchColor({row,language,disabled,select}:{row:DraftRow;language:Language;disabled:boolean;select:(value:LookupItem)=>void}) {
  const id=row.yarn!.id
  const source=useMemo(()=>{
    const variants=invoiceYarnVariantSource(goods,apiRequest,id)
    return {...variants,search:async(q:string,page:number,_fields:readonly string[],signal:AbortSignal)=>{
      const path='/api/system-lookups/yarnVariants/'+encodeURIComponent(id)+'/colors'
      const response=await apiRequest<LookupPage>(path+'?'+new URLSearchParams({q,page:String(page)}),{signal})
      return {...response,items:response.items.map(item=>({...item,id:invoiceYarnLookupId(id,item.colorCode)}))}
    }}
  },[id])
  return <SystemLookup key={id} field="dispatch-color" label="کد رنگ" language={language} disabled={disabled} required
    sourceOverride={source} settings={{selectedDisplay:'colorCode'}} value={row.color?.id??''} displayItem={row.color} fitResults entryFocus
    onChange={()=>{}} onSelected={select}/>
}
