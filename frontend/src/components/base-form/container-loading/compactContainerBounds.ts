import { blockContainer } from './blockRegistry.ts'
import { orthographicTransform } from './orthographic.ts'

export const compactContainerViewport = {width:1000,height:300}

export function compactArtworkBounds(frame:{x:number;y:number;width:number;height:number}) {
  // Left door projects 24% of the frame height. Include its stroke and the
  // outer strokes of the corner castings, which extend past the blue rails.
  const left=frame.x-8-frame.height*.246
  const top=frame.y-11.5
  return {left,top,right:frame.x+frame.width+11,bottom:frame.y+frame.height+12.5}
}

const artwork=compactArtworkBounds(orthographicTransform(blockContainer,compactContainerViewport,'side').container)
export const compactContainerAspect=(artwork.right-artwork.left)/(artwork.bottom-artwork.top)
