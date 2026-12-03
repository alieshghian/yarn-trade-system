import {useEffect,useMemo,useRef,useState,type CSSProperties} from 'react'
import {FormDocumentDialog} from './FormDocumentDialog'
import {designerActionLabel,designerActionStyle,designerActionTextStyle,emptyDesignerDraft,type DesignerDraft} from './designer'
import type {BaseFormAction} from './types'
import {advanceEntryFocus,entryNavigationScope,nextOrderedEntryControl} from '../../formInteraction'
import './invoiceDetailsTabs.css'

const actions:BaseFormAction[]=[
  {id:'invoice-attachments.add',code:'',label:{fa:'افزودن ضمیمه',en:'Add attachment',zh:'添加附件'},required:true},
  {id:'invoice-attachments.view',code:'',label:{fa:'مشاهدهٔ ضمائم',en:'View attachments',zh:'查看附件'},required:true},
]
function invoiceAttachmentActions(fieldId?: string): BaseFormAction[] {
  return fieldId ? actions.map(action => ({...action,id:fieldId+':'+action.id})) : actions
}

const previewDraft=emptyDesignerDraft('attachment-library-preview')
const copy = {
  fa: {title:'ضمائم', empty:'بدون ضمیمه', download:'دریافت فایل', noPreview:'برای مشاهده، فایل را دریافت کنید.', readError:'خواندن فایل ممکن نشد.'},
  en: {title:'Attachments', empty:'No attachments', download:'Download file', noPreview:'Download the file to open it.', readError:'The file could not be read.'},
  zh: {title:'附件', empty:'没有附件', download:'下载文件', noPreview:'请下载文件后查看。', readError:'无法读取文件。'}
}
type Attachment={name:string;url:string}
export type InvoiceAttachmentTransport = {
  editable?: boolean
  list: (signal: AbortSignal) => Promise<{id:string;name:string}[]>
  upload: (file: File) => Promise<void>
  download: (id: string, name: string) => Promise<void>
}
type Attachments={files:Attachment[];notes?:string}

function readAttachments(value:string):Attachments {
  try {
    const parsed:unknown=JSON.parse(value)
    if(parsed&&typeof parsed==='object'&&'files' in parsed&&Array.isArray(parsed.files)){
      return {files:parsed.files.filter((file):file is Attachment=>Boolean(file&&typeof file.name==='string'&&typeof file.url==='string'&&file.url.startsWith('data:'))),
        notes:'notes'in parsed&&typeof parsed.notes==='string'?parsed.notes:undefined}
    }
  } catch { /* Existing text values are attachment notes. */ }
  return {files:[],notes:value||undefined}
}
export function invoiceAttachmentFiles(value:string) {
  return readAttachments(value).files
}

function readFile(file:File):Promise<Attachment>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve({name:file.name,url:String(reader.result)})
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function AttachmentPreview({file,language}:{file:Attachment;language:'fa'|'en'|'zh'}) {
  const mime = /^data:([^;,]+)/i.exec(file.url)?.[1].toLowerCase()
  const [failed,setFailed]=useState(false)
  const isText = mime === 'text/plain' || mime === 'text/csv'
  const strings = copy[language]
  const text=useMemo(()=>{
    if(!isText)return null
    const separator=file.url.indexOf(',')
    if(separator<0)return null
    const content=file.url.slice(separator+1)
    try {
      if(!file.url.slice(0,separator).toLowerCase().endsWith(';base64'))return decodeURIComponent(content)
      return new TextDecoder().decode(Uint8Array.from(atob(content),character=>character.charCodeAt(0)))
    } catch { return null }
  },[file.url,isText])
  return <>
    <a className="attachment-download" href={file.url} download={file.name} tabIndex={0}>{strings.download}</a>
    {failed||(isText&&text===null) ? <p role="alert">{strings.readError}</p>
      : mime && /^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/.test(mime)
        ? <img className="attachment-preview-image" src={file.url} alt={file.name} onError={()=>setFailed(true)}/>
        : mime==='application/pdf'
          ? <object className="attachment-preview-pdf" type="application/pdf" data={file.url} aria-label={file.name}><p>{strings.noPreview}</p></object>
          : isText ? <pre className="attachment-preview-text" dir="auto">{text}</pre>
            : <p>{strings.noPreview}</p>}
  </>
}

export function InvoicePaperclip() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 13.5l6.5-6.5a2.1 2.1 0 0 1 3 3l-8 8a3.6 3.6 0 0 1-5-5l8-8a5 5 0 0 1 7 7l-6.5 6.5" strokeLinecap="round"/>
  </svg>
}

export function InvoiceAttachments({value,onChange,editable,language,draft=previewDraft,designerMode=false,fieldId,title,transport,compact,serverDraft}:{
  value:string;onChange:(value:string)=>void;editable:boolean;language:'fa'|'en'|'zh';draft?:DesignerDraft;designerMode?:boolean
  fieldId?:string;title?:string;transport?:InvoiceAttachmentTransport;compact?:boolean;serverDraft?:boolean
}) {
  const [open,setOpen]=useState(false)
  const [selectedFile,setSelectedFile]=useState<number|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const keyboardOpener=useRef<HTMLButtonElement|null>(null)
  const current=useRef({value,editable,onChange})
  current.current={value,editable,onChange}
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const [remoteFiles, setRemoteFiles] = useState<{id:string;name:string}[]>([])
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!transport || !open) return
    const request = new AbortController()
    void transport.list(request.signal).then(items => { if (!request.signal.aborted) setRemoteFiles(items) })
      .catch(error => { if (!request.signal.aborted) setError(String(error.message)) })
    return () => request.abort()
  }, [transport,open,revision])
  const {files,notes}=readAttachments(value)
  const visibleFiles = transport ? remoteFiles.map(file => ({ ...file, url:'' })) : files
  const strings=copy[language]
  const activeFile=selectedFile===null?undefined:visibleFiles[selectedFile]
  const append=async (newFiles:File[])=>{
    if(!newFiles.length||busy)return
    if (serverDraft && newFiles.some(file=>! /\.(pdf|png|jpg|xlsx)$/i.test(file.name) || file.size===0 || file.size>25_000_000)) {
      setError(language==='fa'?'فایل PDF، PNG، JPG یا XLSX تا ۲۵ مگابایت انتخاب کنید.':'Choose a PDF, PNG, JPG or XLSX file up to 25 MB.')
      return
    }
    setBusy(true);setError('')
    try {
      if (transport) {
        for (const file of newFiles) await transport.upload(file)
        return
      }
      const added=await Promise.all(newFiles.map(readFile))
      if(!mounted.current||!current.current.editable)return
      const latest=readAttachments(current.current.value)
      current.current.onChange(JSON.stringify({...latest,files:[...latest.files,...added]}))
    } catch (error) {
      if(mounted.current)setError(transport && error instanceof Error ? error.message : strings.readError)
    } finally {if(mounted.current){setBusy(false);if(transport)setRevision(value=>value+1)}}
  }
  const dialogTitle=title??strings.title
  const count=visibleFiles.length.toLocaleString(language)
  const summary=visibleFiles.length ? (language==='fa'?`${count} فایل`:language==='zh'?`${count} 个文件`:`${count} ${visibleFiles.length===1?'file':'files'}`) : strings.empty
  const [addAction,openAction]=invoiceAttachmentActions(fieldId)
  const openStyle = designerActionStyle(draft,openAction.id)
  for (const [oldToken,fieldToken] of [['--lab-action-bg','--lab-bg'],['--lab-action-text','--lab-text'],['--lab-action-border','--lab-border']]) {
    if (openStyle[oldToken] !== undefined) openStyle[fieldToken] = openStyle[oldToken]
  }
  return <div className={compact?'invoice-bill-documents':'invoice-attachment-actions'} data-invoice-attachments data-attachment-design={designerMode||undefined}>
    <button type="button" data-attachment-action="open" data-enter-control={!compact&&editable&&!designerMode||undefined} data-form-field-surface={compact?undefined:'single'} className={compact?'invoice-container-documents-trigger':'attachment-open-button'}
      style={compact?undefined:openStyle as CSSProperties} title={compact?dialogTitle:designerActionLabel(draft,openAction,language)}
      aria-label={`${dialogTitle} (${summary})`} aria-haspopup="dialog" aria-expanded={open} tabIndex={designerMode?-1:undefined}
      onKeyDown={event=>{
        if (compact || event.key !== 'Enter' || !editable || designerMode || event.defaultPrevented) return
        event.preventDefault()
        const scope = entryNavigationScope(event.currentTarget)
        if (scope?.querySelector('[data-invoice-inline-entry]') && !nextOrderedEntryControl(scope,event.currentTarget)) {
          advanceEntryFocus(scope,event.currentTarget)
          return
        }
        keyboardOpener.current=event.currentTarget
        setOpen(true)
      }}
      onClick={event=>{
        const button=event.currentTarget
        if (designerMode && !button.closest('[data-operational-preview]')) return
        if (compact) event.stopPropagation()
        keyboardOpener.current=!compact&&editable&&event.detail===0 ? button : null
        setOpen(true)
      }}>
      {compact?<InvoicePaperclip/>:<span style={designerActionTextStyle(draft,openAction.id,language)}>{summary}</span>}
    </button>
    {open&&<FormDocumentDialog language={language} title={dialogTitle} panelClassName="attachment-manager"
      onClose={()=>{
        setOpen(false)
        setSelectedFile(null)
        const button=keyboardOpener.current
        keyboardOpener.current=null
        if (button) requestAnimationFrame(()=>{
          const scope=entryNavigationScope(button)
          if (scope) advanceEntryFocus(scope,button)
        })
      }}>
      <input ref={input} type="file" accept={serverDraft?'.pdf,.png,.jpg,.xlsx':undefined} multiple hidden onChange={event=>{const added=Array.from(event.target.files??[]);event.target.value='';void append(added)}}/>
      <button type="button" data-attachment-action="add" className="invoice-attachment-button attachment-add-button"
        style={designerActionStyle(draft,addAction.id) as CSSProperties} disabled={!editable||busy} onClick={()=>input.current?.click()}>
        <span style={designerActionTextStyle(draft,addAction.id,language)}>{designerActionLabel(draft,addAction,language)}</span>
      </button>
      {error&&<p role="alert">{error}</p>}
      {notes&&<p>{notes}</p>}
      {visibleFiles.length ? <ul className="invoice-attachment-list">{visibleFiles.map((file,index)=><li key={index}>
        <button type="button" data-attachment-file aria-pressed={selectedFile===index} onClick={()=>setSelectedFile(index)}><bdi>{file.name}</bdi></button>
        {serverDraft && !transport && editable && <button type="button" disabled={busy}
          aria-label={(language==='fa'?'برداشتن ضمیمهٔ ':'Remove attachment ')+file.name}
          onClick={()=>{setSelectedFile(null);setError('');onChange(JSON.stringify({notes,files:files.filter((_,position)=>position!==index)}))}}>{language==='fa'?'برداشتن':'Remove'}</button>}
      </li>)}</ul> : <p>{strings.empty}</p>}
      {activeFile&&<div className="attachment-viewer">
        <h3><bdi>{activeFile.name}</bdi></h3>
        {transport && 'id' in activeFile ? <button type="button" onClick={() => void transport.download(String(activeFile.id), activeFile.name).catch(error => setError(String(error.message)))}>{strings.download}</button>
          : <AttachmentPreview key={selectedFile} file={activeFile} language={language}/>}
      </div>}
    </FormDocumentDialog>}
  </div>
}
