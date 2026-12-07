import { useLayoutEffect, useRef } from 'react'
import type { RenderGridToolbarPart } from './BaseFormGridBoundary'
import './ledgerToolbarTotals.css'

export function LedgerToolbarTotals({ total, filtered, format, renderPart, editable = Boolean(renderPart) }: {
  total?: Record<string, number>; filtered?: Record<string, number>; format: Intl.NumberFormat
  renderPart?: RenderGridToolbarPart
  editable?: boolean
}) {
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = strip.current
    const grid = root?.closest('.base-grid-boundary')
    const viewport = grid?.querySelector('.base-grid-table-wrap')
    if (!root || !viewport) return
    const toolbar = root.closest('.grid-toolbar')
    const search = toolbar?.querySelector('.grid-search-panel')
    const tableHeading = () => viewport.querySelector('thead')
    const sync = () => {
      const heading = tableHeading()
      const origin = root.getBoundingClientRect().left
      const visible = viewport.getBoundingClientRect()
      const labels = heading?.querySelector('th[data-column="color"], th[data-column="warehouse"]')
      const searchBox = search?.getBoundingClientRect()
      let stackSearch = false
      let totalEnd = visible.left
      for (const item of root.querySelectorAll<HTMLElement>('[data-total-anchor]')) {
        const key = item.dataset.totalAnchor
        const column = key === 'labels'
          ? heading?.querySelector('th[data-column="color"]') ?? labels
          : heading?.querySelector('th[data-column="' + key + '"]')
        const rectangle = column?.getBoundingClientRect()
        item.hidden = !rectangle || (!editable && (rectangle.right <= visible.left || rectangle.left >= visible.right))
        if (rectangle) {
          item.style.left = rectangle.left - origin + 'px'
          item.style.width = rectangle.width + 'px'
          if (!item.hidden && rectangle.left < visible.right && rectangle.right > visible.left)
            totalEnd = Math.max(totalEnd, rectangle.right)
          if (!item.hidden && searchBox && rectangle.left < searchBox.right + 8 && rectangle.right > searchBox.left - 8)
            stackSearch = true
        }
      }
      toolbar?.toggleAttribute('data-report-stack-search', stackSearch)
      if (toolbar instanceof HTMLElement && grid?.hasAttribute('data-report-view')) {
        const rightPadding = parseFloat(getComputedStyle(toolbar).paddingRight) || 0
        const room = Math.max(0, Math.floor(toolbar.getBoundingClientRect().right - rightPadding - totalEnd - 8))
        if (toolbar.style.getPropertyValue('--report-search-room') !== room + 'px')
          toolbar.style.setProperty('--report-search-room', room + 'px')
      }
    }
    const resize = new ResizeObserver(sync)
    const watchColumns = () => {
      resize.disconnect()
      resize.observe(root)
      resize.observe(viewport)
      if (search) resize.observe(search)
      tableHeading()?.querySelectorAll('th[data-column]').forEach(column => resize.observe(column))
      sync()
    }
    const searchPosition = new MutationObserver(sync)
    if (search) searchPosition.observe(search, { attributes: true, attributeFilter: ['style'] })
    const columns = new MutationObserver(watchColumns)
    columns.observe(viewport, { childList: true, subtree: true })
    viewport.addEventListener('scroll', sync, { passive: true })
    watchColumns()
    return () => {
      viewport.removeEventListener('scroll', sync)
      resize.disconnect()
      toolbar?.removeAttribute('data-report-stack-search')
      if (toolbar instanceof HTMLElement) toolbar.style.removeProperty('--report-search-room')
      columns.disconnect()
    }
  }, [editable])

  const value = (column: 'incoming' | 'outgoing' | 'balance', scope: 'all' | 'filtered') => {
    const amounts = scope === 'all' ? total : filtered
    const output = <output data-total={scope} aria-label={scope === 'all' ? 'جمع کل' : 'جمع فیلترشده'}>
      {amounts ? format.format(amounts[column] ?? 0).replaceAll('٬', ',') : '—'}
    </output>
    return renderPart ? renderPart(`ledgerTotal:${scope}:${column}`, output, 'stock-ledger-total-part') : output
  }
  const allLabel = <span>جمع کل:</span>
  const filteredLabel = <span>جمع فیلترشده:</span>
  return <div ref={strip} className="stock-ledger-summary-strip" data-editable-totals={renderPart ? true : undefined} aria-live="polite">
    <div className="stock-ledger-column-totals stock-ledger-total-labels" data-total-anchor="labels">
      {renderPart ? renderPart('ledgerTotal:all:labels', allLabel) : allLabel}
      {renderPart ? renderPart('ledgerTotal:filtered:labels', filteredLabel) : filteredLabel}
    </div>
    {(['incoming', 'outgoing', 'balance'] as const).map(key => <div key={key} className="stock-ledger-column-totals"
      data-total-anchor={key} data-stock-total={key}>
      {value(key, 'all')}
      {value(key, 'filtered')}
    </div>)}
  </div>
}
