import {useCallback,useEffect,useState} from 'react'
import type {Language} from '../i18n'
import {DualCalendarInput} from '../components/base-form/DualCalendarInput'
import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {listPhotos, readPhoto,type PhotoInfo} from './CustomerReceiptApi'
import {isBankTransfer,isCheck,persianDate,validAmount,type Receipt,type ReceiptSummary,type SavedLine} from './CustomerReceiptModel'
import type {Translate} from './CustomerReceiptLabels'

import {apiRequest,currentUserKey} from '../api'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'

export function ReceiptList({language,saleId,centerId,t,open,revision,selectedId}:{language:Language;saleId?:string;centerId?:string;t:Translate;open:(id:string)=>void;revision:number;selectedId?:string}) {
  const columns:GridColumn<ReceiptSummary>[]=[
    {id:'documentNumber',label:t('number'),type:'text',width:150,value:r=>r.documentNumber},
    {id:'documentDate',label:t('date'),type:'date',width:140,value:r=>r.documentDate},
    {id:'customerName',label:t('buyer'),type:'text',width:180,value:r=>r.customerName},
    {id:'saleNumber',label:t('sale'),type:'text',width:160,value:r=>r.saleNumber??''},
    {id:'status',label:t('documentStatus'),type:'text',width:110,value:r=>t(r.status==='Reversed'?'reversed':'posted')},
    {id:'totalIRR',label:t('total'),type:'number',width:185,value:r=>Number.isSafeInteger(r.totalIRR)?r.totalIRR:r.totalIRRExact??r.totalIRR}
  ]
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>{
    const scope=saleId?'?saleId='+encodeURIComponent(saleId):centerId?'?centerId='+centerId:''
    return apiRequest<GridPage<ReceiptSummary>>('/api/finance/customer-receipts/query'+scope,
      {method:'POST',body:JSON.stringify(request),signal})
  },[saleId,centerId])
  return <BaseFormGridBoundary title={t('list')} rows={[]} columns={columns} language={language} fillViewport
      gridId="customer-receipt-directory" columnPreferencesStorageKey={currentUserKey()+':customer-receipt-directory'}
      remoteQuery={query} remoteQueryScope={revision} selectedRowId={selectedId??null}
      operational={{allowColumnReordering:true,protectExportSnapshot:true,preserveSelectionOnRefresh:true}}
      onRowDoubleClick={row=>open(row.id)} renderCell={(row,column)=>{
        if(column==='documentNumber')return <button type="button" className="invoice-number-link" onClick={()=>open(row.id)}>{row.documentNumber}</button>
        if(column==='documentDate')return persianDate(row.documentDate)
        if(column==='status')return t(row.status==='Reversed'?'reversed':'posted')
        if(column==='totalIRR')return BigInt(row.totalIRRExact??row.totalIRR).toLocaleString(language)
        return column==='customerName'?row.customerName:row.saleNumber
      }}/>
}
function ReceiptPhotos({id,bank,language,t,close}:{id:string;bank:boolean;language:Language;t:Translate;close:()=>void}) {
  const [items,setItems]=useState<PhotoInfo[]>(),[selected,setSelected]=useState(''),[url,setUrl]=useState(''),[error,setError]=useState('')
  useEffect(()=>{
    const request=new AbortController()
    listPhotos(id,request.signal,bank).then(result=>{
      if(!request.signal.aborted){setItems(result);setSelected(result[0]?.id??'')}
    }).catch(e=>{if(!request.signal.aborted)setError(e.message)})
    return ()=>request.abort()
  },[id,bank])
  useEffect(()=>{
    const request=new AbortController();let objectUrl=''
    setUrl('');setError('')
    if(selected)readPhoto(id,selected,request.signal,bank).then(result=>{
      if(!request.signal.aborted){objectUrl=URL.createObjectURL(result.blob);setUrl(objectUrl)}
    }).catch(e=>{if(!request.signal.aborted)setError(e.message)})
    return ()=>{request.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[id,selected,bank])
  return <FormDocumentDialog language={language} title={bank?'تصویر فیش':t('photo')} onClose={close}><div className="cr-preview">
    {items?.map(photo=><button type="button" key={photo.id} onClick={()=>setSelected(photo.id)}>{photo.originalFileName}</button>)}
    {items?.length===0&&<output>—</output>}{url&&<img src={url} alt={items?.find(i=>i.id===selected)?.originalFileName}/>}
    {error&&<p role="alert">{error}</p>}
  </div></FormDocumentDialog>
}
export function PostedLines({receipt,t,language}:{receipt:Receipt;t:Translate;language:Language}) {
  const [attachment,setAttachment]=useState<{id:string;bank:boolean}>()
  const columns:GridColumn<SavedLine>[]=[
    {id:'row',label:'#',type:'number',width:60,value:r=>r.lineNumber},
    {id:'kind',label:t('kind'),type:'text',width:120,value:r=>t(r.method)},
    {id:'amount',label:t('amount'),type:'number',width:160,value:r=>r.amountIRRExact??r.amountIRR},
    {id:'number',label:t('checkNumber'),type:'text',width:120,value:r=>r.checkNumber},
    {id:'due',label:t('due'),type:'text',width:120,value:r=>persianDate(r.dueDate)},
    {id:'bank',label:t('bank'),type:'text',width:140,value:r=>r.bankName??r.cashOrBankAccount},
    {id:'depositRecipient',label:t('depositRecipient'),type:'text',width:180,value:r=>r.depositRecipientName},
    {id:'owner',label:t('owner'),type:'text',width:130,value:r=>r.ownerName??(r.method==='Check'?receipt.customerName:'')},
    {id:'sayad',label:t('sayad'),type:'text',width:130,value:r=>r.sayadNumber},
    {id:'branch',label:t('branch'),type:'text',width:110,value:r=>r.branchName},
    {id:'account',label:t('account'),type:'text',width:140,value:r=>r.accountNumber},
    {id:'voucher',label:'شماره فیش',type:'text',width:125,value:r=>r.voucherNumber},
    {id:'tracking',label:'شماره پیگیری',type:'text',width:125,value:r=>r.trackingNumber},
    {id:'description',label:t('description'),type:'text',width:160,value:r=>r.description},
    {id:'photo',label:'پیوست',type:'text',width:100,value:()=>''}
  ]
  return <><BaseFormGridBoundary rows={receipt.lines} columns={columns} language={language} title={t('lines')}
    gridId="customer-receipt-posted-lines" columnPreferencesStorageKey="customer-receipt-posted-lines" fillViewport
    operational={{allowColumnReordering:true}} renderCell={(row,key)=>key==='photo'&&(isCheck(row.method)&&row.checkId||isBankTransfer(row.method))
      ? <button type="button" onClick={()=>setAttachment({id:row.checkId??row.id,bank:isBankTransfer(row.method)})}>{t('photoView')}</button>
      : key==='amount'?BigInt(row.amountIRRExact??row.amountIRR).toLocaleString(language)
      : columns.find(col=>col.id===key)?.value(row)?.toLocaleString(language)}/>
    {attachment&&<ReceiptPhotos {...attachment} language={language} t={t} close={()=>setAttachment(undefined)}/>}</>
}

export function ReceiptCorrectionDialog({receipt,reverse,busy,language,t,close,save}:{
  receipt:Receipt;reverse:boolean;busy:boolean;language:Language;t:Translate;close:()=>void
  save:(reason:string,correction?:{documentDate:string;lines:{id:string;amountIRR:string}[]})=>Promise<void>
}) {
  const [reason,setReason]=useState(''),[date,setDate]=useState(receipt.documentDate),[error,setError]=useState('')
  const [amounts,setAmounts]=useState(()=>Object.fromEntries(receipt.lines.map(line=>[line.id,String(line.amountIRRExact??line.amountIRR)])))
  async function submit() {
    if(busy)return
    if(!reason.trim()||!reverse&&(!date||Object.values(amounts).some(amount=>!validAmount(amount)))){setError(t('missing'));return}
    try {
      await save(reason.trim(),reverse?undefined:{documentDate:date,lines:receipt.lines.map(line=>({id:line.id,amountIRR:amounts[line.id]}))})
    }catch(cause){setError(cause instanceof Error?cause.message:String(cause))}
  }
  return <FormDocumentDialog language={language} workspace title={t(reverse?'reverseReceipt':'correctReceipt')+' · '+receipt.documentNumber}
    onClose={()=>{if(!busy)close()}}>
    <form className="cr-correction" data-workspace-save-scope="" onSubmit={event=>{event.preventDefault();void submit()}}
      onKeyDown={event=>{if(event.key==='F3'){event.preventDefault();event.stopPropagation();if(!event.repeat)void submit()}}}>
      {reverse?<p>{t('reverseQuestion')}</p>:<>
        <DualCalendarInput language={language} value={date} onChange={setDate} disabled={busy}/>
        {receipt.lines.map(line=><label className="cr-correction-amount" key={line.id}><span>{line.lineNumber} · {t(line.method)}</span>
          <GroupedNumberInput aria-label={t('amount')+' '+line.lineNumber} value={amounts[line.id]} min={1} step={1} disabled={busy}
            onValueChange={amount=>setAmounts(current=>({...current,[line.id]:amount}))}/></label>)}
      </>}
      <label><span>{t('changeReason')}</span><textarea autoFocus={reverse} required maxLength={500} value={reason} disabled={busy}
        onChange={event=>setReason(event.target.value)}/></label>
      {error&&<p role="alert">{error}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit" data-save-action="" className="primary" disabled={busy}>{t(reverse?'reverseReceipt':'save')} (F3)</button>
        <button type="button" disabled={busy} onClick={close}>{t('cancel')}</button>
      </div>
    </form>
  </FormDocumentDialog>
}
