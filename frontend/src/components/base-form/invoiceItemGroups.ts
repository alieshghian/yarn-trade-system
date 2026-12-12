import { gridDisplayValue } from './excelGrid.ts'

export type InvoiceItem = Record<string, string | number>

export const invoiceNumericColumns = new Set(['lineNumber','packageCount','netWeight','grossWeight','unitPriceCNY','lineAmount','cbm','cbmPerTon'])

export function formatInvoiceNumber(value: string | number | undefined) {
  const raw = gridDisplayValue(value ?? '')
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
    return typeof value==='number'&&Number.isFinite(value)
      ? value.toLocaleString('en-US',{maximumSignificantDigits:21})
      : raw
  }
  const [integer,fraction]=raw.split('.')
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(fraction===undefined?'':'.'+fraction)
}

const number = (row: InvoiceItem, key: string) => String(row[key] ?? '').trim()
export const invoiceContainerNumber = (row: InvoiceItem) => number(row, 'containerNumber')
export const invoiceBillNumber = (row: InvoiceItem) => number(row, 'billOfLading')
export const shipmentKey = (value: string) => value.trim().replace(/\s+/g, ' ').toUpperCase()
export const containerKey = (value: string) => shipmentKey(value).replace(/\s/g, '')
const billNumber = (row: InvoiceItem) => shipmentKey(invoiceBillNumber(row))
export const invoiceItemVolume = (row: InvoiceItem) => Math.round(Number(row.packageCount || 0) * (row.packaging === 'کارتن' ? .12 : .10) * 100) / 100

function groupBy(items: readonly InvoiceItem[], key: (row: InvoiceItem) => string, groupEmpty = false) {
  const groups = new Map<string | InvoiceItem, InvoiceItem[]>()
  for (const item of items) {
    const value = key(item)
    const id = value || (groupEmpty ? '' : item)
    const group = groups.get(id)
    if (group) group.push(item)
    else groups.set(id, [item])
  }
  return [...groups.values()]
}

export function orderedInvoiceItems(rows: readonly InvoiceItem[]) {
  return groupBy(rows, billNumber, true).flatMap(bill => groupBy(bill, row => containerKey(invoiceContainerNumber(row))).flat())
}

export function hasInvoiceShipmentAssignment(row: InvoiceItem) {
  return Boolean(invoiceContainerNumber(row) && invoiceBillNumber(row))
}

export function orderedPurchaseShipmentItems(rows: readonly InvoiceItem[]) {
  const containers: InvoiceItem[] = [], trucks: InvoiceItem[] = [], pending: InvoiceItem[] = []
  for (const row of rows) {
    if (!hasInvoiceShipmentAssignment(row)) pending.push(row)
    else if (row.transportMode === 'ROAD') trucks.push(row)
    else containers.push(row)
  }
  return [...orderedInvoiceItems(containers), ...orderedInvoiceItems(trucks), ...pending]
}

export function invoiceCellSpans(rows: readonly InvoiceItem[], editingId: string | number | null, requireAssignment = false) {
  const groupKey = (row: InvoiceItem, key: (row: InvoiceItem) => string) =>
    requireAssignment && !hasInvoiceShipmentAssignment(row) ? '' : key(row)
  const plan = (key: (row: InvoiceItem) => string) => {
    const spans = Array<number>(rows.length).fill(1)
    for (let start = 0; start < rows.length;) {
      const value = groupKey(rows[start], key)
      let end = start + 1
      if (value && rows[start].id !== editingId) {
        while (end < rows.length && rows[end].id !== editingId && groupKey(rows[end], key) === value) end++
      }
      spans[start] = end - start
      spans.fill(0, start + 1, end)
      start = end
    }
    return spans
  }
  const groupContainer = (row: InvoiceItem) => invoiceContainerNumber(row) ? JSON.stringify([billNumber(row), containerKey(invoiceContainerNumber(row))]) : ''
  return new Map([
    ['containerNumber', plan(groupContainer)],
    ['billOfLading', plan(billNumber)]
  ])
}

export function invoiceContainerGroupEnds(rows: readonly InvoiceItem[]) {
  const ends = new Set<number>()
  rows.forEach((row,index)=>{
    const container=containerKey(invoiceContainerNumber(row)), next=rows[index+1]
    if (container && (!next || containerKey(invoiceContainerNumber(next))!==container || billNumber(next)!==billNumber(row))) ends.add(index)
  })
  return ends
}

export function invoiceBillGroupEnds(rows: readonly InvoiceItem[]) {
  return new Set(rows.flatMap((row,index) => billNumber(row) && (!rows[index + 1] || billNumber(rows[index + 1]) !== billNumber(row)) ? [index] : []))
}

export function updateInvoiceItem(rows: readonly InvoiceItem[], id: string | number, column: string, value: string) {
  const current = rows.find(row => row.id === id)
  if (!current) return [...rows]
  const container = containerKey(invoiceContainerNumber(current))
  if (container && column === 'billOfLading') {
    return rows.map(row => containerKey(invoiceContainerNumber(row)) === container ? {...row,[column]:value.trim()} : row)
  }
  if (column === 'containerNumber') {
    const next = rows.find(row => row.id !== id && containerKey(invoiceContainerNumber(row)) === containerKey(value) && value.trim())
    return rows.map(row => row.id === id ? {...row,containerNumber:value,...(next ? {billOfLading:invoiceBillNumber(next)} : {})} : row)
  }
  return rows.map(row => row.id === id ? {...row,[column]:value} : row)
}
