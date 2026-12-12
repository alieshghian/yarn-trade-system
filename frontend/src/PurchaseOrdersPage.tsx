import { BaseFormGridBoundary, type GridColumn } from './components/base-form/BaseFormGridBoundary'
import { DualCalendarInput } from './components/base-form/DualCalendarInput'
import { FormDocumentDialog } from './components/base-form/FormDocumentDialog'
import { InvoiceNumberEditor } from './components/base-form/InvoiceNumberEditor'
import { OperationalFormFrame } from './components/base-form/OperationalFormFrame'
import { FormDocumentHeader } from './components/base-form/FormDocumentHeader'
import { orderKindLabel, orderKindValue, purchaseOrderTitle, type OrderKind } from './forms/purchaseOrderKind'
import { purchaseEntryKinds, type PurchaseEntryKind } from './forms/purchaseEntryKind'
import './forms/invoiceWorkspace.css'
import './forms/purchaseOrderWorkspace.css'
import { SystemDocumentNumber } from './components/base-form/SystemDocumentNumber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ownsFormShortcut } from './formInteraction'
import { ApiError, api, apiRequest, downloadAttachment, currentUserKey, hasPermission, isConcurrencyConflict, withRowVersion } from './api'
import type { Language } from './i18n'
import { PurchaseOrderLookup, lookupPageSize, type LookupPage } from './PurchaseOrderLookup'
import SystemDateInput, { reportInvalidDateInput } from './SystemDateInput'
import { localTodayIso } from './dateCalendar'
import { formatPersianDate } from './persianDate'

type Mode = 'view' | 'new' | 'edit'
type Status = 'Draft' | 'SubmittedToCommerce' | 'InCommerce' | 'Completed' | 'Cancelled'
type Priority = 'Normal' | 'Urgent'
type Currency = 'IRR' | 'USD' | 'CNY' | 'EUR'
type Yarn = { id: string, code: string, comprehensiveName: string, unitOfMeasure: string, isActive: boolean }
type Person = { id: string, displayName: string, isActive: boolean, job?: { code: string } }
type OrderItem = { id?: string, lineNumber?: number, yarnItemId: string, yarnCode?: string, descriptionSnapshot: string, quantity: number, unit: string, estimatedUnitPrice?: number, estimatedAmount?: number, requiredSpecifications?: string, notes?: string }
type Order = {
  rowVersion?: string,
  kind?: OrderKind; promisedDeliveryDate?: string; proformaNumber?: string; proformaDate?: string; supplierName?: string
  id: string, orderNumber: string, orderDate: string, requiredByDate?: string, priority: Priority, currency: Currency,
  preferredSupplierId?: string, requestedByUserId?: string, status: Status, notes?: string, itemCount?: number,
  totalQuantity?: number, estimatedTotal?: number, items?: OrderItem[], createdAtUtc: string
}
type Draft = { orderNumber: string, orderDate: string, requiredByDate: string, priority: Priority, currency: Currency, preferredSupplierId: string, notes: string, items: OrderItem[] }
const yarnEndpoint = '/api/yarns?includeInactive=false'
const supplierEndpoint = '/api/master-data/persons?includeInactive=false&purchaseSuppliersOnly=true'
type OrderFile = { id: string; originalFileName: string; documentType: string }
type Terms = { promisedDeliveryDate: string; proformaNumber: string; proformaDate: string; prices: Record<string, string> }
const newItem = (): OrderItem => ({ yarnItemId: '', descriptionSnapshot: '', quantity: 0, unit: 'KG', requiredSpecifications: '', notes: '' })
const emptyDraft = (): Draft => ({ orderNumber: '', orderDate: localTodayIso(), requiredByDate: '', priority: 'Normal', currency: 'USD', preferredSupplierId: '', notes: '', items: [newItem()] })
const demoYarns: Yarn[] = [
  { id: 'y1', code: 'CHN-3NM-01', comprehensiveName: 'DUBE DYED CHENILLE براق پلی استر فیلامنت 3 N.M. 1 لا', unitOfMeasure: 'KG', isActive: true },
  { id: 'y2', code: 'ELVA-5NM', comprehensiveName: 'ELVA YARN نیمه مات ویسکوز اسپان 5 N.M. 2 لا', unitOfMeasure: 'KG', isActive: true }
]
const demoPeople: Person[] = [{ id: 's1', displayName: 'Xinsili Textile', isActive: true, job: { code: 'SUPPLIER' } }]
const demoOrders: Order[] = [{
  id: 'o1', orderNumber: 'POR-2026-0001', orderDate: localTodayIso(), requiredByDate: '', priority: 'Normal', currency: 'USD',
  preferredSupplierId: 's1', status: 'Draft', itemCount: 1, totalQuantity: 5000, estimatedTotal: 12500,
  items: [{ id: 'i1', yarnItemId: 'y1', yarnCode: 'CHN-3NM-01', descriptionSnapshot: demoYarns[0].comprehensiveName, quantity: 5000, unit: 'KG', estimatedUnitPrice: 2.5, estimatedAmount: 12500, requiredSpecifications: 'مطابق نمونه تأییدشده' }],
  createdAtUtc: new Date().toISOString()
}]

async function listOrders(kind: OrderKind | '', from: string, to: string, signal?: AbortSignal): Promise<LookupPage<Order>> {
  const params = new URLSearchParams({ pageSize:'500' })
  if (kind) params.set('kind', kind)
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const first = await apiRequest<LookupPage<Order>>('/api/purchase-orders?' + params, { signal })
  const items = [...first.items]
  for (let page = 2; items.length < first.total; page++) {
    params.set('page', String(page))
    const next = await apiRequest<LookupPage<Order>>('/api/purchase-orders?' + params, { signal })
    if (!next.items.length) break
    items.push(...next.items)
  }
  return { ...first, items }
}

function copyDraft(order: Order): Draft {
  return { orderNumber: order.orderNumber, orderDate: order.orderDate, requiredByDate: order.requiredByDate ?? '', priority: order.priority, currency: order.currency, preferredSupplierId: order.preferredSupplierId ?? '', notes: order.notes ?? '', items: (order.items ?? []).map(x => ({ ...x })) }
}
export default function PurchaseOrdersPage({ language, demoMode = false, entryKind, userId }: { language: Language; demoMode?: boolean; entryKind?: PurchaseEntryKind; userId?: string }) {
  const fa = language === 'fa', user = currentUserKey(), entryType = entryKind && orderKindValue[entryKind]
  const [reportKind, setReportKind] = useState<OrderKind | ''>('')
  const [reportFrom, setReportFrom] = useState(''), [reportTo, setReportTo] = useState('')
  const browseKind = entryType || reportKind, browseFrom = entryType ? '' : reportFrom, browseTo = entryType ? '' : reportTo
  const [directoryOrders, setDirectoryOrders] = useState<Order[]>([])
  const [directory, setDirectory] = useState(false), [terms, setTerms] = useState<Terms>()
  const [files, setFiles] = useState<OrderFile[]>([]), [attachmentType, setAttachmentType] = useState('Proforma')
  const [partnerSupplier, setPartnerSupplier] = useState<Person>()
  const [busy, setBusy] = useState(false)
  const saveInFlight = useRef(false)
  const [orders, setOrders] = useState<Order[]>([]), [yarns, setYarns] = useState<LookupPage<Yarn>>({ items: [], total: 0 }), [people, setPeople] = useState<LookupPage<Person>>({ items: [], total: 0 })
  const [selectedId, setSelectedId] = useState(''), [selected, setSelected] = useState<Order | undefined>()
  const [mode, setMode] = useState<Mode>('view'), [draft, setDraft] = useState<Draft>(emptyDraft)
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const original = useRef(JSON.stringify(emptyDraft())), frameRef = useRef<HTMLDivElement>(null), formRef = useRef<HTMLElement>(null)
  const dirty = mode !== 'view' && JSON.stringify(draft) !== original.current
  const statusLabel = (x: Status) => ({ Draft: fa ? 'پیش‌نویس' : 'Draft', SubmittedToCommerce: fa ? 'ارسال‌شده به بازرگانی' : 'Sent to commerce', InCommerce: fa ? 'در حال پیگیری بازرگانی' : 'In commerce', Completed: fa ? 'تکمیل‌شده' : 'Completed', Cancelled: fa ? 'لغوشده' : 'Cancelled' })[x]
  const priorityLabel = (x: Priority) => x === 'Urgent' ? (fa ? 'فوری' : 'Urgent') : (fa ? 'عادی' : 'Normal')
  const fmt = useCallback((x?: number) => x === undefined ? '' : new Intl.NumberFormat(fa ? 'fa-IR' : 'en-US', { maximumFractionDigits: 6 }).format(x), [fa])
  const dateText = (value?: string) => value ? fa ? formatPersianDate(value, '') : value : ''
  const followState = (order: Order) => order.proformaNumber || order.proformaDate ? 'پروفرما ثبت شده'
    : ['SubmittedToCommerce', 'InCommerce'].includes(order.status) ? 'در انتظار پروفرما' : ''
  const days = (date?: string) => date ? (Date.parse(date) - Date.parse(localTodayIso())) / 86400000 : undefined
  const reportColumns: GridColumn<Order>[] = [

    { id: 'orderNumber', label: 'شماره سفارش', type: 'text', width: 180, value: row => row.orderNumber },

    { id: 'kind', label: 'نوع سفارش', type: 'text', width: 175, value: row => orderKindLabel(row.kind, language) },

    { id: 'supplier', label: 'تأمین‌کننده', type: 'text', width: 180, value: row => row.supplierName ?? '' },

    { id: 'orderDate', label: 'تاریخ سفارش', type: 'text', width: 115, value: row => dateText(row.orderDate) },

    { id: 'requiredByDate', label: 'تاریخ نیاز', type: 'text', width: 115, value: row => dateText(row.requiredByDate) },

    { id: 'promisedDeliveryDate', label: 'وعدهٔ تحویل', type: 'text', width: 125, value: row => dateText(row.promisedDeliveryDate) },
    { id: 'days', label: 'روز تا تحویل', type: 'number', width: 105, value: row => days(row.promisedDeliveryDate) ?? '' },

    { id: 'status', label: 'وضعیت', type: 'text', width: 150, value: row => statusLabel(row.status) },

    { id: 'proforma', label: 'وضعیت پروفرما', type: 'text', width: 135, value: followState },

    { id: 'priority', label: 'اولویت', type: 'text', width: 90, value: row => priorityLabel(row.priority) },
    { id: 'count', label: 'اقلام', type: 'number', width: 80, value: row => row.itemCount ?? 0 },
    { id: 'quantity', label: 'جمع مقدار', type: 'number', width: 110, value: row => row.totalQuantity ?? 0 },
    { id: 'amount', label: 'مبلغ احتمالی', type: 'number', width: 125, value: row => row.estimatedTotal ?? 0 },

    { id: 'currency', label: 'ارز', type: 'text', width: 70, value: row => row.currency },
  ]
  const filtered = orders
  const selectedIndex = Math.max(0, filtered.findIndex(x => x.id === selectedId))

  const applySelection = useCallback((order?: Order) => {
    setSelectedId(order?.id ?? ''); setSelected(order)
    const value = order ? copyDraft(order) : emptyDraft()
    setDraft(value); original.current = JSON.stringify(value)
  }, [])
  const detailRequest = useRef(0)
  const loadDetail = useCallback(async (id: string) => {
    const request = ++detailRequest.current
    const order = demoMode ? demoOrders.find(x => x.id === id) : await api<Order>(`/api/purchase-orders/${id}`)
    if (request !== detailRequest.current) return
    applySelection(order)
    setFiles([])
    if (!demoMode && order && hasPermission('commerce.view')) {
      try {
        const collection = await api<OrderFile[]>('/api/attachments?entityType=PurchaseOrder&entityId=' + id)
        if (request === detailRequest.current) setFiles(collection)
      } catch (cause) {
        if (request === detailRequest.current) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
  }, [demoMode, applySelection])
  const load = useCallback(async (preferId?: string) => {
    setLoading(true); setError('')
    try {
      const [orderRows, yarnRows, personRows] = demoMode
        ? [{ items: demoOrders, total: demoOrders.length }, { items: demoYarns, total: demoYarns.length }, { items: demoPeople, total: demoPeople.length }]
        : await Promise.all([
          listOrders(browseKind, browseFrom, browseTo),
          api<LookupPage<Yarn>>(yarnEndpoint + '&page=1&pageSize=' + lookupPageSize),
          api<LookupPage<Person>>(supplierEndpoint + '&page=1&pageSize=' + lookupPageSize)
        ])
      setOrders(orderRows.items); setYarns(yarnRows); setPeople(personRows)
      const next = orderRows.items.find(x => x.id === preferId) ?? orderRows.items[0]
      if (next) await loadDetail(next.id); else applySelection()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }, [demoMode, loadDetail, applySelection, browseKind, browseFrom, browseTo])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!directory) return
    const controller = new AbortController()
    setDirectoryOrders([])
    if (demoMode) setDirectoryOrders(orders.filter(order => (!reportKind || order.kind === reportKind) &&
      (!reportFrom || order.orderDate >= reportFrom) && (!reportTo || order.orderDate <= reportTo)))
    else void listOrders(reportKind, reportFrom, reportTo, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDirectoryOrders(result.items) })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message) })
    return () => controller.abort()
  }, [directory, demoMode, reportKind, reportFrom, reportTo, orders])
  useEffect(() => {
    if (demoMode || (entryType !== 'Partner' && selected?.kind !== 'Partner')) return
    let current = true
    void api<Person>('/api/purchase-orders/partner-supplier')
      .then(person => { if (current) setPartnerSupplier(person) })
      .catch(error => { if (current) setError(error.message) })
    return () => { current = false }
  }, [entryType, demoMode, selected?.kind])
  useEffect(() => {
    if (mode === 'view') return
    const frame = requestAnimationFrame(() => {
      const form = formRef.current
      const date = mode === 'new' ? form?.querySelector<HTMLInputElement>('.system-date-segment.day:not(:disabled)') : undefined
      ;(date ?? form?.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled)'))?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [mode])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => { setDraft(x => ({ ...x, [key]: value })); setFieldErrors(x => ({ ...x, [key]: '' })) }
  const setItem = (index: number, patch: Partial<OrderItem>) => { setDraft(x => ({ ...x, items: x.items.map((item, i) => i === index ? { ...item, ...patch } : item) })); setFieldErrors(x => ({ ...x, [`item-${index}`]: '' })) }
  function changeYarn(index: number, yarn?: Yarn) {
    setItem(index, { yarnItemId: yarn?.id ?? '', yarnCode: yarn?.code, descriptionSnapshot: yarn?.comprehensiveName ?? '', unit: yarn?.unitOfMeasure ?? 'KG' })
  }
  const validate = useCallback(() => {
    const errors: Record<string, string> = {}
    if (fieldErrors.orderDate) errors.orderDate = fieldErrors.orderDate
    if (fieldErrors.requiredByDate) errors.requiredByDate = fieldErrors.requiredByDate
    if (!draft.preferredSupplierId && (mode === 'new' || selected?.kind)) errors.preferredSupplierId = 'تأمین‌کننده را انتخاب کنید.'
    if (!draft.orderDate && !errors.orderDate) errors.orderDate = fa ? 'تاریخ سفارش الزامی است.' : 'Order date is required.'
    if (draft.requiredByDate && draft.requiredByDate < draft.orderDate) errors.requiredByDate = fa ? 'تاریخ نیاز نمی‌تواند قبل از سفارش باشد.' : 'Required date cannot be earlier.'
    if (!draft.items.length) errors.items = fa ? 'حداقل یک ردیف نخ لازم است.' : 'At least one item is required.'
    draft.items.forEach((x, i) => {
      if (!x.yarnItemId) errors[`item-${i}`] = fa ? 'نخ را انتخاب کنید.' : 'Select yarn.'
      else if (!(x.quantity > 0)) errors[`item-${i}`] = fa ? 'مقدار باید بیشتر از صفر باشد.' : 'Quantity must be positive.'
      else if (x.estimatedUnitPrice !== undefined && x.estimatedUnitPrice < 0) errors[`item-${i}`] = fa ? 'قیمت نمی‌تواند منفی باشد.' : 'Price cannot be negative.'
    })
    setFieldErrors(errors); return Object.keys(errors).length === 0
  }, [draft, fa, mode, selected?.kind, fieldErrors.orderDate, fieldErrors.requiredByDate])
  const beginNew = useCallback(async () => {
    const value = emptyDraft()
    if (!entryType || !demoMode && !hasPermission('purchaseOrders.create')) return
    if (entryType === 'Partner') {
      if (!partnerSupplier && !demoMode) { setError('حساب تأمین‌کنندهٔ شریک هنوز تعریف نشده است.'); return }
      value.preferredSupplierId = partnerSupplier?.id ?? demoPeople[0].id
    }
    setDraft(value); original.current = JSON.stringify(value); setMode('new'); setError(''); setMessage(''); setFieldErrors({})
  }, [demoMode, entryType, partnerSupplier])
  const beginEdit = useCallback(() => { if (!selected || selected.status !== 'Draft') return; const value = copyDraft(selected); setDraft(value); original.current = JSON.stringify(value); setMode('edit'); setError(''); setMessage(''); setFieldErrors({}) }, [selected])
  const cancel = useCallback(() => {
    if (dirty && !confirm(fa ? 'اطلاعات تغییر کرده است. از خروج اطمینان دارید؟' : 'Information changed. Exit?')) return
    setMode('view'); setFieldErrors({}); setError(''); if (selected) { const value = copyDraft(selected); setDraft(value); original.current = JSON.stringify(value) }
  }, [dirty, fa, selected])
  const save = useCallback(async () => {
    if (mode === 'view' || saveInFlight.current || reportInvalidDateInput(formRef.current) || !validate()) return
    saveInFlight.current = true
    setBusy(true); setError(''); setMessage('')
    try {
      const body = { ...draft, kind: mode === 'new' ? entryType : selected?.kind, requiredByDate: draft.requiredByDate || null, preferredSupplierId: draft.preferredSupplierId || null, items: draft.items.map(x => ({ ...x, estimatedUnitPrice: x.estimatedUnitPrice ?? null })) }
      if (demoMode) {
        const id = mode === 'new' ? crypto.randomUUID() : selectedId
        const order: Order = { id, kind: mode === 'new' ? entryType : selected?.kind, status: 'Draft', itemCount: draft.items.length, totalQuantity: draft.items.reduce((s, x) => s + x.quantity, 0), estimatedTotal: draft.items.reduce((s, x) => s + x.quantity * (x.estimatedUnitPrice ?? 0), 0), createdAtUtc: mode === 'new' ? new Date().toISOString() : selected?.createdAtUtc ?? new Date().toISOString(), ...draft, orderNumber: draft.orderNumber || 'POR-' + crypto.randomUUID().slice(0, 8), requiredByDate: draft.requiredByDate || undefined, preferredSupplierId: draft.preferredSupplierId || undefined }
        setOrders(x => mode === 'new' ? [order, ...x] : x.map(y => y.id === id ? order : y)); setMode('view'); applySelection(order)
      } else {
        const saved = mode === 'new'
          ? await apiRequest<Order>('/api/purchase-orders', { method: 'POST', body: JSON.stringify(body) })
          : await apiRequest<Order>(withRowVersion(`/api/purchase-orders/${selectedId}`, selected?.rowVersion), { method: 'PUT', body: JSON.stringify(body) })
        setMode('view'); await load(saved.id)
      }
      setMessage(fa ? 'سفارش خرید با موفقیت ثبت شد.' : 'Purchase order saved.')
    } catch (e) { if (isConcurrencyConflict(e)) { setMode('view'); setFieldErrors({}); await load(selectedId) }; setError(e instanceof Error ? e.message : String(e)) }
    finally { saveInFlight.current = false; setBusy(false) }
  }, [selected?.rowVersion, entryType, mode, validate, draft, demoMode, selectedId, orders.length, selected, applySelection, load, fa])
  const remove = useCallback(async () => {
    if (!selected || selected.status !== 'Draft' || !confirm(fa ? `سفارش «${selected.orderNumber}» حذف شود؟` : `Delete ${selected.orderNumber}?`)) return
    try {
      if (demoMode) { const next = orders.filter(x => x.id !== selected.id); setOrders(next); applySelection(next[0]) }
      else { await apiRequest<void>(withRowVersion(`/api/purchase-orders/${selected.id}`, selected.rowVersion), { method: 'DELETE' }); await load() }
      setMessage(fa ? 'سفارش حذف شد.' : 'Order deleted.')
    } catch (e) { if (isConcurrencyConflict(e)) { await load(selected.id); setError(e.message); return }; setError(e instanceof ApiError && e.status === 409 ? (fa ? 'این سفارش دیگر قابل حذف نیست.' : e.message) : e instanceof Error ? e.message : String(e)) }
  }, [selected, fa, demoMode, orders, applySelection, load])
  const transition = useCallback(async (action: 'submit' | 'accept') => {
    if (!selected) return
    const text = action === 'submit' ? (fa ? 'سفارش برای پیگیری به کارتابل بازرگانی ارسال شود؟' : 'Send to commerce?') : (fa ? 'پیگیری این سفارش توسط بازرگانی آغاز شود؟' : 'Accept in commerce?')
    if (!confirm(text)) return
    try {
      if (demoMode) {
        const value = { ...selected, status: action === 'submit' ? 'SubmittedToCommerce' as Status : 'InCommerce' as Status }
        setOrders(x => x.map(y => y.id === value.id ? value : y)); applySelection(value)
      } else { await apiRequest<Order>(withRowVersion(`/api/purchase-orders/${selected.id}/${action}`, selected.rowVersion), { method: 'POST' }); await load(selected.id) }
      window.dispatchEvent(new Event('purchase-orders-changed'))
      setMessage(action === 'submit' ? (fa ? 'سفارش به کارتابل بازرگانی ارسال شد.' : 'Sent to commerce.') : (fa ? 'پیگیری بازرگانی آغاز شد.' : 'Commerce follow-up started.'))
    } catch (e) { if (isConcurrencyConflict(e)) await load(selected.id); setError(e instanceof Error ? e.message : String(e)) }
  }, [selected, fa, demoMode, applySelection, load])
  const move = useCallback((where: 'up' | 'down' | 'pageUp' | 'pageDown' | 'home' | 'end') => {
    if (!filtered.length) return
    const delta = where === 'up' ? -1 : where === 'down' ? 1 : where === 'pageUp' ? -10 : where === 'pageDown' ? 10 : 0
    const index = where === 'home' ? 0 : where === 'end' ? filtered.length - 1 : Math.max(0, Math.min(filtered.length - 1, selectedIndex + delta))
    void loadDetail(filtered[index].id).catch(error => setError(error.message))
  }, [filtered, selectedIndex, loadDetail])
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.defaultPrevented || frameRef.current?.closest('[data-personal-edit="true"]') || !ownsFormShortcut(frameRef.current,e)) return
      if (e.code === 'Space' && e.target instanceof HTMLElement && e.target.closest('button')) return
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
      if (mode !== 'view') { if (e.key === 'F3') { e.preventDefault(); void save() } else if (e.key === 'Escape') { e.preventDefault(); cancel() }; return }
      if (e.key === 'Escape') { e.preventDefault(); window.dispatchEvent(new Event('close-active-form')); return }
      if (typing) return
      if (e.code === 'Space') { e.preventDefault(); void beginNew() } else if (e.key === 'Insert') { e.preventDefault(); beginEdit() } else if (e.key === 'Delete') { e.preventDefault(); void remove() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move('up') } else if (e.key === 'ArrowDown') { e.preventDefault(); move('down') }
      else if (e.key === 'PageUp') { e.preventDefault(); move('pageUp') } else if (e.key === 'PageDown') { e.preventDefault(); move('pageDown') } else if (e.key === 'Home') { e.preventDefault(); move('home') } else if (e.key === 'End') { e.preventDefault(); move('end') }
    }; addEventListener('keydown', fn); return () => removeEventListener('keydown', fn)
  }, [mode, save, cancel, beginNew, beginEdit, remove, move])

  function focusOrderLine(index: number, field: string) {
    const cell = formRef.current?.querySelector('[data-order-line="' + index + '"][data-sale-cell="' + field + '"]')
    cell?.querySelector<HTMLElement>('input,select')?.focus()
  }

  function formKeyDown(event: React.KeyboardEvent) {
    if (mode === 'view' || event.defaultPrevented || event.altKey || event.ctrlKey ||
        event.metaKey || event.nativeEvent.isComposing || event.key !== 'Enter') return
    const target = event.target as HTMLElement
    const cell = target.closest<HTMLElement>('[data-order-line]')
    if (!cell || target instanceof HTMLSelectElement) return
    const index = Number(cell.dataset.orderLine), field = cell.dataset.saleCell
    const item = draft.items[index]
    event.preventDefault()
    if (field === 'quantity' && !(item.quantity > 0)) {
      setFieldErrors(prev => ({ ...prev, ['item-' + index]: 'مقدار باید بیشتر از صفر باشد.' }))
      return
    }
    if (field === 'quantity') focusOrderLine(index, 'unit')
    if (field === 'price') focusOrderLine(index, 'specifications')
    if (field === 'specifications') {
      if (index === draft.items.length - 1) set('items', [...draft.items, newItem()])
      requestAnimationFrame(() => focusOrderLine(index + 1, 'code'))
    }
  }
  const disabled = mode === 'view'
  const estimate = draft.items.reduce((sum, x) => sum + x.quantity * (x.estimatedUnitPrice ?? 0), 0)

  const currentKind = mode === 'new' ? entryType : selected?.kind ?? entryType
  const title = entryKind ? (currentKind && currentKind !== entryType ? orderKindLabel(currentKind, language) : purchaseOrderTitle(entryKind, language)) : 'گزارش سفارش‌های خرید'
  const scopedPick = (order: Order) => {
    if (mode === 'view') void loadDetail(order.id).then(() => setDirectory(false)).catch(error=>setError(error.message))
  }
  async function saveFollowUp(body: object) {
    if (!selected || busy) return
    setBusy(true); setError('')
    try {
      const updated = await apiRequest<Order>(withRowVersion('/api/purchase-orders/'+selected.id+'/follow-up',selected.rowVersion),
        { method:'POST',body:JSON.stringify(body) })
      setOrders(items=>items.map(row=>row.id===updated.id?{ ...row,...updated }:row))
      applySelection(updated); setTerms(undefined); setMessage('تغییرات سفارش ثبت شد.')
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  async function attach(file?: File) {
    if (!selected || !file || busy) return
    setBusy(true); setError('')
    try {
      const data=new FormData()
      data.append('file',file); data.append('entityType','PurchaseOrder'); data.append('entityId',selected.id); data.append('documentType',attachmentType)
      await apiRequest('/api/attachments',{method:'POST',body:data})
      await loadDetail(selected.id)
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const canFollow = !demoMode && disabled && selected && !['Completed','Cancelled'].includes(selected.status) && hasPermission('purchaseOrders.edit')
  const rows = draft.items.map((item,index)=>({ ...item,id:String(index),index }))
  const lineColumns: GridColumn<typeof rows[number]>[] = [
    {id:'line',label:'ردیف',type:'text',width:65,value:row=>row.index+1},
    {id:'code',label:'کد کالا',type:'text',width:145,value:row=>row.yarnCode??''},
    {id:'description',label:'شرح کالا',type:'text',width:260,value:row=>row.descriptionSnapshot},
    {id:'quantity',label:'مقدار',type:'number',width:135,value:row=>row.quantity},
    {id:'unit',label:'واحد',type:'text',width:90,value:row=>row.unit},
    {id:'price',label:'قیمت واحد اعلامی',type:'number',width:165,value:row=>row.estimatedUnitPrice??''},
    {id:'amount',label:'مبلغ',type:'number',width:135,value:row=>row.quantity*(row.estimatedUnitPrice??0)},
    {id:'specifications',label:'مشخصات مورد نیاز',type:'text',width:210,value:row=>row.requiredSpecifications??''},
  ]
  const quantityTotals = new Map<string,number>()
  for (const item of draft.items) quantityTotals.set(item.unit,(quantityTotals.get(item.unit)??0)+item.quantity)
  const renderReport = (id: string) => <BaseFormGridBoundary gridId={id} language={language} title="فهرست سفارش‌ها"
    rows={id === 'order-directory' ? directoryOrders : orders} columns={reportColumns} selectedRowId={selectedId} onRowDoubleClick={scopedPick}
    renderCell={(row,key)=>key==='orderNumber'?<button type="button" className="invoice-number-link" onClick={()=>scopedPick(row)}>{row.orderNumber}</button>:undefined}
    reportWorkspace fillViewport operational={{allowColumnReordering:true,protectExportSnapshot:true}}
    columnPreferencesStorageKey={'purchase-orders:'+user+':'+id}/>
  const reportFilters = <div className="purchase-order-report-filters">
    <label>نوع سفارش <select value={reportKind} onChange={e=>setReportKind(e.target.value as OrderKind|'')}><option value="">همهٔ سفارش‌ها</option>
      {purchaseEntryKinds.map(kind=><option key={kind} value={orderKindValue[kind]}>{purchaseOrderTitle(kind,language)}</option>)}</select></label>
    <label>از تاریخ <SystemDateInput language={language} value={reportFrom} onChange={setReportFrom}/></label>
    <label>تا تاریخ <SystemDateInput language={language} value={reportTo} onChange={setReportTo}/></label>
  </div>
  return <OperationalFormFrame nativeLayout formId={"purchase-order:" + (entryKind ?? "report")} title={title} language={language} userId={userId}
    permissions={{ colors:true, typography:true, tablePresentation:true, formSize:false }}>
    {appearance => <div ref={frameRef} className="purchase-order-workspace invoice-sale-surface" data-order-kind={currentKind} dir={fa?'rtl':'ltr'}>
    <FormDocumentHeader title={title} style={appearance.headerStyle} actions={<div className="purchase-order-header-actions">
      <button type="button" disabled={!disabled} onClick={()=>setDirectory(true)}>فهرست سفارش‌ها</button>
      {appearance.actions}
    </div>}/>
    {appearance.tools}
    {error && <p role="alert" className="error-message">{error}</p>}{message && <p role="status">{message}</p>}
    {loading && <p role="status">در حال دریافت…</p>}
    <section className="purchase-order-editor" ref={formRef} onKeyDown={formKeyDown}>
      <div className="invoice-sale-header purchase-order-header" data-operational-editor data-entry-active={!disabled || undefined}>
        <div className="purchase-order-main-date"><DualCalendarInput value={draft.orderDate} language={language} disabled={disabled} onChange={value=>set('orderDate',value)}/></div>
        <SystemDocumentNumber field="orderNumber" label={fa?'شماره':'Number'} value={draft.orderNumber} placeholder={disabled?'':'پس از ثبت'}/>
        <Field label={fa ? 'تأمین‌کننده' : 'Supplier'} error={fieldErrors.preferredSupplierId}>
          {currentKind==='Partner' && !disabled ? <input className="purchase-order-fixed-supplier" data-field="preferredSupplierId" data-order-partner-supplier readOnly value={partnerSupplier?.displayName ?? (demoMode?demoPeople[0].displayName:'')}/>
            : <PurchaseOrderLookup first={people} endpoint={supplierEndpoint} field="preferredSupplierId" disabled={disabled || currentKind==='Partner'}
              fa={fa} value={draft.preferredSupplierId} label={x=>x.displayName} detailUrl={!demoMode && draft.preferredSupplierId?'/api/master-data/persons/'+draft.preferredSupplierId:undefined}
              onChange={person=>set('preferredSupplierId',person?.id??'')}/>}
        </Field>
        <Field label={fa ? 'تاریخ مورد نیاز (شمسی)' : 'Required by (Persian)'} error={fieldErrors.requiredByDate}><SystemDateInput calendar="persian" language={language} disabled={disabled} value={draft.requiredByDate} onChange={value => set('requiredByDate', value)} onError={value => setFieldErrors(current => ({ ...current, requiredByDate: value }))} /></Field>
        <Field label={fa ? 'اولویت' : 'Priority'}><select data-field="priority" disabled={disabled} value={draft.priority} onChange={e => set('priority', e.target.value as Priority)}><option value="Normal">{priorityLabel('Normal')}</option><option value="Urgent">{priorityLabel('Urgent')}</option></select></Field>
        <Field label={fa ? 'ارز قیمت احتمالی' : 'Estimate currency'}><select data-field="currency" disabled={disabled} value={draft.currency} onChange={e => set('currency', e.target.value as Currency)}>{(['USD', 'CNY', 'EUR', 'IRR'] as Currency[]).map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label={fa ? 'توضیحات سفارش' : 'Order notes'} wide><input data-field="notes" disabled={disabled} maxLength={1000} value={draft.notes} onChange={e => set('notes', e.target.value)} /></Field>
      </div>
      <div className="invoice-sale-lines">
        <BaseFormGridBoundary gridId="purchase-order-lines" title="اقلام سفارش" language={language} rows={rows} columns={lineColumns}
          entryMode={!disabled} fillViewport fillLocalBlankRows configuredRowHeight={42} designerHeaderHeight={43}
          operational={{allowColumnReordering:true}} columnPreferencesStorageKey={'purchase-order-lines:'+user}
          renderCell={(row,key)=>{
            if (disabled) return undefined
            let control: React.ReactNode
            switch(key) {
              case 'code': control=<PurchaseOrderLookup first={yarns} endpoint={yarnEndpoint} disabled={false} fa={fa} value={row.yarnItemId}
                label={item=>item.code+' — '+item.comprehensiveName} selectedLabel={row.yarnCode}
                onChange={yarn=>{ changeYarn(row.index,yarn); if (yarn) focusOrderLine(row.index,'quantity') }}/>; break
              case 'quantity': case 'price': control=<InvoiceNumberEditor aria-label={key==='quantity'?'مقدار':'قیمت واحد'}
                min={key==='quantity'?0.000001:0} step="any" required={key==='quantity'}
                value={String((key==='quantity'?row.quantity||'':row.estimatedUnitPrice)??'')}
                onValueChange={value=>setItem(row.index,key==='quantity'?{quantity:Number(value)}:{estimatedUnitPrice:value===''?undefined:Number(value)})}/>; break
              case 'unit': control=<select aria-label="واحد" value={row.unit} onChange={e=>setItem(row.index,{unit:e.target.value})}>
                {['KG','COUNT','CONE','HANK'].map(unit=><option key={unit}>{unit}</option>)}</select>; break
              case 'specifications': control=<input aria-label="مشخصات" value={row.requiredSpecifications??''} maxLength={1000}
                onChange={e=>setItem(row.index,{requiredSpecifications:e.target.value})}/>; break
              default: return undefined
            }
            return <div data-sale-cell={key} data-order-line={row.index}>{control}</div>
          }}
          rowActions={disabled?undefined:row=>[{id:'remove',label:'حذف ردیف',run:()=>{if(rows.length>1)set('items',draft.items.filter((_,i)=>i!==row.index))}}]}/>
      </div>
      {!disabled && <button type="button" onClick={()=>set('items',[...draft.items,newItem()])}>ردیف جدید</button>}
      {Object.entries(fieldErrors).filter(([key,value])=>value && (key.startsWith('item') || key==='orderDate')).map(([key,value])=><p role="alert" key={key}>{value}</p>)}
      <div className="laboratory-invoice-summary sale-invoice-summary">
        {[...quantityTotals].map(([unit,total])=><output key={unit}>جمع مقدار {fmt(total)} {unit}</output>)}
        <output>جمع مبلغ {fmt(estimate)} {draft.currency}</output>
      </div>
      {selected && disabled && <section className="purchase-order-follow-up">
        <span>{statusLabel(selected.status)} {followState(selected)}</span>
        <span>{selected.promisedDeliveryDate ? 'وعدهٔ تحویل '+dateText(selected.promisedDeliveryDate)+' · '+fmt(Math.abs(days(selected.promisedDeliveryDate)??0))+
          ((days(selected.promisedDeliveryDate)??0)<0?' روز تأخیر':' روز تا تحویل') : 'تاریخ تحویل اعلام نشده'}</span>
        {selected.proformaNumber && <span>پروفرما {selected.proformaNumber} · {dateText(selected.proformaDate)}</span>}
        {canFollow && <><button type="button" onClick={()=>setTerms({
          promisedDeliveryDate:selected.promisedDeliveryDate??'',proformaDate:selected.proformaDate??'',proformaNumber:selected.proformaNumber??'',
          prices:Object.fromEntries((selected.items??[]).flatMap(item=>item.id ? [[item.id,String(item.estimatedUnitPrice??'')]] : [])),
        })}>پیگیری سفارش</button>
        <label>تغییر نوع سفارش <select value="" disabled={busy} onChange={e=>{
          const kind=e.currentTarget.value as OrderKind
          if (kind && confirm(kind==='Partner'?'نوع سفارش تغییر می‌کند و تأمین‌کننده به حساب شریک تغییر می‌کند. تأیید می‌کنید؟':'نوع سفارش با حفظ شماره و اقلام تغییر کند؟'))
            void saveFollowUp({kind,confirmPartnerSupplier:kind==='Partner'})
        }}><option value="">انتخاب نوع مقصد</option>
        {purchaseEntryKinds.map(kind=><option key={kind} value={orderKindValue[kind]} disabled={orderKindValue[kind]===selected.kind}>{purchaseOrderTitle(kind,language)}</option>)}</select></label></>}
        <ul>{files.map(file=><li key={file.id}><button type="button" onClick={()=>void downloadAttachment(file.id,file.originalFileName).catch(error=>setError(error.message))}>{file.originalFileName}</button></li>)}</ul>
        {canFollow && hasPermission('commerce.upload') && ['SubmittedToCommerce','InCommerce'].includes(selected.status) && <label>ضمیمه
          <select value={attachmentType} onChange={e=>setAttachmentType(e.target.value)}><option value="Proforma">پروفرما</option><option value="Other">مدرک دیگر</option></select>
          <input type="file" disabled={busy} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void attach(file)}}/>
        </label>}
      </section>}
    </section>
    {!entryKind && <section className="purchase-order-report">{reportFilters}{renderReport('order-report')}</section>}
    {directory && <FormDocumentDialog workspace language={language} title="فهرست سفارش‌های خرید" panelClassName="purchase-order-directory" onClose={()=>setDirectory(false)}>
      {reportFilters}{renderReport('order-directory')}
    </FormDocumentDialog>}
    {terms && <FormDocumentDialog workspace language={language} title="پیگیری سفارش" onClose={()=>setTerms(undefined)}>
      <div className="purchase-order-terms">
        <label>شماره پروفرما <input maxLength={80} value={terms.proformaNumber} onChange={e=>setTerms({...terms,proformaNumber:e.target.value})}/></label>
        <label>تاریخ پروفرما <SystemDateInput language={language} value={terms.proformaDate} onChange={value=>setTerms({...terms,proformaDate:value})}/></label>
        <label>تاریخ تحویل وعده‌داده‌شده <SystemDateInput language={language} value={terms.promisedDeliveryDate} onChange={value=>setTerms({...terms,promisedDeliveryDate:value})}/></label>
        {(selected?.items??[]).map(item=>item.id&&<label key={item.id}>{item.yarnCode} · قیمت واحد
          <InvoiceNumberEditor min={0} step="any" value={terms.prices[item.id]??''} onValueChange={value=>setTerms({...terms,prices:{...terms.prices,[item.id!]:value}})}/>
        </label>)}
        {error && <p role="alert">{error}</p>}
        <div className="form-document-settings-buttons"><button type="button" disabled={busy} onClick={()=>void saveFollowUp({
          ...terms,updateTerms:true,proformaDate:terms.proformaDate||null,promisedDeliveryDate:terms.promisedDeliveryDate||null,
          prices:Object.fromEntries(Object.entries(terms.prices).map(([id,value])=>[id,value===''?null:Number(value)]))
        })}>ذخیره پیگیری</button></div>
      </div>
    </FormDocumentDialog>}
      <div className="shortcut-bar" data-operational-action-bar>{mode === 'view' ? <><Shortcut code="Space" label={fa ? 'سفارش جدید' : 'New'} onClick={beginNew} primary disabled={!entryType || !demoMode && !hasPermission('purchaseOrders.create')} /><Shortcut code="Insert" label={fa ? 'ویرایش' : 'Edit'} onClick={beginEdit} disabled={!hasPermission('purchaseOrders.edit') || !selected || selected.status !== 'Draft'} /><Shortcut code="Delete" label={fa ? 'حذف' : 'Delete'} onClick={() => void remove()} danger disabled={!hasPermission('purchaseOrders.delete') || !selected || selected.status !== 'Draft'} />{selected?.status === 'Draft' && <Shortcut code="ارسال" label={fa ? 'به بازرگانی' : 'To commerce'} onClick={() => void transition('submit')} primary disabled={!hasPermission('purchaseOrders.submit')} />}{selected?.status === 'SubmittedToCommerce' && <Shortcut code="قبول" label={fa ? 'شروع پیگیری' : 'Accept'} onClick={() => void transition('accept')} primary disabled={!hasPermission('commerce.accept')} />}<Shortcut code="Home" label={fa ? 'اول' : 'First'} onClick={() => move('home')} /><Shortcut code="PgUp" label={fa ? 'صفحه قبل' : 'Page up'} onClick={() => move('pageUp')} /><Shortcut code="↑ ↓" label={fa ? 'مرور' : 'Browse'} onClick={() => move('down')} /><Shortcut code="PgDn" label={fa ? 'صفحه بعد' : 'Page down'} onClick={() => move('pageDown')} /><Shortcut code="End" label={fa ? 'آخر' : 'Last'} onClick={() => move('end')} /></> : <><Shortcut code="F3" label={fa ? 'ثبت اطلاعات' : 'Save'} onClick={() => void save()} primary disabled={busy} /><Shortcut code="Esc" label={fa ? 'انصراف' : 'Cancel'} onClick={cancel} /></>}</div>
  </div>}
  </OperationalFormFrame>
}

function Field({ label, wide, error, children }: { label: string, wide?: boolean, error?: string, children: React.ReactNode }) {
  return <label className={`${wide ? 'wide-field' : ''} ${error ? 'invalid-field' : ''}`}><span>{label}</span>{children}{error && <small className="field-error">{error}</small>}</label>
}
function Shortcut({ code, label, onClick, primary, danger, disabled }: { code: string, label: string, onClick: () => void, primary?: boolean, danger?: boolean, disabled?: boolean }) {
  return <button type="button" disabled={disabled} className={`${primary ? 'primary' : ''} ${danger ? 'danger-shortcut' : ''}`} onClick={onClick}><kbd>{code}</kbd><span>{label}</span></button>
}
