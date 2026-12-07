import { useState } from 'react'
import type { Language } from '../i18n'
import { FormDocumentHeader } from '../components/base-form/FormDocumentHeader'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { TradeReportTable, reportColumn, type ReportRow } from './TradeReportTable'
import { TradeReportDialog, reportAppearance } from './TradeReportDialog'

const states = [
  ['', 'همهٔ چک‌ها'], ['cashbox', 'در صندوق'], ['bank', 'نزد بانک'], ['collected', 'وصول‌شده'], ['spent', 'خرج‌شده'],
]
const columns = [
  reportColumn('number', 'شماره چک'), reportColumn('sayad', 'شناسه صیاد'), reportColumn('owner', 'صاحب چک'),
  reportColumn('bank', 'بانک'), reportColumn('amount', 'مبلغ (ریال)', 'number'), reportColumn('state', 'وضعیت'),
  reportColumn('received', 'تاریخ دریافت', 'date'), reportColumn('due', 'سررسید', 'date'),
]
const history = [
  reportColumn('date', 'تاریخ عملیات', 'date'), reportColumn('operation', 'عملیات'),
  reportColumn('person', 'شخص مرتبط'), reportColumn('document', 'شماره سند'), reportColumn('note', 'شرح', 'text', 260),
]
const operations: Record<string, string> = {
  Received: 'دریافت', InCashbox: 'ورود به صندوق', Deposited: 'تحویل به بانک', Collected: 'وصول',
  TransferredToThirdParty: 'واگذاری', Bounced: 'برگشت', Returned: 'عودت', Replaced: 'جایگزینی', Cancelled: 'ابطال',
}

export default function CheckCirculationReport({ language }: { language: Language }) {
  const [state, setState] = useState('')
  const [selected, setSelected] = useState<ReportRow | null>(null)
  const [detail, setDetail] = useState<ReportRow>()
  return <OperationalFormFrame formId="check-circulation" title="گردش چک‌ها" language={language} permissions={reportAppearance} nativeLayout frameNativeLayout>
    {controls => <section className="trade-balance-report" dir="rtl"
      onKeyDown={event => {
        if (event.key === 'Enter' && selected && (event.target as HTMLElement).matches('.base-grid-table-wrap')) {
          event.preventDefault()
          setDetail(selected)
        }
      }}>
      <FormDocumentHeader title="گردش چک‌ها" style={controls.headerStyle} actions={<>
        <label>وضعیت چک <select value={state} onChange={event => { setSelected(null); setState(event.target.value) }}>
          {states.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
        {controls.actions}
      </>} />
      {controls.tools}
      <TradeReportTable key={state} id="trade-checks" title={states.find(([value]) => value === state)![1]}
        path={'checks/circulation/query?state=' + state} columns={columns} language={language} select={setSelected} open={setDetail}
        render={(row, key) => key === 'number' ? <button className="invoice-number-link" type="button" onClick={() => setDetail(row)}>{row.number}</button> : undefined} />
      {detail && <TradeReportDialog id="trade-check-history-report" title={'ریز گردش چک · ' + detail.number} language={language} onClose={() => setDetail(undefined)}>
        <TradeReportTable id="trade-check-history" title="ترتیب عملیات چک" path={'checks/' + detail.id + '/circulation/query'}
          columns={history} language={language} render={(row, key) => key === 'operation' ? operations[String(row.operation)] ?? row.operation : undefined} />
      </TradeReportDialog>}
    </section>}
  </OperationalFormFrame>
}
