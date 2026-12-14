import { useState } from 'react'
import { apiRequest, hasPermission, withRowVersion } from '../api'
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
  CenterHandover:'تحویل به شرکت', CompanyAccepted:'تأیید تحویل شرکت',
  Received: 'دریافت', InCashbox: 'ورود به صندوق', Deposited: 'تحویل به بانک', Collected: 'وصول',
  TransferredToThirdParty: 'واگذاری', Bounced: 'برگشت', Returned: 'عودت', Replaced: 'جایگزینی', Cancelled: 'ابطال',
}

export default function CheckCirculationReport({ language }: { language: Language }) {
  const [state, setState] = useState('')
  const [selected, setSelected] = useState<ReportRow | null>(null)
  const [detail, setDetail] = useState<ReportRow>()
  const [revision,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const actions = !detail?.rowVersion || !hasPermission('checks.edit') || detail.custody==='Locked' ? [] :
    detail.custody && (!hasPermission('finance.post')||!hasPermission('finance.view')) ? [] :
    detail.custody==='Accept' ? (hasPermission('center.approve')?['CompanyAccepted']:[]) :
    detail.status==='Received' ? ['InCashbox'] :
    detail.status==='InCashbox' ? ['Deposited',...(detail.custody==='Center'&&hasPermission('center.transfer')?['CenterHandover']:[])] :
    detail.status==='Deposited' ? ['Collected','Bounced'] : detail.status==='Bounced'?['Deposited'] :
    detail.status==='TransferredToThirdParty'&&!detail.custody?['Returned']:[]
  async function move(action:string){
    if(!detail||busy||!window.confirm(operations[action]+' · '+detail.number+'؟'))return
    const handover=action==='CenterHandover'||action==='CompanyAccepted'
    setBusy(true)
    try{
      await apiRequest(withRowVersion('/api/finance/checks/'+detail.id+(handover?'/handover':'/transition'),String(detail.rowVersion)),
        {method:'POST',body:handover?undefined:JSON.stringify({toStatus:action})})
      setDetail(undefined);setSelected(null);refresh(n=>n+1)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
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
      <TradeReportTable key={state+revision} id="trade-checks" title={states.find(([value]) => value === state)![1]}
        path={'checks/circulation/query?state=' + state} columns={columns} language={language} select={setSelected} open={setDetail}
        render={(row, key) => key === 'number' ? <button className="invoice-number-link" type="button" onClick={() => setDetail(row)}>{row.number}</button> : undefined} />
      {detail && <TradeReportDialog id="trade-check-history-report" title={'ریز گردش چک · ' + detail.number} language={language} onClose={() => {if(!busy){setDetail(undefined);setError('')}}}>
        {error&&<p role="alert">{error}</p>}
        {actions.map(action=><button type="button" disabled={busy} key={action} onClick={()=>void move(action)}>{operations[action]}</button>)}
        <TradeReportTable id="trade-check-history" title="ترتیب عملیات چک" path={'checks/' + detail.id + '/circulation/query'}
          columns={history} language={language} render={(row, key) => key === 'operation' ? operations[String(row.operation)] ?? row.operation : undefined} />
      </TradeReportDialog>}
    </section>}
  </OperationalFormFrame>
}
