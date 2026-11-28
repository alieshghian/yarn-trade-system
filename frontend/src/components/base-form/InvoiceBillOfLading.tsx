import { useMemo, useState } from 'react'
import { FormDocumentDialog } from './FormDocumentDialog'
import { InvoiceAttachments, type InvoiceAttachmentTransport } from './InvoiceAttachments'
import { formatInvoiceNumber, invoiceContainerNumber } from './invoiceItemGroups'
import { containerAllocations, containerKey, measuredWeight, occupiedVolume, shipmentKey, shipmentRoster, type BillRoster, type ContainerDocuments, type ShipmentData, type ShipmentInvoice } from './invoiceShipments'
import './invoiceBillOfLading.css'

type Language = 'fa' | 'en' | 'zh'
type ShipmentDisplay = { invoice: ShipmentInvoice; others: readonly ShipmentInvoice[]; language: Language; capacityFor: (container: string) => number }
const weight = (amount: number) => formatInvoiceNumber(amount) + ' kg'
const volume = (amount: number) => formatInvoiceNumber(amount.toFixed(2)) + ' CBM'

export function BillRosterEditor({ initialNumber, container, invoices, language, onSave, onClose }: {
  initialNumber: string; container: string; invoices: readonly ShipmentInvoice[]; language: Language
  onSave: (value: BillRoster) => void; onClose: () => void
}) {
  const fa = language === 'fa'
  const [number, setNumber] = useState(initialNumber)
  const getRoster = (value: string) => value.trim() ? shipmentRoster(value, invoices).containers : []
  const [slots, setSlots] = useState<string[] | null>(() => initialNumber ? getRoster(initialNumber) : null)
  const [count, setCount] = useState(() => String(getRoster(initialNumber).length || 1))
  const [error, setError] = useState('')
  const size = Number(count)
  const validCount = Number.isInteger(size) && size >= 1 && size <= 999
  const saved = getRoster(number)
  const displayed = validCount ? Array.from({ length: size }, (_, index) => slots?.[index] ?? '') : []
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!number.trim()) { setError(fa ? 'شماره بارنامه را وارد کنید.' : 'Enter a bill of lading number.'); return }
    setError('')
    if (!slots) {
      setSlots(saved)
      setCount(String(saved.length || 1))
      return
    }
    if (!validCount || size < saved.length) {
      setError(fa ? 'تعداد کانتینرها را وارد کنید. تعداد ثبت‌شده برای این بارنامه قابل کاهش نیست.' : 'Enter the container count. Existing roster slots cannot be removed.')
      return
    }
    const values = displayed.map(value => value.trim())
    const selected = values.map(containerKey).filter(Boolean)
    if (new Set(selected).size !== selected.length) {
      setError(fa ? 'شماره کانتینر تکراری است.' : 'A container number is duplicated.')
      return
    }
    if (container && !selected.includes(containerKey(container))) {
      const empty = values.indexOf('')
      if (empty < 0) {
        setError(fa ? 'کانتینر این ردیف باید در فهرست بارنامه قرار بگیرد.' : 'The row container must be included in the roster.')
        return
      }
      values[empty] = container
    }
    onSave({ number: number.trim(), containers: values })
  }
  return <FormDocumentDialog language={language} title={fa ? 'کانتینرهای بارنامه' : 'Bill of lading containers'} onClose={onClose}>
    <form className="invoice-shipment-form" onSubmit={submit}>
      <label>{fa ? 'شماره بارنامه' : 'Bill of lading number'}
        <input dir="auto" autoFocus required value={number} readOnly={slots !== null} onChange={event => setNumber(event.target.value)}/>
      </label>
      {slots && <>
        <label>{fa ? 'تعداد کانتینرها' : 'Number of containers'}
          <input type="number" required min={Math.max(1, saved.length)} max="999" value={count} onChange={event => setCount(event.target.value)}/>
        </label>
        <p>{fa ? 'شماره‌های نامشخص را خالی بگذارید. بعداً می‌توانید آن‌ها را تکمیل کنید.' : 'Leave unknown numbers blank and fill them in later.'}</p>
        <div className="invoice-shipment-slots">
          {displayed.map((value, index) => <label key={index}>{fa ? 'کانتینر' : 'Container'} {index + 1}
            <input dir="ltr" value={value} readOnly={Boolean(saved[index])}
              onChange={event => { const next = [...displayed]; next[index] = event.target.value; setSlots(next) }}/>
          </label>)}
        </div>
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit">{slots ? fa ? 'ثبت بارنامه' : 'Save bill' : fa ? 'ادامه' : 'Continue'}</button>
        {slots && initialNumber && <button type="button" onClick={() => onSave({number:'',containers:[]})}>{fa ? 'برداشتن بارنامه از ردیف' : 'Unlink bill from row'}</button>}
        <button type="button" onClick={onClose}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}

export function BillRosterDisplay({ bill, invoice, others, language, capacityFor, onSelect }: ShipmentDisplay & {
  bill: string; onSelect: (container: string) => void
}) {
  const fa = language === 'fa'
  const invoices = [...others, invoice]
  const { containers } = shipmentRoster(bill, invoices)
  return <div className="invoice-bill-cell">
    <bdi>{bill}</bdi>
    <div className="invoice-bill-containers">
      {containers.map((container, index) => {
        const allocations = containerAllocations(container, invoices)
        const current = allocations.some(item => item.id === invoice.id)
        const capacity = capacityFor(container)
        const used = occupiedVolume(allocations.flatMap(item => item.rows))
        const label = container || (fa ? 'شماره ثبت نشده' : 'Unassigned slot')
        const references = allocations.map(item => [item.number || (fa ? 'فاکتور آزمایشی' : 'Test invoice'), item.supplier,
          ...item.rows.map(row => String(row.yarn ?? '')).filter(Boolean), volume(occupiedVolume(item.rows))].filter(Boolean).join(' · ')).join('\n')
        return <button key={index} type="button" disabled={!container} dir="auto" data-current-allocation={current || undefined}
          aria-haspopup={container ? 'dialog' : undefined} aria-label={`${index + 1}. ${label}`} title={references || label}
          onClick={event => {event.stopPropagation();onSelect(container)}}>
          <span>{index + 1}. {label}</span>
          {container && <small dir="ltr">{Math.round(100 * used / capacity)}%</small>}
        </button>
      })}
    </div>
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
