import { useId, useRef, useState } from 'react'

export type FormAppearanceValue = { fontSize: number; font?:'default'|'system'; tone?:'default'|'mist'|'warm'; panelColor?:string; headerColor?:string }
type ColorTarget='panelColor'|'headerColor'
const colorControls=[{key:'panelColor',label:'زمینهٔ پنل'},{key:'headerColor',label:'زمینهٔ هدر فرم'}] as const
const tones={default:'#ffffff',mist:'#edf5f8',warm:'#fcf6ea'}
type EyeDropperConstructor=new()=>{open:()=>Promise<{sRGBHex:string}>}
const validColor=(value?:string):value is string=>typeof value==='string'&&/^#[\da-f]{6}$/i.test(value)

export function appearanceColor(appearance:FormAppearanceValue,target:ColorTarget){
  const value=appearance[target]
  return validColor(value)?value:target==='panelColor'?tones[appearance.tone??'default']??tones.default:tones.default
}

export function foregroundFor(color:string){
  const channels=[1,3,5].map(offset=>parseInt(color.slice(offset,offset+2),16)/255)
    .map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
  const light=.2126*channels[0]+.7152*channels[1]+.0722*channels[2]
  return light>.179?'#000000':'#ffffff'
}

export function FormAppearance({appearance,change,reset,layout}:{
  appearance:FormAppearanceValue; change:(value:FormAppearanceValue)=>void
  reset:()=>void;layout?:{open:()=>void;loaded:boolean;error:string}
}) {
  const id=useId()
  const popup=useRef<HTMLDivElement>(null)
  const [open,setOpen]=useState(false)
  const [sampling,setSampling]=useState(false)
  const [colorError,setColorError]=useState('')
  const eyeDropper=(window as Window & {EyeDropper?:EyeDropperConstructor}).EyeDropper
  function applyColor(target:ColorTarget,color:string){
    if(validColor(color))change({...appearance,[target]:color.toLowerCase()})
  }
  async function sample(target:ColorTarget){
    if(!eyeDropper||sampling)return
    setColorError('');setSampling(true)
    try{const color=await new eyeDropper().open();applyColor(target,color.sRGBHex)}
    catch(error){if(!(error instanceof DOMException&&error.name==='AbortError'))setColorError('نمونه‌برداری رنگ ممکن نشد. از انتخابگر رنگ استفاده کنید.')}
    finally{setSampling(false)}
  }
  return <>
    <button className="form-gear" type="button" aria-label="تنظیمات فرم" title="تنظیمات فرم" aria-expanded={open} aria-controls={id}
      onClick={event=>{
        const panel=popup.current
        if(!panel)return
        if(panel.matches(':popover-open')){panel.hidePopover();return}
        const rect=event.currentTarget.getBoundingClientRect()
        panel.style.setProperty('--settings-left',Math.max(8,Math.min(rect.left,document.documentElement.clientWidth-276))+'px')
        panel.showPopover()
        panel.style.setProperty('--settings-top',Math.max(8,Math.min(rect.bottom+6,window.innerHeight-panel.offsetHeight-8))+'px')
        panel.querySelector('input')?.focus()
      }}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="m10 3-.6 2.5-1.7 1-2.5-.7-2 3.4L5 11v2l-1.8 1.8 2 3.4 2.5-.7 1.7 1L10 21h4l.6-2.5 1.7-1 2.5.7 2-3.4L19 13v-2l1.8-1.8-2-3.4-2.5.7-1.7-1L14 3z"/><circle cx="12" cy="12" r="3"/>
      </svg>
    </button>
    <div className="form-appearance" id={id} ref={popup} popover="auto" role="dialog" aria-label="تنظیمات فرم"
      data-form-settings onToggle={event=>setOpen(event.currentTarget.matches(':popover-open'))}
      onKeyDown={event=>{
        if(event.key==='Escape'){
          event.preventDefault();event.stopPropagation();event.currentTarget.hidePopover()
          event.currentTarget.previousElementSibling instanceof HTMLElement && event.currentTarget.previousElementSibling.focus()
        }
      }}>
      <label>اندازهٔ قلم <input type="range" min="12" max="22" value={appearance.fontSize}
        onChange={e=>change({...appearance,fontSize:+e.target.value})}/></label>
      <label>نوع قلم <select value={appearance.font??'default'} onChange={e=>change({...appearance,font:e.target.value as FormAppearanceValue['font']})}>
        <option value="default">پیش‌فرض</option><option value="system">قلم سیستم</option>
      </select></label>
      {colorControls.map(({key,label})=><div key={key} className="form-color-row">
        <label>{label}<input type="color" aria-label={label} value={appearanceColor(appearance,key)} onChange={event=>applyColor(key,event.currentTarget.value)}/></label>
        {eyeDropper&&<button type="button" className="quiet" aria-label={'قطره‌چکان '+label} disabled={sampling} onClick={()=>void sample(key)}>قطره‌چکان</button>}
      </div>)}
      {colorError&&<p role="status">{colorError}</p>}
      <button type="button" className="quiet" onClick={reset}>بازنشانی ظاهر فرم</button>
      {layout&&<button type="button" className="quiet" disabled={!layout.loaded} title={layout.error}
        onClick={()=>{popup.current?.hidePopover();layout.open()}}>تنظیم چیدمان فیلدها</button>}
      {layout?.error&&<p role="alert">{layout.error}</p>}
    </div>
  </>
}
