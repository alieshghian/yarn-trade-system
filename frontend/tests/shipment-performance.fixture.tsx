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

export function mountInvoice(count: number, editable: boolean) {
  const rows = Array.from({ length: count }, (_, index) => {
    const container = Math.floor(index / 5)
    return { id: 'item-' + index, billOfLading: 'BL-' + Math.floor(container / 4),
      containerNumber: 'BOX-' + container, equipmentType: '40HC', yarn: 'Synthetic yarn',
      packageCount: 1, netWeight: 35, grossWeight: 40, cbm: 0.1, unitPriceCNY: 2 }
  })
  const columns: GridColumn<DemoGridSettings['rows'][number]>[] = fields.map(id => ({
    id, label: id, width: id === 'billOfLading' ? 350 : 150, type: 'text', value: row => row[id],
  }))
  const stats = { commits: 0, renderMs: 0 }
  function Invoice() {
    const [demo, setDemo] = useState<DemoGridSettings>({ rows, invoiceSummary: true, transportModes: true, editors: {} })
    return <Profiler id="invoice" onRender={(_, __, duration) => {
      stats.commits++
      stats.renderMs += duration
    }}>
      <LaboratoryEntryGrid table={table} demo={demo} onChange={setDemo} editable={editable}
        rows={rows} columns={columns} language="fa" gridId="shipment-performance-invoice" shipmentContext={context} />
    </Profiler>
  }
  root.render(<Invoice />)
  return stats
}

export function unmountInvoice() {
  root.unmount()
  host.remove()
}
