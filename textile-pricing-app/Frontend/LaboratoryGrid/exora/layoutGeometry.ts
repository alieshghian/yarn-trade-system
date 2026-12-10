import { isIndependentProductionGroup, placeProductionField, placeRecordField } from '../production-layout-fields'

export const tracks=120
export const maxRows=64
export const defaultInlineGap=8
export const maxInlineGap=96
export const standardInlineGap=(gap:number)=>Math.min(maxInlineGap,Math.max(defaultInlineGap,Math.round(gap/defaultInlineGap)*defaultInlineGap))
export const maxRowGap=160
export type EntrySetting={id:string;enter:number|null;skip:boolean}
export type LegacyField=EntrySetting&{span:number}
export type PositionedField=EntrySetting&{group:string;row:number;start:number;width:number;order:number;inlineGap?:number|null;rowGap?:number|null;hidden?:boolean;equalizeInline?:boolean}
export type Layout={version:1;fields:LegacyField[]}|{version:2;fields:PositionedField[]}
export const byPosition=(a:PositionedField,b:PositionedField)=>a.row-b.row||a.start-b.start
export type AutoLayoutSettings={count:number;rowCounts:Record<number,number>;inlineGap:number;rowGap:number;onlyRow?:number}

export function minimumPixels(id:string){
  if(id==='production-analysis-date')return 384
  if(id==='production-analysis-number')return 180
  if(id==='weft-repeat')return 48
  if(id==='weft-yarn')return 220
  if(id==='beam-ends'||id==='beam-yarn-count')return 124
  if(/^(warp|weft)-(repeat|extra)(-cm)?$/.test(id))return 60
  if(/^(warp|weft)-remove$/.test(id))return 72
  if(/date$/.test(id))return 168
  if(/exchanger|third-party/.test(id))return 170
  if(/phone|mobile|whatsapp|currency|asset/.test(id))return 148
  return 108
}

export function minimumTracks(id:string,gridWidth:number,gap=defaultInlineGap){
  return Math.min(tracks,Math.ceil((minimumPixels(id)+gap)*tracks/gridWidth))
}

const trailingSpace=(field:PositionedField)=>field.start+field.width===tracks?0:field.inlineGap??defaultInlineGap

// Keep the first and last edges fixed. The free space inside them is the sum
// of the measured gaps, so dividing it preserves both the widths and the mean.
export function equalizeRowGaps<T extends {start:number;width:number}>(boxes:T[]):T[]{
  if(boxes.length<3)return boxes
  const first=boxes[0],last=boxes[boxes.length-1]
  const span=last.start+last.width-first.start
  const gap=(span-boxes.reduce((sum,box)=>sum+box.width,0))/(boxes.length-1)
  let start=first.start
  return boxes.map(box=>{
    const placed={...box,start}
    start+=box.width+gap
    return placed
  })
}

export function inlineGeometry(fields:PositionedField[],width=0){
  const visible=fields.filter(field=>!field.hidden).sort(byPosition)
  const positions=new Map<string,{index:number;space:number}>()
  let row=0
  let index=0
  let space=0
  let gutter=defaultInlineGap
  for(const field of visible){
    if(field.row!==row){row=field.row;index=0;space=0}
    // Reserve the same width in each field while keeping each row's requested gaps.
    gutter=Math.max(gutter,space/(index+1))
    positions.set(field.id,{index,space})
    index++
    space+=trailingSpace(field)
  }
  const offsets=new Map([...positions].map(([id,position])=>[id,position.space-position.index*gutter]))
  // A field ending at the form edge must reach it even when its row has fewer gutters.
  for(const field of visible){
    if(field.start>0&&field.start+field.width===tracks)offsets.set(field.id,gutter)
  }
  if(width>0){
    const rows=new Map<number,PositionedField[]>()
    for(const field of visible){
      const peers=rows.get(field.row)??[]
      peers.push(field)
      rows.set(field.row,peers)
    }
    const unit=width/tracks
    for(const peers of rows.values()){
      if(peers.length<3||!peers.some(field=>field.equalizeInline))continue
      const boxes=peers.map(field=>({id:field.id,trackStart:field.start*unit,
        start:field.start*unit+(offsets.get(field.id)??0),width:field.width*unit-gutter}))
      for(const box of equalizeRowGaps(boxes))offsets.set(box.id,box.start-box.trackStart)
    }
  }
  return {gutter,offsets}
}

export function arrangeSingleRow(fields:PositionedField[],gridWidth:number,settings:AutoLayoutSettings,row:number){
  const selected=fields.filter(field=>field.row===row&&!field.hidden).sort(byPosition)
  if(!selected.length)return {failedRow:row}
  const kept=fields.filter(field=>field.row!==row||field.hidden)
  const lastRow=Math.max(row,...fields.map(field=>field.row))
  const result=arrangeRows(selected,gridWidth,{...settings,rowCounts:{}})
  if(!result.fields)return {failedRow:row}
  if(lastRow+Math.max(...result.fields.map(field=>field.row))-1>maxRows)return {failedRow:maxRows}
  // Hidden fields still have saved coordinates. Keep their relative order in a separate row.
  const hidden=kept.filter(field=>field.row===row)
  const overflow=result.fields.map(field=>({...field,row:field.row===1?row:lastRow+field.row-1,
    rowGap:row===1&&field.row===1?0:settings.rowGap}))
  const hiddenRow=Math.max(lastRow,...overflow.map(field=>field.row))+1
  if(hidden.length&&hiddenRow>maxRows)return {failedRow:maxRows}
  return {fields:[...kept.filter(field=>field.row!==row),...overflow,
    ...hidden.map(field=>({...field,row:hiddenRow}))]}
}

export function arrangeRows(fields:PositionedField[],gridWidth:number,settings:AutoLayoutSettings){
  const visible=fields.filter(field=>!field.hidden).sort(byPosition)
  const arranged:PositionedField[]=[]
  let row=1
  let offset=0
  while(offset<visible.length){
    const count=settings.rowCounts[row]??settings.count
    const chunk=visible.slice(offset,offset+count)
    const widths=Array.from({length:count},(_,index)=>chunk[index]
      ?minimumTracks(chunk[index].id,gridWidth,Math.max(defaultInlineGap,settings.inlineGap)):1)
    let remaining=tracks-widths.reduce((sum,width)=>sum+width,0)
    if(remaining<0)return {failedRow:row}
    while(remaining>0){
      const smallest=widths.indexOf(Math.min(...widths))
      widths[smallest]++
      remaining--
    }
    let start=0
    chunk.forEach((field,index)=>{
      const width=widths[index]
      arranged.push({...field,row,start,width,rowGap:row===1?0:settings.rowGap,inlineGap:index===count-1?0:standardInlineGap(settings.inlineGap)})
      start+=width
    })
    offset+=chunk.length
    row++
  }
  for(const field of fields.filter(field=>field.hidden).sort(byPosition)){
    if(row>maxRows)return {failedRow:row}
    arranged.push({...field,row:row++,start:0,rowGap:settings.rowGap})
  }
  return {fields:arranged}
}

export function assignOrders(fields:PositionedField[]){
  const counts=new Map<string,number>()
  return [...fields].sort(byPosition).map(field=>{
    const key=field.group+':'+field.row
    const order=(counts.get(key)??0)+1
    counts.set(key,order)
    return {...field,order}
  })
}

const place = (fields: PositionedField[], field: PositionedField, row: number, start: number, width: number) =>
  placeRecordField(fields, field, row, start, width, tracks, maxRows)

export function positionField(fields:PositionedField[],field:PositionedField,row:number,start:number,width=field.width,swap?:PositionedField){
  if(isIndependentProductionGroup(field.group))return placeProductionField(fields,field,row,start,width,tracks,swap)
  if(!swap)return place(fields,field,row,start,width)
  const moved=place(fields.filter(peer=>peer.id!==swap.id),field,row,start,width)
  if(!moved)return undefined
  // The exchanged field may move peers, but it must leave the requested drop untouched.
  const result=place([...moved,swap],swap,field.row,field.start,swap.width)
  return result?.find(peer=>peer.id===field.id)?.start===start?result.map(peer=>
    peer.id===swap.id?{...peer,rowGap:field.rowGap}:peer.id===field.id?{...peer,rowGap:swap.rowGap}:peer):undefined
}

// In a packed row, insert at the requested slot and redistribute that row's existing positions.
export function reorderWithinRow(fields:PositionedField[],field:PositionedField,target:PositionedField,before:boolean){
  const row=fields.filter(peer=>peer.group===field.group&&peer.row===field.row).sort(byPosition)
  if(field.row!==target.row||row.some(peer=>peer.hidden))return undefined
  const ordered=row.filter(peer=>peer.id!==field.id)
  ordered.splice(ordered.indexOf(target)+(before?0:1),0,field)
  const positions=new Map<string,PositionedField>()
  let start=row[0].start
  ordered.forEach((peer,index)=>{
    positions.set(peer.id,{...peer,start,inlineGap:row[index].inlineGap})
    const gap=index+1<row.length?row[index+1].start-row[index].start-row[index].width:0
    start+=peer.width+gap
  })
  return fields.map(peer=>positions.get(peer.id)??peer)
}

const sameRow=(a:PositionedField,b:PositionedField)=>a.group===b.group&&a.row===b.row
const followingInRow=(fields:PositionedField[],field:PositionedField)=>fields
  .filter(peer=>!peer.hidden&&sameRow(peer,field)&&peer.start>=field.start+field.width).sort(byPosition)

export function inlineSpacing(fields:PositionedField[],field:PositionedField,gridWidth:number) {
  const next=followingInRow(fields,field)[0]
  if(!next)return undefined
  return Math.round((next.start-field.start-field.width)*gridWidth/tracks+trailingSpace(field))
}

export function setInlineSpacing(fields:PositionedField[],field:PositionedField,gridWidth:number,request:number){
  const row=fields.filter(peer=>!peer.hidden&&peer.group===field.group&&peer.row===field.row).sort(byPosition)
  if(row.length<2||gridWidth<=0)return fields
  const gap=standardInlineGap(request)
  return fields.map(peer=>row.includes(peer)?{...peer,inlineGap:peer===row.at(-1)?0:gap}:peer)
}

export function setRowSpacing(fields:PositionedField[],group:string,row:number,value:number){
  const rowGap=Math.max(0,Math.min(maxRowGap,Math.round(value)))
  return fields.map(field=>field.group===group&&field.row===row?{...field,rowGap}:field)
}

export function resizedFields(fields:PositionedField[],field:PositionedField,width:number,min:number){
  const preferred=isIndependentProductionGroup(field.group)
    ? Math.min((followingInRow(fields,field)[0]?.start??tracks)-field.start,Math.max(min,width))
    : Math.max(min,Math.min(tracks-field.start,width))
  for(let size=preferred;size>=min;size--){
    const result=isIndependentProductionGroup(field.group)
      ? placeProductionField(fields,field,field.row,field.start,size,tracks)
      : place(fields,field,field.row,field.start,size)
    if(result)return result
  }
  return fields
}
