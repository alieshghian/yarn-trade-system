import type {DesignerDraft,DesignerCanvasField} from './designer'
import type {FormSchemaDraft,FormSchemaField} from './formSchema'

function canvasField(draft:DesignerDraft,id:string):DesignerCanvasField|undefined {
  return Object.values(draft.sectionCanvases??{}).find(canvas=>canvas.fields[id])?.fields[id]??draft.canvas?.fields[id]
}

function fieldLayout(field:FormSchemaField,draft:DesignerDraft,index:number) {
  const geometry=canvasField(draft,field.id)
  const input=draft.overrides[field.id+'::input']??draft.overrides[field.id]
  const slot=draft.flowSlots?.[field.id]
  return {
    position:{order:field.order??index,sectionId:field.sectionId,grid:(field.settings?.layout as {grid?:unknown}|undefined)?.grid,x:geometry?.input.left??input?.offsetX,y:geometry?.input.top??input?.offsetY,
      labelX:geometry?.label.left,labelY:geometry?.label.top},
    size:{width:geometry?.input.width??input?.width??slot?.width,height:geometry?.input.height??input?.height??slot?.height,
      labelWidth:geometry?.label.width,labelHeight:geometry?.label.height},
    enter:{order:field.focusOrder??field.order??index,enabled:field.enterEnabled!==false,target:field.settings?.enterTarget},
    contract:{kind:field.kind,componentId:field.componentId,binding:field.dataBinding,required:field.required===true,validation:field.validation},
  }
}

export function compareOperationalFieldLayout(baseline:FormSchemaDraft,baselineDesigner:DesignerDraft,
  design:FormSchemaDraft,designer:DesignerDraft) {
  const oldFields=new Map(baseline.fields.map((field,index)=>[field.id,{field,index}]))
  const newFields=new Map(design.fields.map((field,index)=>[field.id,{field,index}]))
  return [...new Set([...oldFields.keys(),...newFields.keys()])].flatMap(id=>{
    const previous=oldFields.get(id),current=newFields.get(id)
    if(!previous||!current)return [{id,change:current?'added':'removed',label:(current??previous)?.field.label.fa}]
    const before=fieldLayout(previous.field,baselineDesigner,previous.index)
    const after=fieldLayout(current.field,designer,current.index)
    const changed=(['position','size','enter','contract'] as const).filter(key=>JSON.stringify(before[key])!==JSON.stringify(after[key]))
    return changed.length?[{id,change:'modified',label:current.field.label.fa,changed,before,after}]:[]
  })
}

