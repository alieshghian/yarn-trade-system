import {useCallback,useEffect,useMemo,useState} from 'react'
import {apiRequest,downloadAttachment,currentUserKey,hasPermission} from '../api'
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
export type CenterDepositAccess={company:boolean;centers:{id:string;name:string;code:string;manager?:boolean;shareCustomerIdentity?:boolean}[]}
type Row={id:string;centerId?:string;toCenter?:boolean;reversalRequestedBy?:string;reversedAt?:string;center?:string;recipient?:string;amount?:number;paidOn?:string;confirmedAt?:string}
const headers=[['center','مرکز'],['orderedAt','تاریخ دستور'],['count','تعداد'],['total','مبلغ دستور'],['paid','واریزشده'],['confirmed','تأییدشده'],['remaining','مانده تا تأیید']]
const fields=[['recipient','نام گیرنده'],['nationalCode','کد ملی'],['bank','بانک'],['account','حساب مقصد'],['amount','مبلغ (ریال)']]
const lines=[['lineNumber','ردیف'],...fields,['paidOn','تاریخ واریز'],['tracking','پیگیری'],['confirmedAt','تأیید دریافت'],['reversedAt','برگشت یا ابطال']]
function columns(labels:string[][]):GridColumn<Row>[] {
  return labels.map(([id,label])=>({id,label,width:175,type:['amount','count','total','paid','confirmed','remaining'].includes(id)?'number':'text',
    value:r=>(r[id as keyof Row] as string|number|undefined)??''}))
}
const blank=()=>({id:crypto.randomUUID(),recipient:'',nationalCode:'',bank:'',account:'',amount:''})
export function CenterDeposits({language,access,close}:{language:Language;access:CenterDepositAccess;close:()=>void}){
  const [order,setOrder]=useState<Row>(),[line,setLine]=useState<Row>(),[request,setRequest]=useState('')
  const [rows,setRows]=useState([blank()]),[center,setCenter]=useState(''),[paidOn,setPaidOn]=useState(localTodayIso)
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  type Account={id:string;code:string;name:string;company:boolean}
  type Minutes={id:string;originalFileName:string;description:string}
  type Review={digest:string;state:{positions:{dueIRR:number}[];funds:{account:string;amounts:{currency:string;amount:number}[]}[];stock:{id:string;warehouseId:string;yarnItemId:string;yarnColorId?:string;remainingQuantity:number}[];checks:{id:string;amountIRR:number}[];pending:{id:string;amount:number}[]}}
  const [mode,setMode]=useState<''|'transfer'|'reverse'|'privacy'|'review'|'balance'>('')
  const [accounts,setAccounts]=useState<Account[]>([]),[minutes,setMinutes]=useState<Minutes[]>([])
  const [from,setFrom]=useState(''),[to,setTo]=useState(''),[amount,setAmount]=useState('')
  const [file,setFile]=useState(''),[review,setReview]=useState<Review>(),[due,setDue]=useState<number>()
  const [shared,setShared]=useState<Record<string,boolean>>({})
  const selected=access.centers.find(c=>c.id===center)
  const sharing=shared[center]??selected?.shareCustomerIdentity??false
  const canApprove=hasPermission('center.approve')&&hasPermission('finance.post')
  const canMove=hasPermission('center.transfer')&&hasPermission('center.withdraw')
  const pick=useCallback((id:string)=>{setCenter(id);setFile('');setFrom('');setTo('');setReview(undefined);setDue(undefined)},[])
  useEffect(()=>{
    const controller=new AbortController()
    const signal=controller.signal
    setAccounts([]);setMinutes([])
    if(center){
      const fail=(e:Error)=>{if(!signal.aborted)setError(e.message)}
      if(mode==='transfer'||(!mode&&line&&!line.paidOn&&canMove)) void apiRequest<Account[]>(api+'/centers?centerId='+center,{signal})
        .then(a=>{if(!signal.aborted)setAccounts(a)}).catch(fail)
      if(mode==='balance') void apiRequest<{dueIRR:number}[]>(api+'/balances/'+center,{signal})
        .then(a=>{if(!signal.aborted)setDue(a.reduce((n,x)=>n+x.dueIRR,0))}).catch(fail)
      if(mode==='review') void apiRequest<Minutes[]>('/api/attachments?entityType=CenterHandover&entityId='+center,{signal})
        .then(a=>{if(!signal.aborted)setMinutes(a)}).catch(fail)
    }
    return ()=>controller.abort()
  },[mode,center,line,canMove])
  const minute=minutes.find(m=>m.id===file)
  function start(next:typeof mode,entry?:Row){
    setError('');setMode(next);setLine(entry);pick(entry?order?.centerId??'':next&&access.centers.length===1?access.centers[0].id:'');setAmount('');setPaidOn(localTodayIso())
    setRequest(next==='transfer'?crypto.randomUUID():'')
  }
  async function submitAction(value:string){
    if(busy||!mode)return
    setBusy(true);setError('')
    try{
      if(mode==='review'&&minute){
        const {reference,nextManager,close:terminate,managerName}=JSON.parse(minute.description)
        if(!reference||typeof terminate!=='boolean'||(!terminate&&(!nextManager||!managerName)))throw Error('مشخصات صورتجلسه کامل نیست.')
        const result=await apiRequest<Review>(api+'/'+center+'/reconcile',{method:'POST',
          body:JSON.stringify({attachmentId:file,reference,nextManager,close:terminate,signedAndObligationsCleared:!!review,digest:review?.digest})})
        if(!review){setReview(result);return}
      }else if(mode==='privacy'&&selected?.manager){
        await apiRequest(api+'/'+center+'/privacy',{method:'PUT',body:JSON.stringify({share:!sharing,reference:value})})
        setShared(prev=>({...prev,[center]:!sharing}))
      }else if(mode==='reverse'&&line){
        await apiRequest(api+'/'+line.id+'/reverse',{method:'POST',body:JSON.stringify({reason:value})})
      }else if(mode==='transfer'){
        if(!from||!to||!Number.isSafeInteger(Number(amount))||Number(amount)<=0)throw Error('حساب‌ها و مبلغ معتبر را وارد کنید.')
        await apiRequest(api+'/transfer/'+request,{method:'POST',body:JSON.stringify({centerId:center,source:from,destination:to,amount:Number(amount),paidOn,tracking:value})})
      }else return
      setRevision(r=>r+1);setMode('');setLine(undefined);setRequest('');pick('')
    }catch(e){setError((e as Error).message);setReview(undefined)}finally{setBusy(false)}
  }
  function accountPicker(source:boolean){
    const label=source?'حساب مبدأ':'حساب مقصد'
    const options=accounts.filter(a=>a.company===(source?access.company:!access.company)).map(a=>({id:a.id,name:a.code+' · '+a.name}))
    return <Field label={label} container="div"><SystemLookup field={source?'transfer-from':'transfer-to'} language={language} label={label}
      required value={source?from:to} onChange={source?setFrom:setTo} sourceOverride={fixedTreasuryOptions((source?'from':'to')+center,label,options)} fitResults/></Field>
  }
  const choices=useMemo(()=>fixedTreasuryOptions('deposit-centers','مرکز فروش',access.centers.map(c=>({id:c.id,name:c.code+' · '+c.name}))),[access])
  const source=useCallback((q:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<Row>>(api+'/query'+(order?'?orderId='+order.id:''),
    {method:'POST',body:JSON.stringify(q),signal}),[order])
  const grid=order?'center-deposit-lines':'center-deposit-orders'
  const cols=useMemo(()=>columns(order?lines:headers),[order])
  function back(){
    if(busy)return
    setError('')
    if(mode){start('');return}
    if(line)setLine(undefined)
    else if(request)setRequest('')
    else if(order)setOrder(undefined)
    else close()
  }
  async function save(tracking:string){
    if(busy)return
    setBusy(true);setError('')
    try{
      const path=line?'/'+line.id+(line.paidOn?'/confirm':'/report'):''
      const body=line?{paidOn,tracking,sourceAccountId:from||null}:{id:request,centerId:center,lines:rows.map(r=>({...r,amount:Number(r.amount)}))}
      if(!line&&(!center||rows.some(r=>!Number.isSafeInteger(Number(r.amount))||Number(r.amount)<=0)))throw Error('مرکز و مبلغ معتبر هر ردیف را مشخص کنید.')
      await apiRequest(api+path,{method:'POST',body:JSON.stringify(body)})
      setLine(undefined);pick('');setRequest('');setRevision(r=>r+1)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const canCreate=hasPermission('finance.create')
  return <FormDocumentDialog language={language} workspace panelClassName="invoice-directory"
    title={'واریز مراکز فروش'+(order?' · '+order.center:'')} onClose={back}>
    {mode?<form className="cr-correction" onSubmit={e=>{e.preventDefault();void submitAction(String(new FormData(e.currentTarget).get('reference')??''))}}>
      <fieldset disabled={busy}>
      {mode!=='reverse'&&<Field label="مرکز فروش" container="div"><SystemLookup field="deposit-center" label="مرکز فروش" language={language}
        value={center} onChange={pick} sourceOverride={choices} required fitResults/></Field>}
      {mode==='balance'&&due!==undefined&&<strong>مانده مرکز (ریال) <bdi dir="ltr">{due.toLocaleString('en-US',{signDisplay:'exceptZero'})}</bdi></strong>}
      {mode==='transfer'&&<>{accountPicker(true)}{accountPicker(false)}
        <Field label="مبلغ (ریال)"><GroupedNumberInput value={amount} onValueChange={setAmount} required/></Field>
        <DualCalendarInput language={language} value={paidOn} onChange={setPaidOn} disabled={busy}/>
        <Field label="شماره پیگیری"><input required name="reference" maxLength={120}/></Field></>}
      {mode==='review'&&center&&<>
        <Field label="صورتجلسه امضاشده" container="div"><SystemLookup field="center-minutes" label="صورتجلسه" language={language} required
          value={file} onChange={v=>{setFile(v);setReview(undefined)}} fitResults sourceOverride={fixedTreasuryOptions('minutes-'+center,'صورتجلسه',
          minutes.map(m=>({id:m.id,name:m.originalFileName+' · '+m.id.slice(0,8)})))}/></Field>
        {minute&&<button type="button" onClick={()=>void downloadAttachment(file,minute.originalFileName).catch(e=>setError(e.message))}>دریافت پیوست</button>}
        {review&&minute&&<>
          <strong>{JSON.parse(minute.description).reference} · {JSON.parse(minute.description).managerName||'خاتمه قرارداد'}</strong>
          {review.state.positions.map((p,i)=><div key={i}>مانده ریالی <bdi dir="ltr">{p.dueIRR}</bdi></div>)}
          {review.state.funds.map(f=><div key={f.account}>{f.account} {f.amounts.map(a=><bdi dir="ltr" key={a.currency}>{a.amount} {a.currency} </bdi>)}</div>)}
          <details><summary>موجودی، چک و واریزهای باز</summary>
            {review.state.stock.map(s=><div key={s.id}>انبار {s.warehouseId} · کالا {s.yarnItemId} · رنگ {s.yarnColorId||'—'} · {s.remainingQuantity}</div>)}
            {review.state.checks.map(c=><div key={c.id}>چک {c.id} · {c.amountIRR}</div>)}
            {review.state.pending.map(p=><div key={p.id}>واریز {p.id} · {p.amount}</div>)}
          </details>
          <label><input type="checkbox" required/> امضای صورتجلسه، تطبیق اقلام، تسویه تعهدات شخصی و تعیین تکلیف تضمین‌ها را تأیید می‌کنم.</label>
        </>}
      </>}
      {mode==='privacy'&&selected&&(selected.manager?<Field label="مرجع رضایت قراردادی یا لغو آن"><input name="reference" required maxLength={200}/></Field>:<p>فقط مدیر همان عامل مجاز است.</p>)}
      {mode==='reverse'&&<><strong>{line?.recipient} · {line?.amount} ریال</strong><Field label="دلیل برگشت یا ابطال"><input name="reference" required maxLength={300}/></Field></>}
      {mode!=='balance'&&<button type="submit" className="primary" disabled={mode==='privacy'?!selected?.manager:mode==='review'?!minute:false}>
        {mode==='transfer'?'ارسال برای تأیید طرف مقابل':mode==='review'?review?'تأیید مستقل مالی':'تطبیق اقلام':mode==='privacy'?sharing?'لغو نمایش هویت':'اجازه نمایش هویت به شرکت':line?.reversalRequestedBy?'تأیید برگشت':line?.paidOn?'درخواست برگشت':'ابطال دستور'}
      </button>}
      <button type="button" onClick={back}>بازگشت</button>
      </fieldset>
      {error&&<p role="alert">{error}</p>}
    </form>:request||line?<form className="cr-correction" onSubmit={e=>{e.preventDefault();void save(String(new FormData(e.currentTarget).get('tracking')??''))}}>
      {line?<><strong>{line.recipient} · {line.amount} ریال</strong>
        {!line.paidOn&&<>{accountPicker(true)}<DualCalendarInput language={language} value={paidOn} onChange={setPaidOn} disabled={busy}/>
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
      <button className="primary" disabled={busy} type="submit">{request?'صدور دستور':line?.paidOn?'تأیید واریز':'ثبت واریز'}</button>
      <button type="button" disabled={busy} onClick={back}>انصراف</button>
      {error&&<p role="alert">{error}</p>}
    </form>:<>
      <div className="form-document-settings-buttons">
        {!order&&access.company&&canCreate&&<button onClick={()=>{setRows([blank()]);setCenter('');setRequest(crypto.randomUUID())}}>دستور جدید</button>}
        {!order&&<button onClick={()=>start('balance')}>مانده مرکز</button>}
        {!order&&canMove&&canCreate&&<button onClick={()=>start('transfer')}>{access.company?'پرداخت به مرکز':'پرداخت به شرکت'}</button>}
        {!order&&access.company&&canApprove&&hasPermission('commerce.view')&&<button onClick={()=>start('review')}>تطبیق و تحویل</button>}
        {!order&&access.centers.some(c=>c.manager)&&<button onClick={()=>start('privacy')}>محرمانگی مشتریان</button>}
        {order&&<button onClick={back}>بازگشت به دستورها</button>}
      </div>
      <BaseFormGridBoundary key={grid} title={order?'ریز واریزها':'دستورهای واریز'} language={language} gridId={grid}
        columnPreferencesStorageKey={currentUserKey()+':'+grid} operational={{allowColumnReordering:true,protectExportSnapshot:true}}
        rows={[]} columns={cols} remoteQuery={source} remoteQueryScope={revision}
        renderCell={(r,id)=>!order&&id==='center'?<button className="invoice-number-link" onClick={()=>setOrder(r)}>{r.center}</button>:
          order&&id==='recipient'&&!r.confirmedAt&&!r.reversalRequestedBy&&(r.paidOn?access.company!==!!r.toCenter&&canApprove:!access.company&&canCreate&&canMove)?
            <button className="invoice-number-link" onClick={()=>start('',r)}>{r.recipient} · {r.paidOn?'تأیید':'ثبت واریز'}</button>:
          order&&id==='reversedAt'&&!r.reversedAt&&canApprove&&hasPermission('center.transfer')&&(r.reversalRequestedBy?access.company===!!r.toCenter:access.company!==!!r.toCenter)?
            <button className="invoice-number-link" onClick={()=>start('reverse',r)}>{r.reversalRequestedBy?'تأیید برگشت':r.paidOn?'درخواست برگشت':'ابطال'}</button>:
            cols.find(c=>c.id===id)?.value(r)?.toString()}/>
    </>}
  </FormDocumentDialog>
}
