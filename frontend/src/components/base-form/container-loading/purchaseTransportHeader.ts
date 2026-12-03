import type { DesignerCanvas } from '../designer'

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
