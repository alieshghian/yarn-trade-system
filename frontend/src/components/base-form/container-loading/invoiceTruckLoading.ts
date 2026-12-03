import {containerKey,invoiceContainerNumber,type InvoiceItem} from '../invoiceItemGroups.ts'
import {invoiceLoadingRows} from './invoiceAdapter.ts'
import {planLaboratoryTruck,truckLaboratoryMeasurements,truckLimits} from './truckLaboratory.ts'

export function isTruckAllocation(row:InvoiceItem,registeredTruck=false) {
  const method=String(row.transportMode??'')
  return method==='ROAD'||(!method&&(registeredTruck||row.equipmentType==='TRUCK'))
}

export function readTruckCargo(rows:readonly InvoiceItem[],number:string,supplier:string,registeredTruck=false) {
  const key=containerKey(number)
  const matching=rows.filter(row=>containerKey(invoiceContainerNumber(row))===key&&isTruckAllocation(row,registeredTruck))
  const cargoRows=matching.filter(row=>String(row.yarn??'').trim()||Number(row.cbm)>0||
    Number(row.grossWeight)>0||Number(row.netWeight)>0||Number(row.packageCount)>0)
  const {cargo,warnings}=invoiceLoadingRows(cargoRows.map(row=>({...row,containerNumber:number})),number,supplier)
  const byId=new Map(cargoRows.map(row=>[String(row.id),row]))
  const measuredCargo=cargo.map(row=>{
    const gross=byId.get(row.id)?.grossWeight
    return {...row,grossKg:String(gross??'').trim()?Number(gross):null}
  })
  // A row with unknown CBM or unsupported packaging still contributes its weight.
  const grossWeights=cargoRows.map(row=>Number(row.grossWeight))
  const grossKg=grossWeights.every(weight=>Number.isFinite(weight)&&weight>0)
    ? grossWeights.reduce((sum,weight)=>sum+weight,0) : null
  const commercialCBM=cargoRows.reduce((sum,row)=>sum+Math.max(0,Number(row.cbm)||0),0)
  const issue=grossKg===null?'weight-missing':grossKg>truckLimits.grossKg?'weight-limit'
    :commercialCBM>truckLimits.capacityCBM+1e-9?'volume-limit':undefined
  return {input:{measuredCargo,warnings,grossKg,commercialCBM,issue},firstRow:cargoRows[0]}
}

export function planTruckCargo({measuredCargo,...summary}:ReturnType<typeof readTruckCargo>['input']) {
  return {...summary,result:planLaboratoryTruck(measuredCargo,truckLaboratoryMeasurements)}
}

export function invoiceTruckLoading(rows:readonly InvoiceItem[],number:string,supplier:string,registeredTruck=false) {
  const {input,firstRow}=readTruckCargo(rows,number,supplier,registeredTruck)
  return {...planTruckCargo(input),firstRow}
}

export type InvoiceTruckLoading = ReturnType<typeof planTruckCargo>
export function truckIssueMessage(issue:InvoiceTruckLoading['issue'],language:string) {
  if(issue==='weight-missing')return language==='fa'?'وزن ناخالص همهٔ ردیف‌های تراک باید مشخص باشد.'
    :language==='zh'?'必须填写卡车每行货物的毛重。':'Enter the gross weight for every truck line.'
  if(issue==='weight-limit')return language==='fa'?'وزن ناخالص بار تراک از ۲۲٬۰۰۰ کیلوگرم بیشتر است.'
    :language==='zh'?'卡车货物毛重超过 22,000 公斤。':'Truck cargo exceeds the 22,000 kg gross weight limit.'
  if(issue==='volume-limit')return language==='fa'?'حجم تجاری بار تراک از ۸۰ متر مکعب بیشتر است.'
    :language==='zh'?'卡车货物体积超过 80 立方米。':'Truck cargo exceeds the 80 CBM working capacity.'
}
