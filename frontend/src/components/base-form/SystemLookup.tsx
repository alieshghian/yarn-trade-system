import {Suspense,useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {FormValueList} from './FormValueList'
import {FormDocumentDialog} from './FormDocumentDialog'
import {getSystemLookupSource,canReadLookup,canCreateLookup,normalizeLookupSettings,type LookupItem,type SystemLookupSource} from './systemLookupSources'
import {resolveListSettings,componentAccessAllowed,type ListSettingsPatch} from './componentListSettings'
import {useComponentListContext} from './ComponentListContext'
import {useComponentBehavior} from './useComponentBehavior'
import type {Language} from '../../i18n'

export type SystemLookupProps={field:string;label:string;value:string;onChange:(id:string)=>void;language:Language;disabled?:boolean;required?:boolean;settings?:unknown;listSettings?:ListSettingsPatch;componentDefinitionId?:string;sourceOverride?:SystemLookupSource;displayItem?:LookupItem;actorRole?:'admin'|'user';ownerId?:string;onCreationChange?:(creating:boolean)=>void;onSelected?:(item:LookupItem)=>void;onChoose?:(item:LookupItem|null)=>void;fitResults?:boolean;entryFocus?:boolean;minListWidth?:number}
/** Stable record IDs are values; the shared value-list engine owns browsing and keyboard selection. */
export function SystemLookup({field,label,value,onChange,language,disabled=false,required,settings,componentDefinitionId='base-form.system-lookup',listSettings,sourceOverride,displayItem,actorRole,ownerId,onCreationChange,onSelected,onChoose,fitResults,entryFocus,minListWidth}:SystemLookupProps){
 const config=normalizeLookupSettings(settings),context=useComponentListContext(),behavior=useComponentBehavior(componentDefinitionId,undefined,context.behaviorOverrides)
 const rules=resolveListSettings(behavior.listSettings,context.settings,listSettings),role=actorRole??context.role??'user'
 const source=sourceOverride??getSystemLookupSource(config.sourceId),permitted=Boolean(source&&(sourceOverride||canReadLookup(source)))
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[page,setPage]=useState(1),[items,setItems]=useState<LookupItem[]>([]),[total,setTotal]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 const [creating,setCreating]=useState(false),[saved,setSaved]=useState<LookupItem|null>(null),[selected,setSelected]=useState<LookupItem|null>(null)
 const [codeDraft,setCodeDraft]=useState<string|null>(null),[codeError,setCodeError]=useState('')
 const draftText=useRef<string|null>(null)
 const hasDisplayItem=Boolean(value && displayItem?.id===value)
 const codeRequest=useRef<AbortController|null>(null)
 useEffect(()=>()=>codeRequest.current?.abort(),[source])
 const host=useRef<HTMLDivElement>(null),generation=useRef(0),fa=language==='fa'
 useEffect(()=>{onCreationChange?.(creating);return()=>onCreationChange?.(false)},[creating,onCreationChange])
 const fieldsKey=rules.searchFields.filter(f=>['code','name'].includes(f)).join(',')||'code,name'
 const requestedSearch=useRef('')
 const resetSearch=useCallback((text:string)=>{
   if(text!==requestedSearch.current){
     requestedSearch.current=text
     ++generation.current
     setLoading(true)
   }
   setQuery(text);setPage(1)
 },[])
 useEffect(()=>{requestedSearch.current='';setItems([]);setSelected(null);setSaved(null);setPage(1);setQuery('');setError('');setCreating(false)},[source])
 useEffect(()=>{
   if(!value){setSelected(null);return}
   if(!source||!permitted||hasDisplayItem)return
   // A selected/search-created item already carries the authoritative display data.
   if(selected?.id===value)return
   const abort=new AbortController();setSelected(null)
   source.byId(value,abort.signal).then(item=>{if(!abort.signal.aborted)setSelected(item)}).catch(e=>{if(!abort.signal.aborted)setError(String(e instanceof Error?e.message:e))})
   return()=>abort.abort()
 },[source,value,permitted,hasDisplayItem])
 useEffect(()=>{
   if(!open||!source||!permitted)return
   const abort=new AbortController(),ticket=++generation.current
   setLoading(true);setError('')
   const timer=setTimeout(()=>{void source.search(query,page,fieldsKey.split(','),abort.signal,ownerId).then(result=>{
     if(abort.signal.aborted||generation.current!==ticket)return
     setItems(current=>[...new Map([...(page===1?[]:current),...result.items].map(item=>[item.id,item])).values()]);setTotal(result.total)
   }).catch(e=>{if(!abort.signal.aborted&&generation.current===ticket)setError(e instanceof Error?e.message:String(e))}).finally(()=>{if(!abort.signal.aborted&&generation.current===ticket)setLoading(false)})},query?140:0)
   return()=>{clearTimeout(timer);abort.abort()}
 },[open,source,permitted,query,page,fieldsKey,retry,ownerId])
 const mayCreate=Boolean(source?.Create&&permitted&&(source.createPermission?canCreateLookup(source):Boolean(sourceOverride))&&componentAccessAllowed(rules.permissions.add,role))
 const refocus=()=>requestAnimationFrame(()=>host.current?.querySelector<HTMLElement>('[data-field]')?.focus({preventScroll:true}))
 const choose=(item:LookupItem, advanceImmediately=false)=>{
   resetCode()
   setSelected(item)
   onChange(item.id)
   onChoose?.(item)
   setSaved(null)
   setCreating(false)
   setOpen(false)
   if (!onSelected) refocus()
   else if (advanceImmediately) onSelected(item)
   else requestAnimationFrame(()=>onSelected(item))
 }
 const resetCode = () => {
   codeRequest.current?.abort()
   codeRequest.current = null
   draftText.current=null
   setCodeDraft(null)
   setCodeError('')
 }
 const codeEntry = source?.byCode ? {
   draft:codeDraft,error:codeError,
   change:(text:string)=>{resetCode();draftText.current=text;setCodeDraft(text)},
   reset:resetCode,
   commit:async (code:string)=>{
     if (codeRequest.current || draftText.current?.trim()!==code || !permitted || disabled) return
     const request = new AbortController()
     codeRequest.current = request
     setCodeError('')
     try {
       const item = await source.byCode!(code,request.signal)
       if (request.signal.aborted) return
       choose(item, Boolean(entryFocus) && config.selectedDisplay === 'colorCode')
       return true
     } catch (reason) {
       if (!request.signal.aborted) setCodeError(reason instanceof Error && 'status' in reason && reason.status===404
         ? (config.selectedDisplay==='colorCode' ? (fa?`رنگ ${code} برای این کالا یافت نشد.`:`Color ${code} was not found for this product.`) : (fa?`کد واردشده در «${label}» پیدا نشد.`:`No exact match for ${label}.`))
         : config.selectedDisplay==='colorCode' ? (fa?'ارتباط با سرور برای بررسی رنگ برقرار نشد. دوباره اینتر بزنید.':'Color lookup failed. Press Enter to retry.')
         : (fa?`خواندن کد در «${label}» ممکن نشد.`:`Could not look up ${label}.`))
     } finally {
       if (codeRequest.current===request) codeRequest.current=null
     }
   },
 } : undefined
 // A typed invoice color is a candidate until the product-scoped exact lookup
 // succeeds. Keep the table from consuming an exit key or selecting another
 // row while the request is pending. The chevron remains available to correct it.
 useLayoutEffect(()=>{
   if(config.selectedDisplay!=='colorCode'||codeDraft===null||open||!codeEntry)return
   const input=host.current?.querySelector<HTMLTextAreaElement>('textarea[data-field]')
   if(!input)return
   const verify=()=>{if(codeDraft.trim())void codeEntry.commit(codeDraft.trim());else setCodeError(fa?'رنگ این کالا را انتخاب کنید.':'Select a color for this product.')}
   const key=(event:KeyboardEvent)=>{
     if(event.target!==input||event.isComposing)return
     if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();resetCode();return}
     if(!['Enter','Tab','F3'].includes(event.key))return
     event.preventDefault();event.stopImmediatePropagation();if(!event.repeat)verify()
   }
   const outside=(event:Event)=>{
     if(!(event.target instanceof Element)||host.current?.contains(event.target)||!event.target.closest('.laboratory-form-frame'))return
     event.preventDefault();event.stopImmediatePropagation();if(event.type==='pointerdown')verify()
   }
   window.addEventListener('keydown',key,true)
   window.addEventListener('pointerdown',outside,true)
   window.addEventListener('click',outside,true)
   return ()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('pointerdown',outside,true);window.removeEventListener('click',outside,true)}
 })
 const cancelCreation=()=>{setCreating(false);setSaved(null);refocus()}
 useEffect(()=>{if(open&&mayCreate)void source?.preloadCreate?.().catch(()=>{/* The create dialog owns load failures. */})},[open,mayCreate,source])
 const Create=source?.Create
 const all=[...(hasDisplayItem && displayItem ? [displayItem] : []),...items,...(selected?[selected]:[]),...(saved?[saved]:[])]
 const rootNameOnly=config.sourceId==='productGroups'||source?.id==='productGroups'
 const selectedPath=rootNameOnly?all.find(item=>item.id===value)?.name:undefined
 const display=(id:string)=>{const item=all.find(item=>item.id===id);return item?[item.code,item.name,item.colorCode].filter(Boolean).join(' — '):id}
 return <div ref={host} className="system-lookup" data-lookup-source={source?.id??''} data-lookup-selected-display={rootNameOnly?'root-name':undefined} title={selectedPath||undefined}
   onBlurCapture={event=>{
     if(config.selectedDisplay!=='colorCode'||draftText.current===null||open||!codeEntry||!event.relatedTarget||host.current?.contains(event.relatedTarget)||
       event.relatedTarget.closest('[data-component-popup]'))return
     event.stopPropagation()
     refocus()
     if(draftText.current.trim())void codeEntry.commit(draftText.current.trim())
     else setCodeError(fa?'رنگ این کالا را انتخاب کنید.':'Select a color for this product.')
   }}>
   <FormValueList field={field} label={label} primary={value} numbers={items.map(item=>item.id)} listPrimary="" disabled={disabled||!permitted||creating} required={required} fa={fa} multiline fitResults={fitResults} entryFocus={entryFocus} minListWidth={minListWidth} inlineLookup={config.selectedDisplay!=='colorCode'} onAdvance={onSelected?()=>{const current=all.find(item=>item.id===value);if(current)onSelected(current)}:undefined} codeEntry={codeEntry}
     componentDefinitionId={componentDefinitionId} listSettings={{...rules,allowEmpty:!required&&rules.allowEmpty,searchEnabled:true,addPlacement:rules.addPlacement==='beside'?'popup':rules.addPlacement,permissions:{...rules.permissions,edit:'none',remove:'none',setDefault:'none'}}}
     addLabel={fa?`ایجاد ${source?.title.fa.replace(/^تعریف\s*/,'')??label} (Insert)`:`Create — ${source?.title.en??label} (Insert)`} actorRole={role} formatSelectedValue={rootNameOnly?id=>all.find(item=>item.id===id)?.name.split(' / ')[0].trim()??'':config.selectedDisplay&&config.selectedDisplay!=='codeAndName'?id=>all.find(item=>item.id===id)?.[config.selectedDisplay as 'name'|'code'|'colorCode']??'':undefined} formatValue={display} onSearchChange={resetSearch} onPopupChange={setOpen} canAdd={mayCreate} onCreateRequested={()=>{if(mayCreate&&!disabled){setCreating(true);setSaved(null);setOpen(false)}}}
     searchPending={loading} isOptionDisabled={id=>Boolean(items.find(item=>item.id===id)?.disabled)} onSelectValue={id=>{if(!id&&!required){setSelected(null);onChange('');onChoose?.(null)}else if(!loading){const item=items.find(item=>item.id===id);if(item&&!item.disabled)choose(item)}}} onChange={()=>false}
     listLabel={(fa?'جست‌وجو و انتخاب ':'Search and select ')+label}
     searchFooter={<div className="system-lookup-search-status">{loading&&<span role="status">{fa?'در حال جست‌وجو…':'Searching…'}</span>}{error&&<div role="alert">{error}<button type="button" onClick={()=>setRetry(v=>v+1)}>{fa?'تلاش دوباره':'Retry'}</button></div>}{!loading&&!error&&!items.length&&<span>{fa?'موردی پیدا نشد.':'No matches.'}</span>}{!loading&&items.length<total&&<button type="button" onClick={()=>setPage(v=>v+1)}>{fa?'نتایج بیشتر':'More results'}</button>}</div>}/>
   {codeError && (config.selectedDisplay==='colorCode'&&host.current
     ? <ColorCodeError host={host.current} message={codeError}/>
     : <small role="alert" className="lookup-code-error">{codeError}</small>)}
   {!source&&<small role="status">{fa?'منبع تعاریف را در تنظیمات فیلد انتخاب کنید.':'Choose a source in field settings.'}</small>}
   {source&&!permitted&&<small role="alert">{fa?'مجوز مشاهدهٔ این منبع را ندارید.':'You do not have access to this source.'}</small>}
   {creating&&Create&&<Suspense fallback={<small role="status">{fa?'در حال بازکردن فرم…':'Opening form…'}</small>}><FormDocumentDialog language={language} title={(fa?'افزودن — ':'Create — ')+source!.title[language]} onClose={()=>{if(saved||window.confirm(fa?'فرم ایجاد بسته شود؟ اطلاعات ثبت‌نشده از دست می‌رود.':'Close the create form and discard unsaved changes?'))cancelCreation()}} panelClassName="system-lookup-create-dialog">
     {saved?<div className="lookup-saved-record"><p>{fa?'رکورد با موفقیت ثبت شد: ':'Record saved: '}{display(saved.id)}</p><button type="button" onClick={()=>choose(saved)}>{fa?'انتخاب و بازگشت':'Select and return'}</button><button type="button" onClick={cancelCreation}>{fa?'بازگشت بدون انتخاب':'Return without selection'}</button></div>:<Create language={language} onCancel={cancelCreation} onSaved={item=>{if(config.returnMode==='selectAfterSave')setSaved(item);else choose(item)}}/>}
   </FormDocumentDialog></Suspense>}
 </div>
}

function ColorCodeError({host,message}:{host:HTMLElement;message:string}){
 const [position,setPosition]=useState<{left:number;top:number}>()
 useLayoutEffect(()=>{
   const place=()=>{
     const rect=host.getBoundingClientRect()
     setPosition({left:Math.max(4,Math.min(rect.left,innerWidth-Math.min(416,innerWidth-8))),top:rect.top-4})
   }
   place()
   window.addEventListener('scroll',place,true)
   window.addEventListener('resize',place)
   return ()=>{window.removeEventListener('scroll',place,true);window.removeEventListener('resize',place)}
 },[host])
 return position?createPortal(<div role="alert" className="invoice-entry-issue" style={position}>{message}</div>,document.body):null
}
