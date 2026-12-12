import { SystemDocumentNumber } from '../components/base-form/SystemDocumentNumber'
import {Field} from '../DefinitionControls'
import type {Language} from '../i18n'
import './invoiceWorkspace.css'

export function InvoiceOpeningFrame({sale,language}:{sale:boolean;language:Language}){
  const fa=language==='fa'
  const title=fa?(sale?'ثبت فروش نخ':'ثبت خرید نخ'):language==='zh'?(sale?'销售发票':'采购发票'):(sale?'Sales invoice':'Purchase invoice')
  return <section className="invoice-opening-frame" aria-busy="true" aria-label={title} dir={fa?'rtl':'ltr'}>
    <header className="invoice-sale-title"><strong>{title}</strong></header>
    <div className="invoice-sale-header"><Field label={fa?'تاریخ':language==='zh'?'日期':'Date'}><input disabled/></Field>
      <Field className='system-document-number-host' label={fa?'شماره':language==='zh'?'编号':'Number'}><SystemDocumentNumber label={fa?'شماره':language==='zh'?'编号':'Number'} value='' disabled/></Field>
      <Field label={fa?(sale?'مشتری':'تأمین‌کننده'):language==='zh'?(sale?'客户':'供应商'):(sale?'Customer':'Supplier')}><input disabled/></Field></div>
    <div className="invoice-sale-lines" role="status">{fa?'در حال دریافت فاکتور…':language==='zh'?'正在加载发票…':'Loading invoice…'}</div>
  </section>
}
