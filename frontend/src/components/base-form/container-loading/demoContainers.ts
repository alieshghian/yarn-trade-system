import { invoiceLoadingRows } from './invoiceAdapter.ts'
import { planCargoBlocks } from './blockPlanner.ts'
import { visualCapacityCbm, visualLengthMm } from './blockRegistry.ts'
import type { BlockPlanInput, CommercialRow } from './blockTypes.ts'

export type DemoContainer = {
  number: string; type: '20GP' | '40GP' | '40HC' | 'TRUCK'; capacity?: number
  finalized?: boolean; billOfLadingConfirmed?: boolean; priorCbm?: number
  priorAllocations?: CommercialRow[]
}
type Row = Record<string, string | number>
export const defaultDemoContainer = (number: string): DemoContainer => ({ number, type: '40HC', capacity: visualCapacityCbm })
const priorLengths = [400, 400, 400, 400, 400]
const continuation: DemoContainer = {
  ...defaultDemoContainer('DEMO 40HQ-02'),
  priorAllocations: [{ id: 'prior:demo-invoice-01:1', invoiceId: 'demo-invoice-01', invoiceRowId: '1', supplierId: 'demo-supplier-02', supplier: 'تأمین‌کننده نمونه', product: 'نخ نمونه', category: 'SACK', commercialCBM: visualCapacityCbm * 2000 / visualLengthMm, fixedLengthsMm: priorLengths }],
}
export function invoiceDemoContainers(saved?: readonly DemoContainer[]) {
  const containers = saved ?? [defaultDemoContainer('CNU 482193-4')]
  return containers.some(container => container.number === continuation.number) ? containers : [...containers, continuation]
}
export function planDemoContainer(container: DemoContainer, rows: readonly Row[], supplier: string, invoiceId: string, width: number | null, previous?: BlockPlanInput['previousPlacements'], palletSingleHeightMm?: number) {
  const adapted = invoiceLoadingRows(rows, container.number, supplier)
  return planAdaptedContainer(container, adapted, invoiceId, width, previous, palletSingleHeightMm)
}
export function planAdaptedContainer(container: DemoContainer, adapted: ReturnType<typeof invoiceLoadingRows>, invoiceId: string, width: number | null, previous?: BlockPlanInput['previousPlacements'], palletSingleHeightMm?: number) {
  const prior = container.priorAllocations ?? []
  const plan = planCargoBlocks({ rows: [...prior, ...adapted.cargo.map(row => ({ ...row, invoiceId, supplierId: row.supplier || 'demo-supplier' }))], verifiedCargoWidthMm: width, previousPlacements: previous, palletSingleHeightMm })
  const loadedCbm = visualCapacityCbm * (visualLengthMm - plan.remainingLengthMm) / visualLengthMm
  const requestedCbm = plan.rows.reduce((sum, row) => sum + row.commercialCBM, 0)
  return { containerId: container.number, containerType: container.type, capacityCbm: visualCapacityCbm, loadedCbm, requestedCbm, remainingCbm: visualCapacityCbm * plan.remainingLengthMm / visualLengthMm, allocations: plan.rows, previousCbm: plan.rows.slice(0, prior.length).reduce((sum, row) => sum + row.allocatedPlanningCBM, 0), plan, warnings: adapted.warnings }
}
