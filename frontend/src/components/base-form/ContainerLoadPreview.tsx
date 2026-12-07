import { TruckSideProfile } from './TruckSideProfile'
import { TruckLoadingPreview } from './container-loading/TruckLoadingPreview'
import type { InvoiceTruckLoading } from './container-loading/invoiceTruckLoading'
import { StandardContainerSide } from './StandardContainerSide'
import { useState } from 'react'
import { FormDocumentDialog } from './FormDocumentDialog'
import { containerModelLabel, emptyContainerModels, type ContainerModelId } from './emptyContainerModels'
import { InvoiceBlockDetails, InvoiceBlockPreview, type InvoiceBlockPresentation, type LoadingHistory } from './container-loading/InvoiceBlockPreview'
import type { DemoContainer } from './container-loading/demoContainers'
import { invoiceContainerIndicatorDefaults, invoiceContainerLoad } from './invoiceContainerBinding'
import './emptyContainerModels.css'

export type { DemoContainer } from './container-loading/demoContainers'

/** Preview never mutates the invoice or approved assets. */
export function ContainerLoadPreview({ container, currentCbm, onClose, language, embedded=false, loadingRows, supplier='', invoiceId, loadingHistory, presentation,truckLoading }: {
  container:DemoContainer; currentCbm:number; onChange:(value:DemoContainer)=>void; onClose:()=>void; language:'fa'|'en'|'zh'; readOnly?:boolean; embedded?:boolean
  loadingRows?:readonly Record<string,string|number>[]; supplier?:string; invoiceId?:string; loadingHistory?:LoadingHistory
  presentation?:InvoiceBlockPresentation
  truckLoading?:InvoiceTruckLoading
}) {
  const [selectedId,setSelectedId]=useState<ContainerModelId>(container.type==='TRUCK'?'40HC':container.type)
  const selected=emptyContainerModels.find(model=>model.id===selectedId)!
  const fa=language==='fa'
  if (container.type==='TRUCK') {
    const title=fa?'پیش‌نمایش کامیون':'Truck preview'
    const content=<section className="empty-container-preview" data-transport-type="TRUCK" dir={fa?'rtl':'ltr'}>
      {truckLoading?<TruckLoadingPreview loading={truckLoading} language={language}/>:<><TruckSideProfile language={language} capacity={container.capacity}
        cargo={invoiceContainerLoad(loadingRows?.filter(row=>row.transportMode==='ROAD') ?? [],container.number,invoiceContainerIndicatorDefaults,container.capacity??80)?.cargo}/>
      <p dir="ltr"><bdi>{currentCbm.toLocaleString(language,{maximumFractionDigits:3})}</bdi>{container.capacity!==undefined&&<> / <bdi>{container.capacity}</bdi></>} CBM</p></>}
    </section>
    return embedded?content:<FormDocumentDialog panelClassName="container-loading-dialog" title={`${title} — ${container.number}`} language={language} onClose={onClose}>{content}</FormDocumentDialog>
  }
  const approval=(approved:boolean)=>approved?(fa?'تأییدشده — قفل':'Approved — locked'):(fa?'پیشنهاد بصری — در انتظار تأیید':'Visual candidate — pending approval')
  const content=<div className="empty-container-preview" dir={fa?'rtl':'ltr'}>
    {!loadingRows && <p>{fa?'مرحلهٔ ۱: مدل‌های خالی کانتینر؛ انتخاب زیر فقط برای پیش‌نمایش است.':'Stage 1: empty container models. Selection is for preview only.'}</p>}
    <div className="empty-container-models" role="group" aria-label={fa?'انتخاب مدل خالی کانتینر':'Select empty container model'}>
      {emptyContainerModels.map(model=><button type="button" key={model.id} aria-pressed={model.id===selectedId} onClick={()=>setSelectedId(model.id)}>
        <strong dir="ltr">{containerModelLabel(model.id)} — {model.label}</strong>
        <img src={model.assetUrl} alt={`${containerModelLabel(model.id)} — ${fa?'کانتینر خالی':'empty container'} — ${model.color}`} />
        <span>{approval(model.approved)}</span>
        <small dir="ltr">{model.filename}</small>
      </button>)}
    </div>
    <section aria-label={fa?'مشخصات مدل انتخاب‌شده':'Selected model dimensions'}>
      <h3 dir="ltr">{containerModelLabel(selected.id)} — {selected.label}</h3>
      <p>{approval(selected.approved)}</p>
      <table><caption>{fa?'ابعاد مرجع برحسب متر؛ طول × عرض × ارتفاع':'Reference dimensions in meters; length × width × height'}</caption><tbody>
        <tr><th>{fa?'بیرونی':'External'}</th><td dir="ltr">{selected.external.length} × {selected.external.width} × {selected.external.height} m</td></tr>
        <tr><th>{fa?'داخلی':'Internal'}</th><td dir="ltr">{selected.internal.length} × {selected.internal.width} × {selected.internal.height} m</td></tr>
        <tr><th>{fa?'دهانهٔ در — عرض × ارتفاع':'Door opening — width × height'}</th><td dir="ltr">{selected.doorOpening.width} × {selected.doorOpening.height} m</td></tr>
        <tr><th>{fa?'حجم اسمی داخلی':'Nominal internal volume'}</th><td dir="ltr">{selected.nominalInternalCBM} m³</td></tr>
      </tbody></table>
    </section>
    <p>{fa?'این تصاویر دوبعدی، مدل سه‌بعدیِ مقیاس‌دار نیستند. ابعاد عددی از فایل مرجع خوانده می‌شوند و مشخصات واقعی تجهیز ممکن است متفاوت باشد.':'These bitmaps are not metrically calibrated 3D models. Dimensions come from the supplied reference; actual equipment may differ.'}</p>
    {!loadingRows && <p>{fa?'در این مرحله بار، چیدمان و ظرفیت عملی محاسبه نمی‌شود. مدل سه‌بعدی و تنظیمات ظرفیت به مرحلهٔ بعد موکول شده‌اند.':'No cargo, packing or practical-capacity calculations in this stage. Scalable geometry and capacity configuration are deferred.'}</p>}
  </div>
  if (loadingRows) {
    const standardLoad = container.type === '40HC' ? null : invoiceContainerLoad(loadingRows,container.number,invoiceContainerIndicatorDefaults,container.capacity ?? 0)
    const loadingContent=<div className="empty-container-preview" data-40hq-invoice-preview={container.type === '40HC' ? container.number : undefined}>
      {container.type==='40HC'
        ? presentation?<InvoiceBlockDetails presentation={presentation} container={container} directOnly printContext={{language,supplier}}/>
          : <InvoiceBlockPreview rows={loadingRows} containerNumber={container.number} supplier={supplier} container={container} invoiceId={invoiceId} history={loadingHistory}/>
        : <>{standardLoad && <><StandardContainerSide type={container.type} load={standardLoad} language={language}/>
            <p dir="ltr">{standardLoad.volume.toLocaleString(language,{maximumFractionDigits:2})} / {standardLoad.capacity} CBM</p></>}{content}</>}
    </div>
    return embedded?loadingContent:<FormDocumentDialog panelClassName="container-loading-dialog" title={`${fa?'پیش‌نمایش بارگیری کانتینر':'Container loading preview'} — ${container.number}`} language={language} onClose={onClose}>{loadingContent}</FormDocumentDialog>
  }
  return embedded?content:<FormDocumentDialog title={`${fa?'مدل خالی کانتینر':'Empty container model'} — ${container.number}`} language={language} onClose={onClose}>{content}</FormDocumentDialog>
}
