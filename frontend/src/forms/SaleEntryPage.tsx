import { SystemDocumentNumber } from '../components/base-form/SystemDocumentNumber'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {InvoiceNumberEditor} from '../components/base-form/InvoiceNumberEditor'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type FormEvent} from 'react'
import {apiRequest,currentUserKey,hasPermission,withRowVersion} from '../api'
import {localTodayIso} from '../dateCalendar'
import type {Language} from '../i18n'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {getSystemLookupSource,rolePersonCreator,type LookupItem,type LookupPage,type SystemLookupSource} from '../components/base-form/systemLookupSources'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'

import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {CustomerReceiptRoute} from './CustomerReceiptRoute'
import SaleDispatchDetails from './SaleDispatchDetails'
import {SaleAccounting} from './SaleAccounting'
import {DocumentEvidence} from './DispatchEvidence'
import {printTabularDocument,type PrintedField} from '../components/base-form/printTabularDocument'
import {formatPersianDate} from '../persianDate'
import {InvoiceHeaderCanvas} from './InvoiceHeaderCanvas'
import {FormCompositionSplitter} from '../components/base-form/FormCompositionSplitter'
import {Field,Shortcut} from '../DefinitionControls'
import {ownsFormShortcut} from '../formInteraction'
import {InvoiceDirectory,type InvoiceDirection} from './InvoiceDirectory'
import './shipmentJourney.css'
import '../components/base-form/invoicePrototype.css'

const buyers:SystemLookupSource={...getSystemLookupSource('persons')!,id:'buyers',Create:rolePersonCreator('CUSTOMER'),
  byId:(id,signal)=>apiRequest<LookupItem>('/api/system-lookups/buyers/'+encodeURIComponent(id),{signal}),
  search:(term,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/buyers?'+new URLSearchParams({q:term,page:String(page),fields:fields.join(',')}),{signal})}

const sellers:SystemLookupSource={...getSystemLookupSource('persons')!,id:'salespeople',title:{fa:'تعریف فروشنده',en:'Seller',zh:'销售员'},Create:rolePersonCreator('SELLER'),
  byId:(id,signal)=>apiRequest<LookupItem>('/api/system-lookups/sellers/'+encodeURIComponent(id),{signal}),
  search:(term,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/sellers?'+new URLSearchParams({q:term,page:String(page),fields:fields.join(',')}),{signal})}

const saleNumberFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:6})
const formatSaleNumber=(value:number)=>saleNumberFormat.format(value)
type Line={id:string;item:LookupItem;packages:number;netKg:number;grossKg:number|null;unitPriceIRR:number;priceProvisional:boolean}
const draftColumns:GridColumn<Line>[]=[
  {id:'code',label:'کد کالا',type:'text',width:100,value:r=>r.item.code},
  {id:'name',label:'کالا',type:'text',width:180,value:r=>r.item.name},
  {id:'packages',label:'تعداد بسته',type:'number',width:90,value:r=>r.packages},
  {id:'netKg',label:'وزن خالص',type:'number',width:110,value:r=>r.netKg},
  {id:'grossKg',label:'وزن ناخالص',type:'number',width:110,value:r=>r.grossKg},
  {id:'price',label:'قیمت واحد (ریال)',type:'number',width:140,value:r=>r.unitPriceIRR},
  {id:'amount',label:'مبلغ (ریال)',type:'number',width:150,value:r=>r.netKg*r.unitPriceIRR}]
type Document={id:string;salesCenterId?:string;saleNumber:string;saleDate:string;customerId:string;customerName?:string;warehouseId:string;status:string;rowVersion:string;
  canAccessSignature?:boolean;totalCashEquivalentIRR?:number;totalCreditIncreaseIRR?:number;totalCreditSaleIRR?:number;
  items:{id:string;yarnItemId:string;packageCount:number|null;quantity:number;grossWeight:number|null;cashUnitPriceSnapshotIRR:number;priceProvisional:boolean}[]}
const prefs={colors:false,typography:false,formSize:false,tablePresentation:true}


export default function SaleEntryPage({language,onCreateModeChange,onClose,onDispatch,selected}:{language:Language;onCreateModeChange:(entry:boolean)=>void;onClose:()=>void;onDispatch?:()=>void;selected?:{id:string;request:number}}){
  const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [date,setDate]=useState(localTodayIso),[number,setNumber]=useState(''),[buyer,setBuyer]=useState(''),[warehouse,setWarehouse]=useState('')
  const [item,setItem]=useState<LookupItem>(),[lines,setLines]=useState<Line[]>([])
  const [view,setView]=useState<Document>(),[editingLine,setEditingLine]=useState('')
  const [dispatch,setDispatch]=useState<{orderId:string;orderNumber:string;releaseNumber:string}|null>(null)
  const id=useRef(''),form=useRef<HTMLFormElement>(null),lineEditor=useRef<HTMLDivElement>(null),locked=useRef(false)
  const [stage,setStage]=useState(''),[physicalDate,setPhysicalDate]=useState(localTodayIso),[issueDate,setIssueDate]=useState(localTodayIso)
  const [editorVersion,setEditorVersion]=useState(0)
  const [editorValues,setEditorValues]=useState<Record<string,string>>({})
  const [provisional,setProvisional]=useState(false)
  const [seller,setSeller]=useState(''),[chooseSeller,setChooseSeller]=useState(false)
  const [centers,setCenters]=useState<{id:string;name:string}[]>([]),[center,setCenter]=useState(''),[centerRequired,setCenterRequired]=useState(false)
  const [releasePicker,setReleasePicker]=useState(false),[directory,setDirectory]=useState(false),[workflow,setWorkflow]=useState(false)
  const [receiptOpen,setReceiptOpen]=useState(false)
  const [accountingOpen,setAccountingOpen]=useState(false)
  const [signatureOpen,setSignatureOpen]=useState(false)
  const [workflowTab,setWorkflowTab]=useState<'invoice'|'release'>('invoice')
  const receiptTitle=language==='fa'?'دریافت وجه':language==='zh'?'收款':'Receive payment'
  const [names,setNames]=useState<Record<string,{code:string;name:string}>>({})
  const surface=useRef<HTMLElement>(null),request=useRef<AbortController|null>(null)
  const steps=useRef<InvoiceDirection[]|null>(null)
  const currentId=useRef<string|null>(null)
  useLayoutEffect(()=>{currentId.current=view?.id??null},[view?.id])
  const goods=useMemo<SystemLookupSource>(()=>({...getSystemLookupSource('yarns')!,id:'sale-stock',Create:undefined,createPermission:undefined,
    search:(q,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/sale-stock?'+new URLSearchParams({warehouseId:warehouse,q,page:String(page),fields:fields.join(',')}),{signal}),
    byCode:(code,signal)=>apiRequest<LookupItem>('/api/system-lookups/sale-stock/by-code?'+new URLSearchParams({warehouseId:warehouse,code}),{signal})
  }),[warehouse])
  const browse=useCallback(async(direction:InvoiceDirection|'select',anchor:string|null)=>{
    const stepping=direction==='previous'||direction==='next'
    if(stepping && steps.current){steps.current.push(direction);return}
    request.current?.abort()
    const active=new AbortController()
    request.current=active
    const pending:InvoiceDirection[]=[]
    steps.current=pending
    let move:InvoiceDirection|'select'|undefined=direction
    let id=stepping?currentId.current:anchor
    let found=false
    try {
      while(move&&!active.signal.aborted){
        const params=new URLSearchParams({direction:move})
        if(id)params.set('anchor',id)
        type EntryView=Omit<Document,'items'> & {release:{stage:string;physicalDate?:string}|null;items:(Document['items'][number]&{code:string;name:string;color?:string|null})[]}
        const {document:doc,dispatch:source}=await apiRequest<{document:EntryView|null;dispatch?:typeof dispatch}>('/api/sales/entry-view?'+params,{signal:active.signal})
        if(doc&&!active.signal.aborted){
          id=doc.id
          currentId.current=id
          setNames(Object.fromEntries(doc.items.map(row=>[row.id,{code:row.code,name:row.color?row.name+' · '+row.color:row.name}])))
          setStage(doc.release?.stage??'');setPhysicalDate(doc.release?.physicalDate??localTodayIso())
          setDispatch(source??null);setError('');setView(doc);setDirectory(false);found=true
        }
        move=pending.shift()
      }
      return found
    }catch(e){if(!active.signal.aborted)setError((e as Error).message)}
    finally{if(steps.current===pending)steps.current=null}
  },[])
  const open=(id:string)=>browse('select',id)
  useEffect(()=>{
    if(selected){setEditing(false);setWorkflow(false);void browse('select',selected.id)}
    else void browse('last',null)
    return ()=>request.current?.abort()
  },[browse,selected])
  useEffect(()=>{onCreateModeChange(editing);return ()=>onCreateModeChange(false)},[editing,onCreateModeChange])
  async function advance(action:string){
    if(!view||locked.current)return
    locked.current=true;setBusy(true);setError('')
    try {
      const base='/api/sales/'+view.id
      const path=action==='cancel-dispatch'||action==='reverse'?withRowVersion(base+'/'+action,view.rowVersion)
        :action==='post'?base+'/invoice-from-release':base+'/release/'+action
      await apiRequest(path,{method:'POST',body:JSON.stringify({date:action==='post'?issueDate:physicalDate,rowVersion:view.rowVersion,priceConfirmed:action==='issue-and-post'})})
      await open(view.id)
      if (dispatch) window.dispatchEvent(new Event('sales-release-changed'))
    }catch(e){setError((e as Error).message)}finally{locked.current=false;setBusy(false)}
  }
  async function price(e:FormEvent<HTMLFormElement>,lineId:string){
    e.preventDefault();if(!view||locked.current)return
    const amount=Number(new FormData(e.currentTarget).get('price'))
    locked.current=true;setBusy(true)
    try {
      setView(await apiRequest<Document>('/api/sales/'+view.id+'/price',{method:'PUT',body:JSON.stringify({lineId,unitPriceIRR:amount,rowVersion:view.rowVersion})}))
      setError('')
      if (dispatch) window.dispatchEvent(new Event('sales-release-changed'))
    }
    catch(e){setError((e as Error).message)}finally{locked.current=false;setBusy(false)}
  }
  useEffect(()=>{if(editing)form.current?.querySelector<HTMLInputElement>('[data-calendar-entry=active] input.system-date-segment.day:not(:disabled)')?.focus()},[editing])
  async function create(){
    request.current?.abort();setDirectory(false);setError('');setBusy(true)
    try {const result=await apiRequest<{number:string;sellerId:string|null;centers?:{id:string;name:string}[];centerRequired?:boolean}>('/api/sales/reserve-number',{method:'POST'})
      setSeller(result.sellerId??'');setChooseSeller(!result.sellerId)
      setCenters(result.centers??[]);setCenter(result.centers?.length===1&&result.centerRequired?result.centers[0].id:'');setCenterRequired(!!result.centerRequired)
      setEditorValues({});setNumber(result.number);id.current=crypto.randomUUID();setDate(localTodayIso());setBuyer('');setWarehouse('');setItem(undefined);setLines([]);setEditingLine('');setProvisional(false);setEditing(true)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  function resetLine(){
    setEditorValues({})
    setEditorVersion(n=>n+1)
    setItem(undefined);setEditingLine('');setProvisional(false)
  }
  function collectLine():Line|undefined{
    const editor=lineEditor.current
    if(!editor||!item){setError('کالا را انتخاب کنید.');return}
    const inputs=['packages','netKg','grossKg','price'].map(key=>editor.querySelector<HTMLInputElement>('[data-sale-cell="'+key+'"] input')!)
    for(const input of inputs){if(!input.reportValidity())return}
    const [packages,net,gross,price]=inputs
    if(gross.value && Number(ungroupNumber(gross.value))<Number(ungroupNumber(net.value))){gross.setCustomValidity('وزن ناخالص از وزن خالص کمتر است.');gross.reportValidity();return}
    return {id:editingLine||crypto.randomUUID(),item,packages:Number(ungroupNumber(packages.value)),netKg:Number(ungroupNumber(net.value)),grossKg:gross.value?Number(ungroupNumber(gross.value)):null,unitPriceIRR:Number(ungroupNumber(price.value)),priceProvisional:provisional}
  }
  function withLine(line:Line){return editingLine?lines.map(x=>x.id===line.id?line:x):[...lines,line]}
  function addLine(){
    const line=collectLine()
    if(!line)return false
    setLines(withLine(line));resetLine();setError('')
    return true
  }
  function edit(line:Line){
    setEditingLine(line.id);setItem(line.item);setProvisional(line.priceProvisional)
    setEditorValues({})
    setEditorVersion(n=>n+1)
  }
  async function save(event:FormEvent){
    event.preventDefault();if(locked.current)return
    let rows=lines
    const pendingFields=lineEditor.current?.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('[data-sale-cell] input,[data-sale-cell] textarea')
    if(item||Array.from(pendingFields??[]).some(field=>field.value.trim())){const line=collectLine();if(!line)return;rows=withLine(line)}
    if(centerRequired&&!center){setError('مرکز فروش را انتخاب کنید.');return}
    if(!rows.length||!buyer||!warehouse||!number.trim()){setError('خریدار، انبار، شماره و حداقل یک ردیف کالا الزامی است.');return}
    locked.current=true;setBusy(true);setError('')
    try{const doc=await apiRequest<Document>('/api/sales/entry',{method:'POST',body:JSON.stringify({id:id.current,number,date,buyerId:buyer,warehouseId:warehouse,sellerId:seller||null,salesCenterId:center||null,
      items:rows.map(x=>({yarnItemId:x.item.id,packages:x.packages,netKg:x.netKg,grossKg:x.grossKg,unitPriceIRR:x.unitPriceIRR,priceProvisional:x.priceProvisional}))})})
      setNames(Object.fromEntries(doc.items.map(row=>[row.id,rows.find(r=>r.item.id===row.yarnItemId)?.item??{code:'',name:''}])));setDispatch(null);setView(doc);setStage('Requested');setPhysicalDate(localTodayIso());setEditing(false)
    }catch(e){setError((e as Error).message)}finally{locked.current=false;setBusy(false)}
  }
  const selectedLine=lines.find(line=>line.id===editingLine)
  const initialValues=selectedLine?[selectedLine.packages,selectedLine.netKg,selectedLine.grossKg??'',selectedLine.unitPriceIRR]:[]
  function focusCell(key:string, afterRender=true){
    const focus=()=>lineEditor.current?.querySelector<HTMLElement>('[data-sale-cell="'+key+'"] :is(textarea,input):not(:disabled)')?.focus()
    if(afterRender)requestAnimationFrame(focus)
    else focus()
  }
  const closeEntry=()=>{if(!busy&&window.confirm('از ورود اطلاعات خارج می‌شوید؟'))setEditing(false)}
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(!ownsFormShortcut(surface.current,e)||directory||workflow||busy)return
      if(editing){
        if(e.key==='F3'){e.preventDefault();form.current?.requestSubmit()}
        else if(e.key==='Escape'){e.preventDefault();closeEntry()}
        return
      }
      if(e.key==='PageUp'||e.key==='PageDown'){e.preventDefault();void browse(e.key==='PageUp'?'previous':'next',view?.id??null)}
      if(e.key==='F6'){e.preventDefault();setDirectory(true)}
      if(e.code==='Space'&&!(e.target instanceof Element&&e.target.closest('button,input,textarea,select'))&&hasPermission('sales.create')){e.preventDefault();void create()}
    }
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key)
  })
  const emptyLine:Line={id:'entry',item:item??{id:'',name:'',code:''},packages:0,netKg:0,grossKg:null,unitPriceIRR:0,priceProvisional:false}
  const displayed=editing?(editingLine?lines:[...lines,emptyLine]):(view?.items??[]).map(r=>({id:r.id,
    item:{id:r.yarnItemId,...(names[r.id]??{code:'',name:''})},packages:r.packageCount??0,netKg:r.quantity,grossKg:r.grossWeight,
    unitPriceIRR:r.cashUnitPriceSnapshotIRR,priceProvisional:r.priceProvisional}))
  const totals=(editing?lines:displayed).reduce((sum,row)=>({net:sum.net+row.netKg,gross:sum.gross+(row.grossKg??0),amount:sum.amount+row.netKg*row.unitPriceIRR}),{net:0,gross:0,amount:0})
  function renderValue(row:Line,key:string){
    const value=draftColumns.find(column=>column.id===key)?.value(row)
    return typeof value==='number'?formatSaleNumber(value):value?.toString()??''
  }
  function printInvoice(){
    if(!view)return
    const preliminary=view.status==='Draft'&&view.items.some(row=>row.priceProvisional)
    const fields:PrintedField[]=[['شمارهٔ فاکتور',view.saleNumber],['تاریخ',formatPersianDate(view.saleDate)],
      ['مشتری',view.customerName??''],['وضعیت',preliminary?'علی‌الحساب':view.status==='Posted'?'قطعی':view.status==='Reversed'?'برگشت‌خورده':'پیش‌نویس']]
    if(dispatch)fields.push(['شمارهٔ دستور',dispatch.orderNumber],['شمارهٔ حواله',dispatch.releaseNumber])
    const amounts:PrintedField[]=[['جمع وزن خالص',formatSaleNumber(totals.net)+' کیلوگرم']]
    if(!preliminary){
      const cash=view.totalCashEquivalentIRR||totals.amount
      const creditIncrease=view.totalCreditIncreaseIRR??0
      amounts.push(['جمع نقدی',formatSaleNumber(cash)+' ریال'])
      if(creditIncrease>0)amounts.push(['افزایش قیمت اعتباری',formatSaleNumber(creditIncrease)+' ریال'])
      amounts.push(['جمع قابل پرداخت',formatSaleNumber(view.totalCreditSaleIRR||cash)+' ریال'])
    }
    if(preliminary)amounts.push(['تأیید قیمت علی‌الحساب','تأیید می‌کنم که قیمت هنوز قطعی نشده است و افزایش یا کاهش آن را هنگام اعلام قیمت قطعی می‌پذیرم.'])
    amounts.push(['نام و امضای مشتری','.......................................'],['تاریخ امضا','...........................'])
    printTabularDocument({title:preliminary?'فاکتور فروش علی‌الحساب':'فاکتور فروش',language,direction:language==='fa'?'rtl':'ltr',fields,
      headings:draftColumns.map(column=>column.label),rows:displayed.map(row=>draftColumns.map(column=>
        row.priceProvisional&&['price','amount'].includes(column.id)?'علی‌الحساب':renderValue(row,column.id))),totals:amounts})
  }
  const numericKeys=['packages','netKg','grossKg','price']
  return <OperationalFormFrame nativeLayout formId="rial-sales" title="فاکتور فروش ریالی" language={language} permissions={prefs}>{controls=>
    <section ref={surface} className="invoice-sale-surface purchase-invoice-appearance" dir={language==='fa'?'rtl':'ltr'} data-runtime-mode={editing?'create':'view'}>
      <header className="invoice-sale-title">
        <strong>ثبت فروش نخ</strong>
        {!editing && view?.status === 'Draft' && view.items.some(row => row.priceProvisional) &&
          <span className="sale-provisional-price">{language === 'fa' ? 'علی‌الحساب' : language === 'zh' ? '暂定价格' : 'Provisional pricing'}</span>}
        {controls.actions}{controls.tools}
      </header>
      <form noValidate ref={form} onSubmit={save} className="invoice-sale-form">
        {editing && (centerRequired || centers.length>0) && <label>{language==="fa"?"مرکز فروش":language==="zh"?"销售中心":"Sales center"} <select value={center} required={centerRequired} disabled={lines.length>0} onChange={event=>{setCenter(event.target.value);setBuyer("");setWarehouse("");setItem(undefined)}}><option value="">—</option>{centers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <FormCompositionSplitter language={language} editor={<InvoiceHeaderCanvas editing={editing} slots={[
          {source:'invoiceDate',content:<DualCalendarInput language={language} value={editing?date:view?.saleDate??''} disabled={!editing} onChange={setDate}/>},
          {source:'internalNumber',content:<Field className="invoice-header-field system-document-number-host" label="شماره فاکتور"><SystemDocumentNumber label="شماره فاکتور" value={editing?number:view?.saleNumber??''}/></Field>},
          {source:'supplierId',content:<Field className="invoice-header-field" label="مشتری" container="div"><SystemLookup field="buyer" label="مشتری" required disabled={!editing} language={language} value={editing?buyer:view?.customerId??''} onChange={setBuyer} sourceOverride={buyers}
            onSelected={()=>form.current?.querySelector<HTMLElement>('[data-sale-next] :is(input,textarea):not(:disabled)')?.focus()}/></Field>},
          {source:'externalInvoiceNumber',content:<Field className="invoice-header-field system-document-number-host" label="شماره حواله"><span className="sale-release-choice"><SystemDocumentNumber label="شماره حواله" placeholder={editing?'هم‌زمان با ثبت فاکتور':''} value={editing?'':dispatch?.releaseNumber??(stage?view?.saleNumber??'':'')}/>
            {editing&&<button type="button" onClick={()=>setReleasePicker(true)}>انتخاب حواله</button>}</span></Field>},
          {source:'payer',content:editing&&chooseSeller&&<div data-sale-next><Field className="invoice-header-field" container="div" label="مسئول فروش"><SystemLookup field="seller" label="مسئول فروش" required language={language} value={seller} onChange={setSeller} sourceOverride={sellers}
            onSelected={()=>form.current?.querySelector<HTMLElement>('[data-sale-warehouse] :is(input,textarea)')?.focus()}/></Field></div>},
          {source:'field.8625c812-66b0-4d45-9252-bd3f7ccab843',content:<div data-sale-next data-sale-warehouse><Field className="invoice-header-field" container="div" label="انبار خروج"><SystemLookup field="warehouse" label="انبار خروج" required language={language} disabled={!editing||lines.length>0} value={editing?warehouse:view?.warehouseId??''}
            onChange={value=>{setWarehouse(value);setItem(undefined)}} onSelected={()=>focusCell('code')} settings={{sourceId:'warehouses'}}/></Field></div>}
        ]}/>} grid={
        <div ref={lineEditor} className="invoice-sale-lines" onKeyDown={e=>{
          const target=e.target as HTMLElement,cell=target.closest<HTMLElement>('[data-sale-cell]')?.dataset.saleCell
          if(!cell||e.defaultPrevented)return
          const index=numericKeys.indexOf(cell)
          if(index>=0&&e.key==='Enter'){
            e.preventDefault();e.stopPropagation()
            if(target instanceof HTMLInputElement&&!target.reportValidity())return
            if(index===3){if(addLine())focusCell('code')}else focusCell(numericKeys[index+1],false)
          }else if(index>=0&&['ArrowLeft','ArrowRight'].includes(e.key)){
            e.preventDefault();e.stopPropagation()
            const offset=e.key===(language==='fa'?'ArrowLeft':'ArrowRight')?1:-1
            focusCell(numericKeys[Math.min(3,index+offset)]??'code',false)
          }
        }}>
        <BaseFormGridBoundary title="اقلام فاکتور" language={language} gridId="sale-draft-lines" windowLargeLocalRows={!editing} fillViewport fillLocalBlankRows
          columns={draftColumns} rows={displayed} onRowDoubleClick={row=>{if(editing&&row.id!=='entry')edit(row)}} columnPreferencesStorageKey={'sale-lines:'+currentUserKey()}
          operational={{allowColumnReordering:true}} renderCell={(row,key)=>{
            const entering=editing&&row.id===(editingLine||'entry')
            if(!entering)return renderValue(row,key)
            if(key==='code')return <div data-sale-cell="code"><SystemLookup field="sku" label="کد کالا" required language={language} disabled={!warehouse}
              settings={{selectedDisplay:'code'}} value={item?.id??''} displayItem={item} sourceOverride={goods}
              onChange={value=>{if(!value)setItem(undefined)}} onSelected={v=>{setItem(v);focusCell('packages')}}/></div>
            if(key==='name')return item?.name??''
            const i=numericKeys.indexOf(key)
            if(i<0)return ''
            return <div data-sale-cell={key}><InvoiceNumberEditor key={editorVersion} aria-label={draftColumns.find(c=>c.id===key)?.label}
              value={editorValues[key]??initialValues[i]??''} onValueChange={raw=>setEditorValues(values=>({...values,[key]:raw}))} step={i===0?'1':i===3?'0.01':'0.000001'}
              min={i===0?1:i===3?0:0.000001} required={i!==2} onInput={e=>e.currentTarget.setCustomValidity('')}/></div>
          }} rowActions={!editing?undefined:row=>row.id==='entry'?[]:[
            {id:'edit',label:'ویرایش ردیف',run:()=>edit(row)},
            {id:'remove',label:'حذف ردیف',run:()=>{setLines(previous=>previous.filter(r=>r.id!==row.id));if(editingLine===row.id)resetLine()}}]}/>
        </div>}/>
        {editing&&<label><input type="checkbox" checked={provisional} onChange={e=>setProvisional(e.target.checked)}/>قیمت علی‌الحساب</label>}
        <div className="laboratory-invoice-summary sale-invoice-summary" aria-label="جمع فاکتور فروش">
          {([['تعداد ردیف کالا',editing?lines.length:displayed.length,'ردیف'],['جمع وزن خالص',totals.net,'kg'],['جمع وزن ناخالص',totals.gross,'kg'],['مبلغ کل فاکتور',totals.amount,'ریال']] as const).map(([label,value,unit])=>
            <div className="invoice-summary-card" key={label}><span data-summary-label>{label}</span>
              <output data-summary-value><bdi>{formatSaleNumber(value)}</bdi> {unit}</output>
            </div>)}
        </div>
      </form>
      {error&&!workflow&&<p role="alert">{error}</p>}
      <footer className="shortcut-bar laboratory-footer">
        {editing?<><Shortcut primary runtimeAction="save" code="F3" label="ذخیره" disabled={busy} onClick={()=>form.current?.requestSubmit()}/>
          <Shortcut code="Esc" label="خروج" onClick={closeEntry}/></>:<>
          {hasPermission('sales.create')&&<Shortcut primary code="Space" label="جدید" disabled={busy} onClick={()=>void create()}/>}
          <Shortcut code="PgUp" label="فاکتور قبل" onClick={()=>void browse('previous',view?.id??null)}/>
          <Shortcut code="PgDn" label="فاکتور بعد" onClick={()=>void browse('next',view?.id??null)}/>
          <Shortcut code="F6" label="جست‌وجوی فاکتور" onClick={()=>setDirectory(true)}/>
          {onDispatch&&<Shortcut code="" label="دستور حواله" onClick={onDispatch}/>}
          <Shortcut code="" label="حواله و صدور فاکتور" disabled={!view} onClick={()=>{setWorkflowTab('invoice');setWorkflow(true)}}/>
          <Shortcut code="Esc" label="خروج" onClick={onClose}/></>}
      </footer>
      {releasePicker&&<InvoiceDirectory kind="sale" language={language} issuedOnly close={()=>setReleasePicker(false)} choose={async key=>{
        if((buyer||item||lines.length)&&!window.confirm('ورود جاری بسته و حوالهٔ انتخابی باز شود؟'))return
        if(await open(key)){setEditing(false);setReleasePicker(false);setWorkflowTab('invoice');setWorkflow(true)}
      }}/>}
      {directory&&<InvoiceDirectory kind="sale" language={language} choose={id=>void open(id)} close={()=>setDirectory(false)}/>}
      {workflow&&view&&<FormDocumentDialog panelClassName="purchase-invoice-appearance invoice-dispatch-workflow" hidden={receiptOpen||signatureOpen} title={'حواله و صدور فاکتور '+view.saleNumber} language={language} onClose={()=>{if(!busy)setWorkflow(false)}}>
        {dispatch?.orderId&&<div role="group" aria-label="بخش سند فروش">
          <button type="button" aria-pressed={workflowTab==='invoice'} onClick={()=>setWorkflowTab('invoice')}>فاکتور</button>
          <button type="button" aria-pressed={workflowTab==='release'} onClick={()=>setWorkflowTab('release')}>حوالهٔ انبار</button>
        </div>}
        {workflowTab==='release'&&dispatch?.orderId?<SaleDispatchDetails key={dispatch.orderId} orderId={dispatch.orderId} language={language}
          onEvidenceChange={()=>window.dispatchEvent(new Event('sales-release-changed'))}/>:<>
        <p>{view.saleDate} · {view.status==='Posted'?'قطعی':view.status==='Reversed'?'برگشت‌خورده یا باطل':'پیش‌نویس'}</p>
        <div className="sale-invoice-evidence-actions">
          <button type="button" onClick={printInvoice}>چاپ فاکتور برای امضا</button>
          {view.canAccessSignature&&<button type="button" onClick={()=>setSignatureOpen(true)}>نسخهٔ امضاشدهٔ فاکتور</button>}
        </div>
        {hasPermission('finance.view')&&<fieldset>
          <legend>{language==='fa'?'حسابداری فاکتور':language==='zh'?'发票账务':'Invoice accounting'}</legend>
          <button type="button" aria-expanded={accountingOpen} onClick={()=>setAccountingOpen(value=>!value)}>خلاصهٔ مالی فاکتور</button>
          <button type="button" disabled={busy} onClick={()=>setReceiptOpen(true)}>{receiptTitle}</button>
          {accountingOpen&&<SaleAccounting key={view.id} saleId={view.id} version={view.rowVersion} language={language}/>}
        </fieldset>}
        {view.items.map((row,i)=><div key={row.id}><p>{i+1} · {row.packageCount??'—'} بسته · {row.quantity} kg · {(row.quantity*row.cashUnitPriceSnapshotIRR).toLocaleString()} ریال {row.priceProvisional&&'· علی‌الحساب'}</p>
          {stage&&view.status==='Draft'&&hasPermission('sales.edit')&&<form onSubmit={e=>void price(e,row.id)}><label>قیمت هر کیلو (ریال)<GroupedNumberInput name="price" step=".01" min=".01" required defaultValue={row.cashUnitPriceSnapshotIRR}/></label>
            <button disabled={busy}>تأیید قیمت ردیف</button></form>}</div>)}
        {stage&&<p>حوالهٔ <bdi>{dispatch?.releaseNumber??view.saleNumber}</bdi>{dispatch&&<> · دستور <bdi>{dispatch.orderNumber}</bdi></>} · {{
          Requested:'در انتظار آماده‌سازی',Prepared:'در انتظار تأیید مدیر',Approved:'آمادهٔ خروج',Issued:'خروج ثبت شد',Cancelled:'باطل شد'}[stage]}</p>}
        {dispatch&&hasPermission('sales.post')&&
          ((view.status==='Draft'&&['Approved','Issued'].includes(stage))||view.status==='Posted')&&
          <button type="button" disabled={busy} onClick={()=>{
            const posted=view.status==='Posted'
            if(window.confirm(posted?'فاکتور قطعی برگشت بخورد؟':'پیش‌نویس این حواله باطل شود؟'))
              void advance(posted?'reverse':'cancel-dispatch')
          }}>{view.status==='Posted'?'برگشت فاکتور':'ابطال پیش‌نویس حواله'}</button>}
        {stage==='Approved'&&<DualCalendarInput value={physicalDate} language={language} onChange={setPhysicalDate}/>}
        {stage==='Issued'&&view.status==='Draft'&&<div>تاریخ صدور فاکتور<DualCalendarInput value={issueDate} language={language} onChange={setIssueDate}/></div>}
        {view.status==='Draft'&&<footer>
          {hasPermission('inventory.edit')&&stage==='Requested'&&<button disabled={busy} onClick={()=>void advance('prepare')}>آماده‌سازی انبار</button>}
          {hasPermission('inventory.edit')&&stage==='Prepared'&&<button disabled={busy} onClick={()=>void advance('approve')}>تأیید مدیر برای خروج</button>}
          {hasPermission('inventory.edit')&&stage==='Approved'&&<button disabled={busy} onClick={()=>void advance('issue')}>ثبت خروج با حواله</button>}
          {hasPermission('sales.post')&&hasPermission('inventory.edit')&&stage==='Approved'&&<button disabled={busy} onClick={()=>void advance('issue-and-post')}>ثبت هم‌زمان خروج و فاکتور قطعی</button>}
          {hasPermission('sales.post')&&stage==='Issued'&&<button disabled={busy} onClick={()=>void advance('post')}>صدور فاکتور قطعی از حواله</button>}
        </footer>}
        {error&&<p role="alert">{error}</p>}
        </>}
      </FormDocumentDialog>}
      {signatureOpen&&view?.canAccessSignature&&<DocumentEvidence key={view.id} path={'/api/sales/'+view.id+'/signed-invoice'}
        title={'نسخهٔ امضاشدهٔ فاکتور '+view.saleNumber} uploadLabel="بارگذاری نسخهٔ امضاشده" language={language}
        canUpload={hasPermission('sales.edit')&&view.status!=='Reversed'} onClose={()=>setSignatureOpen(false)}/>}
      {receiptOpen&&view&&<FormDocumentDialog title={receiptTitle} language={language} panelClassName="invoice-receipt-dialog" onClose={()=>setReceiptOpen(false)}>
        <CustomerReceiptRoute key={view.id} language={language}
          sale={{id:view.id,salesCenterId:view.salesCenterId,customerId:view.customerId,saleDate:view.saleDate,saleNumber:view.saleNumber}}
          onClose={()=>setReceiptOpen(false)}/>
      </FormDocumentDialog>}
    </section>}</OperationalFormFrame>
}
