import { fieldGroupRect, translateCanvasField, type DesignerCanvas } from '../designer'

// Approximated from the owner's unsaved Laboratory screenshot, at Canvas scale.
const fieldWidths = [
  ['paymentTerms',99],
  ['payer',114],
  ['field.8625c812-66b0-4d45-9252-bd3f7ccab843',147],
] as const

// The 13.6 m loading bay plus the visible cab makes the truck about 15 m
// overall for this comparison. Cargo allocation still uses the measured bay.
export const displayedTruckTo40HQ = 15 / 12
// The owner reduced the enlarged laboratory preview by 10%.
export const purchaseHeader40HQScale = 1.10 * 0.90
const leftHeader = ['internalNumber', 'externalInvoiceNumber', 'field.7bcd04d0-5ee2-41e6-a9ae-0ee4224decdc']
const rightHeader = ['invoiceDate', 'supplierId', ...fieldWidths.map(([id]) => id)]
const indicatorId = 'demo.containerLoadIndicator'
const edgeInset = 20
const previewGap = 16

export function projectPurchaseTransportHeader(canvas:DesignerCanvas) {
  const peers=fieldWidths.map(([id,maxWidth])=>({id,maxWidth,field:canvas.fields[id]}))
  if (peers.some(({field})=>!field)) return canvas
  const ordered=peers.sort((a,b)=>a.field.input.left-b.field.input.left)
  // Use the fixture's order to keep independent custom layouts intact.
  if (ordered[0].id!=='paymentTerms' || ordered[1].id!=='payer') return canvas
  const rightmost=ordered[2].field.input
  let right=rightmost.left+rightmost.width
  const fields={...canvas.fields}
  for (let index=2;index>=0;index--) {
    const {id,maxWidth,field}=ordered[index]
    const {input,label}=field
    const width=Math.min(input.width,maxWidth)
    const left=right-width
    fields[id]={...field,input:{...input,left,width},label:{...label,left,width}}
    if (index>0) {
      const previous=ordered[index-1].field.input
      right=left-Math.max(0,input.left-previous.left-previous.width)
    }
  }
  return {...canvas,fields}
}

export function fitPurchaseTransportHeader(canvas: DesignerCanvas, width: number) {
  const indicator = canvas.fields[indicatorId]
  if (!indicator || [...leftHeader, ...rightHeader].some(id => !canvas.fields[id])) return
  const bounds = (ids: readonly string[]) => ids.map(id => fieldGroupRect(canvas.fields[id]))
  const groupExtent = (ids: readonly string[]) => {
    const rects = bounds(ids)
    const left = Math.min(...rects.map(rect => rect.left))
    const right = Math.max(...rects.map(rect => rect.left + rect.width))
    return { left, right, width:right - left }
  }
  const left = groupExtent(leftHeader)
  const right = groupExtent(rightHeader)
  const previewWidth = width - 2 * (edgeInset + previewGap) - left.width - right.width
  if (previewWidth < indicator.input.width) return
  const fields = {...canvas.fields}
  for (const id of leftHeader) fields[id] = translateCanvasField(fields[id], edgeInset - left.left, 0)
  for (const id of rightHeader) fields[id] = translateCanvasField(fields[id], width - edgeInset - right.right, 0)
  const previewLeft = edgeInset + left.width + previewGap
  fields[indicatorId] = {
    ...indicator,
    input: {...indicator.input, left: previewLeft, width: previewWidth},
    label: {...indicator.label, left:previewLeft, width:previewWidth},
  }
  return { canvas: {...canvas, width, fields, centeredFieldIds: []}, shift: 0, overflowing: false }
}
