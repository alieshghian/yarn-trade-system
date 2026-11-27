import { createRoot } from 'react-dom/client'
import { BaseFormGridBoundary, type GridColumn } from './global-trade/BaseFormGridBoundary'
import './global-trade/grid-theme.css'

export function mountLaboratoryGrid<Row>(
  host: HTMLElement,
  columns: GridColumn<Row>[],
  getRowId: (row: Row) => string,
  onChoose: (row: Row) => void,
  onSelect: (row: Row | null) => void
) {
  const root = createRoot(host)
  return {
    render(rows: Row[], selectedRowId: string | null, resetRequest: number) {
      root.render(<BaseFormGridBoundary
        rows={rows}
        recordWorkbench
        fillViewport
        columns={columns}
        title="فهرست کالاها"
        gridId="production-product-catalog"
        language="fa"
        columnPreferencesStorageKey="pricing.production-product-catalog.columns"
        selectedRowId={selectedRowId}
        resetRequest={resetRequest}
        onRowDoubleClick={onChoose}
        onRowSelectionChange={onSelect}
        renderCell={(row, columnId) => columnId === 'choose'
          ? <button type="button" className="record-choose" data-choose-product={getRowId(row)}
              onClick={event => { event.stopPropagation(); onChoose(row) }}>انتخاب</button>
          : columns.find(column => column.id === columnId)?.value(row)?.toString()}
      />)
    }
  }
}
