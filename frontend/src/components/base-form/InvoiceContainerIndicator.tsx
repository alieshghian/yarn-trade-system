import { FormDocumentDialog } from './FormDocumentDialog'
import type { InvoiceContainerLoad } from './invoiceContainerBinding'
import { CompactCargoElevation } from './container-loading/CargoOrthographic'
import type { BlockPlan } from './container-loading/blockTypes'
import './invoiceContainerIndicator.css'

const cargoColors = ['#9c6b36','#537f66','#9a7447','#5d8295']
const displayVolume = (value:number, language:string) => value.toLocaleString(language,{maximumFractionDigits:2})

export function InvoiceContainerIndicator({ load, language, perspective = false, plan, invoiceId, onOpen, onCargoSelect, designMode=false }: {
  load:InvoiceContainerLoad|null;language:'fa'|'en'|'zh';perspective?:boolean
  plan?:BlockPlan;invoiceId?:string;onOpen?:()=>void;onCargoSelect?:(rowId:string)=>void;designMode?:boolean
}) {
  const fa=language==='fa'
  if (!load) return <output className="invoice-load-indicator" data-container-load-indicator="">{fa?'نشانگر موس را روی شمارهٔ کانتینر در جدول ببرید.':'Hover over a container number in the table.'}</output>
  const ratio=load.capacity>0?Math.min(1,load.volume/load.capacity):1
  let edge=202
  const summary=load.groups.filter(group=>group.packaging).map(group=>`${group.packaging} ${displayVolume(group.volume,language)}`).join(' · ')
  const label=(fa?'باز کردن نمای بارگیری کانتینر ':'Open loading preview for ')+load.number
  if (plan && onOpen) return <span className="invoice-compact-container" data-container-load-indicator={load.number}>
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
  </span>
  return <output className="invoice-load-indicator" data-container-load-indicator={load.number}>
    <svg viewBox="0 0 228 70" role="img" aria-label={fa?'نمای بار کانتینر، در سمت چپ':'Container loading, door on the left'}>
      {perspective&&<><path d="M20 18L39 6H223L205 18Z" fill="#d9e5df" stroke="#55756b"/><path d="M205 18L223 6V43L205 55Z" fill="#a6bbb3" stroke="#55756b"/></>}
      <rect x="19" y="18" width="186" height="37" rx="2" fill="#f3f7f5" stroke="#55756b"/>
      {load.groups.map((group,index)=>{
        const width=load.volume>0?180*ratio*group.volume/load.volume:0
        edge-=width
        return width>0&&<g key={group.packaging} data-cargo-type={group.packaging}>
          <title>{group.packaging || (fa?'بسته‌بندی':'Packaging')} · {displayVolume(group.volume,language)} CBM</title>
          <rect x={edge} y="25" width={width} height="27" fill={cargoColors[index%cargoColors.length]}/>
          {width>=18&&<path d={`M${edge} 38h${width} M${edge+width/2} 25v27`} stroke="#fff" opacity=".55"/>}
        </g>
      })}
      <path data-container-door="left" d="M19 18L9 23V51L19 55Z" fill="#c1d4cb" stroke="#55756b"/>
      <path d="M20 57H204" stroke="#55756b" strokeWidth="2"/>
    </svg>
    <span><bdi>{load.number}</bdi> · {displayVolume(load.volume,language)}{load.capacity>0?' / '+displayVolume(load.capacity,language):''} CBM</span>
    {summary&&<small title={summary}>{summary}</small>}
  </output>
}

export function InvoiceContainerPerspective({load,language,onClose}:{load:InvoiceContainerLoad;language:'fa'|'en'|'zh';onClose:()=>void}) {
  return <FormDocumentDialog title={(language==='fa'?'نمای سه‌بعدی کانتینر':'Container perspective')+' — '+load.number} language={language} onClose={onClose}>
    <div data-invoice-container-preview={load.number}><InvoiceContainerIndicator load={load} language={language} perspective/>
      <p>{language==='fa'?'نمای شماتیک بر پایهٔ حجم و نوع بسته‌بندی ثبت‌شده در جدول.':'Schematic based on the recorded volumes and packaging types.'}</p>
    </div>
  </FormDocumentDialog>
}
