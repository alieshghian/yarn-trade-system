import { useLayoutEffect, type ComponentPropsWithoutRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { componentPopupLeft, type ComponentPopupLanguage } from './componentPopupLayout'
import './componentPopupOverlay.css'

type Props = ComponentPropsWithoutRef<'div'> & {
  anchor: RefObject<HTMLElement | null>
  popup: RefObject<HTMLDivElement | null>
  language: ComponentPopupLanguage
}

export function ComponentPopupOverlay({ anchor, popup, language, ...props }: Props) {
  useLayoutEffect(() => {
    const trigger = anchor.current, panel = popup.current
    if (!trigger || !panel) return
    panel.showPopover?.()
    const position = () => {
      const gutter = 8, gap = 4
      const viewportWidth = document.documentElement.clientWidth
      const viewportHeight = document.documentElement.clientHeight
      const target = trigger.getBoundingClientRect()
      const {width,height} = panel.getBoundingClientRect()
      panel.style.left = componentPopupLeft({language,fieldLeft:target.left,fieldRight:target.right,width,viewportWidth,viewportGutter:gutter}) + 'px'
      const below = target.bottom + gap
      const above = target.top - height - gap
      const preferred = below + height <= viewportHeight - gutter || above < gutter && viewportHeight - below >= target.top
        ? below : above
      panel.style.top = Math.max(gutter, Math.min(preferred, viewportHeight - height - gutter)) + 'px'
    }
    position()
    panel.focus({preventScroll:true})
    const observer = new ResizeObserver(position)
    observer.observe(trigger)
    observer.observe(panel)
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
      if (panel.matches(':popover-open')) panel.hidePopover()
    }
  }, [anchor, popup, language])

  return createPortal(<div ref={popup} popover="manual" data-component-overlay=""
    dir={language === 'fa' ? 'rtl' : 'ltr'} tabIndex={-1} {...props}/>, document.body)
}
