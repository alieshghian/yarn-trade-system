import { restoredPreview } from '../restoredPreview'
import { InvoiceDirectory,neighbor } from './InvoiceDirectory'
import { useEffect, useMemo, useState } from 'react'
import { apiRequest, downloadAttachment, hasPermission } from '../api'
import FormLaboratoryPage from '../FormLaboratoryPage'
import type { Language } from '../i18n'
import type { LaboratoryOperationalAdapter } from '../components/base-form/laboratoryOperationalAdapter'
import type { RecoverableForm } from '../components/base-form/formDocumentRecovery'
import type { DemoGridSettings } from '../components/base-form/LaboratoryEntryGrid'
import { packagingReferenceProfiles } from '../components/base-form/packagingVolume'
import { getSystemLookupSource, type LookupItem } from '../components/base-form/systemLookupSources'
import { SystemLookup } from '../components/base-form/SystemLookup'
import { invoiceYarnCodeSource, invoiceYarnLookupId, invoiceYarnVariantSource } from '../components/base-form/invoiceYarnLookup'
import { paymentTermsDays, paymentTermsLabel, readPurchasePaymentTerms, YarnPurchasePaymentTerms } from './YarnPurchasePaymentTerms'
import { invoicePackagingVolume, type InvoicePackagingProfile } from '../components/base-form/invoicePackaging'
import { confirmInvoicePlanningOverage, invoiceEquipmentCapacityIssue, invoiceEquipmentPayload, hasPurchaseInvoiceEntry, invoicePlanningLoad, sameTruckAndBillNumber, shipmentKey } from '../components/base-form/invoiceShipments'
import { invoiceAttachmentFiles } from '../components/base-form/InvoiceAttachments'
import type { InvoiceItem } from '../components/base-form/invoiceItemGroups'
import { YarnPurchaseFreightSaveDialog, needsFreightReview, type DraftFreightEquipment, type FreightContainerQuote, type FreightContainerSave, type FreightCost, type FreightCostTarget } from './YarnPurchaseFreightSaveDialog'
import { purchasePackageWeights, YarnPurchaseFormSettings, yarnPurchaseFormSettingsPath, type PurchaseFormSettings } from './YarnPurchaseFormSettings'
import { operationalDraftStorage, type OperationalDraft } from '../components/base-form/operationalDraftStorage'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { purchaseEntryFromNumber, purchaseEntryTitle, type PurchaseEntryKind } from './purchaseEntryKind'

type Choice = { id: string; displayName: string }
type Order = { id: string; orderNumber: string; preferredSupplierId: string }
type Contract = { id: string; effectiveFrom: string; versionNumber: number }
type Line = { yarnCode?:string;yarnName?:string;id: string; yarnItemId: string; originalDescription: string; originalSpecification?:string; netWeight: number; grossWeight: number; packageCount: number }
type Purchase = { id: string; internalNumber: string; invoiceDate: string; supplierId: string; externalInvoiceNumber?: string; paymentTerms?: string; orderNumber?: string; rowVersion: string; items: Line[] }
type Workbench = { people: { items: Choice[] }; yarns: { items: { id: string; code: string; nameFa?: string; comprehensiveName?: string }[] } }
type Choices = { workbench: Workbench; orders: Order[]; contracts: Contract[] }
type FreightRequest = { quotes: FreightContainerQuote[]; payer: string; supplier?: string; withTax: boolean; equipment?: DraftFreightEquipment[]; defer?: () => Promise<void>;
  finish: (input: FreightContainerSave[], equipment: DraftFreightEquipment[], costs: FreightCostTarget[]) => void; cancel: () => void }
type FreightPreview = { id: string; baseUsd: string | null; extraUsd: string | null; existingAmount: string | null
  currency?: FreightContainerQuote['currency']; frozen?: boolean; costs?: FreightCost[]; loadingClosed?: boolean
  cargo: { id: string; goods: string; invoiceNumber: string; cbm: string; weight: string; gross: string }[] }
type FormPageInvoice = { deferred:boolean; header: Omit<Purchase,'items'> & { payer?:string; supplierDispatchReference?:string; supplierName?:string; hasAllocations:boolean };
  items:(Line & { unitPriceCny:string | null })[] }
type Allocation = { id: string; invoiceLineId: string; packaging: string; packageCount: number; netWeightKg: number; grossWeightKg: number; commercialCbm: number; containerId: string; containerNumber: string; truckNumber?: string; transportMode?: string; containerType: string; billNumber: string; billRosterJson?: string; cbmPerTon?: number; verifiedPayloadKg?: number }
type PackingDocument = { attachmentId: string; containerId: string; category: string; originalFileName: string }
const phase = '/api/yarn-purchase-phase1'
const dispatchId = 'field.8625c812-66b0-4d45-9252-bd3f7ccab843'
const itemsKey = '__invoiceItems:demo.items'
const payerChoices = ['شریک چینی', 'خریدار']
const invoicePath = (id: string) => `${phase}/invoices/${id}`
const packaging: Record<string, string> = { SACK: 'گونی', CARTON: 'کارتن', PALLET: 'پالت', BALE: 'عدل', OTHER: 'سایر' }

async function readAllocations(id: string, signal: AbortSignal) {
  const path = `${invoicePath(id)}/allocations?pageSize=100&page=`
  const first = await apiRequest<{ items: Allocation[]; total: number; pageSize: number }>(path + '1', { signal })
  const rows = [...first.items]
  for (let page = 2; (page - 1) * first.pageSize < first.total; page++) {
    const next = await apiRequest<{ items: Allocation[] }>(path + page, { signal })
    rows.push(...next.items)
  }
  return rows
}

export async function readLatestPurchase(signal:AbortSignal){
  const page=await apiRequest<FormPageInvoice[]>(phase+'/form-page?single=true',{signal})
  const first=page[0]
  const allocations=first?.header.hasAllocations?await readAllocations(first.header.id,signal):[]
  return {page,allocations}
}

export function YarnPurchaseApprovedPage({ approved, language, userId, initialOrderId, initialInvoiceId, openingRead, onClose, onCreateModeChange, viewOnly = false, preserveApprovedCanvas = false, entryKind }: {
  entryKind?: PurchaseEntryKind
  viewOnly?: boolean; preserveApprovedCanvas?: boolean
  openingRead?:{current:Promise<Awaited<ReturnType<typeof readLatestPurchase>>|undefined>|undefined}
  approved: RecoverableForm; language: Language; userId: string; initialOrderId?: string; initialInvoiceId?: string; onClose?: () => void
  onCreateModeChange?: (creating: boolean) => void
}) {
  const directCatalog=import.meta.env.DEV && restoredPreview && !initialOrderId
  const [choices, setChoices] = useState<Choices|undefined>(()=>directCatalog?
    {workbench:{people:{items:[]},yarns:{items:[]}},orders:[],contracts:[]}:undefined)
  const [error, setError] = useState('')
  const [freight, setFreight] = useState<FreightRequest>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [purchaseSettings, setPurchaseSettings] = useState<PurchaseFormSettings>()
  useEffect(() => {
    if (!import.meta.env.DEV || !restoredPreview) return
    const request = new AbortController()
    void apiRequest<PurchaseFormSettings>(yarnPurchaseFormSettingsPath,{signal:request.signal})
      .then(settings => { if (!request.signal.aborted) setPurchaseSettings(settings) })
      .catch(reason => { if (!request.signal.aborted) setError(reason.message) })
    return () => request.abort()
  }, [])
  useEffect(() => {
    if(directCatalog)return
    const controller = new AbortController()
    const signal = controller.signal
    void Promise.all([
      apiRequest<Workbench>('/api/commerce/workbench', { signal }),
      apiRequest<{ items: Order[] }>('/api/purchase-orders?status=InCommerce&pageSize=200', { signal }),
      apiRequest<Contract[]>(`${phase}/contracts`, { signal }),
    ]).then(([workbench, orders, contracts]) => { if (!signal.aborted) setChoices({ workbench, orders: orders.items, contracts }) })
      .catch(error => { if (!signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [directCatalog])
  const adapter = useMemo<LaboratoryOperationalAdapter | undefined>(() => {
    if (!choices) return
    const { workbench, orders, contracts } = choices
    const invoicePackaging = async (id: string, signal: AbortSignal) =>
      (await apiRequest<{ definition?: { packaging: InvoicePackagingProfile[] } }>('/api/yarns/' + id, { signal })).definition?.packaging ?? []
    const attachmentRetries = new Map<string, string>()
    const savedBillUploads = new Map<string,{id:string;completed:Set<string>}>()
    const billUploadKey = (number:string)=>JSON.stringify(['yarn-purchase-bill-upload',userId,number])
    const readBillUpload = (number:string) => {
      const current=savedBillUploads.get(number)
      if (current) return current
      try {
        const saved=JSON.parse(localStorage.getItem(billUploadKey(number)) ?? 'null') as {id:string;completed:string[]}|null
        if (saved && /^[0-9a-f-]{36}$/i.test(saved.id) && Array.isArray(saved.completed))
          return {id:saved.id,completed:new Set(saved.completed)}
      } catch { /* The in-memory receipt remains available in the current form. */ }
    }
    const writeBillUpload = (number:string,receipt:{id:string;completed:Set<string>}) => {
      savedBillUploads.set(number,receipt)
      try {localStorage.setItem(billUploadKey(number),JSON.stringify({id:receipt.id,completed:[...receipt.completed]}))} catch {}
    }
    const billEntity = 'YarnPurchaseBillOfLading'
    const billId = async (number:string, signal:AbortSignal) =>
      (await apiRequest<{id:string}>(`${phase}/shipment-bill?number=${encodeURIComponent(number)}`,{signal})).id
    async function uploadBillAttachment(id:string,file:File,signal:AbortSignal) {
      const body=new FormData()
      body.set('file',file)
      body.set('entityType',billEntity)
      body.set('entityId',id)
      body.set('documentType','BillOfLading')
      await apiRequest('/api/attachments',{method:'POST',body,signal})
    }
    async function finishBillUploads(key:string,shipment:DemoGridSettings['shipment'],signal:AbortSignal) {
      const receipt=readBillUpload(key)!
      try {
        const saved=await load(receipt.id,signal)
        const stored=JSON.parse(saved.values[itemsKey]) as DemoGridSettings
        for (const roster of stored.shipment?.rosters ?? []) {
          const number=shipmentKey(roster.number)
          const files=invoiceAttachmentFiles(shipment?.billAttachments?.[number] ?? '')
          if (!files.length) continue
          const entity=await billId(number,signal)
          for (const file of files) {
            const blob=await (await fetch(file.url,{signal})).blob()
            const bytes=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
            const entry=JSON.stringify([number,file.name,...new Uint8Array(bytes)])
            if (receipt.completed.has(entry)) continue
            await uploadBillAttachment(entity,new File([blob],file.name,{type:blob.type}),signal)
            receipt.completed.add(entry)
            writeBillUpload(key,receipt)
          }
        }
        savedBillUploads.delete(key)
        try {localStorage.removeItem(billUploadKey(key))} catch {}
        return saved
      } catch (error) {
        if (signal.aborted) throw error
        throw new Error(language==='fa'
          ? 'فاکتور ثبت شد. تکمیل ارسال ضمیمه‌های بارنامه ممکن نشد. برای ادامهٔ ارسال دوباره ذخیره کنید.'
          : 'The invoice was saved. Save again to finish sending the waybill attachments.',{cause:error})
      }
    }
    const people = workbench.people.items
    const yarnSource = getSystemLookupSource('yarns')!
    const colorVariants = import.meta.env.DEV && restoredPreview
    const variantSource = colorVariants ? invoiceYarnVariantSource(yarnSource, apiRequest) : undefined
    const searchOrders = (yarnId: string, supplierId: string, q: string, page: number, signal: AbortSignal, exact = false) =>
      apiRequest<{items:LookupItem[];total:number}>(`${phase}/invoice-orders?` + new URLSearchParams({yarnId,supplierId,q,page:String(page),exact:String(exact)}),{signal})
    const yarns = new Map<string, LookupItem>(workbench.yarns.items.map(yarn => [
      yarn.id, { id: yarn.id, code: yarn.code, name: yarn.comprehensiveName || yarn.nameFa || yarn.code },
    ]))
    const invoiceProductLookup = {
      ...yarnSource,
      search: async (...args: Parameters<typeof yarnSource.search>) => {
        const page = await yarnSource.search(...args)
        for (const item of page.items) yarns.set(item.id, item)
        return page
      },
      byId: async (id: string, signal: AbortSignal) => {
        const item = yarns.get(id) ?? await yarnSource.byId(id, signal)
        yarns.set(id,item)
        return item
      },
    }
    const template = approved.form.schema.tables?.find(table => table.id === 'demo.items')?.settings?.demoEntries as DemoGridSettings
    const grid: DemoGridSettings = {
      ...template, rows: [], operational: true, transportModes: true, containers: undefined, referenceRate: undefined, vat: undefined, shipment: undefined,
      editors: { ...template.editors,
        orderReference: { type: 'select', options: orders.map(order => order.orderNumber) } },
    }
    async function load(id: string, signal: AbortSignal, page?: FormPageInvoice, openingAllocations?:Allocation[]) {
      if(colorVariants&&!page){
        const result=await apiRequest<FormPageInvoice[]>(phase+'/form-page?single=true&selectedId='+encodeURIComponent(id)+
          (entryKind?'&kind='+entryKind:''),{signal})
        if(!result[0])throw Error('فاکتور پیدا نشد.')
        page=result[0]
      }
      for(const row of page?.items??[]){
        if(row.yarnItemId&&row.yarnCode)yarns.set(row.yarnItemId,{id:row.yarnItemId,code:row.yarnCode,name:row.yarnName||row.originalDescription})
      }
      const [purchase, header, prices, allocations] = page ? [
        {...page.header,items:page.items}, page.header, page.items, openingAllocations ?? (page.header.hasAllocations ? await readAllocations(id,signal) : []),
      ] as const : await Promise.all([
        apiRequest<Purchase>('/api/purchases/' + id, { signal }),
        apiRequest<{ payer?: string; supplierDispatchReference?: string }>(`${invoicePath(id)}/header`, { signal }),
        apiRequest<{ id: string; unitPriceCny: string }[]>(`${invoicePath(id)}/approved-lines`, { signal }),
        readAllocations(id, signal),
      ])
      const priceById = new Map(prices.map(price => [price.id, price.unitPriceCny]))
      if (entryKind === 'partner')
        partnerSupplierNames.set(purchase.supplierId, page?.header.supplierName ?? partnerSupplierNames.get(purchase.supplierId) ?? '')
      const containers = new Map<string, NonNullable<DemoGridSettings['containers']>[number]>()
      const rosters = new Map<string, string[]>()
      for (const allocation of allocations) {
        const type = allocation.containerType
        const profile = packagingReferenceProfiles.find(candidate => candidate.id === (type === '40HC' ? '40HQ' : type))
        if (profile) containers.set(allocation.containerNumber, {
          number: allocation.containerNumber, type: profile.id === '40HQ' ? '40HC' : profile.id, capacity: profile.volume,
        })
        if (allocation.billRosterJson && !rosters.has(allocation.billNumber))
          rosters.set(allocation.billNumber, JSON.parse(allocation.billRosterJson) as string[])
      }
      const missingYarns = [...new Set(purchase.items.map(item => item.yarnItemId).filter(id => id && !yarns.has(id)))]
      await Promise.all(missingYarns.map(id => invoiceProductLookup.byId(id, signal).catch(() => undefined)))
      signal.throwIfAborted()
      const rows = purchase.items.map(item => ({ ...item,
        yarnCode: yarns.get(item.yarnItemId)?.code ?? '', yarn: yarns.get(item.yarnItemId)?.name ?? item.originalDescription,
        ...(colorVariants&&{yarnColorCode:item.originalSpecification??'',yarnLookupId:invoiceYarnLookupId(item.yarnItemId??'',item.originalSpecification)}),
        orderReference: purchase.orderNumber ?? '', unitPriceCNY: priceById.get(item.id) ?? '' }))
      const byLine = new Map<string, Allocation[]>()
      for (const cargo of allocations) {
        const group = byLine.get(cargo.invoiceLineId)
        if (group) group.push(cargo)
        else byLine.set(cargo.invoiceLineId, [cargo])
      }
      const loadedRows = rows.flatMap(row => {
        const cargo = byLine.get(row.id)
        if (!cargo?.length) return [row]
        const remaining = row.netWeight - cargo.reduce((sum, item) => sum + item.netWeightKg, 0)
        return [...cargo.map(item => ({ ...row, id: item.id, netWeight: item.netWeightKg, grossWeight: item.grossWeightKg,
          packageCount: item.packageCount, containerNumber: item.truckNumber ?? item.containerNumber, transportMode: item.transportMode ?? '', equipmentType: item.containerType, equipmentPayload: item.verifiedPayloadKg ?? '', billOfLading: item.billNumber,
          packaging: packaging[item.packaging] ?? item.packaging, cbm: item.commercialCbm, cbmPerTon: item.cbmPerTon ?? '' })),
        ...(remaining > 0.0000005 ? [{ ...row, netWeight: remaining,
          grossWeight: row.grossWeight - cargo.reduce((sum, item) => sum + item.grossWeightKg, 0),
          packageCount: row.packageCount - cargo.reduce((sum, item) => sum + item.packageCount, 0) }] : [])]
      })
      return { id, values: {
        __deferred: page?.deferred ? '1' : '',
        invoiceDate: purchase.invoiceDate, internalNumber: purchase.internalNumber, supplierId: purchase.supplierId,
        __supplierName: page?.header.supplierName ?? people.find(person => person.id === purchase.supplierId)?.displayName ?? '',
        externalInvoiceNumber: purchase.externalInvoiceNumber ?? '', paymentTerms: purchase.paymentTerms ?? '', payer: header.payer ?? '',
        [dispatchId]: header.supplierDispatchReference ?? '', [itemsKey]: JSON.stringify({ ...grid, rows: loadedRows, containers: [...containers.values()],
          shipment: { rosters: [...rosters].map(([number, containers]) => ({number, containers})) } }),
        __editRows: JSON.stringify({ ...grid, rows }),
        __purchaseVersion: purchase.rowVersion, __orderNumber: purchase.orderNumber ?? '', __supplierId: purchase.supplierId,
      } }
    }
    async function confirmFreight(quotes: FreightContainerQuote[], values: Readonly<Record<string,string>>, signal: AbortSignal, review: boolean,
      equipment: DraftFreightEquipment[] = [], settings?: PurchaseFormSettings, retainDraft?: () => Promise<void>) {
      if (!needsFreightReview(quotes, review, equipment.length === 0))
        return { freight: [], equipment, costs: [] }
      const withTax = quotes.some(quote => quote.bill || quote.tariff)
        && Boolean((settings ?? await apiRequest<PurchaseFormSettings>(yarnPurchaseFormSettingsPath,{signal})).fobWithTax)
      const supplier = values.__supplierName || people.find(person => person.id === values.supplierId)?.displayName
        || (await getSystemLookupSource('persons')?.byId(values.supplierId, signal).catch(() => undefined))?.name
      return new Promise<{ freight: FreightContainerSave[]; equipment: DraftFreightEquipment[]; costs: FreightCostTarget[] }>((resolve, reject) => {
        const close = () => { signal.removeEventListener('abort', cancel); setFreight(undefined) }
        const cancel = () => { close(); reject(new DOMException('Cancelled', 'AbortError')) }
        signal.throwIfAborted()
        signal.addEventListener('abort', cancel, { once: true })
        setFreight({ quotes, equipment: equipment.length ? equipment : undefined, payer: values.payer,
          supplier,
          withTax, cancel, defer: retainDraft && (async () => {
            signal.throwIfAborted()
            await retainDraft()
            if (!signal.aborted) cancel()
          }), finish: (input, confirmed, costs) => { close(); resolve({ freight: input, equipment: confirmed, costs }) } })
      })
    }
    const independent = entryKind === 'partner' || entryKind === 'free'
    const partnerSupplierNames = new Map<string, string>()
    const localDraft = colorVariants && !viewOnly ? operationalDraftStorage(userId,
      independent ? approved.form.id + ':' + entryKind : approved.form.id) : undefined
    let draftVersion: string | null = null
    let anotherKindRetained = false
    const draftPath = phase + '/entry-draft'
    const draftStorage = localDraft && hasPermission('commerce.edit') && hasPermission('purchases.edit') ? {
      ...localDraft,
      read: async () => {
        const saved = await apiRequest<{ draft: OperationalDraft; version: string } | null>(draftPath)
        const storedKind = saved && purchaseEntryFromNumber(saved.draft.values.internalNumber ?? '')
        anotherKindRetained = Boolean(saved && entryKind && entryKind !== storedKind)
        if (anotherKindRetained) return localDraft.read()
        draftVersion = saved?.version ?? null
        const draft = saved?.draft ?? await localDraft.read()
        if (draft && entryKind === 'partner') partnerSupplierNames.set(draft.values.supplierId, draft.values.__supplierName ?? '')
        return draft
      },
      retain: async (draft: OperationalDraft) => {
        const saved = await apiRequest<{ version: string }>(draftPath, {
          method: 'PUT', body: JSON.stringify({ draft, version: draftVersion }),
        })
        draftVersion = saved.version
      },
      clear: async () => {
        if (draftVersion) {
          await apiRequest(draftPath + '?' + new URLSearchParams({ version: draftVersion }), { method: 'DELETE' })
          draftVersion = null
        }
        await localDraft.clear()
      },
    } : localDraft
    return {
      approved, onClose, viewOnly, preserveApprovedCanvas,
      title: entryKind ? purchaseEntryTitle(entryKind, language) : undefined,
      hiddenFields: independent ? ['payer'] : undefined,
      invoiceCurrencyQuote: (date, id, signal) => {
        const query = new URLSearchParams({ date })
        if (id && id !== 'draft') query.set('invoiceId', id)
        return apiRequest(`${phase}/currency-quote?${query}`, { signal })
      },
      draftStorage,
      openFormSettings: colorVariants && !viewOnly && hasPermission('settings.edit') ? () => setSettingsOpen(true) : undefined,
      invoiceFreightReview: colorVariants,
      invoiceOrderSource: colorVariants ? (yarnId,supplierId) => ({
        id:'invoiceOrders', title:{fa:'سفارش خرید',en:'Purchase order',zh:'采购订单'}, viewPermission:'purchaseOrders.view',
        search: (q,page,_fields,signal) => searchOrders(yarnId,supplierId,q,page,signal),
        byId: async number => ({id:number,code:number,name:''}),
      }) : undefined,
      fieldOptions: { payer: payerChoices },
      requiredFields: independent ? ['supplierId', 'paymentTerms'] : ['supplierId', 'payer', 'paymentTerms'],
      systemDocumentNumbers: ['internalNumber'],
      fieldControls: {
        paymentTerms: props => <YarnPurchasePaymentTerms {...props} userId={userId} />,
        ...(entryKind === 'partner' ? { supplierId: ({label, value}) =>
          <input type="text" data-field="supplierId" aria-label={label} value={partnerSupplierNames.get(value) ?? ''} readOnly /> } : {}),
      },
      fieldDisplay: { paymentTerms: value => {
        const days = paymentTermsDays(value)
        return days === undefined ? value : paymentTermsLabel(days,language)
      } },
      emptyInvoiceGrid: grid,
      searchInvoiceItems:(id,query,signal)=>apiRequest(invoicePath(id)+'/items/query',{method:'POST',body:JSON.stringify(query),signal}),
      invoiceProductLookup: { source: variantSource??invoiceProductLookup, Control: SystemLookup, colorVariants,
        codeSource: variantSource ? invoiceYarnCodeSource(invoiceProductLookup,variantSource,apiRequest) : undefined,
        colorSource: colorVariants ? yarnId=>invoiceYarnVariantSource(yarnSource,apiRequest,yarnId) : undefined },
      invoicePriceSuggestion: colorVariants ? (yarnId,color,invoiceDate,signal) =>
        apiRequest(`${phase}/invoice-price-suggestion?` + new URLSearchParams({yarnId,color,invoiceDate}),{signal}) : undefined,
      findEquipment: (number, signal) => apiRequest(`${phase}/shipment-equipment?number=${encodeURIComponent(number)}`, { signal }),
      validateShipmentRoster: colorVariants ? (roster, signal) => apiRequest<void>(`${phase}/shipment-roster/check`, { method: 'POST', body: JSON.stringify(roster), signal }) : undefined,
      invoicePackaging,
      fieldLookups: { supplierId: { sourceId:'purchase-suppliers', returnMode:'selectAfterSave', selectedDisplay:'name' } },
      createDefaults: async signal => {
        if (anotherKindRetained)
          throw new Error('ابتدا پیش‌نویس ذخیره‌شده را در فرم نوع مربوط تکمیل کنید.')
        const reserved = colorVariants
          ? await apiRequest<{number:string; supplierId?: string; supplierName?: string; supplierCode?: string}>(
            `${phase}/reserve-invoice-number${entryKind ? '?kind=' + entryKind : ''}`,{method:'POST',signal})
          : { number: `PUR-${crypto.randomUUID().replaceAll('-', '').toUpperCase()}` }
        const supplierName = reserved.supplierId ? [reserved.supplierCode, reserved.supplierName].filter(Boolean).join(' · ') : ''
        if (reserved.supplierId) partnerSupplierNames.set(reserved.supplierId, supplierName)
        return { internalNumber: reserved.number, ...(reserved.supplierId ? {supplierId: reserved.supplierId, __supplierName: supplierName} : {}),
          payer: independent ? payerChoices[1] : payerChoices[0], paymentTerms: readPurchasePaymentTerms(userId).defaultValue,
          [itemsKey]: JSON.stringify(grid) }
      },
      editValues: record => ({ ...record.values, [itemsKey]: record.values.__editRows }),
      packingList: (invoiceId, containerNumber) => {
        const path = `${invoicePath(invoiceId)}/shipment-documents`
        const findContainer = async (signal: AbortSignal) => {
          const containers = [...new Set((await readAllocations(invoiceId, signal)).filter(row => row.containerNumber === containerNumber).map(row => row.containerId))]
          if (containers.length !== 1) throw new Error('کانتینر ثبت‌شده به‌صورت یکتا در این فاکتور پیدا نشد.')
          return containers[0]
        }
        return {
          list: async signal => {
            const containerId = await findContainer(signal)
            const items: PackingDocument[] = []
            for (let page = 1; ; page++) {
              const result = await apiRequest<{items:PackingDocument[];total:number;pageSize:number}>(`${path}?page=${page}&pageSize=100`, {signal})
              items.push(...result.items.filter(row => row.containerId === containerId && row.category === 'PackingList'))
              if (page * result.pageSize >= result.total) break
            }
            return items.map(item => ({id:item.attachmentId,name:item.originalFileName}))
          },
          upload: async file => {
            if (viewOnly) throw new Error("This purchase view is read-only.")
            const signal = AbortSignal.timeout(30_000)
            const containerId = await findContainer(signal)
            const key = JSON.stringify([invoiceId, containerId, file.name, file.size, file.lastModified])
            let id = attachmentRetries.get(key)
            if (!id) {
              const body = new FormData()
              body.set('file', file)
              body.set('entityType', 'PurchaseInvoice')
              body.set('entityId', invoiceId)
              body.set('documentType', 'PackingList')
              id = (await apiRequest<{id:string}>('/api/attachments', {method:'POST',body,signal})).id
              attachmentRetries.set(key,id)
            }
            await apiRequest(path, {method:'POST',body:JSON.stringify({containerId,attachmentId:id,category:'PackingList'}),signal})
            attachmentRetries.delete(key)
          },
          download: downloadAttachment,
          editable: !viewOnly,
        }
      },
      billDocuments: number => {
        const entityType = billEntity
        const readId = (signal:AbortSignal)=>billId(number,signal)
        return {
          list: async signal => {
            const entityId = await readId(signal)
            const items = await apiRequest<{id:string;originalFileName:string}[]>(`/api/attachments?entityType=${entityType}&entityId=${entityId}`, {signal})
            return items.map(item => ({id:item.id,name:item.originalFileName}))
          },
          upload: async file => {
            if (viewOnly) throw new Error("This purchase view is read-only.")
            const signal = AbortSignal.timeout(30_000)
            await uploadBillAttachment(await readId(signal),file,signal)
          },
          download: downloadAttachment,
          editable: !viewOnly && hasPermission('commerce.upload') && hasPermission('purchases.edit'),
        }
      },
      directory: colorVariants ? props=><InvoiceDirectory kind="purchase" language={language} purchaseKind={entryKind} {...props}/> : undefined,
      neighbor: colorVariants ? async(direction,anchor,signal)=>{
        const id=await neighbor('purchase',direction,anchor,signal,entryKind)
        return id?load(id,signal):null
      } : undefined,
      readDetail: colorVariants ? load : undefined,
      read: async signal => {
        if (colorVariants) {
          if(!initialInvoiceId&&openingRead?.current){
            const pending=openingRead.current
            const initial=await pending
            signal.throwIfAborted()
            if(openingRead.current===pending)openingRead.current=undefined
            if(initial)return Promise.all(initial.page.map(item=>load(item.header.id,signal,item,initial.allocations)))
          }
          const page = await apiRequest<FormPageInvoice[]>(phase+'/form-page?single=true'+(entryKind?'&kind='+entryKind:'')+
            (initialInvoiceId?'&selectedId='+encodeURIComponent(initialInvoiceId):''),{signal})
          return Promise.all(page.map((item,index)=>load(item.header.id,signal,index === 0 && item.deferred ? undefined : item)))
        }
        const list = await apiRequest<{ items: { id: string }[] }>('/api/purchases?page=1&pageSize=25', { signal })
        return Promise.all([...new Set([...(initialInvoiceId ? [initialInvoiceId] : []), ...list.items.map(item => item.id)])].map(id => load(id, signal)))
      },
      save: async ({ mode, recordId, values, retainDraft }, signal) => {
        if (viewOnly) throw new Error('This purchase view is read-only.')
        if (!payerChoices.includes(values.payer))
          throw new Error(language === 'fa' ? 'متعهد پرداخت را انتخاب کنید.' : language === 'zh' ? '请选择付款责任方。' : 'Select the party responsible for payment.')
        const paymentDays = paymentTermsDays(values.paymentTerms ?? '')
        if (paymentDays === undefined)
          throw new Error(language === 'fa' ? 'شرایط پرداخت را انتخاب کنید.' : language === 'zh' ? '请选择付款期限。' : 'Select payment terms.')
        const draftGrid = JSON.parse(values[itemsKey] ?? '{}') as DemoGridSettings
        if (mode==='create' && readBillUpload(values.internalNumber))
          return finishBillUploads(values.internalNumber,draftGrid.shipment,signal)
        const rows = (draftGrid.rows ?? []).filter(hasPurchaseInvoiceEntry)
        if (!rows.length) throw new Error('حداقل یک ردیف کالا وارد کنید.')
        const current = mode === 'edit' && recordId ? await apiRequest<Purchase>(`/api/purchases/${recordId}`, { signal }) : undefined
        const lines = await Promise.all(rows.map(async row => {
          const original = current?.items.find(item => item.id === row.id)
          const selection = String(row.yarnItemId || '')
          const yarnItemId = selection && (yarns.has(selection) || original?.yarnItemId === selection ||
            (await invoiceProductLookup.byId(selection,signal)).id === selection) ? selection : undefined
          const netWeight = String(row.netWeight ?? ''), grossWeight = String(row.grossWeight ?? '')
          if (colorVariants && !(Number(row.unitPriceCNY) > 0 && Number.isFinite(Number(row.unitPriceCNY))))
            throw new Error('قیمت واحد هر ردیف باید بیشتر از صفر باشد.')
          if (!yarnItemId || !(Number(netWeight) > 0) || !(Number(grossWeight) > Number(netWeight)))
            throw new Error('کالا و وزن خالص و ناخالص هر ردیف را بررسی کنید.')
          return { id: original?.id, yarnItemId, netWeight, grossWeight, packageCount: Number(row.packageCount ?? 0), unitPriceCny: String(row.unitPriceCNY ?? '') || undefined,
            packaging: colorVariants ? Object.keys(packaging).find(key=>packaging[key]===row.packaging) : undefined,
            yarnColorId: colorVariants && row.yarnColorId ? String(row.yarnColorId) : undefined,
            clearYarnColor: colorVariants && original?.yarnItemId !== undefined && original.yarnItemId !== yarnItemId && !row.yarnColorId ? true : undefined }
        }))
        const body = { invoiceDate: values.invoiceDate, externalInvoiceNumber: values.externalInvoiceNumber,
          paymentTerms: paymentDays, supplierDispatchReference: values[dispatchId], payer: values.payer, items: lines }
        if (mode === 'edit' && recordId) {
          if (values.__supplierId !== values.supplierId
            || rows.some(row => row.containerNumber || row.billOfLading || row.orderReference !== values.__orderNumber))
            throw new Error('تغییر تأمین‌کننده، سفارش یا تخصیص بارگیری از این مسیر ثبت نمی‌شود.')
          const quotes = await apiRequest<FreightContainerQuote[]>(`${invoicePath(recordId)}/freight-shares`, { signal })
          const { freight, costs: freightCosts } = await confirmFreight(quotes, values, signal, colorVariants, [], undefined, retainDraft)
          await apiRequest(`${invoicePath(recordId)}/approved-form`, { method: 'PUT', body: JSON.stringify({ ...body, rowVersion: values.__purchaseVersion, freight, freightCosts }), signal })
          return load(recordId, signal)
        }
        const settings = colorVariants ? await apiRequest<PurchaseFormSettings>(yarnPurchaseFormSettingsPath, { signal }) : undefined
        const requireOrder = settings?.requireOrder ?? true
        const orderNumbers = requireOrder ? [...new Set(rows.map(row => String(row.orderReference ?? '')).filter(Boolean))] : []
        const candidate = colorVariants && requireOrder && orderNumbers.length === 1
          ? (await searchOrders(lines[0].yarnItemId,values.supplierId,orderNumbers[0],1,signal,true)).items.find(item=>!item.disabled)
          : undefined
        const order = candidate?.recordId ? {id:candidate.recordId,preferredSupplierId:values.supplierId}
          : !colorVariants && orderNumbers.length === 1 ? orders.find(item => item.orderNumber === orderNumbers[0])
          : requireOrder && orderNumbers.length === 0 ? orders.find(item => item.id === initialOrderId) : undefined
        if (orderNumbers.length > 1 || (orderNumbers.length === 1 && !order))
          throw new Error('یک شمارهٔ سفارش معتبر برای همهٔ اقلام فاکتور انتخاب کنید.')
        if (requireOrder && !order) throw new Error('شمارهٔ سفارش خرید الزامی است.')
        const currentContracts=independent ? [] : directCatalog?await apiRequest<Contract[]>(phase+'/contracts',{signal}):contracts
        const contract = currentContracts.filter(contract => contract.effectiveFrom <= values.invoiceDate)
          .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.versionNumber - a.versionNumber)[0]
        if (!values.supplierId || (order && order.preferredSupplierId !== values.supplierId) || (!independent && !contract))
          throw new Error('سفارش، تأمین‌کننده و قرارداد معتبر برای تاریخ فاکتور را بررسی کنید.')
        const invoice = { ...body, internalNumber: values.internalNumber, purchaseOrderId: order?.id ?? null, supplierId: values.supplierId,
          contractId: contract?.id ?? null, kind: entryKind }
        const groups = new Map<string, { id: string; number: string; billNumber: string; transportMode: string; type: string; verifiedPayloadKg: string;
          lines: { index: number; packaging: string; packagingId: string; cbm: string }[]; planningRows: InvoiceItem[] }>()
        const definitions = new Map<string, Promise<InvoicePackagingProfile[]>>()
        const numberBills = new Map<string, string>()
        for (const [index, row] of rows.entries()) {
          const number = String(row.containerNumber ?? '').trim().toUpperCase()
          const billNumber = String(row.billOfLading ?? '').trim().toUpperCase()
          const transportMode = String(row.transportMode ?? '')
          if (!number && !billNumber && !transportMode) continue
          const reference = 'ردیف ' + (index + 1)
          if (!['SEA','ROAD','RAIL'].includes(transportMode))
            throw new Error(reference + ' — روش حمل را انتخاب کنید.')
          if (!number || !billNumber) throw new Error(reference + (transportMode === 'ROAD'
            ? ' — شمارهٔ تراک و بارنامه لازم است.' : ' — شمارهٔ کانتینر و بارنامه لازم است.'))
          if (transportMode==='ROAD' && sameTruckAndBillNumber(number,billNumber))
            throw new Error(reference + ' — شمارهٔ بارنامه باید با شمارهٔ تراک متفاوت باشد.')
          const type = transportMode === 'ROAD' ? 'TRUCK' : String(row.equipmentType || '')
          if (!['TRUCK','40HQ','40HC','40GP','20GP'].includes(type))
            throw new Error(reference + ' — نوع کانتینر را انتخاب کنید.')
          if (transportMode === 'RAIL' && type === '20GP')
            throw new Error(reference + ' — برای حمل ریلی فقط کانتینر ۴۰ فوت یا ۴۰ فوت های‌کیوب مجاز است.')
          if (numberBills.has(number) && numberBills.get(number) !== billNumber)
            throw new Error(reference + ' — این شمارهٔ کانتینر در دو بارنامهٔ همین فاکتور آمده است.')
          numberBills.set(number, billNumber)
          const yarnId = lines[index].yarnItemId
          let source = definitions.get(yarnId)
          if (!source) {
            source = invoicePackaging(yarnId,signal)
            definitions.set(yarnId, source)
          }
          const name = String(row.packaging ?? '').trim()
          const code = Object.keys(packaging).find(key => packaging[key] === name || key === name) ?? 'OTHER'
          const coefficient = (await source).find(item => item.packagingName === (packaging[code] === name || code === name ? packaging[code] : name))
          if (!coefficient || !(coefficient.cbmPerTon > 0)) throw new Error(reference + ' — ضریب بسته‌بندی در تعریف نخ ثبت نشده است.')
          const volume = invoicePackagingVolume(coefficient,lines[index])
          if (volume === undefined) throw new Error(reference + ' — وزن مبنای حجم را بررسی کنید.')
          const cbm = volume.toFixed(6)
          const group = groups.get(number) ?? { id: crypto.randomUUID(), number, billNumber, transportMode,
            type: type === '40HC' ? '40HQ' : type, verifiedPayloadKg: String(row.equipmentPayload ||
              (colorVariants ? invoiceEquipmentPayload(type) : transportMode === 'ROAD' ? '22000' : '')), lines: [], planningRows:[] }
          if (group.transportMode !== transportMode || group.type !== (type === '40HC' ? '40HQ' : type))
            throw new Error(reference + ' — روش حمل و نوع وسیله در ردیف‌های مشترک باید یکسان باشد.')
          group.lines.push({ index, packaging: code, packagingId: coefficient.packagingId, cbm })
          if (colorVariants) group.planningRows.push({grossWeight:lines[index].grossWeight,netWeight:lines[index].netWeight,cbm,
            equipmentOverage:Number(row.equipmentOverage || 0),
            ...Object.fromEntries(coefficient.vehicleLoads?.map(load=>['referenceGross'+load.vehicle,load.grossKg]) ?? [])})
          groups.set(number, group)
        }
        const containers = [...groups.values()].map(({planningRows,...group})=>{
          let confirmed = Math.max(0,...planningRows.map(row=>Number(row.equipmentOverage)))
          if (colorVariants) {
            const capacity = packagingReferenceProfiles.find(profile=>profile.id===group.type)!.volume
            const load = invoicePlanningLoad(planningRows,group.type,capacity)
            const issue = invoiceEquipmentCapacityIssue(planningRows[0],planningRows.slice(1),capacity,
              invoiceEquipmentPayload(group.type,Number(group.verifiedPayloadKg)),language==='fa',group.type)
            if (issue) throw new Error(group.number + ' — ' + issue.message)
            if (load > Math.max(1,confirmed)+1e-8) {
              if (!confirmInvoicePlanningOverage(load,language==='fa')) throw new Error(group.number + ' — بارگیری تأیید نشد.')
              confirmed = load
            }
          }
          return {...group,confirmOverage:confirmed>1+1e-8}
        })
        const seaRailBills = new Set(containers.filter(container=>container.transportMode!=='ROAD').map(container=>container.billNumber))
        const roadBills = containers.filter(container=>container.transportMode==='ROAD').map(container=>container.billNumber)
        if (new Set(containers.map(container=>container.transportMode)).size > 1)
          throw new Error('هر فاکتور فقط یک روش حمل دارد.')
        if (roadBills.length > 1)
          throw new Error('برای هر تراک فاکتور جداگانه ثبت کنید.')
        if (seaRailBills.size > 1)
          throw new Error('برای حمل دریایی و ریلی فاکتور فقط یک بارنامه مجاز است.')
        if (roadBills.some(bill=>seaRailBills.has(bill)))
          throw new Error('شمارهٔ بارنامهٔ تراک قبلاً برای حمل دریایی یا ریلی استفاده شده است.')
        if (new Set(roadBills).size !== roadBills.length)
          throw new Error('برای هر بارنامهٔ زمینی فقط یک شماره تراک مجاز است.')
        const preview = new Map((colorVariants && containers.length
          ? await apiRequest<FreightPreview[]>(phase+'/shipment-freight-preview', {method:'POST',signal,
              body:JSON.stringify(containers.map(({id,billNumber,number,type})=>({id,billNumber,number,type,supplierId:invoice.supplierId})))})
          : []).map(item=>[item.id,item]))
        const quotes: FreightContainerQuote[] = containers.map(group => ({
          containerId: group.id, containerNumber: group.billNumber + ' / ' + group.number, equipmentType: group.type, amount: null, currency: 'USD',
          totalWeight: group.lines.reduce((sum, line) => sum + Number(lines[line.index].netWeight), 0).toFixed(6),
          totalCbm: group.lines.reduce((sum, line) => sum + Number(line.cbm), 0).toFixed(6), shared: false, frozen: false, reconfirmationRequired: true,
          items: group.lines.map(line => ({ id: String(line.index), rowVersion: '', goods: String(rows[line.index].yarn), invoiceNumber: invoice.internalNumber,
            cbm: line.cbm, weight: lines[line.index].netWeight, percent: null, suggestedPercent: null })),
        }))
        for (const [index, quote] of quotes.entries()) {
          if (!colorVariants) continue
          const group = containers[index], prior = preview.get(group.id)
          if (!prior) throw new Error('اطلاعات بارنامه بازخوانی نشد.')
          const capacity = packagingReferenceProfiles.find(profile=>profile.id===group.type)!.volume
          const previousCbm = prior.cargo.reduce((sum,item)=>sum+Number(item.cbm),0)
          const cbm = Number(quote.totalCbm) + previousCbm
          const gross = group.lines.reduce((sum,line)=>sum+Number(lines[line.index].grossWeight),0) +
            prior.cargo.reduce((sum,item)=>sum+Number(item.gross),0)
          quote.bill = group.billNumber
          quote.currency = prior.currency ?? 'USD'
          quote.frozen = prior.frozen ?? false
          quote.costs = prior.costs
          if (prior.loadingClosed) throw new Error(group.number + ' — بارگیری این کانتینر بسته شده است.')
          quote.partial = group.type!=='TRUCK' && cbm < capacity-1e-8 && gross < Number(group.verifiedPayloadKg)
          if (quote.currency === 'USD' || quote.currency === 'CNY')
            quote.tariff = {bill:group.billNumber,type:group.type,base:prior.baseUsd,extra:prior.extraUsd,partial:quote.partial}
          quote.amount = prior.existingAmount
          quote.totalCbm = cbm.toFixed(6)
          quote.totalWeight = (Number(quote.totalWeight)+prior.cargo.reduce((sum,item)=>sum+Number(item.weight),0)).toFixed(6)
          quote.shared = Boolean(prior.cargo.length)
          quote.items.unshift(...prior.cargo.map(item=>({...item,rowVersion:'',percent:null,suggestedPercent:null})))
        }
        const { freight, equipment, costs } = await confirmFreight(quotes, values, signal, colorVariants, containers.map(container => ({
          id: container.id, type: container.type, verifiedPayloadKg: container.verifiedPayloadKg,
        })), settings, retainDraft)
        const activeBills = new Set(containers.map(container => container.billNumber))
        const billRosters = draftGrid.shipment?.rosters?.filter(roster => activeBills.has(shipmentKey(roster.number)))
        const billAttachments = Object.fromEntries(Object.entries(draftGrid.shipment?.billAttachments ?? {})
          .filter(([number]) => activeBills.has(shipmentKey(number))))
        const purchase = await apiRequest<{ id: string }>(`${phase}/${containers.length ? 'shipment-drafts' : 'drafts'}`, { method: 'POST', signal,
          body: JSON.stringify(containers.length ? { invoice, billRosters, containers: containers.map(container => {
            const charge=freight.find(item=>item.containerId===container.id)
            return {
            ...container, ...equipment.find(item => item.id === container.id),
            number: container.transportMode === 'ROAD' ? undefined : container.number,
            truckNumber: container.transportMode === 'ROAD' ? container.number : undefined,
            freightUsd: charge?.individual ? undefined : charge?.amount,
            freightAmount: charge?.individual ? charge.amount : undefined,
            freightCurrency: charge?.individual ? charge.currency : undefined,
            individualFreight: charge?.individual,
            freightGroupTotal: charge?.groupTotal,
            rate: charge?.rate,
            costs: costs.find(item => item.containerId === container.id)?.costs,
            priorCbm: preview.has(container.id) ? preview.get(container.id)!.cargo.reduce((sum,item)=>sum+Number(item.cbm),0).toFixed(6) : undefined,
            loadingDecision: equipment.find(item => item.id === container.id)?.loadingDecision,
          }}) } : invoice) })
        if (Object.keys(billAttachments).length) {
          writeBillUpload(invoice.internalNumber,{id:purchase.id,completed:new Set()})
          return finishBillUploads(invoice.internalNumber,{billAttachments},signal)
        }
        return load(purchase.id, signal)
      },
    }
  }, [approved, choices, initialInvoiceId, initialOrderId, language, onClose, openingRead, userId, viewOnly, preserveApprovedCanvas, entryKind])
  if (error) return <p role="alert">{error}</p>
  if (!adapter) return null
  return <>
    <OperationalFormFrame nativeLayout formId={approved.form.id + (entryKind ? ':' + entryKind : '')} userId={userId}
      title={adapter.title ?? approved.form.schema.title[language]} language={language} permissions={approved.form.customization}
      onOperationalSettings={adapter.openFormSettings} gridBodyActionsFirst>
      {appearanceSettings => <FormLaboratoryPage language={language} authenticatedUserId={userId} operationalAdapter={adapter}
        appearanceSettings={appearanceSettings} purchaseOrderRequired={purchaseSettings?.requireOrder}
        purchasePackageLimits={purchaseSettings ? purchasePackageWeights(purchaseSettings) : undefined}
        isolatedTruckPreview={import.meta.env.DEV && restoredPreview} onCreateModeChange={onCreateModeChange}/>}
    </OperationalFormFrame>
    {settingsOpen && <YarnPurchaseFormSettings language={language} onSaved={setPurchaseSettings} onClose={() => setSettingsOpen(false)}/>}
    {freight && <YarnPurchaseFreightSaveDialog language={language} quotes={freight.quotes} draftEquipment={freight.equipment}
      payer={freight.payer} supplier={freight.supplier} withTax={freight.withTax}
      fixedEquipment={import.meta.env.DEV && restoredPreview} onCancel={freight.cancel} onConfirm={freight.finish} onDefer={freight.defer}/>}
  </>
}
