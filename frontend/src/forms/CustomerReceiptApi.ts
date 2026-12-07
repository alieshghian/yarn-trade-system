import {apiFile, apiRequest} from '../api'
import {getSystemLookupSource, rolePersonCreator, type LookupItem, type LookupPage, type SystemLookupSource} from '../components/base-form/systemLookupSources'
import {isCheck,lineBody,type Draft,type Receipt} from './CustomerReceiptModel'

export const receiptBuyers:SystemLookupSource = {
  ...getSystemLookupSource('persons')!, id:'receipt-buyers', Create:rolePersonCreator('CUSTOMER'), byCode:undefined,
  viewPermission:'finance.view',
  search:(q,page,fields,signal)=>apiRequest<LookupPage>('/api/system-lookups/receipt-buyers?'+new URLSearchParams({q,page:String(page),fields:fields.join(',')}),{signal}),
  byId:(id,signal)=>apiRequest<LookupItem>('/api/system-lookups/receipt-buyers/'+encodeURIComponent(id),{signal})
}
const path='/api/finance/customer-receipts'
export const readReceipt=(id:string,signal?:AbortSignal)=>apiRequest<Receipt>(path+'/'+encodeURIComponent(id),{signal})
export const postReceipt=(draft:Draft)=>apiRequest<Receipt>(path,{method:'POST',body:JSON.stringify({
  requestId:draft.requestId,customerId:draft.customerId,saleId:draft.sale?.id??null,
  documentDate:draft.documentDate,description:draft.description,lines:draft.lines.map(lineBody)
})})
const photosPath=(checkId:string)=>path+'/checks/'+encodeURIComponent(checkId)+'/attachments'
export type PhotoInfo={id:string;originalFileName:string;description:string|null}
export const listPhotos=(checkId:string,signal?:AbortSignal)=>apiRequest<PhotoInfo[]>(photosPath(checkId),{signal})
export const readPhoto=(checkId:string,id:string,signal:AbortSignal)=>apiFile(photosPath(checkId)+'/'+encodeURIComponent(id),{signal})
export async function uploadPhotos(draft:Draft, saved:Receipt) {
  for (const [index,row] of draft.lines.entries()) {
    if (!isCheck(row.method) || !row.photos.length) continue
    const check=saved.lines.find(line=>line.lineNumber===index+1)
    if(!check?.checkId || check.method!==row.method || check.checkNumber!==lineBody(row).checkNumber)
      throw new Error('ردیف متناظر چک برای پیوست پیدا نشد.')
    const existing=await listPhotos(check.checkId)
    for (const photo of row.photos) {
      // The stable marker also covers a lost upload response before retry.
      if(existing.some(item=>item.description===photo.key)) continue
      const body=new FormData()
      body.append('file',photo.file); body.append('documentType','CheckPhoto'); body.append('description',photo.key)
      await apiRequest(photosPath(check.checkId),{method:'POST',body})
    }
  }
}
