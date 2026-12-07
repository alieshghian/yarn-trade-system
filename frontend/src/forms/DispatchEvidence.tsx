import {useEffect, useRef, useState} from 'react'
import {apiRequest, downloadAttachment} from '../api'
import type {Language} from '../i18n'
import {FormDocumentDialog} from '../components/base-form/FormDocumentDialog'

type Evidence = {id:string; originalFileName:string}

export default function DispatchEvidence({orderId,number,language,canUpload,onChanged,onClose}:{
  orderId:string; number:string; language:Language; canUpload:boolean; onChanged:()=>void; onClose:()=>void
}) {
  return <DocumentEvidence path={'/api/dispatch-orders/'+orderId+'/evidence'} title={'مدرک خروج حوالهٔ '+number}
    uploadLabel="پیوست مدرک خروج" language={language} canUpload={canUpload} onChanged={onChanged} onClose={onClose}/>
}

export function DocumentEvidence({path,title,uploadLabel,language,canUpload,onChanged,onClose}:{
  path:string; title:string; uploadLabel:string; language:Language; canUpload:boolean; onChanged?:()=>void; onClose:()=>void
}) {
  const [files,setFiles]=useState<Evidence[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const locked=useRef(false)
  useEffect(()=>{
    const request=new AbortController()
    void apiRequest<Evidence[]>(path,{signal:request.signal}).then(setFiles)
      .catch(reason=>{if(!request.signal.aborted)setError(reason.message)})
    return ()=>request.abort()
  },[path])
  async function upload(file:File){
    if(locked.current)return
    locked.current=true;setBusy(true);setError('')
    try {
      const body=new FormData();body.append('file',file)
      const saved=await apiRequest<Evidence>(path,{method:'POST',body})
      setFiles(previous=>[saved,...previous.filter(item=>item.id!==saved.id)])
      onChanged?.()
    }catch(reason){setError((reason as Error).message)}
    finally{locked.current=false;setBusy(false)}
  }
  return <FormDocumentDialog title={title} language={language} onClose={()=>{if(!busy)onClose()}}>
    {canUpload&&<label>{uploadLabel} <input type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={busy}
      onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void upload(file)}}/></label>}
    {files.length>0?<ul>{files.map(file=><li key={file.id}>
      <button type="button" onClick={()=>void downloadAttachment(file.id,file.originalFileName,path)
        .catch(reason=>setError(reason.message))}>{file.originalFileName}</button>
    </li>)}</ul>:<p>مدرکی ثبت نشده است.</p>}
    {error&&<p role="alert">{error}</p>}
  </FormDocumentDialog>
}
