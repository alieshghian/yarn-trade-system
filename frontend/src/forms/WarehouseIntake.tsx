import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react'
import {apiRequest,currentUserKey,hasPermission} from '../api'
import {localTodayIso} from '../dateCalendar'
import type {Language} from '../i18n'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DocumentDialogCloseButton,FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {Field,Shortcut} from '../DefinitionControls'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {nextOrderedEntryControl,ownsFormShortcut} from '../formInteraction'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import type {Translate} from './ShipmentLoadingEntry'

type Cargo={id:string;lineNumber:number;product:string;billNumber:string;packageCount:number;netWeightKg:number;grossWeightKg:number;
  receivedNetKg:number|null;receivedGrossKg:number|null;receivedPackages:number|null;reason:string|null;correctedAtUtc:string|null}
type Actual={allocationId:string;packages:number;netKg:number;grossKg:number;reason:string}
type Review={container:{rowVersion:string};receipt:{warehouseId:string;receivedAtUtc:string}|null}
const settings={colors:false,typography:false,formSize:false,tablePresentation:true}
export function WarehouseIntake({id,number,language,t,onClose}:{id:string;number:string;language:Language;t:Translate;onClose:()=>void}){
  const path='/api/yarn-purchase-phase1/containers/'+id+'/receipt'
  const [date,setDate]=useState(localTodayIso),[warehouse,setWarehouse]=useState('')
  const [review,setReview]=useState<Review>(),[editing,setEditing]=useState<Cargo>(),[error,setError]=useState('')
  const [changes,setChanges]=useState<Record<string,Actual>>({}),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0)
  const lock=useRef(false),header=useRef<HTMLElement>(null),canEdit=hasPermission('inventory.edit')
  useEffect(()=>{header.current?.querySelector<HTMLInputElement>('.system-date-segment.day:not(:disabled)')?.focus()},[])
  const load=useCallback(async(signal?:AbortSignal)=>{
    const data=await apiRequest<Review>(path+'?summaryOnly=true',{signal});setReview(data)
    if(data.receipt){setDate(data.receipt.receivedAtUtc.slice(0,10));setWarehouse(data.receipt.warehouseId)}
  },[path])
  useEffect(()=>{const abort=new AbortController();load(abort.signal).catch(e=>{if(!abort.signal.aborted)setError(e.message)});return ()=>abort.abort()},[load])
  const remote=useCallback((q:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<Cargo>>(path+'/query',{method:'POST',signal,body:JSON.stringify(q)}),[path])
  async function submit(correction?:{allocationId:string;reason:string}){
    if(!review||lock.current)return
    lock.current=true;setBusy(true);setError('')
    try {
      await apiRequest(path+(correction?'/reconcile':''),{method:'POST',body:JSON.stringify(correction?{...correction,rowVersion:review.container.rowVersion}:
        {warehouseId:warehouse,receiptDate:date,rowVersion:review.container.rowVersion,actual:Object.values(changes)})})
      await load();setEditing(undefined);setChanges({});setRevision(v=>v+1)
    }catch(e){setError((e as Error).message)}finally{lock.current=false;setBusy(false)}
  }
  const cols:GridColumn<Cargo>[]=[
    {id:'lineNumber',label:t('ردیف','Line','行'),width:70,type:'number',value:r=>r.lineNumber},
    {id:'product',label:t('کالا','Product','商品'),width:220,type:'text',value:r=>r.product},
    {id:'billNumber',label:t('بارنامه','Waybill','运单号'),width:130,type:'text',value:r=>r.billNumber},
    {id:'packageCount',label:t('تعداد بسته','Packages','件数'),width:110,type:'number',value:r=>r.packageCount},
    {id:'netWeightKg',label:t('وزن خالص','Net kg','净重'),width:130,type:'number',value:r=>r.netWeightKg},
    {id:'grossWeightKg',label:t('وزن ناخالص','Gross kg','毛重'),width:130,type:'number',value:r=>r.grossWeightKg},
    {id:'receivedPackages',label:t('بسته تحویلی','Received packages','实收件数'),width:120,type:'number',value:r=>r.receivedPackages},
    {id:'receivedNetKg',label:t('خالص تحویلی','Received net kg','实收净重'),width:125,type:'number',value:r=>r.receivedNetKg},
    {id:'receivedGrossKg',label:t('ناخالص تحویلی','Received gross kg','实收毛重'),width:125,type:'number',value:r=>r.receivedGrossKg},
    {id:'reason',label:t('علت مغایرت','Discrepancy reason','差异原因'),width:180,type:'text',value:r=>r.reason}]
  function apply(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!editing)return
    const fields=new FormData(e.currentTarget),reason=String(fields.get('reason')??'').trim()
    if(review?.receipt){void submit({allocationId:editing.id,reason});return}
    const num=(name:string)=>Number(ungroupNumber(String(fields.get(name)??'')))
    const actual={allocationId:editing.id,netKg:num('net'),grossKg:num('gross'),packages:num('packs'),reason}
    if(actual.grossKg<actual.netKg){setError(t('وزن ناخالص از خالص کمتر است.','Gross weight is below net weight.','毛重低于净重。'));return}
    if(actual.netKg===editing.netWeightKg&&actual.grossKg===editing.grossWeightKg&&actual.packages===editing.packageCount){
      setChanges(previous=>{const next={...previous};delete next[editing.id];return next});setEditing(undefined);setError('');return
    }
    if(!reason){const reasonField=e.currentTarget.elements.namedItem('reason') as HTMLInputElement;reasonField.focus();setError(t('علت مغایرت را وارد کنید.','Enter the reason for the discrepancy.','请输入差异原因。'));return}
    setChanges(previous=>({...previous,[editing.id]:actual}));setEditing(undefined);setError('')
  }
  const title=t('رسید ورود به انبار','Warehouse receipt','入库单')+' · '+number
  return <FormDocumentDialog language={language} title={title} dirty={!review?.receipt&&(!!warehouse||Object.keys(changes).length>0)} onClose={()=>{if(!busy)onClose()}} panelClassName="shipment-workspace">
    <OperationalFormFrame nativeLayout formId="warehouse-intake" title={title} language={language} permissions={settings}>{controls=>
      <section className="shipment-surface" onKeyDown={e=>{
        if(e.key==='F3'&&!editing&&canEdit&&warehouse&&!review?.receipt&&ownsFormShortcut(e.currentTarget,e.nativeEvent)){
          e.preventDefault();void submit()
        }
      }}>
        <header ref={header} className="shipment-header-fields">{controls.actions}{controls.tools}
          <DualCalendarInput value={date} onChange={setDate} language={language} disabled={!!review?.receipt}/>
          <SystemLookup field="intake-warehouse" label={t('انبار مقصد','Warehouse','收货仓库')} value={warehouse} onChange={setWarehouse}
            language={language} settings={{sourceId:'warehouses'}} disabled={!!review?.receipt}/></header>
        <BaseFormGridBoundary language={language} gridId="warehouse-intake-lines" title={title} columns={cols} rows={[]} remoteQuery={remote}
          remoteQueryScope={revision} columnPreferencesStorageKey={'warehouse-intake:'+currentUserKey()} onRowDoubleClick={r=>{setError('');setEditing(r)}}
          renderCell={(row,column)=>{
            const staged=changes[row.id]
            const actual=column==='receivedNetKg'?staged?.netKg:column==='receivedGrossKg'?staged?.grossKg:column==='receivedPackages'?staged?.packages:column==='reason'?staged?.reason:undefined
            const documented=row[column as keyof Cargo]
            return actual!==undefined?<strong>{actual}</strong>:documented
          }}
          operational={{allowColumnReordering:true,protectExportSnapshot:true}}/>
        <footer className="shortcut-bar" data-operational-action-bar>
          {review?.receipt?<p role="status">{t('رسید ثبت شده است','Receipt recorded','已登记入库')}</p>:
            <Shortcut primary code="F3" runtimeAction="save" label={t('ثبت رسید','Receive','登记入库')}
              disabled={!canEdit||!warehouse||!review||busy} onClick={()=>void submit()}/>}
          <DocumentDialogCloseButton><kbd>Esc</kbd><span>{t('خروج','Close','关闭')}</span></DocumentDialogCloseButton>
        </footer>
        {!editing&&error&&<p role="alert">{error}</p>}
        {editing&&<FormDocumentDialog language={language} title={editing.product} onClose={()=>setEditing(undefined)}>
          <form onSubmit={apply} onKeyDown={e=>{
            if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&e.target.hasAttribute('data-grouped-number')){
              e.preventDefault();if(e.target.reportValidity())nextOrderedEntryControl(e.currentTarget,e.target)?.focus()
            }
          }}><fieldset disabled={busy||!canEdit||!!review?.receipt}><legend>{t('مقدار تحویل‌شده','Received quantities','实际收货数量')}</legend>
            <label>{cols[3].label}<GroupedNumberInput name="packs" min={0} max={editing.packageCount} step={1} required defaultValue={changes[editing.id]?.packages??editing.receivedPackages??editing.packageCount}/></label>
            <label>{cols[4].label}<GroupedNumberInput name="net" min={0} max={editing.netWeightKg} required defaultValue={changes[editing.id]?.netKg??editing.receivedNetKg??editing.netWeightKg}/></label>
            <label>{cols[5].label}<GroupedNumberInput name="gross" min={0} max={editing.grossWeightKg} required defaultValue={changes[editing.id]?.grossKg??editing.receivedGrossKg??editing.grossWeightKg}/></label></fieldset>
            {(!review?.receipt||editing.reason&&!editing.correctedAtUtc)&&canEdit&&<><Field label={t('شرح مغایرت / اصلاح','Discrepancy or correction reason','差异或更正原因')}><input name="reason" required={!!review?.receipt} maxLength={500} defaultValue={changes[editing.id]?.reason}/></Field><button disabled={busy}>{t('تأیید','Confirm','确认')}</button></>}
            {!review?.receipt&&changes[editing.id]&&<button type="button" onClick={()=>{setChanges(old=>{const next={...old};delete next[editing.id];return next});setEditing(undefined)}}>{t('مطابق بارنامه','As documented','与运单一致')}</button>}
          </form>{error&&<p role="alert">{error}</p>}
        </FormDocumentDialog>}
      </section>}</OperationalFormFrame></FormDocumentDialog>
}
