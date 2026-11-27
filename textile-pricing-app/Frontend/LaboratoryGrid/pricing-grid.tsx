import { createRoot } from 'react-dom/client'
import { useState, type ReactNode } from 'react'
import { BaseFormGridBoundary, type GridColumn } from './global-trade/BaseFormGridBoundary'
import { OperationalGridCustomizationContext, type OperationalGridLayout } from './global-trade/operationalGridCustomization'
import './global-trade/grid-theme.css'
export { mountRecordEditor } from './record-editor'

function TablePresentation({ storage, children }: { storage: string; children: ReactNode }) {
  const [layouts, setLayouts] = useState<Record<string, OperationalGridLayout>>(() => {
    try { return JSON.parse(localStorage.getItem(storage) ?? '{}') ?? {} }
    catch { return {} }
  })
  return <OperationalGridCustomizationContext.Provider value={{
    settingsOpen: false, canResize: true, canResizeSplit: false, layouts, updateEditorRatio: () => {},
    updateLayout: (id, patch) => setLayouts(current => {
      const next = { ...current, [id]: { ...current[id], ...patch } }
      try { localStorage.setItem(storage, JSON.stringify(next)) } catch { /* Keep current layout in memory. */ }
      return next
    })
  }}>{children}</OperationalGridCustomizationContext.Provider>
}

export function mountLaboratoryGrid<Row>(
  host: HTMLElement,
  columns: GridColumn<Row>[],
  getRowId: (row: Row) => string,
  onChoose: (row: Row) => void,
  onSelect: (row: Row | null) => void
) {
  const root = createRoot(host)
  const storage = (host.closest('form')?.dataset.preferencesKey ?? 'pricing') + '.grid'
  return {
    render(rows: Row[], selectedRowId: string | null, resetRequest: number) {
      root.render(<TablePresentation storage={storage}><BaseFormGridBoundary
        rows={rows}
        recordWorkbench
        fillViewport
        columns={columns}
        title="فهرست کالاها"
        gridId="production-product-catalog"
        language="fa"
        columnPreferencesStorageKey={storage + '.columns'}
        selectedRowId={selectedRowId}
        resetRequest={resetRequest}
        onRowDoubleClick={onChoose}
        onRowSelectionChange={onSelect}
        renderCell={(row, columnId) => columnId === 'choose'
          ? <button type="button" className="record-choose" data-choose-product={getRowId(row)}
              onClick={event => { event.stopPropagation(); onChoose(row) }}>انتخاب</button>
          : columns.find(column => column.id === columnId)?.value(row)?.toString()}
      /></TablePresentation>)
    }
  }
}
