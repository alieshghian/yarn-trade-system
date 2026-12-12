import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react'
import {apiRequest,currentUserKey,hasPermission} from '../api'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {SystemLookupSource} from '../components/base-form/systemLookupSources'
import {Field,Shortcut} from '../DefinitionControls'
import {nextOrderedEntryControl,ownsFormShortcut} from '../formInteraction'
import {formatPersianDate} from '../persianDate'
import type {Language} from '../i18n'
import type {Translate} from './ShipmentLoadingEntry'

const api='/api/yarn-purchase-phase1/'
const options={allowColumnReordering:true,protectExportSnapshot:true}
export type RecordedReceipt={id:string;date:string;changeId?:string;replacementId?:string;reason?:string;netKg:number;shortKg:number}
type Observation={id:string;kind:string;product:string;netKg:number;grossKg:number;packages:number;reason:string;recordedAtUtc:string}

export function ShipmentReceiptHistory({waybillId,language,t,onClose,onCorrect,onChanged}:{
  waybillId:string;language:Language;t:Translate;onClose:()=>void;onCorrect:(row:RecordedReceipt)=>void;onChanged:()=>void
}){
  const [receipts,setReceipts]=useState<RecordedReceipt[]>([]),[observations,setObservations]=useState<Observation[]>([])
  const [selected,setSelected]=useState<RecordedReceipt|null>(null)
  const [action,setAction]=useState<'reverse'|'Surplus'|'Damage'>()
  const [revision,setRevision]=useState(0),[error,setError]=useState('')
  const path=api+'domestic-waybills/'+waybillId
  useEffect(()=>{
    const controller=new AbortController()
    Promise.all([apiRequest<RecordedReceipt[]>(path+'/receipts',{signal:controller.signal}),
      apiRequest<Observation[]>(path+'/observations',{signal:controller.signal})]).then(([history,notes])=>{
        setReceipts(history);setObservations(notes)
      }).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[path,revision])
  const captions={
    reverse:t('برگشت رسید','Reverse receipt','撤销入库'),
    Surplus:t('ثبت مشاهدهٔ اضافه','Record excess observation','登记到货超量'),
    Damage:t('ثبت مشاهدهٔ آسیب','Record damage observation','登记损坏')
  }
  const receiptsColumns:GridColumn<RecordedReceipt>[]=[
    {id:'date',label:t('تاریخ رسید','Receipt date','收货日期'),type:'text',width:135,value:row=>formatPersianDate(row.date)},
    {id:'netKg',label:t('خالص تحویلی','Received net kg','实收净重'),type:'number',width:145,value:row=>row.netKg},
    {id:'shortKg',label:t('کسری قطعی','Resolved shortage','已处理短缺'),type:'number',width:150,value:row=>row.shortKg},
    {id:'status',label:t('وضعیت','Status','状态'),type:'text',width:150,value:row=>row.replacementId?t('اصلاح‌شده','Corrected','已更正'):
      row.changeId?t('برگشت‌شده','Reversed','已撤销'):t('ثبت‌شده','Recorded','已登记')},
    {id:'reason',label:t('علت تغییر','Reason for change','变更原因'),type:'text',width:220,value:row=>row.reason},
  ]
  const observationColumns:GridColumn<Observation>[]=[
    {id:'kind',label:t('نوع مغایرت','Discrepancy','差异'),type:'text',width:160,value:row=>row.kind==='Surplus'?captions.Surplus:captions.Damage},
    {id:'product',label:t('کالا','Product','商品'),type:'text',width:200,value:row=>row.product},
    {id:'netKg',label:t('خالص','Net kg','净重'),type:'number',width:105,value:row=>row.netKg},
    {id:'grossKg',label:t('ناخالص','Gross kg','毛重'),type:'number',width:105,value:row=>row.grossKg},
    {id:'packages',label:t('بسته','Packages','件数'),type:'number',width:95,value:row=>row.packages},
    {id:'reason',label:t('شرح مشاهده','Observation','说明'),type:'text',width:220,value:row=>row.reason},
  ]
  return <FormDocumentDialog language={language} title={t('سابقهٔ رسید و مغایرت','Receipt and discrepancy history','收货和差异记录')}
    panelClassName="shipment-workspace" onClose={onClose}>
    <section className="shipment-surface">
      <BaseFormGridBoundary language={language} gridId="shipment-receipt-history" title={t('رسیدهای انبار','Warehouse receipts','入库单')}
        rows={receipts} columns={receiptsColumns} onRowSelectionChange={setSelected} operational={options}
        columnPreferencesStorageKey={currentUserKey()+':shipment-receipt-history'}/>
      <BaseFormGridBoundary language={language} gridId="shipment-receipt-observations"
        title={t('مغایرت‌های ثبت‌شده برای بررسی','Discrepancies recorded for review','待审核差异')} rows={observations}
        columns={observationColumns} operational={options} columnPreferencesStorageKey={currentUserKey()+':shipment-receipt-observations'}/>
      {error&&<p role="alert">{error}</p>}
      {hasPermission('inventory.edit')&&<footer className="shortcut-bar" data-operational-action-bar>
        <button type="button" disabled={!selected||!!selected.changeId} onClick={()=>selected&&onCorrect(selected)}>{t('اصلاح رسید','Correct receipt','更正入库')}</button>
        <button type="button" disabled={!selected||!!selected.changeId} onClick={()=>setAction('reverse')}>{captions.reverse}</button>
        <button type="button" onClick={()=>setAction('Surplus')}>{captions.Surplus}</button>
        <button type="button" onClick={()=>setAction('Damage')}>{captions.Damage}</button>
      </footer>}
    </section>
    {action&&<ReceiptHistoryAction action={action} title={captions[action]} waybillId={waybillId} receipt={selected}
      language={language} t={t} onClose={()=>setAction(undefined)} onSaved={()=>{
        setAction(undefined);setSelected(null);setRevision(v=>v+1);onChanged()
      }}/>}
  </FormDocumentDialog>
}

function ReceiptHistoryAction({action,title,waybillId,receipt,language,t,onClose,onSaved}:{
  action:'reverse'|'Surplus'|'Damage';title:string;waybillId:string;receipt:RecordedReceipt|null
  language:Language;t:Translate;onClose:()=>void;onSaved:()=>void
}){
  const [lines,setLines]=useState<{id:string;product:string}[]>([]),[line,setLine]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const form=useRef<HTMLFormElement>(null),id=useRef(crypto.randomUUID()),pending=useRef(false)
  const notes=action!=='reverse'
  useEffect(()=>{
    if(!notes)return
    const controller=new AbortController()
    apiRequest<typeof lines>(api+'domestic-waybills/'+waybillId+'/lines',{signal:controller.signal})
      .then(setLines).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[notes,waybillId])
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(pending.current||notes&&!line||!notes&&!receipt)return
    const data=new FormData(event.currentTarget)
    const path=notes?'domestic-waybills/'+waybillId+'/observations':'domestic-receipts/'+receipt!.id+'/change'
    const body={id:id.current,reason:String(data.get('reason')??''),...(notes?{kind:action,waybillLineId:line,
      netKg:Number(data.get('net')),grossKg:Number(data.get('gross')),packages:Number(data.get('packs'))}:{})}
    setBusy(true);setError('');pending.current=true
    try{await apiRequest(api+path,{method:'POST',body:JSON.stringify(body)});onSaved()}
    catch(e){setError((e as Error).message)}finally{setBusy(false);pending.current=false}
  }
  const source=useMemo<SystemLookupSource>(()=>{
    const rows=lines.map(row=>({id:row.id,name:row.product,code:''}))
    return {id:'domestic-observed-cargo',title:{fa:'کالا',en:'Product',zh:'商品'},viewPermission:'inventory.view',
      search:async(term,page)=>{const items=rows.filter(row=>row.name.includes(term));return {items:items.slice((page-1)*50,page*50),total:items.length}},
      byId:async id=>{const row=rows.find(item=>item.id===id);if(!row)throw Error('ردیف بارنامه پیدا نشد.');return row}
    }
  },[lines])
  return <FormDocumentDialog language={language} title={title} onClose={()=>{if(!busy)onClose()}}>
    <form ref={form} className="shipment-loading-entry" onSubmit={submit} onKeyDown={e=>{
      if(e.key==='F3'&&ownsFormShortcut(e.currentTarget,e.nativeEvent)){e.preventDefault();e.currentTarget.requestSubmit();return}
      if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&!e.defaultPrevented){
        e.preventDefault();if(e.target.reportValidity())nextOrderedEntryControl(e.currentTarget,e.target)?.focus()
      }
    }}>
      <div className="shipment-header-fields">{notes&&<>
        <SystemLookup field="domestic-observation-line" label={t('ردیف بارنامه','Waybill line','运单行')} language={language}
          value={line} onChange={setLine} sourceOverride={source}/>
        <Field label={t('خالص','Net kg','净重')}><GroupedNumberInput name="net" min={0}/></Field>
        <Field label={t('ناخالص','Gross kg','毛重')}><GroupedNumberInput name="gross" min={0}/></Field>
        <Field label={t('بسته','Packages','件数')}><GroupedNumberInput name="packs" min={0} step={1}/></Field>
      </>}
      <Field label={t('علت','Reason','原因')}><input name="reason" required maxLength={500}/></Field></div>
      {error&&<p role="alert">{error}</p>}
      <footer className="shortcut-bar" data-operational-action-bar>
        <Shortcut code="F3" primary runtimeAction="save" label={title} disabled={busy||notes&&!line} onClick={()=>form.current?.requestSubmit()}/>
      </footer>
    </form>
  </FormDocumentDialog>
}
