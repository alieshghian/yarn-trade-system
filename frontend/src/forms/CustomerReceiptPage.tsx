import {TreasuryAccountLookup} from './TreasuryAccountLookup'
import { SystemDocumentNumber } from '../components/base-form/SystemDocumentNumber'
import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {ApiError,apiRequest,currentUserKey,hasPermission} from '../api'
import {Field,Shortcut} from '../DefinitionControls'
import type {Language} from '../i18n'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {LookupItem} from '../components/base-form/systemLookupSources'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {FormDocumentDialog,useDocumentDialogGuard} from '../components/base-form/FormDocumentDialog'
import {PostedLines,ReceiptCorrectionDialog,ReceiptList} from './CustomerReceiptDocuments'
import {changePostedReceipt,postReceipt,readReceipt,receiptBuyers,uploadPhotos} from './CustomerReceiptApi'
import type {RowIssue} from './CustomerReceiptRows'
import {ReceiptLinesDialog,ReceiptPosition} from './ReceiptLinesDialog'
import {receiptText,type ReceiptLabel} from './CustomerReceiptLabels'
import {dueIso,isBankTransfer,isCheck,newDraft,newLine,readDraft,receiptTotals,receiptSection,receiptLineStarted,validAmount,validReceiptBankName,writeDraft,
  type Draft,type Line,type Receipt,type SaleSource,type ReceiptSection,type ReceiptSectionDraft} from './CustomerReceiptModel'
import './CustomerReceipt.css'

export type CustomerReceiptProps={
  language:Language;sale?:SaleSource;onClose?:()=>void
  registerCloseGuard?:(guard:(()=>Promise<boolean>)|null)=>void
}
const permissions={colors:false,typography:false,formSize:false,tablePresentation:true}
const sections=['bank','own','third'] as const
const labels={bank:'BankTransfer',own:'Check',third:'ThirdPartyCheck'} as const
const sumAmount=(rows:Line[])=>rows.reduce((sum,row)=>validAmount(row.amount)?sum+BigInt(row.amount):sum,0n)
export default function CustomerReceiptPage(props:CustomerReceiptProps) {
  const [choices,setChoices]=useState<{id:string;name:string}[]>()
  const [selected,select]=useState('')
  useEffect(()=>{
    if(props.sale)return
    const controller=new AbortController()
    apiRequest<{company:boolean;centers:{id:string;name:string}[]}>('/api/finance/center-deposits/centers',{signal:controller.signal})
      .then(r=>{if(!controller.signal.aborted)setChoices(r?.company?[]:r?.centers??[])})
      .catch(()=>{if(!controller.signal.aborted)setChoices([])})
    return ()=>controller.abort()
  },[props.sale])
  if(!props.sale&&!choices)return null
  if(!props.sale&&!selected&&choices&&choices.length>1)return <div className="panel">
    {choices.map(c=><button type="button" key={c.id} onClick={()=>select(c.id)}>{c.name}</button>)}</div>
  const centerId=props.sale?.salesCenterId||selected||choices?.[0]?.id
  const scope=currentUserKey()+'/'+(props.sale?.id??'standalone')+(centerId?'/'+centerId:'')
  return <ReceiptWorkspace key={scope} scope={scope} centerId={centerId} {...props}/>
}
function ReceiptWorkspace({scope,centerId,language,sale,onClose,registerCloseGuard}:CustomerReceiptProps & {scope:string;centerId?:string}) {
  const t=useMemo(()=>receiptText(language),[language])
  const [draft,setDraft]=useState(()=>newDraft(sale)), live=useRef(draft)
  const [entryOpen,setEntryOpen]=useState(false)
  const [decision,setDecision]=useState<'cancel'|'close'>()
  const [postedAction,setPostedAction]=useState<'correct'|'reverse'>()
  const closeDecision=useRef<((close:boolean)=>void)|null>(null)
  const [view,setView]=useState<Receipt>(),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(true)
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  const canRead=hasPermission('finance.view')
  const canPost=canRead&&hasPermission('finance.create')&&hasPermission('finance.post')
  const canCheck=canPost&&hasPermission('checks.create')
  const canChangePosted=canRead&&hasPermission('finance.edit')&&hasPermission('finance.post')
  const mutablePosted=canChangePosted&&!!view?.rowVersion&&view.status!=='Reversed'
  const [showPostedLines,setShowPostedLines]=useState(false)
  const [receiptListRevision,setReceiptListRevision]=useState(0)
  const [details,setDetails]=useState<{section:ReceiptSection;initial:ReceiptSectionDraft}>()
  const [amounts,setAmounts]=useState<Partial<Record<ReceiptSection,string>>>({})
  const [buyer,setBuyer]=useState<LookupItem>()
  const [nextNumber,setNextNumber]=useState('')
  const [balance,setBalance]=useState<string>()
  const [loadingBalance,setLoadingBalance]=useState(false)
  const lock=useRef(false),revision=useRef(0),root=useRef<HTMLElement>(null)
  const dirtyRef=useRef(false),mounted=useRef(true)
  const totals=useMemo(()=>receiptTotals(draft),[draft])
  const shownCustomer=view?.customerId??draft.customerId
  const buyerName=view?.customerName??(buyer?.id===shownCustomer?buyer.name:'')
  const buyerDisplay=buyer?.id===shownCustomer?buyer:view?{id:view.customerId,name:view.customerName,code:''}:undefined
  const shownDate=view?.documentDate??draft.documentDate
  useEffect(()=>{
    setBalance(undefined);setLoadingBalance(false)
    if(!canRead||!shownCustomer||!shownDate)return
    const request=new AbortController()
    setLoadingBalance(true)
    void apiRequest<{balanceIRR:string}>('/api/finance/customer-receipts/customer-position?'+
      new URLSearchParams({customerId:shownCustomer,documentDate:shownDate,...(centerId?{centerId}:{})}),{signal:request.signal,cache:'no-store'})
      .then(result=>{if(!request.signal.aborted)setBalance(result.balanceIRR)})
      .catch(()=>{}).finally(()=>{if(!request.signal.aborted)setLoadingBalance(false)})
    return ()=>request.abort()
  },[canRead,shownCustomer,shownDate,view?.id,view?.rowVersion])
  useEffect(()=>{
    if(!shownCustomer)return
    const request=new AbortController()
    void receiptBuyers.byId(shownCustomer,request.signal).then(person=>{if(!request.signal.aborted)setBuyer(person)}).catch(()=>{})
    return ()=>request.abort()
  },[shownCustomer])
  useEffect(()=>{
    if(!canPost||!entryOpen||view||draft.postedId)return
    const request=new AbortController()
    void apiRequest<{number:string}>('/api/finance/customer-receipts/next-number',{signal:request.signal,cache:'no-store'})
      .then(result=>{if(!request.signal.aborted)setNextNumber(result.number)})
      .catch(()=>{if(!request.signal.aborted)setNextNumber('')})
    return ()=>request.abort()
  },[canPost,entryOpen,view,draft.postedId])
  const editing=canPost&&entryOpen&&!view
  const immutable=!editing||busy||!!draft.submitting||!!draft.postedId
  const message=(e:unknown)=>e instanceof Error?(e.message==='DRAFT_CHANGED'?t('conflict'):e.message):String(e)
  function replace(next:Draft) {live.current=next;setDraft(next)}
  function markDirty(value:boolean) {dirtyRef.current=value;setDirty(value)}
  function change(patch:Partial<Draft>) {
    replace({...live.current,...patch});markDirty(true);setError('');setNotice('')
  }
  function latestReceipt(signal?:AbortSignal) {
    const filter=sale?.id?'?saleId='+encodeURIComponent(sale.id):centerId?'?centerId='+centerId:''
    return apiRequest<Receipt|null|undefined>('/api/finance/customer-receipts/latest'+filter,{signal,cache:'no-store'})
  }
  useEffect(()=>{
    let active=true;mounted.current=true
    const request=new AbortController()
    void Promise.allSettled([canPost?readDraft(scope):undefined,canRead?latestReceipt(request.signal):undefined])
      .then(([stored,latest])=>{
        if(!active)return
        const snapshot=stored.status==='fulfilled'?stored.value:undefined
        const saved=latest.status==='fulfilled'?latest.value:undefined
        if(snapshot){
          revision.current=snapshot.revision;replace(snapshot.draft)
          setAmounts(snapshot.draft.inputAmounts??{})
        }
        if(snapshot?.draft.submitting)setEntryOpen(true)
        else if(saved)setView(saved)
        const failure=stored.status==='rejected'?stored:latest.status==='rejected'?latest:undefined
        if(failure)setError(message(failure.reason))
      }).finally(()=>{
        if(!active)return
        setBusy(false)
        requestAnimationFrame(()=>{
          if(!active)return
          const focus=document.activeElement
          if(focus && root.current?.contains(focus) &&
            focus.matches('input:not(:disabled):not([readonly]),select:not(:disabled),textarea:not(:disabled):not([readonly])'))return
          if(!root.current?.getClientRects().length)return
          const target=root.current.querySelector<HTMLElement>('.system-date-segment.day:not(:disabled)')??root.current.querySelector<HTMLElement>('.cr-title[tabindex]')
          target?.focus({preventScroll:true})
        })
      })
    return ()=>{active=false;mounted.current=false;request.abort();closeDecision.current?.(false)}
  },[scope,canPost,canRead])
  function focusAmount(kind:'cash'|ReceiptSection) {
    requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('[data-receipt-amount="'+kind+'"]')?.focus({preventScroll:true}))
  }
  function nextAmount(kind:'cash'|ReceiptSection) {
    const next=kind==='cash'?'bank':kind==='bank'&&canCheck?'own':kind==='own'?'third':undefined
    if(next)focusAmount(next)
    else if(!live.current.lines.some(row=>validAmount(row.amount))){
      setError(t('firstAmount'))
      focusAmount('cash')
    }else root.current?.querySelector<HTMLElement>('[data-runtime-action=save]')?.focus()
  }
  function changeCash(amount:string) {
    const current=live.current.lines
    const first=current.find(row=>row.method==='Cash')??newLine()
    change({lines:[...(amount?[{...first,amount}]:[]),...current.filter(row=>row.method!=='Cash')]})
  }
  function openDetails(section:ReceiptSection,target?:string) {
    if(immutable||section!=='bank'&&!canCheck)return
    if(!live.current.customerId){setError('ابتدا پرداخت‌کننده را انتخاب کنید.');root.current?.querySelector<HTMLElement>('[data-receipt-buyer=code] [data-field="receipt-customer-code"]')?.focus();return}
    if(target&&!validAmount(target)){setError(t('invalidAmount'));focusAmount(section);return}
    const saved=live.current.sections?.[section]
    const rows=saved?.rows??live.current.lines.filter(row=>receiptSection(row.method)===section)
    setDetails({section,initial:{rows,target:target??saved?.target??''}})
  }
  function confirmSection(section:ReceiptSection,rows:Line[]) {
    const saved={...live.current.sections};delete saved[section]
    change({lines:[...live.current.lines.filter(row=>receiptSection(row.method)!==section),...rows],sections:saved})
    setAmounts(previous=>{const updated={...previous};delete updated[section];return updated})
    setDetails(undefined);nextAmount(section)
  }
  function pauseSection(section:ReceiptSection,data:ReceiptSectionDraft) {
    change({sections:{...live.current.sections,[section]:data}})
    setDetails(undefined);focusAmount(section);void saveDraft()
  }
  function checkRow(row:Line,rows:Line[],field?:string):RowIssue|undefined {
    const test=(key:string,invalid:boolean,reason:ReceiptLabel='missing'):RowIssue|undefined=>
      (!field||field===key)&&invalid ? {id:row.id,field:key,message:t(reason)} : undefined
    let failure=test('amount',!validAmount(row.amount),'invalidAmount')
    if(!failure&&row.method==='ThirdPartyBankTransfer')failure=test('depositRecipient',(!row.depositRecipientId&&!row.externalDepositRecipientName?.trim())||row.depositRecipientId===live.current.customerId)
    if(!failure&&isBankTransfer(row.method))failure=test('destination',row.method==='BankTransfer'?!row.treasuryAccountId:!row.cashOrBankAccount.trim())
    if(!failure&&details&&isBankTransfer(row.method))failure=test('photo',!row.photos.length)
    if(!failure&&isBankTransfer(row.method))failure=test('bankName',Boolean(details||row.bankName.trim())&&!validReceiptBankName(row.bankName),'invalidBankName')
    if(!failure&&details&&isBankTransfer(row.method))failure=test('trackingNumber',!row.trackingNumber?.trim())
    if(!failure&&isCheck(row.method)){
      const number=ungroupNumber(row.checkNumber).toLowerCase(),sayad=ungroupNumber(row.sayadNumber).toLowerCase()
      failure=test('checkNumber',!number) || test('checkNumber',rows.some(other=>
        other.id!==row.id&&isCheck(other.method)&&ungroupNumber(other.checkNumber).toLowerCase()===number),'duplicate')
        || test('sayadNumber',!!sayad&&rows.some(other=>other.id!==row.id&&isCheck(other.method)&&
          ungroupNumber(other.sayadNumber).toLowerCase()===sayad),'duplicate')
        || test('dueDate',!dueIso(row.due),'invalidDate') || test('bank',!validReceiptBankName(row.bankName),'invalidBankName')
        || test('drawerNationalCode',row.method==='ThirdPartyCheck'&&Boolean(row.drawerNationalCode)&&!/^\d{10}$/.test(ungroupNumber(row.drawerNationalCode??'')),'invalidDrawerNationalCode')
        || test('owner',row.method==='ThirdPartyCheck'&&!row.ownerName.trim())
    }
    return failure
  }
  async function persist(data:Draft|null) {revision.current=await writeDraft(scope,revision.current,data)}
  async function saveDraft(close=false) {
    if(lock.current||view||!canPost)return
    lock.current=true;setBusy(true);setError('')
    try {
      const current={...live.current,inputAmounts:amounts}
      await persist(current);replace(current);markDirty(false);setNotice(t('draftSaved'))
      if(close)onClose?.()
    }
    catch(e){setError(message(e))}
    finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  useDocumentDialogGuard({dirty:dirty||busy&&lock.current,onSave:()=>{void saveDraft(true);return false}})
  useEffect(()=>{
    if(!registerCloseGuard)return
    registerCloseGuard(async ()=>{
      if(busy||lock.current||closeDecision.current)return false
      if(!dirtyRef.current)return true
      return new Promise<boolean>(resolve=>{closeDecision.current=resolve;setDecision('close')})
    })
    return ()=>registerCloseGuard(null)
  },[busy,registerCloseGuard])
  function resolveClose(confirmed:boolean) {
    const handler=closeDecision.current
    closeDecision.current=null
    handler?.(confirmed)
  }
  async function finishEntry(action:'keep'|'discard'|'unchanged') {
    if(busy||lock.current)return
    const closing=decision==='close'
    lock.current=true;setBusy(true);setError('')
    try{
      const last=closing?null:await latestReceipt()
      if(action==='keep'){
        const current={...live.current,inputAmounts:amounts}
        await persist(current);replace(current)
      }else if(action==='discard'){
        if(revision.current)await persist(null)
        replace(newDraft(sale))
      }
      markDirty(false);setDecision(undefined)
      if(closing){resolveClose(true);return}
      setView(last??undefined);setEntryOpen(false);setAmounts({})
      setNotice(action==='keep'?t('draftSaved'):'')
    }catch(error){
      setError(message(error));setDecision(undefined)
      if(closing)resolveClose(false)
    }finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  function cancelEntry() {
    if(!editing||busy||live.current.submitting)return
    if(dirtyRef.current||revision.current)setDecision('cancel')
    else void finishEntry('unchanged')
  }
  async function submit() {
    if(lock.current||view||busy||!editing)return
    let data=live.current
    if(!data.customerId||!data.documentDate){setError(t('missing'));root.current?.querySelector<HTMLElement>(
      data.documentDate?'[data-receipt-buyer=code] [data-field="receipt-customer-code"]':'.system-date-segment.day:not(:disabled)')?.focus();return}
    if(!data.submitting){
      const unfinished=sections.find(section=> data.sections?.[section] ||
        amounts[section] && (!validAmount(amounts[section]!) || BigInt(amounts[section]!)!==sumAmount(data.lines.filter(row=>receiptSection(row.method)===section))))
      if(unfinished){openDetails(unfinished,amounts[unfinished]);return}
      data={...data,lines:data.lines.filter(row=>{
        const method=receiptSection(row.method)
        return receiptLineStarted(row)&&(method==='cash'||amounts[method]!=='')
      })}
    }
    if(!data.lines.length){setError(t('firstAmount'));focusAmount('cash');return}
    if(!canCheck&&data.lines.some(row=>isCheck(row.method))){setError(t('checkPermission'));return}
    for(const row of data.lines){const invalid=checkRow(row,data.lines);if(invalid){setError(invalid.message);const group=receiptSection(row.method);if(group==='cash')focusAmount(group);else openDetails(group);return}}
    if(receiptTotals(data).total>=10n**18n){setError(t('tooLarge'));return}
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{
      // Persist the exact request and pending photos before the first network write.
      if(!data.submitting){data={...data,submitting:true};await persist(data);replace(data);markDirty(false)}
      const result=data.postedId?await readReceipt(data.postedId):await postReceipt(data,centerId)
      if(!data.postedId){data={...data,postedId:result.id};replace(data);await persist(data)}
      await uploadPhotos(data,result)
      await persist(null)
      if(mounted.current){replace(newDraft(sale));setAmounts({});setView(result);setEntryOpen(false);setReceiptListRevision(current=>current+1);markDirty(false);setNotice(t('posted'))}
    }catch(e){
      // A validation rejection can be corrected. A lost response must retry the frozen request.
      if(!data.postedId && e instanceof ApiError && [400,403,409,422].includes(e.status)){
        data={...data,submitting:false};replace(data)
        try {await persist(data)}catch(storageError){setError(message(storageError));return}
      }
      if(e instanceof ApiError&&e.details?.code==='DUPLICATE_CHECK'){
        const row=data.lines[Number(e.details.lineNumber)-1]
        if(row&&isCheck(row.method))focusAmount(row.method==='Check'?'own':'third')
      }
      setError(message(e))
    }finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  async function openReceipt(id:string) {
    if(lock.current||(!view&&live.current.submitting)||view?.id===id)return
    lock.current=true;setBusy(true);setError('')
    try {
      if(dirtyRef.current){
        const current={...live.current,inputAmounts:amounts}
        await persist(current);replace(current);markDirty(false)
      }
      const result=await readReceipt(id)
      if(sale&&result.saleId!==sale.id)throw Error(t('missing'))
      setView(result);setEntryOpen(false);setNotice('')
    }catch(e){setError(message(e))}
    finally{lock.current=false;setBusy(false)}
  }
  function resumeDraft() {
    // Opening history leaves any saved working draft available.
    setView(undefined);setEntryOpen(true);setNextNumber('');setError('');setNotice('')
    if(live.current.postedId||!revision.current){replace(newDraft(sale));setAmounts({})}
    else setAmounts(live.current.inputAmounts??{})
    requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('.system-date-segment.day:not(:disabled)')?.focus())
  }
  async function startEntry(source?:'latest'|'selected') {
    if(!canPost||lock.current||busy||live.current.submitting)return
    if((dirtyRef.current||revision.current)&&!window.confirm(t('replaceDraft')))return
    lock.current=true;setBusy(true);setError('')
    try {
      const template=source==='latest'?await latestReceipt():source==='selected'?view:undefined
      if(source&&!template){setNotice(t('noRows'));return}
      const initial=newDraft(sale)
      const targets:Partial<Record<ReceiptSection,string>>={}
      if(template) {
        initial.customerId=template.customerId
        const copiedCash=template.lines.filter(line=>line.method==='Cash').reduce((sum,line)=>sum+BigInt(line.amountIRRExact??line.amountIRR),0n)
        if(copiedCash)initial.lines[0].amount=copiedCash.toString()
        for(const section of sections){
          const amount=template.lines.filter(line=>receiptSection(line.method)===section).reduce((sum,line)=>sum+BigInt(line.amountIRRExact??line.amountIRR),0n)
          if(amount)targets[section]=amount.toString()
        }
      }
      if(revision.current)await persist(null)
      replace(initial);setAmounts(targets);markDirty(!!template)
      setView(undefined);setEntryOpen(true);setNextNumber('');setNotice('')
      requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('.system-date-segment.day:not(:disabled)')?.focus())
    }catch(e){setError(message(e))}
    finally{lock.current=false;if(mounted.current)setBusy(false)}
  }

  function editReceipt() {
    if(mutablePosted){setPostedAction('correct');return}
    if(revision.current&&!editing)resumeDraft()
  }

  function removeReceipt() {
    if(!editing&&mutablePosted){setPostedAction('reverse');return}
    if((dirtyRef.current||revision.current)&&window.confirm(t('deleteDraftQuestion')))void finishEntry('discard')
  }

  async function savePostedChange(reason:string,correction?:{documentDate:string;lines:{id:string;amountIRR:string}[]}) {
    if(!view||!mutablePosted||busy||lock.current)return
    lock.current=true;setBusy(true)
    try {
      const changed=await changePostedReceipt(view,reason,correction)
      setView(changed);setPostedAction(undefined);setReceiptListRevision(current=>current+1)
      setNotice(t(correction?'corrected':'reversed'))
    } finally {lock.current=false;if(mounted.current)setBusy(false)}
  }

  useEffect(()=>{
    const keys:Record<string,string>={' ':'new',Spacebar:'new',F2:'copy-last',F4:'copy-selected',Insert:'edit',Delete:'delete'}
    const activate=(event:globalThis.KeyboardEvent)=>{
      const section=root.current
      if(!section?.getClientRects().length||section.closest('[aria-hidden=true]')||event.defaultPrevented||
        event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||
        details||showPostedLines||decision||postedAction||
        document.querySelector('dialog[open], [aria-modal=true]'))return
      const action=keys[event.key]??(event.code==='Space'?'new':'')
      if(!action)return
      const target=event.target
      if((action==='new'||action==='delete'||action==='edit')&&target instanceof Element&&
        target.closest('input:not([readonly],[disabled]),textarea:not([readonly],[disabled]),select:not([disabled]),[contenteditable=true]'))return
      const button=section.querySelector<HTMLButtonElement>('[data-runtime-action="'+action+'"]:not(:disabled)')
      if(!button)return
      event.preventDefault();event.stopImmediatePropagation();button.click()
    }
    window.addEventListener('keydown',activate,true)
    return ()=>window.removeEventListener('keydown',activate,true)
  })

  const sectionRows=(section:ReceiptSection)=>draft.lines.filter(row=>receiptSection(row.method)===section)
  const postedAmount=(method:string)=>view?.lines.filter(row=>row.method===method).reduce((sum,row)=>sum+BigInt(row.amountIRRExact??row.amountIRR),0n)??0n
  const cash=view?postedAmount('Cash'):totals.cash
  const bank=view?postedAmount('BankTransfer')+postedAmount('ThirdPartyBankTransfer'):totals.bank
  const own=view?postedAmount('Check'):sumAmount(sectionRows('own'))
  const third=view?postedAmount('ThirdPartyCheck'):sumAmount(sectionRows('third'))
  const total=view?BigInt(view.totalIRRExact??view.totalIRR):totals.total
  const methodAmounts={cash,bank,own,third}
  function onAmountEnter(event:KeyboardEvent<HTMLInputElement>,method:'cash'|ReceiptSection) {
    if(event.key!=='Enter'||event.nativeEvent.isComposing)return
    event.preventDefault();event.stopPropagation()
    const raw=ungroupNumber(event.currentTarget.value)
    if(raw&&!validAmount(raw)){setError(t('invalidAmount'));return}
    if(method!=='cash'){
      if(raw||draft.sections?.[method]){openDetails(method,raw||undefined);return}
      if(amounts[method]===''&&methodAmounts[method]){
        change({lines:live.current.lines.filter(row=>receiptSection(row.method)!==method)})
        setAmounts(previous=>({...previous,[method]:undefined}))
      }
    }
    nextAmount(method)
  }
  return <OperationalFormFrame nativeLayout formId="customer-receipt" language={language} title={t('title')} permissions={permissions}>{controls=>
    <section className="customer-receipt" data-customer-receipt="" data-form-scope="" data-record-mode={editing?'entry':'view'}
      data-entry-focus-key="customer-receipt" ref={root} dir={language==='fa'?'rtl':'ltr'} onKeyDown={e=>{
        if(e.defaultPrevented||!root.current?.contains(e.target as Node)||showPostedLines||postedAction)return
        if(e.key==='F3'&&editing){e.preventDefault();e.stopPropagation();if(!e.repeat)void submit()}
        if(e.key==='Escape'&&editing){e.preventDefault();e.stopPropagation();cancelEntry()}
      }}>
      <header className="cr-title" tabIndex={-1}><strong>{t('title')}</strong>{controls.actions}{controls.tools}</header>
      <div className="cr-header" data-entry-grid="">
        <div className="cr-date" data-field-id="receipt-date" data-focus-order="1" data-enter-target={sale?'receipt-cash':'receipt-customer-code'}>
          <DualCalendarInput value={view?.documentDate??draft.documentDate} language={language}
            disabled={!!view||immutable} onChange={documentDate=>change({documentDate})}/>
        </div>
        <div className="cr-balance"><ReceiptPosition customerName={view?.customerName??buyerName} balance={balance} loading={loadingBalance}
          total={view||draft.postedId?0n:total}/></div>
        <Field className="system-document-number-host cr-document-number" hideLabel label={t('number')}><SystemDocumentNumber label={t('number')} value={view?.documentNumber??nextNumber} placeholder={view?undefined:'خودکار پس از ثبت'}/></Field>
        <div className="cr-payers">{(['code','name'] as const).map((display,index)=>{
          const field=display==='name'?'receipt-customer':'receipt-customer-code'
          const label=t(display==='name'?'payerName':'payerCode')
          return <div className={'cr-payer cr-payer-'+display+' form-lookup-field'} data-receipt-buyer={display} data-field-id={field} data-focus-order={index+2} key={field}>
            <Field label={label} container="div">
              <SystemLookup field={field} label={label} language={language} sourceOverride={receiptBuyers}
                value={shownCustomer} displayItem={buyerDisplay} disabled={!!sale||!!view||immutable} required
                settings={{selectedDisplay:display}} listSettings={{addPlacement:'popup',searchFields:['code','name']}}
                onChange={customerId=>change({customerId})} onChoose={item=>setBuyer(item??undefined)}
                onSelected={()=>focusAmount('cash')}/>
            </Field>
          </div>
        })}<Field label="صندوق دریافت" container="div" className="cr-receipt-cashbox"><TreasuryAccountLookup kind="Cashbox" centerId={centerId} allowCreate={!centerId} language={language}
          label="صندوق دریافت" field="receipt-cashbox" disabled={!!view||immutable} value={draft.treasuryCashboxId??''}
          onChange={treasuryCashboxId=>change({treasuryCashboxId})}/></Field></div>
        {(sale||view?.saleNumber)&&<Field className="system-document-number-host cr-sale-number" label={t('sale')}><SystemDocumentNumber label={t('sale')} value={view?.saleNumber??sale?.saleNumber??''}/></Field>}
        <div className="cr-methods">
          {(['cash',...sections] as const).map((method,index)=>{
            const amount=methodAmounts[method]
            const label=t(method==='cash'?'Cash':labels[method])+t('rialSuffix')
            return <Field label={label} key={method}>
              <GroupedNumberInput data-receipt-amount={method} data-field={'receipt-'+method}
                data-field-id={'receipt-'+method} data-focus-order={index+4}
                value={(method==='cash'?undefined:amounts[method])??(amount?String(amount):'')}
                min={1} step={1} disabled={immutable||!!view||(method==='own'||method==='third')&&!canCheck}
                onValueChange={value=>{
                  if(method==='cash')changeCash(value)
                  else {setAmounts(previous=>({...previous,[method]:value}));markDirty(true);setError('');setNotice('')}
                }}
                onKeyDown={event=>onAmountEnter(event,method)}/>
            </Field>
          })}
        </div>
      </div>
      {canRead&&<div className="cr-history">
        <ReceiptList centerId={centerId} language={language} t={t} saleId={sale?.id} revision={receiptListRevision} selectedId={view?.id}
          open={id=>void openReceipt(id)}/>
      </div>}
      <div className="cr-status" aria-live="polite">{error&&<span role="alert">{error}</span>}
        {notice&&<span>{notice}</span>}{view?.status==='Reversed'&&<strong>{t('reversed')}</strong>}{!view&&draft.submitting&&<span>{t(draft.postedId?'remaining':'pending')}</span>}
      </div>
      <footer className="shortcut-bar laboratory-footer">
        {!editing?canPost&&<Shortcut primary code="Space" runtimeAction="new" label={t('new')} disabled={busy} onClick={()=>void startEntry()}/>:<>
          <Shortcut primary code="F3" runtimeAction="save" label={t(draft.submitting?'retry':'save')} disabled={busy} onClick={()=>void submit()}/>
          <Shortcut code="" label={t('draft')} disabled={immutable} onClick={()=>void saveDraft()}/>
        </>}
        <Shortcut code="F2" runtimeAction="copy-last" label={t('copyLast')} disabled={!canPost||busy||!!draft.submitting} onClick={()=>void startEntry('latest')}/>
        <Shortcut code="F4" runtimeAction="copy-selected" label={t('copySelected')} disabled={!canPost||busy||!view||view.status==='Reversed'} onClick={()=>void startEntry('selected')}/>
        <Shortcut code="Insert" runtimeAction="edit" label={t('edit')} disabled={busy||editing||(!mutablePosted&&!revision.current)} onClick={editReceipt}/>
        <Shortcut code="Delete" runtimeAction="delete" label={t('delete')} danger disabled={busy||!!draft.submitting||(!dirty&&!revision.current&&!mutablePosted)} onClick={removeReceipt}/>
        {!editing&&!!revision.current&&mutablePosted&&<Shortcut code="" label={t('resume')} disabled={busy} onClick={resumeDraft}/>}
        {view&&<Shortcut code="" label={t('lines')} disabled={busy} onClick={()=>setShowPostedLines(true)}/>}
        {editing&&<Shortcut code="Esc" label={t('cancel')} disabled={busy||!!draft.submitting} onClick={cancelEntry}/>}
      </footer>
      {postedAction&&view&&<ReceiptCorrectionDialog receipt={view} reverse={postedAction==='reverse'} busy={busy}
        language={language} t={t} close={()=>setPostedAction(undefined)} save={savePostedChange}/>}
      {details&&<ReceiptLinesDialog centerId={centerId} section={details.section} initial={details.initial} language={language} t={t}
        customerId={draft.customerId} customerName={buyerName} balance={balance}
        otherTotal={totals.total-sumAmount(sectionRows(details.section))}
        otherPhotos={draft.lines.filter(row=>receiptSection(row.method)!==details.section).flatMap(row=>row.photos.map(photo=>photo.file))}
        validate={(row,rows,field)=>checkRow(row,[...rows,...draft.lines.filter(item=>receiptSection(item.method)!==details.section)],field)}
        cancel={()=>{setDetails(undefined);focusAmount(details.section)}}
        confirm={rows=>confirmSection(details.section,rows)} pause={data=>pauseSection(details.section,data)}/>}
      {decision&&<FormDocumentDialog language={language} title={t(decision==='close'?'exit':'cancel')} workspace
        onClose={()=>{setDecision(undefined);resolveClose(false)}}>
        <p>{t('keepDraftQuestion')}</p>
        <div className="form-document-settings-buttons">
          <button type="button" autoFocus disabled={busy} onClick={()=>void finishEntry('keep')}>{t('keepDraft')}</button>
          <button type="button" disabled={busy} onClick={()=>void finishEntry('discard')}>{t('discardDraft')}</button>
          <button type="button" disabled={busy} onClick={()=>{setDecision(undefined);resolveClose(false)}}>{t('continueEntry')}</button>
        </div>
      </FormDocumentDialog>}
      {view&&showPostedLines&&<FormDocumentDialog language={language} title={t('lines')} workspace
        panelClassName="invoice-directory" onClose={()=>setShowPostedLines(false)}>
        <PostedLines receipt={view} language={language} t={t}/>
      </FormDocumentDialog>}
    </section>}</OperationalFormFrame>
}
