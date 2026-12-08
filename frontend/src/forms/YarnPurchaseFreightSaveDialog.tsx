import { useLayoutEffect, useRef, useState } from 'react'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import type { Language } from '../i18n'
import './yarnPurchaseFreight.css'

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
  bill?: string; costs?: FreightCost[]; partial?: boolean
  tariff?: { bill: string; type: string; base: string | null; extra: string | null; partial: boolean }
  containerId: string; containerNumber: string; rowVersion?: string; amount: string | null; currency: Currency | null
  totalCbm: string; totalWeight: string; shared: boolean; frozen: boolean; reconfirmationRequired: boolean
  items: { id: string; rowVersion: string; goods: string; invoiceNumber: string; supplier?: string; cbm: string; weight: string
    percent: string | null; suggestedPercent: string | null; amount?: string | null; usd?: string | null }[]
}
type CostScope = 'bill' | 'container' | 'supplier'
export type FreightCost = { scope: CostScope; amount: string; currency: 'CNY' | 'USD'; withTax: boolean; payer: string
  rowVersion?: string; isLocked?: boolean; rateDate?: string; referenceRate?: string; effectiveRate?: string; amountUsd?: string }
export type FreightCostTarget = { containerId: string; costs: FreightCost[] }
export type FreightContainerSave = {
  rate?: { baseUsd: string; extraUsd: string }
  containerId: string; rowVersion?: string; amount: string; currency: 'USD'
  rows: { id: string; rowVersion: string; percent?: string }[]
}
type Entry = { amount: string; manual: boolean; percentages: string[] }
type LoadingDecision = 'keepOpen' | 'close'
export type DraftFreightEquipment = { id: string; type: string; verifiedPayloadKg: string; loadingDecision?: LoadingDecision }

const historicalCurrency = (quote: FreightContainerQuote) => quote.currency !== null && quote.currency !== 'USD'

export function needsFreightReview(quotes: readonly FreightContainerQuote[], editingCosts: boolean, existingInvoice: boolean) {
  return quotes.some(quote => quote.partial || quote.tariff?.partial ||
    (!quote.frozen && !historicalCurrency(quote) && (
      (editingCosts && Boolean(quote.bill || quote.tariff)) ||
      quote.tariff?.base === null || quote.tariff === undefined && quote.amount === null ||
      existingInvoice && (quote.amount === null || quote.reconfirmationRequired)
    )))
}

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

export function YarnPurchaseFreightSaveDialog({ language, quotes, draftEquipment, fixedEquipment, payer, supplier, withTax, onConfirm, onCancel, onDefer }: {
  language: Language; quotes: readonly FreightContainerQuote[]
  draftEquipment?: readonly DraftFreightEquipment[]
  fixedEquipment?: boolean
  payer: string; supplier?: string; withTax: boolean
  onConfirm: (inputs: FreightContainerSave[], equipment: DraftFreightEquipment[], costs: FreightCostTarget[]) => void; onCancel: () => void
  onDefer?: () => Promise<void>
}) {
  const fa = language === 'fa'
  const [deferring, setDeferring] = useState(false)
  const [draftError, setDraftError] = useState(false)
  const deferDraft = async () => {
    if (!onDefer || deferring) return
    setDeferring(true)
    setDraftError(false)
    try {
      await onDefer()
    } catch {
      setDraftError(true)
      setDeferring(false)
    }
  }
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
  const partial = quotes.filter(quote => quote.partial || quote.tariff?.partial)
  const [decisions, setDecisions] = useState<Record<string, LoadingDecision>>({})
  const [costEdits, setCostEdits] = useState<Record<string, FreightCost>>({})
  const part = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    const form = part.current
    const first = form?.querySelector<HTMLElement>('[data-freight-needed]:not(:disabled)')
      ?? form?.querySelector<HTMLElement>('[data-freight-partial]:not(:disabled)')
      ?? form?.querySelector<HTMLElement>('[data-freight-cost]:not(:disabled),button[type=submit]:not(:disabled)')
    first?.focus()
  }, [])
  const [partialConfirmed, setPartialConfirmed] = useState(false)
  const partialReady = draftEquipment
    ? partial.every(quote => Boolean(decisions[quote.containerId]))
    : partial.length === 0 || partialConfirmed
  const results = quotes.map((quote, index) => {
    if (!quote.tariff) return review(quote, entries[index])
    if (quote.frozen) return { valid: true, save: undefined, parts: undefined, shares: undefined }
    const input = rates[rateKey(quote)]
    const base = units(input.base), extra = units(input.extra || '0')
    if (base === undefined || base <= 0n || extra === undefined)
      return { valid: false, save: undefined, parts: undefined, shares: undefined }
    const amount = decimal(base + extra)
    const distribution = quote.shared ? review(quote, { amount, manual: false, percentages: [] }) : undefined
    if (draftEquipment === undefined && !quote.reconfirmationRequired && quote.amount !== null &&
      units(quote.amount) === units(amount) && quote.tariff.base !== null)
      return { valid: true, save: undefined, parts: undefined, shares: undefined }
    const valid = units(amount) !== undefined && quote.items.length > 0 && quote.items.every(item => (units(item.cbm) ?? 0n) > 0n)
    const save: FreightContainerSave | undefined = valid ? {
      containerId: quote.containerId, rowVersion: quote.rowVersion, amount, currency: 'USD',
      rows: quote.items.map(({id,rowVersion}) => ({ id, rowVersion })),
      rate: { baseUsd: decimal(base), extraUsd: decimal(extra) },
    } : undefined
    return { valid, save, parts: distribution?.parts, shares: distribution?.shares }
  })
  const [equipment, setEquipment] = useState(() => [...(draftEquipment ?? [])])
  const equipmentValid = equipment.every(item => !!item.type && (units(item.verifiedPayloadKg) ?? 0n) > 0n)
  const billOwners = new Map<string, FreightContainerQuote>()
  for (const quote of quotes) {
    const bill = quote.bill ?? quote.tariff?.bill
    if (!bill) continue
    const current = billOwners.get(bill)
    if (!current || (current.frozen || historicalCurrency(current)) && !quote.frozen && !historicalCurrency(quote))
      billOwners.set(bill, quote)
  }
  const costInputs = quotes.flatMap(quote => {
    const bill = quote.bill ?? quote.tariff?.bill
    if (!bill) return []
    const scopes: CostScope[] = billOwners.get(bill) === quote ? ['bill', 'container', 'supplier'] : ['container', 'supplier']
    return scopes.map(scope => ({
      quote, scope, bill, key: scope === 'bill' ? JSON.stringify([scope,bill]) : JSON.stringify([scope,quote.containerId]),
      initial: quote.costs?.find(cost => cost.scope === scope),
    }))
  })
  const costsValid = Object.values(costEdits).every(cost => !cost.amount || units(cost.amount) !== undefined)
  function collectCosts() {
    const targets = new Map<string, FreightCost[]>()
    for (const { key, quote, initial } of costInputs) {
      const edit = costEdits[key]
      if (!edit || !edit.amount && !initial) continue
      const cost = { ...edit, amount: decimal(units(edit.amount || '0')!), rowVersion: initial?.rowVersion }
      if (initial && cost.amount === decimal(units(initial.amount)!) && cost.currency === initial.currency &&
        cost.payer === initial.payer && cost.withTax === initial.withTax) continue
      const list = targets.get(quote.containerId) ?? []
      list.push(cost)
      targets.set(quote.containerId, list)
    }
    return [...targets].map(([containerId, costs]) => ({ containerId, costs }))
  }
  const update = (index: number, patch: Partial<Entry>) => setEntries(current => current.map((entry, cursor) => cursor === index ? { ...entry, ...patch } : entry))
  return <FormDocumentDialog language={language} title={fa ? 'کرایه حمل' : 'Freight'} onClose={() => { if (!deferring) onCancel() }} panelClassName="yarn-freight-dialog">
    <form ref={part} onSubmit={event => {
      event.preventDefault()
      if (!deferring && partialReady && equipmentValid && costsValid && results.every(result => result.valid)) onConfirm(results.flatMap(result => result.save ? [result.save] : []),
        equipment.map(item => ({ ...item, verifiedPayloadKg: decimal(units(item.verifiedPayloadKg)!), loadingDecision: decisions[item.id] })), collectCosts())
    }}>
      {[...groups].map(([key, group]) => {
        const tariff = group[0].tariff!
        const fixed = tariff.base !== null || group.every(quote => quote.frozen)
        return <fieldset key={key} className="yarn-freight-rate" disabled={fixed}>
          <legend>{fa ? 'بارنامه' : 'Waybill'} <bdi>{tariff.bill} · {tariff.type}</bdi></legend>
          <label>{fa ? 'کرایهٔ قطعی هر وسیله (USD)' : 'Fixed freight per vehicle (USD)'} <GroupedNumberInput data-freight-needed={fixed ? undefined : ''} required value={rates[key].base}
            onValueChange={base => setRates(current => ({...current, [key]: {...current[key], base}}))}/></label>
          {!fixed && rates[key].base && (units(rates[key].base) ?? 0n) <= 0n && <small role="alert">
            {fa ? 'کرایه باید مبلغ مثبت و معتبر باشد.' : 'Enter a valid positive freight rate.'}</small>}
          {tariff.extra && Number(tariff.extra) !== 0 && <span>{fa ? 'هزینهٔ ثبت‌شدهٔ قبلی' : 'Previously recorded extra'} <bdi>{tariff.extra} USD</bdi></span>}
        </fieldset>
      })}
      {quotes.some(quote => quote.tariff && !quote.frozen && quote.items.some(item => (units(item.cbm) ?? 0n) <= 0n)) &&
        <p role="alert">{fa ? 'برای تقسیم کرایه، حجم همهٔ ردیف‌های بار را تکمیل کنید.' : 'Complete the volume of every cargo row to allocate freight.'}</p>}
      {quotes.map((quote, index) => {
        const entry = entries[index], result = results[index]
        const vehicle = equipment.find(item => item.id === quote.containerId)
        const changeVehicle = (patch: Partial<DraftFreightEquipment>) =>
          setEquipment(previous => previous.map(item => item.id === quote.containerId ? { ...item, ...patch } : item))
        if (quote.tariff && (!vehicle || fixedEquipment) && !quote.shared) return null
        return <fieldset key={quote.containerId} disabled={quote.frozen || historicalCurrency(quote)}>
          <legend><bdi>{quote.containerNumber}</bdi> · <bdi>{quote.totalWeight} kg</bdi> · <bdi>{quote.totalCbm} CBM</bdi></legend>
          {vehicle && !fixedEquipment && <>
            <label>{fa ? 'نوع وسیله' : 'Equipment type'} <select value={vehicle.type} disabled={vehicle.type === 'TRUCK'} onChange={event => changeVehicle({ type: event.target.value, verifiedPayloadKg: '' })}>
              {vehicle.type === 'TRUCK' ? <option>TRUCK</option> : <><option value=""/>{['40HQ','40GP','20GP'].map(type => <option key={type}>{type}</option>)}</>}
            </select></label>
            <label>{fa ? 'ظرفیت بار تأییدشده (kg)' : 'Verified payload (kg)'} <GroupedNumberInput value={vehicle.verifiedPayloadKg}
              onValueChange={value => changeVehicle({ verifiedPayloadKg: value })}/></label>
          </>}
          {!quote.tariff && <label>{fa ? 'مبلغ کرایه' : 'Freight amount'} <GroupedNumberInput data-freight-needed="" value={entry.amount} onValueChange={amount => update(index, { amount })}/> <bdi>{quote.currency ?? 'USD'}</bdi></label>}
          {!vehicle && !quote.tariff && <label><input type="checkbox" checked={entry.manual} onChange={event => update(index, { manual: event.target.checked })}/>{fa ? 'سهم دستی' : 'Manual split'}</label>}
          {(quote.shared || !quote.tariff && entry.manual) && <table><thead><tr>{(fa ? ['کالا', 'وزن (kg)', 'حجم (CBM)', 'سهم (%)', 'کرایه'] : ['Goods', 'Weight (kg)', 'Volume (CBM)', 'Share (%)', 'Freight']).map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{quote.items.map((item, row) => <tr key={item.id}><td>{item.goods}{quote.shared && <> · {item.supplier} <bdi>{item.invoiceNumber}</bdi></>}</td><td>{item.weight}</td><td>{item.cbm}</td><td>{entry.manual && !quote.tariff
              ? <GroupedNumberInput aria-label={`${item.goods} %`} value={entry.percentages[row]} onValueChange={percent => update(index, { percentages: entry.percentages.map((value, cursor) => cursor === row ? percent : value) })}/>
              : !quote.frozen && result.shares ? decimal(result.shares[row]) : item.percent ?? item.suggestedPercent ?? '—'}</td>
              <td><bdi>{!quote.frozen && result.parts ? decimal(result.parts[row]) : item.amount ?? '—'}</bdi></td></tr>)}</tbody>
          </table>}
          {!result.valid && !quote.tariff && <p role="alert">{fa ? 'مبلغ و حجم را بررسی کنید یا سهم دستی با جمع ۱۰۰ درصد وارد کنید.' : 'Check the amount and volume, or enter manual shares totaling 100%.'}</p>}
        </fieldset>
      })}
      {costInputs.length > 0 && <div className="yarn-freight-costs">
        {costInputs.map(({quote,scope,bill,key,initial}) => {
          const value = costEdits[key] ?? initial ?? { scope, amount: '', currency: 'USD', withTax: false, payer } as FreightCost
          const disabled = Boolean(initial?.isLocked || quote.frozen || historicalCurrency(quote))
          const change = (patch: Partial<FreightCost>) => setCostEdits(current => ({ ...current, [key]: { ...value, ...patch } }))
          const title = scope === 'bill' ? (fa ? 'هزینهٔ مشترک بارنامه' : 'Waybill expense') :
            scope === 'container' ? (fa ? 'FOB کانتینر / تراک' : 'Equipment FOB') : (fa ? 'FOB تأمین‌کننده' : 'Supplier FOB')
          return <fieldset disabled={disabled} key={key}>
            <legend>{title} <bdi>{scope === 'bill' ? bill : quote.containerNumber}</bdi>{scope === 'supplier' && supplier && <> · {supplier}</>}</legend>
            <div className="yarn-freight-fields">
              <label>{fa ? 'مبلغ' : 'Amount'}<GroupedNumberInput data-freight-cost="" value={value.amount} aria-label={title} min="0"
                onValueChange={amount => change({ amount })}/></label>
              <label>{fa ? 'ارز' : 'Currency'}<select value={value.currency} onChange={event => {
                const currency = event.target.value as FreightCost['currency']
                change({ currency, withTax: currency === 'CNY' && withTax })
              }}><option>USD</option><option>CNY</option></select></label>
              <label>{fa ? 'متعهد پرداخت' : 'Payer'}<select value={value.payer} onChange={event => change({ payer: event.target.value })}>
                <option value="شریک چینی">{fa ? 'شریک چینی' : 'Chinese partner'}</option>
                <option value="خریدار">{fa ? 'خریدار' : 'Buyer'}</option>
              </select></label>
              {value.currency === 'CNY' && <label className="yarn-freight-tax"><input type="checkbox" checked={value.withTax}
                onChange={event => change({ withTax: event.target.checked })}/>{fa ? 'با مالیات' : 'With tax'}</label>}
            </div>
            {initial?.effectiveRate && <small>{fa ? 'نرخ ثبت‌شده' : 'Recorded rate'} <bdi>{initial.effectiveRate} CNY/USD · {initial.rateDate}</bdi></small>}
          </fieldset>
        })}
      </div>}
      {!costsValid && <p role="alert">{fa ? 'مبلغ هزینه باید حداکثر ۱۴ رقم صحیح و ۶ رقم اعشار داشته باشد.' : 'Use up to 14 whole digits and 6 decimal digits for the cost.'}</p>}
      {draftEquipment ? partial.map(quote => <fieldset key={quote.containerId}>
        <legend>{fa ? 'کانتینر نیمه‌پر' : 'Partially loaded container'} <bdi>{quote.containerNumber}</bdi></legend>
        <label><input type="radio" name={'loading-' + quote.containerId} data-freight-partial="keepOpen"
          checked={decisions[quote.containerId] === 'keepOpen'} onChange={() => setDecisions(current => ({...current, [quote.containerId]:'keepOpen'}))}/>
          {fa ? 'باز برای تکمیل با فاکتور دیگر' : 'Keep open for another invoice'}
        </label>
        <label><input type="radio" name={'loading-' + quote.containerId} data-freight-partial="close"
          checked={decisions[quote.containerId] === 'close'} onChange={() => setDecisions(current => ({...current, [quote.containerId]:'close'}))}/>
          {fa ? 'بستن با ظرفیت خالی' : 'Close with unused capacity'}
        </label>
      </fieldset>) : partial.length > 0 && <label><input data-freight-partial="" type="checkbox" checked={partialConfirmed} onChange={event => setPartialConfirmed(event.target.checked)}/>
        {fa ? 'ثبت فاکتور را با این کانتینرهای نیمه‌پر تأیید می‌کنم' : 'Save this invoice with these partially loaded containers'} — {partial.map(q => q.containerNumber).join('، ')}
      </label>}
      {draftError && <p role="alert">{fa ? 'ذخیرهٔ پیش‌نویس روی سرور انجام نشد. دوباره تلاش کنید.' : 'The draft could not be saved to the server. Try again.'}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit" disabled={deferring || !equipmentValid || !costsValid || results.some(result => !result.valid) || !partialReady}>{fa ? 'تأیید و ذخیره' : 'Confirm and save'}</button>
        {partial.length > 0 && onDefer && <button type="button" disabled={deferring} data-freight-defer onClick={deferDraft}>
          {fa ? 'ذخیرهٔ نیمه‌تمام و تکمیل بعداً' : 'Save draft and finish later'}
        </button>}
        <button type="button" disabled={deferring} onClick={onCancel}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}
