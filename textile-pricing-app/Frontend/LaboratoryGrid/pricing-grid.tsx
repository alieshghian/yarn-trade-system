import { createRoot } from 'react-dom/client'
import { useState, type ReactNode } from 'react'
import { BaseFormGridBoundary, type GridColumn } from './global-trade/BaseFormGridBoundary'
import { OperationalGridCustomizationContext, type OperationalGridLayout } from './global-trade/operationalGridCustomization'
import type { GridPage, GridQuery } from './global-trade/excelGrid'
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
      const previous = current[id]
      const next = { ...current, [id]: { ...previous, ...patch,
        columnWidths: patch.columnWidths ? { ...previous?.columnWidths, ...patch.columnWidths } : previous?.columnWidths
      } }
      try { localStorage.setItem(storage, JSON.stringify(next)) } catch { /* Keep current layout in memory. */ }
      return next
    })
  }}>{children}</OperationalGridCustomizationContext.Provider>
}

export function mountLaboratoryGrid<Row>(
  host: HTMLElement,
  columns: GridColumn<Row>[],
  onChoose: (() => void) | undefined,
  onSelect: (row: Row | null) => void,
  remoteQuery: (query: GridQuery, signal?: AbortSignal) => Promise<GridPage<Row>>,
  grid = { title: "فهرست پارچه‌ها", id: "production-product-catalog" }
) {
  const root = createRoot(host)
  const emptyRows: Row[] = []
  const storage = (host.closest('form')?.dataset.preferencesKey ?? 'pricing') + '.grid'
  return {
    render(selectedRowId: string | null, resetRequest: number, focusSelectedRowRequest?: number) {
      root.render(<TablePresentation storage={storage}><BaseFormGridBoundary
        rows={emptyRows}
        remoteQuery={remoteQuery}
        autoSelectFirstRow
        recordWorkbench
        columns={columns}
        title={grid.title}
        gridId={grid.id}
        language="fa"
        columnPreferencesStorageKey={storage + '.columns'}
        selectedRowId={selectedRowId}
        focusSelectedRowRequest={focusSelectedRowRequest}
        resetRequest={resetRequest}
        onRowDoubleClick={onChoose}
        onRowSelectionChange={onSelect}
      /></TablePresentation>)
    }
  }
}
