export const layoutPointerDrag = 'layout-pointer-drag'
export type LayoutPointer = { clientX: number; clientY: number }
export type LayoutPointerEvent = CustomEvent<{ phase: 'start' | 'move' | 'stop'; point: LayoutPointer }>

export function trackLayoutPointer(handle: HTMLElement, down: PointerEvent, update: {
  start: () => void
  move: (point: LayoutPointer) => void
  finish: (point: LayoutPointer | undefined) => void
}) {
  let last: LayoutPointer | undefined
  const notify = (phase: LayoutPointerEvent['detail']['phase'], point: LayoutPointer) =>
    handle.dispatchEvent(new CustomEvent(layoutPointerDrag, { bubbles: true, detail: { phase, point } }))
  const onScroll = () => { if (last) update.move(last) }
  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    if (!last) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 4) return
      update.start()
      notify('start', event)
    }
    last = event
    update.move(event)
    notify('move', event)
  }
  const onStop = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    handle.removeEventListener('pointermove', onMove)
    handle.removeEventListener('pointerup', onStop)
    handle.removeEventListener('pointercancel', onStop)
    handle.removeEventListener('lostpointercapture', onStop)
    window.removeEventListener('scroll', onScroll, true)
    if (!last) return
    const suppressClick = (click: MouseEvent) => {
      click.preventDefault()
      click.stopImmediatePropagation()
    }
    handle.addEventListener('click', suppressClick, { capture: true, once: true })
    window.setTimeout(() => handle.removeEventListener('click', suppressClick, true), 0)
    notify('stop', event)
    update.finish(event.type === 'pointerup' ? event : undefined)
  }
  handle.setPointerCapture(down.pointerId)
  handle.addEventListener('pointermove', onMove)
  handle.addEventListener('pointerup', onStop)
  handle.addEventListener('pointercancel', onStop)
  handle.addEventListener('lostpointercapture', onStop)
  window.addEventListener('scroll', onScroll, true)
}
