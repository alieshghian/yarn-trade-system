import {useEffect, useState} from 'react'
import {apiRequest, currentUserKey} from '../api'
import type {Language} from '../i18n'
import {BaseFormGridBoundary, type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import {groupNumber} from '../components/base-form/groupedNumber'

type Share = {partnerId:string; name:string; entryType:string; debitIRR:string; creditIRR:string}
type Accounting = {
  status:'Draft'|'Posted'|'Reversed'; saleMode:'Cash'|'Credit'; hasProvisionalLines:boolean;
  cashIRR:string|null; creditIncreaseIRR:string|null; invoiceIRR:string|null;
  costUSD:string|null; costIRR:string|null; cashResultIRR:string|null; minRate:string|null; maxRate:string|null;
  receivedIRR:string; remainingIRR:string|null; canViewShares:boolean; shares:Share[]
}
const shareLabels:Record<string,string> = {CashProfit:'سهم سود نقدی',CashLoss:'سهم زیان نقدی',CreditIncrease:'سهم افزایش قیمت اعتباری',Reversal:'برگشت'}
const shareColumns:GridColumn<Share & {id:string}>[] = [
  {id:'name',label:'شریک',width:180,type:'text',value:row=>row.name},
  {id:'entryType',label:'نوع ثبت',width:180,type:'text',value:row=>shareLabels[row.entryType]??row.entryType},
  {id:'debitIRR',label:'بدهکار (ریال)',width:155,type:'number',value:row=>row.debitIRR},
  {id:'creditIRR',label:'بستانکار (ریال)',width:155,type:'number',value:row=>row.creditIRR},
]

export function SaleAccounting({saleId,version,language}:{saleId:string;version:string;language:Language}) {
  const [detail,setDetail]=useState<Accounting>()
  const [error,setError]=useState('')
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    setDetail(undefined)
    setError('')
    const request=new AbortController()
    void apiRequest<Accounting>('/api/sales/'+saleId+'/accounting',{signal:request.signal})
      .then(result=>{if(!request.signal.aborted)setDetail(result)})
      .catch(reason=>{if(!request.signal.aborted)setError(reason.message)})
    return ()=>request.abort()
  },[saleId,version,reload])
  if(error)return <div role="alert">{error} <button type="button" onClick={()=>setReload(value=>value+1)}>بازخوانی</button></div>
  if(!detail)return <p role="status">در حال خواندن اطلاعات مالی…</p>
  const values = [
    ['فروش نقدی (ریال)',detail.cashIRR],['افزایش قیمت اعتباری (ریال)',detail.creditIncreaseIRR],
    ['جمع فاکتور (ریال)',detail.invoiceIRR],['بهای تمام‌شده (دلار)',detail.costUSD],
    ['بهای تمام‌شده (ریال)',detail.costIRR],['سود یا زیان نقدی (ریال)',detail.cashResultIRR],
    ['دریافت ثبت‌شده (ریال)',detail.receivedIRR],['ماندهٔ فاکتور (ریال)',detail.remainingIRR],
  ]
  const rate=detail.minRate && (detail.minRate===detail.maxRate ? groupNumber(detail.minRate) :
    `${groupNumber(detail.minRate)} تا ${groupNumber(detail.maxRate??detail.minRate)}`)
  return <section aria-label="خلاصهٔ مالی فاکتور" className="sale-accounting-summary">
    <p>{detail.status==='Draft'?(detail.hasProvisionalLines?'علی‌الحساب':'در انتظار ثبت قطعی'):
      detail.status==='Reversed'?'برگشت‌خورده':detail.saleMode==='Credit'?'فروش اعتباری قطعی':'فروش نقدی قطعی'}</p>
    <dl>{values.map(([label,value])=><div key={label}><dt>{label}</dt><dd><bdi>{value===null?'—':groupNumber(value)}</bdi></dd></div>)}
      <div><dt>نرخ ثبت‌شدهٔ دلار به ریال</dt><dd><bdi>{rate||'—'}</bdi></dd></div>
    </dl>
    {detail.canViewShares&&detail.shares.length>0&&<BaseFormGridBoundary title="ثبت‌های حساب شرکا" gridId="sale-accounting-shares"
      language={language} rows={detail.shares.map(row=>({...row,id:row.partnerId+':'+row.entryType}))} columns={shareColumns}
      fillViewport operational={{allowColumnReordering:true}} columnPreferencesStorageKey={currentUserKey()+':sale-accounting-shares'}/>}
  </section>
}
