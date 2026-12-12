import type { GridToolbarPart, GridToolbarSettings } from './gridToolbarLayout.ts'

/** Shared renderer contract, inherited by every Laboratory document without copying an engine. */
export const laboratoryToolbarContract = {
  version: 4, independentSectionGeometry: true, explicitColumnAnchors: true,
  designColumnWidthMode: 'intrinsic-after-resize', containContents: true, preserveTypographyOnResize: true,
  liveResize: true, searchOptionsBelowInput: true, searchReverseAnchoredToInput: true, documentLocalGeometry: true,
  defaultControls: 'left', defaultTitleAndCounter: 'center', defaultSearch: 'right',
  flexibleSpace: 'center', searchPartsSelectableIndependently: true,
  multiSelectModifier: 'ctrl-or-command', multiSelectionFrame: 'selected-parts-union',
  minimumContentHeight: true, preserveTableFlow: true
} as const

type Box = { left: number; top: number; width: number; height: number }
export function toolbarContainmentDelta(child: Box, parent: Box) {
  const left = Math.max(parent.left, Math.min(child.left, parent.left + Math.max(0, parent.width - child.width)))
  const top = Math.max(parent.top, Math.min(child.top, parent.top + Math.max(0, parent.height - child.height)))
  return { x: left - child.left, y: top - child.top }
}

const transform = (x = 0, y = 0) => x || y ? `translate(${x}px, ${y}px)` : ''
const toolbarContainmentParent=(node:HTMLElement,panel:HTMLElement)=>{
  const part=node.dataset.toolbarPart??''
  return ['searchInput','searchReverse','searchOptions'].includes(part)||part.startsWith('searchOption:')?panel:node.parentElement?.closest<HTMLElement>('[data-toolbar-part]')??panel
}
const contentBox = (node: HTMLElement): Box => {
  const rect = node.getBoundingClientRect(), style = getComputedStyle(node)
  const left = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)
  const right = parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth)
  const top = parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth)
  const bottom = parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth)
  return { left: rect.left + left, top: rect.top + top, width: Math.max(0, rect.width - left - right), height: Math.max(0, rect.height - top - bottom) }
}

/** Close only empty vertical bands. Each field's label, input and selection
 * marker travel together, and the original Canvas coordinates stay intact. */
function compactToolbarCanvases(panel: HTMLElement, available: number) {
  const canvases = panel.querySelectorAll<HTMLElement>('.grid-toolbar-field-content .laboratory-form-grid.has-fixed-geometry:not([data-toolbar-positioned])')
  for (const canvas of canvases) {
    canvas.style.removeProperty('--toolbar-canvas-height')
    delete canvas.dataset.toolbarCompacted
    const fields = Array.from(canvas.querySelectorAll<HTMLElement>(':scope > [data-field-id]'))
    for (const field of fields) field.style.removeProperty('--toolbar-field-shift')
  }
  if (!Number.isFinite(available)) return
  const reportCanvas = panel.querySelector<HTMLElement>('[data-report-row-id="stock-ledger-filters"] .laboratory-form-grid.has-fixed-geometry:not([data-toolbar-positioned])')
  const panelTop = panel.getBoundingClientRect().top
  const fieldExtent = (canvas: HTMLElement) => Math.max(0,
    ...Array.from(canvas.querySelectorAll<HTMLElement>('.designer-label-part,.designer-input-part'))
      .filter(part => part.getClientRects().length && getComputedStyle(part).visibility !== 'hidden')
      .map(part => part.getBoundingClientRect().bottom - panelTop))
  let toolbarFloor
  if (reportCanvas) {
    // The free-layout canvas can extend alongside the search and totals.
    // Measure those tracks separately from the positioned field rectangles.
    const height = reportCanvas.style.height
    reportCanvas.style.height = '0px'
    toolbarFloor = panel.getBoundingClientRect().height
    reportCanvas.style.height = height
  }
  const extent = reportCanvas ? fieldExtent(reportCanvas) : panel.getBoundingClientRect().height
  // A pinned search/totals row occupies a separate track below the fields.
  const stacked = reportCanvas && panel.hasAttribute('data-report-toolbar-footer') && panel.style.getPropertyValue('--toolbar-overflow') === 'visible'
  // A full empty footer-sized band can be reclaimed on direct panel resize.
  // Smaller gaps are usable placement space beside the search controls.
  const stackedHeight = stacked ? panel.getBoundingClientRect().height : 0
  let remaining = Math.max(0, Math.ceil(stacked && extent > available ? stackedHeight - available :
    extent - Math.max(available, toolbarFloor ?? 0)))
  for (const canvas of canvases) {
    if (!remaining && !stacked) break
    const bounds = canvas.getBoundingClientRect()
    const fields = Array.from(canvas.querySelectorAll<HTMLElement>(':scope > [data-field-id]')).flatMap(field => {
      const parts = Array.from(field.querySelectorAll<HTMLElement>('.designer-label-part,.designer-input-part,.laboratory-field-select'))
        .filter(part => part.closest('[data-field-id]') === field && part.getClientRects().length && getComputedStyle(part).visibility !== 'hidden')
        .map(part => part.getBoundingClientRect())
      return parts.length ? [{ field, top: Math.min(...parts.map(part => part.top)) - bounds.top,
        bottom: Math.max(...parts.map(part => part.bottom)) - bounds.top }] : []
    }).sort((a, b) => a.top - b.top)
    if (!fields.length) continue
    if (stacked && !remaining && canvas === reportCanvas) {
      const footer = panel.querySelector(':scope > .grid-search-panel')?.getBoundingClientRect().height ?? 0
      let end = 0
      for (const { top, bottom } of fields) {
        if (footer > 0 && top - end >= footer) {
          remaining = Math.max(0, Math.ceil(stackedHeight - available))
          break
        }
        end = Math.max(end, bottom)
      }
    }
    let occupiedEnd = 0
    let shift = 0
    for (const { field, top, bottom } of fields) {
      const reduction = Math.min(remaining, Math.max(0, top - occupiedEnd - 8))
      shift += reduction
      remaining -= reduction
      if (shift) field.style.setProperty('--toolbar-field-shift', `${-shift}px`)
      occupiedEnd = Math.max(occupiedEnd, bottom)
    }
    if (shift) {
      canvas.dataset.toolbarCompacted = 'true'
      canvas.style.setProperty('--toolbar-canvas-height', `${Math.ceil(bounds.height - shift)}px`)
    }
  }
  // Positioned controls may use the clear band alongside the totals.
  // Reserve only the available track, without shifting a control that fits.
  if (stacked && !reportCanvas.dataset.toolbarCompacted && extent <= available && toolbarFloor !== undefined) {
    const room = Math.max(0, available - toolbarFloor)
    if (room < reportCanvas.getBoundingClientRect().height) {
      reportCanvas.dataset.toolbarCompacted = 'true'
      reportCanvas.style.setProperty('--toolbar-canvas-height', room + 'px')
    }
  }
  if (reportCanvas) return Math.max(toolbarFloor ?? 0, fieldExtent(reportCanvas))
}

export function keepToolbarTopReachable(panel: HTMLElement) {
  if (!panel.hasAttribute('data-toolbar-resizable') || !panel.parentElement) return
  const hidden = panel.parentElement.getBoundingClientRect().top - panel.getBoundingClientRect().top
  if (hidden <= 0.1) return
  const offset = renderedToolbarOffset(panel)
  panel.style.transform = transform(offset.x, offset.y + hidden)
}

function reportSearchDrop(panel: HTMLElement) {
  return parseFloat(getComputedStyle(panel).getPropertyValue('--report-footer-search-drop')) || 0
}

function alignSearchReverse(panel: HTMLElement, scrollable: boolean) {
  const search = panel.querySelector<HTMLElement>(':scope > .grid-search-panel')
  const input = search?.querySelector<HTMLElement>('[data-toolbar-part="searchInput"]')
  const reverse = search?.querySelector<HTMLElement>('[data-toolbar-part="searchReverse"]')
  if (!search || !input || !reverse) return

  const field = input.getBoundingClientRect()
  const button = reverse.getBoundingClientRect()
  const bounds = contentBox(panel)
  bounds.height += reportSearchDrop(panel)
  if (scrollable) {
    bounds.top -= panel.scrollTop
    bounds.height = Math.max(bounds.height, panel.scrollHeight)
  }
  const style = getComputedStyle(search)
  const gap = Number.parseFloat(style.columnGap) || 0
  // The invoice toolbar reverses the CSS grid areas independently of language.
  const buttonOnLeft = reverse.offsetLeft < input.offsetLeft
  const left = buttonOnLeft ? field.left - gap - button.width : field.right + gap
  const top = field.top + (field.height - button.height) / 2
  const delta = toolbarContainmentDelta({
    left: Math.min(field.left, left), top: Math.min(field.top, top),
    width: field.width + gap + button.width, height: Math.max(field.height, button.height),
  }, bounds)
  const fieldOffset = renderedToolbarOffset(input)
  const buttonOffset = renderedToolbarOffset(reverse)
  input.style.transform = transform(fieldOffset.x + delta.x, fieldOffset.y + delta.y)
  reverse.style.transform = transform(buttonOffset.x + left - button.left + delta.x, buttonOffset.y + top - button.top + delta.y)
}

export function reportToolbarResizeBounds(panel: HTMLElement) {
  if (!panel.hasAttribute('data-report-toolbar-footer')) return
  const minimum = Math.max(56, parseFloat(getComputedStyle(panel).minHeight) || 0)
  const table = panel.closest('.base-grid-boundary')?.querySelector(':scope > .base-grid-table-wrap')
  const spare = Math.max(0, (table?.getBoundingClientRect().height ?? 0) - 80)
  return { minimum, maximum: Math.max(minimum, Math.min(600, panel.getBoundingClientRect().height + spare)) }
}

/** Height is bounded by real content, never by the previous saved min-height.
 * Recover old offsets in the view only; opening a form never rewrites its document. */
export function fitToolbarPanel(panel: HTMLElement, settings: GridToolbarSettings, restoreOffsets = true) {
  // Saved panel width is authored in the Designer's viewport, which can be wider
  // than an operational frame after its border/insets or personal resizing.
  if (panel.parentElement) {
    panel.style.maxWidth = '100%'
    panel.style.minWidth = '0px'
  }
  const nodes = Array.from(panel.querySelectorAll<HTMLElement>('[data-toolbar-part]'))
    .filter(node => node.closest('.grid-toolbar') === panel)
  const panelHeight = panel.style.height
  const canSplit = panel.hasAttribute('data-toolbar-resizable')
  const pinnedFooter = panel.hasAttribute('data-report-toolbar-footer')
  const scrollable = canSplit && (!pinnedFooter || panel.hasAttribute('data-designer-scroll')) && panel.style.getPropertyValue('--toolbar-overflow') !== 'visible'
  const scrollTop = panel.scrollTop
  panel.style.height = 'auto'
  panel.style.minHeight = '0px'
  for (const node of nodes) {
    node.style.minHeight = '0px'
    const parent = toolbarContainmentParent(node,panel)
    node.style.maxWidth = `${contentBox(parent).width}px`
  }
  if (restoreOffsets) for (const node of nodes) {
    const style = settings[node.dataset.toolbarPart as GridToolbarPart]
    const pinnedSearch = pinnedFooter && node.closest('.grid-search-panel')
    node.style.transform = transform(style?.x, pinnedSearch ? undefined : style?.y)
  }
  // Work inside out, so a smaller header cannot hide a wrapped search option or title.
  for (const node of [...nodes].reverse()) {
    const height = node.style.height
    node.style.height = 'auto'
    node.style.minHeight = '0px'
    const minimum = Math.ceil(node.getBoundingClientRect().height)
    node.style.height = height
    node.style.minHeight = `${minimum}px`
  }
  const reportFloor = canSplit ? compactToolbarCanvases(panel, scrollable ? Infinity : Number.parseFloat(panelHeight)) : undefined
  if (!scrollable) panel.style.minHeight = `${Math.ceil(pinnedFooter ? panel.getBoundingClientRect().height : reportFloor ?? panel.getBoundingClientRect().height)}px`
  panel.style.height = panelHeight
  if (scrollable) panel.scrollTop = scrollTop
  for (const node of nodes) {
    const parent = toolbarContainmentParent(node,panel)
    const bounds = contentBox(parent)
    if (parent === panel && pinnedFooter && node.closest('.grid-search-panel')) bounds.height += reportSearchDrop(panel)
    node.style.maxWidth = `${bounds.width}px`
    if (scrollable && parent === panel) {
      bounds.top -= panel.scrollTop
      bounds.height = Math.max(bounds.height, panel.scrollHeight)
    }
    const rect = node.getBoundingClientRect(), delta = toolbarContainmentDelta(rect, bounds)
    if (Math.abs(delta.x) < .01 && Math.abs(delta.y) < .01) continue
    const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform)
    node.style.transform = transform(matrix.m41 + delta.x, matrix.m42 + delta.y)
  }
  if (panel.querySelector('[data-report-row-id="stock-ledger-filters"]')) {
    const search = panel.querySelector<HTMLElement>('.grid-search-panel')
    const input = search?.querySelector<HTMLElement>('[data-toolbar-part="searchInput"]')
    const options = Array.from(search?.querySelectorAll<HTMLElement>('[data-toolbar-part^="searchOption:"]') ?? [])
    if (input && options.some(option => option.getBoundingClientRect().top < input.getBoundingClientRect().bottom - 1)) {
      // Old drafts can carry offsets relative to the former search row.
      // Recover the visible ordering without writing to the draft.
      for (const part of search!.querySelectorAll<HTMLElement>('[data-toolbar-part]')) part.style.transform = ''
    }
  }
  alignSearchReverse(panel, scrollable)
  if (panel.closest('[data-report-view]') && panel.hasAttribute('data-toolbar-free-layout')) {
    const bottom = panel.getBoundingClientRect().bottom
    const controls = panel.querySelectorAll<HTMLElement>('.designer-input-part,.designer-label-part,.grid-search-panel,.stock-ledger-summary-strip,.grid-title-area,[data-grid-tool]')
    const hiddenBelow = Array.from(controls).some(control => control.getClientRects().length > 0 &&
      getComputedStyle(control).visibility !== 'hidden' && control.getBoundingClientRect().bottom + panel.scrollTop > bottom + 1)
    panel.toggleAttribute('data-report-content-overflow', hiddenBelow)
  }
  panel.dataset.toolbarContract = String(laboratoryToolbarContract.version)
  reserveToolbarSpace(panel)
}

/** Transforms are visual coordinates; reserve their real extent before the table.
 * Grid rows must align at the start so this floor cannot stretch neighbouring panels. */
export function reserveToolbarSpace(panel: HTMLElement) {
  const host = panel.parentElement
  if (!host?.classList.contains('grid-toolbar-panels')) return
  keepToolbarTopReachable(panel)
  host.style.minHeight = '0px'
  const top = host.getBoundingClientRect().top
  const bottom = Math.max(top, ...Array.from(host.children)
    .filter((node): node is HTMLElement => node instanceof HTMLElement && node.classList.contains('grid-toolbar'))
    .map(node => node.getBoundingClientRect().bottom))
  host.style.minHeight = `${Math.ceil(bottom - top)}px`
}

/** Store the rendered, constrained offset after a child gesture, preventing release-time jumps. */
export function renderedToolbarOffset(node: HTMLElement) {
  const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform)
  return { x: matrix.m41, y: matrix.m42 }
}
