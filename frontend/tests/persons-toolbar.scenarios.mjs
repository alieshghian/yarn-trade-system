import assert from 'node:assert/strict'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { worksheet } from './approved-operational-tools.scenarios.mjs'

export async function checkPersonsToolbar({ base, send, evaluate, until, profile }) {
  const url = base + '/tests/person-brand-lookup.html?toolbar=1'
  const panel = '.active .persons-page'
  const field = panel + ' input[data-field="personCode"]'
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`
  const button = label => `[...document.querySelectorAll('button,summary,[role=button],[role=menuitem]')].find(e=>e.getClientRects().length&&(e.getAttribute('aria-label')===${JSON.stringify(label)}||e.textContent.trim()===${JSON.stringify(label)}))`
  async function mouse(expression, button = 'left') {
    await until(`!!(${expression})`, 'Available control: ' + expression)
    await evaluate(`(${expression}).scrollIntoView({block:'nearest',inline:'nearest'})`)
    for (let attempt = 0; attempt < 4; attempt++) {
      const point = await evaluate(`(async()=>{await new Promise(requestAnimationFrame);const e=${expression};const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
      const { x, y } = point
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      const hits = await evaluate(`(async()=>{await new Promise(requestAnimationFrame);return !!(${expression})?.contains(document.elementFromPoint(${x},${y}))})()`)
      if (!hits) continue
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 })
      return
    }
    assert.fail('Pointer does not hit intended control: ' + expression)
  }
  const click = label => mouse(button(label))
  const snapshot = async suffix => {
    if (!process.env.PERSONS_SCREENSHOTS) return
    const image = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(process.env.PERSONS_SCREENSHOTS + '-' + suffix + '.png', Buffer.from(image.data, 'base64'))
  }
  const load = async () => {
    const previousDocument = await evaluate('({ timeOrigin: performance.timeOrigin, url: location.href })')
    if (previousDocument.url === url) await send('Page.reload')
    else await send('Page.navigate', { url })
    await until(`performance.timeOrigin!==${previousDocument.timeOrigin}&&location.href===${JSON.stringify(url)}&&!!${find(panel + ' tr[data-record-id]')}`, 'Synthetic Persons loaded')
  }
  const select = async (selector, value) => evaluate(`(()=>{const e=${find(selector)};e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));return e.value})()`)
  const selected = () => evaluate(`${find(panel + ' tr.is-selected')}?.dataset.recordId`)
  const rect = () => evaluate(`(()=>{const r=${find(panel + ' .person-grid-panel')}.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()`)
  const visibleTableHeight = () => evaluate(`(()=>{const r=${find(panel + ' .base-grid-table-wrap')}.getBoundingClientRect();return Math.min(innerHeight,r.bottom)-Math.max(0,r.top)})()`)
  const appearance = () => evaluate(`(()=>{const s=getComputedStyle(${find(field)});return [s.fontFamily,s.fontSize,s.color,s.backgroundColor]})()`)
  const appearanceMenu = async (group, command) => {
    await mouse(find(field), 'right')
    await mouse(find(`.designer-context-menu [data-grid-submenu="${group}"]`))
    await click(command)
  }

  await load()
  const missing = await evaluate(`['columns','expand','export','reset'].filter(part=>!document.querySelector('.persons-shared-grid :is([data-toolbar-part="'+part+'"],[data-grid-tool="'+part+'"]) svg'))`)
  await mouse(find(panel + ' .form-settings-button'))
  const appearanceAvailable = await evaluate(`!!(${button('ذخیره تنظیمات')})`)
  assert.deepEqual({ missing, appearanceAvailable }, { missing: [], appearanceAvailable: true }, 'Approved toolbar icons and appearance entry')
  await click('خروج بدون ذخیره')
  const search = find(panel + ' input[type="search"]')
  const physicalKey = async (key, keyCode) => {
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:keyCode})
  }
  assert.ok(await evaluate(search + '!==null'), 'Shared Persons global search exists')
  await evaluate(`${find(panel + ' .base-grid-table-wrap')}.focus()`)
  await physicalKey('F1',112)
  await until(`document.activeElement===${search}`, 'Persons F1 focuses actual search')
  await send('Input.insertText',{text:'1'})
  const total = count => `document.querySelector('${panel} [data-toolbar-part=counter]').textContent.includes('از ${count} رکورد')`
  await until(total(13), 'Persons starts-with search results')
  await mouse(find(panel + ' [data-toolbar-part="searchOption:contains"] input'))
  await until(total(21), 'Persons contains search results')
  await mouse(find(panel + ' [data-toolbar-part="searchOption:exact"] input'))
  await until(total(0), 'Persons exact search results')
  await mouse(find(panel + ' [data-toolbar-part=searchReverse] button'))
  await until(total(102), 'Persons reverse returns complementary result')
  await load()
  console.log('PASS Persons shared F1 and all search modes enforce remote query semantics')
  await mouse(find(panel + ' tr[data-record-id="person-4"] td'))
  await until(`${find(panel + ' tr.is-selected')}?.dataset.recordId==='person-4'`, 'Selected row')
  await snapshot('toolbar')
  await click('ستون‌ها')
  await mouse("Array.from(document.querySelectorAll('.grid-column-visibility-list label')).find(e=>e.textContent.trim()==='تلفن')?.querySelector('input')")
  await until(`!${find(panel + ' th[data-column="phone"]')}`, 'Phone column hidden')
  await click('ستون‌ها')
  await until(`!${find('.grid-column-visibility-list')}`, 'Column menu closed')
  console.log('PASS Persons column visibility changes only the selected column')
  await evaluate('(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return true})()')
  const before = await rect()
  const beforeTable = await visibleTableHeight()
  await click('بزرگ کردن فرم')
  await until(`${find(panel + ' [data-toolbar-part="expand"] button')}?.getAttribute('aria-pressed')==='true'`, 'Grid expanded')
  assert.ok(await visibleTableHeight() > beforeTable, 'Expanded grid has more visible table space')
  await until(`${find(panel + ' tr.is-selected')}?.dataset.recordId==='person-4'`, 'Expanded grid retains selected row')
  assert.equal(await selected(), 'person-4')
  await snapshot('maximized')
  await click('کوچک کردن فرم')
  await until(`${find(panel + ' [data-toolbar-part="expand"] button')}?.getAttribute('aria-pressed')==='false'`, 'Grid restored')
  await until(`${find(panel + ' tr.is-selected')}?.dataset.recordId==='person-4'`, 'Restored grid retains selected row')
  assert.deepEqual(await rect(), before, 'Restored panel dimensions')
  assert.equal(await visibleTableHeight(), beforeTable, 'Restored visible table geometry')
  assert.equal(await selected(), 'person-4')
  assert.equal(await evaluate(`!!${find(panel + ' th[data-column="phone"]')}`), false)
  console.log('PASS Persons maximize and restore retain the selected row and grid preferences')

  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: profile }, true)
  await click('خروجی اکسل')
  let file
  for (let deadline = Date.now() + 10_000; !file && Date.now() < deadline;) {
    file = (await readdir(profile)).find(name => name.endsWith('.xlsx'))
    if (!file) await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(file, 'Chrome downloaded the Excel workbook')
  const xml = worksheet(await readFile(join(profile, file)))
  assert.match(xml, /PERSON-101<\/t>/, 'Server-paged export includes the second page')
  assert.match(xml, /PERSON-4<\/t>/, 'Export includes visible person data')
  assert.doesNotMatch(xml, /تلفن<\/t>|02112345678/, 'Hidden column and values are excluded')
  assert.equal(await selected(), 'person-4', 'Export preserves selection')
  console.log('PASS Persons Excel contains both pages and excludes hidden columns')

  const filterTrigger = find(panel + ' th[data-column="personCode"] .excel-filter-trigger')
  const clear = button('پاک کردن فیلترها')
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      const text = key === 'Enter' && type === 'keyDown' ? '\r' : undefined
      await send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode, text})
    }
  }
  console.log('PASS Persons filter reset by button and F8 preserves scope, order and columns')
  assert.equal(await evaluate(`${clear}.disabled`), true)
  await mouse(find(panel + ' th[data-column="personCode"] .column-title'))
  const sort = await evaluate(`${find(panel + ' th[data-column="personCode"]')}.getAttribute('aria-sort')`)
  for (const method of ['button', 'F8']) {
    await mouse(filterTrigger)
    await until(`!!${find('.excel-filter-menu')}`, 'Open Persons column filter for ' + method)
    await until(`[...document.querySelectorAll('.filter-values label')].some(e=>e.textContent.trim()==='PERSON-4')`, 'Remote distinct codes for ' + method)
    await evaluate(`[...document.querySelectorAll('.filter-values label')].find(e=>e.textContent.trim()==='PERSON-4').querySelector('input').click()`)
    await mouse(find('.filter-actions .primary'))
    await until(`!${clear}.disabled && !document.querySelector('${panel} tr[data-record-id="person-4"]') && document.querySelector('.grid-toolbar').textContent.includes('از 101 رکورد')`, 'Excluded a code from full server results')
    if (method === 'button') await mouse(clear)
    else {
      await mouse(filterTrigger)
      await until(`!!${find('.excel-filter-menu')}`, 'Open filter menu before F8')
      await evaluate(`${find('.filter-value-search')}.focus()`)
      await key('F8', 119)
    }
    await until(`${clear}.disabled && !${find('.excel-filter-menu')} && document.querySelector('.grid-toolbar').textContent.includes('از 102 رکورد')`, 'All records restored')
    assert.equal(await evaluate(`!!${find(panel + ' th[data-column="phone"]')}`), false, 'Reset preserves hidden columns')
    assert.equal(await evaluate(`${find(panel + ' th[data-column="personCode"]')}.getAttribute('aria-sort')`), sort, 'Reset preserves sorting')
  }

  const unrelatedField = panel + ' input[data-field="lastName"]'
  const unrelatedFont = 'getComputedStyle(' + find(unrelatedField) + ').fontFamily'
  const unrelatedBefore = await evaluate(unrelatedFont)
  const initial = await appearance()
  await mouse(find(panel + ' .form-settings-button'))
  await appearanceMenu('text', 'تنظیم قلم…')
  await select('.operational-font-dialog select[aria-label="قلم"]', 'georgia')
  await select('.operational-font-dialog select[aria-label="اندازه"]', '24')
  await click('تأیید')
  assert.match((await appearance())[0], /Georgia/i, 'Personal font preview changes the selected control')
  assert.equal(await evaluate(unrelatedFont), unrelatedBefore, 'Personal font in preview leaves adjacent field alone')
  await click('خروج بدون ذخیره')
  assert.deepEqual(await appearance(), initial, 'Exit without saving restores the original font')
  await load()
  assert.deepEqual(await appearance(), initial, 'Discarded font does not reappear after reload')
  console.log('PASS Persons personal font preview is target scoped and discarded changes stay absent after reload')
  await mouse(find(panel + ' .form-settings-button'))
  await appearanceMenu('text', 'تنظیم قلم…')
  await snapshot('font')
  assert.equal(await select('.operational-font-dialog select[aria-label="قلم"]', 'georgia'), 'georgia')
  assert.equal(await select('.operational-font-dialog select[aria-label="اندازه"]', '24'), '24')
  await click('تأیید')
  await appearanceMenu('text', 'رنگ متن…')
  await mouse(find('.excel-color-popover [aria-label="#0070c0"]'))
  await until(`!${find('.excel-color-popover')} && getComputedStyle(${find(field)}).color==='rgb(0, 112, 192)'`, 'Text color commits before background settings')
  await appearanceMenu('appearance', 'رنگ پس‌زمینه…')
  await mouse(find('.excel-color-popover [aria-label="#ffff00"]'))
  const expected = await appearance()
  assert.match(expected[0], /Georgia/i)
  assert.deepEqual(expected.slice(1), ['24px', 'rgb(0, 112, 192)', 'rgb(255, 255, 0)'])
  await snapshot('appearance')
  await click('ذخیره تنظیمات')
  await load()
  assert.deepEqual(await appearance(), expected)
  assert.equal(await evaluate(unrelatedFont), unrelatedBefore, 'Saved font remains scoped to the selected field')
  await evaluate("sessionStorage.setItem('currentUser','toolbar-other-viewer')")
  await load()
  assert.deepEqual(await appearance(), initial, 'Appearance is isolated by user')
  await mouse(find(panel + ' .form-settings-button'))
  await until(`!!(${button('ذخیره تنظیمات')})`, 'Another authorized viewer can edit their own appearance')
  await click('خروج بدون ذخیره')
  await evaluate("sessionStorage.setItem('currentUser','toolbar-denied')")
  await load()
  assert.equal(await evaluate(`!!${find(panel + ' button[aria-label="تنظیمات فرم"]')}`), false, 'Appearance requires access to Persons')
  await evaluate("sessionStorage.removeItem('currentUser')")
  await load()
  assert.deepEqual(await appearance(), expected, 'Original viewer preferences remain intact')
  console.log('PASS Persons appearance persists after reload and is permission and account scoped')

  await click('میان‌برهای صفحه‌کلید')
  const shortcut = button('میان‌برهای صفحه‌کلید')
  await until(`${shortcut}.getAttribute('aria-expanded')==='true'`, 'Shortcuts open')
  await evaluate(`${find('.shortcut-settings select')}.focus()`)
  await key('Escape', 27)
  assert.equal(await evaluate(`${shortcut}===document.activeElement && ${shortcut}.getAttribute('aria-expanded')==='false'`), true, 'Escape dismisses and returns focus')
  await click('میان‌برهای صفحه‌کلید')
  await mouse(find(panel + ' [data-form-document-header] .laboratory-banner-title strong'))
  assert.equal(await evaluate(`${shortcut}.getAttribute('aria-expanded')`), 'false', 'Outside pointer dismisses')
  await evaluate(`${shortcut}.focus()`)
  await key('Enter', 13)
  await until(`${shortcut}.getAttribute('aria-expanded')==='true'`, 'Enter opens shortcuts')
  assert.equal(await select('.shortcut-settings select', 'F7'), 'F7')
  await click('میان‌برهای صفحه‌کلید')
  assert.equal(await evaluate(`${shortcut}.getAttribute('aria-expanded')`), 'false', 'Trigger toggles open popup closed')
  console.log('PASS Persons shortcut popup dismisses by Escape, outside pointer and trigger')
  assert.equal(await evaluate(`[...document.querySelectorAll('${panel} .shortcut-bar button')].length`), 8)
  await evaluate(`${find(panel + ' .base-grid-table-wrap')}.focus()`)
  await key('F7', 118)
  await until(`${find(panel)}?.dataset.recordPresentation==='entry'`, 'Configured F7 enters create mode')
  await click('Escانصراف')
  await load()
  await click('میان‌برهای صفحه‌کلید')
  assert.equal(await evaluate(`${find('.shortcut-settings select')}.value`), 'F7')
  assert.equal(await select('.shortcut-settings select', 'Space'), 'Space')
  await click('میان‌برهای صفحه‌کلید')
  console.log('PASS Persons configured shortcut invokes create and survives reload')

  const notes = find(panel + ' [data-field="notes"]')
  const noteText = 'Approved synthetic note roundtrip'
  await mouse(find(panel + ' tr[data-record-id="person-4"] td'))
  await until(`${find(panel + ' tr.is-selected')}?.dataset.recordId==='person-4'`, 'Synthetic person selected for edit')
  await key('Insert', 45)
  await until(`${notes} && !${notes}.disabled`, 'Person notes editable')
  await evaluate(`${notes}.focus();${notes}.select()`)
  await send('Input.insertText', {text:noteText})
  await until(`${notes}.value===${JSON.stringify(noteText)}`, 'Person note typed')
  await key('F3', 114)
  await until(`${notes}.disabled`, 'F3 saved the edited person')
  await load()
  await until(`${find(panel + ' tr.is-selected')}?.dataset.recordId==='person-4'`, 'Reload selected the saved person')
  assert.equal(await evaluate(`${notes}.value`), noteText, 'Person note survived API Save and page reload')
  console.log('PASS Persons note persists through F3 Save and API reload')
  console.log('PASS Persons icon toolbar, paged XLSX, saved appearance, user isolation and keyboard shortcuts')
}
