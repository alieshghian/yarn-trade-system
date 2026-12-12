import { useCallback, useState } from 'react'
import { apiRequest, currentUserKey } from '../api'
import type { Language } from '../i18n'
import { BaseFormGridBoundary, type GridColumn, type BaseFormGridBoundaryProps } from '../components/base-form/BaseFormGridBoundary'
import { gridDisplayValue, type GridPage, type GridQuery } from '../components/base-form/excelGrid'
import { formatPersianDate } from '../persianDate'
import type { GridToolbarSettings } from '../components/base-form/gridToolbarLayout'
import { LedgerToolbarTotals } from '../components/base-form/LedgerToolbarTotals'

export type ReportRow = { id: string } & Record<string, string | number | null>
export const reportColumn = (id: string, label: string, type: GridColumn<ReportRow>['type'] = 'text', width = 145): GridColumn<ReportRow> =>
  ({ id, label, type, width, value: row => row[id] ?? '' })

type ReportPage = GridPage<ReportRow> & { totals?: Record<string, number>; filteredTotals?: Record<string, number> }

export function TradeReportTable({ id, preferencesId = id, title, path, language, columns, select, open, render, aboveToolbar, toolbarFilters, toolbarBottomControls, weightTotals = false, totalsAboveColumns = false, presentation }: {
  id: string; title?: string; path?: string; language: Language; columns: GridColumn<ReportRow>[]
  preferencesId?: string
  aboveToolbar?: React.ReactNode
  toolbarFilters?: React.ReactNode
  toolbarBottomControls?: React.ReactNode
  weightTotals?: boolean
  totalsAboveColumns?: boolean | readonly string[]
  presentation?: { toolbar: GridToolbarSettings; rowHeight?: number; headerHeight?: number; columnStyles?: BaseFormGridBoundaryProps<ReportRow>['designerColumnStyles'] }
  select?: (row: ReportRow | null) => void; open?: (row: ReportRow) => void
  render?: (row: ReportRow, key: string) => React.ReactNode
}) {
  const [summary, setSummary] = useState<{ path: string; total: Record<string, number>; filtered: Record<string, number> }>()
  const query = useCallback(async (request: GridQuery, signal?: AbortSignal) => {
    if (!path) throw new Error('Report endpoint is missing')
    const page = await apiRequest<ReportPage>('/api/reports/' + path, { method: 'POST', body: JSON.stringify(request), signal })
    if (signal && !signal.aborted && page.totals && page.filteredTotals)
      setSummary({path, total:page.totals, filtered:page.filteredTotals})
    return page
  }, [path])
  const format = new Intl.NumberFormat(language === 'fa' ? 'fa-IR' : language, { maximumFractionDigits: 6 })
  const activeSummary = summary?.path === path ? summary : undefined
  const movementScope = (value: string | undefined) => value?.replace(/([?&])movement=[^&]+&?/, '$1').replace(/[?&]$/, '')
  const baseline = movementScope(summary?.path) === movementScope(path) ? summary?.total : undefined
  const totalColumns = typeof totalsAboveColumns === 'object' ? totalsAboveColumns : undefined
  return <>
    {aboveToolbar}
    {!totalsAboveColumns && (weightTotals || activeSummary) && <div className={weightTotals ? 'stock-weight-totals' : 'invoice-summary-strip'} aria-live="polite">
      {weightTotals ? columns.filter(column => column.type === 'number').map(column => {
        const total = summary?.path === path ? summary?.total[column.id] : undefined
        const filtered = summary?.path === path ? summary?.filtered[column.id] : undefined
        return <div key={column.id} data-stock-total={column.id}>
          <strong>{column.label}</strong>
          <span>کل {total === undefined ? '—' : format.format(total)} · فیلتر {filtered === undefined ? '—' : format.format(filtered)}</span>
        </div>
      }) : summary &&
      Object.entries(summary.total).map(([key, total]) => <div key={key}>
        <strong>{columns.find(column => column.id === key)?.label ?? (key === 'count' ? 'تعداد چک' : key)}</strong>
        {' · جمع کل: '}{format.format(total)}{' · جمع فیلتر: '}{format.format(summary.filtered[key] ?? 0)}
      </div>)}
    </div>}
    <BaseFormGridBoundary reportWorkspace gridId={id} title={title} language={language} columns={columns} rows={[]}
    headerContent={toolbarFilters || (!presentation && totalsAboveColumns) ? { header: <>
      {toolbarFilters}
      {!presentation && totalsAboveColumns && <LedgerToolbarTotals total={baseline} filtered={activeSummary?.filtered} format={format} columnIds={totalColumns} />}
    </> } : undefined}
    toolbarSplitter={Boolean(presentation)} toolbarSettings={presentation?.toolbar} configuredRowHeight={presentation?.rowHeight} designerHeaderHeight={presentation?.headerHeight}
    designerColumnStyles={presentation?.columnStyles}
    renderToolbarContent={presentation && totalsAboveColumns ? renderPart =>
      <>{toolbarBottomControls && <div className="report-toolbar-bottom-controls">{toolbarBottomControls}</div>}
        <LedgerToolbarTotals total={baseline} filtered={activeSummary?.filtered} format={format} columnIds={totalColumns} renderPart={renderPart} editable={false} /></> : undefined}
    remoteQuery={path ? query : undefined} fillViewport onRowSelectionChange={select} onRowDoubleClick={open}
    operational={{ allowColumnReordering: true, protectExportSnapshot: true, intrinsicToolbarHeight: !presentation || Boolean(toolbarBottomControls), preserveApprovedCellStyles: Boolean(presentation) }}
    columnPreferencesStorageKey={'trade-balances:' + currentUserKey() + ':' + preferencesId}
    renderCell={(row, key) => {
      const custom = render?.(row, key)
      if (custom !== undefined) return custom
      const value = row[key]
      return typeof value === 'string' && columns.find(column => column.id === key)?.type === 'date'
        ? formatPersianDate(value.slice(0, 10)) : gridDisplayValue(value)
    }} />
  </>
}
