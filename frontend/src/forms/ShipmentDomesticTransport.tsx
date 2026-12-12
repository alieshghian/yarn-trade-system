import {useEffect,useRef,useState,type FormEvent} from 'react'
import {apiRequest,currentUserKey,hasPermission} from '../api'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {localTodayIso} from '../dateCalendar'
import {Shortcut} from '../DefinitionControls'
import {nextOrderedEntryControl,ownsFormShortcut} from '../formInteraction'
import type {Language} from '../i18n'
import type {Translate} from './ShipmentLoadingEntry'
import {ShipmentReceiptHistory,type RecordedReceipt} from './ShipmentReceiptHistory'

const api='/api/yarn-purchase-phase1/'
type Waybill={id:string;number:string;sentOn:string;warehouse:string;sentKg:number;receivedKg:number;shortKg:number;remainingKg:number}
type Balance={id:string;product:string;netKg:number;grossKg:number;packages:number;accountedNetKg:number;accountedGrossKg:number;accountedPackages:number}
type EntryQuantity={netKg:string;grossKg:string;packages:string;shortNetKg:string;shortGrossKg:string;shortPackages:string;reason:string}
const blank:EntryQuantity={netKg:'',grossKg:'',packages:'',shortNetKg:'',shortGrossKg:'',shortPackages:'',reason:''}
const gridOptions={allowColumnReordering:true,protectExportSnapshot:true}

export function ShipmentDomesticTransport({id,number,language,t,onClose,onChanged}:{
  id:string;number:string;language:Language;t:Translate;onClose:()=>void;onChanged:()=>void
}){
  const path='containers/'+id+'/domestic-waybills'
  const [rows,setRows]=useState<Waybill[]>([])
  const [error,setError]=useState('')
  const [selectedId,setSelectedId]=useState<string>()
  const [entry,setEntry]=useState<'dispatch'|'receipt'>()
  const [history,setHistory]=useState(false)
  const [correction,setCorrection]=useState<RecordedReceipt>()
  const [revision,setRevision]=useState(0)
  const selected=rows.find(row=>row.id===selectedId)
  const canSend=hasPermission('commerce.sendToWarehouse')
  const canReceive=hasPermission('inventory.edit')
  useEffect(()=>{
    const controller=new AbortController()
    apiRequest<Waybill[]>(api+path,{signal:controller.signal}).then(setRows)
      .catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[path,revision])
  const columns:GridColumn<Waybill>[]=[
    {id:'number',label:t('بارنامهٔ داخلی','Domestic waybill','国内运单'),value:row=>row.number,type:'text',width:150},
    {id:'sentOn',label:t('تاریخ ارسال','Dispatch date','发运日期'),value:row=>row.sentOn,type:'text',width:140},
    {id:'warehouse',label:t('انبار مقصد','Warehouse','仓库'),value:row=>row.warehouse,type:'text',width:180},
    {id:'sentKg',label:t('ارسال (کیلوگرم)','Dispatched (kg)','发运重量'),value:row=>row.sentKg,type:'number',width:135},
    {id:'receivedKg',label:t('تحویل (کیلوگرم)','Received (kg)','实收重量'),value:row=>row.receivedKg,type:'number',width:135},
    {id:'shortKg',label:t('کسری تعیین‌تکلیف‌شده','Resolved shortage','已处理短缺'),value:row=>row.shortKg,type:'number',width:175},
    {id:'remainingKg',label:t('ماندهٔ تحویل','Pending delivery','待收货'),value:row=>row.remainingKg,type:'number',width:135},
  ]
  return <FormDocumentDialog workspace panelClassName="shipment-workspace" language={language}
    title={t('ارسال داخلی و رسید انبار','Domestic transport and warehouse receipt','国内运输和入库')+' · '+number} onClose={onClose}>
    <section className="shipment-surface">
      <BaseFormGridBoundary rows={rows} columns={columns} language={language} gridId="shipment-domestic-waybills"
        title={t('بارنامه‌های داخلی','Domestic waybills','国内运单')}
        operational={gridOptions} columnPreferencesStorageKey={currentUserKey()+':shipment-domestic-waybills'} selectedRowId={selectedId} onRowSelectionChange={row=>setSelectedId(row?.id)}/>
      <footer className="shortcut-bar" data-operational-action-bar>
        {canSend&&<button type="button" onClick={()=>setEntry('dispatch')}>{t('بارنامهٔ داخلی جدید','New domestic waybill','新建国内运单')}</button>}
        {canReceive&&<button type="button" disabled={!selected||selected.remainingKg<=0} onClick={()=>setEntry('receipt')}>
          {t('ثبت رسید بارنامه','Receive waybill','登记收货')}</button>}
        <button type="button" disabled={!selected} onClick={()=>setHistory(true)}>{t('سابقهٔ رسید و مغایرت','Receipt and discrepancy history','收货和差异记录')}</button>
      </footer>
      {error&&<p role="alert">{error}</p>}
    </section>
    {history&&selected&&<ShipmentReceiptHistory waybillId={selected.id} language={language} t={t}
      onClose={()=>setHistory(false)} onCorrect={row=>{setHistory(false);setCorrection(row);setEntry('receipt')}}
      onChanged={()=>{setRevision(v=>v+1);onChanged()}}/>}
    {entry&&<DomesticEntry key={correction?.id??entry} containerId={id} waybillId={entry==='receipt'?selected?.id:undefined}
      correction={correction}
      language={language} t={t} onClose={()=>{setEntry(undefined);setCorrection(undefined)}} onSave={()=>{
        setEntry(undefined);setCorrection(undefined);setRevision(v=>v+1);onChanged()
      }}/>}
  </FormDocumentDialog>
}

type RecordedQuantity=Omit<{[K in keyof EntryQuantity]:number},'reason'>&{waybillLineId:string;reason?:string}

function DomesticEntry({containerId,waybillId,language,t,onClose,onSave,correction}:{
  containerId:string;waybillId?:string;language:Language;t:Translate;onClose:()=>void;onSave:()=>void;correction?:RecordedReceipt
}){
  const [date,setDate]=useState(localTodayIso),[warehouse,setWarehouse]=useState('')
  const [rows,setRows]=useState<Balance[]>([])
  const [changes,setChanges]=useState<Record<string,EntryQuantity>>({})
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const requestId=useRef(crypto.randomUUID())
  const replacementId=useRef(crypto.randomUUID())
  const lock=useRef(false),form=useRef<HTMLFormElement>(null)
  const source=waybillId?'domestic-waybills/'+waybillId+'/lines':'containers/'+containerId+'/domestic-cargo'
  useEffect(()=>{
    const controller=new AbortController()
    const options={signal:controller.signal}
    Promise.all([apiRequest<Balance[]>(api+source,options),correction?
      apiRequest<RecordedQuantity[]>(api+'domestic-receipts/'+correction.id+'/lines',options):Promise.resolve([])])
      .then(([data,previous])=>{
        const original=new Map(previous.map(row=>[row.waybillLineId,row]))
        setRows(data.map(row=>{
          const old=original.get(row.id)
          return old?{...row,accountedNetKg:row.accountedNetKg-old.netKg-old.shortNetKg,
            accountedGrossKg:row.accountedGrossKg-old.grossKg-old.shortGrossKg,
            accountedPackages:row.accountedPackages-old.packages-old.shortPackages}:row
        }).filter(row=>row.netKg>row.accountedNetKg||row.grossKg>row.accountedGrossKg||row.packages>row.accountedPackages))
        setChanges(Object.fromEntries(previous.map(row=>[row.waybillLineId,{
          netKg:String(row.netKg),grossKg:String(row.grossKg),packages:String(row.packages),shortNetKg:String(row.shortNetKg),
          shortGrossKg:String(row.shortGrossKg),shortPackages:String(row.shortPackages),reason:row.reason??''
        }])))
      })
      .catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[source,correction])
  const fields=[
    {id:'netKg',label:t('وزن خالص','Net kg','净重')},
    {id:'grossKg',label:t('وزن ناخالص','Gross kg','毛重')},
    {id:'packages',label:t('تعداد بسته','Packages','件数')},
    ...(waybillId ? [
      {id:'shortNetKg',label:t('کسری خالص قطعی','Resolved net shortage','净重短缺')},
      {id:'shortGrossKg',label:t('کسری ناخالص قطعی','Resolved gross shortage','毛重短缺')},
      {id:'shortPackages',label:t('بسته‌های کسری قطعی','Resolved package shortage','缺少件数')},
      {id:'reason',label:t('علت مغایرت','Discrepancy reason','差异原因')},
    ] : []),
  ] as {id:keyof EntryQuantity;label:string}[]
  const changed=Object.entries(changes).filter(([,row])=>Number(row.netKg)>0||Number(row.shortNetKg)>0||Number(row.packages)>0||Number(row.shortPackages)>0)
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(lock.current||!changed.length||!date)return
    const formData=new FormData(event.currentTarget)
    const number=String(formData.get('waybill')??'')
    const lines=changed.map(([id,row])=>{
      const quantity={netKg:Number(row.netKg),grossKg:Number(row.grossKg),packages:Number(row.packages)}
      return waybillId?{...quantity,waybillLineId:id,shortNetKg:Number(row.shortNetKg),shortGrossKg:Number(row.shortGrossKg),
        shortPackages:Number(row.shortPackages),reason:row.reason}:{...quantity,allocationId:id}
    })
    setBusy(true);setError('');lock.current=true
    try {
      const path=correction?'domestic-receipts/'+correction.id+'/change':waybillId?'domestic-waybills/'+waybillId+'/receipts':'containers/'+containerId+'/domestic-waybills'
      const body=correction?{id:requestId.current,reason:String(formData.get('changeReason')??''),replacement:{id:replacementId.current,date,lines}}:
        waybillId?{id:requestId.current,date,lines}:{id:requestId.current,date,warehouseId:warehouse,number,lines}
      await apiRequest(api+path,{method:'POST',body:JSON.stringify(body)})
      onSave()
    } catch(e){setError((e as Error).message)}
    finally{setBusy(false);lock.current=false}
  }
  return <FormDocumentDialog language={language} panelClassName="shipment-workspace" dirty={changed.length>0}
    title={correction?t('اصلاح رسید انبار','Correct warehouse receipt','更正入库'):waybillId?
      t('ثبت رسید انبار','Receive at warehouse','登记入库'):t('ثبت بارنامهٔ داخلی','Register domestic waybill','登记国内运单')}
    onClose={()=>{if(!busy)onClose()}}>
    <form ref={form} className="shipment-loading-entry" onSubmit={submit} onKeyDown={event=>{
      if(event.key==='F3'&&ownsFormShortcut(event.currentTarget,event.nativeEvent)){event.preventDefault();event.currentTarget.requestSubmit();return}
      if(event.key==='Enter'&&event.target instanceof HTMLInputElement&&!event.target.closest('.system-date-input')){
        event.preventDefault();if(event.target.reportValidity())nextOrderedEntryControl(event.currentTarget,event.target)?.focus()
      }
    }}>
      <div className="shipment-header-fields">
        <DualCalendarInput language={language} value={date} onChange={setDate} entryActive/>
        {correction&&<label>{t('علت اصلاح','Reason for correction','更正原因')}<input name="changeReason" required maxLength={500}/></label>}
        {!waybillId&&<><label>{t('شمارهٔ بارنامهٔ داخلی','Domestic waybill number','国内运单号')}<input name="waybill" required maxLength={120}/></label>
          <SystemLookup field="shipment-domestic-warehouse" label={t('انبار مقصد','Warehouse','仓库')} language={language}
            value={warehouse} onChange={setWarehouse} settings={{sourceId:'warehouses'}} required/></>}
      </div>
      <div className="shipment-lines"><table>
        <thead><tr>
          <th>{t('کالا','Product','商品')}</th><th>{t('ماندهٔ خالص','Open net kg','净重余额')}</th>
          {fields.map(field=><th key={field.id}>{field.label}</th>)}
        </tr></thead>
        <tbody>{rows.map(row=><tr key={row.id}>
          <td>{row.product}</td><td><bdi>{(row.netKg-row.accountedNetKg).toLocaleString(language)} kg</bdi></td>
          {fields.map(({id,label})=>{
            const value=changes[row.id]?.[id]??''
            const change=(next:string)=>setChanges(old=>({...old,[row.id]:{...(old[row.id]??blank),[id]:next}}))
            return <td key={id}>{id==='reason'?<input value={value} aria-label={label} maxLength={500} onChange={event=>change(event.target.value)}/>:
              <GroupedNumberInput aria-label={label} min={0} step={id.toLowerCase().includes('packages')?1:'any'} value={value} onValueChange={change}/>}</td>
          })}
        </tr>)}</tbody>
      </table></div>
      {error&&<p role="alert">{error}</p>}
      <footer className="shortcut-bar" data-operational-action-bar>
        <Shortcut primary code="F3" runtimeAction="save" label={t('ثبت','Save','保存')}
          disabled={busy||!changed.length||!date||!waybillId&&!warehouse} onClick={()=>form.current?.requestSubmit()}/>
      </footer>
    </form>
  </FormDocumentDialog>
}
