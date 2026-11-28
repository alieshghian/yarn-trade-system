import type { PointerEvent } from 'react'

export function DesignerActionMoveHandle({ id, label, language, onMove, onMoveKey }: {
  id: string
  label: string
  language: 'fa' | 'en' | 'zh'
  onMove: (event: PointerEvent<HTMLButtonElement>, id: string) => void
  onMoveKey?: (handle: HTMLButtonElement, id: string, direction: 'left' | 'right') => void
}) {
  const title = language === 'fa' ? 'جابه‌جایی ' + label : language === 'zh' ? '移动 ' + label : 'Move ' + label
  return <button type="button" className="designer-move-handle designer-action-move-handle" aria-label={title} title={title}
    aria-keyshortcuts="ArrowLeft ArrowRight" onPointerDown={event => onMove(event,id)}
    onClick={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault(); event.stopPropagation()
      onMoveKey?.(event.currentTarget,id,event.key === 'ArrowLeft' ? 'left' : 'right')
    }}>↔</button>
}
