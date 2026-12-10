import type { PositionedField } from './exora/layoutGeometry'

export const pairedWeftGroup = 'weft-step'
const beamHeaderGroup = 'beam-header'
const warpRowGroup = 'warp-step'
const warpRowOrder = ['warp-yarn', 'warp-repeat', 'warp-extra-cm']
const independentGroups = new Set([pairedWeftGroup, 'weft-header', beamHeaderGroup, warpRowGroup])
export const isIndependentProductionGroup = (group: string) => independentGroups.has(group)
export const isPairedProductionGroup = (group: string) =>
  group === pairedWeftGroup || group === beamHeaderGroup || group === warpRowGroup

export function placeProductionField(
  fields: PositionedField[], field: PositionedField, row: number, start: number, width: number, tracks: number, swap?: PositionedField,
) {
  if (row < 1 || row > 64 || width < 1 || width > tracks) return undefined
  const peers = fields.filter(peer => peer.group === field.group && peer.id !== field.id && !peer.hidden)
  if (field.group === warpRowGroup && warpRowOrder.includes(field.id)) {
    const index = warpRowOrder.indexOf(field.id)
    const before = peers.filter(peer => warpRowOrder.indexOf(peer.id) < index)
    const after = peers.filter(peer => warpRowOrder.indexOf(peer.id) > index)
    const minimum = Math.max(0, ...before.map(peer => peer.start + peer.width))
    const maximum = Math.min(tracks, ...after.map(peer => peer.start)) - width
    if (maximum < minimum) return undefined
    return fields.map(item => item.id === field.id
      ? {...item, row:1, start:Math.max(minimum, Math.min(start, maximum)), width, rowGap:peers[0]?.rowGap}
      : item)
  }
  if (field.group === beamHeaderGroup && peers.length === 1) {
    const [peer] = peers
    const first = field.id === 'beam-ends'
    const minimum = first ? 0 : peer.start + peer.width
    const maximum = first ? peer.start - width : tracks - width
    if (maximum < minimum) return undefined
    return fields.map(item => item === field || item.id === field.id
      ? {...item, row:1, start:Math.max(minimum, Math.min(start, maximum)), width, rowGap:peer.rowGap}
      : item)
  }
  const paired = isPairedProductionGroup(field.group)
  const destination = paired ? peers[0]?.row ?? field.row : row
  const sameRow = peers.filter(peer => peer.row === destination).sort((a, b) => a.start - b.start)
  if (swap && destination === field.row && swap.row === field.row) {
    const [first, second] = [field, swap].sort((a, b) => a.start - b.start)
    if (!sameRow.some(peer => peer.id !== swap.id && peer.start > first.start && peer.start < second.start)) {
      const gap = second.start - first.start - first.width
      return fields.map(peer => peer.id === second.id ? {...peer, start:first.start}
        : peer.id === first.id ? {...peer, start:first.start+second.width+gap} : peer)
    }
  }
  const slots: number[] = []
  let edge = 0
  for (const boundary of [...sameRow, {start: tracks, width: 0}]) {
    const end = boundary.start - width
    if (end >= edge) slots.push(Math.max(edge, Math.min(start, end)))
    edge = boundary.start + boundary.width
  }
  slots.sort((a, b) => Math.abs(a - start) - Math.abs(b - start))
  if (slots.length === 0) return undefined
  return fields.map(peer => peer.id === field.id
    ? {...peer, row:destination, start:slots[0], width, rowGap:sameRow.length ? sameRow[0].rowGap : destination === peer.row ? peer.rowGap : undefined}
    : peer)
}

function keepWeftPairTogether(fields: PositionedField[]) {
  const yarn = fields.find(field => field.id === 'weft-yarn' && field.group === pairedWeftGroup)
  const repeat = fields.find(field => field.id === 'weft-repeat' && field.group === pairedWeftGroup)
  if (!yarn || !repeat || yarn.row === repeat.row) return fields
  const repeatWidth = Math.min(repeat.width, 48)
  const yarnWidth = Math.min(yarn.width, 120 - repeatWidth)
  const start = Math.min(yarn.start, 120 - yarnWidth - repeatWidth)
  return fields.map(field => field === yarn ? {...field, start, width:yarnWidth}
    : field === repeat ? {...field, row:yarn.row, start:start+yarnWidth, width:repeatWidth, rowGap:yarn.rowGap}
    : field)
}

export function keepProductionPairsTogether(fields: PositionedField[]) {
  const weft = keepWeftPairTogether(fields)
  const warp = warpRowOrder.map(id => weft.find(field => field.id === id && field.group === warpRowGroup))
  const separated = warp.every(field => field !== undefined) && warp.some((field, index) =>
    field.row !== 1 || index > 0 && warp[index - 1]!.start + warp[index - 1]!.width > field.start)
  const yarnWidth = Math.max(50, Math.min(78, warp[0]?.width ?? 78))
  const compact = [{start:0,width:yarnWidth}, {start:yarnWidth,width:18}, {start:yarnWidth+18,width:18}]
  const paired = separated ? weft.map(field => {
    const index = warp.indexOf(field)
    return index === -1 ? field : {...field, ...compact[index], row:1, rowGap:undefined}
  }) : weft
  const ends = paired.find(field => field.id === 'beam-ends' && field.group === beamHeaderGroup)
  const count = paired.find(field => field.id === 'beam-yarn-count' && field.group === beamHeaderGroup)
  if (!ends || !count || ends.row === 1 && count.row === 1 && ends.start + ends.width <= count.start)
    return paired

  return paired.map(field => field === ends ? {...field, row:1, start:0, width:34, rowGap:undefined}
    : field === count ? {...field, row:1, start:34, width:34, rowGap:undefined}
    : field)
}

// Keep the requested rectangle fixed. Only move peers that would collide with it.
export function placeRecordField(fields: PositionedField[], field: PositionedField, row: number, start: number, width: number, tracks: number, maxRows: number) {
  if(row<1||row>maxRows||start<0||start+width>tracks)return undefined
  const allPeers=fields.filter(peer=>peer.id!==field.id&&peer.group===field.group&&peer.row===row).sort((a,b)=>a.start-b.start)
  const peers=allPeers.filter(peer=>!peer.hidden)
  const preferred=peers.filter(peer=>peer.start+peer.width/2<start+width/2).length
  const total=peers.reduce((sum,peer)=>sum+peer.width,0)
  let occupied=0
  let cut=-1
  for(let index=0;index<=peers.length;index++){
    if(occupied<=start&&total-occupied<=tracks-start-width&&(cut<0||Math.abs(index-preferred)<Math.abs(cut-preferred)))cut=index
    occupied+=peers[index]?.width??0
  }
  if(cut<0)return undefined
  const before=peers.slice(0,cut)
  const after=peers.slice(cut)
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
  const rowGap=peers.length?peers[0].rowGap:row===field.row?field.rowGap:allPeers[0]?.rowGap
  const hidden=allPeers.filter(peer=>peer.hidden&&[field,...peers].some(item=>{
    const position=positions.get(item.id)!
    return position<peer.start+peer.width&&position+(item.id===field.id?width:item.width)>peer.start
  }))
  const lastRow=Math.max(row,...fields.filter(peer=>peer.group===field.group).map(peer=>peer.row))
  if(lastRow+hidden.length>maxRows)return undefined
  return fields.map(peer=>peer.id===field.id?{...peer,row,start,width,rowGap}:
    hidden.includes(peer)?{...peer,row:lastRow+hidden.indexOf(peer)+1,start:0}:
    peer.group===field.group&&peer.row===row&&!positions.has(peer.id)?{...peer,rowGap}:
    positions.has(peer.id)?{...peer,start:positions.get(peer.id)!,rowGap}:peer)
}
