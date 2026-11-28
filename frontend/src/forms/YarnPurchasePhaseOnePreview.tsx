import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { api, apiRequest, ApiError, currentUserKey, tryDevelopmentSession } from '../api'
import { YarnContainerReceipt } from './YarnContainerReceipt'
import { YarnPurchaseWorkflow, type Choice, type PurchaseDetail, type Snapshot } from './YarnPurchaseWorkflow'
import { assertYarnPurchaseIsolated } from './yarnPurchaseIsolation'
import { ContainerLoadPreview, type DemoContainer } from '../components/base-form/ContainerLoadPreview'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { FormSchemaPresentation } from '../components/base-form/FormSchemaPresentation'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { invoiceAttachmentsComponentId } from '../components/base-form/documentAttachmentContract'
import { InvoiceContainerIndicator } from '../components/base-form/InvoiceContainerIndicator'
import { useInvoiceBlockPlan } from '../components/base-form/container-loading/InvoiceBlockPreview'
import { designerStyleForPart, type DesignerDraft, type DesignerRect } from '../components/base-form/designer'
import { designerDraftForEditor } from '../components/base-form/formDocumentDesigner'
import { sectionFormSchema } from '../components/base-form/formDocumentStructure'
import { resolveFormLayout } from '../components/base-form/formLayoutContract'
import type { FormSchemaDraft, FormSchemaSection } from '../components/base-form/formSchema'
import { gridDisplayValue, type GridPage, type GridQuery } from '../components/base-form/excelGrid'
import type { GridColumn, GridNavigationRequest } from '../components/base-form/BaseFormGridBoundary'
import { invoiceContainerBinding, invoiceContainerLoad } from '../components/base-form/invoiceContainerBinding'
import delivery from './yarn-purchase-phase1-delivery.json'
import '../styles.css'
import '../components/base-form/formTheme.css'
import './yarnPurchaseCandidate.css'

type InvoiceHeader = Pick<PurchaseDetail, 'id'> & Partial<Pick<PurchaseDetail, 'items'>> & {
  supplierId: string
  internalNumber: string
  externalInvoiceNumber?: string
  invoiceDate: string
  paymentTerms?: string
  orderNumber?: string
}
type Allocation = {
  invoiceLineId: string
  containerId: string
  id: string
  product: string
  packaging: string | null
  packageCount: number
  netWeightKg: number
  grossWeightKg: number
  commercialCbm: number
  containerNumber: string
  containerType: DemoContainer['type']
  billNumber: string
}
type Page<T> = { items: T[]; total: number; page: number; pageSize: number }
type GridLine = { id: string; containerNumber?: string } & Record<string, string | number | null | undefined>
type Workbench = { people: Page<Choice>; warehouses: { id: string; nameFa: string }[]
  yarns: Page<{ id: string; code: string; nameFa?: string; comprehensiveName?: string }> }

const approvedSchema = delivery.schema as unknown as FormSchemaDraft
const draft = delivery.designerDraft as unknown as DesignerDraft
const approvedFocusOrder = Object.fromEntries(approvedSchema.fields.map(field => [field.id, field.focusOrder]))
const packagingLabels: Record<string, string> = { SACK: 'گونی', CARTON: 'کارتن', PALLET: 'پالت', BALE: 'عدل', OTHER: 'سایر' }
const approvedTable = approvedSchema.tables?.find(table => table.id === 'demo.items')
const numeric = new Set(['lineNumber', 'packageCount', 'netWeight', 'grossWeight', 'unitPriceCNY', 'lineAmount', 'cbm', 'cbmPerTon'])
const columns: GridColumn<GridLine>[] = (approvedTable?.columns ?? []).map(column => ({
  id: column.id, label: column.label.fa, width: column.width ?? 110,
  type: numeric.has(column.id) ? 'number' : 'text', value: row => row[column.id],
}))
const dispatchFieldId = 'field.8625c812-66b0-4d45-9252-bd3f7ccab843'
export type YarnPurchaseHeaderFields = { supplierDispatchReference?: string; payer?: string; rowVersion: string; canEdit: boolean; canDelete: boolean }

function placement(rect?: DesignerRect): CSSProperties | undefined {
  return rect && { position: 'absolute', left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

function placedStyle(draft: DesignerDraft, fieldId: string, part: 'input' | 'label', rect?: DesignerRect) {
  const style = designerStyleForPart(draft, fieldId, part)
  if (rect) delete style['--lab-offset']
  return style
}

export function YarnPurchasePhaseOnePreview({ isolated = false, initialOrderId, onClose, onChanged }: {
  isolated?: boolean; initialOrderId?: string; onClose?: () => void; onChanged?: () => void
}) {
  const [records, setRecords] = useState<InvoiceHeader[]>([])
  const [people, setPeople] = useState<Workbench['people']['items']>([])
  const [warehouses, setWarehouses] = useState<Workbench['warehouses']>([])
  const [yarns, setYarns] = useState<Choice[]>([])
  const [recordRevision, setRecordRevision] = useState(0)
  const [issued, setIssued] = useState<Snapshot>()
  const [attachmentCount, setAttachmentCount] = useState(0)
  const [header, setHeader] = useState<YarnPurchaseHeaderFields>()
  const [footerHost, setFooterHost] = useState<HTMLDivElement | null>(null)
  const [navigation, setNavigation] = useState<GridNavigationRequest>()
  const [attachmentsRequest, setAttachmentsRequest] = useState(0)
  const [receiptRevision, setReceiptRevision] = useState(0)
  const [received, setReceived] = useState<{ expectedKg: number; receivedKg: number }>()
  const [id, setId] = useState(new URLSearchParams(location.search).get('invoice')?.toLowerCase() ?? '')
  const [allocations, setAllocations] = useState<Page<Allocation>>()
  const [page, setPage] = useState(1)
  const [containerNumber, setContainerNumber] = useState('')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const current = records.find(record => record.id === id)
  const supplier = people.find(person => person.id === current?.supplierId)?.displayName ?? ''
  const rows = useMemo(() => {
    const linesById = new Map(current?.items?.map(line => [line.id, line]))
    const cnyById = new Map(issued?.lines.map(line => [line.invoiceLineId, line.amountCny]))
    const seen = new Set<string>()
    const rowData = (lineId: string) => {
      const line = linesById.get(lineId)
      const cny = cnyById.get(lineId)
      const details = { orderReference: current?.orderNumber ?? '',
        unitPriceCNY: cny !== undefined && line?.netWeight ? cny / line.netWeight : '',
        lineAmount: seen.has(lineId) ? '' : cny ?? '' }
      seen.add(lineId)
      return details
    }
    const loaded = (allocations?.items ?? []).map(row => ({
      id: row.id, ...rowData(row.invoiceLineId), yarn: row.product, supplier,
      packaging: packagingLabels[row.packaging ?? ''] ?? '', packageCount: row.packageCount,
      netWeight: row.netWeightKg, grossWeight: row.grossWeightKg, cbm: row.commercialCbm,
      containerNumber: row.containerNumber, billOfLading: row.billNumber,
    }))
    const completePage = allocations?.total === allocations?.items.length
    if (completePage) for (const line of linesById.values()) {
      if (seen.has(line.id)) continue
      loaded.push({ id: line.id, ...rowData(line.id), yarn: line.originalDescription, supplier,
        packaging: '', packageCount: line.packageCount, netWeight: line.netWeight, grossWeight: line.grossWeight,
        cbm: 0, containerNumber: '', billOfLading: '' })
    }
    return loaded
  }, [allocations, current, issued, supplier])
  const container = useMemo<DemoContainer | undefined>(() => {
    const row = allocations?.items.find(item => item.containerNumber === containerNumber)
    return row?.containerType === '40HC' ? { number: row.containerNumber, type: row.containerType } : undefined
  }, [allocations, containerNumber])
  // This partial preview's cargo represents only the selected invoice's contribution.
  const fullContribution = allocations && allocations.total === allocations.items.length
  const presentation = useInvoiceBlockPlan({
    rows: fullContribution ? rows : undefined, container, containerNumber, supplier, invoiceId: id, remember: false,
  })
  const load = fullContribution ? invoiceContainerLoad(rows, containerNumber, invoiceContainerBinding(undefined),
    presentation.result?.capacityCbm ?? 0) : null
  const schema: FormSchemaDraft = useMemo(() => ({
    ...approvedSchema, tables: approvedSchema.tables?.map(table => table.id === approvedTable?.id
      ? { ...table, settings: { ...table.settings, demoEntries: !isolated ? undefined : {
        ...table.settings?.demoEntries as object, invoiceSummary: false, readRecordedAmounts: true, rows, supplier, invoiceId: id,
      } } } : table),
  }), [rows, supplier, id, isolated])

  const queryLines = useCallback((query: GridQuery, signal?: AbortSignal) =>
    apiRequest<GridPage<GridLine>>('/api/yarn-purchase-phase1/invoices/' + id + '/items/query', {
      method: 'POST', body: JSON.stringify(query), signal,
    }), [id])

  useEffect(() => {
    let live = true
    void (async () => {
      if (isolated) {
        await assertYarnPurchaseIsolated()
        if (!await tryDevelopmentSession()) throw new Error('نشست محیط آزمون در دسترس نیست.')
      }
      const [invoices, lookups] = await Promise.all([
        api<Page<InvoiceHeader>>('/api/purchases?page=1&pageSize=25'), api<Workbench>('/api/commerce/workbench'),
      ])
      if (!live) return
      setRecords(invoices.items)
      setPeople(lookups.people.items)
      setWarehouses(lookups.warehouses)
      setYarns(lookups.yarns.items.map(yarn => ({ id: yarn.id, displayName: yarn.comprehensiveName || yarn.nameFa || yarn.code })))
      setId(selected => selected || invoices.items[0]?.id || '')
      setReady(true)
    })().catch(() => { if (live) setError('خواندن فاکتورهای خرید نخ ناموفق بود.') })
    return () => { live = false }
  }, [isolated])

  useEffect(() => {
    if (!ready || !id || !isolated) return
    let live = true
    void api<InvoiceHeader>('/api/purchases/' + id).then(result => {
      if (live) setRecords(records => [result, ...records.filter(record => record.id !== result.id)])
    }).catch(() => { if (live) setError('خواندن فاکتور انتخاب‌شده ناموفق بود.') })
    return () => { live = false }
  }, [id, ready, recordRevision, isolated])

  useEffect(() => {
    if (!ready || !id) return
    let live = true
    const path = '/api/yarn-purchase-phase1/invoices/' + id
    void api<YarnPurchaseHeaderFields & InvoiceHeader>(path + '/header').then(value => {
      if (live) {
        setHeader(value)
        if (!isolated) setRecords(records => [value, ...records.filter(record => record.id !== value.id)])
      }
    }).catch(() => { if (live) setHeader(undefined) })
    void api<{ total: number }>(path + '/shipment-documents?pageSize=1').then(value => {
      if (live) setAttachmentCount(value.total)
    }).catch(() => { if (live) setAttachmentCount(0) })
    void api<Snapshot>(path + '/partner-invoice').then(value => {
      if (live) setIssued(value)
    }).catch(failure => {
      if (live && (!(failure instanceof ApiError) || failure.status !== 404)) setError('خواندن صورت‌حساب قطعی ناموفق بود.')
    })
    return () => { live = false }
  }, [id, ready, recordRevision, isolated])

  function selectInvoice(invoiceId: string) {
    const url = new URL(location.href)
    url.searchParams.set('invoice', invoiceId)
    history.replaceState(history.state, '', url)
    if (invoiceId !== id) {
      setAllocations(undefined)
      setContainerNumber('')
      setAttachmentCount(0)
      setHeader(undefined)
      setAttachmentsRequest(0)
      setIssued(undefined)
      setPage(1)
      setId(invoiceId)
    }
  }

  useEffect(() => {
    if (!ready || !id) return
    let live = true
    void api<Page<Allocation>>('/api/yarn-purchase-phase1/invoices/' + id + '/allocations?page=' + page).then(result => {
      if (!live) return
      setAllocations(result)
      setContainerNumber(result.items.find(item => item.containerType === '40HC')?.containerNumber ?? '')
    }).catch(() => { if (live) setError('خواندن تخصیص‌های این فاکتور ناموفق بود.') })
    return () => { live = false }
  }, [ready, id, page, recordRevision])

  useEffect(() => {
    if (!ready || !id) return
    let current = true
    setReceived(undefined)
    void api<{ expectedKg: number; receivedKg: number }>('/api/yarn-purchase-phase1/invoices/' + id + '/receipt-progress')
      .then(value => { if (current) setReceived(value) }).catch(() => {})
    return () => { current = false }
  }, [id, ready, receiptRevision, recordRevision])
  const receiptContainers = [...new Map((allocations?.items ?? []).map(item =>
    [item.containerId, { id: item.containerId, number: item.containerNumber }])).values()]

  function renderEditor(section: FormSchemaSection, activeDraft: DesignerDraft) {
    const local = sectionFormSchema(schema, section)
    const sectionDraft = designerDraftForEditor(activeDraft, schema, section.id)
    const layout = resolveFormLayout(local, sectionDraft, 'desktop', 1440, { cropEmptyCanvas: true })
    const values: Record<string, string | undefined> = {
      supplierId: supplier, internalNumber: current?.internalNumber, externalInvoiceNumber: current?.externalInvoiceNumber,
      paymentTerms: current?.paymentTerms, [dispatchFieldId]: header?.supplierDispatchReference, payer: header?.payer,
    }
    const visible = Object.values(layout.canvas?.fields ?? {}).flatMap(field => [field.input, ...(field.label ? [field.label] : [])])
    const left = Math.min(0, ...visible.map(rect => rect.left))
    const shift = left < 0 ? -left + 12 : 0
    const right = Math.max(320, ...visible.map(rect => rect.left + rect.width))
    const contentWidth = right + shift + 12
    return <div className="yarn-purchase-editor-window" style={{ minWidth: layout.canvas ? contentWidth : undefined }}>
      <div className="person-fields" data-canvas-view-shift={shift} style={layout.canvas
      ? { position: 'relative', width: right, height: layout.canvas.height, marginLeft: 'calc((100% - ' + contentWidth + 'px) / 2 + ' + shift + 'px)', marginRight: 'auto' }
      : { display: 'grid', gridTemplateColumns: 'repeat(' + (layout.columns ?? 1) + ', minmax(0,1fr))' }}>
      {local.fields.filter(field => field.kind !== 'hidden').map(field => {
        const bounds = layout.canvas?.fields[field.id]
        const label = field.label.fa
        const control = field.id === 'invoiceDate'
          ? <DualCalendarInput value={current?.invoiceDate ?? ''} disabled language="fa" onChange={() => {}}
            captionStyle={bounds?.label && { height: bounds.label.height, bottom: 'calc(100% + ' + (bounds.input.top - bounds.label.top - bounds.label.height) + 'px)' }}/>
          : field.id === 'demo.containerLoadIndicator'
            ? <InvoiceContainerIndicator load={container ? load : null} language="fa" plan={presentation.result?.plan}
              invoiceId={id} onOpen={() => setOpen(true)}/>
            : field.componentId === invoiceAttachmentsComponentId
              ? <div className="invoice-attachment-actions" data-invoice-attachments><button type="button" data-attachment-action="open"
                aria-haspopup="dialog" disabled={!current} className="attachment-open-button" onClick={() => setAttachmentsRequest(value => value + 1)}>
                {attachmentCount ? attachmentCount.toLocaleString('fa') + ' فایل' : 'بدون ضمیمه'}
              </button></div>
              : <input aria-label={label} readOnly value={values[field.id] ?? ''}
              className="system-date-compact-display" style={{ width: '100%', height: '100%', ...placedStyle(sectionDraft, field.id, 'input', bounds?.input) }}/>
        return <div key={field.id} className="laboratory-designer-field" data-field-id={field.id} style={bounds ? undefined : layout.fieldStyles[field.id]}>
          {field.id !== 'invoiceDate' && <span className="designer-label-part" style={{ ...placedStyle(sectionDraft, field.id, 'label', bounds?.label), ...placement(bounds?.label) }}>{label}</span>}
          <div className="yarn-purchase-input-host" style={{ ...placement(bounds?.input), '--approved-input-height': bounds ? bounds.input.height + 'px' : undefined } as CSSProperties}>{control}</div>
        </div>
      })}
    </div></div>
  }
  return <main className="form-laboratory-page yarn-purchase-candidate" dir="rtl" data-operational-preview>
    <OperationalFormFrame formId={schema.id} title={schema.title.fa} language="fa" width={1536} height={760}
      designerDraft={draft} permissions={delivery.customization}>
      {(operationalDraft, controls) => <>
      <div className="yarn-purchase-candidate-actions" hidden={controls.editing}>
        <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {current && <span>وضعیت مالی {issued ? 'قطعی' : header?.canEdit ? 'پیش‌نویس' : '—'}</span>}
        {ready && <YarnPurchaseWorkflow key={'workflow-' + id} people={people} yarns={yarns} invoiceId={id} containers={receiptContainers}
          attachmentsRequest={attachmentsRequest} focusOrder={approvedFocusOrder}
          actions={approvedSchema.actions} designerDraft={operationalDraft} footerHost={footerHost}
          header={header} initialOrderId={initialOrderId} onClose={onClose}
          onPage={command => setNavigation({ command, sequence: Date.now() })}
          onDeleted={() => {
            const remaining = records.filter(record => record.id !== id)
            setRecords(remaining); selectInvoice(remaining[0]?.id ?? ''); onChanged?.()
          }}
          onChanged={invoiceId => { selectInvoice(invoiceId); setRecordRevision(value => value + 1); onChanged?.() }}/>}
        <span aria-label="وضعیت دریافت فاکتور" style={{ minInlineSize: 98 }}><bdi>{received ? received.receivedKg + " / " + received.expectedKg + " kg" : "—"}</bdi></span><YarnContainerReceipt key={'receipt-' + id} containers={receiptContainers} warehouses={warehouses} onReceipt={() => setReceiptRevision(value => value + 1)}/>
        <select aria-label="فاکتور خرید" value={id} disabled={!ready} onChange={event => selectInvoice(event.target.value)}>
        {!records.length && <option value="">انتخاب فاکتور</option>}
        {records.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.internalNumber}</option>)}
      </select></span>
      </div>
    {error && <p role="alert">{error}</p>}
    <FormSchemaPresentation<GridLine> schema={schema} designerDraft={operationalDraft} language="fa" presentationMode="operational"
      validationMode="off" grid={{ rows, columns, remoteQuery: !isolated && id ? queryLines : undefined,
        remoteQueryScope: recordRevision, navigationRequest: navigation, showClearFilters: true,
        columnPreferencesStorageKey: 'yarn-purchase:' + currentUserKey() + ':items',
        onCellPointerEnter: (row, column) => { if (column === 'containerNumber' && row.containerNumber) setContainerNumber(row.containerNumber) },
        renderCell: (row, column) => column === 'containerNumber' && row.containerNumber
          ? <button type="button" onClick={() => { setContainerNumber(row.containerNumber!); setOpen(true) }}>{row.containerNumber}</button>
          : (column === 'lineAmount' || column === 'unitPriceCNY') && typeof row[column] === 'string'
            ? <bdi>{String(row[column]).replace(/^(-?\d+)(?=\.|$)/, whole => whole.replace(/\B(?=(?:\d{3})+$)/g, ','))}</bdi>
            : gridDisplayValue(row[column]),
      }} editor={null} renderEditor={section => renderEditor(section, operationalDraft)}
      invoiceLoading={{ onOpen: number => { setContainerNumber(number); setOpen(true) }, openNumber: open ? containerNumber : '', invoiceId: id }}
      onInvoiceContainerHover={(_table, row) => setContainerNumber(String(row.containerNumber))}
      footer={<><div ref={setFooterHost}/>{allocations && allocations.total > allocations.pageSize ? <nav aria-label="صفحات تخصیص">
        <button type="button" disabled={page === 1} onClick={() => { setAllocations(undefined); setPage(page - 1) }}>قبلی</button>
        <button type="button" disabled={page * allocations.pageSize >= allocations.total}
          onClick={() => { setAllocations(undefined); setPage(page + 1) }}>بعدی</button>
      </nav> : null}</>}/>
    {open && container && fullContribution && <ContainerLoadPreview language="fa" container={container}
      currentCbm={load?.volume ?? 0} onChange={() => {}} onClose={() => setOpen(false)} loadingRows={rows}
      supplier={supplier} invoiceId={id} presentation={presentation}/>}
    </>}
    </OperationalFormFrame>
  </main>
}
