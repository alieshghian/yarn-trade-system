import {GroupedNumberInput} from '../components/base-form/GroupedNumberInput'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { apiRequest } from '../api'
import { localTodayIso } from '../dateCalendar'
import { DualCalendarInput } from '../components/base-form/DualCalendarInput'
import { SystemLookup } from '../components/base-form/SystemLookup'
import { getSystemLookupSource,type LookupItem } from '../components/base-form/systemLookupSources'
import { invoicePackagingVolume,type InvoicePackagingProfile } from '../components/base-form/invoicePackaging'
import { nextOrderedEntryControl, ownsFormShortcut } from '../formInteraction'
import { Shortcut } from '../DefinitionControls'
import type { Language } from '../i18n'

export type Translate = (fa: string, en: string, zh: string) => string
const blankLine = () => ({ id: crypto.randomUUID(), supplierId: '', purchaseKind: 'PARTNERSHIP', contractVersionId: '',
    description: '', packaging: 'CARTON', packages: '', netKg: '', grossKg: '', cbm: '' })
type Line = ReturnType<typeof blankLine>
type Detail={item:LookupItem;colors:{id:string;value:string}[];packages:InvoicePackagingProfile[]}
const packagingCodes:Record<string,string>={'کارتن':'CARTON','گونی':'SACK','پالت':'PALLET'}
const yarns={...getSystemLookupSource('yarns')!,byCode:(code:string,signal:AbortSignal)=>apiRequest<LookupItem>('/api/system-lookups/yarns/by-code?code='+encodeURIComponent(code),{signal})}
function DetailedCargo({lineId,t,language,onLoad}:{lineId:string;t:Translate;language:Language;onLoad:(detail:Detail|undefined)=>void}){
  const [item,setItem]=useState<LookupItem>(),[detail,setDetail]=useState<Detail>(),[error,setError]=useState('')
  const publish=useRef(onLoad);publish.current=onLoad
  useEffect(()=>{
    setDetail(undefined);setError('');publish.current(undefined)
    if(!item)return
    const abort=new AbortController()
    apiRequest<{definition?:{colors:Detail['colors'];packaging:InvoicePackagingProfile[]}}>('/api/yarns/'+item.id,{signal:abort.signal}).then(response=>{
      if(abort.signal.aborted)return
      const next={item,colors:response.definition?.colors??[],packages:(response.definition?.packaging??[]).filter(p=>packagingCodes[p.packagingName.trim()])}
      setDetail(next);publish.current(next)
    }).catch(e=>{if(!abort.signal.aborted)setError(e.message)})
    return ()=>abort.abort()
  },[item])
  return <><SystemLookup field={lineId+'-sku'} label={t('کد / نام کالا','Product','商品')} language={language} value={item?.id??''} displayItem={item}
    sourceOverride={yarns} onChange={id=>{if(!id)setItem(undefined)}} onSelected={setItem}/>
    {item&&<><select name={lineId+'.color'} required={!!detail?.colors.length} aria-label={t('رنگ','Color','颜色')}><option/>{detail?.colors.map(c=><option key={c.id} value={c.id}>{c.value}</option>)}</select>
      <select required name={lineId+'.packageId'} aria-label={t('بسته‌بندی کالا','Product packaging','商品包装')}><option/>{detail?.packages.map(p=><option key={p.packagingId} value={p.packagingId}>{p.packagingName}</option>)}</select></>}
    {error&&<span role="alert">{error}</span>}</>
}

export function ShipmentLoadingEntry({ language, t, saved }: {language: Language; t: Translate; saved: (number: string) => void}) {
  const [date,setDate] = useState(localTodayIso)
  const [mode,setMode] = useState('SEA')
  const [lines,setLines] = useState<Line[]>(() => [blankLine()])
  const [contracts,setContracts] = useState<{id:string;contractName:string}[]>([])
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const details=useRef(new Map<string,Detail>())
  const [detailed,setDetailed]=useState<Record<string,boolean>>({})
  useEffect(() => {
    const abort = new AbortController()
    form.current?.querySelector<HTMLInputElement>('.system-date-segment.day:not(:disabled)')?.focus()
    apiRequest<typeof contracts>('/api/yarn-purchase-phase1/contracts',{signal:abort.signal})
      .then(setContracts)
      .catch(e => {if (!abort.signal.aborted) setError(e.message)})
    return () => abort.abort()
  },[])
  function change(id:string, field:keyof Line, value:string) {
    setLines(current => current.map(line => line.id === id ? {...line,[field]:value} : line))
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(submitting.current) return
    submitting.current=true
    setBusy(true);setError('')
    const data=new FormData(event.currentTarget)
    try {
      const cargo=lines.map(line=>{
        const netKg=Number(data.get(line.id+'.netKg')),grossKg=Number(data.get(line.id+'.grossKg'))
        const result={...line,contractVersionId:line.purchaseKind==='PARTNERSHIP'?line.contractVersionId:null,packages:Number(data.get(line.id+'.packages')),netKg,grossKg,cbm:Number(data.get(line.id+'.cbm'))}
        if(!detailed[line.id])return result
        const detail=details.current.get(line.id)
        const profile=detail?.packages.find(p=>p.packagingId===data.get(line.id+'.packageId'))
        if(!profile||!detail)throw Error(t('کالا و بسته‌بندی این ردیف را انتخاب کنید.','Select the product and its packaging.','请选择商品和包装。'))
        return {...result,description:detail.item.name,yarnItemId:detail.item.id,yarnColorId:data.get(line.id+'.color')||null,
          packagingId:profile.packagingId,packaging:packagingCodes[profile.packagingName.trim()],cbm:invoicePackagingVolume(profile,{netWeight:netKg,grossWeight:grossKg})}
      })
      const result=await apiRequest<{number:string}>('/api/yarn-purchase-phase1/journeys/loading',{method:'POST',
        body:JSON.stringify({...Object.fromEntries(data),date,transportMode:mode,cargo,allowOverage:data.has('allowOverage')})})
      saved(result.number)
    } catch(e) {setError((e as Error).message)} finally {submitting.current=false;setBusy(false)}
  }
  const labels = {
    supplierId:t('فروشنده','Supplier','供应商'), purchaseKind:t('نوع خرید','Purchase type','采购类型'),
    contractVersionId:t('قرارداد','Contract','合同'), description:t('شرح کالا یا جمع پکینگ','Goods or packing summary','货物或装箱汇总'),
    packaging:t('بسته‌بندی','Packing','包装'), packages:t('تعداد بسته','Packages','件数'),
    netKg:t('خالص (kg)','Net (kg)','净重 (kg)'),grossKg:t('ناخالص (kg)','Gross (kg)','毛重 (kg)'),cbm:t('حجم (CBM)','Volume (CBM)','体积 (CBM)')
  }
  return <form ref={form} onSubmit={submit} className="shipment-loading-entry" onKeyDown={event=>{
    if(event.key==='F3'&&ownsFormShortcut(event.currentTarget,event.nativeEvent)){event.preventDefault();event.currentTarget.requestSubmit();return}
    if(event.key!=='Enter'||!(event.target instanceof HTMLElement)||event.target.closest('button,.system-date-input'))return
    event.preventDefault()
    if(event.target instanceof HTMLInputElement && !event.target.reportValidity())return
    nextOrderedEntryControl(event.currentTarget,event.target)?.focus()
  }}>
    <DualCalendarInput value={date} onChange={setDate} language={language}/>
    <div className="shipment-header-fields">
      <label>{t('روش حمل','Transport','运输方式')}<select value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="SEA">{t('دریایی','Sea','海运')}</option><option value="RAIL">{t('ریلی','Rail','铁路')}</option><option value="ROAD">{t('زمینی','Road','公路')}</option></select></label>
      <label>{t('مبدأ','Origin','始发地')}<input name="origin" required maxLength={160}/></label>
      <label>{t('مقصد','Destination','目的地')}<input name="destination" required maxLength={160}/></label>
      <label>{t('شماره بارنامه','Waybill','运单号')}<input name="billNumber" required maxLength={120}/></label>
      <label>{t('شماره کانتینر / تراک','Container / truck','集装箱号 / 车号')}<input name="containerNumber" required maxLength={40}/></label>
      <label>{t('نوع وسیله','Equipment','设备类型')}<select key={mode} name="containerType">{(mode==='ROAD'?['TRUCK']:mode==='RAIL'?['40HC','40GP']:['40HC','40GP','20GP']).map(v=><option key={v} value={v}>{v==='40HC'?'40HQ':v}</option>)}</select></label>
    </div>
    <div className="shipment-lines"><table><thead><tr>{Object.entries(labels).map(([id,label])=><th key={id}>{label}</th>)}<th/></tr></thead>
      <tbody>{lines.map(line=><tr key={line.id}>
        <td><SystemLookup language={language} field={'supplier-'+line.id} label={labels.supplierId} required value={line.supplierId} settings={{sourceId:'purchase-suppliers'}} onChange={id=>change(line.id,'supplierId',id)}/></td>
        <td><select aria-label={labels.purchaseKind} value={line.purchaseKind} onChange={e=>change(line.id,'purchaseKind',e.target.value)}>
          <option value="PARTNERSHIP">{t('شراکتی','Partnership','合伙采购')}</option><option value="PARTNER_SALE">{t('خرید از شریک','Purchase from partner','向合作伙伴采购')}</option><option value="DIRECT">{t('خرید مستقیم','Independent purchase','自主采购')}</option></select></td>
        <td><select required disabled={line.purchaseKind!=='PARTNERSHIP'} aria-label={labels.contractVersionId} value={line.contractVersionId} onChange={e=>change(line.id,'contractVersionId',e.target.value)}><option/>{contracts.map(c=><option key={c.id} value={c.id}>{c.contractName}</option>)}</select></td>
        <td><label><input type="checkbox" checked={!!detailed[line.id]} onChange={e=>setDetailed({...detailed,[line.id]:e.target.checked})}/>{t('ریز پکینگ لیست','Packing-list item','装箱明细')}</label>
          {detailed[line.id]?<DetailedCargo lineId={line.id} t={t} language={language} onLoad={d=>{if(d)details.current.set(line.id,d);else details.current.delete(line.id)}}/>:
          <input required maxLength={240} aria-label={labels.description} value={line.description} onChange={e=>change(line.id,'description',e.target.value)}/>}</td>
        <td>{!detailed[line.id]&&<select aria-label={labels.packaging} value={line.packaging} onChange={e=>change(line.id,'packaging',e.target.value)}><option value="CARTON">{t('کارتن','Carton','纸箱')}</option><option value="SACK">{t('گونی','Sack','袋')}</option><option value="PALLET">{t('پالت','Pallet','托盘')}</option></select>}</td>
        {(['packages','netKg','grossKg','cbm'] as const).map(field=><td key={field}>{field==='cbm'&&detailed[line.id]?t('طبق تعریف کالا','From product definition','按商品定义'):
          <GroupedNumberInput name={line.id+'.'+field} required step={field==='packages'?1:'any'} min={field==='packages'?1:0.000001} aria-label={labels[field]} defaultValue={line[field]}/>}</td>)}
        <td><button type="button" disabled={lines.length===1} onClick={()=>setLines(lines.filter(l=>l.id!==line.id))}>{t('حذف','Remove','移除')}</button></td>
      </tr>)}</tbody></table></div>
    <button type="button" onClick={()=>setLines([...lines,blankLine()])}>{t('افزودن ردیف','Add line','添加行')}</button>
    <label><input name="allowOverage" type="checkbox"/>{t('تأیید اضافه‌بار در محدوده مجاز','Confirm permitted overage','确认允许范围内的超量')}</label>
    {error&&<p role="alert">{error}</p>}
    <footer className="shortcut-bar" data-operational-action-bar>
      <Shortcut primary code="F3" runtimeAction="save" label={t('ثبت بارگیری','Save loading','保存装载')}
        disabled={busy} onClick={()=>form.current?.requestSubmit()}/>
    </footer>
  </form>
}
