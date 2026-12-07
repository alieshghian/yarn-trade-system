import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Language } from '../i18n'
import { ReportDateRange } from '../components/base-form/ReportDateRange'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { ReportRegionResize } from './ReportRegionResize'
import { reportColumn, TradeReportTable, type ReportRow } from './TradeReportTable'
import purchaseDesign from './yarn-purchase-phase1-delivery.json'
import { useStockDateRange } from './useStockDateRange'
import { stockMovementPresentation } from './stockMovementPresentation'
import { StockMovementApprovedFilters } from './StockMovementApprovedFilters'
import approved from './stock-movement-approved-presentation.json'
import { stockMovementDeploymentEnabled } from '../components/base-form/formIntegrationRegistry'
import type { GridToolbarSettings } from '../components/base-form/gridToolbarLayout'

const inactiveMovementCell = (row: ReportRow, id: string) =>
  (id === 'incoming' || id === 'outgoing') && (row[id] == null || row[id] === 0)
const columns = stockMovementPresentation.columns.map(({ id, label, type, width }) => {
  const column = reportColumn(id, label, type, width)
  return { ...column, value: (row: ReportRow) => inactiveMovementCell(row, id) ? '' : column.value(row) }
})
const warehouseColumns = [
  ...columns.slice(0, 4), reportColumn('code', 'کد کالا'), reportColumn('product', 'کالا'), ...columns.slice(4),
]
const approvedColumns = approved.table.columns.map(column => ({ ...columns.find(item => item.id === column.id)!, width: column.width }))
const approvedWarehouseColumns = [...approvedColumns.slice(0, 4), ...warehouseColumns.slice(4, 6), ...approvedColumns.slice(4)]
const approvedToolbar = {
  toolbar: { ...approved.toolbar, header: { ...approved.toolbar.header, height: 208 } } as GridToolbarSettings,
  rowHeight: approved.table.rowHeight, headerHeight: approved.table.headerHeight, columnStyles: approved.table.columnStyles,
}
const appearancePermissions = { colors: true, typography: true, formSize: true, tablePresentation: true }
const dateGeometry = purchaseDesign.designerDraft.sectionCanvases['demo.header'].fields.invoiceDate
const dateStyle = {
  '--stock-date-width': dateGeometry.input.width + 'px',
  '--stock-date-caption-height': dateGeometry.label.height + 'px',
} as CSSProperties

export function StockMovementDialog({ activity, language, onClose, userId, approvedPresentation = stockMovementDeploymentEnabled() }: {
  activity: ReportRow
  language: Language
  onClose: () => void
  userId?: string
  approvedPresentation?: boolean
}) {
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const activateDateRange = (event: KeyboardEvent) => {
      if ((event.code !== 'Space' && event.key !== ' ') || event.repeat || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input[type="search"]')) return

      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
        .filter(dialog => dialog.getClientRects().length > 0)
      if (!frame.current || !dialogs.at(-1)?.contains(frame.current)) return

      const checkbox = frame.current.querySelector<HTMLInputElement>(
        '[data-field-id="dateRangeEnabled"] input[type="checkbox"], .report-date-range input[type="checkbox"]')
      if (!checkbox || checkbox.disabled || checkbox.checked) return
      event.preventDefault()
      event.stopPropagation()
      checkbox.click()
    }
    window.addEventListener('keydown', activateDateRange, true)
    return () => window.removeEventListener('keydown', activateDateRange, true)
  }, [])

  const [incoming, setIncoming] = useState(true)
  const [outgoing, setOutgoing] = useState(true)
  const scope = new URLSearchParams()
  if (activity.code) scope.set('code', String(activity.code))
  if (activity.productId) scope.set('productId', String(activity.productId))
  if (activity.colorId) scope.set('colorId', String(activity.colorId))
  if (activity.warehouseId) scope.set('warehouses', String(activity.warehouseId))
  else if (!activity.code) scope.set('warehouses', activity.id)
  const { range, setRange, dates, valid: rangeValid, ready: firstDateReady, failed: firstDateError } = useStockDateRange(scope.toString())
  for (const [part, date] of dates) scope.set(part, date)
  if (!incoming || !outgoing) scope.set('movement', incoming ? 'incoming' : outgoing ? 'outgoing' : 'none')

  const title = activity.code
    ? 'ریز گردش · کد کالا ' + activity.code + (activity.yarn ? ' · ' + activity.yarn : '')
    : 'ریز گردش · انبار ' + activity.warehouse
  return <FormDocumentDialog title={title} language={language} onClose={onClose} panelClassName={approvedPresentation ? "stock-movement-dialog stock-movement-approved" : "stock-movement-dialog"}
    renderBody={header => <OperationalFormFrame formId="stock-movement-dialog" title={title} language={language}
      userId={userId} permissions={approvedPresentation ? approved.customization : appearancePermissions}
      behaviorContract={approvedPresentation ? approved.behaviorContract : undefined} nativeLayout gridBodyActionsFirst>
      {controls => <div ref={frame} className="stock-movement-frame person-editor" data-design-release={approvedPresentation ? approved.releaseId : undefined} data-layout-editing={controls.editing || undefined}>
        {header(controls.actions, { backgroundColor: stockMovementPresentation.colors.title, ...controls.headerStyle })}
        {controls.tools}
        <div className="stock-movement-table person-grid-panel">
          <TradeReportTable id={stockMovementPresentation.tableId} title={stockMovementPresentation.title} language={language}
            preferencesId={activity.code ? 'stock-item-ledger' : 'trade-stock-movements'}
            columns={approvedPresentation ? (activity.code ? approvedColumns : approvedWarehouseColumns) : activity.code ? columns : warehouseColumns}
            presentation={approvedPresentation ? approvedToolbar : undefined}
            toolbarFilters={approvedPresentation ? <>
              <StockMovementApprovedFilters language={language} userId={userId} range={range} setRange={setRange} ready={firstDateReady}
                incoming={incoming} setIncoming={setIncoming} outgoing={outgoing} setOutgoing={setOutgoing}/>
              {firstDateError && <small role="status">تاریخ اولین گردش دریافت نشد. می‌توانید تاریخ آغاز را وارد کنید.</small>}
              {!rangeValid && <small role="alert">تاریخ آغاز باید قبل از تاریخ پایان یا برابر با آن باشد.</small>}
            </> : <div className="stock-ledger-filters" style={dateStyle} dir={language === 'fa' ? 'rtl' : 'ltr'}>
              <ReportDateRange value={range} onChange={setRange} language={language} userId={userId} disabled={!firstDateReady} />
              <div className="stock-movement-types" role="group" aria-label="نوع گردش">
                <label className="centered-checkbox-pair"><input type="checkbox" checked={incoming} onChange={event => setIncoming(event.target.checked)} />ورود</label>
                <label className="centered-checkbox-pair"><input type="checkbox" checked={outgoing} onChange={event => setOutgoing(event.target.checked)} />خروج</label>
              </div>
              {firstDateError && <small role="status">تاریخ اولین گردش دریافت نشد. می‌توانید تاریخ آغاز را وارد کنید.</small>}
              {!rangeValid && <small role="alert">تاریخ آغاز باید قبل از تاریخ پایان یا برابر با آن باشد.</small>}
            </div>}
            render={(row, id) => inactiveMovementCell(row, id) ? '' : undefined}
            totalsAboveColumns path={rangeValid ? 'stock/activity/query?' + scope : undefined} />
        </div>
        <ReportRegionResize reportId="stock-movement" enabled={controls.editing} defaultSize={approvedPresentation ? approved.frame : undefined} />
      </div>}
    </OperationalFormFrame>} />
}
