import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react'
import {designerDraftForEditor} from '../components/base-form/formDocumentDesigner'
import {fitDesignerCanvasToViewportWithHysteresis,type DesignerCanvas} from '../components/base-form/designer'
import {recoverRegisteredDesign} from '../components/base-form/formDesignServerReleases'
import delivery from './yarn-purchase-phase1-delivery.json'

type Slot={source:string;content:ReactNode}
export function InvoiceHeaderCanvas({slots,editing,referenceCanvas}:{slots:Slot[];editing:boolean;referenceCanvas?:DesignerCanvas}){
  const [resolvedCanvas,setCanvas]=useState<DesignerCanvas>()
  const canvas=referenceCanvas??resolvedCanvas
  const [width,setWidth]=useState(0)
  const [failure,setFailure]=useState('')
  const root=useRef<HTMLDivElement>(null)
  const overflowing=useRef(false)
  useEffect(()=>{
    if(referenceCanvas)return
    const request=new AbortController()
    const source=delivery.source
    void recoverRegisteredDesign(source.formId,{expected:source,signal:request.signal}).then(form=>{
      if(!form)throw Error('طرح مرجع سربرگ خرید در دسترس نیست.')
      const section=form.form.schema.sections.find(s=>s.kind==='editor')
      const resolved=designerDraftForEditor(form.designerHistory.present,form.form.schema,section?.id).canvas
      if(!resolved)throw Error('چیدمان سربرگ در طرح مرجع موجود نیست.')
      if(!request.signal.aborted)setCanvas(resolved)
    }).catch(e=>{if(!request.signal.aborted)setFailure(e.message)})
    return ()=>request.abort()
  },[referenceCanvas])
  useLayoutEffect(()=>{
    const el=root.current
    if(!el)return
    const measure=()=>setWidth(el.clientWidth)
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  const projected=canvas&&fitDesignerCanvasToViewportWithHysteresis(canvas,width,Object.keys(canvas.fields),overflowing.current)
  useLayoutEffect(()=>{overflowing.current=projected?.overflowing??false},[projected?.overflowing])
  const height=canvas?Math.max(...Object.values(canvas.fields).map(f=>f.input.top+f.input.height)):205
  return <div className="invoice-sale-editor"><div ref={root} className="invoice-header-viewport">
    <div className="invoice-sale-header" data-entry-grid data-entry-active={editing} data-positioned={Boolean(projected)} style={projected?{width:projected.canvas.width,height}:undefined}>
    {slots.map(({source,content})=>{
      const field=canvas?.fields[source]
      const style:CSSProperties|undefined=field&&projected?{
        position:'absolute',left:field.input.left+projected.shift,top:field.input.top,width:field.input.width,height:field.input.height,
        ...(field.label?{
          '--invoice-label-left':`${field.label.left-field.input.left}px`,
          '--invoice-label-top':`${field.label.top-field.input.top}px`,
          '--invoice-label-width':`${field.label.width}px`,
          '--invoice-label-height':`${field.label.height}px`,
        }:{}),
      }:undefined
      return <div key={source} className="invoice-header-slot" data-field-id={source} data-enter-target={source==='invoiceDate'?'supplierId':undefined} style={style}>{content}</div>
    })}</div></div>{failure&&<small role="alert">{failure}</small>}</div>
}
