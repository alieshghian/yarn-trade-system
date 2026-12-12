import assert from 'node:assert/strict'

export function reportToolbarIssues(host) {
  const panel = host?.querySelector('[data-report-toolbar-footer]')
  if (!panel) return ['missing report toolbar']
  const issues = []
  const rect = node => node?.getBoundingClientRect()
  const stripNode = panel.querySelector('.stock-ledger-summary-strip')
  const strip = rect(stripNode)
  const searchNode = panel.querySelector('.grid-search-panel')
  const search = rect(searchNode)
  const inputNode = searchNode?.querySelector('input[type=search]')
  const input = rect(inputNode)
  const reverse = rect(searchNode?.querySelector('.grid-search-reverse'))
  const options = rect(searchNode?.querySelector('.grid-search-options'))
  const controls = rect(panel.querySelector('.report-toolbar-bottom-controls'))
  const datesNode = panel.querySelector('[data-report-row-id="stock-ledger-filters"]')
  const dates = rect(datesNode)
  const titleNode = panel.querySelector('.grid-title-area h2')
  const title = rect(titleNode)
  if (!strip || !search || !input || !reverse || !options || !controls || !dates || !title)
    return ['missing dates, heading, search, movement controls, or totals']
  const scale = panel.getBoundingClientRect().width / panel.offsetWidth || 1
  const tolerance = 1.5 * scale
  const center = box => (box.top + box.bottom) / 2
  const overlap = (a,b) => a.left < b.right-tolerance && b.left < a.right-tolerance &&
    a.top < b.bottom-tolerance && b.top < a.bottom-tolerance
  const bounds = rect(panel)
  const fits = (box, parent) => box.height>0 && box.top>=parent.top-tolerance && box.bottom<=parent.bottom+tolerance
  const rtl = panel.dataset.toolbarDirection === 'rtl'
  const rtlSearch = getComputedStyle(searchNode).direction === 'rtl'
  const gap = rtlSearch ? input.left-reverse.right : reverse.left-input.right
  if (Math.abs(gap-2*scale)>tolerance || Math.abs(center(reverse)-center(input))>tolerance)
    issues.push('reverse button is not beside and centered on search: ' + [gap,center(reverse)-center(input)])
  if (options.top < input.bottom-tolerance)
    issues.push('search modes must be below the input')
  const modes = [...searchNode.querySelectorAll('input[type=radio]')].map(rect)
  if (modes.length!==3 || modes.some(box=>!fits(box,options))) issues.push('all three search modes must be visible')
  if (![strip,search,controls].every(box=>fits(box,bounds)) ||
    Math.min(search.top,controls.top)<dates.bottom-tolerance || overlap(search,controls) || overlap(reverse,controls))
    issues.push('footer controls are clipped or overlap dates or one another')
  if (rtlSearch && (overlap(options,controls) ||
    (Math.abs(search.bottom-controls.bottom)<12*scale && search.left-controls.right<18*scale)))
    issues.push('movement controls are too close to the search or reverse button')
  const stacked = panel.hasAttribute('data-report-footer-stack')
  if (stacked ? Math.min(search.top,controls.top)<strip.bottom-tolerance :
    Math.abs(options.bottom-strip.bottom-5*scale)>2*scale)
    issues.push('search modes and totals do not follow the shared bottom alignment: ' + [stacked,options.bottom-strip.bottom])
  const datesParts = [...datesNode.querySelectorAll('.designer-input-part,.designer-label-part,.laboratory-calendar-label')].map(rect)
  if (datesParts.some(box=>overlap(box,title))) issues.push('dates overlap the heading')
  const contentWidth = panel.clientWidth-parseFloat(getComputedStyle(panel).paddingLeft)-parseFloat(getComputedStyle(panel).paddingRight)
  if (rtl && contentWidth>=1201) {
    const captions = [...datesNode.querySelectorAll('.laboratory-calendar-label')].map(rect)
    if (captions.length<2 || captions.some(box=>Math.abs(box.top-title.top)>14*scale))
      issues.push('date captions are not on the heading line: ' + captions.map(box=>box.top-title.top))
  }
  const allAnchors = [...stripNode.querySelectorAll('[data-total-anchor]:not([hidden])')]
  const amounts = allAnchors.filter(node=>node.hasAttribute('data-stock-total'))
  const labels = allAnchors.find(node=>node.dataset.totalAnchor==='labels')
  if (!allAnchors.length) issues.push('no visible total anchors')
  for (const anchor of allAnchors) {
    const box = rect(anchor)
    for (const field of [...anchor.children].map(rect)) {
      if (!fits(field,strip) || field.left<box.left-tolerance || field.right>box.right+tolerance ||
        overlap(field,search) || overlap(field,controls) ||
        allAnchors.some(other=>other!==anchor && [...other.children].map(rect).some(item=>overlap(field,item))))
        issues.push('a total is clipped or overlaps another footer control: '+anchor.dataset.totalAnchor)
    }
  }
  for (const item of amounts) {
    const column = rect(host.querySelector('th[data-column="'+item.dataset.stockTotal+'"]'))
    const box = rect(item)
    if (!column || Math.abs(box.left-column.left)>tolerance || Math.abs(box.right-column.right)>tolerance)
      issues.push('amounts do not follow the resized column: '+item.dataset.stockTotal)
  }
  if (amounts.length) {
    const positions=amounts.map(rect)
    const amountLeft=Math.min(...positions.map(box=>box.left))
    const amountRight=Math.max(...positions.map(box=>box.right))
    const room=Math.max(amountLeft-strip.left,strip.right-amountRight)
    if (room >= 100*scale && !labels?.hasAttribute('data-adjacent-total-labels'))
      issues.push('total labels must use the space beside the amount fields')
  }
  if (labels?.hasAttribute('data-adjacent-total-labels') && amounts.length) {
    const before = labels.dataset.adjacentTotalLabels==='before'
    const sorted = amounts.map(rect).sort((a,b)=>before?a.left-b.left:b.right-a.right)
    const box = rect(labels)
    const distance = before ? sorted[0].left-box.right : box.left-sorted[0].right
    if (Math.abs(distance-6*scale)>tolerance) issues.push('total label gap changed: '+distance)
    for (const [index,label] of [...labels.children].entries())
      if (Math.abs(center(rect(label))-center(rect(amounts[0].children[index])))>tolerance)
        issues.push('total label is not vertically centered: '+index)
  }
  for (const node of [titleNode,searchNode.querySelector('.grid-search-options label'),labels].filter(Boolean))
    if (getComputedStyle(node).userSelect!=='none') issues.push('static toolbar text is selectable')
  if (getComputedStyle(inputNode).userSelect!=='text') issues.push('editable search text cannot be selected')
  return issues
}

export async function verifyReportToolbarDrag(evaluate, send, dialog) {
  const point = await evaluate(`(()=> {
    const title=(${dialog}).querySelector('[data-report-toolbar-footer] .grid-title-area h2').getBoundingClientRect()
    getSelection()?.removeAllRanges()
    return { x: title.left+4, y:(title.top+title.bottom)/2, end:title.right-4 }
  })()`)
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:point.x,y:point.y})
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.end,y:point.y})
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.end,y:point.y})
  assert.equal(await evaluate('getSelection()?.toString() ?? ""'),'','dragging across the toolbar must not select static text')
}

export async function verifyCalendarLockBadge(evaluate, send, until, switches, whileLocked) {
  const state = `Array.from(${switches}, button => {
    const lock = button.querySelector('.laboratory-date-order-lock')
    const bounds = button.getBoundingClientRect()
    const badge = lock?.getBoundingClientRect()
    const style = lock && getComputedStyle(lock)
    const scale = bounds.width / button.offsetWidth || 1
    return { locked: button.dataset.orderLocked==='true', box:[bounds.width,bounds.height],
      hasBadge: Boolean(lock), smallYellowCorner: Boolean(badge && style &&
       Math.abs(badge.width-12*scale)<1 && Math.abs(badge.height-12*scale)<1 &&
       Math.abs(badge.top-bounds.top+4*scale)<1.5 && badge.bottom>bounds.top+5*scale &&
       Math.abs(badge.left-bounds.left)<4*scale &&
       style.color==='rgb(202, 138, 4)' && style.pointerEvents==='none' &&
       lock.getAttribute('aria-hidden')==='true') }
  })`
  const initial = await evaluate(state)
  assert.ok(initial.length>0 && initial.every(button=>!button.locked&&!button.hasBadge),'unlocked date switches hide the lock badge')
  const hold = async locked => {
    await evaluate(`Array.from(${switches})[0].focus()`)
    const key={key:'Enter',code:'Enter',windowsVirtualKeyCode:13}
    await send('Input.dispatchKeyEvent',{type:'keyDown',...key})
    try {
      await until(`(${state}).every(button=>button.locked===${locked})`, 'date switch lock state changes after holding Enter')
    } finally {
      await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
    }
  }
  await hold(true)
  const locked = await evaluate(state)
  assert.ok(locked.every(button=>button.smallYellowCorner),JSON.stringify(locked))
  assert.deepEqual(locked.map(button=>button.box),initial.map(button=>button.box),'the lock leaves switch geometry unchanged')
  if (whileLocked) await whileLocked()
  assert.ok((await evaluate(state)).every(button=>button.locked),'the page retains its own lock')
  await hold(false)
  const unlocked = await evaluate(state)
  assert.ok(unlocked.every(button=>!button.hasBadge),'unlocking removes the badge')
  console.log('PASS the date switch shows a compact yellow lock badge only while locked')
}
