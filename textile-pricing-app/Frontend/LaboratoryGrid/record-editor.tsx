import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { FormAppearance, appearanceColor, foregroundFor, type FormAppearanceValue } from './exora/FormAppearance'
import { LayoutDesigner, LayoutField, LayoutGrid, useFormLayout } from './exora/FormLayout'
import type { Layout, PositionedField } from './exora/layoutGeometry'
import { layoutPointerDrag, type LayoutPointer, type LayoutPointerEvent } from './layout-pointer-drag'
import SystemDateInput from './exora/SystemDateInput'
import './exora/global-trade-controls.css'
import './exora/document-date.css'

const defaultAppearance = { fontSize: 14 }
type Field = { node: HTMLElement; id: string; label: string }
type NestedField = { id: string; label: string; selector: string; width: number; enter?: boolean }
type NestedGroup = { parent: string; id: string; label: string; selector: string; fields: NestedField[] }
type NestedInstance = {
  key: number; host: HTMLElement; group: NestedGroup; replica: boolean
  fields: Array<NestedField & { node: HTMLElement }>
}

function NestedRecordFields({ node, groups, entry }: { node: HTMLElement; groups: NestedGroup[]; entry: boolean }) {
  const [instances, setInstances] = useState<NestedInstance[]>([])
  useLayoutEffect(() => {
    const registered = new WeakMap<HTMLElement, NestedInstance>()
    let nextKey = 0
    const refresh = () => {
      const next = groups.flatMap(group => [...node.querySelectorAll<HTMLElement>(group.selector)].flatMap((row, index) => {
        const current = registered.get(row)
        if (current) return [{ ...current, replica: index > 0 }]
        const fields = group.fields.flatMap(field => {
          const node = row.querySelector<HTMLElement>(field.selector)
          return node ? [{ ...field, node }] : []
        })
        if (fields.length !== group.fields.length) return []
        const host = document.createElement('div')
        host.className = 'record-nested-host'
        fields[0].node.before(host)
        const instance = { key: nextKey++, host, group, fields, replica: index > 0 }
        registered.set(row, instance)
        return [instance]
      }))
      setInstances(previous => previous.length === next.length &&
        previous.every((item, i) => item.key === next[i].key && item.replica === next[i].replica) ? previous : next)
    }
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(node, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [node, groups])

  return instances.map(instance => createPortal(
    <LayoutGrid group={instance.group.id} title={instance.group.label} replica={instance.replica} compact className="record-nested-fields">
      {instance.fields.map(field => <LayoutField key={field.id} id={field.id} title={field.label} enter={field.enter !== false}>
        <FieldContent node={field.node} label={field.label} entry={entry} />
      </LayoutField>)}
    </LayoutGrid>, instance.host, instance.key))
}

function readSetting<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

function FieldContent({ node, entry, label }: { node: HTMLElement; entry: boolean; label: string }) {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { slot.current?.append(node) }, [node])
  const date = node.querySelector<HTMLInputElement>('[data-shared-date]')
  const [dateValue, setDateValue] = useState(date?.value ?? '')
  const inlineLabel = node.hasAttribute('data-inline-record-label')
  if (date) return <div className="document-date-shell">
    <div ref={slot} hidden />
    <div className="date-field document-date">
      <span className="field-label">{label}</span>
      <SystemDateInput value={dateValue} onChange={value => {
        date.value = value
        setDateValue(value)
        date.dispatchEvent(new Event('change', { bubbles: true }))
      }} disabled={!entry} ariaLabel={label} />
    </div>
  </div>
  const contents = <div ref={slot} className={inlineLabel ? 'record-inline-label-source' : undefined} />
  return inlineLabel ? <div className="record-inline-label">{contents}</div> : contents
}

function RecordEditor({ fields, title, titleId, caption, storage, defaults, entry, layoutId, nested }: {
  fields: Field[]; title: string; titleId: string; caption: HTMLElement | null; storage: string; defaults: Layout; entry: boolean; layoutId: string
  nested: Map<string, NestedGroup[]>
}) {
  const captionSlot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (caption) captionSlot.current?.append(caption) }, [caption])
  const panel = useRef<HTMLDivElement>(null)
  const [appearance, setAppearance] = useState(() => readSetting<FormAppearanceValue>(storage + '.appearance', defaultAppearance))
  const layout = useFormLayout(layoutId, storage)
  const effectiveLayout = useMemo(() => {
    const saved = layout.effective
    if (saved?.version !== 2 || defaults.version !== 2) return saved ?? defaults

    const inlineIds = new Set(fields.filter(field => field.node.hasAttribute('data-inline-record-label')).map(field => field.id))
    const additions = defaults.fields.filter(field => inlineIds.has(field.id) && !saved.fields.some(item => item.id === field.id))
    const nestedAdditions = defaults.fields.filter(field => field.group !== 'main' && !saved.fields.some(item => item.group === field.group))
    const row = additions[0]?.row
    // A pre-existing organizational layout can predate these fields. Add their default row in the view.
    const insertMetadata = row && !saved.fields.some(field => field.group === 'main' && field.row >= 64)
    if (!insertMetadata && !nestedAdditions.length) return saved
    return {
      version: 2,
      fields: [
        ...saved.fields.map(field => insertMetadata && field.group === 'main' && field.row >= row ? { ...field, row: field.row + 1 } : field),
        ...(insertMetadata ? additions.map((field, index) => ({ ...field, order: index + 1 })) : []),
        ...nestedAdditions
      ]
    } satisfies Layout
  }, [defaults, fields, layout.effective])
  const [design, setDesign] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useLayoutEffect(() => {
    const surface = panel.current
    const grid = surface?.querySelector<HTMLElement>(':scope > .layout-grid')
    const toolbar = surface?.querySelector<HTMLElement>(':scope > .layout-toolbar')
    if (!design || !grid || !toolbar || !surface) return

    function scrollHost(element: HTMLElement) {
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent.scrollHeight > parent.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) return parent
      }
      return document.scrollingElement as HTMLElement
    }

    const host = scrollHost(grid)
    function viewportEdges() {
      const viewport = host.getBoundingClientRect()
      return host === document.scrollingElement
        ? { top: 0, bottom: window.innerHeight }
        : { top: Math.max(0, viewport.top + host.clientTop), bottom: Math.min(window.innerHeight, viewport.top + host.clientTop + host.clientHeight) }
    }

    function dockToolbar() {
      const bounds = grid!.getBoundingClientRect()
      toolbar!.style.left = bounds.left + 'px'
      toolbar!.style.width = bounds.width + 'px'
      toolbar!.style.bottom = window.innerHeight - viewportEdges().bottom + 'px'
    }

    dockToolbar()
    const resize = new ResizeObserver(dockToolbar)
    resize.observe(grid)
    resize.observe(host)
    window.addEventListener('resize', dockToolbar)
    window.addEventListener('scroll', dockToolbar, true)

    let scroller: HTMLElement | null = null
    let velocity = 0
    let frame = 0

    function stop() {
      cancelAnimationFrame(frame)
      frame = 0
      velocity = 0
      scroller = null
    }

    function scroll() {
      if (!scroller || !velocity) {
        frame = 0
        return
      }
      const previous = scroller.scrollTop
      scroller.scrollTop += velocity
      frame = scroller.scrollTop === previous ? 0 : requestAnimationFrame(scroll)
    }

    function start(event: DragEvent) {
      const handle = event.target instanceof Element ? event.target.closest('.layout-field-select[draggable="true"]') : null
      scroller = handle ? host : null
    }

    function move(event: LayoutPointer, maximumEdge = 72) {
      if (!scroller) return
      const bounds = grid!.getBoundingClientRect()
      const viewport = viewportEdges()
      const top = viewport.top
      const bottom = Math.min(toolbar!.getBoundingClientRect().top, viewport.bottom)
      const edge = Math.min(maximumEdge, (bottom - top) / 4)
      const inside = edge > 0 && event.clientX >= bounds.left && event.clientX <= bounds.right &&
        event.clientY >= top - edge && event.clientY <= bottom + edge

      velocity = !inside ? 0 : event.clientY < top + edge
        ? -Math.ceil(18 * Math.min(edge, top + edge - event.clientY) / edge)
        : event.clientY > bottom - edge
          ? Math.ceil(18 * Math.min(edge, event.clientY - bottom + edge) / edge)
          : 0
      if (velocity && !frame) scroll()
    }

    function movePointer(event: Event) {
      const { phase, point } = (event as LayoutPointerEvent).detail
      if (phase === 'start') scroller = host
      else if (phase === 'move') move(point, 24)
      else stop()
    }

    surface.addEventListener(layoutPointerDrag, movePointer)
    surface.addEventListener('dragstart', start, true)
    window.addEventListener('dragover', move, true)
    window.addEventListener('dragend', stop, true)
    window.addEventListener('drop', stop, true)
    window.addEventListener('blur', stop)
    return () => {
      stop()
      resize.disconnect()
      window.removeEventListener('resize', dockToolbar)
      window.removeEventListener('scroll', dockToolbar, true)
      surface.removeEventListener(layoutPointerDrag, movePointer)
      surface.removeEventListener('dragstart', start, true)
      window.removeEventListener('dragover', move, true)
      window.removeEventListener('dragend', stop, true)
      window.removeEventListener('drop', stop, true)
      window.removeEventListener('blur', stop)
    }
  }, [design, expanded])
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
    {caption && <div ref={captionSlot} />}
    <LayoutDesigner root={panel} effective={effectiveLayout} storage={storage}
      editing={design} fieldWidth={230} close={() => setDesign(false)} write={layout.write}>
      <LayoutGrid className="record-workbench-fields">
        {fields.map(field => {
          const groups = nested.get(field.id)
          return <LayoutField key={field.id} id={field.id} title={field.label} enter={!field.node.hasAttribute('data-layout-skip-entry')}
            section={Boolean(groups)} hideable={field.node.hasAttribute('data-layout-hideable')}>
            <FieldContent node={field.node} entry={entry} label={field.label} />
            {groups && <NestedRecordFields node={field.node} groups={groups} entry={entry} />}
          </LayoutField>
        })}
      </LayoutGrid>
    </LayoutDesigner>
  </div>
}

export function mountRecordEditor(host: HTMLElement, storage: string, rowSizes: number[], entry: boolean, layoutId: string, nestedGroups: NestedGroup[] = []) {
  const title = host.querySelector('h2')!
  const caption = host.querySelector<HTMLElement>('[data-record-caption]')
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
  const nested = new Map<string, NestedGroup[]>()
  for (const group of nestedGroups) nested.set(group.parent, [...(nested.get(group.parent) ?? []), group])
  const nestedDefaults = nestedGroups.flatMap(group => {
    let start = 0
    return group.fields.map((field, index): PositionedField => {
      const position = { id: field.id, group: group.id, row: 1, start, width: field.width, order: index + 1, enter: null, skip: false }
      start += field.width
      return position
    })
  })
  const defaults: Layout = { version: 2, fields: [...positioned, ...nestedDefaults] }
  const error = host.querySelector('[role=alert]')
  const rootHost = document.createElement('div')
  host.insertBefore(rootHost, error)
  title.remove()
  source.remove()
  const root = createRoot(rootHost)
  const render = (editing: boolean) => flushSync(() => root.render(<RecordEditor
    fields={fields} title={title.textContent ?? ''} titleId={title.id} caption={caption} storage={storage} defaults={defaults} entry={editing} layoutId={layoutId} nested={nested}
  />))
  render(entry)
  return { render }
}
