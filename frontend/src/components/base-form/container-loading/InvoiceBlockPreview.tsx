import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { defaultDemoContainer, planAdaptedContainer, type DemoContainer } from './demoContainers.ts'
import { invoiceLoadingRows } from './invoiceAdapter.ts'
import { blockContainer, defaultPalletSingleHeightMm, palletSingleHeightsMm } from './blockRegistry.ts'
import { printTabularDocument } from '../printTabularDocument'
import { CargoOrthographic } from './CargoOrthographic.tsx'
import type { SectionPlacement } from './blockTypes.ts'

export type LoadingHistory = Map<string, readonly SectionPlacement[]>

type InvoiceBlockInput = {
  rows?: readonly Record<string, string | number>[]
  containerNumber: string
  supplier: string
  history?: LoadingHistory
  container?: DemoContainer
  invoiceId?: string
}

export function useInvoiceBlockPlan({ rows, containerNumber, supplier, history, container, invoiceId = 'demo-current', remember = true, deferPreview = false }: InvoiceBlockInput & {remember?:boolean; deferPreview?:boolean}) {
  const [width, setWidth] = useState<number | null>(null)
  const [palletHeight, setPalletHeight] = useState(defaultPalletSingleHeightMm)
  const localHistory = useRef<LoadingHistory>(new Map())
  const plans = history ?? localHistory.current
  const planKey = JSON.stringify([invoiceId,containerNumber])
  // Invoice edits recreate row objects. Only cargo used by the packing engine
  // should invalidate its placement plan (prices and payment fields do not).
  const cargo = useMemo(() => rows && containerNumber ? JSON.stringify(invoiceLoadingRows(rows, containerNumber, supplier)) : '', [rows, containerNumber, supplier])
  const vehicle = JSON.stringify(container ?? defaultDemoContainer(containerNumber))
  const load=useMemo(()=>({planKey,cargo,vehicle}),[planKey,cargo,vehicle])
  const deferred=useDeferredValue(load)
  const drawing=deferPreview && deferred.planKey===planKey ? deferred : load
  const cache=useMemo(()=>new Map<string,{signature:string;result:ReturnType<typeof planAdaptedContainer>}>(),[invoiceId,plans])
  const signature=JSON.stringify([drawing.cargo,drawing.vehicle,width,palletHeight])
  const result = useMemo(() => {
    if (!drawing.cargo) return null
    const saved=cache.get(planKey)
    if(saved?.signature===signature)return saved.result
    return planAdaptedContainer(JSON.parse(drawing.vehicle), JSON.parse(drawing.cargo), invoiceId, width, plans.get(planKey), palletHeight)
  }, [drawing, invoiceId, width, plans, planKey, palletHeight,cache,signature])
  useEffect(()=>{
    if(result) cache.set(planKey,{signature,result})
  },[cache,planKey,result,signature])
  useEffect(() => {
    if (!remember || !result) return
    if (result.plan.status === 'advisory') plans.set(planKey, result.plan.placements)
    else plans.delete(planKey)
  }, [result, plans, planKey, remember])
  return {result,width,palletHeight,setWidth,setPalletHeight,resetControls:()=>{setWidth(null);setPalletHeight(defaultPalletSingleHeightMm)}}
}

export type InvoiceBlockPresentation = ReturnType<typeof useInvoiceBlockPlan>

export function InvoiceBlockPreview(input:InvoiceBlockInput) {
  const presentation=useInvoiceBlockPlan(input)
  return <InvoiceBlockDetails presentation={presentation} container={input.container}/>
}

export function InvoiceBlockDetails({presentation,container,directOnly=false,printContext}:{presentation:InvoiceBlockPresentation;container?:DemoContainer;directOnly?:boolean;printContext?:{language:'fa'|'en'|'zh';supplier:string}}) {
  const {result,width,palletHeight,setWidth,setPalletHeight}=presentation
  if (!result) return null
  const {plan,warnings,previousCbm,loadedCbm,remainingCbm}=result
  const printLoading=()=>{
    if(!printContext||!container)return
    const fa=printContext.language==='fa'
    const packaging={CARTON:fa?'کارتن':'Carton',SACK:fa?'گونی':'Sack',PALLET:fa?'پالت':'Pallet'}
    printTabularDocument({
      title:(fa?'گزارش برنامهٔ بارگیری':'Loading plan report')+' — '+container.number,
      direction:fa?'rtl':'ltr',language:printContext.language,
      fields:[[fa?'تأمین‌کننده':'Supplier',printContext.supplier],[fa?'مدل کانتینر':'Container model',container.type]],
      headings:fa?['ردیف فاکتور','کالا','بسته‌بندی','CBM تجاری','CBM تخصیص نمایشی','طول تخصیص (mm)']:
        ['Invoice row','Product','Packaging','Commercial CBM','Allocated CBM','Allocated length (mm)'],
      rows:plan.rows.map(row=>[row.invoiceRowId,row.product,packaging[row.category],String(row.commercialCBM),row.allocatedPlanningCBM.toFixed(2),String(row.allocatedLengthMm)]),
      totals:[
        [fa?'بار قبلی':'Prior load',previousCbm.toFixed(2)+' CBM'],
        [fa?'حجم بارگیری‌شده':'Loaded volume',loadedCbm.toFixed(2)+' CBM'],
        [fa?'ظرفیت باقی‌مانده':'Remaining capacity',remainingCbm.toFixed(2)+' CBM'],
      ],
    })
  }

  return <section aria-label="برنامهٔ مشورتی بارگیری 40HQ">
    <h3>برنامهٔ مشورتی بارگیری 40HQ</h3>
    {printContext&&plan.status==='advisory'&&<button type="button" onClick={printLoading}>{printContext.language==='fa'?'چاپ گزارش بارگیری':'Print loading report'}</button>}
    <p>نوع بسته‌بندی و CBM را در اقلام فاکتور تغییر دهید. این نما برای برنامه‌ریزی حجمی است.</p>
    <label>عرض تأییدشدهٔ بار (میلی‌متر، اختیاری) <input type="number" min="1" max={blockContainer.width} step="1" value={width ?? ''} onChange={event => setWidth(event.target.value === '' ? null : Number(event.target.value))}/></label>
    {plan.rows.some(row=>row.category==='PALLET')&&<label>ارتفاع یک پالت در پیش‌نمایش (میلی‌متر) <select value={palletHeight} onChange={event=>setPalletHeight(Number(event.target.value))}>{palletSingleHeightsMm.map(mm=><option key={mm} value={mm}>{mm}</option>)}</select></label>}
    {plan.warnings.includes('PALLET_HEIGHT_EXCEEDS_INTERIOR')&&<p role="status">ارتفاع بلوک پالت ۲۷۰۰ میلی‌متر است؛ ۲ میلی‌متر بیشتر از ارتفاع داخلی 40HQ. این بلوک فقط برای پیش‌نمایش نشان داده می‌شود.</p>}
    {previousCbm>0&&<p>بار قبلی: {previousCbm.toFixed(2)} CBM · فاکتور جاری: {(loadedCbm-previousCbm).toFixed(2)} CBM · باقیمانده: {remainingCbm.toFixed(2)} CBM</p>}
    {container?.priorAllocations?.map(row=><p key={row.id}>{row.supplier} · <bdi>{row.invoiceId} / {row.invoiceRowId}</bdi></p>)}
    {warnings.map(warning => <p role="status" key={warning}>{warning}</p>)}
    {plan.warnings.includes('SOME_ROWS_HAVE_NO_FEASIBLE_BLOCK')&&<p role="status">برای یک یا چند ردیف، بلوک کامل در حجم درخواستی یا فضای باقی‌مانده جا نمی‌شود.</p>}
    {plan.errors.map(error => <p role="alert" key={error}>{error}</p>)}
    {plan.status === 'advisory' && <p>ظرفیت نمایشی باقی‌مانده: {remainingCbm.toFixed(2)} CBM</p>}
    {plan.status === 'advisory' && <CargoOrthographic plan={plan} directOnly={directOnly}/>}
  </section>
}
