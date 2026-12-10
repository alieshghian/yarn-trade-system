import { createRoot } from 'react-dom/client'
import { useState, type ReactNode } from 'react'
import { BaseFormGridBoundary, type GridColumn } from './global-trade/BaseFormGridBoundary'
import { OperationalGridCustomizationContext, type OperationalGridLayout } from './global-trade/operationalGridCustomization'
import { gridDisplayValue, type GridPage, type GridQuery } from './global-trade/excelGrid'
import './global-trade/grid-theme.css'
export { choiceMatches, mountLookupSearch } from './lookup-controls'
export { mountRecordEditor } from './record-editor'
export { mountFormAppearance } from './form-appearance'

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
  onSelect: (row: Row | null, interacted?: boolean) => void,
  remoteQuery: (query: GridQuery, signal?: AbortSignal) => Promise<GridPage<Row>>,
  grid: { title: string; id: string; pageSize?: number; searchTypingDefault?: 'fa' | 'en'; colorStatus?: boolean; legacyBadge?: (row: Row) => string | undefined; cellTitle?: (row: Row, columnId: string) => string | undefined; bomCode?: (row: Row) => { digitIndex?: number | null; standard?: boolean }; initialQuery?: Partial<GridQuery>; initialScrollTop?: number } = { title: "فهرست پارچه‌ها", id: "production-product-catalog" }
) {
  const outputTemplate = host.querySelector<HTMLTemplateElement>('template[data-grid-output-actions]')
  const attachOutputActions = (slot: HTMLDivElement | null) => {
    if (slot && outputTemplate) slot.replaceChildren(outputTemplate.content.cloneNode(true))
  }
  const root = createRoot(host)
  const emptyRows: Row[] = []
  const storage = (host.closest('form')?.dataset.preferencesKey ?? 'pricing') + '.grid'
  return {
    render(selectedRowId: string | null, resetRequest: number, focusSelectedRowRequest?: number, remoteQueryScope?: string) {
      root.render(<TablePresentation storage={storage}><BaseFormGridBoundary
        rows={emptyRows}
        remoteQuery={remoteQuery}
        remotePageSize={grid.pageSize}
        remoteQueryScope={remoteQueryScope}
        autoSelectFirstRow
        recordWorkbench
        renderCell={grid.colorStatus || grid.legacyBadge || grid.cellTitle || grid.bomCode ? (row, id) => {
          const value = gridDisplayValue(columns.find(col => col.id === id)?.value(row) ?? '')
          const legacy = id === 'status' ? grid.legacyBadge?.(row) : undefined
          if (legacy)
            return <span className="fabric-status-with-legacy">{value}<span className="production-workflow-status" data-status={legacy}>{legacy}</span></span>
          if (grid.colorStatus && id === 'status')
            return <span className="production-workflow-status" data-status={value}>{value === 'قطعی' ? '✓ ' : ''}{value}</span>
          if (grid.bomCode && id === 'code') {
            const { digitIndex: index, standard } = grid.bomCode(row)
            if (index == null || index < 0 || index >= value.length)
              return <bdi dir="ltr" className="production-fabric-code"><strong>{value}</strong></bdi>
            const suffix = value.slice(index + 1)
            return <bdi dir="ltr" className="production-fabric-code" data-standard-bom-code={standard || undefined}><strong>{value.slice(0, index)}</strong><span className="production-bom-digit">{value[index]}</span>{suffix && (standard ? <span className="production-code-suffix">{suffix}</span> : <strong>{suffix}</strong>)}</bdi>
          }
          const title = grid.cellTitle?.(row, id)
          return title ? <span title={title}>{value}</span> : value
        } : undefined}
        exportActions={outputTemplate && <div ref={attachOutputActions} />}
        columns={columns}
        title={grid.title}
        gridId={grid.id}
        searchTypingDefault={grid.searchTypingDefault}
        language="fa"
        columnPreferencesStorageKey={storage + '.columns'}
        selectedRowId={selectedRowId}
        initialQuery={grid.initialQuery}
        initialScrollTop={grid.initialScrollTop}
        focusSelectedRowRequest={focusSelectedRowRequest}
        resetRequest={resetRequest}
        onRowDoubleClick={onChoose}
        onRowSelectionChange={onSelect}
      /></TablePresentation>)
    }
  }
}
