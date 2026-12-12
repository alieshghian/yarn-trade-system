import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { FormDocumentDialog } from './FormDocumentDialog'
import { InvoiceAttachments, type InvoiceAttachmentTransport } from './InvoiceAttachments'
import { formatInvoiceNumber, invoiceBillNumber, invoiceContainerNumber } from './invoiceItemGroups'
import { containerAllocations, containerKey, measuredWeight, occupiedVolume, sameTruckAndBillNumber, shipmentKey, shipmentRoster, type BillRoster, type ContainerDocuments, type ShipmentData, type ShipmentInvoice } from './invoiceShipments'
import './invoiceBillOfLading.css'

type Language = 'fa' | 'en' | 'zh'
type ShipmentDisplay = { invoice: ShipmentInvoice; others: readonly ShipmentInvoice[]; language: Language; capacityFor: (container: string) => number }
const weight = (amount: number) => formatInvoiceNumber(amount) + ' kg'
const volume = (amount: number) => formatInvoiceNumber(amount.toFixed(2)) + ' CBM'

export function BillRosterEditor({ initialNumber, container, invoices, language, onSave, onClose, completeRequired, lockedBill, truck, validate }: {
  initialNumber: string; container: string; invoices: readonly ShipmentInvoice[]; language: Language
  onSave: (value: BillRoster) => void; onClose: () => void
  completeRequired?: boolean; lockedBill?: string
  truck?: boolean
  validate?: (roster: BillRoster, signal: AbortSignal) => Promise<void>
}) {
  const fa = language === 'fa'
  const [number, setNumber] = useState(truck
    ? (sameTruckAndBillNumber(container,initialNumber) ? '' : initialNumber)
    : initialNumber || lockedBill || '')
  const getRoster = (value: string) => value.trim() ? shipmentRoster(value, invoices).containers : []
  const includeCurrentContainer = (roster: string[]) =>
    container && !roster.some(value => containerKey(value) === containerKey(container))
      ? [...roster, container] : roster
  const [slots, setSlots] = useState<string[] | null>(() =>
    initialNumber || lockedBill ? includeCurrentContainer(getRoster(initialNumber || lockedBill || '')) : null)
  const [count, setCount] = useState(() => String(slots?.length || 1))
  const [error, setError] = useState('')
  const [billInvalid, setBillInvalid] = useState(false)
  const [missingSlot, setMissingSlot] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const countInput = useRef<HTMLInputElement>(null)
  const billInput = useRef<HTMLInputElement>(null)
  const slotInputs = useRef<(HTMLInputElement | null)[]>([])
  useEffect(() => () => request.current?.abort(), [])
  const size = Number(count)
  const validCount = Number.isInteger(size) && size >= 1 && size <= 999
  const saved = getRoster(number)
  const displayed = validCount ? Array.from({ length: size }, (_, index) => slots?.[index] ?? '') : []
  const keys = displayed.map(containerKey)
  const duplicates = new Set(keys.filter((key, index) => key && keys.indexOf(key) !== index))
  const duplicateMessage = fa ? 'شماره کانتینر تکراری است.' : 'A container number is duplicated.'
  const rejectBill = (message:string) => {
    setError(message)
    setBillInvalid(true)
    requestAnimationFrame(()=>billInput.current?.focus())
  }
  const save = async (roster: BillRoster) => {
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      await validate?.({...roster,truck:Boolean(truck)}, controller.signal)
      if (!controller.signal.aborted) onSave(roster)
    } catch (reason) {
      if (!controller.signal.aborted) {
        const message = reason instanceof Error ? reason.message : String(reason)
        const details = reason instanceof Error && 'details' in reason ? reason.details : null
        if (details && typeof details==='object' && 'code' in details && details.code==='BILL_NUMBER_CONFLICT') rejectBill(message)
        else setError(message)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || request.current) return
    if (!number.trim()) { rejectBill(fa ? 'شماره بارنامه را وارد کنید.' : 'Enter a bill of lading number.'); return }
    setError('')
    setBillInvalid(false)
    const existing = invoices.flatMap(invoice=>invoice.rows).find(row=>
      shipmentKey(invoiceBillNumber(row))===shipmentKey(number) &&
      row.transportMode && (row.transportMode==='ROAD')!==Boolean(truck))
    if (existing) {
      rejectBill(truck
        ? fa ? 'شمارهٔ بارنامه تکراری است و قبلاً برای حمل دریایی یا ریلی استفاده شده است.' : 'This bill number is already used for sea or rail transport.'
        : fa ? 'شمارهٔ بارنامه تکراری است و قبلاً برای حمل زمینی استفاده شده است.' : 'This bill number is already used for road transport.')
      return
    }
    if (truck) {
      if (!container) { setError(fa ? 'ابتدا شماره تراک را وارد کنید.' : 'Enter the truck number first.'); return }
      if (sameTruckAndBillNumber(container,number)) {
        rejectBill(fa?'شمارهٔ بارنامه باید با شمارهٔ تراک متفاوت باشد.':'Enter a waybill number different from the truck number.')
        return
      }
      if (saved.some(value => containerKey(value) !== containerKey(container))) {
        rejectBill(fa ? 'شمارهٔ بارنامه تکراری است و قبلاً برای وسیلهٔ دیگری ثبت شده است.' : 'This bill number is already used by a different vehicle.')
        return
      }
      await save({ number: number.trim(), containers: [container] })
      return
    }
    if (!slots) {
      const roster = includeCurrentContainer(saved)
      setSlots(roster)
      setCount(String(roster.length || 1))
      requestAnimationFrame(() => { countInput.current?.focus(); countInput.current?.select() })
      return
    }
    if (!validCount || size < saved.length) {
      setError(fa ? 'تعداد کانتینرها را وارد کنید. تعداد ثبت‌شده برای این بارنامه قابل کاهش نیست.' : 'Enter the container count. Existing roster slots cannot be removed.')
      return
    }
    const values = displayed.map(value => value.trim())
    const selected = values.map(containerKey).filter(Boolean)
    if (new Set(selected).size !== selected.length) {
      setError(duplicateMessage)
      slotInputs.current[keys.findIndex((key,index) => duplicates.has(key) && keys.indexOf(key) !== index)]?.focus()
      return
    }
    if (completeRequired && values.some(value => !value)) {
      const missing = values.indexOf('')
      setMissingSlot(missing)
      setError(fa ? 'شمارهٔ همهٔ وسیله‌های بارنامه را وارد کنید.' : 'Enter a number for every vehicle on this bill.')
      slotInputs.current[missing]?.focus()
      return
    }
    if (container && !selected.includes(containerKey(container))) {
      const empty = values.indexOf('')
      if (empty < 0) {
        setError(fa ? `کانتینر این ردیف (${container}) باید در فهرست بارنامه قرار بگیرد.` : `The row container (${container}) must be included in the roster.`)
        return
      }
      values[empty] = container
    }
    await save({ number: number.trim(), containers: values })
  }
  return <FormDocumentDialog language={language} title={truck ? (fa ? 'بارنامهٔ تراک' : 'Truck waybill') : (fa ? 'کانتینرهای بارنامه' : 'Bill of lading containers')} onClose={onClose}>
    <form className="invoice-shipment-form" noValidate onSubmit={submit} onKeyDown={event => {
      if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat || busy) return
      if (event.target === countInput.current && validCount && size >= saved.length) {
        const next = slotInputs.current.slice(0, size).find((input, index) => input && !input.readOnly && (!displayed[index].trim() || duplicates.has(keys[index])))
        if (next) { next.focus(); next.select(); return }
      }
      event.currentTarget.requestSubmit()
    }}>
      <label>{fa ? 'شماره بارنامه' : 'Bill of lading number'}
        <input ref={billInput} dir="auto" autoFocus={truck || slots === null} maxLength={120} value={number}
          aria-invalid={billInvalid || undefined} aria-errormessage={billInvalid ? 'shipment-bill-error' : undefined}
          readOnly={busy || (!truck && (slots !== null || Boolean(lockedBill))) || Boolean(lockedBill)}
          onChange={event => {setNumber(event.target.value);setError('');setBillInvalid(false)}}/>
      </label>
      {!truck && slots && <>
        <label>{fa ? 'تعداد کانتینرها' : 'Number of containers'}
          <input ref={countInput} autoFocus type="number" min={Math.max(1, saved.length)} max="999" value={count} readOnly={busy} onChange={event => {setCount(event.target.value);setMissingSlot(null);setError('')}}/>
        </label>
        {!completeRequired && <p>{fa ? 'شماره‌های نامشخص را خالی بگذارید. بعداً می‌توانید آن‌ها را تکمیل کنید.' : 'Leave unknown numbers blank and fill them in later.'}</p>}
        <div className="invoice-shipment-slots">
          {displayed.map((value, index) => <label key={index}>{fa ? 'کانتینر' : 'Container'} {index + 1}
            <input ref={input => {slotInputs.current[index] = input}} dir="ltr" value={value} maxLength={40} readOnly={busy || Boolean(saved[index])}
              aria-invalid={duplicates.has(keys[index]) || missingSlot === index || undefined}
              onChange={event => { const next = [...(slots ?? [])]; next[index] = event.target.value; setSlots(next); setMissingSlot(null); setError('') }}
              onBlur={()=>{
                if (!completeRequired || saved[index] || !keys[index] || !keys.some((key,position)=>key===keys[index] && position !== index)) return
                setSlots(current => current?.map((value,position)=>position===index ? '' : value) ?? null)
                setError(duplicateMessage)
              }}/>
          </label>)}
        </div>
      </>}
      {(error || duplicates.size > 0) && <p id="shipment-bill-error" className="invoice-shipment-error" role="alert">{error || duplicateMessage}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit" disabled={busy}>{slots || truck ? fa ? 'ثبت بارنامه' : 'Save bill' : fa ? 'ادامه' : 'Continue'}</button>
        {(slots || truck) && initialNumber && <button type="button" disabled={busy} onClick={() => onSave({number:'',containers:[]})}>{fa ? 'برداشتن بارنامه از ردیف' : 'Unlink bill from row'}</button>}
        <button type="button" onClick={onClose}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}

export function BillRosterDisplay({ bill, invoice, others, language, capacityFor, onSelect, strict, truck, documents, billControl, rosterCards, linkedContainer, onContainerPointer, onContainerFocus,onDraftDocuments }: ShipmentDisplay & {
  bill: string; onSelect: (container: string) => void; strict?: boolean; truck?: boolean; documents?: (bill: string) => InvoiceAttachmentTransport
  billControl?: React.ReactNode; rosterCards?: boolean
  linkedContainer?: string
  onContainerPointer?: (number: string, anchor?: HTMLElement, details?: string) => void
  onContainerFocus?: (number: string) => void
  onDraftDocuments?: (value:string)=>void
}) {
  const fa = language === 'fa'
  const invoices = [...others, invoice]
  const { containers } = shipmentRoster(bill, invoices)
  const transport = useMemo(() => invoice.id !== 'draft' ? documents?.(bill) : undefined, [bill,documents,invoice.id])
  const showContainers = !truck || containers.length > 1 || rosterCards
  const showCards = Boolean(strict && rosterCards && showContainers && containers.length)
  return <div className="invoice-bill-cell" data-complete-roster={strict || undefined} data-roster-cards={showCards || undefined}
    data-truck-roster={showCards && truck || undefined}>
    {(transport || onDraftDocuments) && <InvoiceAttachments compact serverDraft={Boolean(onDraftDocuments)} title={(fa?'ضمائم بارنامه':'Bill of lading attachments')+' — '+bill}
      value={invoice.shipment?.billAttachments?.[shipmentKey(bill)] ?? ''} onChange={onDraftDocuments ?? (()=>{})}
      editable={transport ? Boolean(transport.editable) : Boolean(onDraftDocuments)} language={language} transport={transport}/>}
    {strict ? <div className="invoice-bill-number" title={bill}>{billControl ?? <bdi>{bill}</bdi>}</div> : billControl ?? <bdi>{bill}</bdi>}
    {showContainers && <div className="invoice-bill-containers" style={showCards ? {
      '--roster-columns': Math.min(5, containers.length),
      '--roster-items': containers.length,
    } as CSSProperties : undefined}>
      {containers.map((container, index) => {
        const allocations = containerAllocations(container, invoices)
        const current = allocations.some(item => item.id === invoice.id)
        const capacity = capacityFor(container)
        const cargo = allocations.flatMap(item => item.rows)
        const used = occupiedVolume(cargo)
        const label = container || (fa ? 'شماره ثبت نشده' : 'Unassigned slot')
        if (strict) {
          const knownLoad = cargo.length > 0 && cargo.every(row =>
            String(row.cbm ?? '').trim() !== '' && Number.isFinite(Number(row.cbm)) && Number(row.cbm) >= 0)
          const knownGross = cargo.length > 0 && cargo.every(row => Number(row.grossWeight) > 0)
          const references = allocations.map(item => [item.number || (fa ? 'فاکتور آزمایشی' : 'Test invoice'), item.supplier,
            ...new Set(item.rows.map(row => String(row.yarn ?? '')).filter(Boolean))].filter(Boolean).join(' · '))
          const canInspect = Boolean(container && (current || (invoice.id !== 'draft' && allocations.length)))
          const summary = !container ? label : [
            label,
            knownLoad ? volume(used) + ' / ' + volume(capacity) : fa ? 'حجم بار نامشخص است.' : 'Cargo volume is unavailable.',
            knownGross ? (fa ? 'وزن ناخالص ' : 'Gross weight ') + weight(measuredWeight(cargo,'grossWeight')) : '',
            ...references,
          ].filter(Boolean).join('\n')
          return <div key={index} className="invoice-bill-slot" title={showCards ? undefined : summary} data-current-allocation={current || undefined}
            data-roster-load={knownLoad ? 'known' : 'unknown'} data-linked-container={showCards && Boolean(container) && containerKey(container) === linkedContainer || undefined}
            onPointerEnter={showCards && container ? event => onContainerPointer?.(container, event.currentTarget, summary) : undefined}
            onPointerLeave={showCards && container ? () => onContainerPointer?.('') : undefined}
            onClick={showCards && !canInspect ? event => event.stopPropagation() : undefined}>
            <button type="button" disabled={!canInspect} aria-haspopup={canInspect ? 'dialog' : undefined}
              onFocus={showCards ? () => onContainerFocus?.(container) : undefined} onBlur={showCards ? () => onContainerFocus?.('') : undefined}
              aria-label={summary} onClick={event=>{event.stopPropagation();onSelect(container)}}>
              <span className="invoice-bill-container-shape" aria-hidden={showCards ? undefined : true}>
                {knownLoad && used > 0 && <span className="invoice-bill-fill" aria-hidden="true"
                  style={{width:Math.min(100, 100*used/capacity)+'%'}}/>}
                {showCards && <bdi className="invoice-bill-container-number">{label}</bdi>}
              </span>
              {!showCards && <bdi className="invoice-bill-container-number">{label}</bdi>}
            </button>
          </div>
        }
        const summary = allocations.map(item => [item.number || (fa ? 'فاکتور آزمایشی' : 'Test invoice'), item.supplier,
          volume(occupiedVolume(item.rows))].filter(Boolean).join(' · ')).join('\n')
        return <button key={index} type="button" disabled={!container} dir="auto" data-current-allocation={current || undefined}
          aria-haspopup={container ? 'dialog' : undefined} aria-label={`${index + 1}. ${label}`} title={summary || label}
          onClick={event => {event.stopPropagation();onSelect(container)}}>
          <span>{index + 1}. {label}</span>
          {container && <small dir="ltr">{Math.round(100 * used / capacity)}%</small>}
        </button>
      })}
    </div>}
  </div>
}

export function ShipmentContainerDetails({ container, invoice, others, capacityFor, language, editable, onChange, onPreview, onClose, packingList }: ShipmentDisplay & {
  container: string; editable: boolean; onChange: (data: ShipmentData) => void; onPreview: () => void; onClose: () => void
  packingList?: (invoiceId: string, containerNumber: string) => InvoiceAttachmentTransport
}) {
  const fa = language === 'fa'
  const allocations = containerAllocations(container, [...others, invoice])
  const rows = allocations.flatMap(item => item.rows)
  const capacity = capacityFor(container), used = occupiedVolume(rows)
  const own = allocations.find(item => item.id === invoice.id)
  const packing = useMemo(() => invoice.id !== 'draft' ? packingList?.(invoice.id,container) : undefined, [invoice.id,container,packingList])
  const docFor = (data?: ShipmentData) => data?.containerDocuments?.find(item => containerKey(item.container) === containerKey(container))
  const updateDocument = (kind: Exclude<keyof ContainerDocuments,'container'>, value: string) => {
    const data = invoice.shipment
    const existing = docFor(data)
    onChange({ ...data, containerDocuments: [
      ...(data?.containerDocuments ?? []).filter(item => item !== existing),
      { ...existing, container, [kind]: value },
    ] })
  }
  const categories = [
    ['packingList', fa ? 'پکینگ لیست' : 'Packing list'],
    ['photos', fa ? 'عکس کانتینر' : 'Container photos'],
    ['other', fa ? 'سایر مدارک کانتینر' : 'Other container documents'],
  ] as const
  const hasMissingGross = rows.some(row => !(Number(row.grossWeight) > 0))
  return <FormDocumentDialog language={language} title={`${fa ? 'کانتینر' : 'Container'} ${container}`} onClose={onClose}>
    <div className="invoice-shipment-details">
      <dl>
        <div><dt>{fa ? 'وزن خالص کل' : 'Total net weight'}</dt><dd dir="ltr">{weight(measuredWeight(rows,'netWeight'))}</dd></div>
        <div><dt>{fa ? 'وزن ناخالص کل' : 'Total gross weight'}</dt><dd dir="ltr">{rows.length ? weight(measuredWeight(rows,'grossWeight')) : '—'}</dd>
          {hasMissingGross && <dd>{fa ? 'وزن بعضی ردیف‌ها ثبت نشده است.' : 'Some rows have no gross weight.'}</dd>}</div>
        <div><dt>{fa ? 'حجم اشغال‌شده' : 'Occupied volume'}</dt><dd dir="ltr">{volume(used)} / {capacity} CBM · {Math.round(100 * used / capacity)}%</dd></div>
        <div><dt>{fa ? 'ظرفیت باقی‌مانده' : 'Remaining capacity'}</dt><dd dir="ltr">{volume(Math.max(0,capacity - used))}</dd></div>
      </dl>
      {own && <button type="button" onClick={onPreview}>{fa ? 'نمای بارگیری همین فاکتور' : 'Preview this invoice’s load'}</button>}
      {allocations.map(item => {
        const current = item.id === invoice.id
        const canEdit = editable && current
        const documents = docFor(item.shipment)
        return <section key={item.id}>
          <h3>{item.number || (current ? fa ? 'همین فاکتور' : 'This invoice' : fa ? 'فاکتور آزمایشی' : 'Test invoice')} {item.supplier && <>· {item.supplier}</>}</h3>
          <p>{[...new Set(item.rows.map(row => String(row.yarn ?? '')).filter(Boolean))].join('، ')}</p>
          <p>{fa ? 'سهم فاکتور' : 'Invoice allocation'} <bdi>{volume(occupiedVolume(item.rows))}</bdi> · {fa ? 'وزن ناخالص' : 'Gross weight'} <bdi>{weight(measuredWeight(item.rows,'grossWeight'))}</bdi></p>
          <div className="invoice-shipment-documents">
            {categories.map(([kind, title]) => <div key={kind}><span>{title}</span>
              <InvoiceAttachments title={title} language={language} value={documents?.[kind] ?? ''}
                editable={canEdit || Boolean(packing && current && kind === 'packingList')} transport={current && kind === 'packingList' ? packing : undefined}
                onChange={value => updateDocument(kind,value)}/>
            </div>)}
            <div><span>{fa ? 'اینویس تجاری مشترک' : 'Shared commercial invoice'}</span>
              <InvoiceAttachments title={fa ? 'اینویس تجاری' : 'Commercial invoice'} language={language} value={item.shipment?.commercialInvoice ?? ''}
                editable={canEdit} onChange={commercialInvoice => onChange({...invoice.shipment,commercialInvoice})}/>
            </div>
          </div>
        </section>
      })}
      {!allocations.length && <p>{fa ? 'هنوز باری به این کانتینر تخصیص نیافته است.' : 'No cargo has been allocated to this container.'}</p>}
    </div>
  </FormDocumentDialog>
}
