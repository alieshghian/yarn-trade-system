import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, apiRequest, ApiError, downloadAttachment } from '../api'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { YarnContainerFreight } from './YarnContainerFreight'
import SystemDateInput from '../SystemDateInput'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { nextOrderedEntryControl } from '../formInteraction'
import { Shortcut } from '../DefinitionControls'
import { designerActionCode, designerActionLabel, designerActionStyle, designerActionTextStyle, designerActionVisible, designerShortcutAction, orderedDesignerActions, type DesignerDraft } from '../components/base-form/designer'
import type { FormSchemaDraft } from '../components/base-form/formSchema'
import type { YarnPurchaseHeaderFields } from './YarnPurchasePhaseOnePreview'

const phase = '/api/yarn-purchase-phase1'

export type Choice = { id: string; displayName: string }
type Order = { id: string; orderNumber: string; preferredSupplierId: string }
type Contract = { id: string; contractName: string; versionNumber: number; effectiveFrom: string }
type PurchaseLine = { id: string; lineNumber: number; originalDescription: string; goodsAmountUSD: number
  netWeight: number; grossWeight: number; packageCount: number }
export type PurchaseDetail = { id: string; rowVersion: string; items: PurchaseLine[]; currency: string }
type DraftLine = { key: string; yarnItemId: string; netWeight: string; grossWeight: string; packageCount: string }
type ContainerChoice = { id: string; number: string }
type PackingList = { id: string; attachmentId: string; originalFileName: string }
export type Snapshot = { recordedUsdText: string; agreedCnyPerUsd: number; lines: {
  invoiceLineId: string; amountCny: number; amountCnyText: string; amountUsdText: string
}[] }

function post<T>(path: string, body: object) {
  return apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

function Message({ children }: { children: ReactNode }) {
  return <div role="status" aria-live="polite">{children}</div>
}

function describe(error: unknown) {
  const code = error instanceof ApiError ? error.details?.code : null
  if (code === 'PARTNER_INVOICE_LINE_TOTAL_MISMATCH') return 'جمع مبالغ ردیف‌ها باید با مبلغ فاکتور تأمین‌کننده برابر باشد.'
  if (code === 'FINAL_USD_CNY_RATE_REQUIRED') return 'برای تاریخ صدور، نرخ قطعی CNY/USD ثبت نشده است.'
  if (code === 'TAX_TERMS_REQUIRED') return 'برای تاریخ صدور، شرایط مالیاتی ثبت نشده است.'
  if (code === 'FINAL_FREIGHT_RATE_REQUIRED') return 'برای ارز کرایه حمل در تاریخ صدور، نرخ قطعی ثبت نشده است.'
  if (code === 'PURCHASE_COST_SHARES_REQUIRED' || code === 'PURCHASE_PARTIES_REQUIRED') return 'طرف‌ها و سهم خرید و حمل را در قرارداد بررسی کنید.'
  if (code === 'LEGACY_FREIGHT_ALREADY_RECORDED') return 'کرایه قبلاً در فاکتور ثبت شده است. ثبت هم‌زمان دو منبع کرایه مجاز نیست.'
  return error instanceof Error ? error.message : 'عملیات ثبت نشد.'
}

function newLine(): DraftLine {
  return { key: crypto.randomUUID(), yarnItemId: '', netWeight: '', grossWeight: '', packageCount: '' }
}

export function YarnPurchaseWorkflow({ people, yarns, invoiceId, containers, attachmentsRequest, focusOrder, onChanged,
  header, actions, designerDraft, footerHost, initialOrderId, onDeleted, onClose, onPage }: {
  people: Choice[]; yarns: Choice[]; invoiceId: string; containers: ContainerChoice[]
  attachmentsRequest: number; focusOrder: Record<string, number | undefined>; onChanged: (id: string) => void
  header?: YarnPurchaseHeaderFields; actions: FormSchemaDraft['actions']; designerDraft: DesignerDraft; footerHost: HTMLDivElement | null
  initialOrderId?: string; onDeleted: () => void; onClose?: () => void; onPage: (command: 'previous' | 'next') => void
}) {
  const [mode, setMode] = useState<'create' | 'edit' | 'finance' | 'shipping' | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [contract, setContract] = useState('')
  const [contracts, setContracts] = useState<Contract[]>([])
  const [supplier, setSupplier] = useState('')
  const [date, setDate] = useState('')
  const [partnerDate, setPartnerDate] = useState('')
  const [order, setOrder] = useState('')
  const [lines, setLines] = useState<DraftLine[]>([])
  const [detail, setDetail] = useState<PurchaseDetail>()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [packing, setPacking] = useState<PackingList[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const pendingAttachment = useRef<{ invoiceId: string; containerId: string; file: File; attachmentId: string } | undefined>(undefined)
  const request = useRef<{ key: string; fingerprint: string } | undefined>(undefined)
  const dateHost = useRef<HTMLDivElement>(null)
  const entryForm = useRef<HTMLFormElement>(null)
  const openedOrder = useRef('')
  const toolbarHost = useRef<HTMLDivElement>(null)
  const writing = useRef(false)
  const sortedLines = [...detail?.items ?? []].sort((a, b) => a.lineNumber - b.lineNumber)
  const invoiceApi = phase + '/invoices/' + invoiceId

  function open(next: NonNullable<typeof mode>) {
    setError('')
    setStatus('')
    setDetail(undefined)
    setSnapshot(undefined)
    setPacking([])
    setMode(next)
    if (next === 'create') {
      setOrders([])
      setContract('')
      setContracts([])
      setOrder('')
      setSupplier('')
      setDate('')
      setLines([newLine()])
    }
  }

  useEffect(() => {
    if (attachmentsRequest && invoiceId) open('shipping')
  }, [attachmentsRequest, invoiceId])

  useEffect(() => {
    if (initialOrderId && initialOrderId !== openedOrder.current) {
      openedOrder.current = initialOrderId
      open('create')
    }
  }, [initialOrderId])

  useEffect(() => {
    if (!mode) return
    let active = true
    const load = async () => {
      if (mode === 'create') {
        const [purchaseOrders, terms] = await Promise.all([
          api<{ items: Order[] }>('/api/purchase-orders?status=InCommerce&pageSize=200'),
          api<Contract[]>(phase + '/contracts'),
        ])
        if (active) {
          setOrders(purchaseOrders.items); setContracts(terms); setContract(terms[0]?.id ?? '')
          const initial = purchaseOrders.items.find(item => item.id === openedOrder.current)
          if (initial) { setOrder(initial.id); setSupplier(initial.preferredSupplierId) }
          openedOrder.current = ''
        }
      } else if (mode !== 'edit') {
        const record = await api<PurchaseDetail>('/api/purchases/' + invoiceId)
        if (mode === 'finance' && record.currency === 'CNY') {
          const value = await api<Snapshot>(invoiceApi + '/partner-invoice').catch(failure => {
            if (failure instanceof ApiError && failure.status === 404) return undefined
            throw failure
          })
          if (active) setSnapshot(value)
        }
        if (mode === 'shipping') {
          const value = await api<{ items: PackingList[] }>(invoiceApi + '/shipment-documents')
          if (active) setPacking(value.items)
        }
        if (active) setDetail(record)
      }
    }
    setBusy(true)
    void load().catch(failure => { if (active) setError(describe(failure)) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [mode, invoiceId, invoiceApi])

  useEffect(() => {
    if (mode === 'create' && !busy && !date)
      dateHost.current?.querySelector<HTMLInputElement>('input.system-date-segment.day:not(:disabled)')?.focus({ preventScroll: true })
  }, [mode, busy, date])

  async function submit(event: FormEvent<HTMLFormElement>, save: (form: FormData) => Promise<void>) {
    event.preventDefault()
    if (busy) return
    writing.current = true
    setBusy(true)
    setStatus('')
    setError('')
    try { await save(new FormData(event.currentTarget)) }
    catch (failure) { setError(describe(failure)) }
    finally { writing.current = false; setBusy(false) }
  }

  function closeDialog() {
    if (writing.current) return
    setMode(null)
    setBusy(false)
  }

  async function create(form: FormData) {
    if (lines.some(line => Number(line.grossWeight) <= Number(line.netWeight))) throw new Error('وزن ناخالص هر ردیف باید بیشتر از وزن خالص باشد.')
    const items = lines.map(line => ({
      yarnItemId: line.yarnItemId, netWeight: Number(line.netWeight), grossWeight: Number(line.grossWeight), packageCount: Number(line.packageCount),
    }))
    const purchase = await post<{ id: string }>(phase + '/drafts', {
      internalNumber: form.get('number'), supplierId: supplier, purchaseOrderId: order,
      invoiceDate: date, contractId: contract, externalInvoiceNumber: form.get('supplierInvoiceNumber'),
      paymentTerms: form.get('paymentTerms'), supplierDispatchReference: form.get('supplierDispatchReference'),
      payer: form.get('payer'), items,
    })
    setMode(null)
    onChanged(purchase.id)
  }

  async function updateHeader(form: FormData) {
    if (!header?.canEdit) return
    await apiRequest(invoiceApi + '/header', { method: 'PUT', body: JSON.stringify({
      rowVersion: header.rowVersion, supplierDispatchReference: form.get('supplierDispatchReference'), payer: form.get('payer'),
    }) })
    setMode(null)
    onChanged(invoiceId)
  }

  async function removeDraft() {
    if (!header?.canDelete || busy || !window.confirm('این پیش‌نویس حذف شود؟')) return
    setBusy(true)
    setError('')
    try {
      await apiRequest(phase + '/drafts/' + invoiceId + '?rowVersion=' + encodeURIComponent(header.rowVersion), { method: 'DELETE' })
      onDeleted()
    } catch (failure) { setError(describe(failure)) }
    finally { setBusy(false) }
  }

  async function finalize(form: FormData) {
    if (!partnerDate) throw new Error("تاریخ فاکتور شریک را وارد کنید.")
    const latest = await api<PurchaseDetail>('/api/purchases/' + invoiceId)
    if (latest.rowVersion !== detail?.rowVersion) throw new Error('فاکتور تغییر کرده است. پنجره را دوباره باز کنید.')
    const issued = await post<Snapshot>(invoiceApi + '/partner-invoice', {
      partnerInvoiceNumber: form.get('partnerInvoiceNumber'), partnerInvoiceDate: partnerDate,
      originalCny: form.get('totalCny'), rowVersion: latest.rowVersion,
      lines: sortedLines.map(line => ({ invoiceLineId: line.id, amountCny: form.get('cny-' + line.id) })),
    })
    setSnapshot(issued)
    onChanged(invoiceId)
  }

  async function allocate(form: FormData) {
    const bill = await post<{ id: string }>(phase + '/bills', { id: crypto.randomUUID(), number: form.get('bill') })
    const container = await post<{ id: string; rowVersion: string }>(phase + '/bills/' + bill.id + '/containers', {
      id: crypto.randomUUID(), number: form.get('container'), type: '40HC', verifiedPayloadKg: Number(form.get('payload')),
    })
    const latest = await api<PurchaseDetail>('/api/purchases/' + invoiceId)
    const allocation = {
      invoiceLineId: form.get('line'), quantityKg: Number(form.get('net')), netWeightKg: Number(form.get('net')),
      grossWeightKg: Number(form.get('gross')), packageCount: Number(form.get('packages')),
      packaging: form.get('packaging'), commercialCbm: Number(form.get('cbm')),
    }
    if (!latest.items.some(line => line.id === allocation.invoiceLineId)) throw new Error('ردیف فاکتور معتبر نیست.')
    const fingerprint = JSON.stringify([container.id, allocation])
    if (!request.current || request.current.fingerprint !== fingerprint)
      request.current = { key: crypto.randomUUID(), fingerprint }
    await post(phase + '/containers/' + container.id + '/allocations', {
      ...allocation, requestId: request.current.key, invoiceRowVersion: latest.rowVersion, containerRowVersion: container.rowVersion,
    })
    request.current = undefined
    setStatus('تخصیص کانتینر ثبت شد.')
    onChanged(invoiceId)
  }

  async function attach(form: FormData) {
    const file = form.get('packing')
    const containerId = String(form.get('packingContainer'))
    if (!(file instanceof File) || !file.size) throw new Error('فایل پکینگ‌لیست را انتخاب کنید.')
    const cached = pendingAttachment.current
    const sameFile = cached?.invoiceId === invoiceId && cached.containerId === containerId && cached.file.name === file.name
      && cached.file.size === file.size && cached.file.lastModified === file.lastModified
    let attachmentId = sameFile ? cached.attachmentId : ''
    if (!attachmentId) {
      const upload = new FormData()
      upload.set('file', file)
      upload.set('entityType', 'PurchaseInvoice')
      upload.set('entityId', invoiceId)
      upload.set('documentType', 'PackingList')
      attachmentId = (await apiRequest<{ id: string }>('/api/attachments', { method: 'POST', body: upload })).id
      pendingAttachment.current = { invoiceId, containerId, file, attachmentId }
    }
    await post(invoiceApi + '/shipment-documents', { containerId, attachmentId, category: 'PackingList' })
    pendingAttachment.current = undefined
    setStatus('پکینگ‌لیست کانتینر ثبت شد.')
    setPacking((await api<{ items: PackingList[] }>(invoiceApi + '/shipment-documents')).items)
    onChanged(invoiceId)
  }

  const fieldStyle = { display: 'flex', flexWrap: 'wrap', gap: 10, marginBlock: 8 } as const
  const entryActive = mode === 'create' || mode === 'edit'
  const titles = { create: 'ایجاد فاکتور خرید نخ', edit: 'ویرایش فاکتور خرید نخ', finance: 'فاکتور شریک', shipping: 'بارنامه و پکینگ‌لیست' }
  const visibleActions = orderedDesignerActions(designerDraft, actions ?? []).filter(action => designerActionVisible(designerDraft, action)
    && (entryActive ? action.id === 'demo-save' || action.id === 'reset-sample' : !mode && action.id !== 'demo-save'))
  const disabled = (id: string) => busy || id === 'edit-person' && !header?.canEdit
    || id === 'delete-person' && !header?.canDelete || id === 'demo-save' && mode === 'create' && (!date || !contract || !order)
    || (id === 'previous-page' || id === 'next-page') && !invoiceId
  function run(id: string) {
    if (disabled(id)) return
    switch (id) {
      case 'new-person': open('create'); break
      case 'edit-person': open('edit'); break
      case 'delete-person': void removeDraft(); break
      case 'previous-page': onPage('previous'); break
      case 'next-page': onPage('next'); break
      case 'demo-save': entryForm.current?.requestSubmit(); break
      case 'reset-sample': if (mode) closeDialog(); else onClose?.(); break
    }
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const surface = toolbarHost.current?.closest('.yarn-purchase-candidate')
      if (!surface?.getClientRects().length || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (surface.querySelector('.yarn-purchase-candidate-actions[hidden]')) return
      const target = event.target instanceof Element ? event.target : null
      if (entryActive && event.key !== 'F3' && event.key !== 'Escape') return
      if (!entryActive && target?.closest('input,select,textarea,button,[contenteditable="true"],[role="dialog"]')) return
      const action = designerShortcutAction(designerDraft, visibleActions, event.key)
      if (!action || disabled(action.id)) return
      event.preventDefault()
      run(action.id)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const footer = (inDialog = false) => <div className="shortcut-bar laboratory-footer" dir="rtl" role="group" aria-label="دکمه‌های پایین فرم">
    {visibleActions.map(action => <span key={action.id} className="laboratory-action-button"
      data-action-id={action.id} style={designerActionStyle(designerDraft, action.id) as CSSProperties}>
      <Shortcut code={designerActionCode(designerDraft, action)} label={designerActionLabel(designerDraft, action, 'fa')}
        primary={action.primary} danger={action.id === 'delete-person'} disabled={disabled(action.id)}
        codeStyle={designerActionTextStyle(designerDraft, action.id, 'code')}
        labelStyle={designerActionTextStyle(designerDraft, action.id, 'fa')} onClick={() => run(action.id)}/>
    </span>)}
    {inDialog && !visibleActions.some(action => action.id === 'demo-save') && <button type="button" onClick={() => run('demo-save')}>ذخیره</button>}
  </div>
  const headerInputs = (values?: YarnPurchaseHeaderFields) => <>
    <label data-focus-order={focusOrder['field.8625c812-66b0-4d45-9252-bd3f7ccab843']}>شماره حواله تأمین‌کننده <input name="supplierDispatchReference" maxLength={120} defaultValue={values?.supplierDispatchReference}/></label>
    <label data-focus-order={focusOrder.payer}>متعهد پرداخت <select name="payer" defaultValue={values?.payer ?? ''}>
      <option value="">انتخاب</option><option>شریک چینی</option><option>خریدار</option>
      {values?.payer && !['شریک چینی', 'خریدار'].includes(values.payer) && <option>{values.payer}</option>}
    </select></label>
  </>
  return <div ref={toolbarHost} className="yarn-purchase-workflow">
    {footerHost && !entryActive && createPortal(footer(), footerHost)}
    {!footerHost && <button type="button" onClick={() => open('create')}>فاکتور جدید</button>}
    <button type="button" disabled={!invoiceId} onClick={() => open('finance')}>فاکتور شریک</button>
    <button type="button" disabled={!invoiceId} onClick={() => open('shipping')}>بارنامه و پکینگ‌لیست</button>
    {mode && <FormDocumentDialog language="fa" title={titles[mode]} onClose={closeDialog}>
      <div style={{ maxHeight: '68dvh', overflow: 'auto' }}>
        {error && <p role="alert">{error}</p>}
        {status && <Message>{status}</Message>}
        {mode === 'create' && <form ref={entryForm} data-entry-grid data-record-mode="entry" onSubmit={event => void submit(event, create)} onKeyDown={event => {
          if (event.defaultPrevented || event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey
            || !(event.target instanceof HTMLElement) || event.target.closest('.laboratory-dual-date,button')) return
          const next = nextOrderedEntryControl(event.currentTarget, event.target)
          if (next) { event.preventDefault(); next.focus() }
        }}>
          <fieldset disabled={busy} style={fieldStyle}>
            <div ref={dateHost} data-field-id="invoiceDate" data-focus-order={focusOrder.invoiceDate}
              style={{ width: 285, paddingBlockStart: 28 }}><DualCalendarInput value={date} onChange={setDate} disabled={busy} language="fa"/></div>
            <label data-field-id="supplierId" data-focus-order={focusOrder.supplierId}>تأمین‌کننده <select required value={supplier} onChange={event => { setSupplier(event.target.value); setOrder('') }}>
              <option value="">انتخاب</option>{people.map(person => <option value={person.id} key={person.id}>{person.displayName}</option>)}
            </select></label>
            <label data-field-id="externalInvoiceNumber" data-focus-order={focusOrder.externalInvoiceNumber}>شماره فاکتور تأمین‌کننده <input name="supplierInvoiceNumber" maxLength={120}/></label>
            {headerInputs()}
            <label data-field-id="paymentTerms" data-focus-order={focusOrder.paymentTerms}>شرایط پرداخت <input name="paymentTerms" maxLength={250}/></label>
            <label>شماره فاکتور <input name="number" required maxLength={40}/></label>
            <label>سفارش خرید <select required value={order} onChange={event => setOrder(event.target.value)}>
              <option value="">انتخاب</option>{orders.filter(item => item.preferredSupplierId === supplier).map(item =>
                <option value={item.id} key={item.id}>{item.orderNumber}</option>)}
            </select></label>
            <label>قرارداد شراکت <select required value={contract} onChange={event => setContract(event.target.value)}>
              <option value="">انتخاب</option>{contracts.map(item =>
                <option key={item.id} value={item.id}>{item.contractName} · {item.versionNumber} · {item.effectiveFrom}</option>)}
            </select></label>
          </fieldset>
          {lines.map((line, index) => {
            const update = (key: keyof DraftLine, value: string) => setLines(current =>
              current.map(item => item.key === line.key ? { ...item, [key]: value } : item))
            return <fieldset disabled={busy} key={line.key} style={fieldStyle}>
              <legend>ردیف {index + 1}</legend>
              <label>نخ <select required value={line.yarnItemId} onChange={event => update('yarnItemId', event.target.value)}>
                <option value="">انتخاب</option>{yarns.map(yarn => <option key={yarn.id} value={yarn.id}>{yarn.displayName}</option>)}
              </select></label>
              <label>وزن خالص <GroupedNumberInput required min="0.000001" step="0.000001" value={line.netWeight} onValueChange={value => update('netWeight', value)}/></label>
              <label>وزن ناخالص <GroupedNumberInput required min="0.000001" step="0.000001" value={line.grossWeight} onValueChange={value => update('grossWeight', value)}/></label>
              <label>تعداد بسته <GroupedNumberInput required min="0" step="1" value={line.packageCount} onValueChange={value => update('packageCount', value)}/></label>
              {lines.length > 1 && <button type="button" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>حذف ردیف</button>}
            </fieldset>
          })}
          <button type="button" disabled={busy} onClick={() => setLines(current => [...current, newLine()])}>افزودن ردیف کالا</button>{' '}
        </form>}
        {mode === 'edit' && <form ref={entryForm} data-record-mode="entry" onSubmit={event => void submit(event, updateHeader)}>
          <fieldset disabled={busy} style={fieldStyle}>{headerInputs(header)}</fieldset>
        </form>}
        {entryActive && footer(true)}
        {mode === 'finance' && <YarnContainerFreight invoiceId={invoiceId} revision={Number(Boolean(snapshot))}/>}
        {mode === 'finance' && snapshot && <section aria-label="مبالغ قطعی فاکتور شریک">
          <p>نرخ قطعی <bdi>{snapshot.agreedCnyPerUsd.toFixed(2)} CNY/USD</bdi> · مبلغ قطعی <bdi>{snapshot.recordedUsdText} USD</bdi></p>
          <ol>{snapshot.lines.map(line => <li key={line.invoiceLineId}>
            {sortedLines.find(item => item.id === line.invoiceLineId)?.originalDescription}{' '}
            <bdi>{line.amountCnyText} CNY → {line.amountUsdText} USD</bdi>
          </li>)}</ol>
        </section>}
        {mode === 'finance' && detail?.currency === 'CNY' && !snapshot && <form data-record-mode="entry" onSubmit={event => void submit(event, finalize)}>
          <fieldset style={fieldStyle} disabled={busy}>
            <label>شماره فاکتور شریک <input name="partnerInvoiceNumber" required maxLength={120}/></label>
            <div>تاریخ فاکتور شریک <SystemDateInput ariaLabel="تاریخ فاکتور شریک" value={partnerDate} onChange={setPartnerDate} disabled={busy} required/></div>
            <label>مبلغ کل یوان <GroupedNumberInput name="totalCny" required min="0" step="0.000001"/></label>
          </fieldset>
          <fieldset style={fieldStyle} disabled={busy}>{sortedLines.map(line =>
            <label key={line.id}>مبلغ یوان ردیف {line.lineNumber} <GroupedNumberInput name={'cny-' + line.id} required min="0" step="0.000001"/></label>)}</fieldset>
          <button type="submit" disabled={busy}>محاسبه و صدور فاکتور شریک</button>
        </form>}
        {mode === 'finance' && detail && detail.currency !== 'CNY' && <p>این فاکتور به یوان ثبت نشده است.</p>}
        {mode === 'shipping' && detail && <>
          <YarnContainerFreight invoiceId={invoiceId} editable revision={containers.length}/>
          <form data-record-mode="entry" onSubmit={event => void submit(event, allocate)}>
            <fieldset disabled={busy} style={fieldStyle}>
              <legend>تخصیص بارنامه و کانتینر</legend>
              <label>شماره بارنامه <input name="bill" required maxLength={120}/></label>
              <label>شماره کانتینر <input name="container" required maxLength={40}/></label>
              <label>ظرفیت وزنی تأییدشده <GroupedNumberInput name="payload" required min="1" step="0.001"/></label>
              <label>ردیف کالا <select name="line" required><option value="">انتخاب</option>
                {sortedLines.map(line => <option key={line.id} value={line.id}>{line.lineNumber} · {line.originalDescription}</option>)}
              </select></label>
              <label>وزن خالص تخصیص <GroupedNumberInput name="net" required min="0.000001" step="0.000001"/></label>
              <label>وزن ناخالص تخصیص <GroupedNumberInput name="gross" required min="0.000001" step="0.000001"/></label>
              <label>تعداد بسته تخصیص <GroupedNumberInput name="packages" required min="1" step="1"/></label>
              <label>بسته‌بندی <select name="packaging"><option value="SACK">گونی</option><option value="CARTON">کارتن</option><option value="PALLET">پالت</option></select></label>
              <label>حجم تجاری CBM <GroupedNumberInput name="cbm" required min="0.000001" step="0.000001"/></label>
              <button type="submit">ثبت تخصیص</button>
            </fieldset>
          </form>
          <form data-record-mode="entry" onSubmit={event => void submit(event, attach)}>
            <fieldset disabled={busy || containers.length === 0} style={fieldStyle}>
              <legend>پکینگ‌لیست</legend>
              <label>کانتینر پکینگ‌لیست <select name="packingContainer" required>
                {containers.map(container => <option key={container.id} value={container.id}>{container.number}</option>)}
              </select></label>
              <label>فایل پکینگ‌لیست <input name="packing" type="file" accept=".pdf,.xlsx,.jpg,.jpeg,.png" required/></label>
              <button type="submit">ثبت پکینگ‌لیست</button>
            </fieldset>
          </form>
          <ul>{packing.map(item => <li key={item.id}><button type="button" onClick={() => {
            void downloadAttachment(item.attachmentId, item.originalFileName).catch(failure => setError(describe(failure)))
          }}>{item.originalFileName}</button></li>)}</ul>
        </>}
      </div>
    </FormDocumentDialog>}
    {error && !mode && <p role="alert">{error}</p>}
  </div>
}
