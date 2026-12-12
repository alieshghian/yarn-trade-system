import { FormDocumentDialog } from './FormDocumentDialog'
import { useLayoutEffect, useRef } from 'react'
import type { InvoiceContainerLoad } from './invoiceContainerBinding'
import { CompactCargoElevation } from './container-loading/CargoOrthographic'
import type { BlockPlan } from './container-loading/blockTypes'
import { TruckSideProfile } from './TruckSideProfile'
import { StandardContainerSide } from './StandardContainerSide'
import { planCargoBlocks } from './container-loading/blockPlanner'
import { TruckLoadingPreview } from './container-loading/TruckLoadingPreview'
import type { InvoiceTruckLoading } from './container-loading/invoiceTruckLoading'
import { useTruckHeaderBounds } from './container-loading/useTruckHeaderBounds'
import { invoiceEquipmentName, invoiceEquipmentType } from './invoiceShipments'
import './invoiceContainerIndicator.css'

const cargoColors = ['#9c6b36','#537f66','#9a7447','#5d8295']
const displayVolume = (value:number, language:string) => value.toLocaleString(language,{maximumFractionDigits:2})
const empty40Hq = planCargoBlocks({rows:[],verifiedCargoWidthMm:null})

export function InvoiceContainerIndicator({ load, language, perspective = false, plan, invoiceId, onOpen, onCargoSelect, designMode=false,truckLoading,scale40HQ=false,showEquipmentCaption=false }: {
  load:InvoiceContainerLoad|null;language:'fa'|'en'|'zh';perspective?:boolean
  plan?:BlockPlan;invoiceId?:string;onOpen?:()=>void;onCargoSelect?:(rowId:string)=>void;designMode?:boolean
  truckLoading?:InvoiceTruckLoading
  scale40HQ?:boolean
  showEquipmentCaption?:boolean
}) {
  const blueSurface=useRef<HTMLSpanElement>(null)
  const caption=useRef<HTMLSpanElement>(null)
  useTruckHeaderBounds(blueSurface,scale40HQ?'40HQ':false)
  const type = invoiceEquipmentType(undefined, load?.vehicle==='truck' ? 'TRUCK' : load?.equipmentType)
  const name = showEquipmentCaption ? invoiceEquipmentName(type,language) : undefined
  useLayoutEffect(()=>{
    const label=caption.current
    const surface=label?.parentElement
    const art=surface?.querySelector('svg[role=img]')
    if (!label || !surface || !art) return
    const frame=art.querySelector('[data-standard-container-frame],[data-compact-container-frame],[data-simple-container-frame]') ?? art
    const align=()=>{
      const box=surface.getBoundingClientRect(), outline=frame.getBoundingClientRect()
      if (!box.width || !box.height || !outline.width) return
      label.style.left=((outline.right-box.left)*100/box.width)+'%'
      label.style.top=((outline.top-box.top)*100/box.height)+'%'
      label.dataset.aligned='true'
    }
    align()
    const resize=new ResizeObserver(align)
    for (const node of [surface,art,frame]) resize.observe(node)
    return ()=>resize.disconnect()
  },[type,name,plan,Boolean(onOpen)])
  const fa=language==='fa'
  if (!load) return <output className="invoice-load-indicator" data-container-load-indicator="">{fa?'نشانگر موس را روی شمارهٔ کانتینر در جدول ببرید.':'Hover over a container number in the table.'}</output>
  const unmeasured = load.cargo?.filter(row => row.volume===undefined) ?? []
  const unmeasuredText = unmeasured.length ? <small title={unmeasured.map(row=>row.product).join('، ')} data-unmeasured-cargo>
    {fa?'حجم نامشخص':'Volume unavailable'}
  </small> : null
  const equipmentCaption = name && <span ref={caption} data-invoice-equipment-caption={type}>{name}</span>
  if (type==='TRUCK' || type==='40GP' || type==='20GP') {
    const description = [load.number, `${displayVolume(load.volume,language)} / ${displayVolume(load.capacity,language)} CBM`].filter(Boolean).join(' · ')
    const art = type==='TRUCK'
      ? truckLoading ? <TruckLoadingPreview loading={truckLoading} language={language} compact/>
        : <TruckSideProfile language={language} cargo={load.cargo} capacity={load.capacity} onSelect={onCargoSelect}/>
      : <StandardContainerSide type={type} load={load} language={language} onSelect={onCargoSelect}/>
    return <span className="invoice-compact-container invoice-compact-transport" data-container-load-indicator={load.number} data-transport-type={type} title={description}>
      {onOpen ? <button type="button" className="invoice-transport-open" aria-haspopup="dialog" aria-label={description}
        data-invoice-truck-preview-trigger={Boolean(truckLoading)||undefined}
        data-compact-design={truckLoading&&designMode||undefined} tabIndex={truckLoading&&designMode?-1:undefined}
        onClick={event=>{if(!truckLoading||!designMode||event.currentTarget.closest('[data-operational-preview]'))onOpen()}}
        onKeyDown={event=>{if(event.key==='Enter'||event.key===' ')event.stopPropagation()}}>{art}</button> : art}
      {unmeasuredText}{equipmentCaption}
    </span>
  }
  const ratio=load.capacity>0?Math.min(1,load.volume/load.capacity):1
  let edge=202
  const summary=load.groups.filter(group=>group.packaging).map(group=>`${group.packaging} ${displayVolume(group.volume,language)}`).join(' · ')
  const label=(fa?'باز کردن نمای بارگیری کانتینر ':'Open loading preview for ')+load.number
  if (plan && onOpen) return <span ref={blueSurface} className="invoice-compact-container" data-container-load-indicator={load.number} data-transport-type="40HQ">
    <button className="invoice-compact-40hq" type="button" data-compact-design={designMode||undefined} tabIndex={designMode?-1:undefined}
      aria-haspopup="dialog" aria-label={label} title={summary?label+' · '+summary:label}
      onClick={event=>{if(!designMode||event.currentTarget.closest('[data-operational-preview]'))onOpen()}}
      onKeyDown={event=>{
        if (event.key!=='Enter'&&event.key!==' ') return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) event.currentTarget.click()
      }}>
      <CompactCargoElevation plan={plan} language={language} capacity={load.capacity} invoiceId={invoiceId} onCargoSelect={onCargoSelect}/>
    </button>
    {unmeasuredText}{equipmentCaption}
  </span>
  if ((plan || load.standard40Hq) && !perspective) return <span ref={blueSurface} className="invoice-compact-container" data-container-load-indicator={load.number} data-transport-type="40HQ">
    <CompactCargoElevation plan={plan ?? empty40Hq} language={language} capacity={load.capacity}/>
    {unmeasuredText}{equipmentCaption}
  </span>
  const frame = load.equipmentType === '20GP' ? '#a34743' : load.equipmentType === '40GP' ? '#438161' : '#55756b'
  return <output className="invoice-load-indicator" data-container-load-indicator={load.number} data-transport-type={load.equipmentType}>
    <svg viewBox="0 0 228 70" role="img" aria-label={fa?'نمای بار کانتینر، در سمت چپ':'Container loading, door on the left'}>
      {perspective&&<><path d="M20 18L39 6H223L205 18Z" fill="#d9e5df" stroke="#55756b"/><path d="M205 18L223 6V43L205 55Z" fill="#a6bbb3" stroke="#55756b"/></>}
      <rect data-simple-container-frame="" x="19" y="18" width="186" height="37" rx="2" fill="#f3f7f5" stroke={frame} strokeWidth="2"/>
      {load.groups.map((group,index)=>{
        const width=load.volume>0?180*ratio*group.volume/load.volume:0
        edge-=width
        return width>0&&<g key={group.packaging} data-cargo-type={group.packaging}>
          <title>{group.packaging || (fa?'بسته‌بندی':'Packaging')} · {displayVolume(group.volume,language)} CBM</title>
          <rect x={edge} y="25" width={width} height="27" fill={cargoColors[index%cargoColors.length]}/>
          {width>=18&&<path d={`M${edge} 38h${width} M${edge+width/2} 25v27`} stroke="#fff" opacity=".55"/>}
        </g>
      })}
      <path data-container-door="left" d="M19 18L5 23V51L19 55Z" fill={frame} fillOpacity=".3" stroke={frame} strokeWidth="1.5"/>
      <path d="M20 57H204" stroke={frame} strokeWidth="2"/>
    </svg>
    <span>{load.number && <><bdi>{load.number}</bdi> · </>}{displayVolume(load.volume,language)}{load.capacity>0?' / '+displayVolume(load.capacity,language):''} CBM</span>
    {summary&&<small title={summary}>{summary}</small>}{equipmentCaption}
  </output>
}

export function InvoiceContainerPerspective({load,language,onClose}:{load:InvoiceContainerLoad;language:'fa'|'en'|'zh';onClose:()=>void}) {
  return <FormDocumentDialog title={(language==='fa'?'نمای سه‌بعدی کانتینر':'Container perspective')+' — '+load.number} language={language} onClose={onClose}>
    <div data-invoice-container-preview={load.number}><InvoiceContainerIndicator load={load} language={language} perspective/>
      <p>{language==='fa'?'نمای شماتیک بر پایهٔ حجم و نوع بسته‌بندی ثبت‌شده در جدول.':'Schematic based on the recorded volumes and packaging types.'}</p>
    </div>
  </FormDocumentDialog>
}
