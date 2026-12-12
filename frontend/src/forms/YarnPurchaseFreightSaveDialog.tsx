import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import type { Language } from '../i18n'
import './yarnPurchaseFreight.css'

type Currency = 'IRR' | 'USD' | 'CNY' | 'EUR'
type FreightCurrency = 'USD' | 'CNY'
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
  bill?: string; equipmentType?: string; costs?: FreightCost[]; partial?: boolean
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
  containerId: string; rowVersion?: string; amount: string; currency: FreightCurrency; individual?: boolean; groupTotal?: string
  rows: { id: string; rowVersion: string; percent?: string }[]
}
type Entry = { amount: string; manual: boolean; percentages: string[] }
type EquipmentAmounts = { base: string; mode: 'total' | 'per' | 'individual'; shares: Record<string, string> }
type RateEntry = EquipmentAmounts & { extra: string; currency: FreightCurrency }
type BatchCost = EquipmentAmounts & { metadata: Omit<FreightCost, 'amount'> }
type LoadingDecision = 'keepOpen' | 'close'
export type DraftFreightEquipment = { id: string; type: string; verifiedPayloadKg: string; loadingDecision?: LoadingDecision }

const historicalCurrency = (quote: FreightContainerQuote) => quote.currency !== null && quote.currency !== 'USD' && quote.currency !== 'CNY'
const editableTariff = (quote: FreightContainerQuote) => !quote.frozen && !historicalCurrency(quote)

function splitEquipment(total: string, quotes: readonly FreightContainerQuote[]) {
  const amount=units(total)
  if (amount===undefined || !quotes.length) return {}
  const count=BigInt(quotes.length)
  return Object.fromEntries(quotes.map((quote,index)=>[
    quote.containerId, decimal(amount/count+(BigInt(index)<amount%count?1n:0n)),
  ]))
}

function editEquipmentShare(entry: EquipmentAmounts, targets: readonly FreightContainerQuote[], id: string, amount: string, minimum: bigint) {
  const shares={...entry.shares,[id]:amount}
  if (entry.mode !== 'total') return shares
  const balance=targets.filter(quote=>quote.containerId!==id).at(-1)?.containerId
  const total=units(entry.base)
  if (balance && total!==undefined) {
    const other=Object.entries(shares).filter(([key])=>key!==balance).map(([,value])=>units(value))
    if (other.every(value=>value!==undefined)) {
      const remainder=total-other.reduce((sum,value)=>sum+value!,0n)
      if (remainder>=minimum) shares[balance]=decimal(remainder)
    }
  }
  return shares
}

function equipmentShares(entry: EquipmentAmounts, targets: readonly FreightContainerQuote[]) {
  const amounts = targets.map(target => units(entry.shares[target.containerId] ?? ''))
  return { amounts, sum: amounts.reduce<bigint>((sum, amount) => sum + (amount ?? 0n), 0n) }
}

function enterEquipmentAmount(event: KeyboardEvent<HTMLInputElement>, mode: 'total' | 'per', showIndividual: () => void) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
  const input = event.currentTarget
  const group = input.closest('fieldset')
  const empty = input.value.trim() === ''
  if (mode === 'per' && !empty) return
  event.preventDefault()
  event.stopPropagation()
  if (mode === 'per') showIndividual()
  const next = mode === 'per' ? '[data-equipment-share]' : empty ? '[data-equipment-amount="per"]' : 'select'
  requestAnimationFrame(() => group?.querySelector<HTMLElement>(next)?.focus())
}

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
    containerId: quote.containerId, rowVersion: quote.rowVersion, amount: decimal(amount), currency: quote.currency==='CNY'?'CNY':'USD',
    individual:quote.currency==='CNY',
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
  const [rates, setRates] = useState<Record<string,RateEntry>>(() => Object.fromEntries([...groups].map(([key, group]) => {
    const targets=group.filter(editableTariff)
    const stored = group.find(quote => quote.tariff!.base !== null)?.tariff
    const first=targets[0] ?? group[0]
    const same=targets.every(quote=>quote.amount===first.amount && quote.currency===first.currency)
    const amounts=targets.map(quote=>units(quote.amount ?? ''))
    const existing=amounts.length>0 && amounts.every(amount=>amount!==undefined)
    const currency=first.currency==='CNY'?'CNY':'USD'
    const mode = targets.length <= 1 || same && (existing || stored) ? 'per' : 'total'
    const base = mode==='total' && existing ? decimal(amounts.reduce((sum,value)=>sum+(value??0n),0n))
      : mode==='per' ? first.amount ?? stored?.base ?? '' : ''
    const matchesRate = mode==='per' && stored && units(first.amount ?? '') === (units(stored.base ?? '') ?? 0n)+(units(stored.extra ?? '') ?? 0n)
    return [key, {base:matchesRate ? stored.base! : base,extra:matchesRate ? stored.extra ?? '' : '',
      currency,mode,shares:mode==='total' && existing
        ? Object.fromEntries(targets.map(quote=>[quote.containerId,quote.amount!])) : {}}]
  })))
  const partial = quotes.filter(quote => quote.partial || quote.tariff?.partial)
  const [decisions, setDecisions] = useState<Record<string, LoadingDecision>>({})
  const [costEdits, setCostEdits] = useState<Record<string, FreightCost>>({})
  const [batchCosts, setBatchCosts] = useState<Record<string, BatchCost>>({})
  const [showOtherCosts, setShowOtherCosts] = useState(false)
  const part = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    const form = part.current
    const first = form?.querySelector<HTMLElement>('[data-freight-needed]:not(:disabled)')
      ?? form?.querySelector<HTMLElement>('[data-freight-partial]:not(:disabled)')
      ?? form?.querySelector<HTMLElement>('fieldset [data-freight-cost]:not(:disabled),button[type=submit]:not(:disabled)')
    first?.focus()
  }, [])
  const [partialConfirmed, setPartialConfirmed] = useState(false)
  const partialReady = draftEquipment
    ? partial.every(quote => Boolean(decisions[quote.containerId]))
    : partial.length === 0 || partialConfirmed
  const results = quotes.map((quote, index) => {
    if (!quote.tariff) return review(quote, entries[index])
    if (!editableTariff(quote)) return { valid: true, save: undefined, parts: undefined, shares: undefined }
    const input = rates[rateKey(quote)]
    const base = units(input.base), extra = units(input.extra || '0')
    if (extra === undefined || input.mode !== 'individual' && (base === undefined || base <= 0n))
      return { valid: false, save: undefined, parts: undefined, shares: undefined }
    const targets=groups.get(rateKey(quote))!.filter(editableTariff)
    const { amounts, sum } = equipmentShares(input, targets)
    if (input.mode !== 'per' && (amounts.some(value => !value) || input.mode === 'total' && sum !== base))
      return {valid:false,save:undefined,parts:undefined,shares:undefined}
    const amount = input.mode==='per' ? decimal(base! + extra) : input.shares[quote.containerId]
    const distribution = quote.shared ? review(quote, { amount, manual: false, percentages: [] }) : undefined
    if (input.mode==='per' && draftEquipment === undefined && !quote.reconfirmationRequired && quote.amount !== null &&
      units(quote.amount) === units(amount) && quote.currency===input.currency)
      return { valid: true, save: undefined, parts: undefined, shares: undefined }
    const valid = units(amount) !== undefined && quote.items.length > 0 && quote.items.every(item => (units(item.cbm) ?? 0n) > 0n)
    const individual=input.mode!=='per' || input.currency==='CNY' ||
      quote.tariff.base!==null && (units(quote.tariff.base)!+(units(quote.tariff.extra ?? '')??0n)!==units(amount))
    const save: FreightContainerSave | undefined = valid ? {
      containerId: quote.containerId, rowVersion: quote.rowVersion, amount, currency: input.currency, individual,
      groupTotal:input.mode==='total'?decimal(base!):undefined,
      rows: quote.items.map(({id,rowVersion}) => ({ id, rowVersion })),
      rate: individual ? undefined : { baseUsd: decimal(base!), extraUsd: decimal(extra) },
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
  const editableCost = ({quote, initial}: (typeof costInputs)[number]) =>
    !initial?.isLocked && !quote.frozen && !historicalCurrency(quote)
  const batches = new Map<string, { bill: string; type?: string; targets: typeof costInputs }>()
  const batchKeys = new Map<string, string>()
  for (const input of costInputs) {
    if (input.scope !== 'container') continue
    const type = input.quote.equipmentType ?? input.quote.tariff?.type
    const key = JSON.stringify([input.bill, type ?? input.quote.containerId])
    const group = batches.get(key) ?? {bill: input.bill, type, targets: []}
    group.targets.push(input)
    batches.set(key, group)
    batchKeys.set(input.key, key)
  }
  const sameCost = (a: FreightCost, b?: FreightCost) => b !== undefined &&
    units(a.amount) === units(b.amount) && a.currency === b.currency && a.payer === b.payer && a.withTax === b.withTax
  const defaultCost = (scope: CostScope): FreightCost => ({scope, amount: '', currency: scope==='bill'?'USD':'CNY', withTax: scope!=='bill'&&withTax, payer})
  const amountFields = (input: EquipmentAmounts, targets: readonly FreightContainerQuote[],
    change: (patch: Partial<EquipmentAmounts>) => void, labels: { total: string; per: string }, markers: { needed?: boolean; cost?: boolean }) =>
    <>
      <label>{labels.total}
        <GroupedNumberInput data-equipment-amount="total" data-freight-needed={markers.needed ? '' : undefined}
          data-freight-cost={markers.cost ? '' : undefined} min="0" value={input.mode === 'total' ? input.base : ''}
          onValueChange={base => change({mode: 'total', base, shares: splitEquipment(base, targets)})}
          onKeyDown={event => enterEquipmentAmount(event, 'total', () => undefined)}/>
      </label>
      <label>{labels.per}
        <GroupedNumberInput data-equipment-amount="per" data-freight-cost={markers.cost ? '' : undefined}
          min="0" value={input.mode === 'per' ? input.base : ''}
          onValueChange={base => change({mode: 'per', base, shares: {}})}
          onKeyDown={event => enterEquipmentAmount(event, 'per', () => {
            if (input.mode !== 'individual') change({mode: 'individual', base: '', shares: {}})
          })}/>
      </label>
    </>
  const allocationFields = (input: EquipmentAmounts, targets: readonly FreightContainerQuote[], currency: FreightCurrency,
    change: (shares: EquipmentAmounts['shares']) => void, freight: boolean, extra = 0n) => {
    const base = units(input.base)
    const split = input.mode === 'individual' || input.mode === 'total' && Boolean(input.base)
    const { amounts, sum } = equipmentShares(input, targets)
    const invalidSplit = split && input.mode === 'total' && (sum !== base || amounts.some(amount => amount === undefined || freight && amount === 0n))
    if (!split && !(input.mode === 'per' && base !== undefined)) return null
    const total = input.mode === 'per' ? (base! + extra) * BigInt(targets.length) : sum
    return <div className="yarn-freight-split">
      {split && targets.map(quote => <label key={quote.containerId}><bdi>{quote.containerNumber}</bdi>
        <GroupedNumberInput data-equipment-share="" data-freight-vehicle-share={freight ? quote.containerNumber : undefined}
          data-fob-vehicle-share={!freight ? quote.containerNumber : undefined} min="0" value={input.shares[quote.containerId] ?? ''}
          onValueChange={amount => change(editEquipmentShare(input, targets, quote.containerId, amount, freight ? 1n : 0n))}/>
      </label>)}
      <output data-equipment-total="">{fa ? 'جمع سهم‌ها' : 'Allocated total'} <bdi>{decimal(total)} {currency}</bdi></output>
      {invalidSplit && <small role="alert">{freight
        ? (fa ? 'سهم هر وسیله باید مثبت باشد و جمع سهم‌ها با مبلغ کل برابر باشد.' : 'Enter positive shares that add up to the total.')
        : (fa ? 'جمع سهم‌های FOB باید با مبلغ کل برابر باشد.' : 'FOB shares must add up to the total.')}</small>}
      {freight && input.mode === 'individual' && Object.values(input.shares).some(Boolean) && amounts.some(amount => !amount) &&
        <small role="alert">{fa ? 'برای هر وسیله کرایهٔ مثبت و معتبر وارد کنید.' : 'Enter a valid positive freight amount for each vehicle.'}</small>}
    </div>
  }
  const costFields = (value: FreightCost, change: (patch: Partial<FreightCost>) => void, title: string, amounts?: React.ReactNode) =>
    <div className="yarn-freight-fields">
      {amounts ?? <label>{fa ? 'مبلغ' : 'Amount'}<GroupedNumberInput data-freight-cost="" value={value.amount} aria-label={title} min="0"
        onValueChange={amount => change({ amount })}/></label>}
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
  const costsValid = Object.values(costEdits).every(cost => !cost.amount || units(cost.amount) !== undefined) &&
    [...batches].every(([key, group]) => {
      const entry = batchCosts[key]
      if (!entry) return true
      if (entry.mode === 'per') return !entry.base || units(entry.base) !== undefined
      if (entry.mode === 'total' && !entry.base || entry.mode === 'individual' && !Object.values(entry.shares).some(Boolean)) return true
      const { amounts, sum } = equipmentShares(entry, group.targets.filter(editableCost).map(target => target.quote))
      return amounts.every(amount => amount !== undefined) && (entry.mode === 'individual' || sum === units(entry.base))
    })
  function batchCost(inputKey: string, containerId: string): FreightCost | undefined {
    const batch = batchCosts[batchKeys.get(inputKey) ?? '']
    if (!batch) return undefined
    const amount = batch.mode === 'per' ? batch.base : batch.shares[containerId]
    return amount ? { ...batch.metadata, amount } : undefined
  }
  function collectCosts() {
    const targets = new Map<string, FreightCost[]>()
    for (const input of costInputs) {
      if (!editableCost(input)) continue
      const { key, quote, initial } = input
      const edit = costEdits[key] ?? batchCost(key, quote.containerId)
      if (!edit || !edit.amount && !initial) continue
      const cost = { ...edit, amount: decimal(units(edit.amount || '0')!), rowVersion: initial?.rowVersion }
      if (sameCost(cost, initial)) continue
      const list = targets.get(quote.containerId) ?? []
      list.push(cost)
      targets.set(quote.containerId, list)
    }
    return [...targets].map(([containerId, costs]) => ({ containerId, costs }))
  }
  const update = (index: number, patch: Partial<Entry>) => setEntries(current => current.map((entry, cursor) => cursor === index ? { ...entry, ...patch } : entry))
  return <FormDocumentDialog language={language} title={fa ? 'کرایه حمل' : 'Freight'} onClose={() => { if (!deferring) onCancel() }} panelClassName="yarn-freight-dialog">
    <form ref={part} onKeyDown={event=>{
      const target=event.target
      if (event.defaultPrevented || event.key!=='Enter' || event.nativeEvent.isComposing || !(target instanceof HTMLElement) ||
        !target.matches('input,select')) return
      event.preventDefault()
      event.stopPropagation()
      const form=event.currentTarget
      const radio=target instanceof HTMLInputElement && target.type==='radio'
      const next=()=>{
        const controls=[...form.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),summary,button[type=submit]:not(:disabled)')]
          .filter(control=>control.getClientRects().length>0)
        controls.slice(controls.indexOf(target)+1).find(control=>!radio || !(control instanceof HTMLInputElement) || control.name!==target.name)?.focus()
      }
      if (target instanceof HTMLInputElement && (radio || target.type==='checkbox')) {
        target.click()
        requestAnimationFrame(next)
      } else next()
    }} onSubmit={event => {
      event.preventDefault()
      if (!deferring && partialReady && equipmentValid && costsValid && results.every(result => result.valid)) onConfirm(results.flatMap(result => result.save ? [result.save] : []),
        equipment.map(item => ({ ...item, verifiedPayloadKg: decimal(units(item.verifiedPayloadKg)!), loadingDecision: decisions[item.id] })), collectCosts())
    }}>
      {[...groups].map(([key, group]) => {
        const tariff = group[0].tariff!
        const input=rates[key], targets=group.filter(editableTariff)
        const fixed = !targets.length
        const needed=tariff.base===null && targets.some(quote=>quote.amount===null)
        const change=(patch:Partial<RateEntry>)=>setRates(current=>({...current,[key]:{...current[key],...patch}}))
        const multiple = targets.length > 1
        return <fieldset key={key} className="yarn-freight-rate" disabled={fixed}>
          <legend>{fa ? 'بارنامه' : 'Waybill'} <bdi>{tariff.bill} · {tariff.type}</bdi></legend>
          <div className="yarn-freight-rate-fields">
            {multiple ? amountFields(input, targets, patch => change({...patch, extra: ''}), {
              total: fa ? 'مجموع کرایه' : 'Total freight',
              per: fa ? 'کرایهٔ یکسان هر وسیله' : 'Same freight per vehicle',
            }, {needed}) : <label>{fa?'کرایهٔ قطعی هر وسیله':'Fixed freight per vehicle'}
              <GroupedNumberInput data-freight-needed={!fixed && needed ? '' : undefined} required value={input.base}
                onValueChange={base=>change({base})}/></label>}
            <label>{fa?'ارز':'Currency'}<select data-freight-currency value={input.currency}
              onChange={event=>change({currency:event.target.value as FreightCurrency,extra:event.target.value==='USD'?input.extra:''})}>
              <option value="USD">USD</option><option value="CNY">CNY</option>
            </select></label>
          </div>
          {multiple && allocationFields(input, targets, input.currency, shares => change({shares}), true, units(input.extra) ?? 0n)}
          {!fixed && input.base && (units(input.base) ?? 0n) <= 0n && <small role="alert">
            {fa ? 'کرایه باید مبلغ مثبت و معتبر باشد.' : 'Enter a valid positive freight rate.'}</small>}
          {input.extra && Number(input.extra) !== 0 && <span>{fa ? 'هزینهٔ ثبت‌شدهٔ قبلی' : 'Previously recorded extra'} <bdi>{input.extra} USD</bdi></span>}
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
        {[...batches].map(([key, {bill, type, targets}]) => {
          const editable = targets.filter(editableCost)
          const editableQuotes = editable.map(target => target.quote)
          const first = (editable[0] ?? targets[0]).initial
          const uniform = first && (editable.length ? editable : targets).every(target => sameCost(first, target.initial))
          const { amount, ...metadata } = uniform ? first : defaultCost('container')
          const multiple = editable.length > 1
          const input: BatchCost = batchCosts[key] ?? { base: amount, metadata, mode: !amount && multiple ? 'total' : 'per', shares: {} }
          const change = (patch: Partial<BatchCost>) => {
            setBatchCosts(current => ({ ...current, [key]: {...input, ...patch} }))
            setCostEdits(current => Object.fromEntries(Object.entries(current).filter(([id]) => batchKeys.get(id) !== key)))
          }
          const truck = type === 'TRUCK'
          const title = truck ? (fa ? 'FOB هر تراک' : 'FOB per truck') : (fa ? 'FOB هر کانتینر' : 'FOB per container')
          return <fieldset key={key} className={multiple ? 'yarn-freight-batch' : undefined}
            data-freight-cost-scope="container" data-equipment-type={type} disabled={!editable.length}>
            <legend>{multiple ? 'FOB' : title} · <bdi>{type ? bill + ' / ' + type : targets[0].quote.containerNumber}</bdi> · {targets.length}</legend>
            {costFields({ ...input.metadata, amount: input.base }, patch => {
              const { amount, ...metadata } = patch
              change({ metadata: {...input.metadata, ...metadata}, ...(amount === undefined ? {} : {base: amount}) })
            }, title, multiple ? amountFields(input, editableQuotes, change, {
              total: fa ? 'مجموع FOB' : 'Total FOB', per: truck ? (fa ? 'FOB یکسان هر تراک' : 'Same FOB per truck')
                : (fa ? 'FOB یکسان هر کانتینر' : 'Same FOB per container'),
            }, {cost: true}) : undefined)}
            {multiple && allocationFields(input, editableQuotes, input.metadata.currency, shares => change({shares}), false)}
            {editable.length && editable.length !== targets.length ? <small>{fa ? 'تعداد قابل ویرایش' : 'Editable'} · {editable.length}</small> : null}
            {!uniform && targets.some(target => target.initial) && <small>{fa
              ? 'مبالغ قبلی متفاوت‌اند. با ورود مبلغ، همان مبلغ برای همهٔ کانتینرهای قابل ویرایش این گروه ثبت می‌شود.'
              : 'Existing costs differ. Enter an amount to update all editable vehicles in this group.'}</small>}
          </fieldset>
        })}
        <details onToggle={event => setShowOtherCosts(event.currentTarget.open)}>
          <summary>{fa ? 'سایر هزینه‌ها و جزئیات ثبت‌شده' : 'Other costs and recorded details'}</summary>
          {showOtherCosts && costInputs.filter(input => input.scope !== 'container' || input.initial).map(({quote,scope,bill,key,initial}) => {
          const value = costEdits[key] ?? batchCost(key, quote.containerId) ?? initial ?? defaultCost(scope)
          const disabled = !editableCost({quote, key, scope, bill, initial})
          const change = (patch: Partial<FreightCost>) => setCostEdits(current => ({ ...current, [key]: { ...value, ...patch } }))
          const truck = (quote.equipmentType ?? quote.tariff?.type) === 'TRUCK'
          const title = scope === 'bill' ? (fa ? 'هزینهٔ مشترک بارنامه' : 'Waybill expense') :
            scope === 'container' ? (truck ? (fa ? 'FOB تراک' : 'Truck FOB') : (fa ? 'FOB کانتینر' : 'Container FOB')) : (fa ? 'FOB تأمین‌کننده' : 'Supplier FOB')
          return <fieldset disabled={disabled} key={key} data-freight-cost-scope={scope} data-freight-vehicle={quote.containerNumber}>
            <legend>{title} <bdi>{scope === 'bill' ? bill : quote.containerNumber}</bdi>{scope === 'supplier' && supplier && <> · {supplier}</>}</legend>
            {costFields(value, change, title)}
            {initial?.effectiveRate && <small>{fa ? 'نرخ ثبت‌شده' : 'Recorded rate'} <bdi>{initial.effectiveRate} CNY/USD · {initial.rateDate}</bdi></small>}
          </fieldset>
          })}
        </details>
      </div>}
      {!costsValid && <p role="alert">{fa ? 'مبالغ لازم را کامل کنید. هر مبلغ حداکثر ۱۴ رقم صحیح و ۶ رقم اعشار دارد.' : 'Complete the required amounts using up to 14 whole digits and 6 decimal digits each.'}</p>}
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
