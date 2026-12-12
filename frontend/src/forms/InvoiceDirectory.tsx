import {useCallback} from 'react'
import {apiRequest,currentUserKey} from '../api'
import type {Language} from '../i18n'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'
import {BaseFormGridBoundary,type GridColumn} from '../components/base-form/BaseFormGridBoundary'
import type {GridPage,GridQuery} from '../components/base-form/excelGrid'
import {formatPersianDate} from '../persianDate'
import type {PurchaseEntryKind} from './purchaseEntryKind'
import './invoiceWorkspace.css'

export type InvoiceDirection='first'|'last'|'previous'|'next'
type Kind='purchase'|'sale'
const endpoint=(kind:Kind)=>kind==='sale'?'/api/sales':'/api/yarn-purchase-phase1'
export async function neighbor(kind:Kind,direction:InvoiceDirection,anchor:string|null,signal:AbortSignal,purchaseKind?:PurchaseEntryKind){
  const params=new URLSearchParams({direction})
  if(anchor)params.set('anchor',anchor)
  if(kind==='purchase' && purchaseKind)params.set('kind',purchaseKind)
  const result=await apiRequest<{id:string|null}>(endpoint(kind)+'/navigate?'+params,{signal})
  return result.id
}
type Row={id:string;number:string;date:string;buyer:string;reference:string;totalIRR:number}

export function InvoiceDirectory({kind,language,choose,close,issuedOnly=false,purchaseKind}:{issuedOnly?:boolean;kind:Kind;language:Language;choose:(id:string)=>void;close:()=>void;purchaseKind?:PurchaseEntryKind}){
  const sale=kind==='sale'
  const columns:GridColumn<Row>[]=[
    {id:'number',label:'شماره فاکتور',type:'text',width:120,value:r=>r.number},
    {id:'date',label:'تاریخ',type:'date',width:125,value:r=>r.date},
    {id:'buyer',label:sale?'مشتری':'تأمین‌کننده',type:'text',width:180,value:r=>r.buyer},
    ...(sale?[{id:'totalIRR',label:'مبلغ (ریال)',type:'number' as const,width:150,value:(r:Row)=>r.totalIRR}]:
      [{id:'reference',label:'شماره بارنامه',type:'text' as const,width:160,value:(r:Row)=>r.reference}])]
  const query=useCallback((request:GridQuery,signal?:AbortSignal)=>apiRequest<GridPage<Row>>(endpoint(kind)+
    (sale?(issuedOnly?'/query?issuedOnly=true':'/query'):purchaseKind?'/directory?kind='+purchaseKind:'/directory'),{
    method:'POST',body:JSON.stringify(request),signal}),[kind,sale,issuedOnly,purchaseKind])
  return <FormDocumentDialog title={issuedOnly?'انتخاب حوالهٔ خروج برای صدور فاکتور':sale?'جست‌وجوی فاکتور فروش':'جست‌وجوی فاکتور خرید'} language={language} panelClassName="invoice-directory" onClose={close}>
    <BaseFormGridBoundary gridId={kind+'-invoice-directory'} columns={columns} language={language} rows={[]} remoteQuery={query} fillViewport
      renderCell={(row,key)=>key==='number'?<button className="invoice-number-link" type="button" onClick={()=>choose(row.id)}>{row.number}</button>:
        key==='date'?formatPersianDate(row.date):String(columns.find(c=>c.id===key)?.value(row)??'')}
      onRowDoubleClick={row=>choose(row.id)} columnPreferencesStorageKey={currentUserKey()+':'+kind+':directory'}
      operational={{allowColumnReordering:true,protectExportSnapshot:true}}/>
  </FormDocumentDialog>
}
