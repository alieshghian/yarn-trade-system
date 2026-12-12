import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { currentUserKey } from '../api'
import { captureDesignerPointer, designerResizeHandles, resizeDesignerEdge, type DesignerResizeHandle } from '../components/base-form/designer'

const edges: Record<string, string> = { left: 'چپ', right: 'راست', top: 'بالا', bottom: 'پایین' }
const dimensions = ['width', 'height'] as const
type Property = typeof dimensions[number] | 'x' | 'y'
const cssKey = (property: Property) => '--report-window-' + property
const read = (element: HTMLElement, property: Property) => Number.parseFloat(element.style.getPropertyValue(cssKey(property))) || 0
const write = (element: HTMLElement, property: Property, value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) element.style.setProperty(cssKey(property), value + 'px')
}

function beginResize(dialog: HTMLElement, edge: DesignerResizeHandle) {
  const initial = dialog.getBoundingClientRect()
  const bounds = dialog.closest('[data-workspace-dialog]')?.getBoundingClientRect()
  const x = read(dialog, 'x'), y = read(dialog, 'y')
  return (dx: number, dy: number) => {
    if (edge.includes('left') || edge.includes('right')) {
      const side = edge.includes('left') ? 'left' : 'right'
      const maximum = side === 'left' ? initial.right - (bounds?.left ?? 0) - 16 : (bounds?.right ?? innerWidth) - 16 - initial.left
      const result = resizeDesignerEdge(initial.width, dx, side, Math.min(480, maximum), maximum)
      write(dialog, 'width', result.size)
      write(dialog, 'x', x + result.positionDelta + (result.size - initial.width) / 2)
    }
    if (edge.includes('top') || edge.includes('bottom')) {
      const side = edge.includes('top') ? 'top' : 'bottom'
      const maximum = Math.max(0, side === 'top' ? initial.bottom - (bounds?.top ?? 0) - 16 : (bounds?.bottom ?? innerHeight) - 16 - initial.top)
      const result = resizeDesignerEdge(initial.height, dy, side, Math.min(440, maximum), maximum)
      write(dialog, 'height', result.size)
      write(dialog, 'y', y + result.positionDelta + (result.size - initial.height) / 2)
    }
  }
}

export function ReportRegionResize({ reportId, enabled, defaultSize }: { reportId: string; enabled: boolean; defaultSize?: { width: number; height: number | null } }) {
  const marker = useRef<HTMLSpanElement>(null)
  const [dialog, setDialog] = useState<HTMLElement | null>(null)
  const prefix = 'trade-balances:' + currentUserKey() + ':'
  const storageKey = prefix + reportId + ':window'
  useLayoutEffect(() => {
    const target = marker.current?.closest<HTMLElement>('.form-document-dialog')
    if (!target) return
    setDialog(target)
    try {
      const previous = reportId === 'stock-movement' ? localStorage.getItem(prefix + 'movement-window') : null
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? previous ?? '{}')
      for (const property of dimensions) write(target, property, saved[property] ?? defaultSize?.[property])
    } catch { /* Invalid preferences leave the design defaults in place. */ }
  }, [storageKey, prefix, reportId, defaultSize])

  const save = (target: HTMLElement) => {
    const values = dimensions.filter(key => target.style.getPropertyValue(cssKey(key))).map(key => [key, read(target, key)])
    try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(values))) } catch { /* Keep the live size. */ }
  }

  return <><span ref={marker} hidden />{dialog && enabled && createPortal(designerResizeHandles.map(edge => <button key={edge} type="button"
    className={'designer-edge-handle designer-edge-' + edge} data-report-resize-handle={'window:' + edge}
    aria-label={'تغییر اندازهٔ فرم از ' + edge.split('-').map(part => edges[part]).join(' ')}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return
      event.currentTarget.focus({ preventScroll: true })
      captureDesignerPointer(event, beginResize(dialog, edge), () => save(dialog))
    }}
    onKeyDown={event => {
      const dx = event.key === 'ArrowLeft' ? -12 : event.key === 'ArrowRight' ? 12 : 0
      const dy = event.key === 'ArrowUp' ? -12 : event.key === 'ArrowDown' ? 12 : 0
      if (!(dx || dy)) return
      event.preventDefault()
      event.stopPropagation()
      beginResize(dialog, edge)(dx, dy)
      save(dialog)
    }} />),dialog)}</>
}
