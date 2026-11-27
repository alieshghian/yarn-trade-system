export const tracks=120
export const maxRows=64
export const defaultInlineGap=8
export const maxInlineGap=96
export const maxRowGap=160
export type EntrySetting={id:string;enter:number|null;skip:boolean}
export type LegacyField=EntrySetting&{span:number}
export type PositionedField=EntrySetting&{group:string;row:number;start:number;width:number;order:number;inlineGap?:number|null;rowGap?:number|null;hidden?:boolean}
export type Layout={version:1;fields:LegacyField[]}|{version:2;fields:PositionedField[]}
export const byPosition=(a:PositionedField,b:PositionedField)=>a.row-b.row||a.start-b.start
export type AutoLayoutSettings={count:number;rowCounts:Record<number,number>;inlineGap:number;rowGap:number;onlyRow?:number}

export function minimumPixels(id:string){
  if(/^(warp|weft)-(repeat|extra)$/.test(id))return 60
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

export function inlineGeometry(fields:PositionedField[]){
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
      arranged.push({...field,row,start,width,rowGap:row===1?0:settings.rowGap,inlineGap:index===count-1?0:settings.inlineGap})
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

// Keep the requested rectangle fixed. Only move peers that would collide with it.
function place(fields:PositionedField[],field:PositionedField,row:number,start:number,width:number){
  if(row<1||row>maxRows||start<0||start+width>tracks)return undefined
  const peers=fields.filter(peer=>peer.id!==field.id&&peer.group===field.group&&peer.row===row).sort(byPosition)
  const before=peers.filter(peer=>peer.start+peer.width/2<start+width/2)
  const after=peers.slice(before.length)
  const positions=new Map<string,number>([[field.id,start]])
  let edge=start
  for(const peer of before.reverse()){
    const x=Math.min(peer.start,edge-peer.width)
    if(x<0)return undefined
    positions.set(peer.id,x);edge=x
  }
  edge=start+width
  for(const peer of after){
    const x=Math.max(peer.start,edge)
    if(x+peer.width>tracks)return undefined
    positions.set(peer.id,x);edge=x+peer.width
  }
  const rowGap=row===field.row?field.rowGap:peers[0]?.rowGap
  return fields.map(peer=>peer.id===field.id?{...peer,row,start,width,rowGap}:
    positions.has(peer.id)?{...peer,start:positions.get(peer.id)!}:peer)
}

export function positionField(fields:PositionedField[],field:PositionedField,row:number,start:number,width=field.width,swap?:PositionedField){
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
  .filter(peer=>sameRow(peer,field)&&peer.start>=field.start+field.width).sort(byPosition)

export function inlineSpacing(fields:PositionedField[],field:PositionedField,gridWidth:number) {
  const next=followingInRow(fields,field)[0]
  if(!next)return undefined
  return Math.round((next.start-field.start-field.width)*gridWidth/tracks+trailingSpace(field))
}

export function setInlineSpacing(fields:PositionedField[],field:PositionedField,gridWidth:number,request:number){
  const following=followingInRow(fields,field)
  if(!following.length||gridWidth<=0)return fields
  const unit=gridWidth/tracks
  const last=following[following.length-1]
  const natural=following[0].start-field.start-field.width
  const capacity=Math.max(0,Math.floor(field.width*unit-minimumPixels(field.id)))
  const wanted=Math.max(0,Math.min(maxInlineGap,Math.round(request)))
  const marginLimit=Math.min(capacity,maxInlineGap)
  const smallestTrackGap=Math.max(0,Math.ceil((wanted-marginLimit)/unit))
  const largestTrackGap=Math.floor(wanted/unit)
  const nextTrackGap=Math.min(natural+tracks-last.start-last.width,
    Math.max(smallestTrackGap,Math.min(natural,largestTrackGap)))
  const shift=nextTrackGap-natural
  const inlineGap=Math.max(0,Math.min(marginLimit,Math.round(wanted-nextTrackGap*unit)))
  return fields.map(peer=>peer.id===field.id?{...peer,inlineGap}:
    sameRow(field,peer)&&peer.start>=following[0].start?{...peer,start:peer.start+shift}:peer)
}

export function setRowSpacing(fields:PositionedField[],group:string,row:number,value:number){
  const rowGap=Math.max(0,Math.min(maxRowGap,Math.round(value)))
  return fields.map(field=>field.group===group&&field.row===row?{...field,rowGap}:field)
}

export function resizedFields(fields:PositionedField[],field:PositionedField,width:number,min:number){
  const preferred=Math.max(min,Math.min(tracks-field.start,width))
  for(let size=preferred;size>=min;size--){
    const result=place(fields,field,field.row,field.start,size)
    if(result)return result
  }
  return fields
}
