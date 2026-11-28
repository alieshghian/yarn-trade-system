import type {BlockCategory,SectionPlacement} from './blockTypes.ts'
import {blockContainer,blockRegistry,visualLengthMm} from './blockRegistry.ts'

/** Display coordinates only: X runs from rear to doors, Y is up, Z is across the interior. */
export type VisualPoint=[x:number,y:number,z:number]
type Face=[VisualPoint,VisualPoint,VisualPoint,VisualPoint]
export type VisualLane={
  index:number; zStart:number; zEnd:number
  front:Face; end:Face; top:VisualPoint[]; corner:Face[]
  depthContact:boolean
}
export type VisualBlock={
  source:SectionPlacement; category:BlockCategory
  x:number; length:number; y:number; height:number; zStart:number; zEnd:number
  lanes:VisualLane[]; internalGaps:{zStart:number;zEnd:number}[]; frontTexture:string; sideTexture:string; topColor:string
  endVisible:boolean; palletContact:boolean
}
const materials={PALLET:'#bc9167',SACK:'#c2cad1',CARTON:'#c79b70'}
export function createVisualCargoLayout(placements:readonly SectionPlacement[]){
  const {length,width,height}=blockContainer
  const blocks:VisualBlock[]=[], rejected:string[]=[]
  const sources=[...placements].sort((a,b)=>a.x-b.x)
  let lastEnd=0
  for(const source of sources){
    const {x,length:span,z:y,category}=source
    const ceiling=Math.min(height,y+source.height)
    if(![x,span,y,source.height].every(Number.isSafeInteger)||x<lastEnd||span<=0||x+span>length||y<0||ceiling<=y){
      rejected.push(source.id)
      continue
    }
    lastEnd=x+span
    const laneCount=category==='PALLET'?2:4
    const centreGap=category==='PALLET'?20:0
    const laneWidth=(width-centreGap)/laneCount
    const lanes:VisualLane[]=Array.from({length:laneCount},(_,index)=>{
      const zStart=(laneWidth+centreGap)*index,zEnd=zStart+laneWidth
      const door=x+span
      const radius=category==='SACK'?Math.min(52,span/6):0
      // Shared, rounded front/end corner. Every patch reuses its neighbours' vertices.
      const arc:VisualPoint[]=radius?Array.from({length:5},(_,step)=>{
        if(step===0)return [door,ceiling,zStart+radius]
        if(step===4)return [door-radius,ceiling,zStart]
        const angle=step*Math.PI/8
        return [door-radius+radius*Math.cos(angle),ceiling,zStart+radius-radius*Math.sin(angle)]
      }):[[door,ceiling,zStart]]
      const floor=([px,,pz]:VisualPoint):VisualPoint=>[px,y,pz]
      const endNear=arc[0],frontNear=arc[arc.length-1]
      return {index,zStart,zEnd,depthContact:index<laneCount-1,
        front:[frontNear,[x,ceiling,zStart],[x,y,zStart],floor(frontNear)],
        end:[[door,ceiling,zEnd],endNear,floor(endNear),[door,y,zEnd]],
        top:[...arc.slice().reverse(),[door,ceiling,zEnd],[x,ceiling,zEnd],[x,ceiling,zStart]],
        corner:arc.slice(1).map((next,i)=>[arc[i],next,floor(next),floor(arc[i])])}
    })
    const texture=blockRegistry[category].renderAssetUrl
    blocks.push({source,category,x,length:span,y,height:ceiling-y,zStart:0,zEnd:width,lanes,
      internalGaps:centreGap?[{zStart:laneWidth,zEnd:laneWidth+centreGap}]:[],
      frontTexture:texture,sideTexture:texture,topColor:materials[category],endVisible:true,palletContact:false})
  }
  blocks.forEach((block,index)=>{
    const next=blocks[index+1]
    if(next?.x!==block.x+block.length)return
    block.endVisible=next.y>block.y||next.y+next.height<block.y+block.height
    block.palletContact=block.category==='PALLET'&&next.category==='PALLET'&&next.y===block.y
  })
  // Planner leaves a 32 mm difference between the full allocation and the registered shell length.
  return {container:blockContainer,blocks,rejected,touchesLoadingEnd:blocks.some(block=>block.x+block.length>=visualLengthMm)}
}
export type VisualCargoLayout=ReturnType<typeof createVisualCargoLayout>
