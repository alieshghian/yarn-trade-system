import {memo,useEffect,useId,useMemo,useRef,useState} from 'react'
import type {BlockPlan,SectionPlacement} from './blockTypes.ts'
import {blockContainer,blockRegistry,visualCapacityCbm,visualLengthMm} from './blockRegistry.ts'
import {orthographicTransform,type Elevation} from './orthographic.ts'
import { CargoOblique } from './CargoOblique.tsx'
import {createVisualCargoLayout,type VisualCargoLayout} from './visualCargoLayout.ts'
import {compactArtworkBounds,compactContainerViewport} from './compactContainerBounds.ts'

function CartonArtwork({url,box}:{url:string;box:{x:number;y:number;width:number;height:number}}){
  // Project the entire approved 281 × 1848 PNG at full height.
  // Only the flanks absorb length changes,
  // so the center strip containing the tape, label and barcode scales uniformly.
  const sourceHeight=1848, centerStart=95, centerWidth=85, artworkWidth=281
  const center=box.height*centerWidth/sourceHeight
  const flank=box.width-center
  const flankScale=flank/(artworkWidth-centerWidth)
  const left=flankScale*centerStart
  // Underpaint the center's clip edges with the same image, so subpixel
  // antialiasing cannot expose the container through the internal joins.
  const bleed=Math.min(0.75,center/4)
  const sourceBleed=bleed/flankScale
  const strips=[
    {sourceX:0,sourceWidth:centerStart+sourceBleed,x:box.x,width:left+bleed},
    {sourceX:centerStart+centerWidth-sourceBleed,sourceWidth:artworkWidth-centerStart-centerWidth+sourceBleed,x:box.x+left+center-bleed,width:flank-left+bleed},
    {sourceX:centerStart,sourceWidth:centerWidth,x:box.x+left,width:center},
  ]
  return <>{strips.map(strip=><svg key={strip.sourceX} x={strip.x} y={box.y} width={strip.width} height={box.height} viewBox={`${strip.sourceX} 0 ${strip.sourceWidth} ${sourceHeight}`} preserveAspectRatio="none" overflow="hidden">
    <image href={url} width={artworkWidth} height={sourceHeight}/>
  </svg>)}</>
}

type CompactCargoDetails = {
  forBlock: (block:SectionPlacement) => {rowId?:string; label:string; volume:string} | undefined
  onSelect: (rowId:string) => void
}
type CargoReference = {
  asset: string; width: number; height: number
  cargo: {x:number;y:number;width:number;height:number}
  interior: {length:number;width:number;height:number}
  viewBox?: string
}

/** Artwork is only an immutable decoration within independently checked bounds. */
export function CargoElevation({plan,width,height=300,view,onSelect,selectedId,containerFrame=false,layout,compact=false,openDoor=false,compactDetails,reference}:{plan:BlockPlan;width:number;height?:number;view:Elevation;onSelect?:(id:string)=>void;selectedId?:string;compact?:boolean;containerFrame?:boolean;openDoor?:boolean;layout?:VisualCargoLayout;compactDetails?:CompactCargoDetails;reference?:CargoReference}){
  const artworkId=useId()
  const placements:readonly (SectionPlacement&{frontTexture?:string})[]=layout?.blocks.map(b=>({...b.source,x:b.x,z:b.y,length:b.length,height:b.height,frontTexture:b.frontTexture}))??plan.placements
  const transform=orthographicTransform(reference?.interior??layout?.container??{...blockContainer,length:visualLengthMm},reference?.cargo??{width,height},view)
  const minY=view==='side'?Math.min(0,...placements.filter(block=>block.height>blockContainer.height).map(block=>transform.project(block)?.y??0)):0
  const pallets=view==='side'&&!reference?placements.filter(block=>block.category==='PALLET'&&block.height===blockRegistry.PALLET.heightMm):[]
  // A seam belongs to the block whose door-facing edge touches the next one.
  // Paint it above both images: two independently antialiased halves can leave a bright hairline.
  const contacts=pallets.filter(block=>pallets.some(next=>next.x===block.x+block.length&&next.y===block.y&&next.z===block.z))
  const shadow=artworkId+'-pallet-contact'
  const rim=containerFrame?15:0
  const frame=transform.container
  const door = openDoor && containerFrame && view==='side'
  const hinge = frame.x-8
  const doorEdge = hinge-frame.height*.24
  const bounds = compact?compactArtworkBounds(frame):null
  const left = bounds?.left??Math.min(-rim,door?doorEdge-3:Infinity)
  const top = bounds?.top??minY-rim
  const right = bounds?.right??width+rim
  const bottom = bounds?.bottom??height+rim
  const bayClip=artworkId+'-reference-bay'
  const cargo=placements.map((block,index)=>{
      const box=transform.project(block);if(!box)return null
      const spec=blockRegistry[block.category]
      const texture=block.frontTexture??spec.renderAssetUrl
      const cartonArtwork=view==='side'&&block.category==='CARTON'?texture:null
      const palletArtwork=view==='side'&&block.category==='PALLET'&&block.height===spec.heightMm?texture:null
      // The immutable sack artwork is 210 × 1322 pixels. Fit its full height
      // uniformly and contain the side edges within the approved block width.
      const artworkWidth=box.height*210/1322
      const clipId=artworkId+'-'+index
      const details=compactDetails?.forBlock(block)
      const geometry=`${block.rowId}: X=${block.x}, Y=${block.y}, Z=${block.z}; ${block.length}×${block.width??'?'}×${block.height} mm`
      const measureY=box.y+box.height/2+9
      if(reference){
        const x=reference.cargo.x+box.x+frame.x
        const y=reference.cargo.y+box.y+frame.y
        const sourceHeight=spec.heightMm*transform.scale
        const ratio={SACK:210/1322,CARTON:281/1848,PALLET:1200/2600}[block.category]
        const artWidth=sourceHeight*ratio
        return <g key={block.id} data-truck-cargo={block.category} data-placement-geometry={geometry}>
          <title>{geometry}</title>
          <clipPath id={clipId}><rect x={x} y={y} width={box.width} height={box.height}/></clipPath>
          <image href={texture} x={x+(box.width-artWidth)/2} y={y+box.height-sourceHeight}
            width={artWidth} height={sourceHeight} clipPath={`url(#${clipId})`}/>
        </g>
      }
      return <g key={block.id} data-cargo-placement={block.id} data-placement-geometry={geometry} role={onSelect?'button':undefined} tabIndex={onSelect?0:undefined} aria-label={`${block.rowId} ${block.category} ${block.length} mm`} data-compact-cargo={Boolean(details)||undefined} data-invoice-cargo-row={details?.rowId} onClick={event=>{
        if(details?.rowId){event.stopPropagation();compactDetails?.onSelect(details.rowId)}
        else onSelect?.(block.id)
      }} onKeyDown={event=>{if(onSelect&&(event.key==='Enter'||event.key===' ')){event.preventDefault();event.stopPropagation();onSelect?.(block.id)}}}>
        <title>{details?.label??geometry}</title>
        {cartonArtwork?<CartonArtwork url={cartonArtwork} box={box}/>:palletArtwork?<image href={palletArtwork} {...box}/>:<rect {...box} fill={view==='top'?'#bcd9ce':block.category==='PALLET'?'#aabecb':'#8d969a'}/>}
        {view==='side'&&block.category==='SACK'&&texture&&<>
          <clipPath id={clipId}><rect {...box}/></clipPath>
          <image href={texture} x={box.x+(box.width-artworkWidth)/2} y={box.y} width={artworkWidth} height={box.height} clipPath={`url(#${clipId})`}/>
        </>}
        {!cartonArtwork&&!palletArtwork&&(selectedId===block.id||view==='top')&&<rect {...box} fill="none" stroke={selectedId===block.id?'#005a3b':'#638377'} strokeWidth={selectedId===block.id?2:0.5}/>}
        {details&&box.width>=24&&box.height>=45&&<g className="compact-cargo-measure" pointerEvents="none" aria-hidden="true">
          <path d={`M${box.x+3} ${measureY}h${box.width-6} m-5-4 5 4-5 4 M${box.x+8} ${measureY-4}l-5 4 5 4`} />
          <text x={Math.min(right-52,Math.max(left+52,box.x+box.width/2))} y={measureY-8} textAnchor="middle" direction="ltr">{details.volume}</text>
        </g>}
      </g>
    })
  return <svg width="100%" height={reference?undefined:bottom-top} viewBox={reference?(reference.viewBox??`0 0 ${reference.width} ${reference.height}`):`${left} ${top} ${right-left} ${bottom-top}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={reference?'نمای جانبی تراک':view==='side'?'نمای جانبی — درها سمت چپ':'نمای بالا — درها سمت چپ'}>
    {reference&&<>
      <image href={reference.asset} width={reference.width} height={reference.height} data-truck-approved-reference=""/>
      <clipPath id={bayClip}><rect {...reference.cargo}/></clipPath>
    </>}
    {contacts.length>0&&<defs>
      <linearGradient id={shadow+'-fade'}>
        <stop offset="0%" stopColor="white" stopOpacity="0"/>
        <stop offset="46%" stopColor="white"/>
        <stop offset="54%" stopColor="white"/>
        <stop offset="100%" stopColor="white" stopOpacity="0"/>
      </linearGradient>
      <mask id={shadow+'-mask'} maskContentUnits="objectBoundingBox">
        <rect width="1" height="1" fill={`url(#${shadow}-fade)`}/>
      </mask>
      <linearGradient id={shadow+'-materials'} x2="0" y2="1">
        {[[0,.58],[3.5,.65],[5,.43],[43,.49],[46,.82],[49,.84],[50,.71],[53.5,.64],[55,.43],[93,.49],[96,.82],[100,.85]].map(([at,opacity])=>
          <stop key={at} offset={`${at}%`} stopColor="#291b14" stopOpacity={opacity}/>)}
      </linearGradient>
    </defs>}
    {containerFrame&&<defs>
      <linearGradient id={artworkId+'-wall'} x2="0" y2="1"><stop stopColor="#b6d1ec"/><stop offset=".48" stopColor="#e5effb"/><stop offset="1" stopColor="#9fbcd9"/></linearGradient>
      <linearGradient id={artworkId+'-frame'} x2="0" y2="1"><stop stopColor="#183f68"/><stop offset=".18" stopColor="#659dcb"/><stop offset=".5" stopColor="#285d90"/><stop offset=".82" stopColor="#4d91c6"/><stop offset="1" stopColor="#1b4772"/></linearGradient>
      <linearGradient id={artworkId+'-post'}><stop stopColor="#143f68"/><stop offset=".22" stopColor="#77b0db"/><stop offset=".43" stopColor="#3d83bd"/><stop offset="1" stopColor="#183f68"/></linearGradient>
    </defs>}
    {!reference&&<rect {...frame} fill={containerFrame?`url(#${artworkId}-wall)`:'#f2f8f8'} stroke="#4b7783"/>}
    {containerFrame&&Array.from({length:41},(_,i)=><line key={i} x1={frame.x+frame.width*i/40} x2={frame.x+frame.width*i/40} y1={frame.y} y2={frame.y+frame.height} stroke="#aac3dc" opacity=".42"/>)}
    {reference?<g clipPath={`url(#${bayClip})`}>{cargo}</g>:cargo}
    {contacts.map(block=>{
      const box=transform.project(block);if(!box)return null
      const band=Math.min(2.75,box.width*.09)
      return <rect key={block.id} data-pallet-contact="" x={box.x-band/2} y={box.y} width={band} height={box.height}
        fill={`url(#${shadow}-materials)`} mask={`url(#${shadow}-mask)`} pointerEvents="none" aria-hidden="true"/>
    })}
    {containerFrame&&<g aria-hidden="true" data-compact-container-frame="">
      {[frame.y-10,frame.y+frame.height].map((y,i)=><g key={y}>
        <rect x={frame.x-9} y={y} width={frame.width+18} height={i?12:10} rx="1" fill={`url(#${artworkId}-frame)`} stroke="#1b436b"/>
        <path d={`M${frame.x} ${y+2}h${frame.width} M${frame.x} ${y+(i?9:7)}h${frame.width}`} stroke="#92c4e8" strokeOpacity=".78" fill="none"/>
        {Array.from({length:20},(_,index)=><rect key={index} x={frame.x+(index+.5)*frame.width/20} y={y+(i?6:4)} width="2.5" height="1.5" rx=".5" fill={i?'#142d49':'#d2e9f9'} opacity=".85"/>)}
      </g>)}
      {[frame.x-9,frame.x+frame.width].map(x=><g key={x}>
        <rect x={x} y={frame.y-8} width="9" height={frame.height+18} fill={`url(#${artworkId}-post)`} stroke="#1b436b"/>
        <line x1={x+2} x2={x+2} y1={frame.y} y2={frame.y+frame.height} stroke="#a1cdee" opacity=".65"/>
        {[frame.y-11,frame.y+frame.height-2].map(y=><g key={y}>
          <rect x={x-1} y={y} width="11" height="14" rx="2" fill={`url(#${artworkId}-post)`} stroke="#98c7ed"/>
          <rect x={x+2.6} y={y+3.4} width="3.9" height="7" rx="1.6" fill="#102942" stroke="#77abc9" strokeWidth=".6"/>
        </g>)}
      </g>)}
    </g>}
    {door&&<g data-container-door="left" aria-hidden="true" pointerEvents="none">
      <g transform={`translate(${hinge} ${frame.y}) scale(${frame.height/100})`}>
        <path d="M0 3L-24 10V91L0 97Z" fill={`url(#${artworkId}-post)`} stroke="#173c66" strokeWidth="1.2"/>
        <path d="M-2 7L-21 13V88L-2 93Z" fill="#4e88b8" stroke="#a0cae8" strokeWidth=".9"/>
        <path d="M-6 9V92 M-11 10V90 M-16 12V89" stroke="#32709f" strokeWidth="1.5"/>
        <path d="M-19 14V87 M-19 61H-13" fill="none" stroke="#c2d8eb" strokeWidth="1.5"/>
        <path d="M-24 10V91" stroke="#183c64" strokeWidth="1.35"/>
        {[14,50,86].map(y=><rect key={y} x="-1.8" y={y} width="4.5" height="2.5" rx=".5" fill="#a9c7df" stroke="#2f5376" strokeWidth=".55"/>)}
      </g>
    </g>}
  </svg>
}
export const CompactCargoElevation=memo(function CompactCargoElevation({plan,language,capacity,invoiceId,onCargoSelect}:{plan:BlockPlan;language:string;capacity:number;invoiceId?:string;onCargoSelect?:(rowId:string)=>void}){
  const layout=useMemo(()=>createVisualCargoLayout(plan.placements),[plan.placements])
  const placements=useMemo(()=>new Map(plan.placements.map(block=>[block.id,block])),[plan.placements])
  const rows=useMemo(()=>new Map(plan.rows.map(row=>[row.id,row])),[plan.rows])
  const format=new Intl.NumberFormat(language,{maximumFractionDigits:2})
  const details: CompactCargoDetails|undefined=onCargoSelect && {
    onSelect:onCargoSelect,
    forBlock:block=>{
      const row=rows.get(block.rowId)
      const placement=placements.get(block.id)
      if(!row||!placement||row.allocatedLengthMm<=0)return undefined
      const volume=row.allocatedPlanningCBM*placement.length/row.allocatedLengthMm
      const percent=capacity>0?format.format(100*volume/capacity):'—'
      const shownVolume=format.format(volume)+' CBM'
      const packaging=language==='fa'?{CARTON:'کارتن',SACK:'گونی',PALLET:'پالت'}[block.category]:block.category
      return {rowId:row.invoiceId===invoiceId?row.invoiceRowId:undefined,volume:shownVolume,
        label:language==='fa'?`${packaging} · ${shownVolume} تخصیص نمایشی · ${percent}٪ ظرفیت`:`${packaging} · ${shownVolume} allocated · ${percent}% of capacity`}
    }
  }
  return <CargoElevation plan={plan} layout={layout} {...compactContainerViewport} view="side" containerFrame compact openDoor compactDetails={details}/>
})

export function CargoOrthographic({plan,directOnly=false}:{plan:BlockPlan;directOnly?:boolean}){
  const host=useRef<HTMLDivElement>(null),[width,setWidth]=useState(600),[view,setView]=useState<'side'|'oblique'>('side'),[selectedId,setSelected]=useState<string>()
  const layout=useMemo(()=>createVisualCargoLayout(plan.placements),[plan.placements])
  useEffect(()=>{const node=host.current;if(!node)return;const observer=new ResizeObserver(entries=>{const value=entries[0]?.contentRect.width;if(value>0)setWidth(value)});observer.observe(node);return()=>observer.disconnect()},[])
  const selected=plan.placements.find(block=>block.id===selectedId)
  const requested=plan.rows.reduce((sum,row)=>sum+row.commercialCBM,0)
  const allocated=visualCapacityCbm*(visualLengthMm-plan.remainingLengthMm)/visualLengthMm
  return <div ref={host} className="cargo-orthographic" dir="rtl">
    {!directOnly&&<div role="group" aria-label="زاویهٔ نمایش 40HQ"><button type="button" aria-pressed={view==='side'} onClick={()=>setView('side')}>نمای مستقیم</button> <button type="button" aria-pressed={view==='oblique'} onClick={()=>setView('oblique')}>نمای زاویه‌دار</button></div>}
    <p role="status">CBM درخواستی: {requested.toFixed(2)}؛ CBM تخصیص نمایشی: {allocated.toFixed(2)}؛ CBM تخصیص‌نیافته: {Math.max(0,requested-allocated).toFixed(2)}</p>
    {requested>visualCapacityCbm&&<p>حجم درخواستی از ظرفیت نمایشی ۶۸ متر مکعب بیشتر است.</p>}
    <p>{directOnly?'درِ بارگیری سمت چپ است. اندازه‌های بار در جدول تخصیص آمده‌اند.':'درها سمت چپ‌اند. عمق و تکرار بصری در نمای زاویه‌دار صرفاً نمایشی است؛ برای اندازه‌ها به جدول تخصیص رجوع کنید.'}</p>
    {layout.rejected.length>0&&<p role="alert">بخشی از بار به دلیل مختصات نامعتبر در پیش‌نمایش نشان داده نشد.</p>}
    {!directOnly&&view==='oblique'?<CargoOblique layout={layout} cartonArtwork={CartonArtwork}/>:<CargoElevation plan={plan} layout={layout} width={width} view="side" containerFrame openDoor={directOnly} onSelect={setSelected} selectedId={selectedId}/>}
    <p>طول بارچینی: <b dir="ltr">{(visualLengthMm-plan.remainingLengthMm)/10} cm</b>؛ فضای خالی کنار در: <b dir="ltr">{plan.remainingLengthMm/10} cm</b></p>
    <p>تعداد بلوک‌ها — کارتن: {plan.placements.filter(block=>block.category==='CARTON').length}؛ گونی: {plan.placements.filter(block=>block.category==='SACK').length}؛ پالت: {plan.placements.filter(block=>block.category==='PALLET').length}</p>
    {selected&&<p role="status">ردیف {selected.rowId} — {selected.category} — <span dir="ltr">X {selected.x}, Y {selected.y}, Z {selected.z}; {selected.length} × {selected.width??'?'} × {selected.height} mm</span></p>}
    {plan.placements.some(block=>block.category==='PALLET'&&block.height!==blockRegistry.PALLET.heightMm)&&<p>پالت با این ارتفاع فعلاً فقط به‌صورت هندسی نمایش داده می‌شود.</p>}
    <div style={{overflowX:'auto'}}><table><caption>CBM تجاری، تخصیص نمایشی و حجم فیزیکی مستقل‌اند</caption><thead><tr>{['ردیف','CBM تجاری','طول هدف mm','طول تخصیص mm','اختلاف CBM تخصیص','ماندهٔ تجمعی mm','CBM فیزیکی'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{plan.rows.map(row=><tr key={row.id}><td>{row.invoiceRowId}</td><td>{row.commercialCBM}</td><td>{row.targetLengthMm.toFixed(2)}</td><td>{row.allocatedLengthMm}</td><td>{row.deviationCBM.toFixed(3)}</td><td>{row.cumulativeResidualMm.toFixed(2)}</td><td>{row.physicalBoundingCBM??'نامشخص'}</td></tr>)}</tbody></table></div>
    {!!plan.unplaced.length&&<p role="alert">بخش‌های جا‌نشده: {plan.unplaced.map(b=>`${b.rowId}: ${b.reason}`).join('؛ ')}</p>}
  </div>
}
