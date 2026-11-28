import type {CommercialRow} from './blockTypes.ts'
/** Read entered CBM only. Never derive commercial volume from package count,
 * image geometry, money, net weight or an assumed per-package coefficient. */
export function invoiceLoadingRows(rows:readonly Record<string,string|number>[],containerNumber:string,supplier:string){
  const cargo:CommercialRow[]=[],warnings:string[]=[]
  const types:Record<string,CommercialRow['category']>={CARTON:'CARTON',SACK:'SACK',PALLET:'PALLET','کارتن':'CARTON','گونی':'SACK','پالت':'PALLET'}
  for(const row of rows){
    if(String(row.containerNumber??'').trim()!==containerNumber)continue
    const category=types[String(row.packaging)],cbm=row.cbm
    if(!category){warnings.push(`Row ${row.id}: unsupported packaging.`);continue}
    if(cbm===undefined||String(cbm).trim()===''||!Number.isFinite(Number(cbm))||Number(cbm)<0){warnings.push(`Row ${row.id}: entered commercial CBM is missing or invalid.`);continue}
    if(row.id===undefined||String(row.id).trim()===''){warnings.push('Stable invoice row ID is missing.');continue}
    cargo.push({id:String(row.id),invoiceRowId:String(row.id),product:String(row.yarn??''),supplier:String(row.supplier??supplier),subgroupId:row.subgroupId===undefined?undefined:String(row.subgroupId),category,commercialCBM:Number(cbm),
      ...(row.loadingOrder===undefined?{}:{loadingOrder:Number(row.loadingOrder)}),...(row.unloadingOrder===undefined?{}:{unloadingOrder:Number(row.unloadingOrder)})})
  }
  return {cargo,warnings}
}
