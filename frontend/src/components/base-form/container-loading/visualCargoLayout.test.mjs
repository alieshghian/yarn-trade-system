import test from 'node:test'
import assert from 'node:assert/strict'
import {planCargoBlocks} from './blockPlanner.ts'
import {createVisualCargoLayout} from './visualCargoLayout.ts'

const types=['PALLET','SACK','CARTON']
const cases=[
  ...types.flatMap(type=>[[type],[type,type]]),
  ...types.flatMap(first=>types.filter(type=>type!==first).map(second=>[first,second])),
  types,['CARTON','PALLET','SACK','CARTON','PALLET','SACK'],
]
for(const [i,categories] of cases.entries())test(`full visual depth, original placement preserved: ${i+1} ${categories.join(' + ')}`,()=>{
  const requested=i<6&&i%2===1?68:Math.min(54,16*categories.length)
  const rows=categories.map((category,index)=>({id:String(index),invoiceRowId:String(index),product:'Demo',supplier:'Demo',category,commercialCBM:requested/categories.length}))
  const plan=planCargoBlocks({rows,verifiedCargoWidthMm:1275})
  const snapshot=JSON.stringify(plan)
  const layout=createVisualCargoLayout(plan.placements)
  assert.deepEqual(layout,createVisualCargoLayout(plan.placements))
  assert.deepEqual(layout.container,{length:12032,width:2352,height:2698})
  assert.deepEqual(layout.rejected,[])
  assert.deepEqual(layout.blocks.map(block=>block.source.id),plan.placements.map(block=>block.id))
  let lastEnd=0
  for(const b of layout.blocks){
    assert.ok(b.x>=lastEnd)
    lastEnd=b.x+b.length
    assert.ok(lastEnd<=12032)
    assert.equal(b.length,b.source.length)
    assert.equal(b.y,b.source.z)
    assert.equal(b.zStart,0)
    assert.equal(b.zEnd,2352)
    assert.equal(b.lanes.length,b.category==='PALLET'?2:4)
    assert.deepEqual(b.internalGaps,b.category==='PALLET'?[{zStart:1166,zEnd:1186}]:[])
    let cursor=0
    for(const lane of b.lanes){
      const gap=b.internalGaps.find(item=>item.zStart===cursor)
      if(gap)cursor=gap.zEnd
      assert.equal(lane.zStart,cursor)
      const width=lane.zEnd-lane.zStart
      assert.equal(width,b.category==='PALLET'?1166:588)
      cursor=lane.zEnd
      if(b.category==='SACK'){
        assert.equal(lane.corner.length,4)
        assert.deepEqual(lane.corner[0][0],lane.end[1])
        assert.deepEqual(lane.corner[0][3],lane.end[2])
        assert.deepEqual(lane.corner.at(-1)[1],lane.front[0])
        assert.deepEqual(lane.corner.at(-1)[2],lane.front[3])
        for(const [index,face] of lane.corner.slice(1).entries()){
          assert.deepEqual(face[0],lane.corner[index][1])
          assert.deepEqual(face[3],lane.corner[index][2])
        }
      }else{
        assert.equal(lane.corner.length,0)
        assert.deepEqual(lane.front[0],lane.end[1])
        assert.deepEqual(lane.front[3],lane.end[2])
      }
      assert.deepEqual(lane.front[0],lane.top[0])
      for(const [x,y,z] of [...lane.front,...lane.end,...lane.top,...lane.corner.flat()]){
        assert.ok(x>=0&&x<=12032&&y>=0&&y<=2698&&z>=0&&z<=2352)
      }
    }
    assert.equal(cursor,2352)
  }
  assert.equal(lastEnd,12000-plan.remainingLengthMm)
  assert.equal(JSON.stringify(plan),snapshot)
})
test('pallet height variants keep both lanes in bounds and preserve the advisory height',()=>{
  for(const mm of [1050,1100,1150,1200,1250,1300,1350]){
    const plan=planCargoBlocks({rows:[{id:'p',invoiceRowId:'p',product:'Demo',supplier:'Demo',category:'PALLET',commercialCBM:20.4}],verifiedCargoWidthMm:null,palletSingleHeightMm:mm})
    const layout=createVisualCargoLayout(plan.placements)
    assert.ok(layout.blocks.length)
    for(const block of layout.blocks){
      assert.equal(block.height,Math.min(mm*2,2698))
      assert.equal(block.source.height,mm*2)
      assert.equal(block.lanes[1].zEnd,2352)
    }
  }
})
test('invalid or overlapping placement coordinates do not produce an overlapping visual scene',()=>{
  const placement={id:'ok',rowId:'ok',registryId:'carton',category:'CARTON',x:0,y:0,z:0,length:400,width:null,height:2610}
  const layout=createVisualCargoLayout([placement,{...placement,id:'overlap',x:390},{...placement,id:'outside',x:12000}])
  assert.deepEqual(layout.rejected,['overlap','outside'])
  assert.equal(layout.blocks.length,1)
})
