import { containerKey, shipmentKey, invoiceContainerNumber, invoiceBillNumber, type InvoiceItem } from './invoiceItemGroups.ts'

export const invoiceShipmentTable = 'demo.items'
export const invoiceAllocationWeightContract = {
  version: 1,
  tableId: invoiceShipmentTable,
  unit: 'kg',
  net: { columnId: 'netWeight', required: true, minimum: 0 },
  gross: { columnId: 'grossWeight', required: true, operator: '>', comparedTo: 'netWeight' },
  appliesTo: 'populated-allocation-rows',
} as const
export { containerKey, shipmentKey }
export type BillRoster = { number: string; containers: string[]; truck?:boolean }
export type EquipmentMatch = { number: string; containerType?: string; transportMode?: string; verifiedPayloadKg?: number; roster?: BillRoster; loadingClosed?: boolean }
export type ContainerDocuments = { container: string; packingList?: string; photos?: string; other?: string }
export type ShipmentData = { rosters?: BillRoster[]; containerDocuments?: ContainerDocuments[]; commercialInvoice?: string; billAttachments?: Record<string,string> }

export function invoiceEquipmentType(row?: InvoiceItem, registeredType?: string) {
  if (row?.transportMode === 'ROAD') return 'TRUCK'
  const type = String(row?.equipmentType || registeredType || '').trim().toUpperCase()
  if (type === '40HC' || type === '40HQ') return '40HQ'
  if (type === '40GP' || type === '20GP' || type === 'TRUCK') return type
}

export function invoiceEquipmentName(type: string | undefined, language: 'fa' | 'en' | 'zh') {
  switch (type) {
    case 'TRUCK': return language === 'fa' ? 'تراک' : language === 'zh' ? '卡车' : 'Truck'
    case '40HQ': return language === 'fa' ? 'کانتینر ۴۰ فوت های‌کیوب' : '40HQ · High Cube'
    case '40GP': return language === 'fa' ? 'کانتینر ۴۰ فوت استاندارد' : '40GP · Standard'
    case '20GP': return language === 'fa' ? 'کانتینر ۲۰ فوت' : '20GP · 20 ft'
  }
}

export function shipmentAfterRemovingInvoiceRows(shipment: ShipmentData | undefined, removed: readonly InvoiceItem[],
  remaining: readonly InvoiceItem[]): ShipmentData | undefined {
  if (!shipment) return shipment
  const reference = (rows: readonly InvoiceItem[], read: (row: InvoiceItem) => string, key = shipmentKey) =>
    new Set(rows.map(row => key(read(row))).filter(Boolean))
  const removedBills = reference(removed, invoiceBillNumber)
  const remainingBills = reference(remaining, invoiceBillNumber)
  const removedEquipment = reference(removed, invoiceContainerNumber, containerKey)
  const remainingEquipment = reference(remaining, invoiceContainerNumber, containerKey)
  const keepBill = (number: string) => !removedBills.has(shipmentKey(number)) || remainingBills.has(shipmentKey(number))
  return {
    ...shipment,
    rosters: shipment.rosters?.filter(roster => keepBill(roster.number)),
    billAttachments: shipment.billAttachments && Object.fromEntries(Object.entries(shipment.billAttachments)
      .filter(([number]) => keepBill(number))),
    containerDocuments: shipment.containerDocuments?.filter(({container}) =>
      !removedEquipment.has(containerKey(container)) || remainingEquipment.has(containerKey(container))),
  }
}
export type ShipmentInvoice = { id: string; number: string; supplier: string; rows: InvoiceItem[]; shipment?: ShipmentData }

export function sameTruckAndBillNumber(truck: string, bill: string) {
  const normalize = (value:string) => containerKey(value).replace(/[۰-۹٠-٩]/g,digit=>
    String(digit.charCodeAt(0)-(digit>='۰' ? '۰' : '٠').charCodeAt(0)))
  return Boolean(truck.trim()) && normalize(truck)===normalize(bill)
}

export function shipmentRoster(number: string, invoices: readonly ShipmentInvoice[]) {
  const key = shipmentKey(number)
  const plans = invoices.flatMap(invoice => invoice.shipment?.rosters ?? []).filter(plan => shipmentKey(plan.number) === key)
  const containers = plans.reduce<string[]>((slots, plan) => {
    // Older invoice snapshots can still contribute known numbers to later invoices.
    const merged = [...slots]
    plan.containers.forEach((value, index) => { if (value || merged[index] === undefined) merged[index] = value })
    return merged
  }, [])
  for (const { rows } of invoices) {
    for (const row of rows) {
      const container = invoiceContainerNumber(row)
      if (!container || shipmentKey(invoiceBillNumber(row)) !== key || containers.some(value => containerKey(value) === containerKey(container))) continue
      const index = containers.indexOf('')
      if (index < 0) containers.push(container)
      else containers[index] = container
    }
  }
  return { number, containers }
}

export function containerAllocations(container: string, invoices: readonly ShipmentInvoice[]) {
  const key = containerKey(container)
  if (!key) return []
  return invoices.flatMap(invoice => {
    const rows = invoice.rows.filter(row => containerKey(invoiceContainerNumber(row)) === key)
    return rows.length ? [{ ...invoice, rows }] : []
  })
}

export function measuredWeight(rows: readonly InvoiceItem[], field: 'netWeight' | 'grossWeight') {
  return rows.reduce((sum, row) => sum + (Number(row[field]) || 0), 0)
}

export function occupiedVolume(rows: readonly InvoiceItem[]) {
  return rows.reduce((sum, row) => sum + (Math.max(0, Number(row.cbm)) || 0), 0)
}

function packagingReferenceUse(cargo: readonly InvoiceItem[], type: string, capacity: number) {
  const vehicle = type === '40HC' ? '40HQ' : type
  return cargo.reduce((total,row) => {
    const grossReference = Number(row['referenceGross'+vehicle])
    return total + (grossReference > 0 ? Number(row.grossWeight || 0) / grossReference : Number(row.cbm || 0) / capacity)
  }, 0)
}

export function invoicePlanningLoad(cargo: readonly InvoiceItem[], type: string, capacity: number) {
  return Math.max(occupiedVolume(cargo)/capacity, packagingReferenceUse(cargo,type,capacity))
}

export function invoiceEquipmentPayload(type: string, recorded?: number) {
  return Math.min(type === 'TRUCK' ? 22000 : 27000, recorded || Infinity)
}

/** Nominal room for this product and packaging, before any exceptional overage approval. */
export function remainingInvoiceGrossKg(product: InvoiceItem, cargo: readonly InvoiceItem[], type: string, capacity: number, payload: number) {
  const vehicle = type === '40HC' ? '40HQ' : type
  const reference = Number(product['referenceGross'+vehicle])
  const grossRate = product.cbmPerTonBasis === 'gross' ? Number(product.planningGrossCbmPerTon || product.cbmPerTon) : 0
  if (!(capacity > 0) || !(payload > 0)) return undefined
  if (cargo.some(row => !(Number(row.grossWeight)>0) || !(Number(row.cbm)>0))) return undefined
  const weightRoom = payload - measuredWeight(cargo,'grossWeight')
  // Use the unrounded packaging ratio when the saved CBM was computed with its
  // three-decimal coefficient. Preserve any independently recorded cargo volume.
  const plannedVolume = cargo.reduce((sum,row) => {
    const grossTons = Number(row.grossWeight)/1000
    const calculated = grossTons * Number(row.cbmPerTon)
    const precise = Number(row.planningGrossCbmPerTon)
    return sum + (row.cbmPerTonBasis==='gross' && precise>0 && Math.abs(Number(row.cbm)-calculated)<=0.000001
      ? grossTons * precise : Number(row.cbm))
  },0)
  const volumeRoom = capacity - plannedVolume
  const shareRoom = 1 - packagingReferenceUse(cargo,vehicle,capacity)
  if (weightRoom <= 0 || volumeRoom <= 0 || shareRoom <= 0 || occupiedVolume(cargo)>=capacity) return 0
  if (!(reference > 0) && !(grossRate > 0)) return undefined
  const byReference = reference > 0 ? shareRoom * reference : Infinity
  const byVolume = grossRate > 0 ? volumeRoom * 1000 / grossRate : Infinity
  return Math.floor(Math.min(weightRoom, byReference, byVolume) + 1e-8)
}

export function confirmInvoicePlanningOverage(load:number, fa:boolean) {
  const percent = new Intl.NumberFormat(fa?'fa-IR':'en-US',{maximumFractionDigits:2}).format((load-1)*100)
  return window.confirm(fa
    ? `بار ${percent}٪ بالاتر از ظرفیت مرجع است و در محدودهٔ وزنی مجاز قرار دارد. بارگیری را تأیید می‌کنید؟`
    : `This load is ${percent}% above its planning capacity and within the gross limit. Confirm loading?`)
}

export function invoiceEquipmentCapacityIssue(row: InvoiceItem, otherRows: readonly InvoiceItem[], capacity: number, payload: number, fa: boolean, type?: string) {
  const cargo = [...otherRows, row]
  if (cargo.some(item => !(Number(item.cbm) > 0) || !Number.isFinite(Number(item.cbm)))) return {
    column: 'packaging', message: fa ? 'ضریب CBM برای بسته‌بندی یکی از ردیف‌های این کانتینر مشخص نیست.' : 'A row in this container has no packaging volume coefficient.',
  }
  const vehicle = type === '40HC' ? '40HQ' : type
  const volumeLoad = occupiedVolume(cargo) / capacity
  const grossLoad = payload > 0 ? measuredWeight(cargo, 'grossWeight') / payload : 0
  const percent = (load:number) => new Intl.NumberFormat(fa ? 'fa-IR' : 'en-US', {style:'percent',maximumFractionDigits:2}).format(load - 1)
  const volumeIssue = (type ? volumeLoad >= 1.10 - 1e-10 : occupiedVolume(cargo) > capacity + 0.000001)
    ? fa ? `حجم مجموع بار ${percent(volumeLoad)} بیش از ظرفیت حجمی (CBM) است.`
      : `Combined volume is ${percent(volumeLoad)} above the CBM capacity.`
    : ''
  if (grossLoad > 1) {
    const grossIssue = fa ? `وزن ناخالص مجموع بار ${percent(grossLoad)} بیش از سقف وزنی وسیله است.`
      : `Combined gross weight is ${percent(grossLoad)} above the equipment payload.`
    return {column:'grossWeight',message:[volumeIssue,grossIssue].filter(Boolean).join(' ')}
  }
  if (volumeIssue) return {column:row.cbmPerTonBasis==='gross' ? 'grossWeight' : 'netWeight',message:volumeIssue}
  const netLoad = type ? cargo.reduce((total,item) =>
    total + Number(item.netWeight || 0) / (Number(item['referenceGross'+vehicle]) || payload), 0) : 0
  if (netLoad > 1 + 1e-8) return {
    column:'netWeight',message:fa?'وزن خالص مجموع بار از ظرفیت مرجع وسیله بیشتر است.':'Combined net weight exceeds the equipment’s reference capacity.',
  }
  const planningLoad = type ? invoicePlanningLoad(cargo,type,capacity) : 0
  if (planningLoad >= 1.10 - 1e-10) return {
    column: Number(row['referenceGross'+vehicle]) > 0 ? 'grossWeight' : 'netWeight',
    message: fa ? `بارگیری بر پایهٔ ضریب بسته‌بندی ${percent(planningLoad)} بیش از ظرفیت مرجع است.`
      : `The load calculated from the packaging reference is ${percent(planningLoad)} above planning capacity.`,
  }
}

/** A bill closes visually only when its declared slots are all present on this invoice. */
export function completedInvoiceBills(rows: readonly InvoiceItem[], rosters: readonly BillRoster[]) {
  const allocations = new Map<string, Set<string>>()
  for (const row of rows) {
    const bill = shipmentKey(invoiceBillNumber(row)), container = containerKey(invoiceContainerNumber(row))
    if (!bill || !container || !(Number(row.netWeight) > 0)) continue
    const items = allocations.get(bill) ?? new Set<string>()
    items.add(container)
    allocations.set(bill, items)
  }
  return new Set(rosters.flatMap(roster => {
    const bill = shipmentKey(roster.number), items = allocations.get(bill)
    return roster.containers.length && items?.size === roster.containers.length
      && roster.containers.every(value => items.has(containerKey(value))) ? [bill] : []
  }))
}

export function hasInvoiceCargo(row: InvoiceItem) {
  return Boolean(String(row.yarn ?? '').trim() || String(row.orderReference ?? '').trim() ||
    invoiceContainerNumber(row) || invoiceBillNumber(row) ||
    ['netWeight', 'grossWeight', 'packageCount', 'cbm', 'unitPriceCNY'].some(key => Number(row[key]) > 0))
}

export function hasPurchaseInvoiceEntry(row: InvoiceItem) {
  return !row.inlineNew || Boolean(row.yarnItemId || row.yarnCode) || hasInvoiceCargo(row)
}

export function invoiceShipmentIssue(rows: readonly InvoiceItem[], otherInvoices: readonly ShipmentInvoice[], fa: boolean) {
  for (const [index, row] of rows.entries()) {
    if (!hasInvoiceCargo(row)) continue
    const netValue = row[invoiceAllocationWeightContract.net.columnId]
    const gross = Number(row[invoiceAllocationWeightContract.gross.columnId]), net = Number(netValue)
    const container = invoiceContainerNumber(row), bill = shipmentKey(invoiceBillNumber(row))
    if (!Number.isFinite(gross) || gross <= 0) return {row, message:fa
      ? `ردیف ${index + 1}، وزن ناخالص (کیلوگرم) الزامی است و باید بزرگ‌تر از صفر باشد.`
      : `Row ${index + 1} requires a gross weight greater than zero (kg).`}
    if (!String(netValue ?? '').trim() || !Number.isFinite(net) || net < invoiceAllocationWeightContract.net.minimum)
      return {row, message:fa ? `ردیف ${index + 1}، وزن خالص (کیلوگرم) الزامی است و باید صفر یا بیشتر باشد.`
        : `Row ${index + 1} requires a net weight of zero or more (kg).`}
    if (gross <= net) return {row, message:fa ? `ردیف ${index + 1}، وزن ناخالص باید بیشتر از وزن خالص باشد.`
      : `Row ${index + 1}: gross weight must be greater than net weight.`}
    if (bill && !container) return {row, message:fa ? `ردیف ${index + 1}، شماره کانتینر این بارنامه را مشخص کنید.`
      : `Row ${index + 1} requires a container for its bill of lading.`}
    if (!container || !bill) continue
    const linked = containerAllocations(container, otherInvoices).flatMap(invoice => invoice.rows)
    const planned = otherInvoices.flatMap(invoice => invoice.shipment?.rosters ?? [])
    if (linked.some(item => shipmentKey(invoiceBillNumber(item)) && shipmentKey(invoiceBillNumber(item)) !== bill) ||
      planned.some(plan => shipmentKey(plan.number) !== bill && plan.containers.some(item => containerKey(item) === containerKey(container))))
      return {row, message:fa ? `کانتینر ${container} در فاکتور دیگری به بارنامهٔ متفاوتی متصل است.`
        : `Container ${container} is linked to a different bill of lading in another invoice.`}
  }
}

export function shipmentFromSnapshot(id: string, values: Record<string,string>, snapshot?: string): ShipmentInvoice[] {
  if (!snapshot) return []
  try {
    const demo = JSON.parse(snapshot) as {invoiceId?: string; supplier?: string; rows: InvoiceItem[]; shipment?: ShipmentData}
    return [{id, number:values.internalNumber || values.externalInvoiceNumber || demo.invoiceId || id,
      supplier:values.supplierId || demo.supplier || '',
      rows:demo.rows.filter(row=>invoiceContainerNumber(row) || invoiceBillNumber(row)), shipment:demo.shipment}]
  } catch { return [] }
}
