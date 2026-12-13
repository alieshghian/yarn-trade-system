import { Profiler, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LaboratoryEntryGrid, type DemoGridSettings } from '../src/components/base-form/LaboratoryEntryGrid'
import type { FormSchemaTable } from '../src/components/base-form/formSchema'
import type { GridColumn } from '../src/components/base-form/BaseFormGridBoundary'

const fields = ['billOfLading', 'containerNumber', 'yarn', 'netWeight', 'grossWeight', 'cbm', 'lineAmount'] as const
const table = { id: 'demo.items', title: { fa: 'اقلام فاکتور مصنوعی', en: 'Synthetic invoice items' } } as FormSchemaTable
const host = document.createElement('section')
host.className = 'laboratory-entry-invoice'
host.dataset.shipmentPerformanceInvoice = ''
Object.assign(host.style, { position: 'fixed', inset: '20px', background: 'white', zIndex: '10000', overflow: 'auto' })
document.body.append(host)
const root = createRoot(host)
const context = { id: 'draft', number: 'SYNTHETIC', supplier: 'Synthetic', others: [] }

export function mountInvoice(count: number, editable: boolean, interactive = false, validateHiddenRow = false) {
  const rows = Array.from({ length: count }, (_, index) => {
    const container = Math.floor(index / 5)
    return { id: 'item-' + index, billOfLading: 'BL-' + Math.floor(container / 4),
      containerNumber: 'BOX-' + container, equipmentType: '40HC', yarn: 'Synthetic yarn',
      packageCount: 1, netWeight: 35, grossWeight: 40, cbm: 0.1, unitPriceCNY: 2,
      ...(interactive || validateHiddenRow ? { yarnItemId: 'fixture-yarn', yarnCode: 'TEST' } : {}),
      ...(validateHiddenRow ? { packaging: 'کارتن', transportMode: 'SEA', cbmPerTon: 3, grossWeight: index === count - 1 ? 10 : 40 } : {}) }
  })
  const columns: GridColumn<DemoGridSettings['rows'][number]>[] = fields.map(id => ({
    id, label: id, width: id === 'billOfLading' ? 350 : 150, type: 'text', value: row => row[id],
  }))
  const review = { current: null as (() => import('../src/components/base-form/LaboratoryEntryGrid').InvoiceRowProblem[]) | null }
  const reveal = {current:null as ((issue:import('../src/components/base-form/LaboratoryEntryGrid').InvoiceRowProblem)=>void)|null}
  const shipmentContext = validateHiddenRow ? { ...context, saveReview: review, revealSaveIssue:reveal, validateShipmentRoster: async () => {} } : context
  const stats = { commits: 0, renderMs: 0, mountMs: 0, rowCount: 0, gross: '', review: () => review.current?.() ?? [], reveal: () => {const issue=review.current?.().find(item=>item.id===`item-${count-1}`);if(issue)reveal.current?.(issue)} }
  const productLookup = interactive ? {
    Control: ({ displayItem }: import('../src/components/base-form/SystemLookup').SystemLookupProps) =>
      <input data-field="fixture-yarn" defaultValue={displayItem?.name} />,
    source: {
      id: 'fixture-yarn', title: { fa: 'نخ آزمون', en: 'Fixture yarn', zh: 'Fixture yarn' },
      viewPermission: '', search: async () => ({ items: [], total: 0, page: 1, pageSize: 1 }),
      byId: async () => ({ id: 'fixture-yarn', code: 'TEST', name: 'Synthetic yarn' }),
    },
  } : undefined
  function Invoice() {
    const [demo, setDemo] = useState<DemoGridSettings>({ rows, invoiceSummary: true, transportModes: true, editors: {} })
    return <Profiler id="invoice" onRender={(_, phase, duration) => {
      if (phase === 'mount') stats.mountMs += duration
      stats.commits++
      stats.renderMs += duration
      stats.rowCount = demo.rows.length
      stats.gross = String(demo.rows[0]?.grossWeight ?? '')
    }}>
      <LaboratoryEntryGrid table={table} demo={demo} onChange={setDemo} editable={editable}
        rows={rows} columns={columns} language="fa" gridId="shipment-performance-invoice" shipmentContext={shipmentContext}
        productLookup={productLookup} />
    </Profiler>
  }
  root.render(<Invoice />)
  return stats
}

export function unmountInvoice() {
  root.unmount()
  host.remove()
}
