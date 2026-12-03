import { useState } from 'react'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import type { Language } from '../i18n'

type Currency = 'IRR' | 'USD' | 'CNY' | 'EUR'
const scale = 1_000_000n
const percentTotal = 100n * scale
const units = (value: string) => {
  const normalized = value.trim().replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) % 16)).replace('٫', '.')
  if (!/^\d{1,14}(?:\.\d{1,6})?$/.test(normalized)) return undefined
  const [whole, fraction = ''] = normalized.split('.')
  return BigInt(whole) * scale + BigInt(fraction.padEnd(6, '0'))
}
const decimal = (value: bigint) => `${value / scale}.${(value % scale).toString().padStart(6, '0')}`.replace(/\.?0+$/, '') || '0'

export type FreightContainerQuote = {
  tariff?: { bill: string; type: string; base: string | null; extra: string | null; partial: boolean }
  containerId: string; containerNumber: string; rowVersion?: string; amount: string | null; currency: Currency | null
  totalCbm: string; totalWeight: string; shared: boolean; frozen: boolean; reconfirmationRequired: boolean
  items: { id: string; rowVersion: string; goods: string; invoiceNumber: string; cbm: string; weight: string; percent: string | null; suggestedPercent: string | null }[]
}
export type FreightContainerSave = {
  rate?: { baseUsd: string; extraUsd: string }
  containerId: string; rowVersion?: string; amount: string; currency: 'USD'
  rows: { id: string; rowVersion: string; percent?: string }[]
}
type Entry = { amount: string; manual: boolean; percentages: string[] }
export type DraftFreightEquipment = { id: string; type: string; verifiedPayloadKg: string }

const historicalCurrency = (quote: FreightContainerQuote) => quote.currency !== null && quote.currency !== 'USD'

function divide(amount: bigint, weights: readonly bigint[], ids: readonly string[]) {
  const sum = weights.reduce((total, weight) => total + weight, 0n)
  const parts = weights.map(weight => amount * weight / sum)
  const remaining = Number(amount - parts.reduce((total, part) => total + part, 0n))
  const ranking = weights.map((weight, index) => ({ index, remainder: amount * weight % sum }))
    .sort((a, b) => a.remainder === b.remainder ? ids[a.index].localeCompare(ids[b.index]) : a.remainder > b.remainder ? -1 : 1)
  for (const { index } of ranking.slice(0, remaining)) parts[index]++
  return parts
}

function review(quote: FreightContainerQuote, entry: Entry) {
  const amount = units(entry.amount)
  const weights = quote.items.map((item, index) => units(entry.manual ? entry.percentages[index] : item.cbm))
  const valid = weights.length > 0 && weights.every(value => value !== undefined && (entry.manual || value > 0n))
    && (!entry.manual || weights.reduce<bigint>((sum, value) => sum + (value ?? 0n), 0n) === percentTotal)
  const ids = quote.items.map(item => item.id)
  const computed = valid ? weights as bigint[] : undefined
  const shares = computed ? divide(percentTotal, computed, ids) : undefined
  const parts = computed && amount !== undefined ? divide(amount, computed, ids) : undefined
  const pending = !entry.amount.trim() && quote.amount === null
  const readOnly = quote.frozen || historicalCurrency(quote)
  const save: FreightContainerSave | undefined = !readOnly && !pending && parts && shares && amount !== undefined ? {
    containerId: quote.containerId, rowVersion: quote.rowVersion, amount: decimal(amount), currency: 'USD',
    rows: quote.items.map((item, index) => ({ id: item.id, rowVersion: item.rowVersion, percent: entry.manual ? decimal(shares[index]) : undefined })),
  } : undefined
  return { shares, parts, save, valid: readOnly || pending || Boolean(parts) }
}

export function YarnPurchaseFreightSaveDialog({ language, quotes, draftEquipment, fixedEquipment, onConfirm, onCancel }: {
  language: Language; quotes: readonly FreightContainerQuote[]
  draftEquipment?: readonly DraftFreightEquipment[]
  fixedEquipment?: boolean
  onConfirm: (inputs: FreightContainerSave[], equipment: DraftFreightEquipment[]) => void; onCancel: () => void
}) {
  const fa = language === 'fa'
  const [entries, setEntries] = useState<Entry[]>(() => quotes.map(quote => ({
    amount: quote.amount ?? '',
    manual: !quote.reconfirmationRequired && quote.items.length > 0 && quote.items.every(item => item.percent !== null),
    percentages: quote.items.map(item => (quote.reconfirmationRequired ? item.suggestedPercent : item.percent ?? item.suggestedPercent) ?? ''),
  })))
  const rateKey = (quote: FreightContainerQuote) => JSON.stringify([quote.tariff?.bill, quote.tariff?.type])
  const groups = new Map<string, FreightContainerQuote[]>()
  for (const quote of quotes) if (quote.tariff) {
    const key = rateKey(quote)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(quote)
  }
  const [rates, setRates] = useState(() => Object.fromEntries([...groups].map(([key, group]) => {
    const stored = group.find(quote => quote.tariff!.base !== null)?.tariff
    return [key, { base: stored?.base ?? group.find(quote => quote.amount !== null)?.amount ?? '', extra: stored?.extra ?? '' }]
  })))
  const partial = quotes.filter(quote => quote.tariff?.partial)
  const [partialConfirmed, setPartialConfirmed] = useState(false)
  const results = quotes.map((quote, index) => {
    if (!quote.tariff) return review(quote, entries[index])
    const input = rates[rateKey(quote)]
    const base = units(input.base), extra = units(input.extra || '0')
    if (base === undefined || base <= 0n || extra === undefined)
      return { valid: false, save: undefined, parts: undefined, shares: undefined }
    const amount = decimal(base + extra)
    const result = review(quote, { ...entries[index], manual: false, amount })
    if (result.save) result.save.rate = { baseUsd: decimal(base), extraUsd: decimal(extra) }
    return result
  })
  const [equipment, setEquipment] = useState(() => [...(draftEquipment ?? [])])
  const equipmentValid = equipment.every(item => !!item.type && (units(item.verifiedPayloadKg) ?? 0n) > 0n)
  const update = (index: number, patch: Partial<Entry>) => setEntries(current => current.map((entry, cursor) => cursor === index ? { ...entry, ...patch } : entry))
  return <FormDocumentDialog language={language} title={fa ? 'کرایه حمل' : 'Freight'} onClose={onCancel}>
    <form onSubmit={event => {
      event.preventDefault()
      if ((!partial.length || partialConfirmed) && equipmentValid && results.every(result => result.valid)) onConfirm(results.flatMap(result => result.save ? [result.save] : []),
        equipment.map(item => ({ ...item, verifiedPayloadKg: decimal(units(item.verifiedPayloadKg)!) })))
    }}>
      {[...groups].map(([key, group]) => {
        const tariff = group[0].tariff!
        const change = (field: 'base' | 'extra', value: string) => setRates(current => ({...current, [key]: {...current[key], [field]: value}}))
        return <fieldset key={key} disabled={group.some(quote => quote.tariff!.base !== null)}>
          <legend>{fa ? 'بارنامه' : 'Waybill'} <bdi>{tariff.bill} · {tariff.type}</bdi></legend>
          <label>{fa ? 'کرایهٔ قطعی هر وسیله (USD)' : 'Fixed freight per vehicle (USD)'} <GroupedNumberInput required value={rates[key].base} onValueChange={value => change('base', value)}/></label>
          <label>{fa ? 'هزینهٔ اضافی هر وسیله (USD)' : 'Extra per vehicle (USD)'} <GroupedNumberInput value={rates[key].extra} onValueChange={value => change('extra', value)}/></label>
        </fieldset>
      })}
      {quotes.map((quote, index) => {
        const entry = entries[index], result = results[index]
        const vehicle = equipment.find(item => item.id === quote.containerId)
        const changeVehicle = (patch: Partial<DraftFreightEquipment>) =>
          setEquipment(previous => previous.map(item => item.id === quote.containerId ? { ...item, ...patch } : item))
        return <fieldset key={quote.containerId} disabled={quote.frozen || historicalCurrency(quote)}>
          <legend><bdi>{quote.containerNumber}</bdi> · <bdi>{quote.totalWeight} kg</bdi> · <bdi>{quote.totalCbm} CBM</bdi></legend>
          {vehicle && !fixedEquipment && <>
            <label>{fa ? 'نوع وسیله' : 'Equipment type'} <select value={vehicle.type} disabled={vehicle.type === 'TRUCK'} onChange={event => changeVehicle({ type: event.target.value, verifiedPayloadKg: '' })}>
              {vehicle.type === 'TRUCK' ? <option>TRUCK</option> : <><option value=""/>{['40HQ','40GP','20GP'].map(type => <option key={type}>{type}</option>)}</>}
            </select></label>
            <label>{fa ? 'ظرفیت بار تأییدشده (kg)' : 'Verified payload (kg)'} <GroupedNumberInput value={vehicle.verifiedPayloadKg}
              onValueChange={value => changeVehicle({ verifiedPayloadKg: value })}/></label>
          </>}
          {quote.shared && <p>{fa ? 'کرایه یک‌بار برای کانتینر ثبت می‌شود و هر فاکتور سهم خودش را می‌گیرد.' : 'One charge for the container, with a separate share for each invoice.'}</p>}
          {quote.frozen && <p>{fa ? 'کرایهٔ این کانتینر در قطعی‌سازی تثبیت شده است.' : 'This container freight is frozen.'}</p>}
          {quote.reconfirmationRequired && !quote.frozen && <p>{fa ? 'ترکیب بارگیری یا مبنای تقسیم تغییر کرده است. سهم‌ها را دوباره بررسی کنید.' : 'Review the shares for the current cargo and allocation basis.'}</p>}
          {historicalCurrency(quote) && <p>{fa ? 'کرایهٔ تاریخی با ارز ثبت‌شده نمایش داده می‌شود.' : 'Historical freight is shown in its original currency.'}</p>}
          {!quote.tariff && <label>{fa ? 'مبلغ کرایه' : 'Freight amount'} <GroupedNumberInput value={entry.amount} onValueChange={amount => update(index, { amount })}/> <bdi>{quote.currency ?? 'USD'}</bdi></label>}
          {!vehicle && !quote.tariff && <label><input type="checkbox" checked={entry.manual} onChange={event => update(index, { manual: event.target.checked })}/>{fa ? 'سهم دستی' : 'Manual split'}</label>}
          <table><thead><tr>{(fa ? ['کالا', 'وزن (kg)', 'حجم (CBM)', 'سهم (%)', 'کرایه'] : ['Goods', 'Weight (kg)', 'Volume (CBM)', 'Share (%)', 'Freight']).map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{quote.items.map((item, row) => <tr key={item.id}><td>{item.goods}{quote.shared && <> · <bdi>{item.invoiceNumber}</bdi></>}</td><td>{item.weight}</td><td>{item.cbm}</td><td>{entry.manual && !quote.tariff
              ? <GroupedNumberInput aria-label={`${item.goods} %`} value={entry.percentages[row]} onValueChange={percent => update(index, { percentages: entry.percentages.map((value, cursor) => cursor === row ? percent : value) })}/>
              : result.shares ? decimal(result.shares[row]) : '—'}</td><td>{result.parts ? <bdi>{decimal(result.parts[row])}</bdi> : '—'}</td></tr>)}</tbody>
          </table>
          {!result.valid && !quote.tariff && <p role="alert">{fa ? 'مبلغ و حجم را بررسی کنید یا سهم دستی با جمع ۱۰۰ درصد وارد کنید.' : 'Check the amount and volume, or enter manual shares totaling 100%.'}</p>}
        </fieldset>
      })}
      {!quotes.length && <p>{fa ? 'هنوز کانتینری به این فاکتور تخصیص داده نشده است.' : 'No containers have been allocated to this invoice yet.'}</p>}
      {partial.length > 0 && <label><input type="checkbox" checked={partialConfirmed} onChange={event => setPartialConfirmed(event.target.checked)}/>
        {fa ? 'ثبت فاکتور را با این کانتینرهای نیمه‌پر تأیید می‌کنم' : 'Save this invoice with these partially loaded containers'} — {partial.map(q => q.containerNumber).join('، ')}
      </label>}
      <div className="form-document-settings-buttons">
        <button type="submit" disabled={!equipmentValid || results.some(result => !result.valid) || Boolean(partial.length && !partialConfirmed)}>{fa ? 'تأیید و ذخیره' : 'Confirm and save'}</button>
        <button type="button" onClick={onCancel}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}
