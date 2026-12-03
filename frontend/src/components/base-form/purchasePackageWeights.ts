import type { InvoiceItem } from './invoiceItemGroups.ts'

export type PackageWeightRange = { min: number; max: number }
export type PurchasePackageWeights = Record<'SACK' | 'CARTON' | 'PALLET', PackageWeightRange>

export const defaultPurchasePackageWeights: PurchasePackageWeights = {
  SACK: { min:20, max:40 }, CARTON: { min:20, max:40 }, PALLET: { min:500, max:1000 },
}

export function purchasePackageWeightIssue(row: InvoiceItem, limits: PurchasePackageWeights, fa: boolean) {
  const key = row.packaging === 'گونی' ? 'SACK' : row.packaging === 'کارتن' ? 'CARTON' : row.packaging === 'پالت' ? 'PALLET' : undefined
  const count = Number(row.packageCount), net = Number(row.netWeight)
  if (!key || !(count > 0) || !(net > 0)) return
  const {min,max} = limits[key]
  if (net >= min * count && net <= max * count) return
  const perPackage = (net / count).toLocaleString(fa ? 'fa-IR' : 'en', {maximumFractionDigits:2})
  return fa ? `وزن خالص هر بسته ${perPackage} کیلوگرم است. محدودهٔ مجاز ${min} تا ${max} کیلوگرم است.`
    : `Net weight per package is ${perPackage} kg. The allowed range is ${min} to ${max} kg.`
}
