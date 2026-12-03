import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {blockContainer,blockRegistry,visualCapacityCbm,visualLengthMm} from './blockRegistry.ts'
import {placeVirtualSections,calculateLoading} from './engine.ts'
import {planCargoBlocks} from './blockPlanner.ts'
import {invoiceLoadingRows} from './invoiceAdapter.ts'
import {orthographicTransform} from './orthographic.ts'
import {createContainerSpec} from './specs.ts'
import {defaultDemoContainer,planDemoContainer} from './demoContainers.ts'
import manifest from './assets/v1/ASSET_MANIFEST.json' with {type:'json'}
const row=(id,category,targetLength,extra={})=>({id,invoiceRowId:id,product:'Synthetic yarn',supplier:'Demo supplier',category,commercialCBM:targetLength*visualCapacityCbm/visualLengthMm,...extra})
const plan=(rows,width=2200)=>planCargoBlocks({rows,verifiedCargoWidthMm:width})
const section=(id,category,length,width=2200,extra={})=>({id,rowId:id,category,registryId:blockRegistry[category].id,length,width,height:blockRegistry[category].heightMm,...extra})
function validateGeometry(result){
  let end=0
  assert.equal(new Set(result.placements.map(b=>b.id)).size,result.placements.length)
  for(const b of result.placements){assert.ok(Number.isInteger(b.x)&&Number.isInteger(b.y)&&Number.isInteger(b.z));assert.ok(b.x===end);end=b.x+b.length;assert.ok(end<=visualLengthMm);assert.ok(b.width===null||b.y+b.width<=blockContainer.width);assert.ok(b.z+b.height<=blockContainer.height);assert.ok(blockRegistry[b.category].lengthsMm.includes(b.length))}
  assert.equal(result.remainingLengthMm,visualLengthMm-end)
}
test('all immutable asset bytes and sizes match the supplied manifest',()=>{
  for(const [filename,info]of Object.entries(manifest.files)){const url=new URL('./assets/v1/'+filename,import.meta.url);assert.equal(statSync(url).size,info.sizeBytes);assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),info.sha256)}
  assert.ok(blockRegistry.SACK.renderAssetUrl.endsWith('SACK_APPROVED_SINGLE_13_LAYERS.png'));assert.ok(blockRegistry.CARTON.renderAssetUrl.endsWith('CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png'));assert.ok(blockRegistry.PALLET.renderAssetUrl.endsWith('PALLET_YARN_DOUBLE_BLOCK_260CM.png'))
  assert.equal(blockRegistry.SACK.heightMm,13*200);assert.equal(blockRegistry.CARTON.heightMm,9*290);assert.equal(blockRegistry.PALLET.heightMm,2600)
  assert.equal(manifest.container40HC.interiorMm.length,blockContainer.length);assert.equal(manifest.container40HC.interiorMm.width,blockContainer.width);assert.equal(manifest.container40HC.interiorMm.height,blockContainer.height)
  assert.equal(visualCapacityCbm,68)
})
test('pallet height options keep the footprint, allocation and floor coordinates fixed',()=>{
  for(const [single,double] of [[1050,2100],[1100,2200],[1150,2300],[1200,2400],[1250,2500],[1300,2600],[1350,2700]]){
    const r=planCargoBlocks({rows:[row('p','PALLET',3600)],verifiedCargoWidthMm:null,palletSingleHeightMm:single})
    assert.equal(r.status,'advisory'); assert.equal(r.remainingLengthMm,8400)
    assert.deepEqual(r.placements.map(b=>[b.x,b.z,b.length,b.width,b.height]),[0,1200,2400].map(x=>[x,0,1200,1000,double]))
    assert.ok(Math.abs(r.visualBoundingCBM-3*1200*1000*double/1e9)<1e-9)
    assert.equal(r.rows[0].physicalBoundingCBM,null)
    assert.equal(r.warnings.includes('PALLET_HEIGHT_EXCEEDS_INTERIOR'),single===1350)
  }
  assert.equal(planCargoBlocks({rows:[row('p','PALLET',1200)],verifiedCargoWidthMm:null,palletSingleHeightMm:1251}).status,'invalid-input')
})
test('full mixed invoice repacks a previous all-pallet plan, preserving each row',()=>{
  const container=defaultDemoContainer('C1')
  const rows=['PALLET','SACK','CARTON'].map((packaging,index)=>({id:String(index),packaging,containerNumber:'C1',cbm:[20,23,25][index]}))
  const previous=planDemoContainer(container,[{...rows[0],cbm:68}],'Demo','invoice',2200)
  const mixed=planDemoContainer(container,rows,'Demo','invoice',2200,previous.plan.placements)
  validateGeometry(mixed.plan)
  assert.deepEqual([...new Set(mixed.plan.placements.map(block=>block.category))],['PALLET','SACK','CARTON'])
  assert.equal(mixed.requestedCbm,68);assert.equal(mixed.loadedCbm,68);assert.equal(mixed.remainingCbm,0)
  assert.ok(mixed.allocations.every(row=>Math.abs(row.deviationCBM)<1))
})
test('partial non-exact load distinguishes remaining visual capacity from bounding volume',()=>{
  const result=planDemoContainer(defaultDemoContainer('C1'),[{id:'1',containerNumber:'C1',packaging:'SACK',cbm:11}],'Demo','invoice',2200)
  validateGeometry(result.plan)
  assert.ok(result.loadedCbm<result.requestedCbm)
  assert.equal(result.loadedCbm+result.remainingCbm,68)
  assert.ok(result.plan.remainingLengthMm>0)
  assert.notEqual(result.plan.visualBoundingCBM,result.loadedCbm)
  assert.equal(result.plan.physical,null)
  assert.equal(result.allocations[0].physicalBoundingCBM,null)
})
for(const [category,count,length]of [['CARTON',30,400],['SACK',30,400],['PALLET',10,1200]])test(`${count} ${category} visual sections fill 12000 mm and allocate 68 CBM`,()=>{
  const numeric=placeVirtualSections(blockContainer,Array.from({length:count},(_,i)=>section(String(i),category,length)))
  assert.equal(numeric.unplaced.length,0);assert.equal(numeric.placements.length,count);assert.equal(numeric.placements.at(-1).x+length,12000)
  const input=[row('a',category,12000)],before=JSON.stringify(input),r=plan(input)
  assert.equal(r.status,'advisory');assert.equal(r.placements.length,count);assert.ok(r.placements.every(p=>p.length===length));assert.equal(r.remainingLengthMm,0);assert.equal(r.rows[0].allocatedPlanningCBM,68);assert.equal(JSON.stringify(input),before);validateGeometry(r)
})
test('mixed 2+3+2 uses 4400 mm, canonical identities and collision-free exact coordinates',()=>{
  const rows=[row('c','CARTON',800),row('s','SACK',1200),row('p','PALLET',2400)],r=plan(rows)
  assert.equal(r.placements.length,7);assert.equal(r.remainingLengthMm,7600);assert.deepEqual(r.placements.map(b=>b.length),[400,400,400,400,400,1200,1200]);assert.deepEqual(r.placements.map(b=>b.x),[0,400,800,1200,1600,2000,3200]);validateGeometry(r)
  assert.deepEqual(r.rows.map(b=>b.invoiceRowId).sort(),rows.map(b=>b.id).sort());assert.equal(r.visualBoundingCBM,r.placements.reduce((sum,b)=>sum+b.length*b.width*b.height/1e9,0))
})
test('nominal and nearby lengths beat alternating extremes; extremes remain available when needed',()=>{
  assert.deepEqual(plan([row('a','SACK',1600)]).placements.map(p=>p.length),[400,400,400,400])
  assert.deepEqual(plan([row('a','SACK',790)]).placements.map(p=>p.length),[390,400])
  assert.deepEqual(plan([row('a','SACK',380)]).placements.map(p=>p.length),[380])
})
test('signed residuals balance globally without altering commercial CBM',()=>{
  for(const [first,second,sign]of [[395,405,1],[405,395,-1]]){const rows=[row('a','CARTON',first),row('b','CARTON',second)],r=plan(rows);assert.ok(r.rows[0].cumulativeResidualMm*sign>0);assert.ok(Math.abs(r.rows[1].cumulativeResidualMm)<1e-7);assert.deepEqual(r.rows.map(r=>r.commercialCBM),rows.map(r=>r.commercialCBM))}
})
test('shorter-first never overrides mandatory loading or unloading order',()=>{
  const r=placeVirtualSections(blockContainer,[section('short','CARTON',300,2200,{loadingOrder:2}),section('long','PALLET',1200,2200,{loadingOrder:1})]);assert.deepEqual(r.placements.map(b=>b.id),['long','short'])
  const u=placeVirtualSections(blockContainer,[section('first-out','CARTON',300,2200,{unloadingOrder:1}),section('last-out','PALLET',1200,2200,{unloadingOrder:2})]);assert.deepEqual(u.placements.map(b=>b.id),['last-out','first-out'])
  const conflict=placeVirtualSections(blockContainer,[section('a','CARTON',300,2200,{loadingOrder:1,unloadingOrder:1}),section('b','SACK',400,2200,{loadingOrder:2,unloadingOrder:2})]);assert.equal(conflict.unplaced[0].reason,'ORDER_CONSTRAINT')
})
test('approved variants, bounds and missing data are explicit',()=>{
  assert.deepEqual(blockRegistry.CARTON.lengthsMm,[350,360,370,380,390,400,410,420,430,440,450])
  const r=plan([row('a','SACK',1000)],null);assert.ok(r.placements.every(b=>b.width===null));assert.equal(r.visualBoundingCBM,null);assert.equal(r.physical,null);assert.equal(r.rows[0].physicalBoundingCBM,null);assert.ok(r.warnings.some(w=>w.includes('MISSING_VERIFIED_CARGO_WIDTH')))
  assert.equal(plan([row('a','SACK',1000)],2353).status,'invalid-input')
  assert.equal(placeVirtualSections(blockContainer,[section('a','SACK',400,2400)]).unplaced[0].reason,'SECTION_BOUNDS')
})
test('over-capacity rows and below-minimum allocations remain in output with reported deviations',()=>{
  const r=plan([row('a','PALLET',20000),row('b','SACK',400)]);assert.equal(r.rows.length,2);assert.ok(r.requestedOperationalRatio>1);assert.ok(r.rows.some(row=>row.unallocatedCommercialCBM>0));validateGeometry(r)
  const small=plan([row('a','CARTON',10)]);assert.equal(small.rows.length,1);assert.equal(small.placements.length,0);assert.ok(small.rows[0].unallocatedCommercialCBM>0)
})
test('planner deterministic and preserves source ordering, no width or weight guessing',()=>{
  const rows=[row('z','SACK',800),row('a','PALLET',2400)],r=plan(rows)
  assert.deepEqual(plan(rows),r);assert.deepEqual(plan([...rows].reverse()).placements.map(b=>b.rowId),["a","a","z","z"]);assert.equal(r.physical,null)
  for(const input of [null,{rows:null,verifiedCargoWidthMm:null},{rows:[null],verifiedCargoWidthMm:null},{rows:[row('a','SACK',100),row('a','SACK',100)],verifiedCargoWidthMm:null}])assert.equal(planCargoBlocks(input).status,'invalid-input')
})
test('full-height virtual sections do not weaken physical door checks',()=>{
  const c=createContainerSpec('40HC',1000).spec
  const item={id:'a',invoiceRowId:'a',product:'Yarn',supplier:'Demo',quantity:1,packaging:{type:'SACK',dimensions:{length:400,width:2200,height:2600},weightKg:20,orientations:['LWH'],stacking:{maxLayers:1,maxLoadAboveKg:0}}}
  const physical=calculateLoading(c,[item]);assert.equal(physical.unplaced[0].reason,'DOOR_CLEARANCE')
  const r=planCargoBlocks({rows:[row('a','SACK',400)],verifiedCargoWidthMm:2200,physical:{container:c,cargo:[item]}});assert.equal(r.placements.length,1);assert.equal(r.physical.unplaced[0].reason,'DOOR_CLEARANCE');assert.ok(r.rows[0].physicalBoundingCBM>0)
})
test('same mm geometry projects consistently for resolutions, zoom factors and elevation methods',()=>{
  const r=plan([row('a','SACK',2000)])
  const snapshot=JSON.stringify(r)
  for(const view of ['side','top'])for(const [width,height]of [[600,300],[1200,600],[357,177],[2400,900]]){
    const t=orthographicTransform({...blockContainer,length:visualLengthMm},{width,height},view)
    for(const b of r.placements){const p=t.project(b);assert.ok(Math.abs(p.width/t.scale-b.length)<1e-7);assert.ok(p.x>=t.container.x-1e-8);assert.ok(p.x+p.width<=t.container.x+t.container.width+1e-8);assert.ok(Math.abs((t.container.x+t.container.width-p.x-p.width)/t.scale-b.x)<1e-7)}
  }
  assert.equal(JSON.stringify(r),snapshot)
  const missing=plan([row('a','SACK',400)],null);assert.equal(orthographicTransform({...blockContainer,length:visualLengthMm},{width:600,height:300},'top').project(missing.placements[0]),null)
})
test('invoice adapter uses only entered commercial CBM, retaining identity and quantities',()=>{
  const rows=[{id:'a',containerNumber:'C1',packaging:'گونی',yarn:'Yarn',cbm:2,packageCount:999},{id:'b',containerNumber:'C1',packaging:'کارتن',packageCount:10},{id:'c',containerNumber:'C2',packaging:'پالت',cbm:5}],copy=JSON.stringify(rows)
  const adapted=invoiceLoadingRows(rows,'C1','Supplier');assert.equal(adapted.cargo.length,1);assert.equal(adapted.cargo[0].commercialCBM,2);assert.equal(adapted.cargo[0].id,'a');assert.equal(adapted.warnings.length,1);assert.equal(JSON.stringify(rows),copy)
})
