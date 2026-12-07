import { useMemo, useRef, useState } from 'react'
import { apiRequest } from '../api'
import { Shortcut } from '../DefinitionControls'
import type { Language } from '../i18n'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import { SystemLookup } from '../components/base-form/SystemLookup'
import { invoiceYarnCodeSource, invoiceYarnVariantSource } from '../components/base-form/invoiceYarnLookup'
import { getSystemLookupSource } from '../components/base-form/systemLookupSources'
import { advanceEntryFocus } from '../formInteraction'
import type { Translate } from './ShipmentLoadingEntry'

type Summary = { description: string; packages: number; netKg: number; grossKg: number; cbm: number }
type Detail = { key: string; lookup: string; yarnId: string; colorId: string | null; packages: string; netKg: string; grossKg: string; cbm: string }
type Quantity = 'packages' | 'netKg' | 'grossKg' | 'cbm'

function blank(): Detail {
  return { key: crypto.randomUUID(), lookup: '', yarnId: '', colorId: null, packages: '', netKg: '', grossKg: '', cbm: '' }
}

export function DirectPurchasePackingDetails({ summary, path, rowVersion, language, t, onClose, onSaved, startWithSingle }: {
  summary: Summary; path: string; rowVersion: string; language: Language; t: Translate; onClose: () => void; onSaved: () => void; startWithSingle?: boolean
}) {
  const minimumLines = startWithSingle ? 1 : 2
  const [lines, setLines] = useState(() => startWithSingle ? [{
    ...blank(), packages: String(summary.packages), netKg: String(summary.netKg), grossKg: String(summary.grossKg), cbm: String(summary.cbm),
  }] : [blank(), blank()])
  const [dirty, setDirty] = useState(false)
  const [manual, setManual] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locked = useRef(false)
  const source = useMemo(() => {
    const yarns = getSystemLookupSource('yarns')!
    return invoiceYarnCodeSource(yarns, invoiceYarnVariantSource(yarns, apiRequest), apiRequest)
  }, [])
  const title = t('تفکیک پکینگ‌لیست', 'Split packing list', '拆分装箱单')
  const itemLabel = t('کالا و رنگ', 'Item and color', '商品和颜色')
  const fields: { name: Quantity; label: string }[] = [
    { name: 'packages', label: t('تعداد بسته', 'Packages', '包数') },
    { name: 'netKg', label: t('وزن خالص (kg)', 'Net weight (kg)', '净重 (kg)') },
    { name: 'grossKg', label: t('وزن ناخالص (kg)', 'Gross weight (kg)', '毛重 (kg)') },
    ...(manual ? [{ name: 'cbm' as const, label: 'CBM' }] : []),
  ]
  const parsed = lines.map(line => ({
    yarnId: line.yarnId, colorId: line.colorId, packages: Number(line.packages), netKg: Number(line.netKg),
    grossKg: Number(line.grossKg), cbm: manual && line.cbm !== '' ? Number(line.cbm) : null,
  }))
  const sum = (field: Quantity) => parsed.reduce((total, row) => total + (row[field] ?? 0), 0)
  const equal = (field: Quantity) => Math.abs(sum(field) - summary[field]) < .0000001
  const ready = parsed.every(row => row.yarnId && Number.isInteger(row.packages) && row.packages > 0 &&
    row.netKg > 0 && row.grossKg > row.netKg && (!manual || row.cbm !== null && row.cbm >= 0)) &&
    fields.every(field => equal(field.name))
  const format = new Intl.NumberFormat(language === 'fa' ? 'fa-IR' : language, { maximumFractionDigits: 6 })

  function update(key: string, patch: Partial<Detail>) {
    setDirty(true)
    setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line))
  }
  async function save() {
    if (!ready || locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      await apiRequest(path, { method: 'POST', body: JSON.stringify({ rowVersion, lines: parsed }) })
      onSaved()
    } catch (reason) { setError((reason as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  return <FormDocumentDialog language={language} title={title} dirty={dirty} panelClassName="shipment-workspace"
    onClose={() => { if (!locked.current) onClose() }}>
    <div className="shipment-loading-entry">
      <p>{summary.description} · <bdi>{format.format(summary.cbm)} CBM</bdi></p>
      <label><input type="checkbox" checked={manual} disabled={busy}
        onChange={event => { setManual(event.target.checked); setDirty(true) }}/>
      {t('ورود حجم از پکینگ‌لیست', 'Enter packing list volume', '输入装箱单体积')}</label>
      <div className="shipment-lines" data-entry-grid>
        <table>
          <thead><tr><th scope="col">{itemLabel}</th>{fields.map(field => <th scope="col" key={field.name}>{field.label}</th>)}<th scope="col"/></tr></thead>
          <tbody>{lines.map((line, index) => <tr key={line.key}>
            <td data-field-id={line.key + '-item'} data-focus-order={index * 5}>
              <SystemLookup field="yarnVariants" label={itemLabel} value={line.lookup} language={language} disabled={busy} required sourceOverride={source}
                onSelected={() => {
                  const current = document.activeElement
                  const cell = current?.closest<HTMLElement>('[data-field-id]')
                  const grid = cell?.dataset.fieldId === line.key + '-item' ? cell.closest<HTMLElement>('[data-entry-grid]') : null
                  if (grid && current instanceof HTMLElement) advanceEntryFocus(grid, current)
                }}
                onChange={() => {}} onChoose={item => { if (item) update(line.key, {
                  lookup: item.id, yarnId: item.recordId ?? item.id, colorId: item.colorId ?? null,
                }) }}/>
            </td>
            {fields.map((field, position) => <td data-field-id={line.key + field.name} data-focus-order={index * 5 + position + 1} key={field.name}>
              <GroupedNumberInput aria-label={field.label} value={line[field.name]} disabled={busy} min="0"
                step={field.name === 'packages' ? '1' : '0.000001'}
                onValueChange={value => update(line.key, { [field.name]: value })}/>
            </td>)}
            <td><button type="button" disabled={busy || lines.length === minimumLines}
              onClick={() => { setLines(current => current.filter(row => row.key !== line.key)); setDirty(true) }}>
              {t('حذف قلم', 'Remove item', '移除商品')}</button></td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">{t('جمع اقلام / بارگیری', 'Details / loading total', '商品合计 / 装载')}</th>
            {fields.map(field => <td key={field.name}><bdi>{format.format(sum(field.name))} / {format.format(summary[field.name])}</bdi></td>)}<td/>
          </tr></tfoot>
        </table>
      </div>
      <button type="button" disabled={busy || lines.length >= 100}
        onClick={() => { setLines(current => [...current, blank()]); setDirty(true) }}>{t('افزودن قلم', 'Add item', '添加商品')}</button>
      {error && <p role="alert">{error}</p>}
      <footer className="shortcut-bar"><Shortcut code="F3" runtimeAction="save" label={t('ثبت تفکیک', 'Save packing details', '保存拆分')}
        primary disabled={busy || !ready} onClick={() => void save()}/></footer>
    </div>
  </FormDocumentDialog>
}
