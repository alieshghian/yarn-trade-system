import { invoiceItemVolume, type InvoiceItem } from './invoiceItemGroups.ts'

export const invoiceContainerIndicatorId = 'base-form.invoice-container-indicator'
export const invoiceContainerIndicatorDefaults = {tableId:'demo.items',containerColumnId:'containerNumber',packagingColumnId:'packaging',volumeColumnId:'cbm'} as const
export type InvoiceContainerBinding = { [Key in keyof typeof invoiceContainerIndicatorDefaults]: string }
export type InvoiceContainerLoad = {number:string;capacity:number;volume:number;groups:{packaging:string;volume:number}[]}

export function invoiceContainerBinding(value: unknown, defaultTableId = invoiceContainerIndicatorDefaults.tableId as string): InvoiceContainerBinding {
  const stored = (value ?? {}) as Partial<InvoiceContainerBinding>
  const key = (name: keyof InvoiceContainerBinding, fallback: string) =>
    typeof stored[name]==='string' && stored[name] ? stored[name]! : fallback
  return {tableId:key('tableId',defaultTableId),containerColumnId:key('containerColumnId','containerNumber'),
    packagingColumnId:key('packagingColumnId','packaging'),volumeColumnId:key('volumeColumnId','cbm')}
}

export function invoiceContainerLoad(rows: readonly InvoiceItem[], number:string, binding:InvoiceContainerBinding, capacity:number, deriveInvoiceVolume=false): InvoiceContainerLoad | null {
  if (!number) return null
  const volumeByPackaging = new Map<string,number>()
  for (const row of rows) {
    if (String(row[binding.containerColumnId]??'').trim()!==number) continue
    const packaging=String(row[binding.packagingColumnId]??'').trim()
    const volume=deriveInvoiceVolume&&binding.volumeColumnId==='cbm' ? invoiceItemVolume(row) : Number(row[binding.volumeColumnId]??0)
    volumeByPackaging.set(packaging,(volumeByPackaging.get(packaging)??0)+(Number.isFinite(volume)&&volume>0?volume:0))
  }
  if (!volumeByPackaging.size) return null
  const groups=[...volumeByPackaging].map(([packaging,volume])=>({packaging,volume}))
  return {number,capacity,volume:groups.reduce((sum,item)=>sum+item.volume,0),groups}
}
