import handoff from './assets/v1/ASSET_MANIFEST.json' with { type: 'json' }
import containers from '../specs/container_types.stage1.json' with { type: 'json' }
import type { BlockCategory } from './blockTypes.ts'

const model=containers.containerTypes.find(item=>item.id==='40HC')!
export const blockContainer=Object.freeze({length:Math.round(model.internal.length*1000),width:Math.round(model.internal.width*1000),height:Math.round(model.internal.height*1000)})
export const visualLengthMm=12000
export const visualCapacityCbm=68
const pallet=handoff.blockTypes.PALLET
export const palletSingleHeightsMm=Object.freeze(pallet.singleHeightsMm)
export const defaultPalletSingleHeightMm=pallet.tierHeightMm
const visualGeometry={
  CARTON:{nominalLengthMm:400,heightMm:2610,lengthsMm:Array.from({length:11},(_,i)=>350+i*10)},
  SACK:{nominalLengthMm:400,heightMm:2600,lengthsMm:[380,390,400,410,420]},
  PALLET:{nominalLengthMm:pallet.nominalLengthMm,heightMm:pallet.tiers*defaultPalletSingleHeightMm,lengthsMm:pallet.lengthVariantsMm},
}
export const blockRegistryVersion=handoff.manifestVersion
const sackUrl=new URL('./assets/v1/assets/SACK_APPROVED_SINGLE_13_LAYERS.png',import.meta.url).href
const cartonUrl=new URL('./assets/v1/assets/CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png',import.meta.url).href
const palletUrl=new URL('./assets/v1/assets/PALLET_YARN_DOUBLE_BLOCK_260CM.png',import.meta.url).href
export const blockRegistry=Object.freeze(Object.fromEntries((['CARTON','SACK','PALLET'] as const).map(category=>{
  const block=handoff.blockTypes[category]
  return [category,Object.freeze({
    id:`cargo-block.${category.toLowerCase()}.v1`,category,version:handoff.manifestVersion,
    ...visualGeometry[category],lengthsMm:Object.freeze(visualGeometry[category].lengthsMm),widthMm:category==='PALLET'?pallet.widthMm:null,
    assetPath:block.visualAsset,sha256:handoff.files[block.visualAsset as keyof typeof handoff.files].sha256,
    approval:block.visualApproval,renderAssetUrl:category==='CARTON'?cartonUrl:category==='SACK'?sackUrl:palletUrl,
  })]
}))) as Readonly<Record<BlockCategory,Readonly<{
  id:string;category:BlockCategory;version:string;lengthsMm:readonly number[];nominalLengthMm:number;heightMm:number;widthMm:number|null
  assetPath:string;sha256:string;approval:string;renderAssetUrl:string
}>>>
