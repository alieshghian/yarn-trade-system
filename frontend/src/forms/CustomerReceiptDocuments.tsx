import {useCallback,useEffect,useState} from 'react'
import type {Language} from '../i18n'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {listPhotos, readPhoto,type PhotoInfo} from './CustomerReceiptApi'
import {isCheck,persianDate,type Receipt,type ReceiptSummary,type SavedLine} from './CustomerReceiptModel'
import type {Translate} from './CustomerReceiptLabels'

import {apiRequest,currentUserKey} from '../api'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'

export function ReceiptDirectory({language,saleId,t,open,close}:{language:Language;saleId?:string;t:Translate;open:(id:string)=>void;close:()=>void}) {
  const columns:GridColumn<ReceiptSummary>[]=[
    {id:'documentNumber',label:t('number'),type:'text',width:150,value:r=>r.documentNumber},
    {id:'documentDate',label:t('date'),type:'date',width:140,value:r=>r.documentDate},
    {id:'customerName',label:t('buyer'),type:'text',width:180,value:r=>r.customerName},
    {id:'saleNumber',label:t('sale'),type:'text',width:160,value:r=>r.saleNumber??''},
    {id:'totalIRR',label:t('total'),type:'number',width:185,value:r=>Number.isSafeInteger(r.totalIRR)?r.totalIRR:r.totalIRRExact??r.totalIRR}
  ]
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>{
    const scope=saleId?'?saleId='+encodeURIComponent(saleId):''
    return apiRequest<GridPage<ReceiptSummary>>('/api/finance/customer-receipts/query'+scope,
      {method:'POST',body:JSON.stringify(request),signal})
  },[saleId])
  return <FormDocumentDialog language={language} title={t('list')} panelClassName="invoice-directory" onClose={close}>
    <BaseFormGridBoundary title={t('list')} rows={[]} columns={columns} language={language} fillViewport
      gridId="customer-receipt-directory" columnPreferencesStorageKey={currentUserKey()+':customer-receipt-directory'}
      remoteQuery={query} operational={{allowColumnReordering:true,protectExportSnapshot:true}}
      onRowDoubleClick={row=>open(row.id)} renderCell={(row,column)=>{
        if(column==='documentNumber')return <button type="button" className="invoice-number-link" onClick={()=>open(row.id)}>{row.documentNumber}</button>
        if(column==='documentDate')return persianDate(row.documentDate)
        if(column==='totalIRR')return BigInt(row.totalIRRExact??row.totalIRR).toLocaleString(language)
        return column==='customerName'?row.customerName:row.saleNumber
      }}/>
  </FormDocumentDialog>
}
function CheckPhotos({checkId,language,t,close}:{checkId:string;language:Language;t:Translate;close:()=>void}) {
  const [items,setItems]=useState<PhotoInfo[]>(),[selected,setSelected]=useState(''),[url,setUrl]=useState(''),[error,setError]=useState('')
  useEffect(()=>{
    const request=new AbortController()
    listPhotos(checkId,request.signal).then(result=>{
      if(!request.signal.aborted){setItems(result);setSelected(result[0]?.id??'')}
    }).catch(e=>{if(!request.signal.aborted)setError(e.message)})
    return ()=>request.abort()
  },[checkId])
  useEffect(()=>{
    const request=new AbortController();let objectUrl=''
    setUrl('');setError('')
    if(selected)readPhoto(checkId,selected,request.signal).then(result=>{
      if(!request.signal.aborted){objectUrl=URL.createObjectURL(result.blob);setUrl(objectUrl)}
    }).catch(e=>{if(!request.signal.aborted)setError(e.message)})
    return ()=>{request.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[checkId,selected])
  return <FormDocumentDialog language={language} title={t('photo')} onClose={close}><div className="cr-preview">
    {items?.map(photo=><button type="button" key={photo.id} onClick={()=>setSelected(photo.id)}>{photo.originalFileName}</button>)}
    {items?.length===0&&<output>—</output>}{url&&<img src={url} alt={items?.find(i=>i.id===selected)?.originalFileName}/>}
    {error&&<p role="alert">{error}</p>}
  </div></FormDocumentDialog>
}
export function PostedLines({receipt,t,language}:{receipt:Receipt;t:Translate;language:Language}) {
  const [check,setCheck]=useState('')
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
    {id:'description',label:t('description'),type:'text',width:160,value:r=>r.description},
    {id:'photo',label:t('photo'),type:'text',width:100,value:()=>''}
  ]
  return <><BaseFormGridBoundary rows={receipt.lines} columns={columns} language={language} title={t('lines')}
    gridId="customer-receipt-posted-lines" columnPreferencesStorageKey="customer-receipt-posted-lines" fillViewport
    operational={{allowColumnReordering:true}} renderCell={(row,key)=>key==='photo'&&isCheck(row.method)&&row.checkId
      ? <button type="button" onClick={()=>setCheck(row.checkId!)}>{t('photoView')}</button>
      : key==='amount'?BigInt(row.amountIRRExact??row.amountIRR).toLocaleString(language)
      : columns.find(col=>col.id===key)?.value(row)?.toLocaleString(language)}/>
    {check&&<CheckPhotos checkId={check} language={language} t={t} close={()=>setCheck('')}/>}</>
}
