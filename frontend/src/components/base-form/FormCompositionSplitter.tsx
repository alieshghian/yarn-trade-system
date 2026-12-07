import { useContext, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { captureDesignerPointer } from './designer'
import { OperationalGridCustomizationContext } from './operationalGridCustomization'

type Props = { editor: ReactNode; grid: ReactNode; language: 'fa' | 'en' | 'zh'; fill?: boolean; initialRatio?: number; upperIsGrid?: boolean }

/** Resize the viewport of an adjacent editor and table without rewriting their saved section geometry. */
export function FormCompositionSplitter({ editor, grid, language, fill, initialRatio = 1, upperIsGrid = false }: Props) {
  const customization = useContext(OperationalGridCustomizationContext)
  const [heights, setHeights] = useState<{ editor: number; grid: number } | null>(null)
  const resize = (handle: HTMLButtonElement) => {
    const editorHeight = handle.previousElementSibling?.getBoundingClientRect().height ?? 0
    const gridHeight = handle.nextElementSibling?.getBoundingClientRect().height ?? 0
    const minimumEditor = Math.min(upperIsGrid ? 160 : 96, editorHeight)
    const minimumGrid = Math.min(upperIsGrid ? 96 : 160, gridHeight)
    return (offset: number) => {
      const height = Math.max(minimumEditor, Math.min(editorHeight + gridHeight - minimumGrid, editorHeight + offset))
      const remainder = editorHeight + gridHeight - height
      if (fill && customization) customization.updateEditorRatio(height / Math.max(1, remainder))
      else setHeights({ editor: height, grid: remainder })
    }
  }
  const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const resizeBy = resize(event.currentTarget)
    captureDesignerPointer(event, (_dx, dy) => resizeBy(dy), () => {})
  }
  const handleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    event.stopPropagation()
    resize(event.currentTarget)(event.key === 'ArrowUp' ? -8 : 8)
  }
  const ratio = customization?.editorRatio ?? (heights ? heights.editor / Math.max(1, heights.grid) : initialRatio)
  const style = fill ? { '--composition-editor-track': `${ratio}fr` } as CSSProperties
    : heights ? { '--composition-editor-height': heights.editor + 'px', '--composition-grid-height': heights.grid + 'px' } as CSSProperties : undefined
  const label = language === 'fa' ? 'تغییر ارتفاع بخش فیلدها و جدول' : language === 'zh' ? '调整字段区和表格的高度' : 'Resize editor and table'
  return <div className="form-composition-split" style={style} data-split-fill={fill || undefined} data-split-adjusted={Boolean(heights) || undefined}>
    {editor}
    <button type="button" className="base-form-splitter" aria-label={label} title={label} aria-keyshortcuts="ArrowUp ArrowDown" disabled={customization?.canResizeSplit === false} onPointerDown={startDrag} onKeyDown={handleKey}><span /></button>
    {grid}
  </div>
}
