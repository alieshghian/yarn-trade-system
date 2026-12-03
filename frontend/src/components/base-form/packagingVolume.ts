import {normalizeChoiceSearch} from './componentListSettings.ts'
import type {FormStorage} from './laboratoryFormDraftState'

export type PackagingType={id:string;name:string}
export type PackagingVolumeItem={id:string;value:string;packagingId:string;packagingName:string;cbmPerTon:number;isDefault:boolean;referenceTons40Hq?:number|null;loadReference?:PackagingLoadReference|null}
export type PackagingVolumeSettings={decimalPlaces:number;allowNewTypes:boolean}
export const packagingTypesKey='yarn-trade:laboratory:packaging-types:v1'
export const packagingVolumeContract={componentId:'base-form.packaging-volume',version:2,interactionEngine:'FormValueList/NumberControl',entryAdapter:'two-fields-packaging-and-cbm-per-ton',defaultAppearance:'inherit-title-control-theme-no-independent-background',missingCoefficientCompletion:'loading-form-upserts-shared-type-and-product-coefficient-through-authorized-persistence-adapter',orderRequirement:false,unit:'m3-per-metric-ton-net',reference:'shared-packaging-types',identity:'stable-hidden-id',uniqueScope:'product-and-packaging-id',default:'one-per-product',missingCoefficient:'block-loading-confirmation-never-assume-zero',operationalIntegration:'server-reference-and-per-product-details-required; laboratory-storage-is-not-operational'} as const

export const packagingContainerMaximumNetTons = 26
export const packagingHighCubeNominalCbm = 76
export const packagingContainerMaximumGrossTons = 27
export const packagingReferenceProfiles = [
 {id:'40HQ', volume:68, minimumVolume:68, grossTons:packagingContainerMaximumGrossTons},
 {id:'40GP', volume:60, minimumVolume:60, grossTons:packagingContainerMaximumGrossTons},
 {id:'20GP', volume:30, minimumVolume:30, grossTons:packagingContainerMaximumGrossTons},
 {id:'TRUCK', volume:80, minimumVolume:80, grossTons:22},
] as const

export type PackagingVehicle=typeof packagingReferenceProfiles[number]['id']
export type PackagingLoadReference={grossTons40Hq:number;referenceCbm40Hq?:number|null;grossTonsOverrides?:Partial<Record<Exclude<PackagingVehicle,'40HQ'>,number>>}

const standardPackagingOrder=['گونی','کارتن','پالت'].map(normalizeChoiceSearch)
export function orderReferencePackaging(names:readonly string[],includeStandard=false){
 const distinct=new Map(names.map(name=>[normalizeChoiceSearch(name),name]))
 const standard=['گونی','کارتن','پالت'].flatMap((name,index)=>{
  const key=standardPackagingOrder[index],existing=distinct.get(key)
  distinct.delete(key)
  return existing?[existing]:includeStandard?[name]:[]
 })
 return [...standard,...distinct.values()]
}

function validReferenceAmount(value:number,limit:number){
 return Number.isFinite(value)&&value>0&&value<=limit&&Math.abs(value*1000-Math.round(value*1000))<=1e-7
}

export function packagingGrossEstimate(reference:PackagingLoadReference,allowSavedWeights=false){
 const base=packagingReferenceProfiles[0],tons=reference.grossTons40Hq
 const validWeight=(weight:number,limit:number)=>allowSavedWeights?validReferenceAmount(weight,limit===packagingContainerMaximumGrossTons?27.5:limit):Number.isInteger(weight)&&weight>0&&weight<=limit
 if(!validWeight(tons,base.grossTons))return undefined
 const referenceCbm=reference.referenceCbm40Hq??base.volume
 if(!validReferenceAmount(referenceCbm,base.volume))return undefined
 const overrides=reference.grossTonsOverrides??{}
 for(const [id,weight] of Object.entries(overrides)){
  const profile=packagingReferenceProfiles.find(candidate=>candidate.id===id&&candidate.id!=='40HQ')
  if(!profile||!validWeight(weight,profile.grossTons))return undefined
 }
 const kgPerTon=1000
 const referenceKg=Math.round(tons*kgPerTon)
 const referenceLiters=Math.round(referenceCbm*1000)
 const cbmPerTon=Math.round(referenceLiters*kgPerTon/referenceKg)/1000
 const vehicles=packagingReferenceProfiles.map(profile=>{
  const override=profile.id==='40HQ'?undefined:overrides[profile.id]
  const wholeTons=profile.id==='40GP'||profile.id==='20GP'
  const proposedTons=profile.id==='40HQ'?tons:Math.min(profile.grossTons,profile.volume*referenceKg/(referenceCbm*kgPerTon))
  const roundProposal=(weight:number)=>wholeTons?Math.min(Math.floor(profile.grossTons),Math.round(weight)):weight
  const maximumTons=override??roundProposal(proposedTons)
  const minimumTons=override??(profile.id==='40HQ'?tons:roundProposal(Math.min(profile.grossTons,profile.minimumVolume*referenceKg/(referenceCbm*kgPerTon))))
  return {id:profile.id,grossLimit:profile.grossTons,minimumTons,maximumTons,occupiedCbm:maximumTons*kgPerTon*referenceCbm/referenceKg,override}
 })
 return {cbmPerTon,vehicles}
}

export function packagingReferenceEstimate(tons: number) {
 if (!Number.isFinite(tons) || tons <= 0 || tons > packagingContainerMaximumNetTons || Math.abs(tons * 1000 - Math.round(tons * 1000)) > 1e-7) return undefined
 const referenceKg = Math.round(tons * 1000)
 const referenceVolume = packagingReferenceProfiles[0].volume
 const vehicles = packagingReferenceProfiles.map(profile => {
  const limit = Math.min(packagingContainerMaximumNetTons, profile.grossTons)
  return {
   id:profile.id,
   minimumTons:Math.min(limit, profile.minimumVolume * tons / referenceVolume),
   maximumTons:Math.min(limit, profile.volume * tons / referenceVolume),
  }
 })
 return {cbmPerTon:Math.round(referenceVolume * 1_000_000 / referenceKg) / 1000,vehicles}
}
export function packagingVolumeSettings(raw:unknown):PackagingVolumeSettings{
 const value=raw as Partial<PackagingVolumeSettings>|undefined
 return {decimalPlaces:Number.isInteger(value?.decimalPlaces)?Math.max(2,Math.min(6,value!.decimalPlaces!)):2,allowNewTypes:value?.allowNewTypes!==false}
}
export function readPackagingTypes(storage?:Pick<FormStorage,'getItem'>|null):PackagingType[]{
 const raw=storage?.getItem(packagingTypesKey);if(!raw)return []
 const values:unknown=JSON.parse(raw)
 if(!Array.isArray(values))throw Error('مرجع بسته‌بندی معتبر نیست؛ دادهٔ قبلی حفظ شده است.')
 const ids=new Set<string>(),names=new Set<string>()
 for(const item of values){if(!item||typeof item.id!=='string'||!item.id||typeof item.name!=='string'||!item.name.trim()||ids.has(item.id)||names.has(normalizeChoiceSearch(item.name)))throw Error('مرجع بسته‌بندی معتبر نیست؛ دادهٔ قبلی حفظ شده است.');ids.add(item.id);names.add(normalizeChoiceSearch(item.name))}
 return values
}
export function addPackagingType(types:readonly PackagingType[],name:string,id:string):PackagingType[]{
 const trimmed=name.trim();if(!trimmed)throw Error('نام بسته‌بندی را وارد کنید.')
 if(types.some(item=>normalizeChoiceSearch(item.name)===normalizeChoiceSearch(trimmed)))throw Error('این نوع بسته‌بندی قبلاً تعریف شده است؛ همان را انتخاب کنید.')
 if(!id||types.some(item=>item.id===id))throw Error('شناسهٔ بسته‌بندی تکراری است.')
 return [...types,{id,name:trimmed}]
}
export function packagingVolumeError(items:readonly PackagingVolumeItem[],precision=2):string{
 const ids=new Set<string>(),types=new Set<string>();let defaults=0
 for(const item of items){if(!item.id||ids.has(item.id)||!item.packagingId||types.has(item.packagingId))return 'هر نوع بسته‌بندی فقط یک بار برای این کالا مجاز است.';ids.add(item.id);types.add(item.packagingId)
 if(!Number.isFinite(item.cbmPerTon)||item.cbmPerTon<=0)return 'CBM هر تن باید عددی بزرگ‌تر از صفر باشد.'
 const allowedPrecision = item.referenceTons40Hq == null && !item.loadReference ? precision : 3
 if(item.loadReference ? packagingGrossEstimate(item.loadReference,true)?.cbmPerTon!==item.cbmPerTon : item.referenceTons40Hq!=null&&packagingReferenceEstimate(item.referenceTons40Hq)?.cbmPerTon!==item.cbmPerTon) return 'وزن مرجع های‌کیوب و ضریب حجم سازگار نیستند.'
 if(Math.abs(item.cbmPerTon*10**allowedPrecision-Math.round(item.cbmPerTon*10**allowedPrecision))>1e-7)return `حداکثر ${allowedPrecision} رقم اعشار مجاز است.`
 if(!item.packagingName.trim())return 'نوع بسته‌بندی را مشخص کنید.';if(item.isDefault)defaults++}
 return items.length&&defaults!==1?'یک بسته‌بندی پیش‌فرض انتخاب کنید.':''
}
export function packagingVolumeLabel(item:Pick<PackagingVolumeItem,'packagingName'|'cbmPerTon'>){return `${item.packagingName} — ${item.cbmPerTon}`}
