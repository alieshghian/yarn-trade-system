import { useLayoutEffect, type RefObject } from 'react'
import { compactContainerAspect } from './compactContainerBounds'
import { displayedTruckTo40HQ, purchaseHeader40HQScale } from './purchaseTransportHeader'

export const truckHeaderViewBox = {top:94,width:1916,height:594}

/** Project into the available gap while preserving every saved field rectangle. */
export function useTruckHeaderBounds(ref:RefObject<HTMLElement|null>, preview:'TRUCK'|'40HQ'|false) {
  useLayoutEffect(()=>{
    if (!preview) return
    const surface=ref.current
    const field=surface?.closest<HTMLElement>('[data-compact-container-field]')
    const input=surface?.closest<HTMLElement>('.designer-input-part')
    const canvas=field?.closest<HTMLElement>('.laboratory-form-grid.has-fixed-geometry')
    if (!field || !input || !canvas) return
    const control=(name:string)=>canvas.querySelector<HTMLElement>(`[data-invoice-loading-peer="${name}"] .designer-input-part`)
    const attachments=control('attachments'), terms=control('paymentTerms'), payer=control('payer')
    const label=field.querySelector<HTMLElement>('.designer-label-part')
    if (!attachments || !terms || !payer || !label) return

    const properties=['--truck-header-left','--truck-header-width','--truck-header-height','--truck-header-caption-y']
    const update=()=>{
      const base=input.getBoundingClientRect()
      const cssWidth=parseFloat(getComputedStyle(input).width)
      const scale=base.width/cssWidth
      if (!Number.isFinite(scale) || scale<=0) return
      const payment=terms.getBoundingClientRect(), obligor=payer.getBoundingClientRect()
      const sides=[attachments.getBoundingClientRect(),payment].sort((a,b)=>a.left-b.left)
      const gap=Math.max(0,Math.max(payment.left,obligor.left)-Math.min(payment.right,obligor.right))
      const available=(sides[1].left-sides[0].right-2*gap)/scale
      if (available <= 0) {
        delete field.dataset.truckHeaderSized
        return
      }
      const notice = preview === '40HQ' ? surface?.querySelector<HTMLElement>('[data-unmeasured-cargo]') : undefined
      const footer = notice ? notice.offsetHeight + 3 : 0
      const aspect = preview === 'TRUCK' ? truckHeaderViewBox.width / truckHeaderViewBox.height : compactContainerAspect
      const requestedWidth = preview === 'TRUCK' ? available : available / displayedTruckTo40HQ * purchaseHeader40HQScale
      const usableHeight = Math.max(base.height / scale, (base.bottom - canvas.getBoundingClientRect().top - label.offsetHeight - 8) / scale)
      const width = Math.min(available, requestedWidth, Math.max(0, usableHeight - footer) * aspect)
      const height = width / aspect
      const left=(sides[0].right+gap-base.left)/scale+(available-width)/2
      const captionY=Math.min(0,(base.bottom-label.getBoundingClientRect().bottom)/scale-height-footer-3)
      for (const [index,value] of [left,width,height,captionY].entries()) {
        const px=value.toFixed(3)+'px'
        if (field.style.getPropertyValue(properties[index])!==px) field.style.setProperty(properties[index],px)
      }
      field.dataset.truckHeaderSized='true'
    }
    update()
    const resize=new ResizeObserver(update)
    const position=new MutationObserver(update)
    for (const node of [canvas,input,label,attachments,terms,payer]) {
      resize.observe(node)
      position.observe(node,{attributeFilter:['style','class']})
    }
    return ()=>{
      resize.disconnect()
      position.disconnect()
      delete field.dataset.truckHeaderSized
      for (const property of properties) field.style.removeProperty(property)
    }
  },[preview,ref])
}
