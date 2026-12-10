import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { FormAppearance, appearanceColor, foregroundFor, type FormAppearanceValue } from './exora/FormAppearance'
import { LayoutDesigner, LayoutField, LayoutGrid, useFormLayout } from './exora/FormLayout'
import { isPairedProductionGroup, keepProductionPairsTogether } from './production-layout-fields'
import type { Layout, PositionedField } from './exora/layoutGeometry'
import { layoutPointerDrag, type LayoutPointer, type LayoutPointerEvent } from './layout-pointer-drag'
import SystemDateInput from './exora/SystemDateInput'
import { ExpandIcon } from './global-trade/ExpandIcon'
import { defaultAppearance, readSetting } from './form-appearance'
import './exora/global-trade-controls.css'
import './exora/document-date.css'

type Field = { node: HTMLElement; id: string; label: string }
const productionSectionOrder = ['production-weft', 'production-beams']
const weftCountFields = ['weft-row-count', 'weft-pick-count', 'weft-plan-picks']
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
      }} disabled={!entry || node.dataset.recordDateReadonly === 'true'} ariaLabel={label} />
    </div>
  </div>
  const contents = <div ref={slot} className={inlineLabel ? 'record-inline-label-source' : undefined} />
  return inlineLabel ? <div className="record-inline-label">{contents}</div> : contents
}

type LayoutPreferences = NonNullable<Parameters<typeof useFormLayout>[2]>

function RecordEditor({ fields, title, titleId, caption, storage, defaults, entry, layoutId, nested, workbench, headingHost, estimated, headerAction, appearanceTarget, defaultFontSize, headingStatus, layoutPreferences }: {
  fields: Field[]; title: string; titleId: string; caption: HTMLElement | null; storage: string; defaults: Layout; entry: boolean; layoutId: string
  nested: Map<string, NestedGroup[]>; workbench?: HTMLFormElement
  headingHost: HTMLElement
  layoutPreferences?: LayoutPreferences
  headerAction: HTMLElement | null
  appearanceTarget?: HTMLElement
  defaultFontSize?: number
  headingStatus: HTMLElement | null
  estimated?: boolean
}) {
  const statusSlot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (headingStatus) statusSlot.current?.append(headingStatus) }, [headingStatus])
  const actionSlot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (headerAction) actionSlot.current?.append(headerAction) }, [headerAction])
  const captionSlot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (caption) captionSlot.current?.append(caption) }, [caption])
  const panel = useRef<HTMLDivElement>(null)
  const [appearance, setAppearance] = useState(() => readSetting<FormAppearanceValue>(storage + '.appearance', { ...defaultAppearance, fontSize: defaultFontSize ?? defaultAppearance.fontSize }))
  useLayoutEffect(() => {
    if (!appearanceTarget) return
    appearanceTarget.style.setProperty("--form-font-size", appearance.fontSize + "px")
    const color = appearanceColor(appearance, "panelColor")
    appearanceTarget.style.setProperty("--form-panel-color", color)
    appearanceTarget.style.setProperty("--form-panel-ink", foregroundFor(color))
  }, [appearance, appearanceTarget])
  const layout = useFormLayout(layoutId, storage, layoutPreferences)
  const [weftShare, setWeftShare] = useState(() => readSetting(storage + '.weftShare', 48))
  const yarnColumns = useRef<HTMLDivElement>(null)
  function resizeYarnColumns(next: number) {
    const share = Math.max(34, Math.min(66, Math.round(next)))
    setWeftShare(share)
    try { localStorage.setItem(storage + '.weftShare', JSON.stringify(share)) } catch { /* Apply for this session. */ }
  }
  const effectiveLayout = useMemo(() => {
    let saved = layout.effective
    if (saved?.version !== 2 || defaults.version !== 2) return saved ?? defaults

    if (layoutId === 'production-analysis') {
      const positions = saved.fields;
      const retired = new Set(['warp-remove', 'weft-remove', 'Input_WarpWastePercent', 'Input_WeftWastePercent',
        'Input_StartPick', 'Input_RawWidthCm', 'Input_FinishedWidthCm', 'Input_WarpExtraPercent', 'Input_CycleCapacity',
        'production-weft-settings', 'beam-yarn-types', 'beam-allocation', 'warp-stage-count',
        'beam-yarn-row-count', ...productionSectionOrder]);
      const oldWarpRows = positions.some(field => field.id === 'warp-extra')
      const liveFields = positions.flatMap(field => {
        if (retired.has(field.id) || field.group === 'weft-header' || oldWarpRows && field.group === 'warp-step') return []
        if (!oldWarpRows) return [field]
        if (field.id === 'beam-ends') return [{...field, row:1, start:0, width:34}]
        if (field.id === 'beam-yarn-count') return [{...field, row:1, start:34, width:34}]
        return [field]
      })
      const yarnCount = liveFields.find(field => field.id === 'weft-row-count')
      const cycleLength = liveFields.find(field => field.id === 'weft-pick-count')
      if (yarnCount && cycleLength && cycleLength.row === yarnCount.row &&
          cycleLength.start < yarnCount.start && yarnCount.start - cycleLength.start - cycleLength.width <= 2) {
        const { row, start, width, order } = yarnCount
        liveFields[liveFields.indexOf(yarnCount)] = {
          ...yarnCount, row: cycleLength.row, start: cycleLength.start, width: cycleLength.width, order: cycleLength.order
        }
        liveFields[liveFields.indexOf(cycleLength)] = { ...cycleLength, row, start, width, order }
      }
      const beamEnds = liveFields.find(field => field.id === 'beam-ends')
      const newBeamCount = defaults.fields.find(field => field.id === 'beam-yarn-count')
      const needsBeamMigration = beamEnds && newBeamCount && !liveFields.some(field => field.id === newBeamCount.id)
      const compactBeamFields = needsBeamMigration
        ? [{ ...beamEnds, row:1, start:0, width:34, rowGap:undefined },
          { ...newBeamCount, row:1, start:34, width:34, rowGap:undefined }]
        : []
      const lastMainRow = Math.max(0, ...liveFields.filter(field => field.group === 'main').map(field => field.row))
      const newCounts = defaults.fields.filter(field => weftCountFields.includes(field.id) &&
        !liveFields.some(item => item.id === field.id))
      saved = {
        version: 2,
        fields: [
          ...liveFields.filter(field => !needsBeamMigration || field !== beamEnds),
          ...newCounts.map((field, index) => ({ ...field, row: Math.min(lastMainRow + 1, 64),
            start: index * 24, width: 24 })),
          ...compactBeamFields
        ]
      };
    }

    if (layoutId === 'fabric-catalog') {
      const construction = defaults.fields.find(field => field.id === 'Catalog_IsCircularKnit')
      const group = saved.fields.find(field => field.id === 'Catalog_ProductGroupName')
      if (construction && group && !saved.fields.some(field => field.id === construction.id)) {
        const rowFields = saved.fields.filter(field => field.group === 'main' && field.row === group.row)
        const width = Math.min(20, group.width)
        const scale = (120 - width) / 120
        const start = Math.round(group.start * scale)
        saved = { version: 2, fields: [
          ...saved.fields.map(field => {
            const order = field.group === 'main' && field.order >= group.order ? field.order + 1 : field.order
            const enter = field.group === 'main' && group.enter != null && field.enter != null && field.enter >= group.enter ? field.enter + 1 : field.enter
            if (!rowFields.includes(field)) return { ...field, order, enter }
            const left = Math.round(field.start * scale)
            const right = Math.round((field.start + field.width) * scale)
            return { ...field, start: left + (field.start >= group.start ? width : 0), width: right - left, order, enter }
          }),
          { ...construction, row: group.row, start, width, order: group.order, enter: group.enter }
        ] }
      }
      const codePosition = saved.fields.find(field => field.id === 'Catalog_Code')
      const constructionPosition = saved.fields.find(field => field.id === 'Catalog_IsCircularKnit')
      if (codePosition && constructionPosition) {
        const positions = saved.fields.filter(field => field.group === 'main')
          .sort((a, b) => a.row - b.row || a.start - b.start)
        const codeIndex = positions.indexOf(codePosition)
        const constructionIndex = positions.indexOf(constructionPosition)
        if (codeIndex >= 0 && constructionIndex > codeIndex) {
          const slots = positions.slice(codeIndex, constructionIndex + 1)
          const fieldsInOrder = [constructionPosition, ...slots.slice(0, -1)]
          const changes = new Map(fieldsInOrder.map((field, index) => {
            const { row, start, width, order, enter } = slots[index]
            return [field.id, { ...field, row, start, width, order, enter }] as const
          }))
          saved = { ...saved, fields: saved.fields.map(field => changes.get(field.id) ?? field) }
        }
      }
      const type = saved.fields.find(field => field.id === 'Catalog_ProductType')
      const groupPosition = saved.fields.find(field => field.id === 'Catalog_ProductGroupName')
      if (type && groupPosition && (type.row > groupPosition.row || type.row === groupPosition.row && type.start > groupPosition.start)) {
        const slot = ({ row, start, width, order, enter }: typeof type) => ({ row, start, width, order, enter })
        saved = { ...saved, fields: saved.fields.map(field => field === type ? { ...field, ...slot(groupPosition) }
          : field === groupPosition ? { ...field, ...slot(type) } : field) }
      }
      const densityIds = new Set(fields.filter(field => field.node.hasAttribute('data-fabric-density-field')).map(field => field.id))
      const configured = new Set(saved.fields.map(field => field.id))
      const additions = defaults.fields.filter(field => densityIds.has(field.id) && !configured.has(field.id))
      if (additions.length) {
        const lastSavedRow = Math.max(0, ...saved.fields.filter(field => field.group === 'main').map(field => field.row))
        const firstAdditionRow = Math.min(...additions.map(field => field.row))
        saved = { version: 2, fields: [
          ...saved.fields, ...additions.map(field => ({...field, row: Math.min(64, lastSavedRow + 1 + field.row - firstAdditionRow)}))
        ] }
      }
    }

    const inlineIds = new Set(fields.filter(field => field.node.hasAttribute('data-inline-record-label')).map(field => field.id))
    const additions = defaults.fields.filter(field => inlineIds.has(field.id) && !saved.fields.some(item => item.id === field.id))
    const nestedAdditions = defaults.fields.filter(field => field.group !== 'main' && !saved.fields.some(item => item.group === field.group))
    const row = additions[0]?.row
    // A pre-existing organizational layout can predate these fields. Add their default row in the view.
    const insertMetadata = row && !saved.fields.some(field => field.group === 'main' && field.row >= 64)
    const paired = keepProductionPairsTogether(saved.fields)
    if (paired !== saved.fields) saved = { ...saved, fields: paired }
    if (!insertMetadata && !nestedAdditions.length) return saved
    return {
      version: 2,
      fields: [
        ...saved.fields.map(field => insertMetadata && field.group === 'main' && field.row >= row ? { ...field, row: field.row + 1 } : field),
        ...(insertMetadata ? additions.map((field, index) => ({ ...field, order: index + 1 })) : []),
        ...nestedAdditions
      ]
    } satisfies Layout
  }, [defaults, fields, layout.effective, layoutId])
  const [inactiveFields, setInactiveFields] = useState<Set<string>>(new Set())
  useLayoutEffect(() => {
    if (layoutId !== 'fabric-catalog') return
    const conditional = fields.filter(field => field.node.hasAttribute('data-fabric-density-field'))
    const refresh = () => setInactiveFields(new Set(conditional.filter(field => field.node.hidden).map(field => field.id)))
    const observer = new MutationObserver(refresh)
    conditional.forEach(field => observer.observe(field.node, { attributes: true, attributeFilter: ['hidden'] }))
    refresh()
    return () => observer.disconnect()
  }, [fields, layoutId])
  const [design, setDesign] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const catalog = layoutId === 'fabric-catalog'
    ? headingHost.closest<HTMLFormElement>('#production-catalog-form') : null
  useLayoutEffect(() => {
    headingHost.parentElement?.classList.toggle('record-editor-expanded', expanded && !catalog && !appearanceTarget)
    appearanceTarget?.parentElement?.toggleAttribute('data-pricing-expanded', expanded)
    catalog?.toggleAttribute('data-fabric-expanded', expanded)
    catalog?.removeAttribute('data-fabric-split-override')
  }, [expanded, catalog, headingHost, appearanceTarget])
  useLayoutEffect(() => {
    if (!catalog) return
    const sync = () => setExpanded(entry && catalog.hasAttribute('data-fabric-variable'))
    const observer = new MutationObserver(sync)
    observer.observe(catalog, { attributes: true, attributeFilter: ['data-fabric-variable'] })
    sync()
    return () => observer.disconnect()
  }, [catalog, entry])
  const [wholePanel, setWholePanel] = useState(entry)
  useLayoutEffect(() => { if (workbench) setWholePanel(entry) }, [entry, workbench])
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
      const bottom = workbench ? Math.min(window.innerHeight - 8, workbench.getBoundingClientRect().bottom) : viewportEdges().bottom
      toolbar!.style.bottom = window.innerHeight - bottom + 'px'
      if (workbench) surface!.style.setProperty('--record-layout-overlay', toolbar!.offsetHeight + 'px')
    }

    dockToolbar()
    const resize = new ResizeObserver(dockToolbar)
    resize.observe(grid)
    resize.observe(host)
    if (workbench) resize.observe(toolbar)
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
      if (phase === 'start') {
        const group = (event.target as Element).closest<HTMLElement>('.layout-grid')?.dataset.layoutGroup
        scroller = group && isPairedProductionGroup(group) ? null : host
      } else if (phase === 'move') move(point, 24)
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
      surface.style.removeProperty('--record-layout-overlay')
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
  const panelExpanded = design || (workbench ? wholePanel : expanded)
  const productionSections = layoutId === 'production-analysis'
    ? productionSectionOrder.flatMap(id => fields.filter(field => field.id === id))
    : []
  const renderProductionSection = (field: Field, index: number) => (
    <section key={field.id} aria-label={field.label} data-production-section={field.id}
      data-layout-section data-focus-order={10_000 + index}>
      <FieldContent node={field.node} label={field.label} entry={entry} />
      <NestedRecordFields node={field.node} groups={nested.get(field.id)!} entry={entry} />
    </section>
  )
  return <div ref={panel} className={'record-editor-surface' + (expanded && !catalog && !appearanceTarget ? ' record-editor-expanded' : '')}
    data-no-f3={design || undefined} data-layout-editing={design || undefined} data-record-mode={entry ? 'entry' : 'browse'}
    style={{ '--form-font-size': appearance.fontSize + 'px', '--form-panel-color': panelColor,
      '--form-header-color': headerColor, '--form-panel-ink': foregroundFor(panelColor),
      '--form-header-ink': foregroundFor(headerColor) } as CSSProperties}
    onKeyDown={event => {
      if (expanded && !design && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        setExpanded(false)
      }
    }}>
    {createPortal(<header className="record-editor-heading" style={{ backgroundColor: headerColor, color: foregroundFor(headerColor) }}>
      <div className="record-editor-title"><h2 id={titleId}>{title}</h2>{estimated !== undefined && (estimated || entry) && <span className="record-estimated-status">تخمینی</span>}</div>
      <div data-no-f3>
        {headerAction && <div ref={actionSlot} hidden={design} />}
        <button type="button" className="record-expand-toggle"
          aria-label={panelExpanded ? 'بازگرداندن اندازهٔ پنل' : 'بزرگ‌نمایی پنل'}
          title={panelExpanded ? 'بازگرداندن اندازهٔ پنل' : 'بزرگ‌نمایی پنل'} onClick={() => {
          if (workbench) {
            workbench.dataset.productionPanel = wholePanel ? "split" : "editor"
            setWholePanel(!wholePanel)
          } else setExpanded(value => !value)
        }}
          disabled={design} aria-pressed={panelExpanded}><ExpandIcon expanded={panelExpanded} /></button>
        <FormAppearance appearance={appearance} change={changeAppearance} reset={() => changeAppearance({ ...defaultAppearance, fontSize: defaultFontSize ?? defaultAppearance.fontSize })}
          operational={Boolean(workbench?.querySelector('#production-cycle-settings'))}
          layout={layout.canPublish || layout.error ? { open: () => setDesign(true), loaded: layout.loaded, error: layout.error } : undefined} />
      </div>
      {headingStatus && <div className="record-heading-status" ref={statusSlot} />}
    </header>, headingHost)}
    {caption && <div ref={captionSlot} />}
    <LayoutDesigner root={panel} effective={effectiveLayout} storage={storage}
      editing={design} fieldWidth={230} close={() => setDesign(false)} write={layout.write}>
      <LayoutGrid className="record-workbench-fields">
        {fields.filter(field => !productionSections.includes(field)).map(field => {
          const groups = nested.get(field.id)
          return <LayoutField key={field.id} id={field.id} title={field.label} enter={!field.node.hasAttribute('data-layout-skip-entry')}
            section={Boolean(groups)} hidden={inactiveFields.has(field.id)} hideable={field.node.hasAttribute('data-layout-hideable')}>
            <FieldContent node={field.node} entry={entry} label={field.label} />
            {groups && <NestedRecordFields node={field.node} groups={groups} entry={entry} />}
          </LayoutField>
        })}
      </LayoutGrid>
      {productionSections.length === 2 && <div className="production-yarn-frame">
        <div ref={yarnColumns} className="record-workbench-fields production-yarn-layout"
          style={{ '--production-weft-share': weftShare + '%' } as CSSProperties}>
          {renderProductionSection(productionSections[0], 0)}
          <div className="production-yarn-divider" role="separator" aria-label="تنظیم عرض ستون‌های پود و چله"
            aria-orientation="vertical" aria-valuemin={34} aria-valuemax={66} aria-valuenow={weftShare} tabIndex={0}
            onPointerDown={event => {
              if (event.button !== 0) return
              event.currentTarget.focus()
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId) || !yarnColumns.current) return
              const {right, width} = yarnColumns.current.getBoundingClientRect()
              resizeYarnColumns((right - event.clientX) * 100 / width)
            }}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              event.stopPropagation()
              resizeYarnColumns(weftShare + (event.key === 'ArrowLeft' ? 2 : -2))
            }} />
          {renderProductionSection(productionSections[1], 1)}
        </div>
      </div>}
    </LayoutDesigner>
  </div>
}

export function mountRecordEditor(host: HTMLElement, storage: string, rowSizes: number[], entry: boolean, layoutId: string, nestedGroups: NestedGroup[] = [], appearanceTarget?: HTMLElement, defaultFontSize?: number) {
  const seed = host.querySelector<HTMLTemplateElement>(':scope > template[data-record-layout-seed]')
  let layoutPreferences: LayoutPreferences | undefined
  if (seed?.dataset.recordLayoutSeed === layoutId) {
    try { layoutPreferences = JSON.parse(seed.content.textContent ?? '') }
    catch { /* The layout endpoint remains available for incomplete fragments. */ }
    seed.remove()
  }
  const title = host.querySelector('h2')!
  const caption = host.querySelector<HTMLElement>('[data-record-caption]')
  const headingStatus = host.querySelector<HTMLElement>('[data-record-heading-status]')
  const headerAction = host.querySelector<HTMLElement>('[data-record-header-actions], [data-cycle-settings-open]')
  const source = host.querySelector<HTMLElement>('[data-record-fields]')!
  const fields = [...source.children].flatMap(node => {
    if (!(node instanceof HTMLElement)) return []
    const id = node.dataset.layoutControl ?? node.querySelector<HTMLElement>('input, select, textarea')?.id
    const label = node.dataset.layoutLabel ?? node.querySelector('label')?.textContent?.trim()
    return id && label ? [{ node, id, label }] : []
  })
  const mainFields = layoutId === 'production-analysis'
    ? fields.filter(field => !productionSectionOrder.includes(field.id))
    : fields
  const positioned = rowSizes.flatMap((count, row) => {
    const first = rowSizes.slice(0, row).reduce((sum, size) => sum + size, 0)
    return mainFields.slice(first, first + count).map((field, index) => ({
      id: field.id, group: 'main', row: row + 1,
      start: Number(field.node.dataset.layoutDefaultStart ?? Math.floor(index * 120 / count)),
      width: Number(field.node.dataset.layoutDefaultWidth ?? (Math.floor((index + 1) * 120 / count) - Math.floor(index * 120 / count))),
      order: first + index + 1, enter: null, skip: false
    }))
  })
  const nested = new Map<string, NestedGroup[]>()
  for (const group of nestedGroups) nested.set(group.parent, [...(nested.get(group.parent) ?? []), group])
  const nestedDefaults = nestedGroups.flatMap(group => {
    let start = 0
    let row = 1
    let order = 0
    return group.fields.map((field): PositionedField => {
      if (start + field.width > 120) {
        row++
        start = 0
        order = 0
      }
      const position = { id: field.id, group: group.id, row, start, width: field.width, order: ++order, enter: null, skip: false }
      start += field.width
      return position
    })
  })
  const defaults: Layout = { version: 2, fields: [...positioned, ...nestedDefaults] }
  const rootHost = document.createElement('div')
  title.before(rootHost)
  title.remove()
  source.remove()
  const headingHost = document.createElement('div')
  headingHost.className = 'record-editor-titlebar'
  const viewport = document.createElement('div')
  viewport.className = 'record-editor-viewport'
  viewport.append(...host.childNodes)
  host.classList.add('record-editor-has-header')
  host.append(headingHost, viewport)
  const root = createRoot(rootHost)
  const render = (editing: boolean) => flushSync(() => root.render(<RecordEditor
    fields={fields} title={title.textContent ?? ''} titleId={title.id} caption={caption} storage={storage} defaults={defaults} entry={editing} layoutId={layoutId} layoutPreferences={layoutPreferences} nested={nested} appearanceTarget={appearanceTarget} defaultFontSize={defaultFontSize} headingHost={headingHost} headerAction={headerAction} headingStatus={headingStatus} estimated={title.dataset.recordEstimated === undefined ? undefined : title.dataset.recordEstimated === "true"} workbench={host.closest<HTMLFormElement>("#production-estimate") ?? undefined}
  />))
  render(entry)
  return { render, dispose: () => root.unmount() }
}
