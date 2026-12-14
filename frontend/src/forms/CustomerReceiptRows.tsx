import {TreasuryAccountLookup} from './TreasuryAccountLookup'
import {treasuryAccount} from './TreasuryAccountModel'
import {memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {apiRequest} from '../api'
import {ungroupNumber} from '../components/base-form/groupedNumber'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {RialAmountPreview,useAnchoredFieldPreview} from '../components/base-form/RialAmountPreview'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {Language} from '../i18n'
import type {SystemLookupSource} from '../components/base-form/systemLookupSources'
import {isBankTransfer, isCheck, validAmount, validReceiptBankName, type Line} from './CustomerReceiptModel'
import type {Translate} from './CustomerReceiptLabels'
import {parseChequeQr,readChequeQr,type ChequeQrFields} from './CustomerChequeScan'

export type RowIssue = {id:string; field:string; message:string}
type Props = {
  centerId?:string
  row:Line; index:number; language:Language; t:Translate; disabled:boolean; issue?:RowIssue; customerId:string
  patch:(id:string, value:Partial<Line>, commit?:boolean)=>void; commit:()=>void
  remove:(id:string)=>void; selectPhotos:(id:string,files:File[])=>boolean
  onChequeScan:(id:string,fields:ChequeQrFields)=>void
  focusCell:(id:string,field:string)=>void
}
function Preview({file}:{file:File}) {
  const [url,setUrl]=useState<string>()
  useEffect(()=>{
    const url=URL.createObjectURL(file)
    setUrl(url)
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <img src={url} alt={file.name}/>
}
function ChequeQrPreview({raw,anchor}:{raw:string;anchor:HTMLInputElement}) {
  const surface=useAnchoredFieldPreview(anchor,anchor.closest<HTMLElement>('.cr-grid'))
  return <div ref={surface} className="receipt-qr-preview" popover="manual" dir="ltr" aria-hidden="true">{raw}</div>
}

export function ReceiptValidationPreview({message,anchor}:{message:string;anchor:HTMLElement}) {
  const surface=useAnchoredFieldPreview(anchor,anchor.closest<HTMLElement>('.cr-grid'),false)
  return <div ref={surface} className="receipt-qr-preview receipt-validation-preview" role="alert">{message}</div>
}

export function receiptDetailColumns(section:'bank'|'own'|'third',t:Translate) {
  if(section==='bank')return [
    ['amount',t('amount')],['bankMethod',t('bankMethod')],['depositRecipient',t('depositRecipient')],['destination',t('destination')],
    ['bankName',t('bankName')],['bankBranch',t('branch')],['trackingNumber',t('trackingNumber')],
  ] as const
  return [
    ['bank',t('bankName')],['branchCode',t('branchCode')],['checkNumber',t('checkNumber')],
    ['account',t('account')],['sayadNumber',t('sayad')],['dueDate',t('due')],['amount',t('amount')],
    ...(section==='third'?[['drawerNationalCode',t('drawerCode')],['owner',t('owner')]] as const:[]),
    ['branch',t('branch')],['scan',t('qrScan')],
  ] as const
}

const depositMethods=['BankTransfer','ThirdPartyBankTransfer'] as const
type DepositMethod=(typeof depositMethods)[number]
function depositMethodLookup(t:Translate):SystemLookupSource {
  const items=depositMethods.map(id=>({id,code:'',name:t(id==='BankTransfer'?'ownDeposit':'thirdPartyDeposit')}))
  const title={fa:'نوع حساب مقصد',en:'Destination type',zh:'账户类型'}
  return {
    id:'receipt-deposit-method',title,viewPermission:'finance.create',
    search:async query=>{
      const found=items.filter(item=>item.name.toLowerCase().includes(query.trim().toLowerCase()))
      return {items:found,total:found.length}
    },
    byId:async id=>items.find(item=>item.id===id)??items[0],
  }
}

const receiptBankLookup:SystemLookupSource={
  id:'receipt-bank',title:{fa:'نام بانک',en:'Bank name',zh:'银行名称'},viewPermission:'finance.create',
  byId:async name=>({id:name,code:'',name}),
  search:async (query,page,_fields,signal)=>{
    if(page>1)return {items:[],total:0}
    const term=query.trim()
    if(term.length>250)return {items:[],total:0}
    const names=await apiRequest<string[]>('/api/finance/customer-receipts/banks?'+new URLSearchParams({q:term}),{signal})
    if(validReceiptBankName(term)&&!names.some(name=>name.toLowerCase()===term.toLowerCase()))names.push(term)
    return {items:names.map(name=>({id:name,code:'',name})),total:names.length}
  }
}

type Account = {accountNumber:string;branchName:string|null;branchCode:string|null;ownerName:string}
type Branch = Pick<Account,'branchCode'|'branchName'>
const banking='/api/finance/customer-receipts/cheque-'
export const ReceiptRow=memo(function ReceiptRow({centerId,row,index,language,t,disabled,issue,patch,commit,remove,selectPhotos,customerId,onChequeScan,focusCell}:Props) {
  const [preview,setPreview]=useState<Line['photos'][number]>()
  const [amountPreview,setAmountPreview]=useState<{raw:string;anchor:HTMLInputElement}>()
  const [filePicker,setFilePicker]=useState(0)
  const [scanText,setScanText]=useState('')
  const [scanMessage,setScanMessage]=useState('')
  const [acceptedScan,setAcceptedScan]=useState('')
  const [scanFocused,setScanFocused]=useState(false)
  const scanInput=useRef<HTMLInputElement>(null)
  const checking=isCheck(row.method)
  const depositLookup=useMemo(()=>depositMethodLookup(t),[t])
  const [accounts,setAccounts]=useState<Account[]>([])
  const [branchResult,setBranchResult]=useState<{bank:string; choices:Branch[]}>()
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
  useEffect(()=>{
    if(!acceptedScan)return
    const timer=window.setTimeout(()=>setAcceptedScan(''),2800)
    return ()=>window.clearTimeout(timer)
  },[acceptedScan])
  function finishScan(fields:ChequeQrFields,raw='') {
    scan.current?.abort()
    const currentSayad=rowElement.current?.querySelector<HTMLInputElement>('[data-receipt-cell=sayadNumber] input')?.value
    if(fields.sayadNumber&&currentSayad?.trim()&&ungroupNumber(currentSayad)!==fields.sayadNumber){
      setScanMessage(t('qrMismatch'))
      return
    }
    setScanText('');setScanMessage('');setAcceptedScan(raw)
    if(fields.accountNumber||fields.branchCode||fields.branchName)manualAccount.current=true
    onChequeScan(row.id,fields)
  }
  function attachChequePhotos(files:File[]) {
    if(!files.length || !selectPhotos(row.id,files) || disabled)return
    scan.current?.abort()
    const request=new AbortController()
    scan.current=request
    setScanMessage(t('qrReading'))
    void readChequeQr(files,request.signal).then(result=>{
      if(request.signal.aborted)return
      if(result)finishScan(result.fields,result.rawValue)
      else setScanMessage(row.sayadNumber.trim()?'':t('qrUnreadable'))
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
  function text(field:keyof Pick<Line,'checkNumber'|'sayadNumber'|'ownerName'|'bankName'|'branchName'|'branchCode'|'drawerNationalCode'|'accountNumber'|'cashOrBankAccount'|'due'|'description'|'voucherNumber'|'trackingNumber'>,
    cell:string, label:string, list?:string) {
    return <input value={row[field]??''} disabled={disabled}
        aria-label={label} aria-invalid={issue?.field===cell || undefined} list={list}
        dir={['due','checkNumber','sayadNumber','accountNumber','drawerNationalCode','branchCode'].includes(field)?'ltr':'auto'}
        inputMode={field==='drawerNationalCode'||field==='sayadNumber'?'numeric':undefined}
        placeholder={field==='due'?'۱۴۰۵/۰۹/۱۳':undefined} maxLength={field==='voucherNumber'||field==='trackingNumber'?120:field==='drawerNationalCode'?10:field==='branchCode'?30:field==='description'?2000:250} autoComplete="off"
        onFocus={()=>{if(field==='branchCode')setBranchQuery(row.branchCode??'')}}
        onChange={e=>{
          const value=field==='drawerNationalCode'?ungroupNumber(e.target.value).replace(/[^0-9]/g,'').slice(0,10):e.target.value
          if(field==='drawerNationalCode')e.target.value=value
          if(field==='branchCode')setBranchQuery(value)
          if(field==='branchName')automaticBranchName.current=''
          if(['accountNumber','branchCode','branchName','ownerName'].includes(field))manualAccount.current=true
          const changedDrawer=field==='drawerNationalCode'&&value!==drawer
          if(changedDrawer){
            manualAccount.current=false;automaticBranchName.current=''
            patch(row.id,{[field]:value,accountNumber:'',branchCode:'',branchName:'',ownerName:''})
          }else if(field==='accountNumber'&&accounts.some(account=>account.accountNumber===value))chooseAccount(value)
          else patch(row.id,{[field]:value})
        }} onBlur={event=>{
          if(field==='branchCode')applyBranchName(branches,event.target.value)
          commit()
        }}/>
  }
  const amountCell = <td key="amount" className="payment-amount-cell" data-receipt-cell="amount"><GroupedNumberInput data-payment-step="amount" aria-label={t('amount')} disabled={disabled} dir="ltr"
      value={row.amount} min={1} step={1} aria-invalid={issue?.field==='amount'||undefined}
      onFocus={event=>setAmountPreview({raw:ungroupNumber(event.currentTarget.value),anchor:event.currentTarget})}
      onValueChange={amount=>{
        patch(row.id,{amount})
        setAmountPreview(current=>current?{...current,raw:amount}:undefined)
      }} onBlur={()=>{setAmountPreview(undefined);commit()}}/>
      {!disabled&&amountPreview&&validAmount(amountPreview.raw)&&<RialAmountPreview amount={amountPreview.raw}
        anchor={amountPreview.anchor} viewport={amountPreview.anchor.closest<HTMLElement>('.cr-grid')}/>}
    </td>
  function bankLookup(next:string) {
    return <SystemLookup field={'receipt-bank-'+row.id} label={t('bankName')} disabled={disabled} language={language}
      sourceOverride={receiptBankLookup} fitResults required settings={{selectedDisplay:'name'}} value={row.bankName}
      onChange={name=>{
        if(name===row.bankName||!validReceiptBankName(name))return
        if(!bank){
          patch(row.id,{bankName:name})
        }else if(checking){
          manualAccount.current=false;automaticBranchName.current=''
          patch(row.id,{bankName:name,accountNumber:'',branchCode:'',branchName:''})
        }else patch(row.id,{bankName:name,branchName:''})
      }} onSelected={()=>focusCell(row.id,next)}/>
  }
  function addPhotos(files:File[]) {
    if(checking)attachChequePhotos(files)
    else selectPhotos(row.id,files)
  }
  function removePhoto(photo:Line['photos'][number]) {
    patch(row.id,{photos:row.photos.filter(item=>item.key!==photo.key)},true)
    if(preview?.key===photo.key)setPreview(undefined)
    focusCell(row.id,'photo')
  }
  const [treasuryOwner,setTreasuryOwner]=useState('')
  useEffect(()=>{
    const id=row.method==='BankTransfer'?row.treasuryAccountId:undefined
    setTreasuryOwner('')
    if(!id)return
    const abort=new AbortController()
    treasuryAccount(id,abort.signal).then(account=>{
      if(abort.signal.aborted)return
      setTreasuryOwner(account.ownerName)
      if(row.cashOrBankAccount!==account.accountNumber||row.bankName!==account.bankName||row.branchName!==account.branchName)
        patch(row.id,{cashOrBankAccount:account.accountNumber,bankName:account.bankName,branchName:account.branchName})
    }).catch(()=>{})
    return ()=>abort.abort()
  },[row.id,row.method,row.treasuryAccountId])
  const detailSection=checking?(row.method==='ThirdPartyCheck'?'third':'own'):'bank'
  const cells:Record<string,ReactNode>=checking?{
    scan:(<div className="receipt-cheque-scan">
          
            <input ref={scanInput} type="text" value={scanText} dir="ltr" autoComplete="off" spellCheck={false} maxLength={2048}
              aria-label={t('qrScan')} placeholder={t('qrInput')} disabled={disabled}
              onChange={event=>{scan.current?.abort();setAcceptedScan('');setScanText(event.target.value);setScanMessage('')}}
              onFocus={()=>setScanFocused(true)} onBlur={()=>setScanFocused(false)}
              onPaste={event=>{
                const raw=event.clipboardData.getData('text')
                const fields=parseChequeQr(raw)
                if(fields){event.preventDefault();finishScan(fields,raw)}
              }}
              onKeyDown={event=>{
                if((event.key!=='Enter'&&event.key!=='Tab')||event.shiftKey||event.nativeEvent.isComposing||
                  (event.key==='Tab'&&!scanText.trim()))return
                event.preventDefault();event.stopPropagation()
                if(!scanText.trim()){finishScan({});return}
                const fields=parseChequeQr(scanText)
                if(fields)finishScan(fields,scanText)
                else {setScanMessage(t('qrUnreadable'));event.currentTarget.select()}
              }}/>
          
          {scanInput.current&&(acceptedScan||scanFocused&&scanText)&&<ChequeQrPreview raw={acceptedScan||scanText} anchor={scanInput.current}/>}
          {scanMessage&&<small className="receipt-qr-status" role="status">{scanMessage}</small>}
        </div>),
    checkNumber:text('checkNumber','checkNumber',t('checkNumber')),
    sayadNumber:text('sayadNumber','sayadNumber',t('sayad')),
    account:<>{text('accountNumber','account',t('account'),options+'-accounts')}
      <datalist id={options+'-accounts'}>{accounts.map(account=><option key={account.accountNumber} value={account.accountNumber}>{account.branchName}</option>)}</datalist></>,
    dueDate:text('due','dueDate',t('due')),
    bank:bankLookup('branchCode'),
    drawerNationalCode:text('drawerNationalCode','drawerNationalCode',t('drawerCode')),
    owner:text('ownerName','owner',t('owner')),
    branchCode:<>{text('branchCode','branchCode',t('branchCode'),options+'-branch')}
      <datalist id={options+'-branch'}>{branches.filter(branch=>branch.branchCode).map((branch,index)=>
        <option key={index} value={branch.branchCode??''}>{branch.branchName}</option>)}</datalist></>,
    branch:text('branchName','branch',t('branch')),
  }:{
    bankMethod:<SystemLookup field={'receipt-deposit-method-'+row.id} label={t('bankMethod')} language={language} disabled={disabled}
      sourceOverride={depositLookup} value={row.method} settings={{selectedDisplay:'name'}} listSettings={{addPlacement:'popup'}}
      onChange={value=>{if(value!==row.method&&depositMethods.includes(value as DepositMethod))patch(row.id,{method:value as DepositMethod,depositRecipientId:'',externalDepositRecipientName:'',externalDepositRecipientNationalCode:'',treasuryAccountId:undefined,cashOrBankAccount:'',bankName:'',branchName:''})}}
      onSelected={item=>{
        const field=item.id==='ThirdPartyBankTransfer'?'depositRecipient':'destination'
        rowElement.current?.querySelector<HTMLElement>('[data-receipt-cell='+field+'] :is(input,textarea)')?.focus()
      }}/>,
    depositRecipient:row.method==='ThirdPartyBankTransfer'?(row.depositRecipientId
      ?<SystemLookup field={'receipt-deposit-'+row.id} label={t('depositRecipient')} language={language} disabled={disabled}
          settings={{sourceId:'persons'}} value={row.depositRecipientId}
          onChange={depositRecipientId=>patch(row.id,{depositRecipientId},true)}/>
      :<div className="receipt-external-holder">
        <input value={row.externalDepositRecipientName??''} aria-label={t('depositRecipient')} maxLength={160}
          disabled={disabled} onChange={event=>patch(row.id,{externalDepositRecipientName:event.target.value})} onBlur={()=>commit()}/>
        <details className="receipt-external-id">
          <summary title="کد ملی صاحب حساب" aria-label="کد ملی صاحب حساب">⋯</summary>
          <label>کد ملی صاحب حساب<input inputMode="numeric" dir="ltr" maxLength={10} value={row.externalDepositRecipientNationalCode??''}
            disabled={disabled} onChange={event=>patch(row.id,{externalDepositRecipientNationalCode:ungroupNumber(event.target.value).replace(/[^0-9]/g,'')})}/></label>
        </details>
      </div>):<span>{treasuryOwner||'—'}</span>,
    destination:row.method==='BankTransfer'?<TreasuryAccountLookup kind="Bank" centerId={centerId} allowCreate={!centerId} language={language}
      field={'receipt-treasury-bank-'+row.id} label={t('destination')} disabled={disabled} required value={row.treasuryAccountId??''}
      onChange={id=>{if(id!==row.treasuryAccountId)patch(row.id,{treasuryAccountId:id,cashOrBankAccount:'',bankName:'',branchName:''})}}
      onSelected={()=>focusCell(row.id,'trackingNumber')}/>:text('cashOrBankAccount','destination',t('destination')),
    bankName:row.method==='BankTransfer'?<input readOnly value={row.bankName} aria-label={t('bankName')}/>:bankLookup('bankBranch'),
    bankBranch:row.method==='BankTransfer'?<input readOnly value={row.branchName} aria-label={t('branch')}/>:text('branchName','bankBranch',t('branch')),
    trackingNumber:text('trackingNumber','trackingNumber',t('trackingNumber')),
  }
  const issueAnchor=issue?rowElement.current?.querySelector<HTMLElement>('[data-receipt-cell="'+issue.field+'"]'):undefined
  return <tr ref={rowElement} data-receipt-row={row.id} data-payment-row={row.id} data-invalid-step={issue?.field} data-invalid={!!issue || undefined}>
    <th scope="row">{index+1}{issue&&issueAnchor&&<ReceiptValidationPreview message={issue.message} anchor={issueAnchor}/>}</th>
    {receiptDetailColumns(detailSection,t).map(([column])=>column==='amount'?amountCell:
      <td key={column} className="receipt-line-cell" data-receipt-cell={column}>{cells[column]}</td>)}
    <td className="payment-row-detail receipt-attachment-cell">
      <div className="receipt-row-proof" data-proof-keyboard="">
        <div data-receipt-cell="photo" className="payment-row-files" data-has-files={row.photos.length>0||undefined}
          data-stack={row.photos.length>1?Math.min(2,row.photos.length-1):undefined}>
          <label className="attachment-upload quiet payment-attachment-add" title={t('addPhoto')}>
            {row.photos.length?<span className="payment-proof-icon" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M6 2.5v7m-3.5-3.5h7"/></svg></span>:t('addPhoto')}
            <input key={filePicker} type="file" accept="image/jpeg,image/png" multiple
              aria-label={checking?t('photo'):'تصویر فیش'} disabled={disabled} aria-invalid={issue?.field==='photo'||undefined}
              onChange={event=>{addPhotos(Array.from(event.target.files??[]));setFilePicker(n=>n+1)}}/>
          </label>
          {row.photos.length>0&&<div className="payment-file-strip">{row.photos.map(photo=><div className="payment-proof-tile" key={photo.key}>
            <button type="button" className="quiet payment-thumbnail" title={photo.file.name} aria-label={t('photoView')+' '+photo.file.name}
              onClick={()=>setPreview(photo)}><Preview file={photo.file}/></button>
            <button type="button" className="quiet payment-remove-file" disabled={disabled} aria-label={t('photoRemove')+' '+photo.file.name}
              title={t('photoRemove')} onClick={()=>removePhoto(photo)}>
              <span className="payment-proof-icon" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="m3.2 3.2 5.6 5.6m0-5.6L3.2 8.8"/></svg></span>
            </button>
          </div>)}</div>}
          {row.photos.length>1&&<span className="payment-proof-count" aria-label={t('attachmentCount')+' '+row.photos.length}>{row.photos.length}</span>}
        </div>
        {checking&&<label className="attachment-upload quiet receipt-proof-camera" title={t('camera')}><span aria-hidden="true">▣</span>
          <input type="file" accept="image/*" capture="environment" disabled={disabled} aria-label={t('camera')}
            onChange={event=>{addPhotos(Array.from(event.target.files??[]));event.target.value=''}}/>
        </label>}
      </div>
    </td>
    <td className="payment-row-detail"><div className="payment-row-actions"><button type="button" className="quiet payment-delete-row" aria-label={t('remove')+' '+(index+1)} title={t('remove')} disabled={disabled}
      onClick={()=>remove(row.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div></td>
    {preview&&<FormDocumentDialog language={language} title={checking?t('photo'):'تصویر فیش'} onClose={()=>setPreview(undefined)}>
      <div className="cr-preview"><figure>
        <Preview file={preview.file}/><figcaption>{preview.file.name}</figcaption>
        <button type="button" disabled={disabled} onClick={()=>removePhoto(preview)}>{t('photoRemove')}</button>
      </figure></div>
    </FormDocumentDialog>}
  </tr>
})
