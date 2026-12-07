import {useEffect, useState} from 'react'
import {apiRequest, currentUserKey} from '../api'
import type {Language} from '../i18n'
import {BaseFormGridBoundary, type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import DispatchEvidence from './DispatchEvidence'

type Pick = {lineNumber:number;orderLineNumber:number;warehouse:string;packages:number;netKg:number}
type Details = {
  header:{stage:string;releaseNumber:string}; items:{lineNumber:number;code:string;color:string}[];
  picked:Pick[]; canUploadEvidence?:boolean
}
type Row = Pick & {id:string;code:string;color:string}
const columns:GridColumn<Row>[] = [
  {id:'code',label:'کد کالا',type:'text',width:120,value:row=>row.code},
  {id:'color',label:'رنگ',type:'text',width:110,value:row=>row.color},
  {id:'warehouse',label:'انبار مبدأ',type:'text',width:200,value:row=>row.warehouse},
  {id:'packages',label:'تعداد بسته',type:'number',width:125,value:row=>row.packages},
  {id:'netKg',label:'وزن خالص واقعی',type:'number',width:150,value:row=>row.netKg},
]

export default function SaleDispatchDetails({orderId,language,onEvidenceChange}:{
  orderId:string; language:Language; onEvidenceChange:()=>void
}) {
  const [detail,setDetail]=useState<Details>(),[error,setError]=useState(''),[evidence,setEvidence]=useState(false)
  useEffect(()=>{
    const request=new AbortController()
    void apiRequest<Details>('/api/dispatch-orders/'+orderId,{signal:request.signal})
      .then(setDetail).catch(reason=>{if(!request.signal.aborted)setError(reason.message)})
    return ()=>request.abort()
  },[orderId])
  if(error)return <p role="alert">{error}</p>
  if(!detail)return <p role="status">در حال بازخوانی حواله…</p>
  const items=new Map(detail.items.map(item=>[item.lineNumber,item]))
  const rows=detail.picked.map(row=>({ ...row,id:String(row.lineNumber),code:items.get(row.orderLineNumber)?.code??'',
    color:items.get(row.orderLineNumber)?.color??'' }))
  const hasEvidence=detail.header.stage==='Issued'||detail.header.stage==='Reversed'
  return <>
    <BaseFormGridBoundary title="ریز بسته‌ها و مبدأ حواله" gridId="sale-dispatch-picks" language={language} rows={rows}
      columns={columns} operational={{allowColumnReordering:true}} columnPreferencesStorageKey={currentUserKey()+':sale-dispatch-picks'}/>
    {hasEvidence&&<button type="button" onClick={()=>setEvidence(true)}>مدرک خروج انبار</button>}
    {evidence&&<DispatchEvidence orderId={orderId} number={detail.header.releaseNumber} language={language}
      canUpload={!!detail.canUploadEvidence} onChanged={onEvidenceChange} onClose={()=>setEvidence(false)}/>}
  </>
}
