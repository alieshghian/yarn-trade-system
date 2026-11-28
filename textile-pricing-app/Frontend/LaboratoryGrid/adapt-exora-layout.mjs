export function adaptExoraLayout(file, content) {
  if (!['FormLayout.tsx', 'AutoLayoutControls.tsx', 'layoutGeometry.ts'].includes(file)) return content
  let source = content.toString('utf8')
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('Review the nested layout adapter for Exora ' + file + ': ' + before)
    source = source.replace(before, after)
  }
  if (file === 'FormLayout.tsx') {
    replace("import { createContext", "import { createPortal } from 'react-dom'\nimport { createContext")
    replace("selected:ReadonlySet<string>;ranks:", "selected:ReadonlySet<string>;hide:(id:string,hidden:boolean)=>void;ranks:")
    replace("selected:selection,ranks,drop", "selected:selection,hide,ranks,drop")
    replace("const click=(event:MouseEvent)=>{if(!allowed(event.target))block(event)}", "const click=(event:MouseEvent)=>{if(event.target instanceof Element&&event.target.closest('.layout-field-removal-menu'))return;if(!allowed(event.target))block(event)}")
    replace("  const dragOffset=useRef(0)", `  const dragOffset=useRef(0)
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
  useEffect(()=>{if(!editing)setRemovalMenu(undefined)},[editing])`)
    replace('  return <div className="layout-field" hidden=', `  return <div className="layout-field" onContextMenu={editing&&!hidden&&!layoutHidden?event=>{
      event.preventDefault()
      event.stopPropagation()
      design.select(id)
      setRemovalMenu({x:Math.max(6,Math.min(event.clientX,window.innerWidth-258)),y:Math.max(6,Math.min(event.clientY,window.innerHeight-120)),host:event.currentTarget.closest('dialog[open]')??document.body})
    }:undefined} hidden=`)
    replace(' onContextMenu={event=>{event.preventDefault();design.select(id)}}', '')
    replace('    {editing&&!hidden&&!layoutHidden&&<>', `    {editing&&removalMenu&&createPortal(<div ref={menuRef} tabIndex={-1} className="layout-field-removal-menu" dir="rtl"
      style={{left:removalMenu.x,top:removalMenu.y}} aria-label={'عملیات چیدمان '+title}
      onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setRemovalMenu(undefined)}}}>
      <button type="button" disabled={!hideable||design.busy}
        onClick={()=>{design.hide(id,true);setRemovalMenu(undefined)}}>حذف از چیدمان</button>
      <small>{hideable?'پس از انتشار اعمال می‌شود.':'این فیلد در ثبت یا محاسبه استفاده می‌شود.'}</small>
    </div>,removalMenu.host)}
    {editing&&!hidden&&!layoutHidden&&<>`)
    replace('مخفی کردن «{definition.title}»', 'حذف «{definition.title}» از چیدمان')
    replace("  function undo(){", `  useLayoutEffect(()=>{
    const panel=root.current
    if(!editing||!panel)return
    function resizeFrame(event:Event){
      if(!(event.target instanceof HTMLElement))return
      const grid=event.target
      const group=grid.dataset.layoutGroup
      const {edge,before,after}=(event as CustomEvent<{edge:'left'|'right';before:number;after:number}>).detail
      if(!group||after===before)return
      const scale=before/after
      const rtl=getComputedStyle(grid).direction==='rtl'
      const spaceAtStart=(edge==='right')===rtl
      const inset=spaceAtStart?tracks*(1-scale):0
      commit(fields=>{
        const groupFields=fields.filter(field=>field.group===group&&!field.hidden).sort(byPosition)
        const {gutter}=inlineGeometry(groupFields)
        const rows=new Map<number,PositionedField[]>()
        for(const field of groupFields){
          if(!rows.has(field.row))rows.set(field.row,[])
          rows.get(field.row)!.push(field)
        }
        const updated=new Map<string,PositionedField>()
        for(const row of rows.values()){
          if(row.some(field=>field.width===tracks))continue
          const next=row.map(field=>{
            const start=Math.round(field.start*scale+inset)
            const end=Math.round((field.start+field.width)*scale+inset)
            const minimum=minimumTracks(field.id,after,gutter)
            return {field:{...field,start,width:Math.max(minimum,end-start)},minimum}
          })
          const minimumWidth=next.reduce((sum,item)=>sum+item.minimum,0)
          if(minimumWidth>tracks)continue
          const preferredWidth=next.reduce((sum,item)=>sum+item.field.width,0)
          if(preferredWidth>tracks){
            const ratio=(tracks-minimumWidth)/(preferredWidth-minimumWidth)
            let spare=0
            let used=0
            for(const item of next){
              spare+=item.field.width-item.minimum
              const fit=Math.round(spare*ratio)
              item.field.width=item.minimum+fit-used
              used=fit
            }
          }
          const positions=next.map(item=>item.field)
          let end=0
          for(const field of positions){
            field.start=Math.max(end,field.start)
            end=field.start+field.width
          }
          end=tracks
          for(const field of positions.reverse()){
            field.start=Math.min(field.start,end-field.width)
            end=field.start
            updated.set(field.id,field)
          }
        }
        return fields.map(field=>field.group===group?updated.get(field.id)??field:field)
      })
    }
    panel.addEventListener('pricing-frame-width-changed',resizeFrame)
    return ()=>panel.removeEventListener('pricing-frame-width-changed',resizeFrame)
  },[editing,root])
  function undo(){`)
    replace("if(event.key==='Escape'){block(event);", "if(event.target instanceof Element&&event.target.closest('.layout-field-removal-menu'))return\n      if(event.target instanceof Element&&event.target.closest('.pricing-frame-edge')&&event.key.startsWith('Arrow'))return\n      if(event.key==='Escape'){block(event);")
    replace("import './form-layout.css'", "import { trackLayoutPointer, type LayoutPointer } from '../layout-pointer-drag'\nimport './form-layout.css'")
    replace("select:(id:string,toggle?:boolean)=>void;", "pointerDrag:(id:string,event:PointerEvent<HTMLElement>,offset:number)=>void;select:(id:string,toggle?:boolean)=>void;")
    replace("group:'main',newFields", "group:'main',replica:false,newFields")
    replace("replica:false,newFields", "replica:false,compact:false,newFields")
    replace("className='',entryDisabled,auxiliary", "className='',entryDisabled,auxiliary,replica=false,compact=false,title")
    replace("entryDisabled?:boolean;auxiliary?:ReactNode", "entryDisabled?:boolean;auxiliary?:ReactNode;replica?:boolean;compact?:boolean;title?:string")
    replace("size.width<660||", "(!compact&&size.width<660)||")
    replace("const source=positioned.find", "const source=!replica&&positioned.find")
    replace("const marker=explicit&&design", "const marker=!replica&&explicit&&design")
    replace("group:string;fields?:PositionedField[];swap?", "group:string;edge?:'top'|'bottom';fields?:PositionedField[];swap?")
    replace("value={{columns,adapted,group,newFields", "value={{columns,adapted,group,replica,compact,newFields")
    replace("data-layout-group={group} data-layout-columns", "data-layout-group={group} data-layout-replica={replica||undefined} data-layout-group-title={title} data-layout-compact={compact||undefined} data-layout-columns")
    replace("onDragOver={explicit&&design", "onDragOver={explicit&&source&&design")
    replace("onDrop={explicit&&design", "onDrop={explicit&&source&&design")
    replace("{newRow&&<div", "{newRow&&!compact&&<div")
    replace("{marker&&<div", "{compact&&marker?.edge&&<div className={'layout-row-insertion layout-row-insertion-'+marker.edge} aria-hidden=\"true\" />}\n      {marker&&!marker.edge&&<div")
    replace("hideable=false}:{id", "hideable=false,section=false}:{id")
    replace("hideable?:boolean})", "hideable?:boolean;section?:boolean})")
    replace("adapted,group,newFields,gutter", "adapted,group,replica,compact,newFields,gutter")
    replace("const editing=design&&!design.preview", "const editing=design&&!design.preview&&!replica")
    replace("data-layout-hideable={hideable||undefined}", "data-layout-hideable={hideable||undefined} data-layout-section={section||undefined}")
    replace("inert={Boolean(design)}", "inert={Boolean(design)&&!section}")
    replace("draggable={!design.busy&&!adapted}", "draggable={!compact&&!design.busy&&!adapted} data-layout-pointer-grip={compact&&!design.busy&&!adapted||undefined}")
    replace("bounds.right-event.clientX:event.clientX-bounds.left",
      "bounds.right-event.clientX:event.clientX-bounds.left\n          if(compact&&!adapted)design.pointerDrag(id,event,dragOffset.current)")
    replace("  function targetDrop(event:DragEvent<HTMLDivElement>,append:boolean):Drop|undefined{",
      `  function pointerDrag(id:string,event:PointerEvent<HTMLElement>,offset:number){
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
        const top=point.clientY<bounds.top
        if(point.clientY<Math.min(bounds.top-48,section?.top??bounds.top)||
          point.clientY>Math.max(bounds.bottom+48,section?.bottom??bounds.bottom))return
        const row=top?first:last+1
        const fields=insertAtRow(draft,field,row)
        return {row,start:field.start,width:field.width,group:field.group,edge:top?'top':'bottom',fields}
      }
      const tracks=getComputedStyle(grid).gridTemplateRows.split(/\\s+/).map(Number.parseFloat)
      let bottom=bounds.top
      const index=tracks.findIndex(height=>(bottom+=height)>point.clientY)
      const row=index>=0&&!peers.some(peer=>peer.row===index+1)?index+1:undefined
      const proposed=targetPosition(grid,point.clientX,point.clientY,row)
      if(proposed&&!proposed.fields&&proposed.row!==field.row){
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
  function targetDrop(event:DragEvent<HTMLDivElement>,append:boolean):Drop|undefined{`)
    replace("    const group=grid.dataset.layoutGroup\n    const source=dragging.current",
      `    return targetPosition(grid,event.clientX,event.clientY,append?Number(event.currentTarget.dataset.layoutNewRow):undefined)
  }
  function targetPosition(grid:HTMLElement,clientX:number,clientY:number,appendRow?:number):Drop|undefined{
    const group=grid.dataset.layoutGroup
    const source=dragging.current`)
    replace("const x=inline(event.clientX)", "const x=inline(clientX)")
    replace("const row=append?Number(event.currentTarget.dataset.layoutNewRow):[...rows].sort", "const row=appendRow??[...rows].sort")
    replace("Math.max(a.top-event.clientY,event.clientY-a.bottom,0)-Math.max(b.top-event.clientY,event.clientY-b.bottom,0)",
      "Math.max(a.top-clientY,clientY-a.bottom,0)-Math.max(b.top-clientY,clientY-b.bottom,0)")
    replace("    event.preventDefault()\n    if(candidate.fields){commit(()=>candidate.fields!);setNotice('')}",
      "    event.preventDefault()\n    finishDrop(candidate)\n  }\n  function finishDrop(candidate?:Drop){\n    if(candidate?.fields){commit(()=>candidate.fields!);setNotice('')}")
    replace("    else setNotice('در این موقعیت فضای کافی نیست. محل دیگری را انتخاب کنید.')",
      "    else if(candidate)setNotice('در این موقعیت فضای کافی نیست. محل دیگری را انتخاب کنید.')")
    replace("drop,source,select,drag,hover", "drop,source,pointerDrag,select,drag,hover")
    replace("  function applyNumber(",
      `  function insertAtRow(fields:PositionedField[],selected:PositionedField,row:number){
    if(row>maxRows||fields.some(field=>field.group===selected.group&&field.id!==selected.id&&field.row===maxRows))return undefined
    return fields.map(field=>{
      if(field.group!==selected.group)return field
      if(field.id===selected.id)return {...field,row,rowGap:undefined}
      return field.row>=row?{...field,row:field.row+1}:field
    })
  }
  function insertRow(after:boolean){
    if(!selected||busy)return
    commit(fields=>insertAtRow(fields,selected,selected.row+(after?1:0))??fields)
    setNotice('')
  }
  function applyNumber(`)
    replace("        <label>شروع از راست",
      `        {grid?.dataset.layoutCompact&&<>
          <button type="button" className="quiet" disabled={busy} onClick={()=>insertRow(false)}>ایجاد ردیف بالا</button>
          <button type="button" className="quiet" disabled={busy||selected.row===maxRows} onClick={()=>insertRow(true)}>ایجاد ردیف پایین</button>
        </>}
        <label>شروع از راست`)
    replace("return group?.dataset.layoutGroup&&", "return !group?.dataset.layoutReplica&&group?.dataset.layoutGroup&&")
    source = source.replaceAll("'.layout-grid')", "'.layout-grid:not([data-layout-replica])')")
    replace("grid.clientWidth>=660?grid.clientWidth:960", "grid.dataset.layoutCompact||grid.clientWidth>=660?grid.clientWidth:960")
    replace("const restored=saved&&initialFields(fields,sizes.current,fieldWidth,{version:2,fields:saved.fields})",
      "const restored=saved&&initialFields(fields,sizes.current,fieldWidth,{version:2,fields:[...saved.fields,...baseline.filter(field=>!saved!.fields.some(item=>item.group===field.group))]})")
    replace("const referenceWidth=width>=660?width:sizes.current.get(group)??960",
      "const referenceWidth=width&&(container?.dataset.layoutCompact||width>=660)?width:sizes.current.get(group)??960")
    replace("    let rank=0", "")
    replace("enterOrder(group).map(field=>[field.id,++rank] as const)", "enterOrder(group).map((field,index)=>[field.id,index+1] as const)")
    replace("groups={groups} rowsByGroup=", "groups={groups} groupTitles={new Map(grids.map(grid=>[grid.dataset.layoutGroup!,grid.dataset.layoutGroupTitle??'']))} rowsByGroup=")
  } else if (file === 'AutoLayoutControls.tsx') {
    replace("{groups,rowsByGroup,busy,apply}", "{groups,groupTitles,rowsByGroup,busy,apply}")
    replace("groups:string[];rowsByGroup", "groups:string[];groupTitles?:Map<string,string>;rowsByGroup")
    replace("item==='main'?'اصلی':'اطلاعات مالک'", "groupTitles?.get(item)||(item==='main'?'اصلی':'اطلاعات مالک')")
  } else {
    replace("export function minimumPixels(id:string){",
      "export function minimumPixels(id:string){\n  if(/^(warp|weft)-(repeat|extra)$/.test(id))return 60\n  if(/^(warp|weft)-remove$/.test(id))return 72")
  }
  return Buffer.from(source)
}
