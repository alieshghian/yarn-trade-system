import {apiFile, apiRequest} from '../api'
import {getSystemLookupSource, rolePersonCreator, type LookupItem, type LookupPage, type SystemLookupSource} from '../components/base-form/systemLookupSources'
import {isBankTransfer,isCheck,lineBody,type Draft,type Receipt} from './CustomerReceiptModel'

export const receiptBuyers:SystemLookupSource = {
  ...getSystemLookupSource('persons')!, id:'receipt-buyers', Create:rolePersonCreator('CUSTOMER'),
  byCode:(code,signal)=>apiRequest<LookupItem>('/api/system-lookups/receipt-buyers/by-code?'+new URLSearchParams({code}),{signal}),
  viewPermission:'finance.view',
  search:(q,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/receipt-buyers?'+new URLSearchParams({q,page:String(page),fields:fields.join(',')}),{signal}),
  byId:(id,signal)=>apiRequest<LookupItem>('/api/system-lookups/receipt-buyers/'+encodeURIComponent(id),{signal})
}
const path='/api/finance/customer-receipts'
export const readReceipt=(id:string,signal?:AbortSignal)=>apiRequest<Receipt>(path+'/'+encodeURIComponent(id),{signal})
export const postReceipt=(draft:Draft,salesCenterId?:string)=>apiRequest<Receipt>(path,{method:'POST',body:JSON.stringify({
  requestId:draft.requestId,salesCenterId,customerId:draft.customerId,saleId:draft.sale?.id??null,
  documentDate:draft.documentDate,description:draft.description,lines:draft.lines.map(row=>lineBody(draft.treasuryCashboxId&&!isBankTransfer(row.method)?{...row,treasuryAccountId:draft.treasuryCashboxId}:row))
})})
export const changePostedReceipt=(receipt:Receipt,reason:string,correction?:{documentDate:string;lines:{id:string;amountIRR:string}[]})=>
  apiRequest<Receipt>(path+'/'+encodeURIComponent(receipt.id)+(correction?'/correction':'/reversal'),{
    method:correction?'PUT':'POST',
    body:JSON.stringify({rowVersion:receipt.rowVersion,reason,...correction})
  })
const photosPath=(checkId:string)=>path+'/checks/'+encodeURIComponent(checkId)+'/attachments'
const bankPhotosPath=(lineId:string)=>path+'/bank-lines/'+encodeURIComponent(lineId)+'/attachments'
export type PhotoInfo={id:string;originalFileName:string;description:string|null}
export const listPhotos=(id:string,signal?:AbortSignal,bank=false)=>apiRequest<PhotoInfo[]>((bank?bankPhotosPath:photosPath)(id),{signal})
export const readPhoto=(parentId:string,id:string,signal:AbortSignal,bank=false)=>apiFile((bank?bankPhotosPath:photosPath)(parentId)+'/'+encodeURIComponent(id),{signal})
export async function uploadPhotos(draft:Draft, saved:Receipt) {
  for (const [index,row] of draft.lines.entries()) {
    if (!row.photos.length) continue
    const line = saved.lines.find(item=>item.lineNumber===index+1)
    const check = isCheck(row.method)
    if (!line || line.method!==row.method || (check && (!line.checkId || line.checkNumber!==lineBody(row).checkNumber)))
      throw new Error('ردیف متناظر برای پیوست پیدا نشد.')
    const parentId = check ? line.checkId! : line.id
    const existing = await listPhotos(parentId,undefined,!check)
    for (const photo of row.photos) {
      // The stable marker also covers a lost upload response before retry.
      if(existing.some(item=>item.description===photo.key)) continue
      const body=new FormData()
      body.append('file',photo.file); body.append('documentType',check?'CheckPhoto':'BankReceiptPhoto'); body.append('description',photo.key)
      await apiRequest((check?photosPath:bankPhotosPath)(parentId),{method:'POST',body})
    }
  }
}

