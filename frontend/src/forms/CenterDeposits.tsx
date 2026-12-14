import {useCallback,useMemo,useState} from 'react'
import {apiRequest,currentUserKey,hasPermission} from '../api'
import type {Language} from '../i18n'
import {localTodayIso} from '../dateCalendar'
import {Field} from '../DefinitionControls'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import {fixedTreasuryOptions} from './TreasuryAccountModel'

const api='/api/finance/center-deposits'
export type CenterDepositAccess={company:boolean;centers:{id:string;name:string;code:string}[]}
type Row={id:string;center?:string;recipient?:string;amount?:number;paidOn?:string;confirmedAt?:string}
const headers=[['center','مرکز'],['orderedAt','تاریخ دستور'],['count','تعداد'],['total','مبلغ دستور'],['paid','واریزشده'],['confirmed','تأییدشده'],['remaining','مانده تا تأیید']]
const fields=[['recipient','نام گیرنده'],['nationalCode','کد ملی'],['bank','بانک'],['account','حساب مقصد'],['amount','مبلغ (ریال)']]
const lines=[['lineNumber','ردیف'],...fields,['paidOn','تاریخ واریز'],['tracking','پیگیری'],['confirmedAt','تأیید شرکت']]
function columns(labels:string[][]):GridColumn<Row>[] {
  return labels.map(([id,label])=>({id,label,width:175,type:['amount','count','total','paid','confirmed','remaining'].includes(id)?'number':'text',
    value:r=>(r as Record<string,string|number>)[id]??''}))
}
const blank=()=>({id:crypto.randomUUID(),recipient:'',nationalCode:'',bank:'',account:'',amount:''})
export function CenterDeposits({language,access,close}:{language:Language;access:CenterDepositAccess;close:()=>void}){
  const [order,setOrder]=useState<Row>(),[line,setLine]=useState<Row>(),[request,setRequest]=useState('')
  const [rows,setRows]=useState([blank()]),[center,setCenter]=useState(''),[paidOn,setPaidOn]=useState(localTodayIso)
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const choices=useMemo(()=>fixedTreasuryOptions('deposit-centers','مرکز فروش',access.centers.map(c=>({id:c.id,name:c.code+' · '+c.name}))),[access])
  const source=useCallback((q:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<Row>>(api+'/query'+(order?'?orderId='+order.id:''),
    {method:'POST',body:JSON.stringify(q),signal}),[order])
  const grid=order?'center-deposit-lines':'center-deposit-orders'
  const cols=useMemo(()=>columns(order?lines:headers),[order])
  function back(){
    if(busy)return
    setError('')
    if(line)setLine(undefined)
    else if(request)setRequest('')
    else if(order)setOrder(undefined)
    else close()
  }
  async function save(tracking:string){
    if(busy)return
    setBusy(true);setError('')
    try{
      const path=line?'/'+line.id+(access.company?'/confirm':'/report'):''
      const body=line?{paidOn,tracking}:{id:request,centerId:center,lines:rows.map(r=>({...r,amount:Number(r.amount)}))}
      if(!line&&(!center||rows.some(r=>!Number.isSafeInteger(Number(r.amount))||Number(r.amount)<=0)))throw Error('مرکز و مبلغ معتبر هر ردیف را مشخص کنید.')
      await apiRequest(api+path,{method:'POST',body:JSON.stringify(body)})
      setLine(undefined);setRequest('');setRevision(r=>r+1)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const canCreate=hasPermission('finance.create')
  return <FormDocumentDialog language={language} workspace panelClassName="invoice-directory"
    title={'واریز مراکز فروش'+(order?' · '+order.center:'')} onClose={back}>
    {request||line?<form className="cr-correction" onSubmit={e=>{e.preventDefault();void save(String(new FormData(e.currentTarget).get('tracking')??''))}}>
      {line?<><strong>{line.recipient} · {line.amount} ریال</strong>
        {!access.company&&<><DualCalendarInput language={language} value={paidOn} onChange={setPaidOn} disabled={busy}/>
          <Field label="شماره پیگیری"><input required maxLength={120} name="tracking"/></Field></>}</>:<>
        <Field label="مرکز فروش" container="div"><SystemLookup field="deposit-center" label="مرکز فروش" language={language}
          value={center} onChange={setCenter} sourceOverride={choices} required fitResults/></Field>
        {rows.map(row=><div key={row.id} className="form-document-settings-buttons">
          {fields.map(([key,label])=>{
            const change=(v:string)=>setRows(current=>current.map(r=>r.id===row.id?{...r,[key]:v}:r))
            return <Field key={key} label={label}>{key==='amount'?<GroupedNumberInput value={row.amount} onValueChange={change} required/>:
              <input required maxLength={key==='nationalCode'?10:250} value={row[key as keyof typeof row]} onChange={e=>change(e.target.value)}/>}</Field>
          })}
          <button type="button" disabled={rows.length===1||busy} onClick={()=>setRows(rows.filter(r=>r!==row))}>حذف ردیف</button>
        </div>)}
        <button type="button" disabled={busy||rows.length>=2000} onClick={()=>setRows([...rows,blank()])}>افزودن مقصد</button>
      </>}
      <button className="primary" disabled={busy} type="submit">{request?'صدور دستور':access.company?'تأیید واریز':'ثبت واریز'}</button>
      <button type="button" disabled={busy} onClick={back}>انصراف</button>
      {error&&<p role="alert">{error}</p>}
    </form>:<>
      <div className="form-document-settings-buttons">
        {!order&&access.company&&canCreate&&<button onClick={()=>{setRows([blank()]);setCenter('');setRequest(crypto.randomUUID())}}>دستور جدید</button>}
        {order&&<button onClick={back}>بازگشت به دستورها</button>}
      </div>
      <BaseFormGridBoundary key={grid} title={order?'ریز واریزها':'دستورهای واریز'} language={language} gridId={grid}
        columnPreferencesStorageKey={currentUserKey()+':'+grid} operational={{allowColumnReordering:true,protectExportSnapshot:true}}
        rows={[]} columns={cols} remoteQuery={source} remoteQueryScope={revision}
        renderCell={(r,id)=>!order&&id==='center'?<button className="invoice-number-link" onClick={()=>setOrder(r)}>{r.center}</button>:
          order&&id==='recipient'&&!r.confirmedAt&&(access.company?r.paidOn&&hasPermission('finance.post')&&hasPermission('center.approve'):!r.paidOn&&canCreate&&hasPermission('center.transfer')&&hasPermission('center.withdraw'))?
            <button className="invoice-number-link" onClick={()=>{setPaidOn(localTodayIso());setLine(r)}}>{r.recipient} · {access.company?'تأیید':'ثبت واریز'}</button>:
            cols.find(c=>c.id===id)?.value(r)?.toString()}/>
    </>}
  </FormDocumentDialog>
}
