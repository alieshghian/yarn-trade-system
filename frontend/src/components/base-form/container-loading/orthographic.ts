import type {Dimensions} from './types.ts'
import type {SectionPlacement} from './blockTypes.ts'
export type Elevation='side'|'top'
/** Door at left; rear at right. Rendering cannot mutate physical coordinates. */
export function orthographicTransform(container:Dimensions,viewport:{width:number;height:number},view:Elevation){
  if(![container.length,container.width,container.height,viewport.width,viewport.height].every(n=>Number.isFinite(n)&&n>0))throw new Error('INVALID_VIEWPORT_OR_DIMENSIONS')
  const vertical=view==='side'?container.height:container.width
  const scale=Math.min(viewport.width/container.length,viewport.height/vertical)
  const offsetX=(viewport.width-container.length*scale)/2,offsetY=(viewport.height-vertical*scale)/2
  return {scale,container:{x:offsetX,y:offsetY,width:container.length*scale,height:vertical*scale},
    project:(s:SectionPlacement)=>{
      if(view==='top'&&s.width===null)return null
      return {x:offsetX+(container.length-s.x-s.length)*scale,y:offsetY+(view==='side'?container.height-s.z-s.height:s.y)*scale,width:s.length*scale,height:(view==='side'?s.height:s.width!)*scale}
    }
  }
}
