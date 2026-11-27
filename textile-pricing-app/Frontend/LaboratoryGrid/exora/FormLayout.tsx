import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type DragEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { functionKeyFromEvent } from './functionKeys'
import { TypingInput } from './TypingField'
import { assignOrders, byPosition, defaultInlineGap, inlineSpacing, maxInlineGap, maxRowGap, maxRows, minimumTracks,
  positionField, resizedFields, setInlineSpacing, setRowSpacing, tracks,
  type Layout, type PositionedField } from './layoutGeometry'
import './form-layout.css'

type Definition={id:string;title:string;group:string;enter:boolean;hidden:boolean}
type GridSize={width:number;gap:number}
type Drop={row:number;start:number;width:number;group:string;fields?:PositionedField[];swap?:string}
type History={past:PositionedField[][];fields:PositionedField[];future:PositionedField[][]}
type Design={preview:boolean;busy:boolean;selected?:string;ranks:Map<string,number>;drop?:Drop;source?:string;
  select:(id:string)=>void;drag:(id?:string)=>void;hover:(event:DragEvent<HTMLDivElement>,append?:boolean)=>void;
  release:(event:DragEvent<HTMLDivElement>,append?:boolean)=>void;resize:(id:string,event:PointerEvent<HTMLElement>)=>void
  space:(id:string,event:PointerEvent<HTMLElement>,axis:'inline'|'row')=>void}
const LayoutContext=createContext<Layout|undefined>(undefined)
const DesignContext=createContext<Design|undefined>(undefined)
const GridContext=createContext({columns:1,adapted:false,group:'main',newFields:new Map<string,number>()})
const FieldWidthContext=createContext(230)
const fieldSelector=':scope > [data-layout-id], :scope > .layout-entry > [data-layout-id]'
const newWidth=(id:string)=>id==='attachment'?40:tracks
function readSize(grid:HTMLElement):GridSize {
  return {width:grid.clientWidth,gap:Number.parseFloat(getComputedStyle(grid).columnGap)||0}
}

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

export function LayoutGrid({children,group='main',className='',entryDisabled,auxiliary}:{
  children:ReactNode;group?:string;className?:string;entryDisabled?:boolean;auxiliary?:ReactNode
}) {
  const layout=useContext(LayoutContext)
  const design=useContext(DesignContext)
  const min=useContext(FieldWidthContext)
  const grid=useRef<HTMLDivElement>(null)
  const [size,setSize]=useState<GridSize>({width:0,gap:0})
  const [ids,setIds]=useState<string[]>([])
  useLayoutEffect(()=>{
    const element=grid.current
    if(!element)return
    const measure=()=>setSize(old=>{
      const next=readSize(element)
      return old.width===next.width&&old.gap===next.gap?old:next
    })
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(element)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    const element=grid.current
    if(!element)return
    const fields=[...element.querySelectorAll<HTMLElement>(fieldSelector)].map(child=>child.dataset.layoutId!)
    setIds(previous=>previous.length===fields.length&&previous.every((id,index)=>id===fields[index])?previous:fields)
  },[children,auxiliary])
  const positioned=layout?.version===2?layout.fields.filter(field=>field.group===group&&ids.includes(field.id)):[]
  const lastRow=Math.max(0,...positioned.map(field=>field.row))
  const adapted=layout?.version===2&&size.width>0&&(size.width<660||
    positioned.some(field=>field.width<minimumTracks(field.id,size.width,field.inlineGap??defaultInlineGap)))
  const explicit=layout?.version===2&&!adapted
  const capacity=Math.max(1,Math.floor((size.width+size.gap)/(min+size.gap)))
  const legacy=layout?.version===1?layout.fields:[]
  const columns=Math.min(8,capacity,Math.max(1,ids.reduce((total,id)=>total+(legacy.find(field=>field.id===id)?.span??1),0)))
  const source=positioned.find(field=>field.id===design?.source)
  const marker=explicit&&design&&!design.preview&&design.drop?.group===group?design.drop:undefined
  const newRow=explicit&&source&&lastRow<maxRows&&!design?.preview
  return <GridContext.Provider value={{columns,adapted,group,newFields:missingRows(ids,positioned)}}>
    {adapted&&<p className="layout-responsive-notice" role="status">عرض پنل برای چیدمان ذخیره‌شده کافی نیست. این نمایش موقت است.</p>}
    <div ref={grid} className={'fields layout-grid '+className} data-layout-group={group} data-layout-columns={explicit?tracks:adapted?1:columns}
      data-custom-layout={Boolean(layout)||undefined} data-layout-positioned={explicit||undefined} data-layout-adapted={adapted||undefined}
      onDragOver={explicit&&design&&!design.preview?event=>design.hover(event):undefined}
      onDrop={explicit&&design&&!design.preview?event=>design.release(event):undefined}
      style={layout?{gridTemplateColumns:explicit?'repeat(120,minmax(0,1fr))':adapted?'minmax(0,1fr)':'repeat('+columns+',minmax(0,1fr))'}:undefined}>
      {entryDisabled===undefined?children:<fieldset className="bare layout-entry" disabled={entryDisabled}>{children}</fieldset>}
      {auxiliary}
      {newRow&&<div className="layout-new-row" data-layout-new-row={lastRow+1} style={{gridRow:lastRow+1,gridColumn:'1 / -1'}}
        onDragOver={event=>{event.stopPropagation();design!.hover(event,true)}}
        onDrop={event=>{event.stopPropagation();design!.release(event,true)}}>ایجاد ردیف {lastRow+1}</div>}
      {marker&&<div className="layout-drop" data-drop-valid={Boolean(marker.fields)}
        data-drop-label={'ردیف '+marker.row+' · شروع '+marker.start} aria-hidden="true"
        style={{gridRow:marker.row,gridColumn:(marker.start+1)+' / span '+marker.width}}/>}
    </div>
  </GridContext.Provider>
}

export function LayoutField({id,title,children,enter=true,hidden=false}:{id:string;title:string;children:ReactNode;enter?:boolean;hidden?:boolean}) {
  const layout=useContext(LayoutContext)
  const design=useContext(DesignContext)
  const {columns,adapted,group,newFields}=useContext(GridContext)
  const index=layout?.fields.findIndex(field=>field.id===id)??-1
  const field=layout&&index>=0?layout.fields[index]:undefined
  const position=field&&'row' in field&&field.group===group?field:undefined
  const editing=design&&!design.preview
  const selected=editing&&design.selected===id
  const row=position?.row??newFields.get(id)
  const style=layout?.version===2?adapted?{order:((row??1)-1)*tracks+(position?.start??0)}:
    {gridRow:row,gridColumn:position?(position.start+1)+' / span '+position.width:'1 / span '+newWidth(id),
      marginInlineEnd:position&&position.start+position.width===tracks?0:position?.inlineGap??defaultInlineGap,
      marginBlockStart:position?.rowGap??((row??1)>1?'var(--layout-default-row-gap)':0)}:
    layout?{order:index<0?99:index,gridColumn:'span '+Math.min(field&&'span' in field?field.span:1,columns)}:undefined
  return <div className="layout-field" hidden={hidden} data-layout-id={id} data-layout-title={title} data-layout-enter={enter}
    data-field-id={id} data-focus-order={enter?(field?.enter??(position?position.row*tracks+position.start:undefined)):undefined}
    data-enter-enabled={field?.skip?'false':undefined}
    data-row={position?.row} data-start={position?.start} data-width={position?.width} data-layout-editable={editing||undefined}
    data-selected={selected||undefined} style={style}>
    <div className="layout-field-content" inert={Boolean(design)}>{children}</div>
    {editing&&!hidden&&<>
      <span className="layout-hit-area" aria-hidden="true" onClick={()=>design.select(id)} onContextMenu={event=>{event.preventDefault();design.select(id)}}/>
      <span className="layout-field-select" role="button" tabIndex={0} aria-label={'انتخاب فیلد '+title}
        aria-pressed={selected} draggable={!design.busy&&!adapted}
        onPointerDown={event=>{if(event.ctrlKey&&!adapted)design.space(id,event,'row')}}
        onClick={()=>design.select(id)} onKeyDown={event=>{
          if(event.key==='Enter'||event.key===' '){event.preventDefault();design.select(id)}
        }} onDragStart={event=>{
          if(design.busy||adapted||event.ctrlKey){event.preventDefault();return}
          design.drag(id);event.dataTransfer.setData('text/plain',id);event.dataTransfer.effectAllowed='move'
        }} onDragEnd={()=>design.drag()}>
        <span aria-hidden="true">⠿</span>
        {enter&&<span className="layout-enter-badge" aria-label="شمارهٔ ترتیب Enter">{field?.skip?'–':design.ranks.get(id)}</span>}
      </span>
      {selected&&!adapted&&<>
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
    return group?.dataset.layoutGroup&&field.dataset.layoutId&&field.dataset.layoutTitle
      ?[{id:field.dataset.layoutId,title:field.dataset.layoutTitle,group:group.dataset.layoutGroup,
        enter:field.dataset.layoutEnter==='true',hidden:field.hidden}]:[]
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
  return assignOrders(result)
}

function historyOf(fields:PositionedField[]):History{return {past:[],fields,future:[]}}
function sameFields(a:PositionedField[],b:PositionedField[]){
  return a.length===b.length&&a.every((field,index)=>{
    const other=b[index]
    return field.id===other.id&&field.row===other.row&&field.start===other.start&&field.width===other.width&&
      field.enter===other.enter&&field.skip===other.skip&&field.inlineGap===other.inlineGap&&field.rowGap===other.rowGap
  })
}
export function LayoutDesigner({root,effective,defaults,canReset,editing,fieldWidth,close,write,children}:{
  root:RefObject<HTMLElement|null>;effective?:Layout;defaults?:Layout;canReset?:boolean;editing:boolean;fieldWidth:number;close:()=>void;
  write:(layout?:Layout)=>Promise<void>;children:ReactNode
}) {
  const [definitions,setDefinitions]=useState<Definition[]>([])
  const toolbar=useRef<HTMLElement>(null)
  const dragging=useRef<string>(undefined)
  const pending=useRef(false)
  const [history,setHistory]=useState<History>(()=>historyOf([]))
  const [liveResize,setLiveResize]=useState<PositionedField[]>()
  const [selectedId,select]=useState<string>()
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
      const next=assignOrders(update(current.fields))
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
    sizes.current=new Map([...panel.querySelectorAll<HTMLElement>('.layout-grid')].map(grid=>[
      grid.dataset.layoutGroup!,grid.clientWidth>=660?grid.clientWidth:960
    ]))
    setDefinitions(fields);setHistory(historyOf(initialFields(fields,sizes.current,fieldWidth,effective)));select(fields[0]?.id)
    setPreview(false);setError('');setNotice('');setDrop(undefined);setSource(undefined);setLiveResize(undefined)
    toolbar.current?.focus({preventScroll:true})
    const allowed=(element:EventTarget|null)=>element instanceof Element&&panel.contains(element)&&Boolean(element.closest(
      '.layout-toolbar,.layout-hit-area,.layout-field-select,.layout-resize,.layout-spacing-grip,.directory-tab-buttons button[aria-controls$="-owner"]'))
    const block=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation()}
    const click=(event:MouseEvent)=>{if(!allowed(event.target))block(event)}
    const keys=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){block(event);if(!pending.current)close();return}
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
      panel.querySelector<HTMLElement>('.form-gear')?.focus({preventScroll:true})
    }
  },[editing,root])

  const selected=draft.find(field=>field.id===selectedId)
  const definition=definitions.find(field=>field.id===selectedId)
  const eligible=new Set(definitions.filter(field=>field.enter).map(field=>field.id))
  const groups=[...new Set(definitions.map(field=>field.group))]
  const enterOrder=(group:string)=>draft.filter(field=>field.group===group&&eligible.has(field.id)&&!field.skip)
    .sort((a,b)=>(a.enter??Infinity)-(b.enter??Infinity)||byPosition(a,b))
  const ranks=new Map(groups.flatMap(group=>enterOrder(group).map((field,index)=>[field.id,index+1] as const)))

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
  function drag(id?:string){
    dragging.current=id;setSource(id);setDrop(undefined)
    if(id)select(id)
  }
  function targetDrop(event:DragEvent<HTMLDivElement>,append:boolean):Drop|undefined{
    const grid=append?event.currentTarget.parentElement!:event.currentTarget
    const group=grid.dataset.layoutGroup
    const field=draft.find(item=>item.id===dragging.current&&item.group===group)
    if(!field||!grid.clientWidth||!group)return
    const bounds=grid.getBoundingClientRect()
    const rtl=getComputedStyle(grid).direction==='rtl'
    const x=(rtl?bounds.right-event.clientX:event.clientX-bounds.left)*tracks/grid.clientWidth
    const fields=[...grid.querySelectorAll<HTMLElement>(fieldSelector)].filter(item=>!item.hidden&&item.dataset.row)
    const rows=new Map<number,{top:number;bottom:number}>()
    for(const item of fields){
      const row=Number(item.dataset.row), box=item.getBoundingClientRect(), previous=rows.get(row)
      rows.set(row,{top:Math.min(previous?.top??Infinity,box.top),bottom:Math.max(previous?.bottom??0,box.bottom)})
    }
    const row=append?Number(event.currentTarget.dataset.layoutNewRow):[...rows].sort(([,a],[,b])=>
      Math.max(a.top-event.clientY,event.clientY-a.bottom,0)-Math.max(b.top-event.clientY,event.clientY-b.bottom,0))[0]?.[0]
    if(!row)return
    const occupant=draft.find(peer=>peer.id!==field.id&&peer.group===group&&peer.row===row&&x>peer.start&&x<peer.start+peer.width)
    const ratio=occupant?(x-occupant.start)/occupant.width:0
    const swap=ratio>=.25&&ratio<=.75?occupant:undefined
    const start=Math.max(0,Math.min(tracks-field.width,swap?.start??
      (occupant?(ratio<.25?occupant.start-field.width:occupant.start+occupant.width):Math.round(x))))
    const proposed=positionField(draft,field,row,start,field.width,swap)
    return {row,start,width:field.width,group,fields:proposed,swap:swap?.id}
  }
  function hover(event:DragEvent<HTMLDivElement>,append=false){
    const candidate=targetDrop(event,append)
    if(candidate){event.preventDefault();event.dataTransfer.dropEffect=candidate.fields?'move':'none'}
    if(candidate?.row!==drop?.row||candidate?.start!==drop?.start||candidate?.swap!==drop?.swap||
      candidate?.group!==drop?.group||Boolean(candidate?.fields)!==Boolean(drop?.fields))setDrop(candidate)
  }
  function release(event:DragEvent<HTMLDivElement>,append=false){
    const candidate=targetDrop(event,append)
    if(!candidate)return
    event.preventDefault()
    if(candidate.fields){commit(()=>candidate.fields!);setNotice('')}
    else setNotice('در این موقعیت فضای کافی نیست. محل دیگری را انتخاب کنید.')
    drag()
  }

  function selectedGrid(){
    return [...(root.current?.querySelectorAll<HTMLElement>('.layout-grid')??[])].find(grid=>grid.dataset.layoutGroup===selected?.group)
  }
  function defaultRowSpacing(grid:HTMLElement,row:number){
    return row===1?0:Number.parseFloat(getComputedStyle(grid).getPropertyValue('--layout-default-row-gap'))||0
  }
  function spacing(id:string,event:PointerEvent<HTMLElement>,axis:'inline'|'row'){
    const handle=event.currentTarget,grid=handle.closest<HTMLElement>('.layout-grid')
    const field=history.fields.find(item=>item.id===id)
    if(event.button!==0||!field||!grid||busy)return
    const baseline=history.fields
    const row=axis==='row'&&event.ctrlKey?Math.min(...baseline.filter(item=>item.group===field.group).map(item=>item.row)):field.row
    const rowField=baseline.find(item=>item.group===field.group&&item.row===row)!
    const initial=axis==='inline'?inlineSpacing(baseline,field,grid.clientWidth):rowField.rowGap??defaultRowSpacing(grid,row)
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
    const handle=event.currentTarget,grid=handle.closest<HTMLElement>('.layout-grid')
    const field=history.fields.find(item=>item.id===id)
    if(event.button!==0||!field||!grid||busy)return
    event.preventDefault();event.stopPropagation()
    const baseline=history.fields,x=event.clientX,unit=grid.clientWidth/tracks
    const direction=getComputedStyle(grid).direction==='rtl'?-1:1
    const minimum=minimumTracks(id,grid.clientWidth,field.inlineGap??defaultInlineGap)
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
    commit(fields=>resizedFields(fields,selected,width,minimumTracks(selected.id,grid.clientWidth,selected.inlineGap??defaultInlineGap)))
  }
  function changePosition(row:number,start:number){
    const grid=selectedGrid()
    if(!selected||!grid||grid.dataset.layoutAdapted||!Number.isInteger(row)||!Number.isInteger(start))return
    const result=positionField(history.fields,selected,row,start)
    if(result){commit(()=>result);setNotice('')}
    else setNotice('در این موقعیت فضای کافی نیست.')
  }
  function applyNumber(input:HTMLInputElement,previous:number,apply:(value:number)=>void){
    const value=input.valueAsNumber
    input.value=String(previous)
    if(Number.isFinite(value)&&value!==previous)apply(value)
  }
  async function save(action:()=>Promise<void>){
    if(pending.current)return
    pending.current=true;setBusy(true);setError('');setNotice('')
    try{await action();close()}
    catch(e){setError(e instanceof Error ? e.message : 'ذخیرهٔ چیدمان انجام نشد.')}
    finally{pending.current=false;setBusy(false)}
  }
  function serialized():Layout {
    let rank=0
    const manual=groups.filter(group=>enterOrder(group).some(field=>field.enter!==null))
    const order=new Map(manual.flatMap(group=>enterOrder(group).map(field=>[field.id,++rank] as const)))
    return {version:2,fields:assignOrders(draft).map(field=>({...field,enter:order.get(field.id)??null}))}
  }
  const design=editing?{preview,busy,selected:selectedId,ranks,drop,source,select,drag,hover,release,resize,space:spacing}:undefined
  const grid=editing?selectedGrid():undefined
  const horizontal=selected&&grid?inlineSpacing(draft,selected,grid.clientWidth):undefined
  const vertical=selected&&grid?Math.round(selected.rowGap??defaultRowSpacing(grid,selected.row)):undefined
  return <>
    <FieldWidthContext.Provider value={fieldWidth}>
      <DesignContext.Provider value={design}>
        <LayoutContext.Provider value={editing&&draft.length?serialized():effective}>{children}</LayoutContext.Provider>
      </DesignContext.Provider>
    </FieldWidthContext.Provider>
    {editing&&<section ref={toolbar} className="layout-toolbar" tabIndex={-1} aria-label="تنظیم چیدمان فیلدها" data-preview={preview}>
      <header><h2>تنظیم چیدمان فیلدها</h2><span>چیدمان شخصی</span></header>
      {error&&<p className="notice error" role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {selected&&definition&&!preview&&<div className="layout-navigation-controls">
        <b>{definition.title}</b>
        <label>ردیف <TypingInput type="number" aria-label="ردیف فیلد" min={1} max={maxRows}
          key={selected.id+':row:'+selected.row} defaultValue={selected.row}
          onBlur={event=>applyNumber(event.currentTarget,selected.row,row=>changePosition(row,selected.start))}/></label>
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
        {vertical!==undefined&&grid&&<label>فاصلهٔ بالای ردیف (پیکسل) <TypingInput type="number" aria-label="فاصلهٔ بالای ردیف"
          min={0} max={maxRowGap} disabled={busy||Boolean(grid.dataset.layoutAdapted)}
          key={selected.id+':row-gap:'+vertical} defaultValue={vertical}
          onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur()}}}
          onBlur={event=>applyNumber(event.currentTarget,vertical,gap=>commit(fields=>setRowSpacing(fields,selected.group,selected.row,gap)))}/></label>}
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
        <button type="button" disabled={busy||!draft.length} onClick={()=>void save(()=>write(serialized()))}>ذخیرهٔ چیدمان</button>
        <button type="button" className="quiet" onClick={close} disabled={busy}>انصراف</button>
        <button type="button" className="quiet" onClick={()=>setPreview(!preview)} disabled={busy}>{preview?'ادامهٔ تنظیم':'پیش‌نمایش'}</button>
        <button type="button" className="quiet" onClick={undo} disabled={busy||!history.past.length}>واگرد</button>
        <button type="button" className="quiet" onClick={redo} disabled={busy||!history.future.length}>انجام دوباره</button>
        <button type="button" className="quiet" disabled={busy} onClick={()=>commit(()=>initialFields(definitions,sizes.current,fieldWidth,defaults))}>بازنشانی پیش‌نویس</button>
        {(canReset??Boolean(effective))&&<button type="button" className="quiet" disabled={busy} onClick={()=>void save(()=>write())}>حذف چیدمان شخصی</button>}
      </footer>
    </section>}
  </>
}
