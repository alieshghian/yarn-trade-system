import { useEffect, useMemo, useState } from 'react'
import { apiRequest, downloadAttachment } from '../api'
import FormLaboratoryPage from '../FormLaboratoryPage'
import type { Language } from '../i18n'
import type { LaboratoryOperationalAdapter } from '../components/base-form/laboratoryOperationalAdapter'
import type { RecoverableForm } from '../components/base-form/formDocumentRecovery'
import type { DemoGridSettings } from '../components/base-form/LaboratoryEntryGrid'
import { YarnPurchaseFreightSaveDialog, type FreightContainerQuote, type FreightContainerSave } from './YarnPurchaseFreightSaveDialog'

type Choice = { id: string; displayName: string }
type Order = { id: string; orderNumber: string; preferredSupplierId: string }
type Contract = { id: string; effectiveFrom: string; versionNumber: number }
type Line = { id: string; yarnItemId: string; originalDescription: string; netWeight: number; grossWeight: number; packageCount: number }
type Purchase = { id: string; internalNumber: string; invoiceDate: string; supplierId: string; externalInvoiceNumber?: string; paymentTerms?: string; orderNumber?: string; rowVersion: string; items: Line[] }
type Workbench = { people: { items: Choice[] }; yarns: { items: { id: string; code: string; nameFa?: string; comprehensiveName?: string }[] } }
type Choices = { workbench: Workbench; orders: Order[]; contracts: Contract[] }
type FreightRequest = { quotes: FreightContainerQuote[]; finish: (input: FreightContainerSave[]) => void; cancel: () => void }
type Allocation = { id: string; invoiceLineId: string; packaging: string; packageCount: number; netWeightKg: number; grossWeightKg: number; commercialCbm: number; containerId: string; containerNumber: string; billNumber: string }
type PackingDocument = { attachmentId: string; containerId: string; category: string; originalFileName: string }
const phase = '/api/yarn-purchase-phase1'
const dispatchId = 'field.8625c812-66b0-4d45-9252-bd3f7ccab843'
const itemsKey = '__invoiceItems:demo.items'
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

export function YarnPurchaseApprovedPage({ approved, language, userId, initialOrderId, initialInvoiceId, onClose }: {
  approved: RecoverableForm; language: Language; userId: string; initialOrderId?: string; initialInvoiceId?: string; onClose?: () => void
}) {
  const [choices, setChoices] = useState<Choices>()
  const [error, setError] = useState('')
  const [freight, setFreight] = useState<FreightRequest>()
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    void Promise.all([
      apiRequest<Workbench>('/api/commerce/workbench', { signal }),
      apiRequest<{ items: Order[] }>('/api/purchase-orders?status=InCommerce&pageSize=200', { signal }),
      apiRequest<Contract[]>(`${phase}/contracts`, { signal }),
    ]).then(([workbench, orders, contracts]) => { if (!signal.aborted) setChoices({ workbench, orders: orders.items, contracts }) })
      .catch(error => { if (!signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [])
  const adapter = useMemo<LaboratoryOperationalAdapter | undefined>(() => {
    if (!choices) return
    const { workbench, orders, contracts } = choices
    const attachmentRetries = new Map<string, string>()
    const people = workbench.people.items
    const yarns = workbench.yarns.items.map(yarn => ({ id: yarn.id, label: yarn.comprehensiveName ?? yarn.nameFa ?? yarn.code }))
    const template = approved.form.schema.tables?.find(table => table.id === 'demo.items')?.settings?.demoEntries as DemoGridSettings
    const grid: DemoGridSettings = {
      ...template, rows: [], operational: true, containers: undefined, referenceRate: undefined, vat: undefined, shipment: undefined,
      editors: { ...template.editors, yarn: { type: 'select', options: yarns.map(yarn => yarn.label) },
        orderReference: { type: 'select', options: orders.map(order => order.orderNumber) } },
    }
    async function load(id: string, signal: AbortSignal) {
      const [purchase, header, prices, allocations] = await Promise.all([
        apiRequest<Purchase>('/api/purchases/' + id, { signal }),
        apiRequest<{ payer?: string; supplierDispatchReference?: string }>(`${invoicePath(id)}/header`, { signal }),
        apiRequest<{ id: string; unitPriceCny: string }[]>(`${invoicePath(id)}/approved-lines`, { signal }),
        readAllocations(id, signal),
      ])
      const priceById = new Map(prices.map(price => [price.id, price.unitPriceCny]))
      const rows = purchase.items.map(item => ({ ...item, yarn: yarns.find(yarn => yarn.id === item.yarnItemId)?.label ?? item.originalDescription,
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
          packageCount: item.packageCount, containerNumber: item.containerNumber, billOfLading: item.billNumber,
          packaging: packaging[item.packaging] ?? item.packaging, cbm: item.commercialCbm })),
        ...(remaining > 0.0000005 ? [{ ...row, netWeight: remaining,
          grossWeight: row.grossWeight - cargo.reduce((sum, item) => sum + item.grossWeightKg, 0),
          packageCount: row.packageCount - cargo.reduce((sum, item) => sum + item.packageCount, 0) }] : [])]
      })
      return { id, values: {
        invoiceDate: purchase.invoiceDate, internalNumber: purchase.internalNumber, supplierId: people.find(person => person.id === purchase.supplierId)?.displayName ?? '',
        externalInvoiceNumber: purchase.externalInvoiceNumber ?? '', paymentTerms: purchase.paymentTerms ?? '', payer: header.payer ?? '',
        [dispatchId]: header.supplierDispatchReference ?? '', [itemsKey]: JSON.stringify({ ...grid, rows: loadedRows }),
        __editRows: JSON.stringify({ ...grid, rows }),
        __purchaseVersion: purchase.rowVersion, __orderNumber: purchase.orderNumber ?? '', __supplierId: purchase.supplierId,
      } }
    }
    function confirmFreight(quotes: FreightContainerQuote[], signal: AbortSignal) {
      return new Promise<FreightContainerSave[]>((resolve, reject) => {
        const close = () => { signal.removeEventListener('abort', cancel); setFreight(undefined) }
        const cancel = () => { close(); reject(new DOMException('Cancelled', 'AbortError')) }
        signal.throwIfAborted()
        signal.addEventListener('abort', cancel, { once: true })
        setFreight({ quotes, cancel, finish: input => { close(); resolve(input) } })
      })
    }
    return {
      approved, onClose,
      fieldOptions: { supplierId: people.map(person => person.displayName) },
      createDefaults: () => ({ internalNumber: `PUR-${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`,
        [itemsKey]: JSON.stringify(grid) }),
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
        }
      },
      read: async signal => {
        const list = await apiRequest<{ items: { id: string }[] }>('/api/purchases?page=1&pageSize=25', { signal })
        return Promise.all([...new Set([...(initialInvoiceId ? [initialInvoiceId] : []), ...list.items.map(item => item.id)])].map(id => load(id, signal)))
      },
      save: async ({ mode, recordId, values }, signal) => {
        const rows = (JSON.parse(values[itemsKey] ?? '{}') as DemoGridSettings).rows ?? []
        if (!rows.length) throw new Error('حداقل یک ردیف کالا وارد کنید.')
        const current = mode === 'edit' && recordId ? await apiRequest<Purchase>(`/api/purchases/${recordId}`, { signal }) : undefined
        const lines = rows.map(row => {
          const choices = yarns.filter(yarn => yarn.label === row.yarn)
          const original = current?.items.find(item => item.id === row.id)
          const yarnItemId = original && original.originalDescription === row.yarn ? original.yarnItemId : choices.length === 1 ? choices[0].id : undefined
          const netWeight = String(row.netWeight ?? ''), grossWeight = String(row.grossWeight ?? '')
          if (!yarnItemId || !(Number(netWeight) > 0) || !(Number(grossWeight) > Number(netWeight)))
            throw new Error('کالا و وزن خالص و ناخالص هر ردیف را بررسی کنید.')
          return { id: original?.id, yarnItemId, netWeight, grossWeight, packageCount: Number(row.packageCount ?? 0), unitPriceCny: String(row.unitPriceCNY ?? '') || undefined }
        })
        const body = { invoiceDate: values.invoiceDate, externalInvoiceNumber: values.externalInvoiceNumber,
          paymentTerms: values.paymentTerms, supplierDispatchReference: values[dispatchId], payer: values.payer, items: lines }
        if (mode === 'edit' && recordId) {
          if (people.find(person => person.id === values.__supplierId)?.displayName !== values.supplierId
            || rows.some(row => row.containerNumber || row.billOfLading || row.orderReference !== values.__orderNumber))
            throw new Error('تغییر تأمین‌کننده، سفارش یا تخصیص بارگیری از این مسیر ثبت نمی‌شود.')
          const quotes = await apiRequest<FreightContainerQuote[]>(`${invoicePath(recordId)}/freight-shares`, { signal })
          const freight = await confirmFreight(quotes, signal)
          await apiRequest(`${invoicePath(recordId)}/approved-form`, { method: 'PUT', body: JSON.stringify({ ...body, rowVersion: values.__purchaseVersion, freight }), signal })
          return load(recordId, signal)
        }
        const orderNumbers = [...new Set(rows.map(row => String(row.orderReference ?? '')).filter(Boolean))]
        const order = orderNumbers.length === 1 ? orders.find(item => item.orderNumber === orderNumbers[0])
          : orderNumbers.length === 0 ? orders.find(item => item.id === initialOrderId) : undefined
        const supplier = people.filter(person => person.displayName === values.supplierId)
        const contract = contracts.filter(contract => contract.effectiveFrom <= values.invoiceDate)
          .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.versionNumber - a.versionNumber)[0]
        if (!order || supplier.length !== 1 || order.preferredSupplierId !== supplier[0].id || !contract)
          throw new Error('سفارش، تأمین‌کننده و قرارداد معتبر برای تاریخ فاکتور را بررسی کنید.')
        if (rows.some(row => row.containerNumber || row.billOfLading)) throw new Error('ثبت تخصیص کانتینر در این گردش هنوز آماده نیست.')
        await confirmFreight([], signal)
        const purchase = await apiRequest<{ id: string }>(`${phase}/drafts`, { method: 'POST', signal,
          body: JSON.stringify({ ...body, internalNumber: values.internalNumber, purchaseOrderId: order.id, supplierId: supplier[0].id, contractId: contract.id }) })
        return load(purchase.id, signal)
      },
    }
  }, [approved, choices, initialInvoiceId, initialOrderId, onClose])
  if (error) return <p role="alert">{error}</p>
  if (!adapter) return null
  return <>
    <FormLaboratoryPage language={language} authenticatedUserId={userId} operationalAdapter={adapter}/>
    {freight && <YarnPurchaseFreightSaveDialog language={language} quotes={freight.quotes} onCancel={freight.cancel} onConfirm={freight.finish}/>}
  </>
}
