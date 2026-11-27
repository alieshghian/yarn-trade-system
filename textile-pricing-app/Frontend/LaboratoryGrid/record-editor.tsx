import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { FormAppearance, appearanceColor, foregroundFor, type FormAppearanceValue } from './exora/FormAppearance'
import { LayoutDesigner, LayoutField, LayoutGrid } from './exora/FormLayout'
import type { Layout } from './exora/layoutGeometry'

const defaultAppearance = { fontSize: 14 }
type Field = { node: HTMLElement; id: string; label: string }

function readSetting<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

function FieldContent({ node }: { node: HTMLElement }) {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { slot.current?.append(node) }, [node])
  return <div ref={slot} />
}

function RecordEditor({ fields, title, titleId, storage, defaults, entry }: {
  fields: Field[]; title: string; titleId: string; storage: string; defaults: Layout; entry: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [appearance, setAppearance] = useState(() => readSetting<FormAppearanceValue>(storage + '.appearance', defaultAppearance))
  const [layout, setLayout] = useState(() => readSetting<Layout | undefined>(storage + '.layout', undefined))
  const [design, setDesign] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const panelColor = appearanceColor(appearance, 'panelColor')
  const headerColor = appearanceColor(appearance, 'headerColor')
  function changeAppearance(next: FormAppearanceValue) {
    try { localStorage.setItem(storage + '.appearance', JSON.stringify(next)) } catch { /* Apply for this session. */ }
    setAppearance(next)
  }
  async function writeLayout(next?: Layout) {
    if (next) localStorage.setItem(storage + '.layout', JSON.stringify(next))
    else localStorage.removeItem(storage + '.layout')
    setLayout(next)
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
          layout={{ open: () => setDesign(true), loaded: true, error: '' }} />
      </div>
    </header>
    <LayoutDesigner root={panel} effective={layout ?? defaults} defaults={defaults} canReset={Boolean(layout)}
      editing={design} fieldWidth={230} close={() => setDesign(false)} write={writeLayout}>
      <LayoutGrid className="record-workbench-fields">
        {fields.map(field => <LayoutField key={field.id} id={field.id} title={field.label}>
          <FieldContent node={field.node} />
        </LayoutField>)}
      </LayoutGrid>
    </LayoutDesigner>
  </div>
}

export function mountRecordEditor(host: HTMLElement, storage: string, rowSizes: number[], entry: boolean) {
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
    fields={fields} title={title.textContent ?? ''} titleId={title.id} storage={storage} defaults={defaults} entry={editing}
  />))
  render(entry)
  return { render }
}
