import { purchaseOrderTitle } from './forms/purchaseOrderKind'
import { Fragment, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PendingFormDesignMenu } from './components/base-form/PendingFormDesignMenu'
import { integratedDesignReleases } from './components/base-form/formIntegrationRegistry'
import { api, apiRequest, isConcurrencyConflict, withRowVersion } from './api'
import { text, type Language } from './i18n'
import { purchaseEntryKinds, purchaseEntryTitle, type PurchaseEntryKind } from './forms/purchaseEntryKind'
import { defaultNavigation, defaultPreferences, icons, moveNavigation, orderedChildren, type DropPlacement, type MenuKey, type NavigationNode, type NavigationPreferences } from './navigation'

type Layout = { nodes: NavigationNode[], preferences: NavigationPreferences, rowVersion: string }
type GlobalLayout = { nodes: NavigationNode[], defaults: NavigationNode[], routes: { id: MenuKey, icon: MenuKey }[], rowVersion: string, recoveryRequired?: boolean }
type Props = { language: Language, userId?: string, administrator: boolean, demoMode: boolean, allowedRoutes: readonly MenuKey[], active: MenuKey, activePurchaseKind?: PurchaseEntryKind, returnRoute?: MenuKey, onOpen: (route: MenuKey) => void, onOpenDesign?: (id:string)=>void, purchasePublished?: boolean, commerceCount: number, onOpenPurchase?: (kind: PurchaseEntryKind) => void; onOpenOrder?: (kind: PurchaseEntryKind) => void; activeOrderKind?: PurchaseEntryKind }

export default function NavigationSidebar({ language, userId, administrator, demoMode, allowedRoutes, active, activePurchaseKind, returnRoute, onOpen, onOpenDesign, purchasePublished, commerceCount, onOpenPurchase, onOpenOrder, activeOrderKind }: Props) {
  const fa = language === 'fa', t = text[language]
  const [nodes, setNodes] = useState<NavigationNode[]>([])
  const [preferences, setPreferences] = useState(defaultPreferences)
  const [editor, setEditor] = useState<'personal' | 'global' | null>(null)
  const [global, setGlobal] = useState<GlobalLayout>()
  const [selectedId, setSelectedId] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [dropTarget, setDropTarget] = useState<{ id: string, placement: DropPlacement } | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [ready, setReady] = useState(false)
  const version = useRef(''), alive = useRef(true), queue = useRef(Promise.resolve())
  const drag = useRef<{ kind: 'node' | 'pin', id: string } | null>(null)
  const title = (node: NavigationNode) => node.label || (node.routeId ? String(t[node.routeId]) : '')

  async function load() {
    try {
      const value = demoMode ? { nodes: defaultNavigation(), preferences: defaultPreferences(), rowVersion: '' } : await api<Layout>('/api/navigation')
      if (!alive.current) return
      setNodes(value.nodes); setPreferences(value.preferences); version.current = value.rowVersion; setReady(true)
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)) }
  }
  useEffect(() => {
    alive.current = true
    void load()
    const refresh = () => { void load() }
    window.addEventListener('form-design-releases-updated', refresh)
    return () => { alive.current = false; window.removeEventListener('form-design-releases-updated', refresh) }
  }, [demoMode, userId, integratedDesignReleases])
  useEffect(() => {
    if (!editor) return
    const previous = document.activeElement as HTMLElement | null
    document.querySelector<HTMLElement>('.navigation-editor header button')?.focus()
    const close = (e: KeyboardEvent) => {
      // The modal owns keyboard input; background forms keep their shortcuts when it is closed.
      e.stopImmediatePropagation()
      if (e.key === 'Escape') { e.preventDefault(); setEditor(null); return }
      if (e.key === 'F3') { e.preventDefault(); return }
      if (e.key === 'Tab') {
        const controls = [...document.querySelectorAll<HTMLElement>('.navigation-editor button:not(:disabled),.navigation-editor input:not(:disabled),.navigation-editor select:not(:disabled)')].filter(x => x.getClientRects().length)
        const first = controls[0], last = controls.at(-1)
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', close, true)
    return () => { window.removeEventListener('keydown', close, true); if (previous?.isConnected) previous.focus() }
  }, [editor])

  function persist(next: NavigationPreferences) {
    setPreferences(next); setError('')
    if (demoMode) return
    queue.current = queue.current.then(async () => {
      if (!alive.current) return
      setSaving(true)
      try {
        const result = await apiRequest<{ rowVersion: string }>(withRowVersion('/api/navigation/preferences', version.current), { method: 'PUT', body: JSON.stringify(next) })
        if (alive.current) version.current = result.rowVersion
      } catch (e) {
        if (!alive.current) return
        if (isConcurrencyConflict(e)) await load()
        setError(e instanceof Error ? e.message : String(e))
      } finally { if (alive.current) setSaving(false) }
    })
  }
  function toggle(key: 'hidden' | 'collapsed', id: string) {
    persist({ ...preferences, [key]: preferences[key].includes(id) ? preferences[key].filter(x => x !== id) : [...preferences[key], id] })
  }
  function pin(route: MenuKey) { persist({ ...preferences, pinned: preferences.pinned.includes(route) ? preferences.pinned.filter(x => x !== route) : [...preferences.pinned, route] }) }
  const purchaseLabel = (kind: PurchaseEntryKind) => purchaseEntryTitle(kind, language).replace(/^ثبت |^Register |^登记/, '')
  const isPurchaseNode = (node: NavigationNode) => Boolean(onOpenPurchase && node.routeId === 'commerce')
  function placePurchases(source: NavigationNode[]) {
    const purchase = source.find(isPurchaseNode)
    if (!purchase) return source
    let goods = source.find(node => !node.routeId && (node.id === 'goodsOperations' || node.label.trim() === 'عملیات کالا'))
    if (!goods) {
      let id = 'goodsOperations'
      while (source.some(node => node.id === id)) id += '-new'
      goods = { id, parentId: null, routeId: null, label: fa ? 'عملیات کالا' : language === 'zh' ? '库存业务' : 'Inventory operations', icon: 'inventory', enabled: true }
      source = [...source, goods]
    }
    const parentId = goods.id
    return source.map(node => node === purchase ? { ...node, parentId } : node)
  }
  function visibleNodes(source: NavigationNode[], includeInactive = false) {
    const byId = new Map(source.map(node => [node.id, node]))
    return source.filter(node => {
      if (node.routeId && !allowedRoutes.includes(node.routeId)) return false
      if (includeInactive) return true
      for (let current: NavigationNode | undefined = node; current; current = current.parentId ? byId.get(current.parentId) : undefined)
        if (!current.enabled) return false
      return true
    })
  }
  const permitted = visibleNodes(placePurchases(nodes))
  const pinned = preferences.pinned.filter(route => allowedRoutes.includes(route) && permitted.some(n => n.routeId === route))
  const returnTarget = returnRoute ? permitted.find(node => node.routeId === returnRoute) : undefined
  const returnPath = new Set<string>()
  for (let node = returnTarget; node && !returnPath.has(node.id); node = permitted.find(parent => parent.id === node?.parentId)) {
    returnPath.add(node.id)
  }
  const returnButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!returnTarget?.id) return
    returnButton.current?.scrollIntoView({block:'nearest',inline:'nearest'})
    returnButton.current?.focus({preventScroll:true})
  }, [returnTarget?.id])

  function start(e: React.DragEvent, kind: 'node' | 'pin', id: string) { drag.current = { kind, id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id) }
  function drop(e: React.DragEvent, targetId: string, admin = false, explicitPlacement?: DropPlacement) {
    e.preventDefault(); e.stopPropagation()
    const source = drag.current; drag.current = null
    if (!source || source.id === targetId) return
    try {
      if (source.kind === 'pin') {
        const next = pinned.filter(x => x !== source.id); next.splice(next.indexOf(targetId as MenuKey), 0, source.id as MenuKey)
        persist({ ...preferences, pinned: next }); return
      }
      if (admin && global) {
        const target = global.nodes.find(x => x.id === targetId)
        const placement = explicitPlacement ?? 'inside'
        setGlobal({ ...global, nodes: placePurchases(moveNavigation(global.nodes, source.id, targetId, placement)) }); setDropTarget(null); return
      }
      const from = permitted.find(x => x.id === source.id), to = permitted.find(x => x.id === targetId)
      if (!from || !to || from.parentId !== to.parentId) throw Error(fa ? 'فقط هم‌سطح‌ها در چیدمان شخصی جابه‌جا می‌شوند.' : 'Personal reordering is limited to siblings.')
      const order = [...preferences.order, ...permitted.map(x => x.id)].filter((x, i, all) => all.indexOf(x) === i && x !== source.id)
      order.splice(order.indexOf(targetId), 0, source.id); persist({ ...preferences, order })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  function tree(parentId: string | null, depth = 0): React.ReactNode {
    return orderedChildren(permitted, parentId, preferences.order).filter(n => returnPath.has(n.id) || !preferences.hidden.includes(n.id)).map(node => {
      const expanded = !node.routeId && (returnPath.has(node.id) || !preferences.collapsed.includes(node.id))
      const isReturnTarget = node.id === returnTarget?.id
      if (node.routeId === 'purchaseOrders' && onOpenOrder) {
        return <Fragment key={node.id}>
          {purchaseEntryKinds.map(kind => <div className="navigation-node" key={kind}>
            <button type="button" data-order-entry={kind} data-navigation-child={depth > 0 || undefined}
              className={activeOrderKind === kind ? 'active' : undefined} title={purchaseOrderTitle(kind, language)} onClick={() => onOpenOrder(kind)}>
              <span>{icons[node.icon]}</span><b>{purchaseOrderTitle(kind, language)}</b>
            </button>
          </div>)}
          <div className="navigation-node" data-nav-id={node.id}>
            <button type="button" draggable onDragStart={e => start(e, 'node', node.id)} onDragEnd={() => { drag.current = null }} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, node.id)}
              data-nav-route="purchaseOrders" data-navigation-child={depth > 0 || undefined}
              className={active === 'purchaseOrders' && !activeOrderKind ? 'active' : undefined} onClick={() => onOpen('purchaseOrders')}>
              <span>{icons[node.icon]}</span><b>{fa ? 'گزارش سفارش‌های خرید' : 'Purchase order report'}</b>
            </button>
          </div>
        </Fragment>
      }
      if (node.routeId === 'commerce' && onOpenPurchase) {
        return <Fragment key={node.id}>{purchaseEntryKinds.map(kind => {
          const defaultOption = kind === 'partnership'
          const returnHere = isReturnTarget && kind === (activePurchaseKind ?? 'partnership')
          const label = purchaseLabel(kind)
          return <div className="navigation-node" key={kind} data-nav-id={defaultOption ? node.id : undefined}>
            <button type="button" draggable onDragStart={e => start(e, 'node', node.id)} onDragEnd={() => { drag.current = null }}
              onDragOver={e => e.preventDefault()} onDrop={e => drop(e, node.id)}
              ref={returnHere ? returnButton : undefined} data-nav-route={defaultOption || returnHere ? 'commerce' : undefined}
              data-nav-return-target={returnHere || undefined} data-purchase-entry={kind} title={label}
              className={activePurchaseKind === kind ? 'active' : undefined} aria-current={activePurchaseKind === kind ? 'page' : undefined}
              data-navigation-child={depth > 0 || undefined} onClick={() => onOpenPurchase(kind)}>
              <span>{icons[node.icon]}</span><b>{label}</b>
              {defaultOption && commerceCount > 0 && <i className="menu-badge">{commerceCount}</i>}
            </button>
          </div>
        })}</Fragment>
      }
      return <div className="navigation-node" key={node.id} data-nav-id={node.id}>
        <button type="button" draggable onDragStart={e => start(e, 'node', node.id)} onDragEnd={() => { drag.current = null }} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, node.id)}
          ref={isReturnTarget ? returnButton : undefined} data-nav-route={node.routeId} data-nav-return-target={isReturnTarget || undefined}
          title={title(node)} className={node.routeId === active ? 'active' : ''} aria-expanded={node.routeId ? undefined : expanded}
          data-navigation-child={depth > 0 || undefined} onClick={() => {
            if (node.routeId) onOpen(node.routeId)
            else toggle('collapsed', node.id)
          }}>
          {node.routeId && <span>{icons[node.icon]}</span>}
          {!node.routeId && <svg className="navigation-chevron" viewBox="0 0 20 20" aria-hidden="true">
            <path d={expanded ? 'M3 6h14l-7 9z' : fa ? 'M14 3v14L4 10z' : 'M6 3v14l10-7z'}/>
          </svg>}
          <b>{title(node)}</b>
          {node.routeId === 'commerce' && commerceCount > 0 && <i className="menu-badge">{commerceCount}</i>}
        </button>
        {expanded && tree(node.id, depth + 1)}
        {node.routeId==='formLaboratory'&&onOpenDesign&&<PendingFormDesignMenu userId={userId} onOpen={onOpenDesign} onOpenOperational={onOpen} nodes={permitted} language={language} purchasePublished={purchasePublished}/>}
      </div>
    })
  }
  async function openGlobal() {
    setError('')
    try { const value = await api<GlobalLayout>('/api/navigation/admin'); if (alive.current) { setGlobal({ ...value, nodes: placePurchases(value.nodes) }); setSelectedId(''); setShowInactive(false); setEditor('global'); if (value.recoveryRequired) setError(fa ? 'ساختار ذخیره‌شده نامعتبر است؛ پیش‌فرض برای بررسی و ذخیرهٔ مجدد نمایش داده شده است.' : 'Stored navigation is invalid; review and save the displayed defaults to recover.') } }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  async function saveGlobal() {
    if (!global || saving) return
    setSaving(true); setError('')
    try {
      const result = await apiRequest<{ rowVersion: string }>(withRowVersion('/api/navigation/admin', global.rowVersion), { method: 'PUT', body: JSON.stringify({ nodes: global.nodes }) })
      setGlobal({ ...global, rowVersion: result.rowVersion }); await queue.current; await load(); setEditor(null)
    } catch (e) { if (isConcurrencyConflict(e)) await openGlobal(); setError(e instanceof Error ? e.message : String(e)) }
    finally { setSaving(false) }
  }
  const selected = global?.nodes.find(x => x.id === selectedId)
  function changeSelected(changes: Partial<NavigationNode>) {
    if (!global || !selected) return
    setGlobal({ ...global, nodes: global.nodes.map(x => x.id === selected.id ? { ...x, ...changes } : x) })
  }
  function moveParent(parentId: string | null) {
    if (!global || !selected) return
    try { setGlobal({ ...global, nodes: moveNavigation(global.nodes, selected.id, parentId, 'inside') }); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  function editorTree(list: NavigationNode[], parent: string | null, depth = 0): React.ReactNode {
    return orderedChildren(list, parent, editor === 'personal' ? preferences.order : []).map(n => <div key={n.id}>
      <div className={`navigation-editor-row ${selectedId === n.id ? 'selected' : ''} ${dropTarget?.id === n.id && dropTarget.placement === 'inside' ? 'drop-inside' : ''}`} style={{ marginInlineStart: depth * 16 }} data-editor-nav-id={n.id} data-editor-nav-group={!n.routeId || undefined} data-editor-purchase-entry={isPurchaseNode(n) ? 'partnership' : undefined}
        onDragOver={e => { if (editor !== 'global' || !drag.current || drag.current.id === n.id) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const rect = e.currentTarget.getBoundingClientRect(), y = e.clientY - rect.top, edge = Math.min(9, rect.height * .22); const next: DropPlacement = y < edge ? 'before' : y > rect.height - edge ? 'after' : global?.nodes.find(x => x.id === n.id)?.routeId ? 'after' : 'inside'; setDropTarget({ id: n.id, placement: next }) }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(current => current?.id === n.id ? null : current) }}
        onDrop={e => drop(e, n.id, editor === 'global', dropTarget?.id === n.id ? dropTarget.placement : undefined)}>
        <span className="navigation-drag" draggable onDragStart={e => start(e, 'node', n.id)} onDragEnd={() => { drag.current = null }} title={fa ? 'کشیدن برای جابه‌جایی' : 'Drag to reorder'}>☷</span>
        {editor === 'global' ? <button onClick={() => setSelectedId(n.id)}>
          {n.routeId && icons[n.icon]} {isPurchaseNode(n) ? purchaseLabel('partnership') : n.routeId === "purchaseOrders" && onOpenOrder ? (fa ? "گزارش سفارش‌های خرید" : "Purchase order report") : title(n)}
          {!n.enabled && (fa ? ' (غیرفعال)' : ' (disabled)')}
        </button> : <>
          <label><input type="checkbox" checked={!preferences.hidden.includes(n.id)} onChange={() => toggle('hidden', n.id)} />
            {n.routeId && icons[n.icon]} {isPurchaseNode(n) ? purchaseLabel('partnership') : title(n)}</label>
          {n.routeId && <button aria-label={fa ? 'سنجاق دسترسی سریع' : 'Pin quick access'} aria-pressed={pinned.includes(n.routeId)} onClick={() => pin(n.routeId!)}>{pinned.includes(n.routeId) ? '✓' : '+'}</button>}
        </>}
      </div>
      {isPurchaseNode(n) && purchaseEntryKinds.slice(1).map(kind => <div className="navigation-editor-row"
        style={{ marginInlineStart: depth * 16 }} data-editor-purchase-entry={kind} key={kind}>
        {editor === 'global' ? <button onClick={() => setSelectedId(n.id)}>{icons[n.icon]} {purchaseLabel(kind)}</button>
          : <label>{icons[n.icon]} {purchaseLabel(kind)}</label>}
      </div>)}
      {n.routeId === 'purchaseOrders' && onOpenOrder && purchaseEntryKinds.map(kind => <div className="navigation-editor-row"
        style={{ marginInlineStart: depth * 16 }} key={kind}>
        {editor === 'global' ? <button onClick={() => setSelectedId(n.id)}>{icons[n.icon]} {purchaseOrderTitle(kind, language)}</button>
          : <label>{icons[n.icon]} {purchaseOrderTitle(kind, language)}</label>}
      </div>)}
      {editorTree(list, n.id, depth + 1)}
    </div>)
  }
  return <>
    <div className="navigation-quick" aria-label={fa ? 'دسترسی سریع' : 'Quick Access'}>{pinned.map(route => <button key={route} draggable data-quick-route={route} title={String(t[route])} onClick={() => onOpen(route)} onDragStart={e => start(e, 'pin', route)} onDragEnd={() => { drag.current = null }} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, route)}>{icons[permitted.find(n => n.routeId === route)?.icon ?? route]}</button>)}<button aria-label={fa ? 'چیدمان شخصی و دسترسی سریع' : 'Personal layout and Quick Access'} title={fa ? 'چیدمان شخصی و دسترسی سریع' : 'Personal layout and Quick Access'} disabled={!ready} onClick={() => { setError(''); setEditor('personal') }}>+</button></div>
    <nav aria-label={fa ? 'منوی اصلی' : 'Main navigation'}>{ready && tree(null)}</nav>
    <div className="navigation-tools">{administrator && !demoMode && <button aria-label={fa ? 'مدیریت منو' : 'Manage menus'} title={fa ? 'مدیریت منو' : 'Manage menus'} onClick={() => void openGlobal()}>☷</button>}{saving && <small>{fa ? 'در حال ذخیره…' : 'Saving…'}</small>}</div>
    {error && !editor && <div className="navigation-error" role="alert">{error}<button onClick={() => void load()}>{fa ? 'تلاش مجدد' : 'Retry'}</button></div>}
    {editor && createPortal(<div className="navigation-backdrop" onClick={() => setEditor(null)}><section role="dialog" aria-modal="true" aria-label={editor === 'global' ? (fa ? 'مدیریت منو' : 'Manage menus') : (fa ? 'چیدمان شخصی' : 'Personal layout')} className="navigation-editor panel" dir={fa ? 'rtl' : 'ltr'} data-form-scope onClick={e => e.stopPropagation()}>
      <header><h2>{editor === 'global' ? (fa ? 'مدیریت منو' : 'Manage menus') : (fa ? 'چیدمان شخصی و دسترسی سریع' : 'Personal layout and Quick Access')}</h2><button aria-label={fa ? 'بستن' : 'Close'} onClick={() => setEditor(null)}>×</button></header>
      {error && <p role="alert" className="error-message">{error}</p>}
      {editor === 'global' && global && <div className="navigation-admin-actions"><button onClick={() => { const node: NavigationNode = { id: crypto.randomUUID(), parentId: selected && !selected.routeId ? selected.id : null, routeId: null, label: fa ? 'گروه جدید' : 'New group', icon: 'settings', enabled: true }; setGlobal({ ...global, nodes: [...global.nodes, node] }); setSelectedId(node.id) }}>{fa ? '+ منو / زیرمنو' : '+ Menu / submenu'}</button><small>{fa ? 'برای گروه‌بندی، مورد را روی مرکز گروه رها کنید؛ برای مرتب‌سازی، نزدیک لبهٔ بالا یا پایین رها کنید.' : 'To group, drop on a group center; to reorder, drop near a row’s top or bottom edge.'}</small><label><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.currentTarget.checked)} />{fa ? 'نمایش غیرفعال‌ها' : 'Show disabled items'}</label></div>}
      <div className={`navigation-editor-body ${editor === 'global' ? 'admin' : ''}`}><div className="navigation-editor-tree">{editorTree(editor === 'global' ? visibleNodes(global?.nodes ?? [], showInactive) : permitted, null)}</div>
        {editor === 'global' && selected && global && <div className="navigation-node-fields">
          {isPurchaseNode(selected) && <small>{fa ? 'ترتیب و فعال‌بودن این سه گزینه با هم تنظیم می‌شود.' : 'These three entries share ordering and availability.'}</small>}
          {!isPurchaseNode(selected) && <><label>{fa ? 'عنوان' : 'Label'}<input maxLength={100} value={selected.label} placeholder={selected.routeId ? String(t[selected.routeId]) : ''} onChange={e => changeSelected({ label: e.target.value })} /></label>
          <label>{fa ? 'مسیر موجود' : 'Existing route'}<select value={selected.routeId ?? ''} onChange={e => changeSelected({ routeId: e.target.value as MenuKey || null })}><option value="">{fa ? 'گروه' : 'Group'}</option>{global.routes.map(r => <option key={r.id} value={r.id}>{t[r.id]}</option>)}</select></label>
          <label>{fa ? 'والد' : 'Parent'}<select value={selected.parentId ?? ''} onChange={e => moveParent(e.target.value || null)}><option value="">{fa ? 'ریشه' : 'Root'}</option>{global.nodes.filter(n => !n.routeId && n.id !== selected.id).map(n => <option value={n.id} key={n.id}>{title(n)}</option>)}</select></label>
          </>}
          <label>{fa ? 'آیکون موجود' : 'Existing icon'}<select value={selected.icon} onChange={e => changeSelected({ icon: e.target.value as MenuKey })}>{Object.entries(icons).map(([id, icon]) => <option value={id} key={id}>{icon} {t[id as MenuKey]}</option>)}</select></label>
          <label><input type="checkbox" checked={selected.enabled} onChange={e => changeSelected({ enabled: e.target.checked })} />{fa ? 'فعال' : 'Enabled'}</label>
        </div>}
      </div>
      <footer>{editor === 'global' ? <><button disabled={saving} onClick={() => void saveGlobal()}>{fa ? 'ذخیرهٔ ساختار سراسری' : 'Save global structure'}</button><button disabled={saving} onClick={() => { if (global) { setGlobal({ ...global, nodes: placePurchases(global.defaults) }); setSelectedId(''); setError('') } }}>{fa ? 'ساختار پیش‌فرض' : 'Default structure'}</button></> : <><small>{saving ? (fa ? 'در حال ذخیره…' : 'Saving…') : (fa ? 'تغییرات شخصی خودکار ذخیره می‌شوند.' : 'Personal changes save automatically.')}</small><button disabled={saving} onClick={() => persist(defaultPreferences())}>{fa ? 'چیدمان پیش‌فرض من' : 'My default layout'}</button></>}
        <button onClick={() => setEditor(null)}>{fa ? 'بستن' : 'Close'}</button>
      </footer>
    </section></div>, document.body)}
  </>
}
