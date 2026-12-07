import {memo, useEffect, useId, useLayoutEffect, useRef, useState} from 'react'
import {apiRequest} from '../api'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {RialAmountPreview} from '../components/base-form/RialAmountPreview'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {Language} from '../i18n'
import {isBankTransfer, isCheck, validAmount, type Line, type Method} from './CustomerReceiptModel'
import type {Translate} from './CustomerReceiptLabels'
import {readChequeSayad} from './CustomerChequeScan'

export type RowIssue = {id:string; field:string; message:string}
type Props = {
  row:Line; index:number; language:Language; t:Translate; disabled:boolean; allowChecks:boolean; issue?:RowIssue; customerId:string
  patch:(id:string, value:Partial<Line>, commit?:boolean)=>void; commit:()=>void
  remove:(id:string)=>void; selectPhotos:(id:string,files:File[])=>void
}
function Preview({file}:{file:File}) {
  const [url,setUrl]=useState('')
  useEffect(()=>{
    const url=URL.createObjectURL(file)
    setUrl(url)
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <img src={url} alt={file.name}/>
}
type Account = {accountNumber:string;branchName:string|null;branchCode:string|null;ownerName:string}
type Branch = Pick<Account,'branchCode'|'branchName'>
const banking='/api/finance/customer-receipts/cheque-'
export const ReceiptRow=memo(function ReceiptRow({row,index,language,t,disabled,allowChecks,issue,patch,commit,remove,selectPhotos,customerId}:Props) {
  const [preview,setPreview]=useState(false)
  const [amountPreview,setAmountPreview]=useState<{raw:string;anchor:HTMLInputElement}>()
  const [filePicker,setFilePicker]=useState(0)
  const checking=isCheck(row.method)
  const [accounts,setAccounts]=useState<Account[]>([]),[banks,setBanks]=useState<string[]>([])
  const [branchResult,setBranchResult]=useState<{bank:string; choices:Branch[]}>()
  const [bankQuery,setBankQuery]=useState<string>()
  const [branchQuery,setBranchQuery]=useState<string>()
  const manualAccount=useRef(false)
  const automaticBranchName=useRef('')
  const restoreBranchFocus=useRef(false)
  const rowElement=useRef<HTMLTableRowElement>(null)
  const scan=useRef<AbortController | undefined>(undefined)
  const options=useId()
  const drawer=row.method==='ThirdPartyCheck'?ungroupNumber(row.drawerNationalCode??''):''
  const bank=row.bankName.trim()
  const branches=branchResult?.bank===bank?branchResult.choices:[]
  function applyBranchName(choices:Branch[], code:string) {
    const matches=choices.filter(item=>item.branchCode&&item.branchCode===ungroupNumber(code))
    const name=matches.length===1 ? matches[0].branchName : null
    const field=rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=branch] input')
    if(!name||!field||field.disabled||field.value.trim()&&field.value!==automaticBranchName.current)return
    restoreBranchFocus.current=document.activeElement===field
    automaticBranchName.current=name
    field.value=name
    patch(row.id,{branchName:name},true)
  }
  useLayoutEffect(()=>{
    if(restoreBranchFocus.current&&document.activeElement===document.body)
      rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=branch] input:not(:disabled)')?.focus({preventScroll:true})
    restoreBranchFocus.current=false
  },[row.branchName])
  useEffect(()=>()=>{scan.current?.abort()},[checking,customerId,disabled,row.id,row.method])
  function attachChequePhotos(files:File[]) {
    if(!files.length)return
    selectPhotos(row.id,files)
    scan.current?.abort()
    if(disabled||row.sayadNumber.trim())return
    const request=new AbortController()
    scan.current=request
    void readChequeSayad(files,request.signal).then(value=>{
      if(!value||request.signal.aborted)return
      const input=rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=sayadNumber] input')
      if(!input||input.disabled||input.value.trim())return
      input.value=value
      patch(row.id,{sayadNumber:value},true)
    })
  }
  useEffect(()=>{
    setAccounts([])
    if(!checking||disabled||!customerId||!bank||(row.method==='ThirdPartyCheck'&&!/^\d{10}$/.test(drawer)))return
    const request=new AbortController()
    void apiRequest<Account[]>(banking+'accounts',{method:'POST',signal:request.signal,
      body:JSON.stringify({customerId,bank,drawerNationalCode:drawer||null})}).then(result=>{
      if(request.signal.aborted)return
      setAccounts(result)
      if(result.length===1&&!manualAccount.current&&!row.accountNumber&&!row.branchCode&&!row.branchName){
        const account=result[0]
        patch(row.id,{accountNumber:account.accountNumber,branchCode:account.branchCode??'',branchName:account.branchName??'',
          ...(drawer&&!row.ownerName?{ownerName:account.ownerName}:{})},true)
      }
    }).catch(()=>{})
    return ()=>request.abort()
  },[checking,disabled,customerId,bank,drawer,row.method,row.id,patch])
  useEffect(()=>{
    if(!checking||disabled||bankQuery===undefined)return
    const request=new AbortController()
    const timer=setTimeout(()=>void apiRequest<string[]>(banking+'banks?'+new URLSearchParams({q:bankQuery}),{signal:request.signal})
      .then(result=>{if(!request.signal.aborted)setBanks(result)}).catch(()=>{}),140)
    return ()=>{clearTimeout(timer);request.abort()}
  },[checking,disabled,bankQuery])
  useEffect(()=>{
    if(!checking||disabled||!bank||branchQuery===undefined)return
    const request=new AbortController()
    const timer=setTimeout(()=>void apiRequest<Branch[]>(banking+'branches?'+new URLSearchParams({bank,q:branchQuery}),{signal:request.signal})
      .then(result=>{
        if(request.signal.aborted)return
        setBranchResult({bank,choices:result})
        const code=rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=branchCode] input')?.value
        if(code&&ungroupNumber(code)===ungroupNumber(branchQuery))applyBranchName(result,code)
      }).catch(()=>{}),140)
    return ()=>{clearTimeout(timer);request.abort()}
  },[checking,disabled,bank,branchQuery])
  function chooseAccount(value:string) {
    const account=accounts.find(a=>a.accountNumber===value)
    if(account)patch(row.id,{accountNumber:account.accountNumber,branchCode:account.branchCode??'',branchName:account.branchName??'',
      ...(drawer?{ownerName:account.ownerName}:{})},true)
  }
  function text(field:keyof Pick<Line,'checkNumber'|'sayadNumber'|'ownerName'|'bankName'|'branchName'|'branchCode'|'drawerNationalCode'|'accountNumber'|'cashOrBankAccount'|'due'|'description'>,
    cell:string, label:string, list?:string) {
    const fromHistory=['branchName','branchCode','accountNumber','ownerName'].includes(field)
    return <label key={field} data-receipt-cell={cell} className="cr-detail">
      <span>{label}</span>
      <input key={fromHistory?row[field]??'':undefined} defaultValue={row[field]??''} disabled={disabled}
        aria-label={label} aria-invalid={issue?.field===cell || undefined} list={list}
        dir={['due','checkNumber','sayadNumber','accountNumber','drawerNationalCode','branchCode'].includes(field)?'ltr':'auto'}
        inputMode={field==='drawerNationalCode'||field==='sayadNumber'?'numeric':undefined}
        placeholder={field==='due'?'۱۴۰۵/۰۹/۱۳':undefined} maxLength={field==='drawerNationalCode'?10:field==='branchCode'?30:field==='description'?2000:250} autoComplete="off"
        onFocus={()=>{if(field==='bankName')setBankQuery(row.bankName);if(field==='branchCode')setBranchQuery(row.branchCode??'')}}
        onChange={e=>{
          const value=field==='drawerNationalCode'?ungroupNumber(e.target.value).replace(/[^0-9]/g,'').slice(0,10):e.target.value
          if(field==='drawerNationalCode')e.target.value=value
          if(field==='bankName')setBankQuery(value)
          if(field==='branchCode')setBranchQuery(value)
          if(field==='branchName')automaticBranchName.current=''
          if(['accountNumber','branchCode','branchName','ownerName'].includes(field))manualAccount.current=true
          patch(row.id,{[field]:value})
        }} onBlur={event=>{
          if(field==='bankName'&&bank!==event.target.value.trim()){
            manualAccount.current=false
            automaticBranchName.current=''
            patch(row.id,{accountNumber:'',branchCode:'',branchName:''},true)
          }
          if(field==='drawerNationalCode'&&drawer&&drawer!==event.target.value){
            manualAccount.current=false
            patch(row.id,{accountNumber:'',branchCode:'',branchName:'',ownerName:''},true)
          }
          if(field==='branchCode')applyBranchName(branches,event.target.value)
          commit()
        }}/>
    </label>
  }
  return <tr ref={rowElement} data-receipt-row={row.id} data-invalid={!!issue || undefined}>
    <th scope="row">{index+1}</th>
    <td data-receipt-cell="kind"><select disabled={disabled} value={row.method} aria-label={t('kind')}
      onChange={event=>{
        const method=event.target.value as Method
        manualAccount.current=false
        patch(row.id,isCheck(method)&&checking&&method!==row.method
          ? {method,drawerNationalCode:'',accountNumber:'',branchCode:'',branchName:'',ownerName:''}
          : {method,...(method==='ThirdPartyBankTransfer'||row.method==='ThirdPartyBankTransfer'
            ? {cashOrBankAccount:'',depositRecipientId:''}: {})},true)
      }}>
      {(['Cash','BankTransfer','ThirdPartyBankTransfer','Check','ThirdPartyCheck'] as const).map(method=><option key={method} value={method}
        disabled={!allowChecks&&isCheck(method)}>{t(method)}</option>)}
    </select></td>
    <td data-receipt-cell="amount"><GroupedNumberInput aria-label={t('amount')} disabled={disabled} dir="ltr"
      defaultValue={row.amount} min={1} step={1} aria-invalid={issue?.field==='amount'||undefined}
      onFocus={event=>setAmountPreview({raw:ungroupNumber(event.currentTarget.value),anchor:event.currentTarget})}
      onValueChange={amount=>{
        patch(row.id,{amount})
        setAmountPreview(current=>current?{...current,raw:amount}:undefined)
      }} onBlur={()=>{setAmountPreview(undefined);commit()}}/>
      {!disabled&&amountPreview&&validAmount(amountPreview.raw)&&<RialAmountPreview amount={amountPreview.raw}
        anchor={amountPreview.anchor} viewport={amountPreview.anchor.closest<HTMLElement>('.cr-grid')}/>}
    </td>
    <td><div className="cr-details">
      {row.method==='ThirdPartyBankTransfer'&&<div data-receipt-cell="depositRecipient" className="cr-detail">
        <span>{t('depositRecipient')}</span>
        <SystemLookup field={'receipt-deposit-'+row.id} label={t('depositRecipient')} language={language} disabled={disabled} required
          settings={{sourceId:'persons'}} value={row.depositRecipientId??''}
          onChange={depositRecipientId=>patch(row.id,{depositRecipientId},true)}
          onSelected={()=>rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=destination] input')?.focus()}/>
      </div>}
      {isBankTransfer(row.method)&&text('cashOrBankAccount','destination',t('destination'))}
      {checking&&<>
        {text('bankName','bank',t('bank'),options+'-bank')}
        <datalist id={options+'-bank'}>{banks.map(bankName=><option key={bankName} value={bankName}/>)}</datalist>
        {row.method==='ThirdPartyCheck'&&text('drawerNationalCode','drawerNationalCode','کد ملی صاحب چک')}
        {accounts.length>1&&<label className="cr-detail"><span>حساب‌های پیشین</span>
          <select value={row.accountNumber||''} onChange={event=>chooseAccount(event.target.value)} disabled={disabled}>
            <option value="">انتخاب حساب</option>
            {accounts.map(account=><option key={account.accountNumber} value={account.accountNumber}>{account.accountNumber} {account.branchName}</option>)}
          </select></label>}
        {text('checkNumber','checkNumber',t('checkNumber'))}
        {text('due','dueDate',t('due'))}
        {row.method==='ThirdPartyCheck'&&text('ownerName','owner',t('owner'))}
        {text('sayadNumber','sayadNumber',t('sayad'))}
        {text('branchCode','branchCode','کد شعبه',options+'-branch')}
        <datalist id={options+'-branch'}>{branches.filter(branch=>branch.branchCode).map((branch,index)=>
          <option key={index} value={branch.branchCode??''}>{branch.branchName}</option>)}</datalist>
        {text('branchName','branch',t('branch'))}
        {text('accountNumber','account',t('account'))}
      </>}
      {text('description','reference',t('description'))}
    </div>{issue&&<small role="alert">{issue.message}</small>}</td>
    <td>{checking&&<div data-receipt-cell="photo" className="cr-files">
      <label>{t('addPhoto')}<input key={filePicker} type="file" accept="image/jpeg,image/png" multiple
        aria-label={t('photo')} disabled={disabled} onChange={e=>{attachChequePhotos(Array.from(e.target.files??[]));setFilePicker(n=>n+1)}}/></label>
      <label>{t('camera')}<input type="file" accept="image/*" capture="environment" disabled={disabled} aria-label={t('camera')}
        onChange={e=>{attachChequePhotos(Array.from(e.target.files??[]));e.target.value=''}}/></label>
      {row.photos.length>0&&<button type="button" onClick={()=>setPreview(true)}>{t('photoView')} ({row.photos.length})</button>}
    </div>}</td>
    <td><button type="button" aria-label={t('remove')+' '+(index+1)} title={t('remove')} disabled={disabled}
      onClick={()=>remove(row.id)}>×</button></td>
    {preview&&<FormDocumentDialog language={language} title={t('photo')} onClose={()=>setPreview(false)}>
      <div className="cr-preview">{row.photos.map(photo=><figure key={photo.key}>
        <Preview file={photo.file}/><figcaption>{photo.file.name}</figcaption>
        <button type="button" disabled={disabled} onClick={()=>{
          patch(row.id,{photos:row.photos.filter(p=>p.key!==photo.key)},true)
          if(row.photos.length===1)setPreview(false)
        }}>{t('photoRemove')}</button>
      </figure>)}</div>
    </FormDocumentDialog>}
  </tr>
})
