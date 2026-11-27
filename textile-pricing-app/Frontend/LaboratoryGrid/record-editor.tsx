import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { FormAppearance, appearanceColor, foregroundFor, type FormAppearanceValue } from './exora/FormAppearance'
import { LayoutDesigner, LayoutField, LayoutGrid, useFormLayout } from './exora/FormLayout'
import type { Layout } from './exora/layoutGeometry'
import SystemDateInput from './exora/SystemDateInput'
import './exora/global-trade-controls.css'

const defaultAppearance = { fontSize: 14 }
type Field = { node: HTMLElement; id: string; label: string }

function readSetting<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

function FieldContent({ node, entry }: { node: HTMLElement; entry: boolean }) {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { slot.current?.append(node) }, [node])
  const date = node.querySelector<HTMLInputElement>('[data-shared-date]')
  const [dateValue, setDateValue] = useState(date?.value ?? '')
  return <>
    <div ref={slot} />
    {date && <SystemDateInput value={dateValue} onChange={value => {
      date.value = value
      setDateValue(value)
      date.dispatchEvent(new Event('change', { bubbles: true }))
    }} disabled={!entry} ariaLabel="تاریخ آنالیز" />}
  </>
}

function RecordEditor({ fields, title, titleId, storage, defaults, entry, layoutId }: {
  fields: Field[]; title: string; titleId: string; storage: string; defaults: Layout; entry: boolean; layoutId: string
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [appearance, setAppearance] = useState(() => readSetting<FormAppearanceValue>(storage + '.appearance', defaultAppearance))
  const layout = useFormLayout(layoutId, storage)
  const [design, setDesign] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const panelColor = appearanceColor(appearance, 'panelColor')
  const headerColor = appearanceColor(appearance, 'headerColor')
  function changeAppearance(next: FormAppearanceValue) {
    try { localStorage.setItem(storage + '.appearance', JSON.stringify(next)) } catch { /* Apply for this session. */ }
    setAppearance(next)
  }
  return <div ref={panel} className={'record-editor-surface' + (expanded ? ' record-editor-expanded' : '')}
    data-no-f3={design || undefined} data-layout-editing={design || undefined} data-record-mode={entry ? 'entry' : 'browse'} data-form-font={appearance.font ?? 'default'}
    style={{ '--form-font-size': appearance.fontSize + 'px', '--form-panel-color': panelColor,
      '--form-header-color': headerColor, '--form-panel-ink': foregroundFor(panelColor),
      '--form-header-ink': foregroundFor(headerColor) } as CSSProperties}
    onKeyDown={event => {
      if (expanded && !design && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        setExpanded(false)
      }
    }}>
    <header className="record-editor-heading">
      <h2 id={titleId}>{title}</h2>
      <div data-no-f3>
        <button type="button" className="quiet" onClick={() => setExpanded(value => !value)}
          aria-pressed={expanded}>{expanded ? 'بازگردانی' : 'بزرگ‌نمایی'}</button>
        <FormAppearance appearance={appearance} change={changeAppearance} reset={() => changeAppearance(defaultAppearance)}
          layout={layout.canPublish || layout.error ? { open: () => setDesign(true), loaded: layout.loaded, error: layout.error } : undefined} />
      </div>
    </header>
    <LayoutDesigner root={panel} effective={layout.effective ?? defaults} storage={storage}
      editing={design} fieldWidth={230} close={() => setDesign(false)} write={layout.write}>
      <LayoutGrid className="record-workbench-fields">
        {fields.map(field => <LayoutField key={field.id} id={field.id} title={field.label} enter={field.id !== 'production-catalog-trigger'} hideable={field.node.hasAttribute('data-layout-hideable')}>
          <FieldContent node={field.node} entry={entry} />
        </LayoutField>)}
      </LayoutGrid>
    </LayoutDesigner>
  </div>
}

export function mountRecordEditor(host: HTMLElement, storage: string, rowSizes: number[], entry: boolean, layoutId: string) {
  const title = host.querySelector('h2')!
  const source = host.querySelector<HTMLElement>('[data-record-fields]')!
  const fields = [...source.children].flatMap(node => {
    if (!(node instanceof HTMLElement)) return []
    const id = node.dataset.layoutControl ?? node.querySelector<HTMLElement>('input, select')?.id
    const label = node.dataset.layoutLabel ?? node.querySelector('label')?.textContent?.trim()
    return id && label ? [{ node, id, label }] : []
  })
  const positioned = rowSizes.flatMap((count, row) => {
    const first = rowSizes.slice(0, row).reduce((sum, size) => sum + size, 0)
    return fields.slice(first, first + count).map((field, index) => ({
      id: field.id, group: 'main', row: row + 1, start: Math.floor(index * 120 / count),
      width: Math.floor((index + 1) * 120 / count) - Math.floor(index * 120 / count),
      order: first + index + 1, enter: null, skip: false
    }))
  })
  const defaults: Layout = { version: 2, fields: positioned }
  const error = host.querySelector('[role=alert]')
  const rootHost = document.createElement('div')
  host.insertBefore(rootHost, error)
  title.remove()
  source.remove()
  const root = createRoot(rootHost)
  const render = (editing: boolean) => flushSync(() => root.render(<RecordEditor
    fields={fields} title={title.textContent ?? ''} titleId={title.id} storage={storage} defaults={defaults} entry={editing} layoutId={layoutId}
  />))
  render(entry)
  return { render }
}
