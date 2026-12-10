export function adaptExoraLayout(file, content) {
  if (!['FormLayout.tsx', 'FormAppearance.tsx', 'AutoLayoutControls.tsx', 'layoutGeometry.ts', 'layoutFrame.ts'].includes(file)) return content
  let source = content.toString('utf8')
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('Review the nested layout adapter for Exora ' + file + ': ' + before)
    source = source.replace(before, after)
  }
  if (file === 'FormAppearance.tsx') {
    source = source.replace(/^[ \t]*<label>نوع قلم <select[\s\S]*?<\/select><\/label>\r?\n/m, '')
    replace('{appearance,change,reset,layout}:{', '{appearance,change,reset,layout,operational}:{')
    replace('reset:()=>void;layout?:{open:()=>void;loaded:boolean;error:string}', 'reset:()=>void;layout?:{open:()=>void;loaded:boolean;error:string}; operational?:boolean')
    replace('      <label>اندازهٔ قلم', '      {operational&&<button type="button" className="quiet" data-cycle-settings-open onClick={()=>popup.current?.hidePopover()}>تنظیمات عملیاتی</button>}\n      <label>اندازهٔ قلم')
    return Buffer.from(source)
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
  } else if (file === 'layoutGeometry.ts') {
    replace("export function minimumPixels(id:string){",
      "export function minimumPixels(id:string){\n  if(id==='weft-repeat')return 48\n  if(id==='weft-yarn')return 220\n  if(id==='beam-ends'||id==='beam-yarn-count')return 124\n  if(/^(warp|weft)-(repeat|extra)(-cm)?$/.test(id))return 60\n  if(id==='production-analysis-date')return 384\n  if(id==='production-analysis-number')return 180\n  if(/^(warp|weft)-remove$/.test(id))return 72")
  }
  if (file === 'FormLayout.tsx') {
    for (const [before, after] of [["import { trackLayoutPointer, type LayoutPointer }","import { keepProductionPairsTogether, isPairedProductionGroup } from '../production-layout-fields'\nimport { trackLayoutPointer, type LayoutPointer }"],["  return assignOrders(result)\n}","  return assignOrders(keepProductionPairsTogether(result))\n}"],["      const next=assignOrders(update(current.fields))","      const next=assignOrders(keepProductionPairsTogether(update(current.fields)))"],["      if(point.clientY<bounds.top||point.clientY>=bounds.bottom){","      if(point.clientY<bounds.top||point.clientY>=bounds.bottom){\n        if(isPairedProductionGroup(field.group))return"],["    if(!selected||busy)return\n    commit(fields=>insertAtRow","    if(!selected||busy||isPairedProductionGroup(selected.group))return\n    commit(fields=>insertAtRow"],["      <label>ردیف <TypingInput type=\"number\" aria-label=\"ردیف فیلد\" min={1} max={maxRows}","      <label>ردیف <TypingInput type=\"number\" aria-label=\"ردیف فیلد\" min={1} max={maxRows} disabled={isPairedProductionGroup(selected.group)}"],["        {grid?.dataset.layoutCompact&&<>","        {grid?.dataset.layoutCompact&&!isPairedProductionGroup(selected.group)&&<>"],["import { keepProductionPairsTogether, isPairedProductionGroup }","import { isIndependentProductionGroup, keepProductionPairsTogether, isPairedProductionGroup }"],["    if(!proposed&&row===field.row){","    if(!proposed&&row===field.row&&!isIndependentProductionGroup(field.group)){"],["      if(proposed&&!proposed.fields&&proposed.row!==field.row){","      if(proposed&&!proposed.fields&&proposed.row!==field.row&&!isPairedProductionGroup(field.group)){"],["    if(!selected||!grid||grid.dataset.layoutAdapted||!Number.isInteger(row)||!Number.isInteger(start))return","    if(!selected||!grid||grid.dataset.layoutAdapted||!Number.isInteger(row)||!Number.isInteger(start))return\n    if(isPairedProductionGroup(selected.group)&&row!==selected.row)return"]]) replace(before, after)
  }
  if (file === 'FormLayout.tsx') {
    for (const [before, after] of [["      if(aligned)return {row,start:boundary,width:field.width,group,fields:aligned}","      const positioned=aligned?.find(item=>item.id===field.id)\n      if(positioned)return {row:positioned.row,start:positioned.start,width:field.width,group,fields:aligned}"],["    return {row,start,width:field.width,group,fields:proposed,swap:swap?.id}","    const positioned=proposed?.find(item=>item.id===field.id)\n    return {row:positioned?.row??row,start:positioned?.start??start,width:field.width,group,fields:proposed,swap:swap?.id}"]]) replace(before, after)
  }
  if (file === 'layoutGeometry.ts') {
    for (const [before, after] of [["export const tracks=120","import { isIndependentProductionGroup, placeProductionField } from '../production-layout-fields'\n\nexport const tracks=120"],["  if(!swap)return place(fields,field,row,start,width)","  if(isIndependentProductionGroup(field.group))return placeProductionField(fields,field,row,start,width,tracks,swap)\n  if(!swap)return place(fields,field,row,start,width)"],["  const preferred=Math.max(min,Math.min(tracks-field.start,width))","  const preferred=isIndependentProductionGroup(field.group)\n    ? Math.min((followingInRow(fields,field)[0]?.start??tracks)-field.start,Math.max(min,width))\n    : Math.max(min,Math.min(tracks-field.start,width))"]]) replace(before, after)
  }
  if (file === 'layoutGeometry.ts') {
    replace("import { isIndependentProductionGroup, placeProductionField }", "import { isIndependentProductionGroup, placeProductionField, placeRecordField }")
    const start = source.indexOf('function place(fields:')
    const end = source.indexOf('export function positionField', start)
    if (start < 0 || end < 0) throw new Error('Review the nested layout adapter for Exora layoutGeometry.ts placement')
    source = source.slice(0,start) + "const place = (fields: PositionedField[], field: PositionedField, row: number, start: number, width: number) =>\n  placeRecordField(fields, field, row, start, width, tracks, maxRows)\n\n" + source.slice(end)
    replace("  .filter(peer=>sameRow(peer,field)&&peer.start>=field.start+field.width)", "  .filter(peer=>!peer.hidden&&sameRow(peer,field)&&peer.start>=field.start+field.width)")
    replace("const marginLimit=Math.min(capacity,maxInlineGap)", "const marginLimit=Math.min(Math.max(defaultInlineGap,capacity),maxInlineGap)")
    replace("    const result=place(fields,field,field.row,field.start,size)", "    const result=isIndependentProductionGroup(field.group)\n      ? placeProductionField(fields,field,field.row,field.start,size,tracks)\n      : place(fields,field,field.row,field.start,size)")
  }
  return Buffer.from(source)
}
