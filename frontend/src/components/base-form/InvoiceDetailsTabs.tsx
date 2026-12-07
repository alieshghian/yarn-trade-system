import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ContainerLoadPreview, type DemoContainer } from './ContainerLoadPreview'
import { invoiceDemoContainers, defaultDemoContainer } from './container-loading/demoContainers'
import type { LoadingHistory } from './container-loading/InvoiceBlockPreview'
import type { DemoGridSettings } from './LaboratoryEntryGrid'
import {designerActionLabel,designerActionStyle,designerActionTextStyle,designerResizeHandles,type DesignerDraft,type DesignerResizeHandle} from './designer'
import type {FormSchemaSection} from './formSchema'
import type {BaseFormAction} from './types'
import './invoiceDetailsTabs.css'

export type InvoiceTabDesign = {
  selected: readonly string[]
  onSelect: (id:string,toggle:boolean)=>void
  onResize: (event:PointerEvent<HTMLElement>,id:string,edge:DesignerResizeHandle)=>void
  onResizeKey: (button:HTMLElement,id:string,edge:DesignerResizeHandle,dx:number,dy:number)=>void
  onMoveAction?: (event:PointerEvent<HTMLButtonElement>, id:string)=>void
  onMoveActionKey?: (handle:HTMLButtonElement, id:string, direction:'left'|'right')=>void
  onMoveSummary?: (event:PointerEvent<HTMLButtonElement>)=>void
  onMoveSummaryKey?: (dy:number)=>void
}

export function invoiceDetailTabAction(section:Pick<FormSchemaSection,'id'|'title'>):BaseFormAction {
  return {id:'invoice-detail-tab.'+section.id,code:'',label:section.title??{fa:section.id,en:section.id,zh:section.id},required:true}
}

type DetailsDemo=DemoGridSettings & {containers?:DemoContainer[]}

export function InvoiceDetailsTabs({ tabs, renderContent, gridSectionId, language, draft, design }: {
  tabs: Pick<FormSchemaSection,'id'|'title'>[]; draft:DesignerDraft; design?:InvoiceTabDesign; renderContent:(id:string)=>ReactNode
  gridSectionId?:string; language:'fa'|'en'|'zh'
}) {
  const [active,setActive]=useState(()=>tabs.find(tab=>tab.id==='demo.documents')?.id??tabs[0]?.id)
  const [open,setOpen]=useState(false)
  const triggers=useRef<Record<string,HTMLButtonElement|null>>({})
  const tabsRoot=useRef<HTMLDivElement>(null)
  const [grid,setGrid]=useState<HTMLElement|null>(null)
  const fa=language==='fa'
  const selected=tabs.find(tab=>tab.id===active)
  const caption=(tab:Pick<FormSchemaSection,'id'|'title'>)=>designerActionLabel(draft,invoiceDetailTabAction(tab),language)
  useLayoutEffect(()=>{
    const composition=tabsRoot.current?.closest('.form-document-composition')
    setGrid(composition?.querySelector<HTMLElement>(`.form-document-grid[data-document-section-id="${CSS.escape(gridSectionId??'')}"]`)??null)
  },[gridSectionId,active,open])
  const close=()=>{setOpen(false);if(active)triggers.current[active]?.focus({preventScroll:true})}
  return <div ref={tabsRoot} className="invoice-details-tabs" dir={fa?"rtl":"ltr"}>
    <div role="tablist" aria-label={fa?"جزئیات فاکتور":"Invoice details"} className="invoice-details-tabbar" data-designer-action-group="">
      {tabs.map((tab,index)=>{
        const action=invoiceDetailTabAction(tab)
        const selectedForDesign=design?.selected.includes(action.id)
        return <span key={tab.id} role="presentation" data-action-id={action.id} data-section-id={tab.id}
          className={'invoice-detail-tab laboratory-action-button'+(selectedForDesign?' designer-part-selected':'')}
          style={designerActionStyle(draft,action.id) as CSSProperties}>
          <button ref={node=>{triggers.current[tab.id]=node}} type="button" role="tab" id={'details-tab-'+tab.id}
            aria-selected={active===tab.id} aria-controls={open&&active===tab.id?'details-panel-'+tab.id:undefined}
            onClick={event=>{
              const toggle=event.ctrlKey||event.metaKey
              design?.onSelect(action.id,toggle)
              if(design&&toggle)return
              setOpen(!open||active!==tab.id)
              setActive(tab.id)
            }}
            onKeyDown={event=>{
              if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
              event.preventDefault();event.stopPropagation()
              const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+((event.key==='ArrowLeft')===fa?1:-1)+tabs.length)%tabs.length
              setActive(tabs[next].id);setOpen(true);triggers.current[tabs[next].id]?.focus({preventScroll:true})
            }}><span style={designerActionTextStyle(draft,action.id,language)}>{caption(tab)}</span></button>
          {design&&selectedForDesign&&designerResizeHandles.map(edge=><button type="button" key={edge}
            className={`designer-edge-handle designer-edge-${edge}`} aria-label={(fa?'تغییر اندازهٔ تب ':'Resize tab ')+caption(tab)+' '+edge}
            onClick={event=>{event.preventDefault();event.stopPropagation()}} onPointerDown={event=>design.onResize(event,action.id,edge)}
            onKeyDown={event=>{
              const step=event.shiftKey?10:1
              const dx=edge.includes('left')||edge.includes('right')?(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0):0
              const dy=edge.includes('top')||edge.includes('bottom')?(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0):0
              const button=triggers.current[tab.id]
              if(!button||(!dx&&!dy))return
              event.preventDefault();event.stopPropagation();design.onResizeKey(button,action.id,edge,dx,dy)
            }}/>)}
        </span>
      })}
    </div>
    {open&&selected&&grid&&createPortal(<section dir={fa?"rtl":"ltr"} className="invoice-details-overlay" role="dialog" aria-modal="false" aria-labelledby={'details-tab-'+selected.id} onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();close()}}}>
      <header><strong>{caption(selected)}</strong><button type="button" onClick={close} aria-label={fa?"بستن جزئیات":"Close details"}>{fa?"× بستن":"× Close"}</button></header>
      <div className="invoice-details-content" role="tabpanel" id={'details-panel-'+selected.id} aria-labelledby={'details-tab-'+selected.id}>{renderContent(selected.id)}</div>
    </section>,grid)}
  </div>
}

export function InvoiceContainerDetails({demo,onChange,language,readOnly=false,loadingHistory}:{demo:DetailsDemo;loadingHistory?:LoadingHistory;onChange:(value:DetailsDemo)=>void;language:'fa'|'en'|'zh';readOnly?:boolean}) {
  const containers=invoiceDemoContainers(demo.containers)
  const numbers=[...new Set([...containers.map(item=>item.number),...demo.rows.map(row=>String(row.containerNumber??'').trim()).filter(Boolean)])]
  const [selection,setSelection]=useState('')
  const number=numbers.includes(selection)?selection:numbers[0]
  if(!number)return <p>هنوز کانتینری انتخاب نشده است.</p>
  const container:DemoContainer=containers.find(item=>item.number===number)??{number,type:'40HC',capacity:68}
  const currentCbm=demo.rows.filter(row=>row.containerNumber===number).reduce((sum,row)=>sum+(demo.operational
    ? Number(row.cbm)||0 : Math.round(Number(row.packageCount||0)*(row.packaging==='کارتن'?.12:.10)*100)/100),0)
  return <div className="invoice-container-details"><label>کانتینر <select aria-label="کانتینر جزئیات" value={number} onChange={event=>setSelection(event.target.value)}>{numbers.map(value=><option key={value}>{value}</option>)}</select></label><ContainerLoadPreview embedded readOnly={readOnly} language={language} container={container} currentCbm={currentCbm} onClose={()=>{}} onChange={value=>onChange({...demo,containers:[...containers.filter(item=>item.number!==value.number),value]})}/></div>
}
