import {useCallback,useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {ApiError,currentUserKey,hasPermission} from '../api'
import {Field,Shortcut} from '../DefinitionControls'
import type {Language} from '../i18n'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {useDocumentDialogGuard} from '../components/base-form/FormDocumentDialog'
import {PostedLines,ReceiptDirectory} from './CustomerReceiptDocuments'
import {postReceipt,readReceipt,receiptBuyers,uploadPhotos} from './CustomerReceiptApi'
import {ReceiptRow,type RowIssue} from './CustomerReceiptRows'
import {receiptText,type ReceiptLabel} from './CustomerReceiptLabels'
import {dueIso,isBankTransfer,isCheck,newDraft,newLine,persianDate,readDraft,receiptTotals,validAmount,writeDraft,
  type Draft,type Line,type Receipt,type SaleSource} from './CustomerReceiptModel'
import './CustomerReceipt.css'

export type CustomerReceiptProps={language:Language;sale?:SaleSource;onClose?:()=>void}
const permissions={colors:false,typography:false,formSize:false,tablePresentation:true}
const controlSelector='input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled)'
export default function CustomerReceiptPage(props:CustomerReceiptProps) {
  const scope=currentUserKey()+'/'+(props.sale?.id??'standalone')
  return <ReceiptWorkspace key={scope} scope={scope} {...props}/>
}
function ReceiptWorkspace({scope,language,sale,onClose}:CustomerReceiptProps & {scope:string}) {
  const t=useMemo(()=>receiptText(language),[language])
  const [draft,setDraft]=useState(()=>newDraft(sale)), live=useRef(draft)
  const [view,setView]=useState<Receipt>(),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(true)
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[issue,setIssue]=useState<RowIssue>()
  const canRead=hasPermission('finance.view')
  const canPost=canRead&&hasPermission('finance.create')&&hasPermission('finance.post')
  const canCheck=canPost&&hasPermission('checks.create')
  const [directory,setDirectory]=useState(canRead&&!canPost),[batch,setBatch]=useState('')
  const orderKey='customer-receipt:enter:'+currentUserKey()
  const [order,setOrder]=useState<'across'|'down'>(()=>localStorage.getItem(orderKey)==='down'?'down':'across')
  const [lockedOrder,setLockedOrder]=useState(()=>localStorage.getItem(orderKey)!==null)
  const holdTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),held=useRef(false)
  function cancelHold(){clearTimeout(holdTimer.current);holdTimer.current=undefined}
  function holdOrder(){
    cancelHold();held.current=false
    holdTimer.current=setTimeout(()=>{
      held.current=true
      if(lockedOrder)localStorage.removeItem(orderKey);else localStorage.setItem(orderKey,order)
      setLockedOrder(!lockedOrder)
    },2000)
  }
  useEffect(()=>cancelHold,[])
  const lock=useRef(false),revision=useRef(0),table=useRef<HTMLTableElement>(null),root=useRef<HTMLElement>(null)
  const dirtyRef=useRef(false),mounted=useRef(true)
  const totals=useMemo(()=>receiptTotals(draft),[draft])
  const editing=canPost&&!view
  const immutable=!canPost||busy||!!draft.submitting||!!draft.postedId
  const message=(e:unknown)=>e instanceof Error?(e.message==='DRAFT_CHANGED'?t('conflict'):e.message):String(e)
  function replace(next:Draft) {live.current=next;setDraft(next)}
  function markDirty(value:boolean) {dirtyRef.current=value;setDirty(value)}
  function change(patch:Partial<Draft>) {
    replace({...live.current,...patch});markDirty(true);setError('');setNotice('')
  }
  useEffect(()=>{
    let active=true;mounted.current=true
    if(!canPost){setBusy(false);return}
    readDraft(scope).then(snapshot=>{
      if(!active)return
      if(snapshot){revision.current=snapshot.revision;replace(snapshot.draft);setNotice(t('resume'))}
    }).catch(e=>{if(active)setError(message(e))}).finally(()=>{
      if(!active)return
      setBusy(false)
      requestAnimationFrame(()=>{
        if(!active)return
        const focus=document.activeElement
        if(focus && root.current?.contains(focus) &&
          focus.matches('input:not(:disabled):not([readonly]),select:not(:disabled),textarea:not(:disabled):not([readonly])'))return
        root.current?.querySelector<HTMLElement>('.system-date-segment.day:not(:disabled)')?.focus()
      })
    })
    return ()=>{active=false;mounted.current=false}
  },[scope,canPost])
  const patchLine=useCallback((id:string,value:Partial<Line>,commit=false)=>{
    const data=live.current
    const target=data.lines.find(line=>line.id===id)
    if(!target)return
    if(value.method&&!isCheck(value.method)&&isCheck(target.method)&&target.photos.length){
      if(!window.confirm(t('dirty')))return
      value={...value,photos:[]}
    }
    live.current={...data,lines:data.lines.map(line=>line.id===id?{...line,...value,autoAdded:false}:line)}
    markDirty(true);setIssue(undefined);setError('');setNotice('')
    if(commit)setDraft(live.current)
  },[t])
  const commit=useCallback(()=>setDraft(live.current),[])
  function focusCell(id:string,field:string) {
    requestAnimationFrame(()=>{
      const wrapper=table.current?.querySelector<HTMLElement>(`[data-receipt-row="${id}"] [data-receipt-cell="${field}"]`)
      const input=wrapper?.querySelector<HTMLElement>(controlSelector)
      input?.focus()
      if(input instanceof HTMLInputElement && input.type==='text')input.select()
    })
  }
  function addRows(count=1,cheques=false) {
    if(immutable || cheques&&!canCheck)return
    if(!Number.isInteger(count)||count<1||count>100){setError(t('countError'));return}
    let lines=live.current.lines
    if(cheques && lines.length===1 && lines[0].method==='Cash' && !lines[0].amount && !lines[0].description)
      lines=[]
    const added=Array.from({length:count},()=>newLine(cheques?'Check':'Cash'))
    change({lines:[...lines,...added]});setBatch('');focusCell(added[0].id,'amount')
  }
  const remove=useCallback((id:string)=>{
    const lines=live.current.lines
    const index=lines.findIndex(row=>row.id===id)
    const remaining=lines.filter(row=>row.id!==id)
    if(!remaining.length)remaining.push(newLine())
    change({lines:remaining});setIssue(undefined);focusCell(remaining[Math.min(index,remaining.length-1)].id,'amount')
  },[])
  const selectPhotos=useCallback((id:string,files:File[])=>{
    const lines=live.current.lines,row=lines.find(r=>r.id===id)
    if(!row||!files.length)return
    if(files.some(f=>!['image/png','image/jpeg'].includes(f.type)||!f.size||f.size>25_000_000)){setError(t('fileError'));return}
    const photos=lines.flatMap(line=>line.photos.map(photo=>photo.file))
    for(const file of files){
      if(photos.some(p=>p.name===file.name&&p.size===file.size&&p.lastModified===file.lastModified)){setError(t('duplicatePhoto'));return}
      photos.push(file)
    }
    patchLine(id,{photos:[...row.photos,...files.map(file=>({key:crypto.randomUUID(),file}))]},true)
  },[patchLine,t])
  function checkRow(row:Line,field?:string):RowIssue|undefined {
    const test=(key:string,invalid:boolean,reason:ReceiptLabel='missing'):RowIssue|undefined=>
      (!field||field===key)&&invalid ? {id:row.id,field:key,message:t(reason)} : undefined
    let failure=test('amount',!validAmount(row.amount),'invalidAmount')
    if(!failure&&row.method==='ThirdPartyBankTransfer')failure=test('depositRecipient',!row.depositRecipientId||row.depositRecipientId===live.current.customerId)
    if(!failure&&isBankTransfer(row.method))failure=test('destination',!row.cashOrBankAccount.trim())
    if(!failure&&isCheck(row.method)){
      const number=ungroupNumber(row.checkNumber).toLowerCase(),sayad=ungroupNumber(row.sayadNumber).toLowerCase()
      failure=test('checkNumber',!number) || test('checkNumber',live.current.lines.some(other=>
        other.id!==row.id&&isCheck(other.method)&&ungroupNumber(other.checkNumber).toLowerCase()===number),'duplicate')
        || test('sayadNumber',!!sayad&&live.current.lines.some(other=>other.id!==row.id&&isCheck(other.method)&&
          ungroupNumber(other.sayadNumber).toLowerCase()===sayad),'duplicate')
        || test('dueDate',!dueIso(row.due),'invalidDate') || test('bank',!row.bankName.trim())
        || test('drawerNationalCode',row.method==='ThirdPartyCheck'&&Boolean(row.drawerNationalCode)&&!/^\d{10}$/.test(ungroupNumber(row.drawerNationalCode??'')),'invalidDrawerNationalCode')
        || test('owner',row.method==='ThirdPartyCheck'&&!row.ownerName.trim())
    }
    return failure
  }
  function reject(issue:RowIssue) {setIssue(issue);focusCell(issue.id,issue.field)}
  function navigate(e:KeyboardEvent<HTMLTableElement>) {
    const el=e.target as HTMLElement
    const tr=el.closest<HTMLTableRowElement>('tr[data-receipt-row]'),field=el.closest<HTMLElement>('[data-receipt-cell]')?.dataset.receiptCell
    if(!tr||!field||el.matches('button,[type=file]')||e.defaultPrevented||e.nativeEvent.isComposing)return
    const enter=e.key==='Enter',arrow=['ArrowLeft','ArrowRight'].includes(e.key)
    if(!enter&&!arrow || e.altKey||e.ctrlKey||e.metaKey)return
    const row=live.current.lines.find(r=>r.id===tr.dataset.receiptRow)
    if(!row)return
    e.preventDefault();e.stopPropagation()
    const failure=enter&&checkRow(row,field)
    if(failure){reject(failure);return}
    commit()
    const step=enter?(e.shiftKey?-1:1):(e.key===(language==='fa'?'ArrowLeft':'ArrowRight')?1:-1)
    const inputs=[...e.currentTarget.querySelectorAll<HTMLElement>('tr[data-receipt-row]')].flatMap(record=>{
      const controls=[...record.querySelectorAll<HTMLElement>(`[data-receipt-cell] :is(${controlSelector}):not([type=file])`)]
      const bank=record.querySelector<HTMLElement>('[data-receipt-cell=bank] input')
      return bank?[controls[0],bank,...controls.slice(1).filter(control=>control!==bank)]:controls
    })
    const next=enter&&order==='down'?inputs.filter(i=>i.closest<HTMLElement>('[data-receipt-cell]')?.dataset.receiptCell===field):inputs
    const target=next[next.indexOf(el)+step]
    if(target){target.focus();return}
    if(step>0&&enter){
      const fresh={...newLine(row.method),autoAdded:true}
      change({lines:[...live.current.lines,fresh]});focusCell(fresh.id,order==='down'?field:'amount')
    }
  }
  async function persist(data:Draft|null) {revision.current=await writeDraft(scope,revision.current,data)}
  async function saveDraft(close=false) {
    if(lock.current||view||!canPost)return
    lock.current=true;setBusy(true);setError('')
    try {await persist(live.current);markDirty(false);setNotice(t('draftSaved'));if(close)onClose?.()}
    catch(e){setError(message(e))}
    finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  useDocumentDialogGuard({dirty:dirty||busy&&lock.current,onSave:()=>{void saveDraft(true);return false}})
  function close() {
    if(lock.current)return
    if(!dirtyRef.current||window.confirm(t('dirty')))onClose?.()
  }
  async function submit() {
    if(lock.current||view||busy||!canPost)return
    let data=live.current
    if(!data.customerId||!data.documentDate){setError(t('missing'));root.current?.querySelector<HTMLElement>(
      data.documentDate?'[data-receipt-buyer] input':'.system-date-segment.day:not(:disabled)')?.focus();return}
    if(data.lines.at(-1)?.autoAdded)data={...data,lines:data.lines.slice(0,-1)}
    if(!data.lines.length){setError(t('firstLine'));return}
    if(!canCheck&&data.lines.some(row=>isCheck(row.method))){setError(t('checkPermission'));return}
    for(const row of data.lines){const invalid=checkRow(row);if(invalid){reject(invalid);return}}
    if(receiptTotals(data).total>=10n**18n){setError(t('tooLarge'));return}
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{
      // Persist the exact request and pending photos before the first network write.
      if(!data.submitting){data={...data,submitting:true};await persist(data);replace(data);markDirty(false)}
      const result=data.postedId?await readReceipt(data.postedId):await postReceipt(data)
      if(!data.postedId){data={...data,postedId:result.id};replace(data);await persist(data)}
      await uploadPhotos(data,result)
      await persist(null)
      if(mounted.current){setView(result);markDirty(false);setNotice(t('posted'))}
    }catch(e){
      // A validation rejection can be corrected. A lost response must retry the frozen request.
      if(!data.postedId && e instanceof ApiError && [400,403,409,422].includes(e.status)){
        data={...data,submitting:false};replace(data)
        try {await persist(data)}catch(storageError){setError(message(storageError));return}
      }
      if(e instanceof ApiError&&e.details?.code==='DUPLICATE_CHECK'){
        const row=data.lines[Number(e.details.lineNumber)-1]
        if(row)reject({id:row.id,field:'checkNumber',message:message(e)})
      }
      setError(message(e))
    }finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  async function openReceipt(id:string) {
    if(lock.current||!view&&live.current.submitting)return
    lock.current=true;setBusy(true);setError('')
    try {
      if(dirtyRef.current){await persist(live.current);markDirty(false)}
      const result=await readReceipt(id)
      if(sale&&result.saleId!==sale.id)throw Error(t('missing'))
      setView(result);setDirectory(false);setNotice('')
    }catch(e){setError(message(e));setDirectory(false)}
    finally{lock.current=false;setBusy(false)}
  }
  function newEntry() {
    // Opening history leaves any saved working draft available.
    setView(undefined);setIssue(undefined);setError('');setNotice('')
    if(live.current.postedId||!revision.current)replace(newDraft(sale))
    requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('.system-date-segment.day:not(:disabled)')?.focus())
  }
  const format=(n:bigint|number)=>n.toLocaleString(language)
  const maturity=(value:{iso:string;days:number}|null)=>value
    ? persianDate(value.iso)+' · '+value.days.toLocaleString(language,{maximumFractionDigits:2})+' '+t('days') : '—'
  const checks=view?BigInt(view.checkIRRExact??view.checkIRR):totals.checks
  const own=view ? view.lines.filter(row=>row.method==='Check').reduce((n,r)=>n+BigInt(r.amountIRRExact??r.amountIRR),0n)
    : draft.lines.filter(row=>row.method==='Check'&&validAmount(row.amount)).reduce((n,r)=>n+BigInt(r.amount),0n)
  const checksDue=view?(view.checkWeightedDate?{iso:view.checkWeightedDate,days:view.checkWeightedDays??0}:null):totals.checksDue
  const allDue=view?(view.weightedDate?{iso:view.weightedDate,days:view.weightedDays??0}:null):totals.allDue
  const thirdPartyBank=view?BigInt(view.thirdPartyBankIRRExact??view.thirdPartyBankIRR??0):totals.thirdPartyBank
  const bank=view?BigInt(view.bankIRRExact??view.bankIRR):totals.bank
  const breakdown:[ReceiptLabel,string][]=[
    ['Cash',format(view?BigInt(view.cashIRRExact??view.cashIRR):totals.cash)],
    ['BankTransfer',format(bank-thirdPartyBank)],
    ...(thirdPartyBank ? [['ThirdPartyBankTransfer',format(thirdPartyBank)] as [ReceiptLabel,string]] : []),
    ['Check',format(own)],['ThirdPartyCheck',format(checks-own)],['checksDue',maturity(checksDue)],['allDue',maturity(allDue)]]
  return <OperationalFormFrame nativeLayout formId="customer-receipt" language={language} title={t('title')} permissions={permissions}>{controls=>
    <section className="customer-receipt" data-customer-receipt="" data-form-scope="" data-record-mode={editing?'entry':'view'}
      data-entry-focus-key="customer-receipt" ref={root} dir={language==='fa'?'rtl':'ltr'} onKeyDown={e=>{
        if(e.defaultPrevented||!root.current?.contains(e.target as Node)||directory)return
        if(e.key==='F3'&&editing){e.preventDefault();e.stopPropagation();if(!e.repeat)void submit()}
        if(e.key==='Escape'&&onClose){e.preventDefault();e.stopPropagation();close()}
      }}>
      <header className="cr-title"><strong>{t('title')}</strong>{controls.actions}{controls.tools}</header>
      <div className="cr-header" data-entry-grid="">
        <div className="cr-date" data-field-id="receipt-date" data-focus-order="1" data-enter-target={sale?'receipt-description':'receipt-customer'}>
          <DualCalendarInput value={view?.documentDate??draft.documentDate} language={language}
            disabled={!!view||immutable} onChange={documentDate=>change({documentDate})}/>
        </div>
        <Field label={t('number')}><input readOnly value={view?.documentNumber??''}/></Field>
        <div data-receipt-buyer="" data-field-id="receipt-customer" data-focus-order="2"><Field label={t('buyer')} container="div"><SystemLookup field="receipt-customer" label={t('buyer')}
          language={language} sourceOverride={receiptBuyers} value={view?.customerId??draft.customerId} disabled={!!sale||!!view||immutable}
          displayItem={view?{id:view.customerId,name:view.customerName,code:''}:undefined}
          onChange={customerId=>change({customerId})} onSelected={()=>root.current?.querySelector<HTMLElement>('[data-field="receipt-description"]')?.focus()}/></Field></div>
        {(sale||view?.saleNumber)&&<Field label={t('sale')}><input readOnly value={view?.saleNumber??sale?.saleNumber??''}/></Field>}
        <Field label={t('description')}><input data-field="receipt-description" data-focus-order="3" value={view?.description??draft.description} maxLength={2000} disabled={!!view||immutable}
          onChange={e=>change({description:e.target.value})} onKeyDown={e=>{
            if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(canCheck)root.current?.querySelector<HTMLElement>('[data-receipt-batch] input')?.focus();else focusCell(draft.lines[0].id,'kind')}
          }}/></Field>
      </div>
      <div className="cr-toolbar"><strong>{t('total')} <bdi>{format(view?BigInt(view.totalIRRExact??view.totalIRR):totals.total)}</bdi></strong>
        <span>{t('count')} <b>{view?.checkCount??totals.count}</b></span>
        {editing&&<><label data-receipt-batch="">{t('count')} <GroupedNumberInput min={1} max={100} step={1} value={batch}
          onValueChange={setBatch} disabled={immutable||!canCheck} aria-label={t('count')} onKeyDown={e=>{
            if(e.key==='Enter'){e.preventDefault();if(batch)addRows(Number(batch),true);else focusCell(draft.lines[0].id,'kind')}
          }}/></label>
          <button type="button" disabled={immutable||!canCheck||!batch} onClick={()=>addRows(Number(batch),true)}>{t('newChecks')}</button>
          <button type="button" disabled={immutable} onClick={()=>addRows()}>{t('add')}</button>
          <button type="button" disabled={immutable} aria-label={t('order')} aria-pressed={order==='down'}
            title={t('lock')+' (2 s)'} onPointerDown={holdOrder} onPointerUp={cancelHold} onPointerCancel={cancelHold}
            onBlur={cancelHold} onKeyDown={e=>{
              if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)holdOrder()}
            }} onKeyUp={e=>{
              if(e.key===' '||e.key==='Enter'){e.preventDefault();cancelHold();e.currentTarget.click()}
            }} onClick={()=>{
              if(!held.current&&!lockedOrder)setOrder(order==='across'?'down':'across');held.current=false
            }}>{t('order')} {t(order)} {lockedOrder&&t('locked')}</button></>}
      </div>
      <div className="cr-grid">{view?<PostedLines receipt={view} language={language} t={t}/>:editing&&<table aria-label={t('lines')} ref={table} onKeyDown={navigate}>
        <thead><tr>{['#',t('kind'),t('amount'),t('description'),t('photo'),''].map((value,i)=><th key={i} scope="col">{value}</th>)}</tr></thead>
        <tbody>{draft.lines.map((row,index)=><ReceiptRow key={row.id} row={row} index={index} language={language} t={t} issue={issue?.id===row.id?issue:undefined}
          disabled={immutable} allowChecks={canCheck} customerId={draft.customerId} patch={patchLine} commit={commit} selectPhotos={selectPhotos} remove={remove}/>)}</tbody>
      </table>}</div>
      <dl className="cr-breakdown">{breakdown.map(([label,value])=><div key={label} data-receipt-total={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>
      <div className="cr-status" aria-live="polite">{error&&<span role="alert">{error}</span>}
        {notice&&<span>{notice}</span>}{!view&&draft.submitting&&<span>{t(draft.postedId?'remaining':'pending')}</span>}
        <span>{t('baseDate')} <bdi>{persianDate(view?.baseDate??sale?.saleDate??draft.documentDate)}</bdi></span></div>
      <footer className="shortcut-bar laboratory-footer">{view?canPost&&<Shortcut code="" label={t(revision.current?'resume':'new')} onClick={newEntry}/>:editing&&<>
        <Shortcut primary code="F3" runtimeAction="save" label={t(draft.submitting?'retry':'save')} disabled={busy} onClick={()=>void submit()}/>
        <Shortcut code="" label={t('draft')} disabled={immutable} onClick={()=>void saveDraft()}/></>}
        <Shortcut code="" label={t('list')} disabled={!canRead||busy||!view&&!!draft.submitting} onClick={()=>setDirectory(true)}/>
        {onClose&&<Shortcut code="Esc" label={t('exit')} disabled={busy} onClick={close}/>}
      </footer>
      {directory&&<ReceiptDirectory language={language} t={t} saleId={sale?.id} close={()=>setDirectory(false)} open={id=>void openReceipt(id)}/>}
    </section>}</OperationalFormFrame>
}
