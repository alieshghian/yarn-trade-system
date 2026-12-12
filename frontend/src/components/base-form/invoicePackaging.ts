export type InvoicePackagingProfile = { packagingId: string; packagingName: string; isDefault?: boolean; cbmPerTon: number; cbmPerTonBasis?: string;
  vehicleLoads?: {vehicle:string;grossKg:number;occupiedCbm?:number}[] }
type CargoWeight = { netWeight: string | number; grossWeight: string | number }

export function invoicePackagingVolume(profile: InvoicePackagingProfile, row: CargoWeight) {
  const weight = Number(profile.cbmPerTonBasis === 'gross' ? row.grossWeight : row.netWeight)
  return Number.isFinite(weight) && weight > 0 && profile.cbmPerTon > 0
    ? Number((weight * profile.cbmPerTon / 1000).toFixed(6)) : undefined
}
