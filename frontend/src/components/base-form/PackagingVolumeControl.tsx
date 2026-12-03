import {useState,useCallback,useEffect,type CSSProperties} from 'react'
import {FormValueList} from './FormValueList'
import {normalizeChoiceSearch} from './componentListSettings'
import {addPackagingType,readPackagingTypes,orderReferencePackaging,packagingTypesKey,packagingGrossEstimate,packagingReferenceProfiles,packagingVolumeError,packagingVolumeLabel,packagingVolumeSettings,type PackagingLoadReference,type PackagingVehicle,type PackagingVolumeItem} from './packagingVolume'
import './packagingVolume.css'

export type PackagingCatalogAdapter={read:()=>Promise<{id:string;name:string}[]>;create:(name:string)=>Promise<{id:string;name:string}>}
type Props={catalogAdapter?:PackagingCatalogAdapter;referenceLoad?:boolean;componentDefinitionId?:string;field:string;label:string;items:PackagingVolumeItem[];selectedId:string;language:'fa'|'en'|'zh';disabled?:boolean;readOnly?:boolean;settings?:unknown;style?:CSSProperties;onSelect:(id:string)=>void;onCommit:(items:PackagingVolumeItem[],selectedId:string)=>void|boolean|Promise<void|boolean>}
const encode=(name:string,cbm:number,reference?:number|PackagingLoadReference|null)=>JSON.stringify(reference==null?[name,cbm]:[name,cbm,typeof reference==='number'?reference:{grossTons40Hq:reference.grossTons40Hq,referenceCbm40Hq:reference.referenceCbm40Hq??packagingReferenceProfiles[0].volume,grossTonsOverrides:reference.grossTonsOverrides??{}}])
const decode=(value:string):{text:string;code:string;referenceTons40Hq?:number;loadReference?:PackagingLoadReference}=>{try{const [text,code,reference]=JSON.parse(value);return {text:String(text),code:String(code),...(typeof reference==='number'?{referenceTons40Hq:reference}:{loadReference:reference})}}catch{return {text:value,code:''}}}
const decimalText=(value:string)=>value.trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace('٫','.')
const parseNumber=(value:string)=>Number(decimalText(value))
const parseTons=(value:string)=>{
 const digits=decimalText(value)
 return /^\d{1,2}$/.test(digits)?Number(digits):NaN
}
type OverrideDraft=Partial<Record<Exclude<PackagingVehicle,'40HQ'>,string>>
const vehicleColumns=['TRUCK','40GP','20GP'] as const
const grossLimit=(vehicle:PackagingVehicle)=>packagingReferenceProfiles.find(item=>item.id===vehicle)!.grossTons
/** Same title/list engine, with a two-input entry adapter; no separate modal or action engine. */
export function PackagingVolumeControl({catalogAdapter,referenceLoad=false,componentDefinitionId='base-form.packaging-volume',field,label,items,selectedId,language,disabled=false,readOnly=false,settings,style,onSelect,onCommit}:Props){
 const readOnlySummary=referenceLoad&&readOnly
 const config=packagingVolumeSettings(settings),defaultItem=items.find(item=>item.isDefault),activeItem=items.find(item=>item.id===selectedId)
 const selected=referenceLoad?defaultItem??activeItem:activeItem??defaultItem
 const coefficientFor=(item:PackagingVolumeItem)=>referenceLoad&&item.loadReference
  ? packagingGrossEstimate(item.loadReference,true)?.cbmPerTon??item.cbmPerTon : item.cbmPerTon
 const valueOf=(item:PackagingVolumeItem)=>encode(item.packagingName,coefficientFor(item),item.loadReference??item.referenceTons40Hq)
 const [overrideDrafts,setOverrideDrafts]=useState<Record<string,OverrideDraft>>({})
 const [catalog,setCatalog]=useState<{id:string;name:string}[]>(()=>{if(catalogAdapter)return [];try{return readPackagingTypes(localStorage)}catch{return []}})
 const [catalogError,setCatalogError]=useState('')
 const [catalogReady,setCatalogReady]=useState(!catalogAdapter)
 useEffect(()=>{if(!catalogAdapter)return;let active=true;void catalogAdapter.read().then(types=>{if(active){setCatalog(types);setCatalogReady(true)}}).catch(e=>{if(active)setCatalogError(String(e.message??e))});return()=>{active=false}},[catalogAdapter])
 const refreshCatalog=useCallback((open:boolean)=>{if(!open){setOverrideDrafts({});return}if(catalogAdapter){setCatalogError('');void catalogAdapter.read().then(types=>{setCatalog(types);setCatalogReady(true)}).catch(e=>setCatalogError(String(e.message??e)));return}try{setCatalog(readPackagingTypes(localStorage))}catch{/* Preserve corrupt reference for explicit repair. */}},[catalogAdapter])
 const format=(value:string)=>{
  if(!value)return ''
  const row=decode(value),cbm=Number(row.code)
  if(referenceLoad)return `${row.text}: ${cbm.toFixed(3)}`
  const caption=packagingVolumeLabel({packagingName:row.text,cbmPerTon:cbm})
  return row.loadReference?`${caption} ${language==='fa'?'م³/تن ناخالص':'CBM/gross t'}`:caption
 }
 const getItem=(name:string)=>items.find(item=>normalizeChoiceSearch(item.packagingName)===normalizeChoiceSearch(name))
 const getDraft=(name:string):OverrideDraft=>{
  const item=getItem(name)
  const saved=Object.fromEntries(Object.entries(item?.loadReference?.grossTonsOverrides??{}).map(([id,tons])=>[id,String(tons)]))
  return {...(item?.loadReference?saved:{TRUCK:String(grossLimit('TRUCK'))}),...overrideDrafts[normalizeChoiceSearch(name)]}
 }
 const workingCbm=packagingReferenceProfiles[0].volume
 const referenceVolumeFor=(name:string)=>getItem(name)?.loadReference?.referenceCbm40Hq??workingCbm
 const getReference=(name:string,tons:number):PackagingLoadReference=>({grossTons40Hq:tons,referenceCbm40Hq:referenceVolumeFor(name),grossTonsOverrides:Object.fromEntries(vehicleColumns.flatMap(id=>{const value=getDraft(name)[id];return value?.trim()?[[id,parseTons(value)]]:[]}))})
 const weightError=(value:string,vehicle:PackagingVehicle)=>{
  const limit=grossLimit(vehicle),tons=parseTons(value)
  if(!value.trim()||Number.isFinite(tons)&&tons>0&&tons<=limit)return ''
  return language==='fa'?`وزن را به تنِ صحیح وارد کنید (۱ تا ${limit.toLocaleString('fa')} تن).`:`Enter whole tons (1–${limit} t).`
 }
 const serialize=(text:string,code:string,codeEdited=false)=>{
  const name=text.trim(),value=parseNumber(code)
  if(referenceLoad){
   const item=getItem(name),saved=item?.loadReference
   if(item&&!saved&&!codeEdited&&!overrideDrafts[normalizeChoiceSearch(name)])return valueOf(item)
   if(saved&&!packagingGrossEstimate(saved)&&Number(decimalText(code))===saved.grossTons40Hq&&!overrideDrafts[normalizeChoiceSearch(name)])return valueOf(item)
   const reference=getReference(name,parseTons(code)),estimate=packagingGrossEstimate(reference)
   const error=weightError(code,'40HQ')||vehicleColumns.map(id=>weightError(getDraft(name)[id]??'',id)).find(Boolean)
   if(!estimate||!name)throw Error(error||(language==='fa'?'وزن را به تن و بزرگ‌تر از صفر وارد کنید.':'Enter a positive weight in tons.'))
   return encode(name,estimate.cbmPerTon,reference)
  }
  const error=packagingVolumeError([{id:'entry',packagingId:'type',packagingName:name,cbmPerTon:value,isDefault:true,value:''}],config.decimalPlaces);if(error)throw Error(error);return encode(name,value)
 }
 const fa=language==='fa'
 const vehicles=['40HQ',...vehicleColumns] as const
 const names=['40HQ',fa?'تراک':'Truck','40GP',fa?'۲۰ فوت':'20 ft']
 const columnLabels=['Packaging','40HQ','TRUCK','40GP','20GP']
 const columnCaptions=['',...vehicles.map(id=>{const profile=packagingReferenceProfiles.find(candidate=>candidate.id===id)!;return `${profile.volume} CBM / ${profile.grossTons} t`})]
 const volumeTitle=(volume:number|undefined)=>volume===undefined?undefined:`${volume.toLocaleString(language,{minimumFractionDigits:3,maximumFractionDigits:3})} CBM`
 const referenceWeightTitle=(code:string,name:string)=>weightError(code,'40HQ')||(code.trim()?volumeTitle(referenceVolumeFor(name)):undefined)
 const renderReference=(tons:number,name:string)=>{
  const key=normalizeChoiceSearch(name),draft=getDraft(name)
  const reference={grossTons40Hq:tons,referenceCbm40Hq:referenceVolumeFor(name)}
  const proposal=packagingGrossEstimate(reference)
  return <>
   {vehicleColumns.map((vehicle,index)=>{
    const proposedVehicle=proposal?.vehicles.find(row=>row.id===vehicle)
    const suggested=vehicle==='TRUCK'?undefined:proposedVehicle?.maximumTons
    const displayValue=draft[vehicle]??suggested??''
    const error=weightError(draft[vehicle]??'',vehicle)
    const savedWeight=draft[vehicle]
    const occupied=savedWeight===undefined ? proposedVehicle?.occupiedCbm :
     packagingGrossEstimate({...reference,grossTonsOverrides:{[vehicle]:parseTons(savedWeight)}})?.vehicles.find(row=>row.id===vehicle)?.occupiedCbm
    const title=error||(displayValue===''?undefined:volumeTitle(occupied))
    const columnLabel=`${names[index+1]} (${fa?'تن':'t'})`
    return <input key={vehicle} data-load-column={vehicle} data-pair-weight data-pair-enter={vehicle==='TRUCK'||undefined} data-suggested={suggested!==undefined&&draft[vehicle]===undefined||undefined} dir="ltr" inputMode="numeric" aria-label={columnLabel} placeholder={vehicle==='TRUCK'?String(grossLimit(vehicle)):'—'} title={title} value={displayValue} onFocus={event=>event.currentTarget.select()} onClick={event=>event.currentTarget.select()} onChange={event=>{const next=event.target.value;setOverrideDrafts(current=>({...current,[key]:{...draft,[vehicle]:next}}))}} aria-invalid={Boolean(error)||undefined} onBlur={()=>{if(draft[vehicle]!=='')return;const next={...draft};delete next[vehicle];setOverrideDrafts(current=>({...current,[key]:next}))}}/>
   })}
  </>
 }
 const selectedValueOverlay=referenceLoad&&selected ? (
  <div className="packaging-volume-summary" aria-hidden="true">
   <span className="packaging-volume-summary-name" dir={language==='fa'?'rtl':'ltr'}><bdi>{selected.packagingName}</bdi><span>:</span></span>
   <bdi className="packaging-volume-summary-number" dir="ltr">{coefficientFor(selected).toFixed(3)}</bdi>
  </div>
 ) : undefined
 const displayedItems=referenceLoad?orderReferencePackaging(items.map(item=>item.packagingName)).map(name=>items.find(item=>item.packagingName===name)!):items
 return <div className="person-title-wrap packaging-volume-control" data-packaging-volume={field} style={style}><FormValueList field={field} label={label} componentDefinitionId={componentDefinitionId} primary={selected?valueOf(selected):''} listPrimary={defaultItem?valueOf(defaultItem):''} numbers={displayedItems.map(valueOf)} minListWidth={referenceLoad&&!readOnlySummary?468:0} disabled={disabled||!readOnlySummary&&!catalogReady} fa={language==='fa'} multiline browseOnly={readOnly} readOnlySummary={readOnlySummary} canAdd={!readOnly} canEdit={()=>!readOnly} canRemove={()=>false} formatValue={referenceLoad&&!readOnlySummary?value=>decode(value).text:format} formatSelectedValue={format} selectedValueOverlay={selectedValueOverlay} normalizeEntry={value=>normalizeChoiceSearch(decode(value).text)} getItemKey={value=>items.find(item=>valueOf(item)===value)?.id??value} pairEntry={readOnlySummary?undefined:{columnLabels:referenceLoad?columnLabels:undefined,columnCaptions,defaultCode:referenceLoad?String(grossLimit('40HQ')):undefined,codeError:referenceLoad?code=>weightError(code,'40HQ'):undefined,codeTitle:referenceLoad?referenceWeightTitle:undefined,missingCodeError:referenceLoad?name=>Object.values(overrideDrafts[normalizeChoiceSearch(name)]??{}).some(value=>value.trim())?(language==='fa'?'وزن مرجع های‌کیوب را برای این بسته‌بندی وارد کنید.':'Enter the High Cube reference weight for this packaging.'):undefined:undefined,firstLabel:language==='fa'?'نوع بسته‌بندی':'Packaging',secondLabel:referenceLoad?(language==='fa'?'ناخالص 40HQ (تن)':'40HQ gross weight (t)'):(language==='fa'?'CBM هر تن':'CBM per ton'),preview:referenceLoad?(code,name)=>renderReference(parseTons(code),name):undefined,appendAfterFixedRows:referenceLoad&&config.allowNewTypes,firstSuggestions:catalog.map(type=>type.name),initialEntries:()=>{
 const types=catalogAdapter?catalog:readPackagingTypes(localStorage),names=[...types.map(type=>type.name),...items.filter(item=>!types.some(type=>normalizeChoiceSearch(type.name)===normalizeChoiceSearch(item.packagingName))).map(item=>item.packagingName)]
 return (referenceLoad?orderReferencePackaging(names,config.allowNewTypes):names).map(text=>{
  const item=items.find(item=>normalizeChoiceSearch(item.packagingName)===normalizeChoiceSearch(text))
  // A pre-reference coefficient has no confirmed gross weight. Show 27 only as a placeholder.
  const code=String((referenceLoad?item?.loadReference?.grossTons40Hq??(item?'':grossLimit('40HQ')):item?.cbmPerTon)??'')
  return {text,code,fixedName:true,existingValue:referenceLoad&&item&&!item.loadReference?valueOf(item):undefined}
 })
 },parse:value=>{const row=decode(value);return {...row,code:referenceLoad?String(row.loadReference?.grossTons40Hq??''):row.code}},serialize}} onPopupChange={readOnlySummary?undefined:refreshCatalog} onSelectValue={value=>onSelect(items.find(item=>valueOf(item)===value)?.id??'')} listSettings={readOnly?{permissions:{add:'none',edit:'none',remove:'none',setDefault:'none'}}:undefined} onChange={async(primary,values,origins)=>{
  if(catalogAdapter){
   const types=await catalogAdapter.read(),next:PackagingVolumeItem[]=[]
   for(const value of values){const row=decode(value);let type=types.find(item=>normalizeChoiceSearch(item.name)===normalizeChoiceSearch(row.text));if(!type){if(!config.allowNewTypes)throw Error('این بسته‌بندی در مرجع تعریف نشده است.');type=await catalogAdapter.create(row.text);types.push(type)}const original=items.find(item=>valueOf(item)===(origins.get(value)??value));const item={id:original?.id??crypto.randomUUID(),value:'',packagingId:type.id,packagingName:type.name,cbmPerTon:Number(row.code),referenceTons40Hq:row.referenceTons40Hq,loadReference:row.loadReference,isDefault:value===primary};item.value=packagingVolumeLabel(item);next.push(item)}
   const error=packagingVolumeError(next,config.decimalPlaces);if(error)throw Error(error);setCatalog(types);return onCommit(next,next.find(item=>item.isDefault)?.id??'')
  }
  let types=readPackagingTypes(localStorage)
  const next=values.map(value=>{const row=decode(value);let type=types.find(item=>normalizeChoiceSearch(item.name)===normalizeChoiceSearch(row.text));if(!type){if(!config.allowNewTypes)throw Error('این بسته‌بندی در مرجع تعریف نشده است.');types=addPackagingType(types,row.text,crypto.randomUUID());type=types.at(-1)!}const original=items.find(item=>valueOf(item)===(origins.get(value)??value));const item:PackagingVolumeItem={id:original?.id??crypto.randomUUID(),value:'',packagingId:type.id,packagingName:type.name,cbmPerTon:Number(row.code),referenceTons40Hq:row.referenceTons40Hq,loadReference:row.loadReference,isDefault:value===primary};item.value=packagingVolumeLabel(item);return item})
  const error=packagingVolumeError(next,config.decimalPlaces);if(error)throw Error(error)
  // Only the shared type reference is stored here. Product details use the caller's persistence gate.
  if(JSON.stringify(types)!==JSON.stringify(readPackagingTypes(localStorage)))localStorage.setItem(packagingTypesKey,JSON.stringify(types));setCatalog(types)
  return onCommit(next,next.find(item=>item.isDefault)?.id??'')
 }}/>{catalogError&&<span role="alert">{catalogError}<button type="button" onClick={()=>refreshCatalog(true)}>{language==='fa'?'تلاش دوباره':'Retry'}</button></span>}</div>
}
