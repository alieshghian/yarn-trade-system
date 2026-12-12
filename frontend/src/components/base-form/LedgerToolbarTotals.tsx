import { useLayoutEffect, useRef } from 'react'
import type { RenderGridToolbarPart } from './BaseFormGridBoundary'
import './ledgerToolbarTotals.css'

const movementColumns = ['incoming', 'outgoing', 'balance'] as const
const movementLabelColumns = ['color','warehouse'] as const

export function LedgerToolbarTotals({ total, filtered, format, renderPart, editable = Boolean(renderPart), columnIds = movementColumns,
  labelColumnIds = movementLabelColumns }: {
  total?: Record<string, number>; filtered?: Record<string, number>; format: Intl.NumberFormat
  renderPart?: RenderGridToolbarPart
  editable?: boolean
  columnIds?: readonly string[]; labelColumnIds?: readonly string[]
}) {
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = strip.current
    const grid = root?.closest('.base-grid-boundary')
    const viewport = grid?.querySelector('.base-grid-table-wrap')
    if (!root || !viewport) return
    const toolbar = root.closest('.grid-toolbar')
    const search = toolbar?.querySelector('.grid-search-panel')
    const controls = toolbar?.querySelector('.report-toolbar-bottom-controls')
    const tableHeading = () => viewport.querySelector('thead')
    const sync = () => {
      const heading = tableHeading()
      const stripBox = root.getBoundingClientRect()
      const width = parseFloat(getComputedStyle(root).width)
      const scale = width > 0 && stripBox.width > 0 ? stripBox.width / width : 1
      const visible = viewport.getBoundingClientRect()
      const columns = new Map([...heading?.querySelectorAll<HTMLElement>('th[data-column]') ?? []]
        .map(cell=>[cell.dataset.column,cell]))
      const searchBox = search?.getBoundingClientRect()
      let stackSearch = false
      let totalEnd = visible.left
      const isVisible = (box: { left: number; right: number }) =>
        box.right > visible.left && box.left < visible.right
      const place = (item: HTMLElement, box?: { left: number; right: number; width: number }) => {
        item.hidden = !box || (!editable && !isVisible(box))
        if (!box) return
        item.style.left = (box.left - stripBox.left) / scale + 'px'
        item.style.width = box.width / scale + 'px'
        if (!item.hidden && isVisible(box)) totalEnd = Math.max(totalEnd, box.right)
        if (!item.hidden && searchBox && box.left < searchBox.right + 8 && box.right > searchBox.left - 8)
          stackSearch = true
      }
      const visibleAmounts: DOMRect[] = []
      for (const item of root.querySelectorAll<HTMLElement>('[data-stock-total]')) {
        const box = columns.get(item.dataset.stockTotal ?? '')?.getBoundingClientRect()
        place(item, box)
        if (box && isVisible(box)) visibleAmounts.push(box)
      }
      const labels = root.querySelector<HTMLElement>('[data-total-anchor="labels"]')
      if (labels) {
        let labelBox: { left: number; right: number; width: number } | undefined =
          labelColumnIds.map(id => columns.get(id)).find(Boolean)?.getBoundingClientRect()
        let position: 'before' | 'after' | undefined
        if (!editable && toolbar?.hasAttribute('data-report-toolbar-footer') && visibleAmounts.length) {
          labels.hidden = false
          labels.dataset.adjacentTotalLabels = 'after'
          labels.style.width = 'max-content'
          const labelWidth = labels.getBoundingClientRect().width
          const gap = 6 * scale
          const after = Math.max(...visibleAmounts.map(box => box.right)) + gap
          const before = Math.min(...visibleAmounts.map(box => box.left)) - gap - labelWidth
          const fitsAfter = after + labelWidth <= stripBox.right
          const left = fitsAfter ? after : before
          if (left >= stripBox.left && left + labelWidth <= stripBox.right) {
            labelBox = { left, right: left + labelWidth, width: labelWidth }
            position = fitsAfter ? 'after' : 'before'
          }
        }
        if (position) labels.dataset.adjacentTotalLabels = position
        else labels.removeAttribute('data-adjacent-total-labels')
        place(labels, labelBox)
      }
      toolbar?.toggleAttribute('data-report-stack-search', stackSearch)
      if (toolbar instanceof HTMLElement && toolbar.hasAttribute('data-report-toolbar-footer')) {
        const controlsWidth = (controls?.getBoundingClientRect().width ?? 0) / scale
        const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const controlsGap = controls ? parseFloat(getComputedStyle(toolbar).getPropertyValue('--report-footer-gap')) || 0 : 0
        const totalsGap = rootFont / 2
        const room = Math.max(0, Math.floor((stripBox.right - totalEnd) / scale - controlsWidth - controlsGap - totalsGap))
        toolbar.toggleAttribute('data-report-footer-stack', room < 15 * rootFont)
        if (toolbar.style.getPropertyValue('--report-footer-search-room') !== room + 'px')
          toolbar.style.setProperty('--report-footer-search-room', room + 'px')
      } else if (toolbar instanceof HTMLElement && grid?.hasAttribute('data-report-view')) {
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
      if (controls) resize.observe(controls)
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
      searchPosition.disconnect()
      toolbar?.removeAttribute('data-report-stack-search')
      toolbar?.removeAttribute('data-report-footer-stack')
      if (toolbar instanceof HTMLElement) {
        toolbar.style.removeProperty('--report-search-room')
        toolbar.style.removeProperty('--report-footer-search-room')
      }
      columns.disconnect()
    }
  }, [editable,columnIds,labelColumnIds])

  const value = (column: string, scope: 'all' | 'filtered') => {
    const amounts = scope === 'all' ? total : filtered
    const amount=amounts ? format.format(amounts[column] ?? 0).replaceAll('٬', ',') : '—'
    const output = <output data-total={scope} title={amount} aria-label={scope === 'all' ? 'جمع کل' : 'جمع فیلترشده'}>
      {amount}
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
    {columnIds.map(key => <div key={key} className="stock-ledger-column-totals"
      data-total-anchor={key} data-stock-total={key}>
      {value(key, 'all')}
      {value(key, 'filtered')}
    </div>)}
  </div>
}
