import {planCargoBlocks} from './blockPlanner.ts'
import {blockRegistry} from './blockRegistry.ts'
import type {BlockEquipment, CommercialRow} from './blockTypes.ts'

export const truckLimits = Object.freeze({lengthMm: 13600, capacityCBM: 80, grossKg: 22000})
export const truckReference = Object.freeze({
  asset: new URL('./assets/laboratory/TRUCK_APPROVED_FINAL_REFERENCE.png',import.meta.url).href,
  width: 1916,
  height: 821,
  cargo: Object.freeze({x: 49, y: 155, width: 1589, height: 343}),
})

export type TruckLaboratoryRow = CommercialRow & {grossKg: number | null}
export type TruckMeasurements = {widthMm: number; heightMm: number; cartonBlockWidthMm: number}
export const truckLaboratoryMeasurements = Object.freeze({widthMm:2450,heightMm:2800,cartonBlockWidthMm:2200})

const sack = {layers: 11, layerHeightMm: 200, depthCount: 4, depthMm: 600} as const
const palletLengths = Object.freeze([1100, 1150, 1200, 1250, 1300])
const isPositiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0

export function planLaboratoryTruck(rows: readonly TruckLaboratoryRow[], measurements: TruckMeasurements) {
  const {widthMm, heightMm, cartonBlockWidthMm} = measurements
  const errors: string[] = []
  const grossKg = rows.every(row => typeof row.grossKg === 'number' && Number.isFinite(row.grossKg) && row.grossKg > 0)
    ? rows.reduce((total, row) => total + row.grossKg!, 0)
    : null
  const commercialCBM = rows.reduce((total, row) => total + row.commercialCBM, 0)
  if (grossKg === null) errors.push('GROSS_WEIGHT_REQUIRED')
  if (grossKg !== null && grossKg > truckLimits.grossKg) errors.push('GROSS_WEIGHT_LIMIT')
  if (commercialCBM > truckLimits.capacityCBM + 1e-9) errors.push('COMMERCIAL_CBM_LIMIT')
  if (rows.some(row => !Number.isFinite(row.commercialCBM) || row.commercialCBM <= 0)) errors.push('ROW_CBM_REQUIRED')
  const hasCartons = rows.some(row => row.category === 'CARTON' && row.commercialCBM > 0)
  const validDimensions = isPositiveInteger(widthMm) && isPositiveInteger(heightMm) &&
    (!hasCartons || isPositiveInteger(cartonBlockWidthMm))
  if (!validDimensions) errors.push('MEASUREMENTS_REQUIRED')

  const equipment: BlockEquipment = {
    interior: {length: truckLimits.lengthMm, width: widthMm, height: heightMm},
    capacityCBM: truckLimits.capacityCBM,
    geometry: {
      SACK: {widthMm: sack.depthCount * sack.depthMm, heightMm: sack.layers * sack.layerHeightMm},
      CARTON: {widthMm: cartonBlockWidthMm, heightMm: blockRegistry.CARTON.heightMm},
      PALLET: {widthMm: blockRegistry.PALLET.widthMm!, heightMm: blockRegistry.PALLET.heightMm, lengthsMm: palletLengths},
    },
  }
  const plan = validDimensions ? planCargoBlocks({rows, verifiedCargoWidthMm: null, equipment}) : null
  if (plan) {
    errors.push(...plan.errors)
    if (plan.unplaced.length) errors.push('UNPLACED_SECTIONS')
    if (plan.rows.some(row => row.commercialCBM > 0 && row.allocatedLengthMm === 0)) errors.push('ROW_WITHOUT_BLOCK')
  }
  if (!rows.length) errors.push('CARGO_REQUIRED')
  return {equipment, plan, commercialCBM, grossKg, errors, canConfirm: errors.length === 0}
}
