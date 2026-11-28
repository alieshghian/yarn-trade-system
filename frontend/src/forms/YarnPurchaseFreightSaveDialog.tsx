import { useState } from 'react'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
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
  containerId: string; containerNumber: string; rowVersion?: string; amount: string | null; currency: Currency | null
  totalCbm: string; totalWeight: string; shared: boolean; frozen: boolean; reconfirmationRequired: boolean
  items: { id: string; rowVersion: string; goods: string; invoiceNumber: string; cbm: string; weight: string; percent: string | null; suggestedPercent: string | null }[]
}
export type FreightContainerSave = {
  containerId: string; rowVersion?: string; amount: string; currency: 'USD'
  rows: { id: string; rowVersion: string; percent?: string }[]
}
type Entry = { amount: string; manual: boolean; percentages: string[] }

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

export function YarnPurchaseFreightSaveDialog({ language, quotes, onConfirm, onCancel }: {
  language: Language; quotes: readonly FreightContainerQuote[]
  onConfirm: (inputs: FreightContainerSave[]) => void; onCancel: () => void
}) {
  const fa = language === 'fa'
  const [entries, setEntries] = useState<Entry[]>(() => quotes.map(quote => ({
    amount: quote.amount ?? '',
    manual: !quote.reconfirmationRequired && quote.items.length > 0 && quote.items.every(item => item.percent !== null),
    percentages: quote.items.map(item => (quote.reconfirmationRequired ? item.suggestedPercent : item.percent ?? item.suggestedPercent) ?? ''),
  })))
  const results = quotes.map((quote, index) => review(quote, entries[index]))
  const update = (index: number, patch: Partial<Entry>) => setEntries(current => current.map((entry, cursor) => cursor === index ? { ...entry, ...patch } : entry))
  return <FormDocumentDialog language={language} title={fa ? 'کرایه حمل کانتینرها' : 'Container freight'} onClose={onCancel}>
    <form onSubmit={event => {
      event.preventDefault()
      if (results.every(result => result.valid)) onConfirm(results.flatMap(result => result.save ? [result.save] : []))
    }}>
      {quotes.map((quote, index) => {
        const entry = entries[index], result = results[index]
        return <fieldset key={quote.containerId} disabled={quote.frozen || historicalCurrency(quote)}>
          <legend><bdi>{quote.containerNumber}</bdi> · <bdi>{quote.totalWeight} kg</bdi> · <bdi>{quote.totalCbm} CBM</bdi></legend>
          {quote.shared && <p>{fa ? 'کرایه یک‌بار برای کانتینر ثبت می‌شود و هر فاکتور سهم خودش را می‌گیرد.' : 'One charge for the container, with a separate share for each invoice.'}</p>}
          {quote.frozen && <p>{fa ? 'کرایهٔ این کانتینر در قطعی‌سازی تثبیت شده است.' : 'This container freight is frozen.'}</p>}
          {quote.reconfirmationRequired && !quote.frozen && <p>{fa ? 'ترکیب بارگیری یا مبنای تقسیم تغییر کرده است. سهم‌ها را دوباره بررسی کنید.' : 'Review the shares for the current cargo and allocation basis.'}</p>}
          {historicalCurrency(quote) && <p>{fa ? 'کرایهٔ تاریخی با ارز ثبت‌شده نمایش داده می‌شود.' : 'Historical freight is shown in its original currency.'}</p>}
          <label>{fa ? 'مبلغ کرایه' : 'Freight amount'} <input inputMode="decimal" value={entry.amount} onChange={event => update(index, { amount: event.target.value })}/> <bdi>{quote.currency ?? 'USD'}</bdi></label>
          <label><input type="checkbox" checked={entry.manual} onChange={event => update(index, { manual: event.target.checked })}/>{fa ? 'سهم دستی' : 'Manual split'}</label>
          <table><thead><tr>{(fa ? ['کالا', 'وزن (kg)', 'حجم (CBM)', 'سهم (%)', 'کرایه'] : ['Goods', 'Weight (kg)', 'Volume (CBM)', 'Share (%)', 'Freight']).map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{quote.items.map((item, row) => <tr key={item.id}><td>{item.goods}{quote.shared && <> · <bdi>{item.invoiceNumber}</bdi></>}</td><td>{item.weight}</td><td>{item.cbm}</td><td>{entry.manual
              ? <input aria-label={`${item.goods} %`} inputMode="decimal" value={entry.percentages[row]} onChange={event => update(index, { percentages: entry.percentages.map((value, cursor) => cursor === row ? event.target.value : value) })}/>
              : result.shares ? decimal(result.shares[row]) : '—'}</td><td>{result.parts ? <bdi>{decimal(result.parts[row])}</bdi> : '—'}</td></tr>)}</tbody>
          </table>
          {!result.valid && <p role="alert">{fa ? 'مبلغ و حجم را بررسی کنید یا سهم دستی با جمع ۱۰۰ درصد وارد کنید.' : 'Check the amount and volume, or enter manual shares totaling 100%.'}</p>}
        </fieldset>
      })}
      {!quotes.length && <p>{fa ? 'هنوز کانتینری به این فاکتور تخصیص داده نشده است.' : 'No containers have been allocated to this invoice yet.'}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit" disabled={results.some(result => !result.valid)}>{fa ? 'تأیید و ذخیره' : 'Confirm and save'}</button>
        <button type="button" onClick={onCancel}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}
