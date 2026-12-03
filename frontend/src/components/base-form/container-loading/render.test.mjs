import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {placeVirtualSections} from './engine.ts'
import {blockContainer,blockRegistry,visualLengthMm} from './blockRegistry.ts'
import {planCargoBlocks} from './blockPlanner.ts'
const server=await createServer({root:fileURLToPath(new URL('../../../..',import.meta.url)),configFile:false,plugins:[react()],logLevel:'error',server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true,include:[]}})
after(()=>server.close())
const {CargoElevation}=await server.ssrLoadModule('/src/components/base-form/container-loading/CargoOrthographic.tsx')
const {InvoiceBlockPreview}=await server.ssrLoadModule('/src/components/base-form/container-loading/InvoiceBlockPreview.tsx')
const {ContainerLoadPreview}=await server.ssrLoadModule('/src/components/base-form/ContainerLoadPreview.tsx')
const {LaboratoryEntryGrid}=await server.ssrLoadModule('/src/components/base-form/LaboratoryEntryGrid.tsx')
test('the decorative door extends the viewport but preserves every placement and cargo asset',()=>{
  const plan=planCargoBlocks({rows:['CARTON','SACK','PALLET'].map((category,index)=>({id:String(index),invoiceRowId:String(index),supplier:'Demo',product:'Yarn',category,commercialCBM:16+index})),verifiedCargoWidthMm:null})
  const before=JSON.stringify(plan)
  const render=(compact,openDoor)=>renderToStaticMarkup(React.createElement(CargoElevation,{plan,width:1000,view:'side',containerFrame:true,compact,openDoor}))
  const original=render(false,false),direct=render(false,true),mini=render(true,true)
  const details=html=>[...html.matchAll(/data-cargo-placement="([^"]+)"[^>]*><title>([^<]+)<\/title>/g)].map(match=>match.slice(1))
  assert.ok(details(original).length>0)
  assert.deepEqual(details(direct),details(original))
  assert.deepEqual(details(mini),details(original))
  const artwork=html=>[...html.matchAll(/href="([^"]+)"/g)].map(match=>match[1])
  assert.deepEqual(artwork(direct),artwork(original))
  assert.deepEqual(artwork(mini),artwork(original))
  for(const svg of [direct,mini])assert.match(svg,/data-container-door="left" aria-hidden="true" pointer-events="none"/)
  assert.equal(JSON.stringify(plan),before)
})
for(const count of [1,5,30])test(`${count} blocks reuse identical approved artwork with preserved aspect and no separator filters`,()=>{
  const sections=Array.from({length:count},(_,i)=>({id:String(i),rowId:'row',registryId:blockRegistry.SACK.id,category:'SACK',length:400,width:2200,height:2600}))
  const plan={placements:placeVirtualSections(blockContainer,sections).placements}
  const html=renderToStaticMarkup(React.createElement(CargoElevation,{plan,width:1000,view:'side'}))
  assert.equal((html.match(/<image /g)??[]).length,count);assert.equal((html.match(/clip-path="url\(/g)??[]).length,count)
  const hrefs=[...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(hrefs).size,1);assert.ok(hrefs[0].includes('SACK_APPROVED_SINGLE_13_LAYERS.png'))
  assert.doesNotMatch(html,/<filter|stroke="white"|preserveAspectRatio="none"|slice/)
})
test('only the approved pallet and carton artwork are rendered as cargo',()=>{
  const placements=placeVirtualSections(blockContainer,['PALLET','CARTON'].map((category,i)=>({id:String(i),rowId:String(i),registryId:blockRegistry[category].id,category,length:blockRegistry[category].nominalLengthMm,width:2200,height:blockRegistry[category].heightMm}))).placements
  const html=renderToStaticMarkup(React.createElement(CargoElevation,{plan:{placements},width:800,view:'side'}))
  assert.match(html,/PALLET_YARN_DOUBLE_BLOCK_260CM.png/)
  assert.doesNotMatch(html,/PALLET_APPROVED|CANDIDATE|CARTON_BLOCK_9_APPROVED|CARTON_APPROVED_SINGLE/)
  assert.match(html,/CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png/)
})
test('adjacent pallets render the immutable double asset at 2600 mm only',()=>{
  const image='PALLET_YARN_DOUBLE_BLOCK_260CM.png'
  const heights=[1050,1300,1350]
  const cases=heights.map(single=>{
    const plan=planCargoBlocks({rows:[{id:'pallets',invoiceRowId:'1',product:'Demo',supplier:'Demo',category:'PALLET',commercialCBM:20.4}],verifiedCargoWidthMm:null,palletSingleHeightMm:single})
    const side=renderToStaticMarkup(React.createElement(CargoElevation,{plan,width:1200,height:270,view:'side'}))
    const top=renderToStaticMarkup(React.createElement(CargoElevation,{plan,width:1200,height:270,view:'top'}))
    assert.equal((side.match(/<g /g)??[]).length,3)
    assert.equal((top.match(/<g /g)??[]).length,3)
    assert.doesNotMatch(top,/<image /)
    assert.equal((side.match(/<image /g)??[]).length,single===1300?3:0)
    if(single===1300)assert.equal((side.match(/PALLET_YARN_DOUBLE_BLOCK_260CM.png/g)??[]).length,3)
    return side.replace(/href="[^"]*PALLET_YARN_DOUBLE_BLOCK_260CM\.png"/g,`href="${image}"`)
  })
  const output=process.env.PALLET_SCREENSHOT_DIR
  if(output){
    writeFileSync(join(output,image),readFileSync(new URL('./assets/v1/assets/'+image,import.meta.url)))
    const panel=(side,index)=>`<section><strong>${heights[index]} → ${2*heights[index]} mm</strong><p>${index===1?'Approved artwork':'Geometry only · single-pallet PNG missing'}</p><div class="clip"><div class="side">${side}</div></div></section>`
    const html=body=>`<!doctype html><meta charset="utf-8"><style>body{margin:12px;font:15px sans-serif;display:flex;gap:12px}.clip{width:362px;overflow:hidden}.side{width:1200px;margin-left:-838px}p{margin:5px 0 12px}</style>${body}`
    writeFileSync(join(output,'pallet-comparison.html'),html(cases.map(panel).join('')))
    for(const [index,side] of cases.entries())writeFileSync(join(output,`pallet-${heights[index]}.html`),html(panel(side,index)))
  }
})

const approvedCarton = readFileSync(new URL('./assets/v1/assets/CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png',import.meta.url))
for(const count of [3,10])test(`only shared pallet edges receive contact shadows for ${count} blocks`,()=>{
  const requested=count===10?68:20.4
  const plan=planCargoBlocks({rows:[{id:'pallets',invoiceRowId:'1',product:'Demo',supplier:'Demo',category:'PALLET',commercialCBM:requested}],verifiedCargoWidthMm:null})
  const before=JSON.stringify(plan)
  assert.deepEqual(plan.placements.map(block=>[block.x,block.z,block.length,block.height]),Array.from({length:count},(_,i)=>[1200*i,0,1200,2600]))
  assert.equal(visualLengthMm-plan.remainingLengthMm,count*1200)
  assert.equal(plan.rows[0].commercialCBM,requested)
  assert.ok(Math.abs(plan.rows[0].allocatedPlanningCBM-requested)<1e-9)
  const render=(view,source=plan)=>renderToStaticMarkup(React.createElement(CargoElevation,{plan:source,width:1400,height:330,view}))
  const side=render('side')
  assert.equal((side.match(/data-pallet-contact=/g)??[]).length,count-1)
  assert.equal((side.match(/PALLET_YARN_DOUBLE_BLOCK_260CM\.png/g)??[]).length,count)
  assert.equal((side.match(/data-pallet-contact=""[^>]*width="2\.75"/g)??[]).length,count-1)
  assert.doesNotMatch(render('top'),/data-pallet-contact=/)
  const [first,second]=plan.placements
  assert.doesNotMatch(render('side',{...plan,placements:[first,{...second,x:second.x+1}]}),/data-pallet-contact=/)
  assert.equal(JSON.stringify(plan),before)

  const output=process.env.PALLET_CONTACT_SCREENSHOT_DIR
  if(output){
    const image='PALLET_YARN_DOUBLE_BLOCK_260CM.png'
    writeFileSync(join(output,image),readFileSync(new URL('./assets/v1/assets/'+image,import.meta.url)))
    const svg=side.replace(/href="[^"]*PALLET_YARN_DOUBLE_BLOCK_260CM\.png"/g,`href="${image}"`)
    writeFileSync(join(output,`pallet-contact-${count}.html`),`<!doctype html><meta charset="utf-8"><style>body{margin:16px;font:16px sans-serif}main{width:1400px}</style><main><strong>40HQ — ${count} pallet blocks · ${count*1200} mm · ${requested.toFixed(2)} CBM · 100%</strong>${svg}</main>`)
  }
})

for(const count of [3,30])test(`planner renders ${count} adjacent standard cartons with only the approved artwork`,()=>{
  const plan=planCargoBlocks({rows:[{id:'cartons',invoiceRowId:'1',product:'Demo',supplier:'Demo',category:'CARTON',commercialCBM:68*count/30}],verifiedCargoWidthMm:2200})
  assert.equal(createHash('sha256').update(approvedCarton).digest('hex'),blockRegistry.CARTON.sha256)
  assert.equal(plan.status,'advisory')
  assert.equal(plan.placements.length,count)
  assert.equal(plan.remainingLengthMm,visualLengthMm-400*count)
  for(const [index,block] of plan.placements.entries()){
    assert.deepEqual([block.x,block.z,block.length,block.height],[index*400,0,400,2610])
    assert.ok(block.x+block.length<=blockContainer.length && block.y+block.width<=blockContainer.width && block.z+block.height<=blockContainer.height)
  }
  const html=renderToStaticMarkup(React.createElement(CargoElevation,{plan,width:1440,height:330,view:'side'}))
  assert.equal((html.match(/<g /g)??[]).length,count)
  const hrefs=[...html.matchAll(/href="([^"]+)"/g)].map(match=>match[1])
  assert.equal(hrefs.length,count*3)
  assert.equal(new Set(hrefs).size,1)
  assert.ok(hrefs[0].endsWith('CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png'))
  assert.doesNotMatch(html,/تصویر در انتظار تأیید|<filter|stroke="white"/)
  if(process.env.CARTON_SCREENSHOT_DIR){
    const image='CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png'
    writeFileSync(join(process.env.CARTON_SCREENSHOT_DIR,image),approvedCarton)
    const card=html.replaceAll(hrefs[0],image)
    for(const zoom of [1,2])writeFileSync(join(process.env.CARTON_SCREENSHOT_DIR,`cartons-${count}-${zoom}x.html`),
      `<!doctype html><meta charset="utf-8"><style>body{margin:12px;font:16px sans-serif}</style><main style="width:1440px;zoom:${zoom};${count===3?'margin-left:-1200px':''}"><div style="${count===3?'margin-left:1200px':''}">40HQ • ${count} × 400 mm • ${zoom*100}%</div>${card}</main>`)
  }
})
test('actual invoice preview reports missing entered CBM rather than inventing it from package count',()=>{
  const html=renderToStaticMarkup(React.createElement(InvoiceBlockPreview,{rows:[{id:'a',packaging:'گونی',containerNumber:'C1',packageCount:500}],containerNumber:'C1',supplier:'Demo'}));assert.match(html,/entered commercial CBM is missing/);assert.match(html,/1200 cm/)
})
test('the read-only demo grid displays entered CBM without changing invoice amounts or source rows',()=>{
  const row={id:'a',packaging:'گونی',cbm:2.5,netWeight:300,unitPriceCNY:20,packageCount:999}
  const demo={invoiceSummary:true,rows:[row],editors:{packaging:{type:'select',options:['گونی']},unitPriceCNY:{type:'number'}}},before=JSON.stringify(demo)
  const columns=['packaging','cbm','lineAmount'].map(id=>({id,label:id,width:100,type:'text',value:row=>row[id]}))
  const html=renderToStaticMarkup(React.createElement(LaboratoryEntryGrid,{table:{id:'demo.items',columns:columns.map(c=>({...c,label:{fa:c.label},binding:{kind:'dataField',dataFieldId:c.id}}))},demo,onChange:()=>{},rows:[],columns,language:'fa',invoiceLoading:{onOpen:()=>{},openNumber:''}}))
  assert.match(html,/data-column="cbm"[^>]*><span>2\.5<\/span>/);assert.match(html,/>6,000<\/span>/);assert.equal(JSON.stringify(demo),before)
})

test('actual container panel opens loading first with invoice rows and allocation summary',()=>{
  const rows=[{id:'a',containerNumber:'C1',packaging:'گونی',cbm:8}]
  const html=renderToStaticMarkup(React.createElement(ContainerLoadPreview,{embedded:true,language:'fa',container:{number:'C1',type:'40HC'},loadingRows:rows,currentCbm:8,onClose:()=>{},onChange:()=>{}}))
  assert.match(html,/aria-pressed="true">نمای مستقیم/)
  assert.match(html,/نوع بسته‌بندی و CBM را در اقلام فاکتور تغییر دهید/)
  assert.match(html,/SACK_APPROVED_SINGLE_13_LAYERS.png/)
  assert.match(html,/CBM درخواستی: 8.00/)
  assert.match(html,/CBM تخصیص نمایشی:/)
  assert.match(html,/CBM تخصیص‌نیافته:/)
  assert.match(html,/ظرفیت نمایشی باقی‌مانده: 60\.86 CBM/)
  assert.doesNotMatch(html,/class="empty-container-models"/)
})

test('empty standard models keep their own catalog, dimensions and selected artwork',()=>{
  const props={embedded:true,language:'fa',currentCbm:0,loadingRows:[],onClose:()=>{},onChange:()=>{}}
  assert.match(renderToStaticMarkup(React.createElement(ContainerLoadPreview,{...props,container:{number:'C1',type:'40HC'}})),/1200 cm/)
  for(const [type,artwork,volume] of [['20GP','20GP_RED_CANDIDATE.png','33.2 m³'],['40GP','40GP_GREEN_CANDIDATE.png','67.7 m³']]){
    const container={number:'C2',type}
    const empty=renderToStaticMarkup(React.createElement(ContainerLoadPreview,{...props,container}))
    const selected=empty.match(/<button[^>]+aria-pressed="true"[^>]*>.*?<\/button>/)?.[0]
    assert.ok(selected?.includes(artwork))
    assert.ok(empty.includes(volume))
    assert.doesNotMatch(empty,/cargo-orthographic|TRUCK_APPROVED_FINAL_REFERENCE/)
    const loadingRows=[{id:'a',containerNumber:'C2',packaging:'گونی',cbm:8}]
    const loaded=renderToStaticMarkup(React.createElement(ContainerLoadPreview,{...props,container,loadingRows,currentCbm:8}))
    assert.match(loaded,/data-container-door="left"/)
    assert.ok([...loaded.matchAll(/<image[^>]+href="([^"]+)"/g)].some(match=>match[1].endsWith(artwork)))
    assert.doesNotMatch(loaded,/TRUCK_APPROVED_FINAL_REFERENCE/)
  }
})
