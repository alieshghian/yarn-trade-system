export function adaptExoraLayout(file, content) {
  if (!['FormLayout.tsx', 'AutoLayoutControls.tsx', 'layoutGeometry.ts'].includes(file)) return content
  let source = content.toString('utf8')
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('Review the nested layout adapter for Exora ' + file + ': ' + before)
    source = source.replace(before, after)
  }
  if (file === 'FormLayout.tsx') {
    replace("group:'main',newFields", "group:'main',replica:false,newFields")
    replace("className='',entryDisabled,auxiliary", "className='',entryDisabled,auxiliary,replica=false,compact=false,title")
    replace("entryDisabled?:boolean;auxiliary?:ReactNode", "entryDisabled?:boolean;auxiliary?:ReactNode;replica?:boolean;compact?:boolean;title?:string")
    replace("size.width<660||", "(!compact&&size.width<660)||")
    replace("const source=positioned.find", "const source=!replica&&positioned.find")
    replace("const marker=explicit&&design", "const marker=!replica&&explicit&&design")
    replace("value={{columns,adapted,group,newFields", "value={{columns,adapted,group,replica,newFields")
    replace("data-layout-group={group} data-layout-columns", "data-layout-group={group} data-layout-replica={replica||undefined} data-layout-group-title={title} data-layout-compact={compact||undefined} data-layout-columns")
    replace("onDragOver={explicit&&design", "onDragOver={explicit&&source&&design")
    replace("onDrop={explicit&&design", "onDrop={explicit&&source&&design")
    replace("hideable=false}:{id", "hideable=false,section=false}:{id")
    replace("hideable?:boolean})", "hideable?:boolean;section?:boolean})")
    replace("adapted,group,newFields,gutter", "adapted,group,replica,newFields,gutter")
    replace("const editing=design&&!design.preview", "const editing=design&&!design.preview&&!replica")
    replace("data-layout-hideable={hideable||undefined}", "data-layout-hideable={hideable||undefined} data-layout-section={section||undefined}")
    replace("inert={Boolean(design)}", "inert={Boolean(design)&&!section}")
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
