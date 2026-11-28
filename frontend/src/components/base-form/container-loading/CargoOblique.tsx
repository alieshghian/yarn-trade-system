import {useId,type ComponentType,type ReactNode} from 'react'
import {blockContainer,blockRegistry} from './blockRegistry.ts'
import type {VisualBlock,VisualCargoLayout,VisualLane,VisualPoint} from './visualCargoLayout.ts'

type Point=[x:number,y:number,z:number]
type Pixel=[number,number]
type Box={x:number;y:number;width:number;height:number}
const {width:W,height:H,length:L}=blockContainer
const blueReference=new URL('./assets/v1/assets/40HQ_BLUE_SHELL_REFERENCE.png',import.meta.url).href
// A fixed pinhole projection: door-side front corner is nearest the camera.
// Coefficients are display calibration only; all scene coordinates are in mm.
function homogeneous([x,y,z]:Point){
  const u=(L-x)/L,v=y/W
  return [225+1258.35*u-168.36*v,386+110*u+35.26*v-326*z/H,1+.55*u+.18*v]
}
function project(p:Point):Pixel{const [x,y,w]=homogeneous(p);return [x/w,y/w]}
const scenePoint=([x,y,z]:VisualPoint):Point=>[x,z,y]
const points=(corners:Point[])=>corners.map(p=>project(p).join(',')).join(' ')
const plane=(a:Point,b:Point,c:Point,d:Point)=>points([a,b,c,d])
function artTransform(x:number,y:number,z:number,side=false,step?:[number,number]){
  const [a,b,d]=homogeneous([x,y,z])
  const [p,q,r]=homogeneous(step?[x+step[0],y+step[1],z]:side?[x,y-10,z]:[x-10,y,z])
  const [,s]=homogeneous([x,y,z-10])
  return `matrix3d(${[(p-a)/d,(q-b)/d,0,(r-d)/d,0,(s-b)/d,0,0,0,0,1,0,a/d,b/d,0,1].join(',')})`
}
function Surface({transform,width,height,children}:{transform:string;width:number;height:number;children:ReactNode}){
  return <foreignObject x="0" y="0" width="1000" height="430" pointerEvents="none">
    <div style={{position:'absolute',left:0,top:0,width,height,transformOrigin:'0 0',transform}}>
      <svg width={width} height={height} style={{display:'block',overflow:'hidden'}}>{children}</svg>
    </div>
  </foreignObject>
}
/** Map four reference pixels to one already projected shell face. */
function referenceTransform(source:Pixel[],target:Pixel[]){
  const rows=source.flatMap(([x,y],i)=>{
    const [u,v]=target[i]
    return [[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]]
  })
  for(let k=0;k<8;k++){
    let pivot=k
    for(let i=k+1;i<8;i++)if(Math.abs(rows[i][k])>Math.abs(rows[pivot][k]))pivot=i
    const row=rows[pivot]
    rows[pivot]=rows[k]
    const scale=row[k]
    rows[k]=row.map(value=>value/scale)
    for(let i=0;i<8;i++)if(i!==k){
      const factor=rows[i][k]
      rows[i]=rows[i].map((value,j)=>value-factor*rows[k][j])
    }
  }
  const [a,b,c,d,e,f,g,h]=rows.map(row=>row[8])
  return `matrix3d(${[a,d,0,g,b,e,0,h,0,0,1,0,c,f,0,1].join(',')})`
}
function ShellPhoto({clip,source,face,opacity=1,showThrough=false}:{clip:string;source:Pixel[];face:Point[];opacity?:number;showThrough?:boolean}){
  const target=face.map(project)
  return <g clipPath={`url(#${clip})`} data-door-glass={showThrough?'cargo-visible':undefined}>
    <clipPath id={clip}><polygon points={target.map(p=>p.join(',')).join(' ')}/></clipPath>
    <Surface transform={referenceTransform(source,target)} width={1447} height={1087}>
      <image href={blueReference} width={1447} height={1087} opacity={showThrough?.33:opacity}/>
      {showThrough&&<>
        {/* Keep the photographed rods, brackets, jambs and edge rails in front of the glass. */}
        <defs><clipPath id={clip+'-hardware'}>
          <polygon points="54,257 86,256 86,847 54,847"/>
          <polygon points="295,201 322,204 322,895 295,895"/>
          <polygon points="55,251 320,193 320,245 55,299"/>
          <polygon points="55,810 321,856 321,900 55,859"/>
          {[[130,251,16,589],[161,242,17,608],[200,228,18,633],[79,672,48,40],[119,682,68,41],[175,692,60,41]].map(([x,y,width,height])=><rect key={`${x}:${y}`} {...{x,y,width,height}}/>)}
        </clipPath></defs>
        <image href={blueReference} width={1447} height={1087} opacity={opacity} clipPath={`url(#${clip}-hardware)`}/>
      </>}
    </Surface>
  </g>
}
function LabelFreeStack({url,width,height,sourceHeight,strips}:{url:string;width:number;height:number;sourceHeight:number;strips:[start:number,length:number][]}){
  const total=strips.reduce((sum,[,length])=>sum+length,0)
  let offset=0
  const imageWidth=sourceHeight===2600?1200:sourceHeight===1322?210:281
  return <>{strips.map(([start,length])=>{
    const x=width*offset/total
    offset+=length
    return <svg key={start} x={x} width={width*length/total} height={height} viewBox={`${start} 0 ${length} ${sourceHeight}`} preserveAspectRatio="none" overflow="hidden">
      <image href={url} width={imageWidth} height={sourceHeight}/>
    </svg>
  })}</>
}
function Beam({from,to,width=6}:{from:Point;to:Point;width?:number}){
  const [x1,y1]=project(from),[x2,y2]=project(to)
  return <g><line {...{x1,y1,x2,y2}} stroke="#143f68" strokeWidth={width+2}/>
    <line {...{x1,y1,x2,y2}} stroke="#347fc0" strokeWidth={width}/>
    <line x1={x1} x2={x2} y1={y1-1.4} y2={y2-1.4} stroke="#a5d4f8" strokeWidth="1"/></g>
}
function CargoVolume({block:b,lane,shadow,cartonArtwork:CartonArtwork}:{block:VisualBlock;lane:VisualLane;shadow:string;cartonArtwork:ComponentType<{url:string;box:Box}>}){
  const [left,y,top]=scenePoint(lane.front[0])
  const bottom=b.y
  const topFace=points(lane.top.map(scenePoint))
  const box={x:0,y:0,width:b.length/10,height:b.height/10}
  const spec=blockRegistry[b.category]
  const plank=b.category==='PALLET'
  const sack=b.category==='SACK'
  const approvedPallet=plank&&b.height===spec.heightMm
  const endWidth=(lane.zEnd-lane.zStart)/10
  const frontInset=(b.x+b.length-left)/10
  const exposedEndWidth=(lane.end[0][2]-lane.end[1][2])/10
  const textureWidth=plank?box.height*1200/2600:box.height*210/1322
  return <g data-cargo-volume={b.category} data-lane={lane.index} data-placement={b.source.id} data-x={b.x} data-z={b.y} data-depth-start={lane.zStart} data-depth-end={lane.zEnd}>
    <polygon points={topFace} fill={b.topColor} stroke="#51463d" strokeOpacity=".32" strokeWidth=".55"/>
    {b.endVisible&&<Surface transform={artTransform(...scenePoint(lane.end[0]),true)} width={exposedEndWidth} height={box.height}>
      <rect width={exposedEndWidth} height={box.height} fill={sack?'#222d35':plank?'#483322':'#55341e'}/>
      <g data-end-tile={b.category} data-visual-depth-mm={lane.zEnd-lane.zStart}>
        {b.category==='CARTON'?<LabelFreeStack url={b.sideTexture} width={endWidth} height={box.height} sourceHeight={1848} strips={[[6,94]]}/>:
          approvedPallet?<LabelFreeStack url={b.sideTexture} width={endWidth} height={box.height} sourceHeight={2600} strips={[[0,490],[725,475]]}/>:
          sack?<image href={b.sideTexture} width={endWidth} height={box.height} preserveAspectRatio="none" transform={`translate(${endWidth} 0) scale(-1 1)`}/>:
          <rect width={endWidth} height={box.height} fill="#aabecb"/>}
        <rect width={exposedEndWidth} height={box.height} fill={`url(#${shadow}-${sack?'fabric':'end'})`}/>
        {lane.depthContact&&<rect width={plank?4.5:1.8} height={box.height} fill={`url(#${shadow}-depth)`}/>}
      </g>
    </Surface>}
    {lane.corner.map(([a,end,endFloor,base],index)=>{
      const [x,y,z]=scenePoint(a),[ex,ey]=scenePoint(end)
      const span=Math.hypot(ex-x,ey-y)/10
      return <g key={index} data-rounded-sack-corner="">
        <polygon points={points([a,end,endFloor,base].map(scenePoint))} fill="#778089"/>
        <Surface transform={artTransform(x,y,z,false,[(ex-x)/span,(ey-y)/span])} width={span+.08} height={box.height}>
          <LabelFreeStack url={b.sideTexture} width={span+.08} height={box.height} sourceHeight={1322} strips={[[17+index*2.5,3]]}/>
          <rect width={span+.08} height={box.height} fill="#172127" opacity={.10-index*.025}/>
        </Surface>
      </g>
    })}
    <Surface transform={artTransform(left,y,top)} width={box.width-frontInset} height={box.height}>
      {b.category==='CARTON'?<CartonArtwork url={b.frontTexture} box={box}/>:approvedPallet?<image href={b.frontTexture} {...box}/>:sack?<image href={b.frontTexture} x={(box.width-textureWidth)/2-frontInset} y="0" width={textureWidth} height={box.height}/>:<rect {...box} fill="#aabecb"/>}
    </Surface>
    {approvedPallet&&b.palletContact&&<polygon points={plane([left,y,bottom],[left-22,y,bottom],[left-22,y,top],[left,y,top])} fill={`url(#${shadow})`}/>}
  </g>
}

export function CargoOblique({layout,cartonArtwork}:{layout:VisualCargoLayout;cartonArtwork:ComponentType<{url:string;box:Box}>}){
  const id=useId()
  const roof=plane([L,0,H],[0,0,H],[0,W,H],[L,W,H])
  const floor=plane([L,0,0],[0,0,0],[0,W,0],[L,W,0])
  const rear=plane([0,0,0],[0,W,0],[0,W,H],[0,0,H])
  const back=plane([L,W,0],[0,W,0],[0,W,H],[L,W,H])
  const doorFace:Point[]=[[L,W,H],[L,0,H],[L,0,0],[L,W,0]]
  const glassFace:Point[]=[[L,0,H],[0,0,H],[0,0,0],[L,0,0]]
  return <svg viewBox="0 0 1000 430" width="100%" style={{display:'block',maxHeight:500}} role="img" aria-label="نمای زاویه‌دار ثابت 40HQ">
    <defs>
      <linearGradient id={id+'-sky'} x2="0" y2="1"><stop stopColor="#edf5ff"/><stop offset="1" stopColor="#cfdef0"/></linearGradient>
      <linearGradient id={id+'-steel'} x2="0" y2="1"><stop stopColor="#b7d7f3"/><stop offset="1" stopColor="#335f88"/></linearGradient>
      <linearGradient id={id+'-joint'} x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#462813"/><stop offset=".2" stopColor="#4e4039" stopOpacity=".58"/><stop offset=".47" stopColor="#382117"/><stop offset=".72" stopColor="#4e4039" stopOpacity=".58"/><stop offset="1" stopColor="#382117"/></linearGradient>
      <linearGradient id={id+'-joint-depth'}><stop stopColor="#20170f" stopOpacity=".86"/><stop offset="1" stopColor="#20170f" stopOpacity="0"/></linearGradient>
      <linearGradient id={id+'-joint-fabric'}><stop stopColor="#172127" stopOpacity=".34"/><stop offset=".2" stopColor="#172127" stopOpacity=".19"/><stop offset=".77" stopColor="#172127" stopOpacity=".19"/><stop offset="1" stopColor="#172127" stopOpacity=".06"/></linearGradient>
      <linearGradient id={id+'-joint-end'}><stop stopColor="#171e2b" stopOpacity=".23"/><stop offset="1" stopColor="#171e2b" stopOpacity=".1"/></linearGradient>
    </defs>
    <rect width="1000" height="430" rx="10" fill={`url(#${id}-sky)`}/>
    <polygon points={points([[L,-105,-65],[0,-85,-60],[0,W+210,-55],[L,W+210,-55]])} fill="#1c4367" opacity=".16"/>
    <polygon points={back} fill={`url(#${id}-steel)`}/>
    <polygon points={rear} fill="#648caf"/>
    {Array.from({length:45},(_,i)=>{const x=L*i/44;return <Beam key={i} from={[x,W,0]} to={[x,W,H]} width={1.4}/>})}
    <polygon points={floor} fill="#6d94b7"/>
    <polygon points={roof} fill="#638fba" opacity=".72"/>
    {Array.from({length:38},(_,i)=>{const x=L*i/37;return <g key={i}><Beam from={[x,0,0]} to={[x,W,0]} width={1.1}/><Beam from={[x,0,H]} to={[x,W,H]} width={1.2}/></g>})}
    <ShellPhoto clip={id+'-side-photo'} source={[[326,224],[1380,352],[1380,773],[326,873]]} face={glassFace}/>
    {layout.blocks.map(block=><g key={block.source.id}>
      {block.endVisible&&block.internalGaps.map(({zStart,zEnd})=>{
        const x=block.x+block.length,y=block.y,top=y+block.height
        return <polygon key={zStart} data-pallet-centre-gap="" points={plane([x,zStart,y],[x,zEnd,y],[x,zEnd,top],[x,zStart,top])} fill="#20170f" opacity=".8"/>
      })}
      {[...block.lanes].reverse().map(lane=><CargoVolume key={lane.index} block={block} lane={lane} shadow={id+'-joint'} cartonArtwork={cartonArtwork}/>)}
    </g>)}
    <polygon points={points(doorFace)} fill="#3179b9" fillOpacity=".22" stroke="#1c5081" strokeWidth="1.5"/>
    <ShellPhoto clip={id+'-door-photo'} source={[[65,270],[307,215],[307,884],[65,839]]} face={doorFace} opacity={.95} showThrough={layout.touchesLoadingEnd}/>
    <polygon points={points(glassFace)} fill="#a8d7ff" fillOpacity=".045"/>
    {Array.from({length:8},(_,i)=>{const x=L*(i+1)/9;return <polyline key={i} points={points([[x,0,12],[x,0,H-12]])} stroke="#d7efff" strokeOpacity=".27" strokeWidth=".85" fill="none"/>})}
    {[[0,0],[L,0],[L,W]].map(([x,y])=><Beam key={`${x}:${y}`} from={[x,y,0]} to={[x,y,H]}/>)}
    {[0,H].flatMap(z=>[<Beam key={`front${z}`} from={[L,0,z]} to={[0,0,z]} width={8}/>,<Beam key={`door${z}`} from={[L,0,z]} to={[L,W,z]}/>])}
    {[0,L].flatMap(x=>[0,H].map(z=>{const [cx,cy]=project([x,0,z]);return <g key={`${x}:${z}`}><rect x={cx-6} y={cy-7} width="12" height="14" rx="2" fill="#286da8" stroke="#95c9f3"/><ellipse {...{cx,cy}} rx="2.1" ry="3.6" fill="#123450"/></g>}))}
  </svg>
}
