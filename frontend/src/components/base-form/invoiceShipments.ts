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
export type BillRoster = { number: string; containers: string[] }
export type ContainerDocuments = { container: string; packingList?: string; photos?: string; other?: string }
export type ShipmentData = { rosters?: BillRoster[]; containerDocuments?: ContainerDocuments[]; commercialInvoice?: string }
export type ShipmentInvoice = { id: string; number: string; supplier: string; rows: InvoiceItem[]; shipment?: ShipmentData }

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

export function hasInvoiceCargo(row: InvoiceItem) {
  return Boolean(String(row.yarn ?? '').trim() || String(row.orderReference ?? '').trim() ||
    invoiceContainerNumber(row) || invoiceBillNumber(row) ||
    ['netWeight', 'grossWeight', 'packageCount', 'cbm', 'unitPriceCNY'].some(key => Number(row[key]) > 0))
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
