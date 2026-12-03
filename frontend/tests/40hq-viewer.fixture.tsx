import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { CargoOrthographic } from '../src/components/base-form/container-loading/CargoOrthographic'
import { planCargoBlocks } from '../src/components/base-form/container-loading/blockPlanner'
import type { BlockCategory } from '../src/components/base-form/container-loading/blockTypes'

const query=new URLSearchParams(location.search)
const scenarios:Record<string,[BlockCategory,number][]>={
  empty:[],one:[['PALLET',6.8]],three:[['PALLET',20.4]],loaded:[['PALLET',68]],
  twoKinds:[['PALLET',20],['SACK',48]],palletCarton:[['PALLET',20],['CARTON',30]],
  sacks:[['SACK',28]],cartons:[['CARTON',28]],mixed:[['PALLET',16],['SACK',17],['CARTON',20]],
  gap177:[['SACK',20],['PALLET',38]],gap142:[['SACK',20],['CARTON',40]],
  sacksFull:[['SACK',68]],cartonsFull:[['CARTON',68]],gap495:[['SACK',20],['PALLET',20]],
  sackPallet:[['SACK',16],['PALLET',20]],cartonPallet:[['CARTON',16],['PALLET',20]],
  sackCarton:[['SACK',18],['CARTON',24]],cartonSack:[['CARTON',18],['SACK',24]],
  alternating:[['PALLET',8],['SACK',6],['CARTON',6],['PALLET',8],['SACK',6],['CARTON',6]],
}
const scenario=query.get('case')??'loaded'
const rows=(scenarios[scenario]??scenarios.loaded).map(([category,commercialCBM],index)=>({id:String(index),invoiceRowId:String(index+1),product:'Demo',supplier:'Demo',category,commercialCBM}))
const plan=planCargoBlocks({rows,verifiedCargoWidthMm:null,palletSingleHeightMm:Number(query.get('height')??1300)})
const baseline=JSON.stringify(plan)
const root=createRoot(document.getElementById('root')!)
flushSync(()=>root.render(<CargoOrthographic plan={plan}/>))
const buttons=[...document.querySelectorAll<HTMLButtonElement>('[role=group] button')]
if(buttons.map(button=>button.textContent).join('|')!=='نمای مستقیم|نمای زاویه‌دار')throw Error('Expected exactly two fixed cameras')
const totals=document.querySelector('table')?.textContent
const counts={front:0,oblique:0}
for(const view of [1,0,1,0,1,0,query.get('view')==='oblique'?1:0]){
  flushSync(()=>buttons[view].click())
  const volumes=[...document.querySelectorAll<SVGGElement>('[data-cargo-volume]')]
  if(view){
    for(const block of plan.placements){
      const copies=volumes.filter(face=>face.dataset.placement===block.id)
      const laneCount=block.category==='PALLET'?2:4
      if(copies.length!==laneCount||copies.some(face=>Number(face.dataset.x)!==block.x||Number(face.dataset.z)!==block.z))throw Error('Oblique placement mismatch')
      const centreGap=block.category==='PALLET'?20:0
      const laneWidth=(2352-centreGap)/laneCount
      for(const [index,face] of [...copies].reverse().entries()){
        const start=(laneWidth+centreGap)*index
        if(Number(face.dataset.depthStart)!==start||Number(face.dataset.depthEnd)!==start+laneWidth)throw Error('Unexpected visual lane gap or overlap')
        if(face.querySelectorAll('[data-rounded-sack-corner]').length!==(block.category==='SACK'?4:0))throw Error('Incorrect continuous corner patches')
      }
    }
    const exposedCategory=query.has('height')?undefined:({three:'PALLET',sacks:'SACK',cartons:'CARTON'} as Record<string,string>)[scenario]
    if(exposedCategory){
      const tiles=[...document.querySelectorAll(`[data-end-tile="${exposedCategory}"] image`)]
      if(tiles.length<2)throw Error('Exposed cargo ends must show multiple textured units')
      if(exposedCategory==='PALLET'&&new Set(tiles.map(tile=>tile.closest('[data-lane]')?.getAttribute('data-lane'))).size!==2)throw Error('Expected both widthwise pallets')
      if(exposedCategory==='PALLET'&&document.querySelectorAll('[data-pallet-centre-gap]').length!==1)throw Error('Expected one exposed central pallet gap')
      if(exposedCategory!=='PALLET'&&tiles.some(tile=>tile.closest('[data-visual-depth-mm]')?.getAttribute('data-visual-depth-mm')!=='588'))throw Error('Expected 588 mm visual depth')
    }
    const expectedGap=({loaded:0,sacksFull:0,cartonsFull:0,gap495:4950,gap142:1420,gap177:1770} as Record<string,number>)[scenario]
    if(expectedGap!==undefined&&(plan.remainingLengthMm!==expectedGap||Boolean(document.querySelector('[data-door-glass="cargo-visible"]'))!==(expectedGap===0)))throw Error('Unexpected door gap or glass compositing')
    counts.oblique=volumes.length
  }else{
    const front=document.querySelectorAll('svg[role=img] > g > title')
    if(front.length!==plan.placements.length||volumes.length)throw Error('Front placement mismatch')
    counts.front=front.length
  }
  if(JSON.stringify(plan)!==baseline||document.querySelector('table')?.textContent!==totals||buttons.filter(button=>button.getAttribute('aria-pressed')==='true').length!==1)throw Error('View switching changed the plan')
}
if(query.has('compare')){
  const viewer=document.querySelector<HTMLElement>('#root svg[role=img]')!
  const compare=document.createElement('div')
  compare.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:center'
  viewer.replaceWith(compare)
  const reference=new Image()
  reference.src=new URL('../src/components/base-form/container-loading/assets/v1/assets/40HQ_BLUE_SHELL_REFERENCE.png',import.meta.url).href
  reference.style.width='100%'
  for(const [label,content] of [['Approved blue reference',reference],['Corrected renderer · same camera',viewer]] as const){
    const figure=document.createElement('figure')
    figure.style.margin='0'
    const caption=document.createElement('figcaption')
    caption.textContent=label
    caption.style.textAlign='center'
    figure.append(content,caption)
    compare.append(figure)
  }
}
document.documentElement.dataset.result=JSON.stringify({scenario,...counts})
