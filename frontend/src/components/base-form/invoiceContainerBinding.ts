import { invoiceItemVolume, type InvoiceItem } from './invoiceItemGroups.ts'

export const invoiceContainerIndicatorId = 'base-form.invoice-container-indicator'
export const invoiceContainerIndicatorDefaults = {tableId:'demo.items',containerColumnId:'containerNumber',packagingColumnId:'packaging',volumeColumnId:'cbm'} as const
export type InvoiceContainerBinding = { [Key in keyof typeof invoiceContainerIndicatorDefaults]: string }
export type InvoiceCargoRow = {id:string; product:string; packaging:string; volume?:number}
export type InvoiceContainerLoad = {number:string;capacity:number;volume:number;groups:{packaging:string;volume:number}[];vehicle?:'truck'|'container'; equipmentType?:string; standard40Hq?:boolean; cargo?:InvoiceCargoRow[]}

export function invoiceContainerBinding(value: unknown, defaultTableId = invoiceContainerIndicatorDefaults.tableId as string): InvoiceContainerBinding {
  const stored = (value ?? {}) as Partial<InvoiceContainerBinding>
  const key = (name: keyof InvoiceContainerBinding, fallback: string) =>
    typeof stored[name]==='string' && stored[name] ? stored[name]! : fallback
  return {tableId:key('tableId',defaultTableId),containerColumnId:key('containerColumnId','containerNumber'),
    packagingColumnId:key('packagingColumnId','packaging'),volumeColumnId:key('volumeColumnId','cbm')}
}

export function invoiceContainerLoad(rows: readonly InvoiceItem[], number:string, binding:InvoiceContainerBinding, capacity:number, deriveInvoiceVolume=false, allowUnassigned=false): InvoiceContainerLoad | null {
  if (!number && !allowUnassigned) return null
  const volumeByPackaging = new Map<string,number>()
  const cargo:InvoiceCargoRow[] = []
  for (const row of rows) {
    if (String(row[binding.containerColumnId]??'').trim()!==number) continue
    const packaging=String(row[binding.packagingColumnId]??'').trim()
    const volume=deriveInvoiceVolume&&binding.volumeColumnId==='cbm' ? invoiceItemVolume(row) : Number(row[binding.volumeColumnId]??0)
    if (row.yarn) cargo.push({id:String(row.id),product:String(row.yarn),packaging,volume:Number.isFinite(volume)&&volume>0?volume:undefined})
    volumeByPackaging.set(packaging,(volumeByPackaging.get(packaging)??0)+(Number.isFinite(volume)&&volume>0?volume:0))
  }
  if (!volumeByPackaging.size) return null
  const groups=[...volumeByPackaging].map(([packaging,volume])=>({packaging,volume}))
  return {number,capacity,volume:groups.reduce((sum,item)=>sum+item.volume,0),groups,...(cargo.length?{cargo}:{})}
}
