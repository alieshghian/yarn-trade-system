import type { CargoItem, ContainerSpec, Dimensions, LoadingResult } from './types.ts'
export type BlockCategory = 'CARTON' | 'SACK' | 'PALLET'
export type BlockEquipment = {
  interior: Dimensions
  capacityCBM: number
  geometry: Record<BlockCategory, {widthMm: number; heightMm: number; lengthsMm?: readonly number[]}>
}
export type CommercialRow = {
  id: string; invoiceRowId: string; product: string; supplier: string; subgroupId?: string
  category: BlockCategory; commercialCBM: number; invoiceId?: string; supplierId?: string; fixedLengthsMm?: readonly number[]; loadingOrder?: number; unloadingOrder?: number
}
export type VirtualSection = {
  id: string; rowId: string; registryId: string; category: BlockCategory
  length: number; width: number | null; height: number
  loadingOrder?: number; unloadingOrder?: number
}
export type SectionPlacement = VirtualSection & { x: number; y: number; z: number }
export type BlockPlan = {
  registryVersion: string; status: 'advisory' | 'invalid-input'
  rows: (CommercialRow & { targetLengthMm: number; lengthsMm: number[]; allocatedLengthMm: number; allocatedPlanningCBM: number; deviationCBM: number; cumulativeResidualMm: number; unallocatedCommercialCBM: number; physicalBoundingCBM: number | null })[]
  placements: SectionPlacement[]
  unplaced: { sectionId: string; rowId: string; reason: string }[]
  remainingLengthMm: number; requestedOperationalRatio: number
  visualBoundingCBM: number | null
  physical: LoadingResult | null
  errors: string[]; warnings: string[]
}
export type BlockPlanInput = {
  rows: readonly CommercialRow[]
  equipment?: BlockEquipment
  /** Optional prior visual plan, used only to break ties at the best feasible total. */
  previousPlacements?: readonly SectionPlacement[]
  /** Null means unknown, never the container's full internal width by default. */
  verifiedCargoWidthMm: number | null
  palletSingleHeightMm?: number
  physical?: { container: ContainerSpec; cargo: readonly CargoItem[] }
}
