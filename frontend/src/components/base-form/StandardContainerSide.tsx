import { memo, useId } from 'react'
import { emptyContainerModels } from './emptyContainerModels'
import type { InvoiceContainerLoad } from './invoiceContainerBinding'
import { SideLoadingCargo } from './SideLoadingCargo'

const face = {
  '40GP': { x: 352, end: 1373, top: [309, 423], bottom: [814, 740], imageSize: [1448, 1086], width: 424, rail: '#156543', light: '#80c3a1' },
  '20GP': { x: 479, end: 1234, top: [252, 344], bottom: [841, 772], imageSize: [1440, 1086], width: 209, rail: '#9b2730', light: '#ef9d9a' },
} as const

export const StandardContainerSide = memo(function StandardContainerSide({ type, load, language, onSelect }: {
  type: keyof typeof face; load: InvoiceContainerLoad; language: 'fa' | 'en' | 'zh'; onSelect?: (id: string) => void
}) {
  const id = useId()
  const wall = face[type]
  const photo = emptyContainerModels.find(model=>model.id===type)!.assetUrl
  const width = wall.width
  const x = (458-width)/2+9, y = 8, height = 87
  const segments = 22
  return <svg className="invoice-standard-container-art" width="100%" viewBox="0 0 458 105" role="img"
    aria-label={language==='fa' ? `${type}، نمای مستقیم بارگیری، در سمت چپ` : `${type} straight side elevation, door on the left`}>
    <defs>
      <linearGradient id={id+'-rail'} x2="0" y2="1"><stop stopColor={wall.light}/><stop offset=".35" stopColor={wall.rail}/><stop offset=".8" stopColor={wall.rail}/><stop offset="1" stopColor={wall.light}/></linearGradient>
    </defs>
    <rect x={x} y={y} width={width} height={height} fill={wall.light}/>
    {/* Unfold the long face of the original photo into the elevation. Keep the source image immutable. */}
    {Array.from({ length: segments }, (_, index) => {
      const sourceWidth = (wall.end - wall.x) / segments
      const sourceX = wall.x + sourceWidth * index
      const t = (index + .5) / segments
      const top = wall.top[0] + (wall.top[1] - wall.top[0]) * t
      const bottom = wall.bottom[0] + (wall.bottom[1] - wall.bottom[0]) * t
      const stripe = width / segments
      return <svg key={index} x={x+stripe*index} y={y} width={stripe+.1} height={height} viewBox={`${sourceX} ${top} ${sourceWidth} ${bottom-top}`}
        preserveAspectRatio="none" overflow="hidden" opacity=".8">
        <image href={photo} width={wall.imageSize[0]} height={wall.imageSize[1]}/>
      </svg>
    })}
    <SideLoadingCargo rows={load.cargo} capacity={load.capacity} x={x} y={y} width={width} height={height} onSelect={onSelect}/>
    <g fill={`url(#${id}-rail)`} stroke={wall.rail} strokeLinejoin="round" data-standard-container-frame="">
      <path d={`M${x-4} 3h${width+8}v5H${x-4}z M${x-4} 95h${width+8}v6H${x-4}z`}/>
      {[x-4, x+width-2].map(post=><g key={post}>
        <rect x={post} y="4" width="6" height="96"/>
        {[4,94].map(bolt=><rect key={bolt} x={post-1} y={bolt} width="8" height="6" rx="1" stroke={wall.light}/>)}
      </g>)}
      <path data-container-door="left" d={`M${x-4} 7l-17 7v75l17 8Z`}/>
      <path d={`M${x-17} 18v68m6-70v73m5-75v77m-6-43h5`} fill="none" stroke={wall.light} strokeWidth=".8"/>
    </g>
  </svg>
}, (previous,next)=>previous.language===next.language && previous.onSelect===next.onSelect &&
  previous.type===next.type && JSON.stringify(previous.load)===JSON.stringify(next.load))
