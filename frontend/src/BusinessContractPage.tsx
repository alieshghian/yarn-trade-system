import { GroupedNumberInput } from './components/base-form/GroupedNumberInput'
import {useFieldValidation} from './components/base-form/useFieldValidation'
import type { FieldRule } from './components/base-form/useFieldValidation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api, apiRequest, withRowVersion } from './api'
import { businessContractText, type Language } from './i18n'
import SystemDateInput, { reportInvalidDateInput } from './SystemDateInput'
import { localTodayIso } from './dateCalendar'
import PersonsPage from './PersonsPage'
import { NumberControl } from './components/base-form/NumberControl'
import './businessContractValidation.css'

type CostRow = { costType: string, party1Percent: number, party2Percent: number, affectsCapitalContribution?: boolean }
type Contract = {
  id?: string, rowVersion?: string, versionNumber: number, previousVersionId?: string, contractName: string, effectiveFrom: string,
  baseCurrency: 'USD' | 'IRR' | 'CNY' | 'EUR', businessStructure: 'SoleOwnership' | 'Partnership', partnerPersonId?: string, primaryInvestorId?: string, partnerInvestorId?: string,
  normalSaleProfitParty1Percent: number, normalSaleProfitParty2Percent: number,
  creditSaleProfitParty1Percent: number, creditSaleProfitParty2Percent: number, lossParty1Percent: number, lossParty2Percent: number,
  costResponsibilities: CostRow[], cashSalesAllowed: boolean, creditSalesAllowed: boolean,
  creditCalculationMethod?: 'MonthlyPercentage' | 'NegotiatedAmount' | 'TermWeightedDueDate', defaultCreditRatePercent?: number,
  checkCollectionGracePeriodDays?: number, responsiblePartyAfterGracePeriod?: Party, receivablesFinancingAllowed: boolean,
  financingCostResponsibleParty?: Party, financedCheckPrincipalRiskParty?: Party,
  partnerEntitlementCreatedWhen: 'OnTransactionPosting' | 'OnCashCollection' | 'OnSettlement',
  cashSaleClaimPayableWhen: 'OnSalePosting' | 'OnCashCollection', creditSaleClaimPayableWhen: 'OnCollection' | 'OnDueDate' | 'OnSettlement',
  useActualTransactionFxRate: boolean, separateFxPurchaseAndPartnerRemittance: boolean, carryPartnerOverpaymentToCurrentAccount: boolean
}
type Party = 'Party1' | 'Party2' | 'Shared'
type Investor = { id: string, investorCode: string, legalName: string, personType: string, phone?: string, address?: string, rowVersion?: string, locked?: boolean,
  personId?: string, phoneNumbers?: string[], mobile?: string, mobileNumbers?: string[], addresses?: string[] }
type Response = { contract: Contract | null, hasOperationalTransactions: boolean, state: 'Missing' | 'Editable' | 'Locked', partners: { id: string, displayName: string, locked?: boolean }[], investors: Investor[] }
type Mode = 'view' | 'create' | 'edit' | 'amend'
function identityDraft(investor?: Investor) {
  return { investorCode: investor?.investorCode ?? '', legalName: investor?.legalName ?? '', personType: investor?.personType === 'Individual' ? 'Individual' as const : 'Company' as const,
    phone: investor?.phone ?? '', phoneNumbers: investor?.phoneNumbers ?? (investor?.phone ? [investor.phone] : []),
    mobile: investor?.mobile ?? '', mobileNumbers: investor?.mobileNumbers ?? (investor?.mobile ? [investor.mobile] : []),
    address: investor?.address ?? '', addresses: investor?.addresses ?? (investor?.address ? [investor.address] : []) }
}
type IdentityDraft = ReturnType<typeof identityDraft>

const costTypes = ['GoodsPurchase', 'Insurance', 'InternationalFreight', 'Customs', 'DomesticFreight', 'Warehousing', 'Commission', 'BadDebt', 'ReturnedCheck', 'ReceivablesFinancing', 'RemittanceFee'] as const
const costLabels = {
  GoodsPurchase: 'goodsPurchase', Insurance: 'cargoInsurance', InternationalFreight: 'internationalFreight', Customs: 'customsCosts',
  DomesticFreight: 'domesticFreight', Warehousing: 'goodsWarehouseStorage', Commission: 'salesCommission', BadDebt: 'badDebt',
  ReturnedCheck: 'returnedCheck', ReceivablesFinancing: 'receivablesFinancing', RemittanceFee: 'remittanceFee'
} as const
const configurableCapitalCosts = new Set(['Warehousing', 'Commission', 'RemittanceFee'])
const legacyCostTypes: Record<string, string> = { BadDebtReturnedCheck: 'BadDebt', Clearance: 'Customs', Demurrage: 'Customs', CustomsWarehousing: 'Customs', CustomsStorage: 'Customs' }

function normalizeCostRows(rows: CostRow[] = []): CostRow[] {
  return costTypes.map(costType => {
    const existing = rows.find(row => (legacyCostTypes[row.costType] ?? row.costType) === costType)
      ?? (costType === 'ReturnedCheck' ? rows.find(row => row.costType === 'BadDebtReturnedCheck') : undefined)
    return {
      costType,
      party1Percent: existing?.party1Percent ?? 100,
      party2Percent: existing?.party2Percent ?? 0,
      affectsCapitalContribution: configurableCapitalCosts.has(costType) ? existing?.affectsCapitalContribution ?? true : true
    }
  })
}

function blankContract(): Contract {
  return {
    versionNumber: 1, contractName: '', effectiveFrom: localTodayIso(), baseCurrency: 'USD', businessStructure: 'SoleOwnership',
    normalSaleProfitParty1Percent: 100, normalSaleProfitParty2Percent: 0,
    creditSaleProfitParty1Percent: 100, creditSaleProfitParty2Percent: 0, lossParty1Percent: 100, lossParty2Percent: 0,
    costResponsibilities: normalizeCostRows(),
    cashSalesAllowed: true, creditSalesAllowed: false, receivablesFinancingAllowed: false,
    partnerEntitlementCreatedWhen: 'OnTransactionPosting', cashSaleClaimPayableWhen: 'OnCashCollection', creditSaleClaimPayableWhen: 'OnCollection',
    useActualTransactionFxRate: true, separateFxPurchaseAndPartnerRemittance: true, carryPartnerOverpaymentToCurrentAccount: true
  }
}

export default function BusinessContractPage({ language, canEdit }: { language: Language, canEdit: boolean }) {
  const t = businessContractText[language]
  const [server, setServer] = useState<Response>()
  const [draft, setDraft] = useState<Contract>(blankContract)
  const [mode, setMode] = useState<Mode>('view')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [identities, setIdentities] = useState<[IdentityDraft, IdentityDraft]>([identityDraft(), identityDraft()])
  const [editingShareholder, setEditingShareholder] = useState<0 | 1>()
  const [creatingPartner, setCreatingPartner] = useState(false)
  const [editingPartnerId, setEditingPartnerId] = useState<string>()
  const pageRef = useRef<HTMLElement>(null)
  const editable = canEdit && mode !== 'view'
  const canCreate = canEdit && mode === 'view' && server?.state === 'Missing' && !server.contract
  const sole = draft.businessStructure === 'SoleOwnership'
  const graceError = {fa:'مهلت وصول چک را به روز و به‌صورت عدد صحیح وارد کنید. اگر مهلتی ندارید، صفر بزنید.',en:'Enter the check collection period in whole days. Use zero if there is no grace period.',zh:'请输入整数天数。没有支票收款宽限期时请输入零。'}[language]
  const rateHint = {fa:'این درصد اختیاری برای فروش اعتباری است. در روش مبلغ توافقی، مبلغ با توافق هر معامله مشخص می‌شود.',en:'This is an optional percentage for credit sales. With Negotiated Amount, the parties agree the amount for each sale.',zh:'这是赊销的可选百分比。选择协商金额时，每笔交易的金额由双方商定。'}[language]
  const creditRules: Record<string, FieldRule> = draft.creditSalesAllowed ? {
    creditCalculationMethod: { required: true },
    checkCollectionGracePeriodDays: { validate: value => !value || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 2147483647 ? graceError : '' },
    responsiblePartyAfterGracePeriod: { required: true },
    defaultCreditRatePercent: { min: 0, max: 100 },
    ...(draft.receivablesFinancingAllowed ? { financingCostResponsibleParty: { required: true }, financedCheckPrincipalRiskParty: { required: true } } : {}),
  } : {}
  const {validateFields,revealFieldErrors}=useFieldValidation(pageRef,{enabled:editable && !creatingPartner && editingShareholder === undefined,entity:'investors',scrollToInvalid:true,rules:{...Object.fromEntries((sole?[0]:[0,1]).flatMap(index=>[
    [`identity${index}Code`,{required:!sole,maxLength:30,remote:true,remoteContext:()=>({currentId:(index===0?draft.primaryInvestorId:draft.partnerInvestorId)||null,reuseContractPartner:index===1})}],
    [`identity${index}Name`,{required:true,maxLength:200}]
  ])),effectiveFrom:{selector:'[data-contract-date] .system-date-segment.day'},contractName:{validate:value=>value.trim()?'':t.nameRequired},...creditRules}})

  async function load() {
    setLoading(true); setError('')
    try {
      const value = await api<Response>('/api/business-contract')
      setServer(value)
      setDraft(value.contract ? { ...value.contract, costResponsibilities: normalizeCostRows(value.contract.costResponsibilities) } : blankContract())
      setIdentities([value.contract?.primaryInvestorId, value.contract?.partnerInvestorId].map(id => {
        return identityDraft(value.investors.find(x => x.id === id))
      }) as [IdentityDraft, IdentityDraft])
      setMode('view')
    } catch { setError(t.loadFailed) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!loading && canEdit && mode !== 'view') {
      const day = pageRef.current?.querySelector<HTMLInputElement>('.system-date-segment.day')
      day?.focus(); day?.select()
    }
    else if (!loading && canCreate) pageRef.current?.focus()
  }, [loading, mode, canEdit, canCreate])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (creatingPartner || editingShareholder !== undefined || pageRef.current?.closest('[aria-hidden="true"]')) return
      if (event.key !== 'Escape') return
      if (mode !== 'view') { event.preventDefault(); cancel(); return }
      event.preventDefault()
      window.dispatchEvent(new Event('close-active-form'))
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [mode, creatingPartner, editingShareholder])

  function beginCreate() {
    if (!canCreate || saving) return
    setIdentities([identityDraft(), identityDraft()])
    setDraft(blankContract()); setMode('create'); setMessage(''); setError('')
  }

  const allocationRows = useMemo(() => [
    { label: t.normalProfit, one: 'normalSaleProfitParty1Percent', two: 'normalSaleProfitParty2Percent' },
    { label: t.creditProfit, one: 'creditSaleProfitParty1Percent', two: 'creditSaleProfitParty2Percent' },
    { label: t.lossShare, one: 'lossParty1Percent', two: 'lossParty2Percent' }
  ] as const, [t])

  function setStructure(value: Contract['businessStructure']) {
    setDraft(current => {
      const partnership = value === 'Partnership'
      const allocations = partnership
        ? { normalSaleProfitParty1Percent: 50, normalSaleProfitParty2Percent: 50, creditSaleProfitParty1Percent: 50, creditSaleProfitParty2Percent: 50, lossParty1Percent: 50, lossParty2Percent: 50 }
        : { normalSaleProfitParty1Percent: 100, normalSaleProfitParty2Percent: 0, creditSaleProfitParty1Percent: 100, creditSaleProfitParty2Percent: 0, lossParty1Percent: 100, lossParty2Percent: 0 }
      return { ...current, ...allocations, businessStructure: value, partnerPersonId: partnership ? current.partnerPersonId : undefined,
        costResponsibilities: current.costResponsibilities.map(x => partnership ? { ...x, party1Percent: 50, party2Percent: 50 } : { ...x, party1Percent: 100, party2Percent: 0 }) }
    })
  }

  function setAllocation(one: (typeof allocationRows)[number]['one'], two: (typeof allocationRows)[number]['two'], changed: 'one' | 'two', value: number) {
    const percentage = clampPercentage(value)
    setDraft(current => ({ ...current, [one]: changed === 'one' ? percentage : 100 - percentage, [two]: changed === 'two' ? percentage : 100 - percentage }))
  }

  function setCostAllocation(index: number, changed: 'one' | 'two', value: number) {
    const percentage = clampPercentage(value)
    setDraft(current => ({
      ...current,
      costResponsibilities: current.costResponsibilities.map((row, rowIndex) => rowIndex === index
        ? { ...row, party1Percent: changed === 'one' ? percentage : 100 - percentage, party2Percent: changed === 'two' ? percentage : 100 - percentage }
        : row)
    }))
  }

  function setCostCapitalContribution(index: number, value: boolean) {
    setDraft(current => ({ ...current, costResponsibilities: current.costResponsibilities.map((row, rowIndex) => rowIndex === index
      ? { ...row, affectsCapitalContribution: value } : row) }))
  }

  async function save() {
    if (!editable || saving || (mode === 'edit' && server?.state !== 'Editable')) return
    setError('')
    if (reportInvalidDateInput(pageRef.current)) return
    if(!await validateFields())return
    if (!draft.effectiveFrom) { revealFieldErrors({ effectiveFrom: t.dateRequired }); return }
    if (!sole && identities[0].investorCode.trim().toUpperCase() === identities[1].investorCode.trim().toUpperCase()) {
      revealFieldErrors({ identity1Code: t.investorCodeExists }); return
    }
    if (!sole) {
      const invalid = (one: number, two: number) => one < 0 || one > 100 || two < 0 || two > 100 || one + two !== 100
      const profit = allocationRows.find(row => invalid(draft[row.one], draft[row.two]))
      const cost = draft.costResponsibilities.find(row => invalid(row.party1Percent, row.party2Percent))
      if (profit || cost) {
        revealFieldErrors({ [profit?.one ?? 'costResponsibilities.' + cost?.costType]: t.percentageError }); return
      }
    }
    if (!draft.cashSalesAllowed && !draft.creditSalesAllowed) { revealFieldErrors({ salesAllowed: t.salesRequired }); return }
    setSaving(true); setError(''); setMessage('')
    let savingShareholder: 0 | 1 | undefined = 0
    try {
      const primaryInvestorId = await persistIdentity(0)
      savingShareholder = 1
      const partnerInvestorId = sole ? undefined : await persistIdentity(1)
      savingShareholder = undefined
      const path = mode === 'create' ? '/api/business-contract' : mode === 'amend' ? '/api/business-contract/amendments' : withRowVersion(`/api/business-contract/${draft.id}`, draft.rowVersion)
      await apiRequest(path, { method: mode === 'edit' ? 'PUT' : 'POST', body: JSON.stringify({ ...draft, primaryInvestorId, partnerInvestorId }) })
      setMessage(mode === 'create' ? t.saved : mode === 'edit' ? t.updated : t.amended)
      await load()
    } catch (e) {
      const code = e instanceof ApiError ? String(e.details?.code ?? '') : ''
      if (code === 'INVESTOR_CODE_EXISTS' && savingShareholder !== undefined
        && revealFieldErrors({ [`identity${savingShareholder}Code`]: t.investorCodeExists })) return
      if (code === 'AMENDMENT_EFFECTIVE_DATE_INVALID' && revealFieldErrors({ effectiveFrom: t.amendmentDate })) return
      if (e instanceof ApiError && e.details?.errors && typeof e.details.errors === 'object') {
        const fields: Record<string, string> = {}
        for (const [key, value] of Object.entries(e.details.errors)) {
          const field = ({ PrimaryInvestorId: sole ? 'identity0Name' : 'identity0Code', PartnerInvestorId: 'identity1Code',
            NormalSaleProfit: 'normalSaleProfitParty1Percent', CreditSaleProfit: 'creditSaleProfitParty1Percent', Loss: 'lossParty1Percent',
            ReceivablesFinancingAllowed: !draft.financingCostResponsibleParty ? 'financingCostResponsibleParty' : 'financedCheckPrincipalRiskParty' } as Record<string, string>)[key]
            ?? key.replace(/^\$\./, '').replace(/^./, letter => letter.toLowerCase())
          fields[field] = field === 'checkCollectionGracePeriodDays' ? graceError
            : key.startsWith('CostResponsibilities.') || ['NormalSaleProfit', 'CreditSaleProfit', 'Loss'].includes(key) ? t.percentageError
            : Array.isArray(value) ? String(value[0] ?? t.validation) : t.validation
        }
        if (revealFieldErrors(fields)) return
      }
      setError(code === 'INVESTOR_CODE_EXISTS' ? t.investorCodeExists : code === 'INVESTOR_IDENTITY_LOCKED' || code === 'CONTRACT_VERSION_LOCKED' ? t.lockedError : code === 'AMENDMENT_EFFECTIVE_DATE_INVALID' ? t.amendmentDate : code === 'CONTRACT_VALIDATION_FAILED' ? t.validation : t.saveFailed)
    } finally { setSaving(false) }
  }

  function cancel() { if (server?.contract) { void load(); setError('') } else if (mode === 'create') { setDraft(blankContract()); setMode('view'); setError(''); setMessage('') } }
  async function persistIdentity(index: 0 | 1) {
    const input = identities[index]
    const id = index === 0 ? draft.primaryInvestorId : draft.partnerInvestorId
    const existing = server?.investors.find(x => x.id === id)
    if (existing && JSON.stringify(identityDraft(existing)) === JSON.stringify(input)) return existing.id
    if (existing?.locked) throw new Error(t.lockedError)
    const { phoneNumbers, mobile, mobileNumbers, addresses, ...details } = input
    const body = { ...details, contacts: { phoneNumbers, mobile, mobileNumbers, addresses },
      investorCode: sole && !input.investorCode.trim() ? undefined : input.investorCode, reuseContractPartner: index === 1 && !existing }
    const investor = await apiRequest<Investor>(existing ? withRowVersion('/api/investors/' + existing.id, existing.rowVersion) : '/api/investors', { method: existing ? 'PUT' : 'POST', body: JSON.stringify(body) })
    setServer(current => current ? { ...current, investors: [...current.investors.filter(x => x.id !== investor.id), { ...existing, ...input, ...investor }] } : current)
    setDraft(current => ({ ...current, [index === 0 ? 'primaryInvestorId' : 'partnerInvestorId']: investor.id }))
    setIdentities(current => current.map((x, i) => i === index ? { ...x, investorCode: investor.investorCode } : x) as [IdentityDraft, IdentityDraft])
    return investor.id
  }

  function identityBlock(index: 0 | 1) {
    const id = index === 0 ? draft.primaryInvestorId : draft.partnerInvestorId
    const identity = identities[index]
    const locked = !editable || server?.investors.find(x => x.id === id)?.locked
    const change = (patch: Partial<IdentityDraft>) => setIdentities(current => current.map((x, i) => i === index ? { ...x, ...patch } : x) as [IdentityDraft, IdentityDraft])
    const contact = (field: 'phone' | 'mobile' | 'address', list: 'phoneNumbers' | 'mobileNumbers' | 'addresses', label: string) =>
      <Field label={label}><div data-field-id={`shareholder${index}-${field}`}><NumberControl field={field} label={label} primary={identity[field]} numbers={identity[list]}
        disabled={Boolean(locked)} fa={language === 'fa'} multiline={field === 'address'} onChange={(primary, values) => change({ [field]: primary, [list]: values })} /></div></Field>
    return <div className="contract-identity" key={index}>
      <Field label={index === 0 ? t.primaryInvestor : t.partnerInvestor}><select disabled={!editable} value={id ?? ''} onChange={e => {
        const selected = server?.investors.find(x => x.id === e.target.value)
        setDraft(x => ({ ...x, [index === 0 ? 'primaryInvestorId' : 'partnerInvestorId']: selected?.id, partnerPersonId: index === 1 ? undefined : x.partnerPersonId }))
        setIdentities(current => current.map((x, i) => i === index ? identityDraft(selected) : x) as [IdentityDraft, IdentityDraft])
      }}><option value="">{t.registerInvestor}</option>{server?.investors.filter(x => sole || x.id !== (index === 0 ? draft.partnerInvestorId : draft.primaryInvestorId)).map(x => <option key={x.id} value={x.id}>{x.investorCode} — {x.legalName}</option>)}</select></Field>
      <Field label={t.investorCode}><div className="contract-shareholder-code">
        <input data-field={`identity${index}Code`} required={!sole} disabled={locked} maxLength={30} value={identity.investorCode} onChange={e => change({ investorCode:e.target.value })}
          onKeyDown={event => { if (event.key === 'Insert' && !locked) { event.preventDefault(); setEditingShareholder(index) } }} />
        <button type="button" disabled={locked} onClick={() => setEditingShareholder(index)} aria-label={language === 'fa' ? 'پروندهٔ سهام‌دار' : 'Shareholder record'} title={language === 'fa' ? 'پروندهٔ سهام‌دار (Insert)' : 'Shareholder record (Insert)'}>…</button>
      </div></Field>
      <Field label={t.legalName}><input data-field={`identity${index}Name`} required disabled={locked} maxLength={200} value={identity.legalName} onChange={e => change({ legalName:e.target.value })} /></Field>
      <Field label={t.identityType}><select disabled={locked} value={identity.personType} onChange={e => change({ personType:e.target.value as IdentityDraft['personType'] })}><option value="Company">{t.companyIdentity}</option><option value="Individual">{t.individualIdentity}</option></select></Field>
      {contact('phone', 'phoneNumbers', t.identityPhone)}
      {contact('mobile', 'mobileNumbers', language === 'fa' ? 'موبایل' : language === 'zh' ? '手机' : 'Mobile')}
      {contact('address', 'addresses', language === 'fa' ? 'آدرس' : language === 'zh' ? '地址' : 'Address')}
    </div>
  }
  function beginAmendment() { setDraft(current => ({ ...current, id: undefined, rowVersion: undefined, previousVersionId: current.id, versionNumber: current.versionNumber + 1, effectiveFrom: localTodayIso() })); setMode('amend'); setMessage(''); setError('') }
  const stateLabel = !server?.contract ? t.missing : server.hasOperationalTransactions ? t.locked : t.editable

  if (loading) return <section className="panel contract-loading">{t.title} — {language === 'fa' ? 'در حال دریافت…' : language === 'zh' ? '加载中…' : 'Loading…'}</section>
  if (editingShareholder !== undefined) {
    const index = editingShareholder
    const identity = identities[index]
    const investor = server?.investors.find(item => item.id === (index === 0 ? draft.primaryInvestorId : draft.partnerInvestorId))
    const close = () => {
      setEditingShareholder(undefined)
      requestAnimationFrame(() => pageRef.current?.querySelector<HTMLElement>(`[data-field="identity${index}Code"]`)?.focus())
    }
    return <PersonsPage language={language} contractCreation={{ onCancel: close, onSaved: close, shareholder: {
      investorId: investor?.id, personId: investor?.personId, reuseContractPartner: index === 1,
      seed: { personCode: identity.investorCode, lastName: identity.legalName, personType: identity.personType,
        phone: identity.phone, phoneNumbers: identity.phoneNumbers, mobile: identity.mobile, mobileNumbers: identity.mobileNumbers,
        address: identity.address, addresses: identity.addresses },
      onApply: person => {
        setIdentities(current => {
          const next: [IdentityDraft, IdentityDraft] = [...current]
          next[index] = { investorCode: person.personCode, personType: person.personType,
            legalName: [person.firstName, person.lastName].filter(Boolean).join(' '),
            phone: person.phone ?? '', phoneNumbers: person.phoneNumbers ?? [], mobile: person.mobile ?? '',
            mobileNumbers: person.mobileNumbers ?? [], address: person.address ?? '', addresses: person.addresses ?? [] }
          return next
        })
        close()
      },
    } }} />
  }
  if (creatingPartner) return <PersonsPage language={language} contractCreation={{ personId: editingPartnerId, onCancel: () => setCreatingPartner(false), onSaved: person => {
    setServer(current => current ? { ...current, partners: [...current.partners.filter(x => x.id !== person.id), person] } : current)
    setDraft(current => ({ ...current, partnerPersonId: person.id }))
    setCreatingPartner(false)
  } }} />
  return <section ref={pageRef} className="business-contract-page person-editor panel" tabIndex={-1}
    onKeyDown={event => {
      if (event.key === 'Insert' && mode === 'view' && canEdit && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const action = pageRef.current?.querySelector<HTMLButtonElement>('[data-edit-action]')
        if (action) { event.preventDefault(); action.click(); return }
      }
      if (event.key !== ' ' || !canCreate || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
      if ((event.target as HTMLElement).closest('input,select,textarea,button,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"]')) return
      event.preventDefault(); event.stopPropagation()
      pageRef.current?.querySelector<HTMLButtonElement>('[data-create-action]')?.click()
    }}>
    <div className="contract-scroll-content" data-entry-grid data-entry-active={editable} data-enter-target="next">
    <header className="contract-heading"><div><h1>{t.title}</h1><p>{t.subtitle}</p></div><span className={`contract-state ${server?.state?.toLowerCase() ?? 'missing'}`}>{stateLabel}</span></header>
    {error && <div className="form-message error-message" role="alert">{error}</div>}{message && <div className="form-message success-message" role="status">{message}</div>}

    <div className="contract-sections">
      <ContractSection title={t.basic}>
        <div className="contract-fields four">
          <Field label={t.effectiveFrom} contractDate><SystemDateInput value={draft.effectiveFrom} onChange={value => setDraft(x => ({ ...x, effectiveFrom: value }))} disabled={!editable} required suggestToday advanceOnCompleteSegment language={language} calendar={language === 'fa' ? 'persian' : 'gregorian'} /></Field>
          <Field label={t.structure}><select data-field="businessStructure" disabled={!editable} value={draft.businessStructure} onChange={e => setStructure(e.target.value as Contract['businessStructure'])}><option value="SoleOwnership">{t.sole}</option><option value="Partnership">{t.partnership}</option></select></Field>
          <Field label={t.contractName}><input data-field="contractName" disabled={!editable} value={draft.contractName} onChange={e => setDraft(x => ({ ...x, contractName: e.target.value }))} /></Field>
          <Field label={t.baseCurrency}><select data-field="baseCurrency" disabled={!editable} value={draft.baseCurrency} onChange={e => setDraft(x => ({ ...x, baseCurrency: e.target.value as Contract['baseCurrency'] }))}>{['USD', 'IRR', 'CNY', 'EUR'].map(x => <option key={x}>{x}</option>)}</select></Field>
        </div>
      <div className={'contract-identities ' + (sole ? 'sole' : '')}>{identityBlock(0)}{!sole && identityBlock(1)}</div>
      {!sole && draft.partnerPersonId && server?.partners.some(person => person.id === draft.partnerPersonId) &&
        draft.partnerPersonId !== server.investors.find(item => item.id === draft.partnerInvestorId)?.personId &&
        <div className="contract-fields"><Field label={t.partnerPerson}><input readOnly value={server.partners.find(person => person.id === draft.partnerPersonId)?.displayName ?? ''} /></Field>
          <button type="button" disabled={!editable || server.partners.find(person => person.id === draft.partnerPersonId)?.locked}
            onClick={() => { setEditingPartnerId(draft.partnerPersonId); setCreatingPartner(true) }}>{t.edit} — {t.partnerPerson}</button></div>}
      <p className="contract-ownership-note">{t.ownershipByContribution}</p>
      </ContractSection>

      <div className="contract-middle-row">
        <ContractSection title={t.profitLoss}>
          <div className={`allocation-list ${sole ? 'sole' : ''}`}>
            <div className="allocation-head"><strong></strong><span>{sole ? t.party1Only : t.party1}</span>{!sole && <span>{t.party2}</span>}</div>
            {allocationRows.map(row => <div className="allocation-row" key={row.one}><strong>{row.label}</strong><PercentInput field={row.one} disabled={!editable || sole} value={draft[row.one]} onChange={value => setAllocation(row.one, row.two, 'one', value)} /><PercentInput disabled={!editable || sole} hidden={sole} value={draft[row.two]} onChange={value => setAllocation(row.one, row.two, 'two', value)} /></div>)}
          </div>
        </ContractSection>

        <ContractSection title={t.salesSettlement}>
          <div className="contract-toggle-row"><Toggle field="salesAllowed" label={t.cashAllowed} disabled={!editable} checked={draft.cashSalesAllowed} onChange={value => setDraft(x => ({ ...x, cashSalesAllowed: value }))} /><Toggle label={t.creditAllowed} disabled={!editable} checked={draft.creditSalesAllowed} onChange={value => setDraft(x => ({ ...x, creditSalesAllowed: value }))} />{draft.creditSalesAllowed && <Toggle label={t.financingAllowed} disabled={!editable} checked={draft.receivablesFinancingAllowed} onChange={value => setDraft(x => ({ ...x, receivablesFinancingAllowed: value }))} />}</div>
          {draft.creditSalesAllowed && <><div className="contract-fields four">
            <Field label={t.creditMethod}><select data-field="creditCalculationMethod" disabled={!editable} value={draft.creditCalculationMethod ?? ''} onChange={e => setDraft(x => ({ ...x, creditCalculationMethod: e.target.value as Contract['creditCalculationMethod'] }))}><option value="">{t.select}</option><option value="MonthlyPercentage">{t.monthly}</option><option value="NegotiatedAmount">{t.negotiated}</option><option value="TermWeightedDueDate">{t.weightedDue}</option></select></Field>
            <Field label={t.defaultRate}><GroupedNumberInput data-field="defaultCreditRatePercent" title={rateHint} aria-describedby="contract-credit-rate-help" disabled={!editable} min="0" max="100" step="any" value={draft.defaultCreditRatePercent ?? ''} onValueChange={value => setDraft(x => ({ ...x, defaultCreditRatePercent: numeric(value) }))} /><small id="contract-credit-rate-help" className="sr-only">{rateHint}</small></Field>
            <Field label={t.graceDays}><GroupedNumberInput data-field="checkCollectionGracePeriodDays" disabled={!editable} min="0" step="1" value={draft.checkCollectionGracePeriodDays ?? ''} onValueChange={value => setDraft(x => ({ ...x, checkCollectionGracePeriodDays: numeric(value) }))} /></Field>
            <PartySelect field="responsiblePartyAfterGracePeriod" label={t.afterGrace} value={draft.responsiblePartyAfterGracePeriod} disabled={!editable} t={t} onChange={value => setDraft(x => ({ ...x, responsiblePartyAfterGracePeriod: value }))} />
          </div>
          {draft.receivablesFinancingAllowed && <div className="contract-fields two"><PartySelect field="financingCostResponsibleParty" label={t.financingCost} value={draft.financingCostResponsibleParty} disabled={!editable} t={t} onChange={value => setDraft(x => ({ ...x, financingCostResponsibleParty: value }))} /><PartySelect field="financedCheckPrincipalRiskParty" label={t.principalRisk} value={draft.financedCheckPrincipalRiskParty} disabled={!editable} t={t} onChange={value => setDraft(x => ({ ...x, financedCheckPrincipalRiskParty: value }))} /></div>}</>}
          {!sole && draft.creditSalesAllowed && <div className="contract-fields three">
            <Field label={t.creditPayable}><select data-field="creditSaleClaimPayableWhen" disabled={!editable} value={draft.creditSaleClaimPayableWhen} onChange={e => setDraft(x => ({ ...x, creditSaleClaimPayableWhen: e.target.value as Contract['creditSaleClaimPayableWhen'] }))}><option value="OnCollection">{t.onCollection}</option><option value="OnDueDate">{t.onDueDate}</option><option value="OnSettlement">{t.onSettlement}</option></select></Field>
          </div>}<div className="contract-toggle-row triple"><Toggle label={t.actualFx} disabled={!editable} checked={draft.useActualTransactionFxRate} onChange={value => setDraft(x => ({ ...x, useActualTransactionFxRate: value }))} />{!sole && <Toggle label={t.separateEvents} disabled={!editable} checked={draft.separateFxPurchaseAndPartnerRemittance} onChange={value => setDraft(x => ({ ...x, separateFxPurchaseAndPartnerRemittance: value }))} />}{!sole && <Toggle label={t.carryOverpayment} disabled={!editable} checked={draft.carryPartnerOverpaymentToCurrentAccount} onChange={value => setDraft(x => ({ ...x, carryOverpaymentToCurrentAccount: value }))} />}</div>
        </ContractSection>
      </div>

      {!sole && <div className="partnership-settlement-row">
        <Field className="partnership-inline-field" label={t.entitlement}><select data-field="partnerEntitlementCreatedWhen" disabled={!editable} value={draft.partnerEntitlementCreatedWhen} onChange={e => setDraft(x => ({ ...x, partnerEntitlementCreatedWhen: e.target.value as Contract['partnerEntitlementCreatedWhen'] }))}><option value="OnTransactionPosting">{t.onPosting}</option><option value="OnCashCollection">{t.onCollection}</option><option value="OnSettlement">{t.onSettlement}</option></select></Field>
        <Field className="partnership-inline-field" label={t.cashPayable}><select data-field="cashSaleClaimPayableWhen" disabled={!editable} value={draft.cashSaleClaimPayableWhen} onChange={e => setDraft(x => ({ ...x, cashSaleClaimPayableWhen: e.target.value as Contract['cashSaleClaimPayableWhen'] }))}><option value="OnSalePosting">{t.onSalePosting}</option><option value="OnCashCollection">{t.onCollection}</option></select></Field>
      </div>}

      <ContractSection title={t.costs}>
        <div className={`cost-list ${sole ? 'sole' : ''}`}>{[0,1].map(column => <div key={column} className="cost-head"><strong></strong><span>{sole ? t.party1Only : t.party1}</span>{!sole && <span>{t.party2}</span>}<span className="cost-capital-heading">{t.affectsCapitalContribution}</span></div>)}
          {draft.costResponsibilities.map((row, index) => {
            if (!(row.costType in costLabels)) return null
            const label = costLabels[row.costType as keyof typeof costLabels]
            const fixedCapital = !configurableCapitalCosts.has(row.costType)
            const capitalized = fixedCapital || row.affectsCapitalContribution !== false
            return <div className="cost-row" key={row.costType}><strong>{t[label]}</strong><PercentInput field={'costResponsibilities.' + row.costType} disabled={!editable || sole} value={row.party1Percent} onChange={value => setCostAllocation(index, 'one', value)} /><PercentInput hidden={sole} disabled={!editable || sole} value={row.party2Percent} onChange={value => setCostAllocation(index, 'two', value)} /><label className="cost-capital-checkbox"><input type="checkbox" checked={capitalized} disabled={!editable || fixedCapital} onChange={event => setCostCapitalContribution(index, event.target.checked)} /><span className="sr-only">{t.affectsCapitalContribution}</span></label></div>
          })}
        </div>
      </ContractSection>

      <ContractSection title={t.contractStatus}>
        <dl className="contract-status-list"><div><dt>{t.version}</dt><dd>{draft.versionNumber || 1}</dd></div><div><dt>{t.previousVersion}</dt><dd>{draft.previousVersionId ? draft.versionNumber - 1 : '—'}</dd></div><div><dt>{t.operationalState}</dt><dd>{server?.hasOperationalTransactions ? t.operationsStarted : t.noOperations}</dd></div></dl>
      </ContractSection>
    </div>

    </div>
    <footer className="shortcut-bar">
      {canCreate && <button type="button" data-create-action="true" disabled={saving} onClick={beginCreate}><kbd>Space</kbd><span>{language === 'fa' ? 'ایجاد' : language === 'zh' ? '创建' : 'Create'}</span></button>}
      {canEdit && mode === 'create' && <><button type="button" data-save-action="true" className="primary" disabled={saving} onClick={() => void save()}><kbd>F3</kbd><span>{saving ? t.saving : t.save}</span></button><button type="button" disabled={saving} onClick={cancel}><kbd aria-hidden="true">&nbsp;</kbd><span>{t.cancel}</span></button></>}
      {canEdit && mode === 'view' && server?.state === 'Editable' && <button type="button" data-edit-action onClick={() => { setMode('edit'); setMessage('') }}><kbd>Insert</kbd><span>{t.edit}</span></button>}
      {canEdit && mode === 'view' && server?.state === 'Locked' && <button type="button" onClick={beginAmendment}><kbd aria-hidden="true">&nbsp;</kbd><span>{t.createAmendment}</span></button>}
      {mode === 'edit' && <><button type="button" data-save-action="true" className="primary" disabled={saving || !canEdit || server?.state !== 'Editable'} onClick={() => void save()}><kbd>F3</kbd><span>{saving ? t.saving : t.update}</span></button><button type="button" disabled={saving} onClick={cancel}><kbd aria-hidden="true">&nbsp;</kbd><span>{t.cancel}</span></button></>}
      {mode === 'amend' && <><button type="button" data-save-action="true" className="primary" disabled={saving || !canEdit} onClick={() => void save()}><kbd>F3</kbd><span>{saving ? t.saving : t.saveAmendment}</span></button><button type="button" disabled={saving} onClick={cancel}><kbd aria-hidden="true">&nbsp;</kbd><span>{t.cancel}</span></button></>}
    </footer>
  </section>
}

function ContractSection({ title, children }: { title: string, children: React.ReactNode }) { return <article className="panel contract-section"><h2>{title}</h2>{children}</article> }
function Field({ label, children, className = '', contractDate }: { label: string, children: React.ReactNode, className?: string, contractDate?: boolean }) { return <label className={`contract-field ${className}`} data-contract-date={contractDate}><span>{label}</span>{children}</label> }
function PercentInput({ value, onChange, disabled, hidden, field }: { field?: string, value: number, onChange: (value: number) => void, disabled?: boolean, hidden?: boolean }) {
  const [text, setText] = useState(String(value))
  const [editing, setEditing] = useState(false)

  function normalizedDigits(raw: string) {
    return raw.replace(/[۰-۹٠-٩]/g, digit => {
      const code = digit.charCodeAt(0)
      return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660))
    })
  }

  function finishEditing() {
    const raw = normalizedDigits(text).trim()
    const parsed = raw !== '' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN
    // Empty/incomplete text restores the last committed percentage, never an implicit zero.
    const normalized = Number.isFinite(parsed) ? clampPercentage(parsed) : value
    setText(String(normalized))
    setEditing(false)
    if (normalized !== value) onChange(normalized)
  }

  return hidden ? null : <label className="percent-input" dir="ltr">
    <input data-field={field} type="text" inputMode="decimal" disabled={disabled} value={editing ? text : String(value)}
      onFocus={event => { setText(String(value)); setEditing(true); event.currentTarget.select() }}
      onChange={event => {
        const raw = event.target.value
        const normalized = normalizedDigits(raw)
        setText(normalized)
        if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return
        const parsed = Number(normalized)
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) onChange(parsed)
      }}
      onBlur={finishEditing}
      onKeyDown={event => { if (event.key === 'Enter') finishEditing() }} />
    <span aria-hidden="true" style={{ top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>%</span>
  </label>
}
function Toggle({ label, checked, onChange, disabled, field }: { field?: string, label: string, checked: boolean, onChange: (value: boolean) => void, disabled?: boolean }) { return <label className="contract-toggle"><input data-field={field} type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span>{label}</span></label> }
function PartySelect({ label, value, onChange, disabled, t, field }: { field: string, label: string, value?: Party, onChange: (value: Party) => void, disabled?: boolean, t: Record<string, string> }) { return <Field label={label}><select data-field={field} disabled={disabled} value={value ?? ''} onChange={e => onChange(e.target.value as Party)}><option value="">{t.select}</option><option value="Party1">{t.party1}</option><option value="Party2">{t.party2}</option><option value="Shared">{t.shared}</option></select></Field> }
function numeric(value: string) { return value === '' ? undefined : Number(value) }
function clampPercentage(value: number) { return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0)) }
