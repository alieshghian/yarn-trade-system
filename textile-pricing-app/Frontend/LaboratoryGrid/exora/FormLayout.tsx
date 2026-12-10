import { createPortal } from 'react-dom'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type DragEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { request, message } from '../api'
import { functionKeyFromEvent } from './functionKeys'
import { TypingInput } from './TypingField'
import { AutoLayoutControls } from './AutoLayoutControls'
import { readDraft, removeDraft, writeDraft } from './entryDraft'
import { arrangeRows, arrangeSingleRow, assignOrders, byPosition, defaultInlineGap, inlineGeometry, maxInlineGap, maxRowGap, maxRows, minimumTracks,
  positionField, reorderWithinRow, resizedFields, setInlineSpacing, setRowSpacing, tracks,
  type AutoLayoutSettings, type Layout, type PositionedField } from './layoutGeometry'
import { isIndependentProductionGroup, keepProductionPairsTogether, isPairedProductionGroup } from '../production-layout-fields'
import { trackLayoutPointer, type LayoutPointer } from '../layout-pointer-drag'
import { frameGridGeometry, projectedInlineGap, measureAutoRows, readFrameGridSize, type FrameGridSize } from './layoutFrame'
import './form-layout.css'

type Preferences={organization?:Layout;canPublish:boolean}
type Definition={id:string;title:string;group:string;enter:boolean;hidden:boolean;hideable:boolean}
type GridSize=FrameGridSize
type Drop={row:number;start:number;width:number;group:string;edge?:'top'|'bottom';fields?:PositionedField[];swap?:string;slot?:string}
type History={past:PositionedField[][];fields:PositionedField[];future:PositionedField[][]}
type LayoutDraft={base:string;fields:PositionedField[]}
type DraftSession={baseline:PositionedField[];scope:string;base:string}
type Design={preview:boolean;busy:boolean;selected:ReadonlySet<string>;hide:(id:string,hidden:boolean)=>void;ranks:Map<string,number>;drop?:Drop;source?:string;
  pointerDrag:(id:string,event:PointerEvent<HTMLElement>,offset:number)=>void;select:(id:string,toggle?:boolean)=>void;drag:(id?:string,offset?:number)=>void;hover:(event:DragEvent<HTMLDivElement>,append?:boolean)=>void;
  release:(event:DragEvent<HTMLDivElement>,append?:boolean)=>void;resize:(id:string,event:PointerEvent<HTMLElement>)=>void
  space:(id:string,event:PointerEvent<HTMLElement>,axis:'inline'|'row')=>void}
const LayoutContext=createContext<Layout|undefined>(undefined)
const DesignContext=createContext<Design|undefined>(undefined)
const GridContext=createContext({columns:1,adapted:false,group:'main',replica:false,compact:false,newFields:new Map<string,number>(),
  gutter:defaultInlineGap,offsets:new Map<string,number>(),framePlacements:new Map<string,{start:number;width:number;row:number}>()})
const FieldWidthContext=createContext(230)
const fieldSelector=':scope > [data-layout-id], :scope > .layout-entry > [data-layout-id]'
const newWidth=(id:string)=>id==='attachment'?40:tracks
export function useFormLayout(form:string|undefined,storage:string,initial?:Preferences) {
  const [preferences,setPreferences]=useState<Preferences>(initial??{canPublish:false})
  const [error,setError]=useState('')
  const [loaded,setLoaded]=useState(Boolean(initial))
  const path='/form-layouts/'+form
  useEffect(()=>{
    if(!form||initial)return
    let live=true
    setPreferences({canPublish:false});setError('');setLoaded(false)
    void request<Preferences>(path).then(value=>{if(live){setPreferences(value);setLoaded(true)}})
      .catch(e=>{if(live)setError(message(e))})
    return ()=>{live=false}
  },[form,path,storage,initial])
  async function write(layout?:Layout){
    await request(path+'/organization',layout?'PUT':'DELETE',layout)
    setPreferences(value=>({...value,organization:layout}))
  }
  const organization=preferences.organization
  const effective=organization?.version===1||organization?.version===2?organization:undefined
  return {canPublish:preferences.canPublish,effective,write,error,loaded}
}


const readSize=readFrameGridSize

function missingRows(ids:string[],fields:PositionedField[]){
  const occupied=new Set(fields.map(field=>field.row))
  let next=Math.max(0,...occupied)+1
  const rows=new Map<string,number>()
  for(const id of ids.filter(id=>!fields.some(field=>field.id===id))){
    while(next<=maxRows&&occupied.has(next))next++
    if(next>maxRows)next=Array.from({length:maxRows},(_,index)=>index+1).find(row=>!occupied.has(row))??next
    occupied.add(next);rows.set(id,next++)
  }
  return rows
}

export function LayoutGrid({children,group='main',className='',entryDisabled,auxiliary,replica=false,compact=false,title}:{
  children:ReactNode;group?:string;className?:string;entryDisabled?:boolean;auxiliary?:ReactNode;replica?:boolean;compact?:boolean;title?:string
}) {
  const layout=useContext(LayoutContext)
  const design=useContext(DesignContext)
  const min=useContext(FieldWidthContext)
  const grid=useRef<HTMLDivElement>(null)
  const autoRows=useRef<ReturnType<typeof measureAutoRows>>(undefined)
  const [size,setSize]=useState<GridSize>({width:0,gap:0,reference:0,scale:1})
  const [ids,setIds]=useState<string[]>([])
  const [visibleIds,setVisibleIds]=useState<string[]>([])
  useLayoutEffect(()=>{
    const element=grid.current
    if(!element)return
    const measure=()=>setSize(old=>{
      const next=readSize(element)
      if (layout?.version!==2&&(!next.reference || !autoRows.current?.boxes.length)) autoRows.current=measureAutoRows(element,fieldSelector,next.reference/next.scale)
      return old.width===next.width&&old.gap===next.gap&&old.reference===next.reference&&old.scale===next.scale&&old.balanced===next.balanced?old:next
    })
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(element)
    return ()=>observer.disconnect()
  },[children,auxiliary,layout])
  useLayoutEffect(()=>{
    const element=grid.current
    if(!element)return
    const fields=[...element.querySelectorAll<HTMLElement>(fieldSelector)]
    const update=(next:string[])=>(previous:string[])=>previous.length===next.length&&
      previous.every((id,index)=>id===next[index])?previous:next
    setIds(update(fields.map(child=>child.dataset.layoutId!)))
    setVisibleIds(update(fields.filter(child=>!child.hidden).map(child=>child.dataset.layoutId!)))
  },[children,auxiliary,layout])
  const positioned=layout?.version===2?layout.fields.filter(field=>field.group===group&&ids.includes(field.id)):[]
  const geometryFields=positioned.filter(field=>visibleIds.includes(field.id))
  const {gutter,offsets}=inlineGeometry(geometryFields,size.width)
  const needsMinimumWidth=geometryFields.some(field=>!field.hidden&&field.width<minimumTracks(field.id,size.width,gutter))
  const balanced=Boolean(size.balanced&&layout?.version===2&&size.width>0&&(needsMinimumWidth||(!compact&&size.width<660)))
  const frame=frameGridGeometry(geometryFields,{...size,balanced},layout?.version===2?undefined:autoRows.current)
  const fitted=(size.reference>0||balanced||frame.placements.size>0)&&size.width+1>=frame.minimum
  const lastRow=Math.max(0,...positioned.map(field=>field.row))
  const adapted=layout?.version===2&&size.width>0&&!fitted&&((!compact&&size.width<660)||
    positioned.some(field=>!field.hidden&&field.width<minimumTracks(field.id,size.width,gutter)))
  const explicit=layout?.version===2&&!adapted
  const frameAuto=fitted&&layout?.version!==2&&frame.placements.size>0
  const capacity=Math.max(1,Math.floor((size.width+size.gap)/(min+size.gap)))
  const legacy=layout?.version===1?layout.fields:[]
  const columns=Math.min(8,capacity,Math.max(1,ids.reduce((total,id)=>total+(legacy.find(field=>field.id===id)?.span??1),0)))
  const source=!replica&&positioned.find(field=>field.id===design?.source)
  const marker=!replica&&explicit&&design&&!design.preview&&design.drop?.group===group?design.drop:undefined
  const markerFields=marker?.fields?.filter(field=>field.group===group)
  const markerGeometry=markerFields?inlineGeometry(markerFields):{gutter,offsets}
  const markerOffset=markerGeometry.offsets.get(design?.source??'')??0
  const markerPlacement=fitted&&markerFields
    ?frameGridGeometry(markerFields,{...size,balanced}).placements.get(design?.source??'')
    :undefined
  const newRow=explicit&&source&&lastRow<maxRows&&!design?.preview
  return <GridContext.Provider value={{columns,adapted,group,replica,compact,newFields:missingRows(ids,positioned),gutter,offsets,framePlacements:fitted?frame.placements:new Map()}}>
    {adapted&&<p className="layout-responsive-notice" role="status">عرض پنل برای چیدمان ذخیره‌شده کافی نیست. این نمایش موقت است.</p>}
    <div ref={grid} className={'fields layout-grid '+className} data-layout-group={group} data-layout-replica={replica||undefined} data-layout-group-title={title} data-layout-compact={compact||undefined} data-layout-columns={explicit?tracks:adapted?1:columns}
      data-custom-layout={Boolean(layout)||frameAuto||undefined} data-layout-positioned={explicit||undefined} data-layout-adapted={adapted||undefined}
      data-layout-inline-gutter={gutter} data-layout-frame-min={frame.minimum||undefined}
      onDragOver={explicit&&source&&design&&!design.preview?event=>design.hover(event):undefined}
      onDrop={explicit&&source&&design&&!design.preview?event=>design.release(event):undefined}
      style={frameAuto?{gridTemplateColumns:'minmax(0,1fr)',columnGap:0}:layout?{gridTemplateColumns:explicit?'repeat(120,minmax(0,1fr))':adapted?'minmax(0,1fr)':'repeat('+columns+',minmax(0,1fr))'}:undefined}>
      {entryDisabled===undefined?children:<fieldset className="bare layout-entry" disabled={entryDisabled}>{children}</fieldset>}
      {auxiliary}
      {newRow&&!compact&&<div className="layout-new-row" data-layout-new-row={lastRow+1} style={{gridRow:lastRow+1,gridColumn:'1 / -1'}}
        onDragOver={event=>{event.stopPropagation();design!.hover(event,true)}}
        onDrop={event=>{event.stopPropagation();design!.release(event,true)}}>ایجاد ردیف {lastRow+1}</div>}
      {compact&&marker?.edge&&<div className={'layout-row-insertion layout-row-insertion-'+marker.edge} aria-hidden="true" />}
      {marker&&!marker.edge&&<div className="layout-drop" data-drop-valid={Boolean(marker.fields)}
        data-drop-label={'ردیف '+marker.row+' · شروع '+marker.start} aria-hidden="true"
        style={{gridRow:marker.row,gridColumn:markerPlacement?'1 / -1':(marker.start+1)+' / span '+marker.width,
          inlineSize:markerPlacement?.width,marginInlineStart:markerPlacement?.start??markerOffset,
          marginInlineEnd:markerPlacement||marker.width===tracks?0:markerGeometry.gutter-markerOffset}}/>}
    </div>
  </GridContext.Provider>
}

export function LayoutField({id,title,children,enter=true,hidden=false,hideable=false,section=false}:{id:string;title:string;children:ReactNode;enter?:boolean;hidden?:boolean;hideable?:boolean;section?:boolean}) {
  const layout=useContext(LayoutContext)
  const design=useContext(DesignContext)
  const {columns,adapted,group,replica,compact,newFields,gutter,offsets,framePlacements}=useContext(GridContext)
  const index=layout?.fields.findIndex(field=>field.id===id)??-1
  const field=layout&&index>=0?layout.fields[index]:undefined
  const position=field&&'row' in field&&field.group===group?field:undefined
  const editing=design&&!design.preview&&!replica
  const selected=editing&&design.selected.has(id)
  const layoutHidden=hideable&&position?.hidden
  const dragOffset=useRef(0)
  const [removalMenu,setRemovalMenu]=useState<{x:number;y:number;host:Element}>()
  const menuRef=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!removalMenu||!editing)return
    function closeOutside(event:globalThis.PointerEvent){
      if(event.target instanceof Node&&!menuRef.current?.contains(event.target))setRemovalMenu(undefined)
    }
    menuRef.current?.focus()
    document.addEventListener('pointerdown',closeOutside,true)
    return ()=>document.removeEventListener('pointerdown',closeOutside,true)
  },[removalMenu,editing])
  useEffect(()=>{if(!editing)setRemovalMenu(undefined)},[editing])
  const row=position?.row??newFields.get(id)
  const offset=offsets.get(id)??0
  const framePlacement=framePlacements.get(id)
  const style=layout?.version===2?adapted?{order:((row??1)-1)*tracks+(position?.start??0)}:
    {gridRow:row,gridColumn:framePlacement?'1 / -1':position?(position.start+1)+' / span '+position.width:'1 / span '+newWidth(id),
      inlineSize:framePlacement?.width,
      marginInlineStart:framePlacement?.start??offset,marginInlineEnd:framePlacement||position?.width===tracks?0:gutter-offset,
      marginBlockStart:position?.rowGap??((row??1)>1?'var(--layout-default-row-gap)':0)}:
    framePlacement?{gridRow:framePlacement.row,gridColumn:'1 / -1',inlineSize:framePlacement.width,marginInlineStart:framePlacement.start}:
    layout?{order:index<0?99:index,gridColumn:'span '+Math.min(field&&'span' in field?field.span:1,columns)}:undefined
  return <div className="layout-field" onContextMenu={editing&&!hidden&&!layoutHidden?event=>{
      event.preventDefault()
      event.stopPropagation()
      design.select(id)
      setRemovalMenu({x:Math.max(6,Math.min(event.clientX,window.innerWidth-258)),y:Math.max(6,Math.min(event.clientY,window.innerHeight-120)),host:event.currentTarget.closest('dialog[open]')??document.body})
    }:undefined} hidden={hidden||layoutHidden} data-layout-id={id} data-layout-title={title} data-layout-enter={enter}
    data-layout-hideable={hideable||undefined} data-layout-section={section||undefined}
    data-field-id={id} data-focus-order={enter?(field?.enter??(position?position.row*tracks+position.start:undefined)):undefined}
    data-enter-enabled={field?.skip?'false':undefined}
    data-row={position?.row} data-start={position?.start} data-width={position?.width} data-layout-editable={editing||undefined}
    data-selected={selected||undefined} style={style}>
    <div className="layout-field-content" inert={Boolean(design)&&!section}>{children}</div>
    {editing&&removalMenu&&createPortal(<div ref={menuRef} tabIndex={-1} className="layout-field-removal-menu" dir="rtl"
      style={{left:removalMenu.x,top:removalMenu.y}} aria-label={'عملیات چیدمان '+title}
      onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setRemovalMenu(undefined)}}}>
      <button type="button" disabled={!hideable||design.busy}
        onClick={()=>{design.hide(id,true);setRemovalMenu(undefined)}}>حذف از چیدمان</button>
      <small>{hideable?'پس از انتشار اعمال می‌شود.':'این فیلد در ثبت یا محاسبه استفاده می‌شود.'}</small>
    </div>,removalMenu.host)}
    {editing&&!hidden&&!layoutHidden&&<>
      <span className="layout-hit-area" aria-hidden="true" onClick={event=>design.select(id,event.ctrlKey||event.metaKey)}/>
      <span className="layout-field-select" role="button" tabIndex={0} aria-label={'انتخاب فیلد '+title}
        aria-pressed={selected} draggable={!compact&&!design.busy&&!adapted} data-layout-pointer-grip={compact&&!design.busy&&!adapted||undefined}
        onPointerDown={event=>{
          const field=event.currentTarget.parentElement!
          const bounds=field.getBoundingClientRect()
          dragOffset.current=getComputedStyle(field).direction==='rtl'?bounds.right-event.clientX:event.clientX-bounds.left
          if(compact&&!adapted)design.pointerDrag(id,event,dragOffset.current)
        }}
        onClick={event=>design.select(id,event.ctrlKey||event.metaKey)} onKeyDown={event=>{
          if(event.key==='Enter'||event.key===' '){event.preventDefault();design.select(id,event.ctrlKey||event.metaKey)}
        }} onDragStart={event=>{
          if(design.busy||adapted||event.ctrlKey){event.preventDefault();return}
          design.drag(id,dragOffset.current);event.dataTransfer.setData('text/plain',id);event.dataTransfer.effectAllowed='move'
        }} onDragEnd={()=>design.drag()}>
        <span aria-hidden="true">⠿</span>
        {enter&&<span className="layout-enter-badge" aria-label="شمارهٔ ترتیب Enter">{field?.skip?'–':design.ranks.get(id)}</span>}
      </span>
      {selected&&design.selected.size===1&&!adapted&&<>
        <span className="layout-resize" role="button" aria-label={'تغییر عرض '+title} onPointerDown={event=>design.resize(id,event)}>↔</span>
        <span className="layout-spacing-grip layout-spacing-inline" aria-label={'تنظیم فاصلهٔ افقی '+title}
          onPointerDown={event=>design.space(id,event,'inline')}>⇿</span>
        <span className="layout-spacing-grip layout-spacing-row" aria-label={'تنظیم فاصلهٔ عمودی '+title}
          title="با Ctrl فاصلهٔ بالای همهٔ ردیف‌ها را تغییر دهید" onPointerDown={event=>design.space(id,event,'row')}>↕</span>
      </>}
    </>}
  </div>
}

function readFields(root:HTMLElement):Definition[] {
  return [...root.querySelectorAll<HTMLElement>('[data-layout-id]')].flatMap(field=>{
    const group=field.closest<HTMLElement>('[data-layout-group]')
    return !group?.dataset.layoutReplica&&group?.dataset.layoutGroup&&field.dataset.layoutId&&field.dataset.layoutTitle
      ?[{id:field.dataset.layoutId,title:field.dataset.layoutTitle,group:group.dataset.layoutGroup,
        enter:field.dataset.layoutEnter==='true',hidden:field.hidden,hideable:field.dataset.layoutHideable==='true'}]:[]
  })
}

function initialFields(definitions:Definition[],sizes:Map<string,number>,fieldWidth:number,saved?:Layout) {
  const result:PositionedField[]=[]
  for(const group of new Set(definitions.map(field=>field.group))){
    const ids=definitions.filter(field=>field.group===group&&
      (!field.hidden||saved?.fields.some(item=>item.id===field.id))).map(field=>field.id)
    if(!ids.length)continue
    if(saved?.version===2){
      const existing=saved.fields.filter(field=>field.group===group&&ids.includes(field.id))
      result.push(...existing,...[...missingRows(ids,existing)].map(([id,row])=>
        ({id,group,row,start:0,width:newWidth(id),order:1,enter:null,skip:false})))
      continue
    }
    const known=saved?.fields.filter(field=>ids.includes(field.id))??[]
    const fields=[...known,...ids.filter(id=>id!=='attachment'&&!known.some(field=>field.id===id)).map(id=>({id,span:1,skip:false,enter:null}))]
    // Materialize the legacy auto-flow at a desktop reference width, preserving order, widths and shortcuts.
    const gridWidth=sizes.get(group)||960
    const columns=Math.min(8,Math.max(1,Math.floor((gridWidth+12)/(fieldWidth+12))),fields.reduce((n,field)=>n+field.span,0))
    let row=1,start=0
    for(const field of fields){
      const width=Math.min(tracks,Math.max(minimumTracks(field.id,gridWidth),Math.round(tracks*Math.min(field.span,columns)/columns)))
      if(start+width>tracks){row++;start=0}
      result.push({id:field.id,group,row,start,width,order:1,enter:field.enter,skip:field.skip})
      start+=width
    }
    if(ids.includes('attachment')&&!known.some(field=>field.id==='attachment'))
      result.push({id:'attachment',group,row:row+1,start:0,width:newWidth('attachment'),order:1,enter:null,skip:false})
  }
  return assignOrders(keepProductionPairsTogether(result))
}

function historyOf(fields:PositionedField[]):History{return {past:[],fields,future:[]}}
function sameFields(a:PositionedField[],b:PositionedField[]){
  return a.length===b.length&&a.every((field,index)=>{
    const other=b[index]
    return field.id===other.id&&field.row===other.row&&field.start===other.start&&field.width===other.width&&
      field.enter===other.enter&&field.skip===other.skip&&field.inlineGap===other.inlineGap&&field.rowGap===other.rowGap&&field.hidden===other.hidden
  })
}
export function LayoutDesigner({root,effective,editing,fieldWidth,storage,close,write,children}:{
  root:RefObject<HTMLElement|null>;effective?:Layout;editing:boolean;fieldWidth:number;storage:string;close:()=>void;
  write:(layout?:Layout)=>Promise<void>;children:ReactNode
}) {
  const [definitions,setDefinitions]=useState<Definition[]>([])
  const toolbar=useRef<HTMLElement>(null)
  const dragging=useRef<{id:string;offset:number}>(undefined)
  const pending=useRef(false)
  const [history,setHistory]=useState<History>(()=>historyOf([]))
  const activeDraft=useRef<DraftSession>(undefined)
  const [draftSession,setDraftSession]=useState<DraftSession>()
  const [draftError,setDraftError]=useState('')
  const [liveResize,setLiveResize]=useState<PositionedField[]>()
  const [selection,setSelection]=useState<Set<string>>(()=>new Set())
  const [source,setSource]=useState<string>()
  const [drop,setDrop]=useState<Drop>()
  const [preview,setPreview]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const sizes=useRef(new Map<string,number>())
  const draft=liveResize??history.fields
  function commit(update:(fields:PositionedField[])=>PositionedField[]) {
    if(pending.current)return
    setHistory(current=>{
      const next=assignOrders(keepProductionPairsTogether(update(current.fields)))
      if(sameFields(current.fields,next))return current
      return {past:[...current.past.slice(-49),current.fields],fields:next,future:[]}
    })
  }
  function undo(){
    if(pending.current)return
    setHistory(current=>current.past.length?{
      fields:current.past[current.past.length-1],past:current.past.slice(0,-1),future:[current.fields,...current.future]
    }:current)
  }
  function redo(){
    if(pending.current)return
    setHistory(current=>current.future.length?{
      fields:current.future[0],past:[...current.past,current.fields],future:current.future.slice(1)
    }:current)
  }
  useLayoutEffect(()=>{
    const panel=root.current
    if(!editing||!panel)return
    const fields=readFields(panel)
    sizes.current=new Map([...panel.querySelectorAll<HTMLElement>('.layout-grid:not([data-layout-replica])')].map(grid=>[
      grid.dataset.layoutGroup!,grid.dataset.layoutCompact||grid.clientWidth>=660?grid.clientWidth:960
    ]))
    const first=fields.find(field=>!field.hidden)
    const baseline=initialFields(fields,sizes.current,fieldWidth,effective)
    const scope=storage+'.layout-draft.v1'
    const base=JSON.stringify(effective??null)
    let saved:LayoutDraft|undefined
    setDraftError('')
    try{saved=readDraft<LayoutDraft>(scope)}
    catch(e){setDraftError('خواندن پیش‌نویس چیدمان انجام نشد. '+message(e))}
    const restored=saved&&initialFields(fields,sizes.current,fieldWidth,{version:2,fields:[...saved.fields,...baseline.filter(field=>!saved!.fields.some(item=>item.group===field.group))]})
    const session={baseline,scope,base:saved?.base??base}
    activeDraft.current=session
    setDraftSession(session)
    setDefinitions(fields);setHistory(historyOf(restored??baseline))
    setSelection(new Set(first?[first.id]:[]))
    setPreview(false);setError('')
    setNotice(saved?(saved.base===base?'پیش‌نویس چیدمان بازیابی شد.':'پیش‌نویس بازیابی شد. چیدمان سازمانی از زمان شروع پیش‌نویس تغییر کرده است. قبل از انتشار بررسی کنید.'):'')
    setDrop(undefined);setSource(undefined);setLiveResize(undefined)
    toolbar.current?.focus({preventScroll:true})
    const allowed=(element:EventTarget|null)=>element instanceof Element&&panel.contains(element)&&Boolean(element.closest(
      '.layout-toolbar,.layout-hit-area,.layout-field-select,.layout-resize,.layout-spacing-grip,.directory-tab-buttons button[aria-controls$="-owner"]'))
    const block=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation()}
    const click=(event:MouseEvent)=>{if(event.target instanceof Element&&event.target.closest('.layout-field-removal-menu'))return;if(!allowed(event.target))block(event)}
    const keys=(event:KeyboardEvent)=>{
      if(event.target instanceof Element&&event.target.closest('.layout-field-removal-menu'))return
      if(event.target instanceof Element&&event.target.closest('.pricing-frame-edge')&&event.key.startsWith('Arrow'))return
      if(event.key==='Escape'){block(event);if(!pending.current)close();return}
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='a'&&
        !(event.target instanceof Element&&event.target.matches('input,textarea'))){
        block(event)
        setSelection(new Set(readFields(panel).filter(field=>!field.hidden).map(field=>field.id)))
        return
      }
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&['z','y'].includes(event.key.toLowerCase())&&
        !(event.target instanceof Element&&event.target.matches('input[type=number]'))){
        block(event)
        if(event.shiftKey||event.key.toLowerCase()==='y')redo();else undo()
        return
      }
      if(functionKeyFromEvent(event)||event.key==='Insert'||event.key!=='Tab'&&!allowed(event.target))block(event)
    }
    window.addEventListener('click',click,true)
    window.addEventListener('keydown',keys,true)
    return ()=>{
      window.removeEventListener('click',click,true);window.removeEventListener('keydown',keys,true)
      dragging.current=undefined
      activeDraft.current=undefined
      panel.querySelector<HTMLElement>('.form-gear')?.focus({preventScroll:true})
    }
  },[editing,root,storage])
  useLayoutEffect(()=>{
    if(!editing||!draftSession||activeDraft.current!==draftSession)return
    try{
      if(sameFields(draftSession.baseline,history.fields))removeDraft(draftSession.scope)
      else writeDraft<LayoutDraft>(draftSession.scope,{base:draftSession.base,fields:history.fields})
      setDraftError('')
    }catch(e){setDraftError('ذخیرهٔ پیش‌نویس در این مرورگر انجام نشد. '+message(e))}
  },[editing,draftSession,history.fields])

  const selectedFields=history.fields.filter(field=>selection.has(field.id)&&!field.hidden)
  const selected=selectedFields.length===1?selectedFields[0]:undefined
  const definition=definitions.find(field=>field.id===selected?.id)
  const hiddenFields=definitions.filter(definition=>definition.hideable&&draft.some(field=>field.id===definition.id&&field.hidden))
  const eligible=new Set(definitions.filter(field=>field.enter).map(field=>field.id))
  const groups=[...new Set(definitions.map(field=>field.group))]
  const enterOrder=(group:string)=>draft.filter(field=>field.group===group&&eligible.has(field.id)&&!field.skip&&!field.hidden)
    .sort((a,b)=>(a.enter??Infinity)-(b.enter??Infinity)||byPosition(a,b))
  const ranks=new Map(groups.flatMap(group=>enterOrder(group).map((field,index)=>[field.id,index+1] as const)))

  function select(id:string,toggle=false){
    setSelection(current=>{
      if(!toggle)return new Set([id])
      const next=new Set(current)
      if(next.has(id))next.delete(id);else next.add(id)
      return next
    })
  }
  function hide(id:string,hidden:boolean){
    commit(fields=>fields.map(field=>field.id===id?{...field,hidden}:field))
    if(hidden)setSelection(current=>new Set([...current].filter(key=>key!==id)))
    else select(id)
  }

  function changeEnter(id:string,skip:boolean){
    commit(fields=>fields.map(field=>field.id===id?{...field,skip,enter:null}:field))
  }
  function setRank(position:number){
    if(!selected||!position)return
    const order=enterOrder(selected.group).filter(field=>field.id!==selected.id)
    order.splice(position-1,0,selected)
    const positions=new Map(order.map((field,i)=>[field.id,i+1]))
    commit(fields=>fields.map(field=>positions.has(field.id)?{...field,enter:positions.get(field.id)!}:field))
  }
  function drag(id?:string,offset=0){
    dragging.current=id?{id,offset}:undefined;setSource(id);setDrop(undefined)
    if(id)select(id)
  }
  function pointerDrag(id:string,event:PointerEvent<HTMLElement>,offset:number){
    if(event.button!==0||event.ctrlKey||event.metaKey||busy)return
    const handle=event.currentTarget
    const grid=handle.closest<HTMLElement>('.layout-grid[data-layout-compact]')
    if(!grid)return
    const candidate=(point:LayoutPointer)=>{
      const bounds=grid.getBoundingClientRect()
      if(point.clientX<bounds.left||point.clientX>bounds.right)return
      const field=draft.find(field=>field.id===id)
      if(!field)return
      const peers=draft.filter(peer=>peer.group===field.group)
      const first=Math.min(...peers.map(peer=>peer.row))
      const last=Math.max(...peers.map(peer=>peer.row))
      const section=(grid.closest('[data-beam]')??grid.closest('[data-layout-section]'))?.getBoundingClientRect()
      if(point.clientY<bounds.top||point.clientY>=bounds.bottom){
        if(isPairedProductionGroup(field.group))return
        const top=point.clientY<bounds.top
        if(point.clientY<Math.min(bounds.top-48,section?.top??bounds.top)||
          point.clientY>Math.max(bounds.bottom+48,section?.bottom??bounds.bottom))return
        const row=top?first:last+1
        const fields=insertAtRow(draft,field,row)
        return {row,start:field.start,width:field.width,group:field.group,edge:top?'top':'bottom',fields}
      }
      const tracks=getComputedStyle(grid).gridTemplateRows.split(/\s+/).map(Number.parseFloat)
      let bottom=bounds.top
      const index=tracks.findIndex(height=>(bottom+=height)>point.clientY)
      const row=index>=0&&!peers.some(peer=>peer.row===index+1)?index+1:undefined
      const proposed=targetPosition(grid,point.clientX,point.clientY,row)
      if(proposed&&!proposed.fields&&proposed.row!==field.row&&!isPairedProductionGroup(field.group)){
        const at=proposed.row+(proposed.row>field.row?1:0)
        return {...proposed,row:at,edge:proposed.row>field.row?'bottom':'top',fields:insertAtRow(draft,field,at)}
      }
      return proposed
    }
    trackLayoutPointer(handle,event.nativeEvent,{
      start:()=>drag(id,offset),
      move:point=>setDrop(candidate(point)),
      finish:point=>finishDrop(point?candidate(point):undefined)
    })
  }
  function targetDrop(event:DragEvent<HTMLDivElement>,append:boolean):Drop|undefined{
    const grid=append?event.currentTarget.parentElement!:event.currentTarget
    return targetPosition(grid,event.clientX,event.clientY,append?Number(event.currentTarget.dataset.layoutNewRow):undefined)
  }
  function targetPosition(grid:HTMLElement,clientX:number,clientY:number,appendRow?:number):Drop|undefined{
    const group=grid.dataset.layoutGroup
    const source=dragging.current
    const field=draft.find(item=>item.id===source?.id&&item.group===group)
    if(!source||!field||!grid.clientWidth||!group)return
    const bounds=grid.getBoundingClientRect()
    const rtl=getComputedStyle(grid).direction==='rtl'
    const inline=(coordinate:number)=>rtl?bounds.right-coordinate:coordinate-bounds.left
    const unit=grid.clientWidth/tracks
    const x=inline(clientX)
    const fields=[...grid.querySelectorAll<HTMLElement>(fieldSelector)].filter(item=>!item.hidden&&item.dataset.row)
    const rows=new Map<number,{top:number;bottom:number}>()
    const boxes=new Map<string,{start:number;end:number}>()
    for(const item of fields){
      const row=Number(item.dataset.row), box=item.getBoundingClientRect(), previous=rows.get(row)
      boxes.set(item.dataset.layoutId!,{start:inline(rtl?box.right:box.left),end:inline(rtl?box.left:box.right)})
      rows.set(row,{top:Math.min(previous?.top??Infinity,box.top),bottom:Math.max(previous?.bottom??0,box.bottom)})
    }
    const row=appendRow??[...rows].sort(([,a],[,b])=>
      Math.max(a.top-clientY,clientY-a.bottom,0)-Math.max(b.top-clientY,clientY-b.bottom,0))[0]?.[0]
    if(!row)return
    const peers=draft.filter(peer=>peer.group===group)
    const occupant=peers.find(peer=>{
      const box=boxes.get(peer.id)
      return peer.id!==field.id&&peer.row===row&&box&&x>=box.start&&x<box.end
    })
    const box=occupant&&boxes.get(occupant.id)
    const ratio=box?(x-box.start)/(box.end-box.start):0
    const edge=x-source.offset
    const {offsets,gutter}=inlineGeometry(peers)
    const offset=row===field.row?offsets.get(field.id)??0:0
    const fieldWidth=field.width*unit-(field.width===tracks?0:gutter)
    const boundary=Math.abs(edge)<=1.5*unit?0:
      Math.abs(edge+fieldWidth-grid.clientWidth)<=1.5*unit?tracks-field.width:undefined
    if(boundary!==undefined){
      const aligned=positionField(draft,field,row,boundary)
      const positioned=aligned?.find(item=>item.id===field.id)
      if(positioned)return {row:positioned.row,start:positioned.start,width:field.width,group,fields:aligned}
    }
    const previousRow=Math.max(0,...[...rows.keys()].filter(key=>key<row))
    const nearby=peers.filter(peer=>peer.id!==field.id&&peer.row===previousRow&&boxes.has(peer.id))
      .map(peer=>({id:peer.id,start:boxes.get(peer.id)!.start}))
      .sort((a,b)=>Math.abs(a.start-edge)-Math.abs(b.start-edge))[0]
    const snap=nearby&&Math.abs(nearby.start-edge)<=1.5*unit
    const size={...readFrameGridSize(grid),balanced:false}
    const frame=frameGridGeometry(peers,size)
    const projected=frame.placements.size>0&&size.width+1>=frame.minimum
    if(snap||(projected&&!occupant)){
      let best:Drop|undefined
      let distance=Infinity
      for(let start=0;start<=tracks-field.width;start++){
        const moved=positionField(draft,field,row,start)
        if(!moved)continue
        const movedPeers=moved.filter(peer=>peer.group===group)
        const geometry=projected?frameGridGeometry(movedPeers,size):undefined
        if(geometry&&geometry.minimum>size.width+1)continue
        const inlinePositions=inlineGeometry(movedPeers)
        const painted=geometry?.placements.get(field.id)?.start??start*unit+(inlinePositions.offsets.get(field.id)??0)
        const target=snap?geometry?.placements.get(nearby.id)?.start??nearby.start:edge
        const error=Math.abs(painted-target)
        if(error>=distance)continue
        distance=error
        best={row,start,width:field.width,group,fields:moved}
      }
      if(best)return best
    }
    const swap=ratio>=.25&&ratio<=.75?occupant:undefined
    const start=Math.max(0,Math.min(tracks-field.width,swap?.start??
      (occupant?(ratio<.25?occupant.start-field.width:occupant.start+occupant.width):Math.round((edge-offset)/unit))))
    const proposed=positionField(draft,field,row,start,field.width,swap)
    if(!proposed&&row===field.row&&!isIndependentProductionGroup(field.group)){
      const neighbor=occupant??peers.filter(peer=>peer.id!==field.id&&peer.row===row&&boxes.has(peer.id))
        .sort((a,b)=>Math.abs(boxes.get(a.id)!.start-x)-Math.abs(boxes.get(b.id)!.start-x))[0]
      if(neighbor){
        const rect=boxes.get(neighbor.id)!
        const before=x<(rect.start+rect.end)/2
        const reordered=reorderWithinRow(draft,field,neighbor,before)
        const moved=reordered?.find(peer=>peer.id===field.id)
        if(moved)return {row,start:moved.start,width:field.width,group,fields:reordered,slot:neighbor.id+':'+before}
      }
    }
    const positioned=proposed?.find(item=>item.id===field.id)
    return {row:positioned?.row??row,start:positioned?.start??start,width:field.width,group,fields:proposed,swap:swap?.id}
  }
  function hover(event:DragEvent<HTMLDivElement>,append=false){
    const candidate=targetDrop(event,append)
    if(candidate){event.preventDefault();event.dataTransfer.dropEffect=candidate.fields?'move':'none'}
    if(candidate?.row!==drop?.row||candidate?.start!==drop?.start||candidate?.swap!==drop?.swap||candidate?.slot!==drop?.slot||
      candidate?.group!==drop?.group||Boolean(candidate?.fields)!==Boolean(drop?.fields))setDrop(candidate)
  }
  function release(event:DragEvent<HTMLDivElement>,append=false){
    const candidate=targetDrop(event,append)
    if(!candidate)return
    event.preventDefault()
    finishDrop(candidate)
  }
  function finishDrop(candidate?:Drop){
    if(candidate?.fields){commit(()=>candidate.fields!);setNotice('')}
    else if(candidate)setNotice('در این موقعیت فضای کافی نیست. محل دیگری را انتخاب کنید.')
    drag()
  }

  function selectedGrid(){
    return [...(root.current?.querySelectorAll<HTMLElement>('.layout-grid:not([data-layout-replica])')??[])].find(grid=>grid.dataset.layoutGroup===selected?.group)
  }
  function defaultRowSpacing(grid:HTMLElement,row:number){
    return row===1?0:Number.parseFloat(getComputedStyle(grid).getPropertyValue('--layout-default-row-gap'))||0
  }
  function spacing(id:string,event:PointerEvent<HTMLElement>,axis:'inline'|'row'){
    const handle=event.currentTarget,grid=handle.closest<HTMLElement>('.layout-grid:not([data-layout-replica])')
    const field=history.fields.find(item=>item.id===id)
    if(event.button!==0||!field||!grid||busy)return
    const baseline=history.fields
    const row=axis==='row'&&event.ctrlKey?Math.min(...baseline.filter(item=>item.group===field.group).map(item=>item.row)):field.row
    const rowField=baseline.find(item=>item.group===field.group&&item.row===row)!
    const initial=axis==='inline'?projectedInlineGap(baseline,field,grid.clientWidth):rowField.rowGap??defaultRowSpacing(grid,row)
    if(initial===undefined)return
    event.preventDefault();event.stopPropagation()
    const origin=axis==='inline'?event.clientX:event.clientY
    const sign=axis==='inline'&&getComputedStyle(grid).direction==='rtl'?-1:1
    let result=baseline
    handle.setPointerCapture(event.pointerId)
    handle.onpointermove=move=>{
      const coordinate=axis==='inline'?move.clientX:move.clientY
      const wanted=initial+sign*(coordinate-origin)
      result=axis==='inline'?setInlineSpacing(baseline,field,grid.clientWidth,wanted):setRowSpacing(baseline,field.group,row,wanted)
      setLiveResize(result)
    }
    handle.onpointerup=()=>{commit(()=>result);setLiveResize(undefined)}
    handle.onlostpointercapture=()=>{
      handle.onpointermove=null;handle.onpointerup=null;handle.onlostpointercapture=null
      setLiveResize(undefined)
    }
  }
  function resize(id:string,event:PointerEvent<HTMLElement>){
    const handle=event.currentTarget,grid=handle.closest<HTMLElement>('.layout-grid:not([data-layout-replica])')
    const field=history.fields.find(item=>item.id===id)
    if(event.button!==0||!field||!grid||busy)return
    event.preventDefault();event.stopPropagation()
    const baseline=history.fields,x=event.clientX,unit=grid.clientWidth/tracks
    const direction=getComputedStyle(grid).direction==='rtl'?-1:1
    const minimum=minimumTracks(id,grid.clientWidth,Number(grid.dataset.layoutInlineGutter??defaultInlineGap))
    let last=baseline
    handle.setPointerCapture(event.pointerId)
    handle.onpointermove=move=>{
      const delta=Math.round(direction*(move.clientX-x)/unit)
      last=resizedFields(baseline,field,field.width+delta,minimum)
      setLiveResize(last)
    }
    handle.onpointerup=()=>{commit(()=>last);setLiveResize(undefined)}
    handle.onlostpointercapture=()=>{
      handle.onpointermove=null;handle.onpointerup=null;handle.onlostpointercapture=null
      setLiveResize(undefined)
    }
  }
  function changeWidth(width:number){
    const grid=selectedGrid()
    if(!selected||!grid||!Number.isInteger(width)||grid.dataset.layoutAdapted)return
    commit(fields=>resizedFields(fields,selected,width,minimumTracks(selected.id,grid.clientWidth,Number(grid.dataset.layoutInlineGutter??defaultInlineGap))))
  }
  function changePosition(row:number,start:number){
    const grid=selectedGrid()
    if(!selected||!grid||grid.dataset.layoutAdapted||!Number.isInteger(row)||!Number.isInteger(start))return
    if(isPairedProductionGroup(selected.group)&&row!==selected.row)return
    const result=positionField(history.fields,selected,row,start)
    if(result){commit(()=>result);setNotice('')}
    else setNotice('در این موقعیت فضای کافی نیست.')
  }
  function insertAtRow(fields:PositionedField[],selected:PositionedField,row:number){
    if(row>maxRows||fields.some(field=>field.group===selected.group&&field.id!==selected.id&&field.row===maxRows))return undefined
    return fields.map(field=>{
      if(field.group!==selected.group)return field
      if(field.id===selected.id)return {...field,row,rowGap:undefined}
      return field.row>=row?{...field,row:field.row+1}:field
    })
  }
  function insertRow(after:boolean){
    if(!selected||busy||isPairedProductionGroup(selected.group))return
    commit(fields=>insertAtRow(fields,selected,selected.row+(after?1:0))??fields)
    setNotice('')
  }
  function applyNumber(input:HTMLInputElement,previous:number,apply:(value:number)=>void){
    const value=input.valueAsNumber
    input.value=String(previous)
    if(Number.isFinite(value)&&value!==previous)apply(value)
  }
  function autoArrange(group:string,settings:AutoLayoutSettings){
    const container=root.current?.querySelector<HTMLElement>('.layout-grid[data-layout-group="'+group+'"]')
    const width=container?.clientWidth??0
    const fields=history.fields.filter(field=>field.group===group)
    const referenceWidth=width&&(container?.dataset.layoutCompact||width>=660)?width:sizes.current.get(group)??960
    const result=settings.onlyRow?arrangeSingleRow(fields,referenceWidth,settings,settings.onlyRow):arrangeRows(fields,referenceWidth,settings)
    if(!result.fields){
      setNotice('فیلدهای ردیف '+result.failedRow+' با این تعداد و فاصله جا نمی‌شوند. تعداد یا فاصله را کمتر کنید یا فرم را عریض‌تر کنید.')
      return
    }
    const arranged=result.fields
    commit(fields=>[...fields.filter(field=>field.group!==group),...arranged])
    setNotice('')
  }
  async function save(action:()=>Promise<void>){
    if(pending.current)return
    pending.current=true;setBusy(true);setError('');setNotice('')
    try{
      await action()
      clearLayoutDraft()
      close()
    }
    catch(e){setError(message(e))}
    finally{pending.current=false;setBusy(false)}
  }
  function clearLayoutDraft(){
    const session=activeDraft.current
    activeDraft.current=undefined
    if(session){
      try{removeDraft(session.scope)}
      catch(e){setDraftError('پاک‌کردن نسخهٔ محلی پیش‌نویس انجام نشد. '+message(e))}
    }
  }
  function serialized(equalizeInline=false):Layout {

    const manual=groups.filter(group=>enterOrder(group).some(field=>field.enter!==null))
    const order=new Map(manual.flatMap(group=>enterOrder(group).map((field,index)=>[field.id,index+1] as const)))
    return {version:2,fields:assignOrders(draft).map(field=>({...field,enter:order.get(field.id)??null,equalizeInline}))}
  }
  const design=editing?{preview,busy,selected:selection,hide,ranks,drop,source,pointerDrag,select,drag,hover,release,resize,space:spacing}:undefined
  const grid=editing?selectedGrid():undefined
  const horizontal=selected&&grid?projectedInlineGap(draft,selected,grid.clientWidth):undefined
  const selectedRows=new Set(selectedFields.map(field=>field.group+':'+field.row))
  const grids=[...(root.current?.querySelectorAll<HTMLElement>('.layout-grid:not([data-layout-replica])')??[])]
  const rowSpacings=new Set(selectedFields.map(field=>{
    const container=grids.find(grid=>grid.dataset.layoutGroup===field.group)
    return Math.round(field.rowGap??(container?defaultRowSpacing(container,field.row):0))
  }))
  const vertical=rowSpacings.size===1?[...rowSpacings][0]:undefined
  const rowGapAvailable=grids.some(grid=>selectedFields.some(field=>field.group===grid.dataset.layoutGroup))&&
    !grids.some(grid=>grid.dataset.layoutAdapted&&selectedFields.some(field=>field.group===grid.dataset.layoutGroup))
  const rowsByGroup=new Map(groups.map(group=>[group,[...new Set(history.fields.filter(field=>
    field.group===group&&!field.hidden&&definitions.some(definition=>definition.id===field.id&&!definition.hidden))
    .map(field=>field.row))].sort((a,b)=>a-b)]))
  function previewRowSpacing(input:HTMLInputElement,finish=false){
    const value=input.valueAsNumber
    const valid=Number.isInteger(value)&&value>=0&&value<=maxRowGap
    const update=(fields:PositionedField[])=>fields.map(field=>selectedRows.has(field.group+':'+field.row)?{...field,rowGap:value}:field)
    if(finish){
      setLiveResize(undefined)
      if(valid&&value!==vertical)commit(update)
      else input.value=vertical===undefined?'':String(vertical)
    }else setLiveResize(valid?update(history.fields):undefined)
  }
  return <>
    <FieldWidthContext.Provider value={fieldWidth}>
      <DesignContext.Provider value={design}>
        <LayoutContext.Provider value={editing&&draft.length?serialized(preview):effective}>{children}</LayoutContext.Provider>
      </DesignContext.Provider>
    </FieldWidthContext.Provider>
    {editing&&<section ref={toolbar} className="layout-toolbar" tabIndex={-1} aria-label="تنظیم چیدمان فیلدها" data-preview={preview}>
      <header><h2>تنظیم چیدمان فیلدها</h2><span>پیش‌فرض سازمانی</span></header>
      {error&&<p className="notice error" role="alert">{error}</p>}
      {draftError&&<p className="notice error" role="alert">{draftError}</p>}
      {notice&&<p role="status">{notice}</p>}
      {!preview&&<AutoLayoutControls groups={groups} groupTitles={new Map(grids.map(grid=>[grid.dataset.layoutGroup!,grid.dataset.layoutGroupTitle??'']))} rowsByGroup={rowsByGroup} busy={busy} apply={autoArrange}/>}
      {!preview&&<div className="layout-navigation-controls">
        <button type="button" className="quiet" disabled={busy}
          onClick={()=>setSelection(new Set(readFields(root.current!).filter(field=>!field.hidden).map(field=>field.id)))}>انتخاب همه (Ctrl+A)</button>
        <span><bdi>{selectedFields.length}</bdi> فیلد انتخاب‌شده</span>
        {selectedFields.length>0&&
          <label>{selectedFields.length===1?'فاصلهٔ بالای ردیف (پیکسل)':'فاصلهٔ بالای ردیف‌های انتخاب‌شده (پیکسل)'}
            <TypingInput type="number" aria-label="فاصلهٔ بالای ردیف"
              min={0} max={maxRowGap} disabled={busy||!rowGapAvailable}
              key={[...selectedRows].join(',')+':'+vertical} defaultValue={vertical}
              placeholder={vertical===undefined?'متفاوت':undefined}
              onChange={event=>previewRowSpacing(event.currentTarget)}
              onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur()}}}
              onBlur={event=>previewRowSpacing(event.currentTarget,true)}/></label>}
        {selected&&definition?.hideable&&<button type="button" className="quiet" disabled={busy}
          onClick={()=>hide(selected.id,true)}>حذف «{definition.title}» از چیدمان</button>}
        {hiddenFields.map(field=><button type="button" className="quiet" key={field.id} disabled={busy}
          onClick={()=>hide(field.id,false)}>بازگرداندن «{field.title}»</button>)}
      </div>}
      {selected&&definition&&!preview&&<div className="layout-navigation-controls">
        <b>{definition.title}</b>
        <label>ردیف <TypingInput type="number" aria-label="ردیف فیلد" min={1} max={maxRows} disabled={isPairedProductionGroup(selected.group)}
          key={selected.id+':row:'+selected.row} defaultValue={selected.row}
          onBlur={event=>applyNumber(event.currentTarget,selected.row,row=>changePosition(row,selected.start))}/></label>
        {grid?.dataset.layoutCompact&&!isPairedProductionGroup(selected.group)&&<>
          <button type="button" className="quiet" disabled={busy} onClick={()=>insertRow(false)}>ایجاد ردیف بالا</button>
          <button type="button" className="quiet" disabled={busy||selected.row===maxRows} onClick={()=>insertRow(true)}>ایجاد ردیف پایین</button>
        </>}
        <label>شروع از راست <TypingInput type="number" aria-label="موقعیت فیلد" min={0} max={tracks-selected.width}
          key={selected.id+':start:'+selected.start} defaultValue={selected.start}
          onBlur={event=>applyNumber(event.currentTarget,selected.start,start=>changePosition(selected.row,start))}/></label>
        <label>عرض فیلد (از ۱۲۰) <TypingInput type="number" aria-label="عرض فیلد" min={1} max={tracks}
          key={selected.id+':width:'+selected.width} defaultValue={selected.width}
          onBlur={event=>applyNumber(event.currentTarget,selected.width,changeWidth)}/></label>
        {horizontal!==undefined&&grid&&<label>فاصلهٔ افقی (پیکسل) <TypingInput type="number" aria-label="فاصلهٔ افقی"
          min={0} max={maxInlineGap} disabled={busy||Boolean(grid.dataset.layoutAdapted)}
          key={selected.id+':inline:'+horizontal} defaultValue={horizontal}
          onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur()}}}
          onBlur={event=>applyNumber(event.currentTarget,horizontal,gap=>commit(fields=>setInlineSpacing(fields,selected,grid.clientWidth,gap)))}/></label>}
        {definition.enter&&<>
          <label>ترتیب Enter <select aria-label="ترتیب Enter" value={ranks.get(selected.id)??''} disabled={selected.skip||busy} onChange={event=>setRank(+event.target.value)}>
            {selected.skip&&<option value="">—</option>}
            {enterOrder(definition.group).map((_,index)=><option key={index} value={index+1}>{index+1}</option>)}</select></label>
          <label><input type="checkbox" checked={selected.skip} disabled={busy} onChange={event=>changeEnter(selected.id,event.target.checked)}/>عبور از فیلد با Enter</label>
          <button type="button" className="quiet" disabled={busy} onClick={()=>commit(fields=>fields.map(field=>
            field.group===definition.group?{...field,enter:null}:field))}>بازگشت به ترتیب خودکار</button>
        </>}
      </div>}
      <footer>
        <button type="button" disabled={busy||!draft.length} onClick={()=>void save(()=>write(serialized(true)))}>انتشار چیدمان سازمانی</button>
        <button type="button" className="quiet" onClick={close} disabled={busy}>ادامه بعداً</button>
        <button type="button" className="quiet" onClick={()=>{clearLayoutDraft();close()}} disabled={busy}>انصراف</button>
        <button type="button" className="quiet" onClick={()=>setPreview(!preview)} disabled={busy}>{preview?'ادامهٔ تنظیم':'پیش‌نمایش'}</button>
        <button type="button" className="quiet" onClick={undo} disabled={busy||!history.past.length}>واگرد</button>
        <button type="button" className="quiet" onClick={redo} disabled={busy||!history.future.length}>انجام دوباره</button>
        <button type="button" className="quiet" disabled={busy} onClick={()=>commit(()=>initialFields(definitions,sizes.current,fieldWidth))}>بازنشانی پیش‌نویس</button>
        {effective&&<button type="button" className="quiet" disabled={busy} onClick={()=>void save(()=>write())}>حذف پیش‌فرض سازمانی</button>}
      </footer>
    </section>}
  </>
}
