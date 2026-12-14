import type {KeyboardEvent} from 'react'
import {useCallback,useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react'
import {apiRequest,currentUserKey,hasPermission} from '../api'
import {Field,Shortcut} from '../DefinitionControls'
import type {Language} from '../i18n'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {FormDocumentHeader} from '../components/base-form/FormDocumentHeader'
import {FormCompositionSplitter} from '../components/base-form/FormCompositionSplitter'
import {OperationalFormFrame} from '../components/base-form/OperationalFormFrame'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {LookupItem} from '../components/base-form/systemLookupSources'
import {TreasuryAccountLookup} from './TreasuryAccountLookup'
import {currencies,faEn,fixedTreasuryOptions,treasuryAccount,treasuryDefaults,treasuryPath,treasuryBankNames,
  type TreasuryAccount,type TreasuryCompany,type TreasuryCodePrefixes,type TreasuryDefaults,type TreasuryKind} from './TreasuryAccountModel'
import './treasuryAccounts.css'

const preferences={colors:false,typography:false,formSize:false,tablePresentation:true}
type AccountDraft=Omit<TreasuryAccount,'kind'> & {kind:TreasuryKind|''}
const emptyAccount=(kind:TreasuryKind|'',currencyCode='IRR'):AccountDraft=>({
  id:'',code:'',name:'',kind,currencyCode,cashboxCurrencies:currencyCode,bankName:'',branchName:'',branchCode:'',branchAddress:'',accountNumber:'',
  bankAccountType:'Current',ownerType:'Company',ownerName:'',ownerIdentifier:'',
})
const columns:GridColumn<TreasuryAccount>[]=[
  {id:'kind',label:'نوع حساب',width:125,type:'text',value:r=>r.kind==='Bank'?'بانک':'صندوق'},
  {id:'code',label:'کد حساب',width:100,type:'text',value:r=>r.code},
  {id:'name',label:'نام حساب',width:220,type:'text',value:r=>r.name},
  {id:'currencyCode',label:'ارز',width:110,type:'text',value:r=>r.kind==='Bank'?r.currencyCode:r.cashboxCurrencies==='*'?'همهٔ ارزها':r.cashboxCurrencies??r.currencyCode},
  {id:'bankName',label:'نام بانک',width:130,type:'text',value:r=>r.bankName},
  {id:'branchName',label:'شعبه',width:140,type:'text',value:r=>r.branchName},
  {id:'branchCode',label:'کد شعبه',width:120,type:'text',value:r=>r.branchCode},
  {id:'branchAddress',label:'آدرس شعبه',width:200,type:'text',value:r=>r.branchAddress},
  {id:'accountNumber',label:'شماره حساب',width:160,type:'text',value:r=>r.accountNumber},
  {id:'ownerName',label:'صاحب حساب',width:190,type:'text',value:r=>r.ownerName},
]
type Movement={id:string;documentNumber:string;date:string;method:string;amount:number;currencyCode:string}
const movementColumns:GridColumn<Movement>[]=[
  {id:'documentNumber',label:'شماره سند',width:160,type:'text',value:r=>r.documentNumber},
  {id:'date',label:'تاریخ',width:125,type:'date',value:r=>r.date},
  {id:'method',label:'روش',width:140,type:'text',value:r=>r.method},
  {id:'currencyCode',label:'ارز',width:95,type:'text',value:r=>r.currencyCode},
  {id:'amount',label:'مبلغ',width:170,type:'number',value:r=>r.amount},
]
type PopupProps={language:Language;initialCurrency?:string;onSaved:(item:LookupItem)=>void;onCancel:()=>void}
export function CreateBankAccount(props:PopupProps){return <TreasuryAccountsPage {...props} onClose={props.onCancel} fixedKind="Bank"/>}
export function CreateCashbox(props:PopupProps){return <TreasuryAccountsPage {...props} onClose={props.onCancel} fixedKind="Cashbox"/>}

function AccountFields({language,account,company,disabled,fixedKind,set,advance}:{language:Language;account:AccountDraft;company?:TreasuryCompany;disabled:boolean;
  fixedKind?:TreasuryKind;set:(key:keyof TreasuryAccount,value:string)=>void;advance:(field:string)=>void}) {
  const t=(fa:string,en:string)=>faEn(language,fa,en)
  const companyOwner=account.ownerType==='Company'
  const identified=companyOwner&&!!company?.identifier
  const immutable=disabled||!!account.id
  const options=useMemo(()=>({
    kind:fixedTreasuryOptions('treasury-kinds',faEn(language,'نوع حساب','Type'),[{id:'Cashbox',name:faEn(language,'صندوق','Cashbox')},{id:'Bank',name:faEn(language,'بانک','Bank')}]),
    currencyCode:fixedTreasuryOptions('treasury-currencies',faEn(language,'ارز','Currency'),currencies.map(id=>({id,name:id}))),
    bankAccountType:fixedTreasuryOptions('treasury-bank-types',faEn(language,'نوع حساب بانکی','Bank account type'),[{id:'Current',name:faEn(language,'جاری','Current')},{id:'Savings',name:faEn(language,'پس‌انداز','Savings')},{id:'Qard',name:faEn(language,'قرض‌الحسنه','Qard Hasan')}]),
    bankName:treasuryBankNames,
    ownerType:fixedTreasuryOptions('treasury-owner-types',faEn(language,'نوع مالک','Owner type'),[{id:'Company',name:faEn(language,'شرکت','Company')},{id:'Person',name:faEn(language,'شخص','Individual')}]),
  }),[language])
  function input(key:keyof TreasuryAccount,label:string,maxLength:number,locked=false,value=String(account[key]??''),numeric=false,required=true){
    return <Field label={label}><input name={key} data-field={key} value={value} disabled={disabled} readOnly={locked}
      required={required} maxLength={maxLength} inputMode={numeric?'numeric':undefined} onChange={e=>set(key,e.target.value)}/></Field>
  }
  function lookup(key:keyof typeof options,label:string,locked=disabled){
    return <Field label={label} className="form-lookup-field" container="div"><SystemLookup field={key} label={label}
      language={language} value={account[key]} onChange={value=>{if(value)set(key,value)}} disabled={locked} required sourceOverride={options[key]} fitResults onSelected={()=>advance(key)}/></Field>
  }
  const allowed=account.cashboxCurrencies??account.currencyCode
  const selected=allowed==='*'?currencies:allowed.split(',')
  const currencyLabels={IRR:'ریال',USD:'دلار',CNY:'یوان',EUR:'یورو'}
  return <div className="person-form-grid treasury-fields">
    {lookup('kind',t('نوع حساب','Type'),immutable||!!fixedKind)}
    {account.kind==='Cashbox'?<Field label={t('ارزهای مجاز صندوق','Cashbox currencies')} container="div">
      <div className="treasury-currency-choices" role="group" aria-label={t('ارزهای مجاز صندوق','Cashbox currencies')}>
        <label><input type="checkbox" data-field="cashboxCurrencies" checked={allowed==='*'} disabled={disabled}
          onChange={event=>set('cashboxCurrencies',event.target.checked?'*':account.currencyCode)}/>{t('همهٔ ارزها','All currencies')}</label>
        {currencies.map(code=><label key={code}><input type="checkbox" data-field={'currency-'+code} checked={selected.includes(code)}
          disabled={disabled||allowed==='*'} onChange={event=>set('cashboxCurrencies',
            currencies.filter(item=>item===code?event.target.checked:selected.includes(item)).join(','))}/><bdi dir={language==='fa'?'rtl':'ltr'}>{language==='fa'?currencyLabels[code]:code}</bdi></label>)}
      </div>
    </Field>:lookup('currencyCode',t('ارز','Currency'),immutable||!account.kind)}
    {input('code',t('کد حساب','Account code'),20,immutable||!account.kind)}
    {input('name',t('نام حساب یا صندوق','Account or cashbox name'),160,!account.kind)}
    {account.kind==='Bank'&&<>
      {lookup('bankName',t('نام بانک','Bank'))}
      {input('branchName',t('نام شعبه','Branch name'),160)}
      {input('branchCode',t('کد شعبه','Branch code'),30,false,account.branchCode??'',true)}
      {input('branchAddress',t('آدرس شعبه','Branch address'),400)}
      {input('accountNumber',t('شماره حساب','Account number'),60,false,account.accountNumber,true)}
      {lookup('bankAccountType',t('نوع حساب بانکی','Bank account type'))}
      {lookup('ownerType',t('نوع مالک','Owner type'))}
      {input('ownerName',t('نام صاحب حساب','Account holder'),160,identified,identified?company.name:account.ownerName)}
      {input('ownerIdentifier',companyOwner?t('شناسهٔ شرکت','Company identifier'):t('کد ملی صاحب حساب','National code'),
        companyOwner?12:10,identified,identified?company.identifier:account.ownerIdentifier,true)}
    </>}
  </div>
}

function TreasuryDefaultsDialog({language,onClose}:{language:Language;onClose:()=>void}) {
  const [currency,setCurrency]=useState('IRR')
  const [values,setValues]=useState<TreasuryDefaults>()
  const [prefixes,setPrefixes]=useState<TreasuryCodePrefixes>()
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const t=(fa:string,en:string)=>faEn(language,fa,en)
  useEffect(()=>{
    const abort=new AbortController()
    treasuryDefaults(currency,abort.signal).then(setValues).catch(reason=>{if(!abort.signal.aborted)setError(reason.message)})
    return ()=>abort.abort()
  },[currency])
  useEffect(()=>{
    const abort=new AbortController()
    apiRequest<TreasuryCodePrefixes>(treasuryPath+'/code-prefixes',{signal:abort.signal}).then(setPrefixes)
      .catch(reason=>{if(!abort.signal.aborted)setError(reason.message)})
    return ()=>abort.abort()
  },[])
  async function savePrefixes(){
    if(!prefixes||saving)return
    setSaving(true);setError('')
    try{setPrefixes(await apiRequest<TreasuryCodePrefixes>(treasuryPath+'/code-prefixes',{method:'PUT',body:JSON.stringify(prefixes)}))}
    catch(reason){setError((reason as Error).message)}
    finally{setSaving(false)}
  }
  async function save(event:FormEvent){
    event.preventDefault()
    if(!values||saving)return
    setSaving(true);setError('')
    try{
      await apiRequest(treasuryPath+'/defaults/'+currency,{method:'PUT',body:JSON.stringify(values)})
      onClose()
    }catch(reason){setError((reason as Error).message)}
    finally{setSaving(false)}
  }
  return <FormDocumentDialog title={t('حساب‌های پیش‌فرض دریافت','Default receipt accounts')} language={language} onClose={onClose}>
    <form onSubmit={save} className="system-entry-mode">
      <div className="treasury-fields">
        <Field label={t('ارز','Currency')} container="div" className="form-lookup-field"><SystemLookup field="treasury-default-currency" label={t('ارز','Currency')} language={language}
          value={currency} disabled={saving} onChange={value=>{if(value&&value!==currency){setValues(undefined);setError('');setCurrency(value)}}}
          sourceOverride={fixedTreasuryOptions('treasury-default-currencies',t('ارز','Currency'),currencies.map(id=>({id,name:id})))}/></Field>
        {([['cash','صندوق نقد','Cashbox'],['cheque','صندوق چک','Cheque cashbox'],['bank','حساب واریز بانکی','Bank deposits']] as const).map(([key,fa,en])=>
          <Field label={t(fa,en)} key={key} container="div"><TreasuryAccountLookup kind={key==='bank'?'Bank':'Cashbox'} currency={currency}
            field={'treasury-default-'+key} label={t(fa,en)} language={language} disabled={!values||saving}
            value={values?.[key]??''} onChange={id=>setValues(current=>current&&({...current,[key]:id||null}))}/></Field>)}
      </div>
      {prefixes&&<div className="person-form-grid treasury-fields">
        {([['bank','پیشوند کد بانک','Bank code prefix'],['rialCashbox','پیشوند صندوق ریالی','Rial cashbox prefix'],
          ['foreignCashbox','پیشوند صندوق ارزی','Foreign cashbox prefix']] as const).map(([key,fa,en])=>
          <Field key={key} label={t(fa,en)}><input dir="ltr" maxLength={8} disabled={saving}
            value={prefixes[key]??''} onChange={event=>setPrefixes({...prefixes,[key]:event.target.value})}/></Field>)}
        <Shortcut code="" label={t('ذخیرهٔ پیشوندها','Save code prefixes')} disabled={saving} onClick={()=>void savePrefixes()}/>
      </div>}
      <p className="treasury-message" role="alert">{error}</p>
      <footer className="shortcut-bar"><Shortcut code="F3" label={t('ذخیره','Save')} primary disabled={!values||saving} onClick={()=>document.getElementById('treasury-default-submit')?.click()}/>
        <button id="treasury-default-submit" type="submit" hidden disabled={!values||saving}/></footer>
    </form>
  </FormDocumentDialog>
}

export default function TreasuryAccountsPage({language,onClose,fixedKind,onSaved,initialCurrency='IRR'}:{language:Language;onClose:()=>void;fixedKind?:TreasuryKind;onSaved?:PopupProps['onSaved'];initialCurrency?:string}) {
  const formId=useId()
  const form=useRef<HTMLFormElement>(null)
  const [centers,setCenters]=useState<{id:string;name:string}[]>([])
  useEffect(()=>{
    if(fixedKind)return
    const controller=new AbortController()
    apiRequest<{company:boolean;centers:{id:string;name:string}[]}>('/api/finance/center-deposits/centers',{signal:controller.signal})
      .then(r=>{if(!controller.signal.aborted&&r?.company)setCenters(r.centers)}).catch(()=>{})
    return ()=>controller.abort()
  },[fixedKind])
  const [account,setAccount]=useState(()=>emptyAccount(fixedKind??'',initialCurrency))
  const [company,setCompany]=useState<TreasuryCompany>()
  const [entry,setEntry]=useState(!!fixedKind)
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const [revision,setRevision]=useState(0)
  const [defaults,setDefaults]=useState(false)
  const [movements,setMovements]=useState(false)
  const t=(fa:string,en:string)=>faEn(language,fa,en)
  const canEdit=hasPermission('treasury.edit')
  const title=t('تعریف حساب‌های نقد و بانک','Cashboxes and bank accounts')
  useEffect(()=>{
    const abort=new AbortController()
    apiRequest<TreasuryCompany>(treasuryPath+'/company',{signal:abort.signal})
      .then(setCompany).catch(reason=>{if(!abort.signal.aborted)setError(reason.message)})
    return ()=>abort.abort()
  },[revision])
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>
    apiRequest<GridPage<TreasuryAccount>>(treasuryPath+'/accounts/query',{method:'POST',body:JSON.stringify(request),signal}),[])
  const queryMovements=useCallback((request:GridQuery,signal?:AbortSignal)=>
    apiRequest<GridPage<Movement>>(treasuryPath+'/accounts/'+account.id+'/movements',{method:'POST',body:JSON.stringify(request),signal}),[account.id])
  function start(){
    setAccount(emptyAccount(fixedKind??'',initialCurrency));setEntry(true);setError('')
    requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>('[data-field=kind]')?.focus())
  }
  function stop(){
    if(fixedKind){onClose();return}
    setEntry(false);setError('')
    if(account.id)void treasuryAccount(account.id).then(setAccount).catch(reason=>setError(reason.message))
    else setAccount(emptyAccount('',initialCurrency))
  }
  const suggested=useRef('')
  const suggestionCurrency=account.kind==='Cashbox'&&(account.cashboxCurrencies??'').split(',').some(code=>code&&code!=='IRR')?'USD':account.currencyCode
  useEffect(()=>{
    if(!entry||account.id||!account.kind)return
    const abort=new AbortController()
    apiRequest<{code:string}>(treasuryPath+'/suggest-code?'+new URLSearchParams({kind:account.kind,currency:suggestionCurrency}),{signal:abort.signal})
      .then(({code})=>{
        if(abort.signal.aborted)return
        const previous=suggested.current
        setAccount(current=>!current.code||current.code===previous?{...current,code}:current)
        suggested.current=code
      }).catch(()=>{})
    return ()=>abort.abort()
  },[entry,account.id,account.kind,suggestionCurrency])
  function advance(field:string){
    const controls=[...(form.current?.querySelectorAll<HTMLElement>('[data-field]:not(:disabled):not([readonly])')??[])]
    const index=controls.findIndex(control=>control.dataset.field===field)
    if(index>=0)controls[index+1]?.focus()
  }
  function entryKeys(event:KeyboardEvent<HTMLFormElement>){
    if(event.defaultPrevented||event.key!=='Enter'||event.nativeEvent.isComposing||!(event.target instanceof HTMLInputElement))return
    if(!event.target.dataset.field)return
    event.preventDefault()
    advance(event.target.dataset.field)
  }
  async function save(event:FormEvent){
    event.preventDefault()
    if(!entry||saving||!canEdit)return
    if(!account.kind||account.kind==='Cashbox'&&!account.cashboxCurrencies){
      setError(t('نوع حساب و حداقل یک ارز را انتخاب کنید.','Choose an account type and at least one currency.'));return
    }
    if(onSaved&&account.kind==='Cashbox'&&account.cashboxCurrencies!=='*'&&!account.cashboxCurrencies?.split(',').includes(initialCurrency)){
      setError(t('ارز سند باید در صندوق مجاز باشد.','The cashbox must accept the document currency.'));return
    }
    setSaving(true);setError('')
    const details=!account.id&&account.kind==='Cashbox'&&account.cashboxCurrencies!=='*'
      ?{...account,currencyCode:account.cashboxCurrencies?.split(',')[0]??account.currencyCode}:account
    const payload=account.ownerType==='Company'&&company?.identifier?{...details,ownerName:'',ownerIdentifier:''}:details
    try{
      const item=await apiRequest<TreasuryAccount>(treasuryPath+'/accounts'+(account.id?'/'+account.id:''),{method:account.id?'PUT':'POST',body:JSON.stringify(payload)})
      if(onSaved){onSaved({id:item.id,code:item.code,name:item.name});return}
      setAccount(item);setEntry(false);setRevision(value=>value+1)
    }catch(reason){setError((reason as Error).message)}
    finally{setSaving(false)}
  }
  const editor=<form id={formId} ref={form} className={'person-editor panel treasury-editor'+(entry?' system-entry-mode':'')} onSubmit={save} onKeyDown={entryKeys}>
    {centers.length>0&&<Field label="مالک منابع"><select disabled={!entry||!!account.id||saving} value={account.salesCenterId??''}
      onChange={e=>setAccount({...account,salesCenterId:e.target.value||null})}><option value="">شرکت</option>
      {centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
    <AccountFields language={language} disabled={!entry||saving} account={account} company={company} fixedKind={fixedKind} advance={advance}
      set={(key,value)=>setAccount(current=>({...current,...(key==='ownerType'?{ownerName:'',ownerIdentifier:''}:{}),...(key==='kind'&&!current.id&&current.code===suggested.current?{code:''}:{}),[key]:value}))}/>
    <p className="treasury-message" role="alert">{error}</p>
    <button type="submit" hidden aria-hidden="true" tabIndex={-1}/>
  </form>
  const footer=<footer className="shortcut-bar laboratory-footer">
    {entry?<><Shortcut primary code="F3" label={t('ذخیره','Save')} disabled={saving||!canEdit} onClick={()=>form.current?.requestSubmit()}/>
      <Shortcut code="Esc" label={t('انصراف','Cancel')} disabled={saving} onClick={stop}/></>:
      <><Shortcut primary code="Space" label={t('حساب جدید','New account')} disabled={!canEdit} onClick={start}/>
        <Shortcut code="Insert" label={t('ویرایش','Edit')} disabled={!canEdit||!account.id} onClick={()=>setEntry(true)}/>
        <Shortcut code="" label={t('گردش حساب','Account activity')} disabled={!account.id} onClick={()=>setMovements(true)}/></>}
  </footer>
  if(fixedKind)return <section className="treasury-accounts" onKeyDown={event=>{
    if(event.key==='F3'&&!event.defaultPrevented&&!(event.target as HTMLElement).closest('[role=combobox]')){
      event.preventDefault();form.current?.requestSubmit()
    }
  }}>{editor}{footer}</section>
  return <OperationalFormFrame formId="treasury" title={title} language={language} permissions={preferences} nativeLayout>
    {controls=><section className="treasury-accounts" onKeyDown={event=>{
      if(event.defaultPrevented||saving||defaults||movements||!(event.target instanceof HTMLElement)||event.target.closest('[role=combobox], [role=dialog]'))return
      if(event.key==='F3'&&entry){event.preventDefault();form.current?.requestSubmit()}
      if(event.key==='Escape'&&entry){event.preventDefault();stop()}
    }}>
      <FormDocumentHeader className="person-section-head" style={controls.headerStyle} title={title} actions={<>{controls.actions}<button className="quiet" type="button" disabled={entry||!canEdit} onClick={()=>setDefaults(true)}>{t('حساب‌های پیش‌فرض','Default accounts')}</button>
        <button className="quiet" type="button" aria-label={t('خروج','Close')} onClick={onClose}>×</button></>}/>
      {controls.tools}
      <FormCompositionSplitter fill initialRatio={0.42} language={language} editor={editor} grid={
        <BaseFormGridBoundary key={revision} title={t('فهرست حساب‌های نقد و بانک','Account directory')} gridId="treasury-accounts" language={language}
          columns={columns} rows={[]} remoteQuery={query} operational={{allowColumnReordering:true}}
          columnPreferencesStorageKey={currentUserKey()+':treasury-accounts'}
          renderCell={(row,column)=>column==='code'?<button type="button" className="invoice-number-link" disabled={entry}
            onClick={()=>void treasuryAccount(row.id).then(setAccount).catch(reason=>setError(reason.message))}>{row.code}</button>
            :columns.find(item=>item.id===column)?.value(row)?.toString()}/>}
      />
      {footer}
      {defaults&&<TreasuryDefaultsDialog language={language} onClose={()=>setDefaults(false)}/>}
      {movements&&<FormDocumentDialog title={t('گردش حساب','Account activity')+' · '+account.name} language={language} onClose={()=>setMovements(false)}>
        <BaseFormGridBoundary title={t('ریز گردش','Movement detail')} gridId="treasury-movements" language={language} columns={movementColumns} rows={[]}
          remoteQuery={queryMovements} operational={{allowColumnReordering:true}} columnPreferencesStorageKey={currentUserKey()+':treasury-movements'}
          renderCell={(row,column)=>column==='amount'?<bdi dir="ltr">{new Intl.NumberFormat(language==='fa'?'fa-IR':'en',{signDisplay:'exceptZero'}).format(row.amount)}</bdi>
            :movementColumns.find(item=>item.id===column)?.value(row)?.toString()}/>
      </FormDocumentDialog>}
    </section>}
  </OperationalFormFrame>
}


