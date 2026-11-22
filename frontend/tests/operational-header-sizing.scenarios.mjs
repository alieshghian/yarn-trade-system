import assert from 'node:assert/strict'

export async function checkOperationalHeaderSizing({ base, send, evaluate, until }) {
  const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const height = selector => find(selector) + '?.getBoundingClientRect().height'
  const header = '[data-form-document-header]'
  const toolbar = '.grid-toolbar[data-toolbar-part="header"]'
  const tableHeader = '.base-grid-table thead'
  const footer = '[data-operational-action-bar]'
  const button = label => '[...document.querySelectorAll("button")].find(button => button.textContent.trim()==='+JSON.stringify(label)+')'
  async function pointer(selector, { button: which = 'left', dy = 0, startEdge = false } = {}) {
    await until('!!'+find(selector), 'Visible sizing target '+selector)
    const target = find(selector)
    await evaluate(target+'.scrollIntoView({block:"nearest",inline:"nearest"})')
    const point = await evaluate(`(()=>{const e=${target},r=e.getBoundingClientRect();
      const hit=(x,y)=>{const n=document.elementFromPoint(x,y);return ${startEdge?'n===e':'e.contains(n)'} ? {x,y} : null};
      const center=hit(r.x+r.width/2,r.y+r.height/2);if(center)return center;
      for(let y=r.top+3;y<r.bottom-2;y+=4){for(let x=r.left+3;x<r.right-2;x+=12){const p=hit(x,y);if(p)return p}}
      return null})()`)
    assert.ok(point,'Pointer hits the intended element '+selector)
    await send('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:which, buttons:which==='right'?2:1, clickCount:1})
    if (dy) await send('Input.dispatchMouseEvent', {type:'mouseMoved', ...point, y:point.y+dy, button:which, buttons:1})
    await send('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, y:point.y+dy, button:which, clickCount:1})
  }
  const targets = [
    ['formHeaderHeight',header,header,18],
    ['toolbarHeight',toolbar,toolbar,18],
    ['actionBarHeight',footer,footer,-20]
  ]
  for (const [name,path] of [['اشخاص','person-brand-lookup.html?toolbar=1'],['نخ','approved-yarns.html'],['انبار','warehouses.html']]) {
    const open = async () => {
      const time = await evaluate('performance.timeOrigin')
      await send('Page.navigate',{url:base+'/tests/'+path})
      await until('performance.timeOrigin!=='+time+' && !!'+find(footer)+' && !!'+find(toolbar),'Loaded form '+name)
    }
    await open()
    const original = {}
    const updated = {}
    for (const [, , measure] of targets) original[measure] = await evaluate(height(measure))
    original[tableHeader] = await evaluate(height(tableHeader))
    await pointer(header+' .form-settings-button')
    await until('!!('+button('ذخیره تنظیمات')+')','Settings opened '+name)
    if (name === 'اشخاص') {
      await pointer(header,{button:'right',startEdge:true})
      await evaluate('document.querySelector("[data-grid-submenu=appearance]").click()')
      await evaluate("Array.from(document.querySelectorAll('.designer-context-submenu button')).find(b=>b.textContent.trim()==='رنگ پس‌زمینه…').click()")
      await until('!!'+find('.excel-color-popover [aria-label="#0070c0"]'),'Header color palette')
      await pointer('.excel-color-popover [aria-label="#0070c0"]')
      await until('getComputedStyle('+find(header)+').backgroundColor==="rgb(0, 112, 192)"','Persons header applies its own color')
    }
    for (const [kind,target,measure,dy] of targets) {
      const initial = await evaluate(height(measure))
      await pointer(target,{startEdge:true})
      await pointer('.operational-region-resize-handle[data-resize-kind="'+kind+'"]'+(kind==='actionBarHeight'?'.is-top':'.is-bottom'),{dy})
      await until(height(measure)+'>='+ (initial+Math.abs(dy)-3),name+' physical '+kind+' resize')
      updated[measure] = await evaluate(height(measure))
    }
    const initialHeader = await evaluate(height(tableHeader))
    const firstHeading = tableHeader+' th[data-column] .column-title'
    await pointer(firstHeading,{button:'right'})
    const grip = '.operational-region-resize-handle[data-resize-kind="headerHeight"]'
    await until('!!'+find(grip),name+' selects column headings')
    await evaluate(find(grip)+'.focus()')
    for(const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
    await until(height(tableHeader)+'>='+ (initialHeader+1.5),name+' column heading height increases')
    updated[tableHeader] = await evaluate(height(tableHeader))
    await evaluate('('+button('ذخیره تنظیمات')+').click()')
    await open()
    for (const [part,size] of Object.entries(updated)) {
      await until('Math.abs('+height(part)+'-'+size+')<=1',name+' saved '+part)
      assert.ok(size>original[part],name+' actual height increased '+part)
    }
    if (name === 'اشخاص') assert.equal(await evaluate('getComputedStyle('+find(header)+').backgroundColor'), 'rgb(0, 112, 192)')
    console.log('PASS operational form header, table toolbar, column headings and action bar resize and persist — '+name)
  }
}
