import { currentUserKey } from '../api'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { text, type Language } from '../i18n'
import { formatPersianDate } from '../persianDate'

export type DashboardPurchase = {
  id: string
  internalNumber: string
  externalInvoiceNumber?: string
  invoiceDate: string
  totalNetWeight: number
  grandTotal: number
  status: string
}

const demoPurchases: DashboardPurchase[] = [
  { id: 'demo-3', internalNumber: 'PUR-2024-003', externalInvoiceNumber: '2024LCS031', invoiceDate: '2024-11-18', totalNetWeight: 43643.7, grandTotal: 76848.54, status: 'Posted' },
  { id: 'demo-2', internalNumber: 'PUR-2024-002', externalInvoiceNumber: '2024LCS030', invoiceDate: '2024-11-09', totalNetWeight: 49746.7, grandTotal: 126914.77, status: 'Posted' },
  { id: 'demo-1', internalNumber: 'PUR-2024-001', externalInvoiceNumber: '2024LCS022', invoiceDate: '2024-09-29', totalNetWeight: 52035.9, grandTotal: 127931.03, status: 'Draft' },
]
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const gridOptions = { allowColumnReordering: true, clearColumnFilters: true, intrinsicToolbarHeight: true }

export default function DashboardPurchasesGrid({ rows, language, demoMode }: {
  rows: DashboardPurchase[]; language: Language; demoMode: boolean
}) {
  const t = text[language]
  const status = (row: DashboardPurchase) => row.status === 'Draft' ? t.draft : t.posted
  const columns: GridColumn<DashboardPurchase>[] = [
    { id: 'internalNumber', label: t.internalNo, width: 120, type: 'text', value: row => row.internalNumber },
    { id: 'externalInvoiceNumber', label: t.invoiceNo, width: 120, type: 'text', value: row => row.externalInvoiceNumber },
    { id: 'invoiceDate', label: t.date, width: 115, type: 'text', value: row => formatPersianDate(row.invoiceDate) },
    { id: 'totalNetWeight', label: t.netWeight, width: 120, type: 'number', value: row => row.totalNetWeight },
    { id: 'grandTotal', label: t.total, width: 125, type: 'number', value: row => row.grandTotal },
    { id: 'status', label: t.status, width: 95, type: 'text', value: status },
  ]
  return <div className="dashboard-purchases-grid">
    <BaseFormGridBoundary gridId="dashboard-recent-purchases" title={t.recentPurchases} language={language} fillViewport
      rows={demoMode && rows.length === 0 ? demoPurchases : rows} columns={columns} operational={gridOptions}
      columnPreferencesStorageKey={'dashboard-recent-purchases:' + currentUserKey()}
      renderCell={(row, id) => {
        if (id === 'status') return <span className={`status ${row.status.toLowerCase()}`}>{status(row)}</span>
        if (id === 'totalNetWeight') return amount.format(row.totalNetWeight) + ' kg'
        if (id === 'grandTotal') return '$' + amount.format(row.grandTotal)
        return <span className="mono">{columns.find(column => column.id === id)?.value(row)?.toString() || '—'}</span>
      }} />
  </div>
}
