import { useEffect, useMemo, useRef, useState } from 'react'
import { apiRequest, currentUserKey, hasPermission } from '../api'
import { Shortcut } from '../DefinitionControls'
import type { Language } from '../i18n'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { SystemLookup } from '../components/base-form/SystemLookup'
import { invoiceYarnLookupId, invoiceYarnVariantSource } from '../components/base-form/invoiceYarnLookup'
import { getSystemLookupSource } from '../components/base-form/systemLookupSources'
import type { Translate } from './ShipmentLoadingEntry'
import { DirectPurchasePackingDetails } from './DirectPurchasePackingDetails'
import { YarnPurchaseFreightSaveDialog, type FreightContainerQuote, type FreightContainerSave, type FreightCostTarget } from './YarnPurchaseFreightSaveDialog'

type Source = { id: string; yarnId: string | null; colorId: string | null; colorCode: string | null; description: string; containerNumber: string; netKg: number; grossKg: number; packages: number; cbm: number }
type Line = Source & { selectedYarn: string; selectedColor: string; selectedColorCode: string; amount: string }
type Invoice = {
  header: { internalNumber: string; billOfLadingNumber: string; invoiceDate: string; rowVersion: string; status: string; supplier: string }
  lines: Source[]
  recorded: { supplierInvoiceNumber: string; supplierInvoiceDate: string; currencyCode: string; goodsUsd: number; finalizedLinesJson: string } | null
}
const amountScale = 1_000_000n
const validAmount = (value: string, precision: number) => value.length > 0 &&
  new RegExp('^\\d{1,14}(?:\\.\\d{1,' + precision + '})?$').test(value)
function totalAmount(lines: Line[]) {
  const total = lines.reduce((sum, { amount }) => {
    const [whole, fraction = ''] = amount.split('.')
    return sum + BigInt(whole) * amountScale + BigInt(fraction.padEnd(6, '0'))
  }, 0n)
  return String(total / amountScale) + '.' + String(total % amountScale).padStart(6, '0')
}

function ColorLookup({ line, language, label, onChange }: { line: Line; language: Language; label: string; onChange: (value: Partial<Line>) => void }) {
  const source = useMemo(() => invoiceYarnVariantSource(getSystemLookupSource('yarns')!, apiRequest, line.selectedYarn), [line.selectedYarn])
  return <SystemLookup field="yarnVariants" label={label} language={language} sourceOverride={source}
    value={line.selectedColorCode ? invoiceYarnLookupId(line.selectedYarn, line.selectedColorCode) : ''}
    onChange={id => { if (!id) onChange({ selectedColor: '', selectedColorCode: '' }) }}
    onSelected={item => onChange({ selectedColor: item.colorId ?? '', selectedColorCode: item.colorCode ?? '' })}/>
}

export function DirectPurchaseEntry({ id, direct, language, t, onClose }: { id: string; direct: boolean; language: Language; t: Translate; onClose: () => void }) {
  const path = '/api/yarn-purchase-phase1/invoices/' + id + '/direct-purchase'
  const invoicePath = '/api/yarn-purchase-phase1/invoices/' + id + (direct ? '/direct-purchase' : '/partnership-loading')
  const [invoice, setInvoice] = useState<Invoice>()
  const [lines, setLines] = useState<Line[]>([])
  const [date, setDate] = useState('')
  const [number, setNumber] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [packing, setPacking] = useState<Line>()
  const [freight, setFreight] = useState<FreightContainerQuote[]>()
  const [revision, setRevision] = useState(0)
  const locked = useRef(false)
  const edit = invoice?.header.status === 'Draft' && hasPermission('commerce.edit') && hasPermission('purchases.edit') && hasPermission('purchases.post')
  const formatter = useMemo(() => new Intl.NumberFormat(language === 'fa' ? 'fa-IR' : language, { maximumFractionDigits: 6 }), [language])
  useEffect(() => {
    const request = new AbortController()
    apiRequest<Invoice>(invoicePath, { signal: request.signal }).then(value => {
      if (request.signal.aborted) return
      const recorded = value.recorded
      const amounts = new Map<string, number>(recorded ? (JSON.parse(recorded.finalizedLinesJson) as { Id: string; Amount: number }[]).map(row => [row.Id, row.Amount]) : [])
      setInvoice(value)
      setDate(recorded?.supplierInvoiceDate ?? value.header.invoiceDate)
      setCurrency(recorded?.currencyCode ?? (direct ? 'USD' : 'CNY'))
      setNumber(recorded?.supplierInvoiceNumber ?? '')
      setLines(value.lines.map(row => ({ ...row, selectedYarn: row.yarnId ?? '', selectedColor: row.colorId ?? '',
        selectedColorCode: row.colorCode ?? '', amount: amounts.has(row.id) ? String(amounts.get(row.id)) : '' })))
    }).catch(reason => { if (!request.signal.aborted) setError(reason.message) })
    return () => request.abort()
  }, [direct, invoicePath, revision])
  const ready = edit && Boolean(number.trim()) && Boolean(date) && lines.length > 0 &&
    lines.every(row => (direct ? row.selectedYarn : row.yarnId) && validAmount(row.amount, currency === 'USD' ? 2 : 6))
  async function save() {
    if (!ready || !invoice || locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const request = direct ? { supplierInvoiceNumber: number.trim(), supplierInvoiceDate: date,
        currency, rowVersion: invoice.header.rowVersion, lines: lines.map(row => ({
          id: row.id, yarnId: row.selectedYarn, colorId: row.selectedColor || null, amount: row.amount
        })) } : { partnerInvoiceNumber: number.trim(), partnerInvoiceDate: date, rowVersion: invoice.header.rowVersion,
          originalCny: totalAmount(lines),
          lines: lines.map(row => ({ invoiceLineId: row.id, amountCny: row.amount })) }
      await apiRequest(direct ? path : '/api/yarn-purchase-phase1/invoices/' + id + '/partner-invoice',
        { method: 'POST', body: JSON.stringify(request) })
      setInvoice(undefined)
      setDirty(false)
      setRevision(value => value + 1)
    } catch (reason) { setError((reason as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  function changeLine(id: string, patch: Partial<Line>) {
    setDirty(true)
    setLines(current => current.map(row => row.id === id ? { ...row, ...patch } : row))
  }
  async function reviewFreight() {
    if (!edit || !date || locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      setFreight(await apiRequest<FreightContainerQuote[]>('/api/yarn-purchase-phase1/invoices/' + id + '/freight-shares'))
    } catch (reason) { setError((reason as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  async function saveFreight(values: FreightContainerSave[], costs: FreightCostTarget[]) {
    if (!invoice || locked.current) return
    if (values.length + costs.length === 0) { setFreight(undefined); return }
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const { rowVersion } = await apiRequest<{ rowVersion: string }>(path + '/freight', {
        method: 'PUT', body: JSON.stringify({ rowVersion: invoice.header.rowVersion, date, freight: values, costs }),
      })
      setInvoice(current => current ? { ...current, header: { ...current.header, rowVersion } } : current)
    } catch (reason) { setError((reason as Error).message) }
    finally { setFreight(undefined); locked.current = false; setBusy(false) }
  }
  const title = direct ? t('فاکتور خرید غیرشراکتی', 'Non-partnership purchase invoice', '非合伙采购发票')
    : t('فاکتور خرید شراکتی', 'Partnership purchase invoice', '合伙采购发票')
  const yarn = t('کالا', 'Item', '商品')
  const color = t('رنگ', 'Color', '颜色')
  const amount = t('مبلغ ردیف', 'Line amount', '行金额')
  const columns: GridColumn<Line>[] = [
    { id: 'containerNumber', label: t('کانتینر', 'Container', '集装箱'), width: 130, type: 'text', value: row => row.containerNumber },
    { id: 'description', label: yarn, width: 235, type: 'text', value: row => row.description },
    { id: 'color', label: color, width: 140, type: 'text', value: row => row.selectedColorCode },
    { id: 'netKg', label: t('وزن خالص (kg)', 'Net weight (kg)', '净重 (kg)'), width: 130, type: 'number', value: row => row.netKg },
    { id: 'grossKg', label: t('وزن ناخالص (kg)', 'Gross weight (kg)', '毛重 (kg)'), width: 140, type: 'number', value: row => row.grossKg },
    { id: 'packages', label: t('تعداد بسته', 'Packages', '包数'), width: 110, type: 'number', value: row => row.packages },
    { id: 'cbm', label: 'CBM', width: 105, type: 'number', value: row => row.cbm },
    { id: 'amount', label: amount + ' (' + currency + ')', width: 150, type: 'number', value: row => row.amount ? Number(row.amount) : null },
    ...(edit && lines.some(row => !row.yarnId) ? [{ id: 'packing', label: t('پکینگ‌لیست', 'Packing list', '装箱单'),
      width: 140, type: 'text' as const, value: () => '' }] : []),
  ]
  return <FormDocumentDialog language={language} title={title} dirty={dirty} panelClassName="shipment-workspace" onClose={() => { if (!locked.current) onClose() }}>
    <OperationalFormFrame nativeLayout formId="direct-purchase" language={language} title={title} permissions={{ colors: false, typography: false, formSize: false, tablePresentation: true }}>
      {() => <section className="shipment-surface" dir={language === 'fa' ? 'rtl' : 'ltr'}>
        {invoice && <>
          <div className="shipment-header-fields" data-entry-grid>
            <div data-field-id="date" data-focus-order={0}><DualCalendarInput value={date} onChange={value => { setDate(value); setDirty(true) }} language={language} disabled={!edit || busy}/></div>
            <label data-field-id="supplier-number" data-focus-order={1}>{direct ? t('شماره فاکتور فروشنده', 'Supplier invoice number', '供应商发票号')
              : t('شماره فاکتور شریک', 'Partner invoice number', '合伙方发票号')}
              <input className="person-input" value={number} maxLength={120} readOnly={!edit || busy} onChange={e => { setNumber(e.target.value); setDirty(true) }}/>
            </label>
            <label data-field-id="currency" data-focus-order={2}>{t('ارز', 'Currency', '币种')}
              <select className="person-input" value={currency} disabled={!direct || !edit || busy} onChange={e => { setCurrency(e.target.value); setDirty(true) }}><option>USD</option><option>CNY</option></select>
            </label>
            <output>{invoice.header.supplier} · <bdi>{invoice.header.billOfLadingNumber} · {invoice.header.internalNumber}</bdi></output>
          </div>
          <BaseFormGridBoundary gridId="direct-purchase-lines" language={language} title={title} columns={columns} rows={lines}
            operational={{ allowColumnReordering: true, protectExportSnapshot: true }}
            columnPreferencesStorageKey={'direct-purchase:' + currentUserKey()}
            renderCell={(row, key) => {
              if (key === 'packing' && !row.yarnId) return <button type="button" disabled={busy || dirty}
                onClick={() => setPacking(row)}>{t('تفکیک اقلام', 'Split items', '拆分商品')}</button>
              if (key === 'description' && direct && edit && !row.yarnId) return <div data-entry-grid data-field-id={'yarn-' + row.id}>
                <SystemLookup field="yarns" label={yarn} value={row.selectedYarn} language={language} disabled={busy} required
                  settings={{sourceId:'yarns'}}
                  onChange={selectedYarn => changeLine(row.id, { selectedYarn, selectedColor: '', selectedColorCode: '' })}/>
              </div>
              if (key === 'color' && direct && edit && !busy && row.selectedYarn && !row.colorId) return <div data-entry-grid data-field-id={'color-' + row.id}>
                <ColorLookup line={row} language={language} label={color} onChange={patch => changeLine(row.id, patch)}/>
              </div>
              if (key === 'amount' && edit) return <div data-entry-grid data-field-id={'amount-' + row.id}>
                <GroupedNumberInput aria-label={amount} value={row.amount} min="0" step={currency === 'USD' ? '0.01' : '0.000001'}
                  disabled={busy} onValueChange={value => changeLine(row.id, { amount: value })}/>
              </div>
              const value = columns.find(column => column.id === key)?.value(row)
              return typeof value === 'number' ? <bdi>{formatter.format(value)}</bdi> : value == null ? '—' : String(value)
            }}/>
          <footer data-form-actions>
            <output>{t('جمع', 'Total', '合计')}: <bdi>{formatter.format(lines.reduce((sum, row) => sum + (Number(row.amount) || 0), 0))} {currency}</bdi></output>
            {edit && <button type="button" disabled={!date || busy} onClick={() => void reviewFreight()}>
              {t('کرایه و هزینه‌های حمل', 'Freight and shipping costs', '运费和运输费用')}</button>}
            {invoice.recorded && <span role="status">{t('ثبت قطعی شد', 'Posted', '已过账')}</span>}
            {edit && <Shortcut code="F3" runtimeAction="save" label={t('ثبت قطعی', 'Post invoice', '发票过账')} primary disabled={!ready || busy} onClick={() => void save()}/>}
          </footer>
        </>}
        {invoice && packing && <DirectPurchasePackingDetails summary={packing} rowVersion={invoice.header.rowVersion} startWithSingle={!direct}
          path={path + '/lines/' + packing.id + '/packing-details'} language={language} t={t} onClose={() => setPacking(undefined)}
          onSaved={() => { setPacking(undefined); setRevision(value => value + 1) }}/>}
        {freight && <YarnPurchaseFreightSaveDialog language={language} quotes={freight} fixedEquipment payer={direct ? 'خریدار' : 'شریک چینی'}
          supplier={invoice?.header.supplier} withTax={false} onCancel={() => { if (!locked.current) setFreight(undefined) }}
          onConfirm={(values, _, costs) => void saveFreight(values, costs)}/>}
        {error && <p role="alert">{error}</p>}
      </section>}
    </OperationalFormFrame>
  </FormDocumentDialog>
}
