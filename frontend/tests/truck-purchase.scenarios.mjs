import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import delivery from '../src/forms/yarn-purchase-phase1-delivery.json' with {type:'json'}

export async function checkTruckPurchase({send,evaluate,until,origin,output}) {
  await send('Emulation.setDeviceMetricsOverride',{width:1800,height:1200,deviceScaleFactor:1,mobile:false})
  const owner='truck-purchase-isolated-browser'
  const {schema,designerDraft,customization,structurePermissions}=delivery
  const cases={
    blank:[],
    empty:[['',0,0]],
    sacks:[['گونی',80,21999]],
    cartons:[['کارتن',80,20000]],
    pallets:[['پالت',80,21500]],
    mixed:[['گونی',23,6500],['کارتن',26,7300],['پالت',30.7,7900]],
  }
  const testTruck='LAB-TRUCK-80'
  const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    const scenario=new URLSearchParams(location.search).get('truckCase');
    const cases=${JSON.stringify(cases)};
    if(!Object.hasOwn(cases,scenario))return;
    window.__truckCaseLoaded=scenario;
    const owner=${JSON.stringify(owner)}+'-'+scenario, schema=${JSON.stringify(schema)}, truck=${JSON.stringify(testTruck)};
    const entries=schema.tables.find(table=>table.id==='demo.items').settings.demoEntries;
    entries.transportModes=true;
    entries.containers=[{number:truck,type:'TRUCK',capacity:80}];
    entries.rows=cases[scenario].map(([packaging,cbm,grossWeight],index)=>({
      id:'lab.'+(index+1),yarn:packaging?'نخ نمونه':'',packaging,cbm,grossWeight:packaging?grossWeight:'',
      netWeight:packaging?1000:'',unitPriceCNY:20,packageCount:packaging?1:0,transportMode:'ROAD',equipmentType:'TRUCK',containerNumber:truck,
    }));
    if(scenario==='mixed'){
      const number='LAB-40HQ-68';
      entries.containers.push({number,type:'40HC',capacity:68});
      entries.rows.push({id:'lab.blue',yarn:'نخ نمونه',packaging:'گونی',cbm:3.57,grossWeight:1100,
        netWeight:1000,packageCount:1,transportMode:'SEA',equipmentType:'40HC',containerNumber:number});
    }
    schema.status='draft';
    const form={id:schema.id,schema,frame:{device:'desktop',width:1440,height:950,fitToPage:true},
      template:{formId:schema.templateFormId,version:1},designerOverrides:${JSON.stringify(designerDraft)},
      customization:${JSON.stringify(customization)},structurePermissions:${JSON.stringify(structurePermissions)}};
    localStorage.setItem('yarn-trade:form-laboratory-managed-forms:v1:'+owner,JSON.stringify({version:1,activeFormId:null,forms:[form]}));
    sessionStorage.setItem('accessToken','truck-lab-browser');
    window.__truckTrace=[];
    const original=window.fetch;
    window.fetch=async(input,init)=>{
      const request=new URL(String(input instanceof Request?input.url:input),location.href),path=request.pathname;
      if(!path.startsWith('/api/'))return original(input,init);
      const method=init?.method??(input instanceof Request?input.method:'GET');
      window.__truckTrace.push({method,path});
      const respond=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
      if(path==='/api/user-access')return respond({id:owner,email:'truck@test.invalid',displayName:'آزمون آزمایشگاه',preferredLanguage:'fa',sessionTimeoutMinutes:30,
        theme:'system',compactMode:false,fontFamily:'vazirmatn',fontSize:'normal',roles:['Administrator'],permissions:['formLaboratory.view','dashboard.view','settings.edit']});
      if(path==='/api/navigation'){const m=await import('/src/navigation.ts');return respond({nodes:m.defaultNavigation(),preferences:m.defaultPreferences(),rowVersion:''})}
      if(path.startsWith('/api/design-system/themes')){const m=await import('/src/components/base-form/themeDesignSystem.ts');return respond({rowVersion:'',library:{version:1,themes:[m.defaultDesignTheme],previous:[]},preferences:null})}
      if(path.startsWith('/api/form-design-backups'))return respond(method==='POST'?{id:crypto.randomUUID().replaceAll('-','')}:[]);
      if(path==='/api/form-laboratory/synthetic-grid'||path==='/api/purchases')return respond({items:[],total:0,page:1,pageSize:50});
      if(path==='/api/work-items')return respond([]);
      return respond(null);
    };
  })()`})
  const gauge=`[data-invoice-container="${testTruck}"]`
  const compact='[data-approved-truck-preview="compact"]'
  const full='[role="dialog"] [data-approved-truck-preview="full"]'
  const select=selector=>`document.querySelector(${JSON.stringify(selector)})`
  const click=async(selector,button='left')=>{
    const point=await evaluate(`(async()=>{const e=${select(selector)};e.scrollIntoView({block:'nearest',inline:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const hit=document.elementFromPoint(x,y);if(!e.contains(hit))throw Error('Control obscured: '+e.outerHTML.slice(0,200)+' / '+hit?.outerHTML.slice(0,200));return {x,y}})()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point})
    for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button,...point,clickCount:1})
  }
  const screenshot=async name=>{
    if(!output)return
    await evaluate(`document.fonts.ready.then(()=>Promise.all([...document.querySelectorAll('[data-truck-approved-reference]')].map(e=>{const img=new Image();img.src=e.getAttribute('href');return img.decode()}))).then(()=>true)`)
    const shot=await send('Page.captureScreenshot',{format:'png'})
    await writeFile(join(output,'purchase-'+name+'.png'),Buffer.from(shot.data,'base64'))
  }
  const readPlan=selector=>evaluate(`[...(${select(selector)}).querySelectorAll('[data-truck-cargo]')].map(e=>[e.dataset.truckCargo,e.dataset.placementGeometry])`)
  const close=()=>click('[role="dialog"] .form-document-dialog-close')
  const navigate=async name=>{
    await send('Page.navigate',{url:origin+'/?formDesign='+encodeURIComponent(schema.id)+'&truckCase='+name})
    await until(`window.__truckCaseLoaded===${JSON.stringify(name)} && (${select('[data-managed-form-id]')})?.dataset.managedFormId===${JSON.stringify(schema.id)}`)
    await evaluate(`${select('.laboratory-operational-preview-toggle')}.click()`)
    await until(`!!(${select('[data-operational-preview]')})`)
  }
  const hover=async selector=>{
    const point=await evaluate(`(()=>{const g=${select(selector)};g.scrollIntoView({block:'nearest',inline:'nearest'});const r=g.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point})
  }
  try {
    await navigate('blank')
    assert.ok(await evaluate(`(()=>{
      const field=document.querySelector('[data-compact-container-field]');
      return ['.invoice-container-caption','[data-invoice-loading-empty]'].every(selector=>getComputedStyle(field.querySelector(selector)).visibility==='hidden')
        && !field.querySelector('svg');
    })()`))
    await screenshot('blank')
    for(const [name,count] of Object.entries({empty:0,sacks:34,cartons:34,pallets:11,mixed:25})){
      await navigate(name)
      await until(`!!(${select(gauge)})`)
      await hover(gauge)
      await until(`!!(${select(compact+' [data-truck-approved-reference]')})`)
      assert.equal((await readPlan(compact)).length,count,name)
      assert.ok(await evaluate(`(${select(compact+' [data-truck-approved-reference]')}).getAttribute('href').endsWith('TRUCK_APPROVED_FINAL_REFERENCE.png')`))
      const geometry=await evaluate(`(()=>{
        const svg=${select(compact+' svg')};
        const box=svg.getBoundingClientRect(), heading=svg.closest('[data-compact-container-field]').querySelector('.invoice-container-caption');
        const rect=name=>document.querySelector('[data-invoice-loading-peer="'+name+'"] .designer-input-part').getBoundingClientRect();
        const terms=rect('paymentTerms'), payer=rect('payer'), attachment=rect('attachments');
        return {width:box.width,height:box.height,heading:heading.textContent,headingBottom:heading.getBoundingClientRect().bottom,top:box.top,
          leftGap:box.left-attachment.right,rightGap:terms.left-box.right,paymentGap:payer.left-terms.right,
          fieldWidths:[terms.width,payer.width,document.querySelector('[data-field-id="field.8625c812-66b0-4d45-9252-bd3f7ccab843"] .designer-input-part').getBoundingClientRect().width]};
      })()`)
      assert.equal(geometry.heading,'حجم بارگیری تراک')
      assert.ok(geometry.headingBottom<=geometry.top+1,JSON.stringify(geometry))
      assert.ok(geometry.paymentGap>0&&Math.abs(geometry.leftGap-geometry.paymentGap)<=1&&Math.abs(geometry.rightGap-geometry.paymentGap)<=1,JSON.stringify(geometry))
      if(new URL(origin).port==='5175')assert.ok(geometry.fieldWidths.every((width,index)=>Math.abs(width-[99,114,147][index])<=1),JSON.stringify(geometry))
      await screenshot(name+'-compact')
      await click(name==='mixed'?gauge:'.invoice-transport-open:has('+compact+')')
      await until(`!!(${select(full)})`)
      assert.deepEqual(await readPlan(full),await readPlan(compact))
      await screenshot(name+'-full')
      await close()
      if(name==='mixed'){
        await hover('[data-invoice-container="LAB-40HQ-68"]')
        const blue='[data-transport-type="40HQ"] .invoice-compact-40hq svg'
        await until(`!!(${select(blue)})`)
        const baseline=await evaluate(`(()=>{const r=(${select(blue)}).getBoundingClientRect();return {width:r.width,height:r.height}})()`)
        assert.ok(geometry.width>baseline.width&&geometry.height>baseline.height,JSON.stringify({geometry,baseline}))
        if(new URL(origin).port==='5175')assert.ok(Math.abs(geometry.width/baseline.width-1.25)<.01,JSON.stringify({geometry,baseline}))
        assert.equal(await evaluate(`${select('[data-compact-container-field] .invoice-container-caption')}.textContent`),'حجم کالا در کانتینر')
        await screenshot('40hq-comparison')
        if(output)await writeFile(join(output,'purchase-header-geometry.json'),JSON.stringify({truck:geometry,container40HQ:baseline},null,2))
        await hover(gauge)
      }
      console.log('PASS actual purchase Laboratory scene '+name)
    }
    await evaluate(`${select('.laboratory-operational-preview-toggle')}.click()`)
    await until(`!(${select('[data-operational-preview]')})`)
    const entryButton=await evaluate(`[...document.querySelectorAll('.laboratory-form-access button')].find(e=>e.textContent.includes('ورود اطلاعات آزمایشی'))?.outerHTML`)
    assert.ok(entryButton,'sample runtime entry control is present')
    await evaluate(`[...document.querySelectorAll('.laboratory-form-access button')].find(e=>e.textContent.includes('ورود اطلاعات آزمایشی')).click()`)
    await until(`!!(${select('[data-runtime-action=edit]')})`)
    await click('[data-runtime-action=edit]')
    await until(`!!(${select('[data-runtime-mode=edit]')})`)
    const row='tr[data-record-id="lab.1"]'
    await click(row+' td[data-column=yarn]','right')
    await evaluate(`[...document.querySelectorAll('[role=menu] button')].find(e=>e.textContent.includes('اصلاح ردیف')).click()`)
    const fill=async(col,value)=>{
      const selector=row+' td[data-column='+col+'] input'
      await until(`!!(${select(selector)})`)
      await evaluate(`(()=>{const el=${select(selector)};el.scrollIntoView({block:'nearest',inline:'nearest'});el.focus();el.select()})()`)
      await send('Input.insertText',{text:value})
    }
    const initial=await readPlan(compact)
    await fill('cbm','19')
    await until(`!!(${select(compact+' [data-truck-cargo]')})`)
    assert.notDeepEqual(await readPlan(compact),initial,'CBM changes the plan')
    const beforePackaging=await readPlan(compact)
    await evaluate(`(()=>{const el=${select(row+' td[data-column=packaging] select')};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'کارتن');el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    assert.notDeepEqual(await readPlan(compact),beforePackaging,'packaging changes the plan')
    await fill('grossWeight','6801')
    await until(`(${select(compact)})?.dataset.truckIssue==='weight-limit'`)
    await click('[data-runtime-action=save]')
    await until(`(${select('.form-runtime-validation')})?.textContent.includes('۲۲٬۰۰۰') && !!(${select('[data-runtime-mode=edit]')})`)
    await fill('grossWeight','6800')
    await until(`!(${select(compact)})?.dataset.truckIssue`)
    await click('[data-runtime-action=save]')
    await until(`!!(${select('[data-runtime-mode=view]')})`)
    assert.deepEqual(await evaluate(`window.__truckTrace.filter(event=>event.path.startsWith('/api/purchases')&&event.method!=='GET')`),[])
    console.log('PASS actual purchase Laboratory CBM, packaging, 22,001 kg rejection, 22,000 kg sample save')
  }finally {
    // The calling harness also closes the disposable browser.
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier}).catch(()=>{})
  }
}
