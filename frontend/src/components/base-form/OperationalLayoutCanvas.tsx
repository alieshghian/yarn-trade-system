import {useEffect,useRef,type ReactNode} from 'react'
import type {Language} from '../../i18n'

export {operationalLayoutUrl} from '../../laboratoryPreview'
export type OperationalMenuForm={route:string;title:string;preview:string}

export function OperationalLayoutCanvas({route,language,children}:{route:string;language:Language;children:ReactNode}){
  return <div className="operational-layout-canvas" data-live-operational-form={route}
    aria-label={language==='fa'?'نسخهٔ عملیاتی برای آزمایش':'Operational form for testing'}>{children}</div>
}

export function OperationalMenuLayouts({forms,language,active,onActive}:{
  forms:OperationalMenuForm[];language:Language;active:string;onActive:(route?:string)=>void
}){
  const frame=useRef<HTMLIFrameElement>(null)
  const form=forms.find(item=>item.route===active)
  const fa=language==='fa'
  useEffect(()=>{
    function receive(event:MessageEvent){
      if(event.origin!==location.origin||event.source!==frame.current?.contentWindow||event.data?.route!==active)return
      if(event.data.type==='close-operational-layout')onActive('')
      if (event.data.type === 'laboratory-approved-purchase' && (active === 'commerce' || active.startsWith('commerce:'))) {
        const source = frame.current?.contentWindow
        void import('../../forms/YarnPurchaseRegisteredPreview').then(page => page.prepareInvoiceDesign(AbortSignal.timeout(30_000)))
          .then(snapshot => source?.postMessage({ type: 'laboratory-approved-purchase-result', snapshot }, location.origin))
          .catch(() => source?.postMessage({ type: 'laboratory-approved-purchase-result' }, location.origin))
      }
    }
    window.addEventListener('message',receive)
    return ()=>window.removeEventListener('message',receive)
  },[active,onActive])
  return <section className="laboratory-menu-layouts" data-operational-layouts dir={fa?'rtl':'ltr'}>
    <header><strong>{fa?'آزمایش نسخهٔ عملیاتی':'Operational form test'}</strong>
      <label><span className="sr-only">{fa?'انتخاب فرم':'Select form'}</span>
        <select value={active} onChange={event=>onActive(event.target.value)}>
          <option value="">{fa?'انتخاب فرم…':'Select a form…'}</option>
          {forms.map(item=><option key={item.route} value={item.route}>{item.title}</option>)}
        </select>
      </label>
      <button type="button" onClick={()=>onActive(undefined)}>{fa?'بازگشت به مدیریت فرم‌ها':'Back to form management'}</button>
    </header>
    {form&&<iframe key={active} ref={frame} title={form.title} src={form.preview} data-operational-layout-frame/>}
  </section>
}
