import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import {connectChromeDevTools} from './chrome-devtools.mjs'
import {planLaboratoryTruck,truckReference} from '../src/components/base-form/container-loading/truckLaboratory.ts'
import {checkTruckPurchase} from './truck-purchase.scenarios.mjs'

const origin=process.env.FORM_TEST_URL||'http://127.1.0.1:5173'
const address='/tests/truck-loading-laboratory.html'
const output=process.env.FORM_TEST_TRUCK_OUTPUT
const executable=process.env.FORM_TEST_BROWSER||[
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync)
assert.ok(executable,'Requires Chrome or Edge')
assert.equal(createHash('sha256').update(await readFile(new URL(truckReference.asset))).digest('hex'),
  'ad89357e64f7913b2cefdf029082d02e269c8544a2ad5b2e98999d7e074ab94c')
const measurements={widthMm:2450,heightMm:2800,cartonBlockWidthMm:2200}
const sack={id:'s',invoiceRowId:'1',product:'Yarn',supplier:'Lab',category:'SACK',commercialCBM:80,grossKg:21999}
const plan=(rows=[sack],size=measurements)=>planLaboratoryTruck(rows,size)
assert.equal(plan().canConfirm,true)
assert.equal(plan([{...sack,grossKg:22000}]).canConfirm,true)
assert.deepEqual(plan([{...sack,grossKg:22001}]).errors,['GROSS_WEIGHT_LIMIT'])
assert.deepEqual(plan([{...sack,grossKg:null}]).errors,['GROSS_WEIGHT_REQUIRED'])
assert.deepEqual(plan([{...sack,commercialCBM:80.01}]).errors,['COMMERCIAL_CBM_LIMIT'])
assert.deepEqual(plan(undefined,{...measurements,widthMm:2399}).errors,['SECTION_BOUNDS'])
assert.deepEqual(plan(undefined,{...measurements,heightMm:2199}).errors,['SECTION_BOUNDS'])
assert.deepEqual(plan([sack,sack]).errors,['GROSS_WEIGHT_LIMIT','COMMERCIAL_CBM_LIMIT','INVALID_COMMERCIAL_ROW'])
assert.deepEqual(plan([{...sack,category:'CARTON'}],{...measurements,cartonBlockWidthMm:0}).errors,['MEASUREMENTS_REQUIRED'])
assert.equal(plan([{...sack,commercialCBM:2.5,fixedLengthsMm:[400]}]).plan.rows[0].allocatedPlanningCBM,80*400/13600)
assert.equal(plan([{...sack,category:'PALLET',commercialCBM:8,fixedLengthsMm:[1200]}]).plan.rows[0].allocatedPlanningCBM,80*1200/13600)

const profile=await mkdtemp(join(tmpdir(),'truck-lab-browser-'))
const browser=spawn(executable,['--headless=new','--disable-gpu','--window-size=1440,1080','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true})
let socket,session,id=0
try {
  socket=await connectChromeDevTools(browser,profile,executable)
  const pending=new Map()
  socket.addEventListener('message',event=>{
    const response=JSON.parse(event.data)
    if(response.method==='Page.javascriptDialogOpening')void send('Page.handleJavaScriptDialog',{accept:true})
    const call=pending.get(response.id)
    if(!call)return
    pending.delete(response.id);clearTimeout(call.timeout)
    if(response.error)call.reject(new Error(JSON.stringify(response.error)))
    else call.resolve(response.result)
  })
  const send=(method,params={},root=false)=>new Promise((resolve,reject)=>{
    const request=++id
    const timeout=setTimeout(()=>{pending.delete(request);reject(new Error(method+' timed out'))},25000)
    pending.set(request,{resolve,reject,timeout})
    socket.send(JSON.stringify({id:request,method,params,...(root?{}:{sessionId:session})}))
  })
  const target=await send('Target.createTarget',{url:'about:blank'},true)
  session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true},true)).sessionId
  await send('Page.enable')
  const evaluate=async expression=>{
    const response=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(response.exceptionDetails)throw new Error(response.exceptionDetails.exception?.description??response.exceptionDetails.text)
    return response.result.value
  }
  const until=async expression=>{
    for(let i=0;i<200;i++){
      if(await evaluate(expression))return
      await pause(100)
    }
    throw new Error('Timed out: '+expression)
  }
  const results={}
  if(output)await mkdir(output,{recursive:true})
  for(const name of ['sacks','cartons','pallets','mixed']){
    await send('Page.navigate',{url:origin+address+'?case='+name})
    await until(`document.querySelector('select')?.value === '${name}' && !!document.querySelector('#truck-result')`)
    const result=await evaluate("JSON.parse(document.querySelector('#truck-result').textContent)")
    const plan=result.plan
    assert.equal(result.canConfirm,true,JSON.stringify(result.errors))
    assert.equal(plan.unplaced.length,0)
    assert.ok(plan.placements.length>0)
    let end=0
    for(const block of plan.placements){
      assert.equal(block.x,end)
      assert.ok(block.y+block.width<=2450&&block.z+block.height<=2800)
      end+=block.length
    }
    assert.equal(end+plan.remainingLengthMm,13600)
    assert.equal(plan.remainingLengthMm,name==='mixed'?60:0)
    if(name==='mixed')assert.ok(plan.placements.some(block=>block.length!==({SACK:400,CARTON:400,PALLET:1200})[block.category]))
    const allocated=plan.rows.reduce((sum,row)=>sum+row.allocatedPlanningCBM,0)
    assert.ok(allocated<=result.commercialCBM+1e-9)
    assert.equal(plan.visualBoundingCBM,plan.placements.reduce((sum,block)=>sum+block.length*block.width*block.height/1e9,0))
    const scene=await evaluate(`(async()=>{
      const svg=document.querySelector('svg');
      const images=[...svg.querySelectorAll('image')];
      await Promise.all([...new Set(images.map(el=>el.getAttribute('href')))].map(async url=>{
        const img=new Image();img.src=url;await img.decode();
      }));
      const bay=svg.querySelector('clipPath rect').getBBox();
      const cargos=[...svg.querySelectorAll('[data-truck-cargo]')].map(node=>{
        const rect=node.querySelector('rect').getBBox(),art=node.querySelector('image');
        return {type:node.dataset.truckCargo,url:art.getAttribute('href'),
          ratio:Number(art.getAttribute('width'))/Number(art.getAttribute('height')),
          inside:rect.x>=bay.x-.01&&rect.y>=bay.y-.01&&rect.x+rect.width<=bay.x+bay.width+.01&&rect.y+rect.height<=bay.y+bay.height+.01};
      });
      return {cargos,photo:images[0].getAttribute('href'),bounds:svg.getAttribute('viewBox'),
        strayShadows:svg.querySelectorAll('[data-pallet-contact]').length};
    })()`)
    assert.ok(scene.photo.endsWith('/TRUCK_APPROVED_FINAL_REFERENCE.png'))
    assert.equal(scene.bounds,'0 0 1916 821')
    assert.equal(scene.strayShadows,0)
    assert.equal(scene.cargos.length,plan.placements.length)
    const artwork={SACK:['SACK_APPROVED_SINGLE_13_LAYERS.png',210/1322],CARTON:['CARTON_BLOCK_9_40HQ_SEAMS_TUNED.png',281/1848],PALLET:['PALLET_YARN_DOUBLE_BLOCK_260CM.png',1200/2600]}
    for(const cargo of scene.cargos){
      assert.ok(cargo.inside)
      assert.ok(cargo.url.endsWith(artwork[cargo.type][0]))
      assert.ok(Math.abs(cargo.ratio-artwork[cargo.type][1])<1e-9)
    }
    if(output){
      const screenshot=await send('Page.captureScreenshot',{format:'png'})
      await writeFile(join(output,name+'.png'),Buffer.from(screenshot.data,'base64'))
    }
    results[name]={status:'PASS',grossKg:result.grossKg,commercialCBM:result.commercialCBM,allocatedCBM:allocated,
      physicalCBM:plan.visualBoundingCBM,remainingMm:plan.remainingLengthMm,
      rows:plan.rows.map(row=>({category:row.category,count:row.lengthsMm.length,lengthsMm:row.lengthsMm,allocatedMm:row.allocatedLengthMm,commercialCBM:row.commercialCBM,allocatedCBM:row.allocatedPlanningCBM,physicalCBM:row.physicalBoundingCBM,grossKg:row.grossKg}))}
    await evaluate("document.querySelector('button').click()")
    await until("document.querySelector('output').textContent.length > 0")
  }
  await send('Page.navigate',{url:origin+address+'?case=sacks'})
  await until("document.querySelector('select')?.value === 'sacks'")
  const change=async (field,text)=>{
    await evaluate(`(()=>{const e=document.querySelector('[data-row-measure=${field}]');e.focus();e.select()})()`)
    if(text)await send('Input.insertText',{text})
    else for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8})
  }
  await change('grossKg','22001')
  await until("document.querySelector('button').disabled && document.querySelector('[role=alert]').textContent.includes('۲۲٬۰۰۰')")
  await change('grossKg','')
  await until("document.querySelector('button').disabled && document.querySelector('[role=alert]').textContent.includes('هر ردیف')")
  await change('grossKg','21999')
  await until("!document.querySelector('button').disabled")
  await change('commercialCBM','80.01')
  await until("document.querySelector('button').disabled")
  await send('Page.navigate',{url:origin+'/tests/40hq-viewer.html?case=mixed&view=oblique'})
  await until("Boolean(document.documentElement.dataset.result)")
  assert.equal(await evaluate("JSON.parse(document.documentElement.dataset.result).scenario"),'mixed')
  if(output)await writeFile(join(output,'results.json'),JSON.stringify(results,null,2))
  console.log('PASS four truck scenes, payload boundaries, missing weight, volume ceiling, bay geometry, and 40HQ camera regression')
  if(process.argv.includes('--purchase'))await checkTruckPurchase({send,evaluate,until,origin,output})
} finally {
  socket?.close();browser.kill();await pause(600)
  await rm(profile,{recursive:true,force:true,maxRetries:4}).catch(()=>{})
}
