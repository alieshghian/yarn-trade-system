import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import toolbarContract from '../global-trade/gridToolbarActions.json' with { type: 'json' }

const base = process.env.PRICING_FORM_TEST_URL ?? 'http://127.0.0.1:5299'
test.use({ channel: 'msedge', viewport: { width: 1500, height: 950 } })

async function seedOrganizationLayout(page, path, form, read) {
  await page.route(url => url.pathname === path, async route => {
    if (route.request().resourceType() !== 'document' || route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const html = await response.text()
    const json = JSON.stringify({ canPublish: true, organization: read() }).replaceAll('&','&amp;').replaceAll('<','&lt;')
    const seed = new RegExp('(<template data-record-layout-seed="' + form + '">)[^<]*(</template>)')
    await route.fulfill({ response, body: html.replace(seed, (_match, open, close) => open + json + close) })
  })
}

async function openOperationalSettings(page) {
  const form = page.locator('#production-estimate')
  await form.locator('.record-editor-heading .form-gear').click()
  await form.getByRole('button', {name:'تنظیمات عملیاتی', exact:true}).click()
  return form.locator('#production-cycle-settings')
}

async function setWeftCycleMode(page, manual) {
  const mock = async route => {
    const body = new URLSearchParams(route.request().postData())
    expect(body.get('requireEnteredCycle')).toBe(String(manual))
    await route.fulfill({json:{capacity:Number(body.get('capacity')), requireEnteredCycle:manual,
      requireFixedPlanPicks:body.get('requireFixedPlanPicks') === 'true'}})
  }
  await page.route(/handler=CycleSettings/, mock)
  try {
    const dialog = await openOperationalSettings(page)
    await dialog.locator('#production-cycle-mode').selectOption(String(manual))
    await dialog.locator('[data-cycle-settings-save]').click()
    await expect(dialog).toBeHidden()
  } finally {
    await page.unroute(/handler=CycleSettings/, mock)
  }
}

async function expectWeftAnchored(page) {
  await expect.poll(() => page.locator('.production-yarn-layout').evaluate(layout => {
    const first = layout.querySelector('[data-weft-row] [data-production-yarn-picker]')
    const count = layout.querySelector('#production-toggle-beam')
    return first && count ? Math.abs(first.getBoundingClientRect().top - count.getBoundingClientRect().top) : Infinity
  })).toBeLessThan(1)
}

test.beforeEach(async ({ page }) => {
  const staged = process.env.PRICING_FORM_GATE_ASSETS
  if (!staged) return
  await page.route(base + '/laboratory-grid/**', route => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1)
    const path = join(staged, file)
    return existsSync(path) ? route.fulfill({ path }) : route.continue()
  })
  const stylesheet = process.env.PRICING_FORM_GATE_STYLESHEET
  if (stylesheet) await page.route(base + '/css/site.css*', route => route.fulfill({ path: stylesheet }))
  const scripts = process.env.PRICING_FORM_GATE_SCRIPTS
  if (scripts) await page.route(base + '/js/**', route => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1)
    const path = join(scripts, file)
    return existsSync(path) ? route.fulfill({ path }) : route.continue()
  })
})

test('default Persian text uses bundled Vazirmatn @form-gate', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis')
  await page.locator('body').evaluate(element=>{
    const sample=document.createElement('span')
    sample.setAttribute('data-font-test','')
    sample.textContent='آزمایش فونت فارسی ۱۲۳'
    element.append(sample)
  })
  expect(await page.locator('[data-font-test]').evaluate(element=>
    getComputedStyle(element).fontFamily.split(',')[0].replace(/["']/g,'').trim())).toBe('Vazirmatn')
  await page.evaluate(()=>document.fonts.load('400 16px Vazirmatn','آزمایش فونت فارسی'))
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const {root}=await cdp.send('DOM.getDocument')
  const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'[data-font-test]'})
  const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId})
  expect(fonts).toEqual(expect.arrayContaining([expect.objectContaining({familyName:'Vazirmatn',isCustomFont:true})]))
  expect(await page.evaluate(()=>performance.getEntriesByType('resource').some(entry=>{
    const url=new URL(entry.name)
    return url.origin===location.origin && /vazirmatn[^/]*\.woff2$/i.test(url.pathname)
  }))).toBe(true)
})

test('native search fields share the inline typing button and preserve focus', async ({page}) => {
  await page.goto(base + '/AuditLogs')
  const search = page.locator('input#Search[type="search"]')
  const language = search.locator('..').locator('.record-language')
  const normalColor = await search.evaluate(field => getComputedStyle(field).backgroundColor)
  await expect(search).not.toBeFocused()
  await expect(language).toHaveText('EN')
  await language.click()
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('background-color', 'rgb(255, 255, 224)')
  await search.press('KeyA')
  await expect(search).toHaveValue('a')
  await search.press('Alt')
  await search.press('KeyA')
  await expect(search).toHaveValue('aش')
  await search.blur()
  await expect(search).toHaveCSS('background-color', normalColor)
})

test('a populated search selects on click, Tab and F1 and accepts uninterrupted typing', async ({page}) => {
  await page.goto(base + '/Analyses?Query=2186&embedded=1')
  const search = page.locator('[data-pricing-search-field] input')
  await expect(search).toHaveValue('2186')
  const selection = () => search.evaluate(input => [input.selectionStart, input.selectionEnd])
  await search.click()
  await expect.poll(selection).toEqual([0,4])
  await search.click({position:{x:50,y:18}})
  await expect.poll(async () => {const [from,to] = await selection(); return from === to}).toBe(true)
  await search.press('Shift+Tab')
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()
  await expect.poll(selection).toEqual([0,4])
  await search.blur()
  await page.keyboard.press('F1')
  await expect(search).toBeFocused()
  await expect.poll(selection).toEqual([0,4])
  await search.pressSequentially('385', {delay:80})
  await expect(search).toHaveValue('385')

  await page.goto(base + '/FabricCatalog')
  const gridSearch = page.locator('.base-grid-boundary .grid-search-control input[type="search"]').first()
  await gridSearch.fill('ساتن')
  await gridSearch.blur()
  await gridSearch.click()
  await expect.poll(() => gridSearch.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([0,4])
})

test('shared catalog toolbar follows the versioned grid contract', async ({ page }) => {
  await page.goto(base + '/FabricCatalog')
  const grid = page.locator('[data-table-tools="'+toolbarContract.version+'"]').first()
  await expect(grid).toBeVisible()
  const tools = {
    clearFilters: grid.locator('[data-grid-tool=clearFilters]'),
    columns: grid.locator('.grid-columns-slot summary'),
    expand: grid.locator('.grid-expand-toggle'),
    pdf: grid.locator('[data-grid-tool=pdf]'),
    print: grid.locator('[data-grid-tool=print]'),
    excel: grid.locator('[data-grid-tool=excel]'),
  }
  const positions = await Promise.all(toolbarContract.order.map(async key => {
    await expect(tools[key]).toBeVisible()
    return (await tools[key].boundingBox()).x
  }))
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
  await expect(tools.clearFilters).toBeDisabled()
  await expect(grid.locator('[data-grid-tool=resetView]')).toHaveCount(0)
  for (const [index, count] of [[0, 1], [1, 2]]) {
    await grid.locator('thead .excel-filter-trigger').nth(index).click()
    await page.locator('.filter-values > label input').first().click()
    await page.locator('.filter-actions .primary').click()
    await expect(tools.clearFilters.locator('.grid-filter-count')).toHaveText(count.toLocaleString('fa'))
  }
  await tools.clearFilters.click()
  await expect(tools.clearFilters).toBeDisabled()
  await expect(grid.locator('[data-grid-tool=resetView]')).toHaveCount(0)
  for (const [key, suffix] of [['pdf', '.pdf'], ['excel', '.xlsx']]) {
    const download = page.waitForEvent('download')
    await tools[key].click()
    expect((await download).suggestedFilename()).toMatch(new RegExp(suffix.replace('.', '\\.')+'$'))
  }
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const frame = document.querySelector('iframe[aria-hidden=true]')
      if (!frame?.contentWindow) return
      observer.disconnect()
      frame.contentWindow.print = () => {
        document.documentElement.dataset.toolbarPrinted = String(!!frame.contentDocument.querySelector('table tbody tr'))
        frame.contentWindow.dispatchEvent(new Event('afterprint'))
      }
    })
    observer.observe(document.body, { childList: true })
  })
  await tools.print.click()
  await expect(page.locator('html')).toHaveAttribute('data-toolbar-printed','true')
})

async function expectOperationalTypography(container) {
  const checks = [
    ['table :is(thead th, tbody td, tfoot th, tfoot td), .base-grid-table .column-title', 15],
    ['input[type="search"], .temporary-price-picker .production-choice-trigger', 15.26],
    ['aside :is(.product-list__item > strong, .temporary-material-control > span, .temporary-price-settings label > span)', 14],
    ['aside :is(.product-list__item > small, .temporary-material-control > small)', 12.6],
    ['aside :is(label, .form-control, .form-select):not(.system-date-field *, [type="search"])', 14],
    ['.record-workbench-fields :is(.form-control, .form-select):not(.system-date-field *, [type="search"])', 14]
  ]
  for (const [selector, minimum] of checks) {
    const undersized = await container.locator(selector).evaluateAll((elements, floor) =>
      elements.filter(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible')
        .map(element => ({text: element.textContent.trim().slice(0, 60), size: parseFloat(getComputedStyle(element).fontSize)}))
        .filter(item => item.size > 0 && item.size < floor - 0.01), minimum)
    expect(undersized, selector).toEqual([])
  }
}

const formsWithSearch = new Set([
  '/Analyses', '/AuditLogs', '/CustomerProductAssignments', '/CustomerPrices', '/CustomerPanel',
  '/Customers', '/FabricCatalog', '/FactoryPrices', '/MaterialUsage', '/Materials', '/PriceSnapshots',
  '/ProductionAnalysis', '/QuickPrice', '/TemporaryPrice', '/ServiceCatalog'
])

const recordFormGrids = new Map([
  ['/FabricCatalog', '#production-catalog-grid'],
  ['/Materials', '#yarn-catalog-grid'],
  ['/ProductionAnalysis', '#production-workbench-grid'],
  ['/ServiceCatalog', '#service-catalog-grid'],
])

async function expectMountedRecordForm(scope, path) {
  const selector = recordFormGrids.get(path)
  if (!selector) return
  await expect(scope.locator('.record-workbench-editor .record-editor-surface').first()).toBeVisible()
  await expect(scope.getByRole('button', {name:'تنظیمات فرم', exact:true}).first()).toBeVisible()
  await expect(scope.locator(selector + ' .base-grid-table thead')).toBeVisible()
  await expect(scope.locator(selector + ' .base-grid-table tbody tr[data-row-index]:not([aria-busy=true])').first()).toBeVisible()
}

async function expectApplicationInteractionScope(page, hasSearch) {
  await expect(page.locator('body')).toHaveCSS('user-select', 'none')
  if (hasSearch) {
    await expect(page.locator('input[type="search"]:visible:enabled:not([readonly]), [data-app-search-choice] button.production-choice-trigger:visible').first()).toBeVisible()
  }
  const shortcuts = await page.evaluate(() => {
    const body = document.body
    body.tabIndex = -1
    body.focus()
    const select = new Event('selectstart', {bubbles:true,cancelable:true})
    const target = document.querySelector('[data-app-main-panel]') ?? document.querySelector('main') ?? body
    target.dispatchEvent(select)
    const all = new KeyboardEvent('keydown', {key:'a',ctrlKey:true,bubbles:true,cancelable:true})
    const search = new KeyboardEvent('keydown', {key:'F1',code:'F1',bubbles:true,cancelable:true})
    body.dispatchEvent(all)
    body.dispatchEvent(search)
    return { select:select.defaultPrevented, all:all.defaultPrevented, help:search.defaultPrevented }
  })
  expect(shortcuts).toEqual({select:true,all:true,help:true})
  const focused = page.locator(':focus')
  if (hasSearch) await expect(focused).toHaveAttribute('type','search')
  else await expect(page.locator('body')).toBeFocused()
}

for (const route of [
  '/Analyses', '/AuditLogs', '/CustomerProductAssignments', '/CustomerPrices',
  '/CustomerPanel', '/Customers', '/FabricCatalog', '/FactoryPrices',
  '/MaterialUsage', '/Materials', '/PriceSnapshots', '/ProductGroups',
  '/ProductionAnalysis', '/ProductionYarns', '/ProfitTiers', '/QuickPrice', '/Roles',
  '/Settings', '/ServiceCatalog', '/TemporaryPrice?ProductCode=3831Z3', '/Users', '/WasteTiers'
]) {
  test(`operational form loads ${route}`, async ({ page }) => {
    const response = await page.goto(base + route)
    expect(response?.ok()).toBe(true)
    expect(new URL(page.url()).pathname).not.toMatch(/^\/(Login|Error)$/)
    await expect(page.locator('main').first()).toBeVisible()
    await expectMountedRecordForm(page, new URL(route, base).pathname)
    for(const date of await page.locator('.system-date-field:visible, input[type="date"]:visible').all()){
      const color=await date.evaluate(element=>getComputedStyle(element).backgroundColor)
      expect(['rgb(216, 216, 216)','rgb(255, 255, 224)']).not.toContain(color)
    }
    const browseLists = page.locator('[data-record-mode="browse"] .record-workbench-fields .pricing-value-list .person-number-control:visible')
    for (const list of await browseLists.all()) {
      await expect(list).toHaveCSS('background-color', 'rgb(246, 249, 250)')
      await expect(list).toHaveCSS('border-top-color', 'rgb(203, 219, 232)')
      await expect(list.locator('.number-chevron')).toBeHidden()
    }
    await expectOperationalTypography(page.locator('[data-app-main-panel]'))
    await expectApplicationInteractionScope(page, formsWithSearch.has(new URL(route, base).pathname))
    const embeddedUrl = new URL(route, base)
    embeddedUrl.searchParams.set('embedded', '1')
    const embedded = await page.goto(embeddedUrl.href)
    expect(embedded?.ok()).toBe(true)
    await expectMountedRecordForm(page, embeddedUrl.pathname)
    await expectOperationalTypography(page.locator('[data-app-main-panel]'))
    await expectApplicationInteractionScope(page, formsWithSearch.has(new URL(route, base).pathname))
  })
}

test('service definitions show legacy records and use the shared editor without pricing fields', async ({page}) => {
  await page.goto(base + '/ServiceCatalog?embedded=1')
  const form = page.locator('#service-catalog-form')
  const grid = form.locator('#service-catalog-grid')
  await expect(grid.locator('tbody td[data-column="code"]').first()).toHaveText(/^\d+$/, {timeout:15000})
  const oldRow = grid.getByRole('row').filter({hasText:'اجرت بافت ژاکارد66'}).first()
  await expect(oldRow).toContainText('خدمت قدیمی')
  await oldRow.click()
  const code = form.locator('#Service_Code')
  await expect(code).toHaveValue(/^\d+$/)
  await expect(form.locator('[data-service-legacy]')).toBeVisible()
  await expect(form.locator('input[name*="Price"], input[name="RialPrice"]')).toHaveCount(0)
  await form.locator('[data-record-action="edit"]').click()
  await expect(form.locator('#Service_Name')).toBeFocused()
  await expect(form.locator('#Service_Name')).toHaveCSS('background-color','rgb(255, 255, 224)')
  await page.keyboard.press('Escape')
  await page.keyboard.press('F1')
  await expect(grid.locator('input[type=search]')).toBeFocused()
  const token = await form.locator('[name="__RequestVerificationToken"]').inputValue()
  const duplicate = await page.request.post(base + '/ServiceCatalog?handler=Save', {form:{
    Id:'0', Name:'اجرت بافت ژاکارد66', Type:'بافت', Unit:'متر', __RequestVerificationToken:token
  }})
  expect(duplicate.status()).toBe(409)
  expect((await duplicate.json()).error).toContain('قبلاً ثبت شده')
  const batch = await page.request.post(base + '/ServiceCatalog?handler=Grid', {
    headers:{RequestVerificationToken:token}, data:{pageSize:100}
  })
  const {items} = await batch.json()
  const codes = items.map(row => Number(row.code))
  expect(codes[0]).toBeGreaterThanOrEqual(11)
  expect(codes).toEqual([...new Set(codes)].sort((a, b) => a - b))
  const originalCode = await code.inputValue()
  await grid.getByRole('radio',{name:'تطبیق کامل'}).check()
  await grid.locator('input[type=search]').fill(originalCode)
  await expect(grid.locator('tbody tr')).toHaveCount(1)
  for (const tool of ['excel','pdf','print']) await expect(grid.locator('[data-grid-tool="' + tool + '"]')).toBeEnabled()
  await form.getByRole('button',{name:'تنظیمات فرم',exact:true}).click()
  await expect(form.locator('[data-form-settings]:popover-open')).toBeVisible()
  await page.keyboard.press('Escape')
  await form.locator('[data-record-action="new"]').click()
  await expect(code).toHaveValue('')
  const name = form.locator('#Service_Name')
  await expect(name).toBeFocused()
  const initialY = (await name.boundingBox()).y
  await name.fill('۱۶۰ آستری تکمیل')
  await expect(grid.locator('tbody td[data-column="name"]').first()).toHaveText('تکمیل آستری 160')
  const matchCode = await grid.locator('tbody td[data-column="code"]').first().innerText()
  await expect(form.locator('#service-name-error')).toContainText('کد ' + matchCode)
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  expect((await name.boundingBox()).y).toBeCloseTo(initialY, 0)
  await page.keyboard.press('Enter')
  await expect(name).toBeFocused()
  await page.keyboard.press('F3')
  await expect(form).toHaveAttribute('data-record-mode','entry')
  await name.fill('نام خدمت تازه مرورگر')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await page.keyboard.press('Enter')
  await expect(form.locator('#Service_Type + .production-choice-trigger')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form).toHaveAttribute('data-record-mode','browse')
})

test('service catalog uses saved column settings, offers all exports and submits definitions only', async ({page}) => {
  await page.goto(base + '/ServiceCatalog')
  const form = page.locator('#service-catalog-form')
  const grid = form.locator('#service-catalog-grid')
  await expect(grid.locator('tbody tr').first()).toBeVisible()
  const column = id => grid.locator('thead th[data-column="' + id + '"]')
  const width = async () => (await column('name').boundingBox()).width
  const resizer = await column('name').locator('.base-grid-resizer').boundingBox()
  const initialWidth = await width()
  await page.mouse.move(resizer.x + resizer.width / 2, resizer.y + resizer.height / 2)
  await page.mouse.down()
  await page.mouse.move(resizer.x + resizer.width / 2 - 40, resizer.y + resizer.height / 2,{steps: 5})
  await page.mouse.up()
  await expect.poll(width).toBeGreaterThan(initialWidth)
  const savedWidth = await width()
  const source = await column('status').boundingBox()
  const destination = await column('code').boundingBox()
  await page.mouse.move(source.x + source.width / 2, source.y + 10)
  await page.mouse.down()
  await page.mouse.move(destination.x + destination.width * .75, destination.y + 10,{steps: 12})
  await page.mouse.up()
  await expect(grid.locator('thead th[data-column]').first()).toHaveAttribute('data-column','status')
  await page.reload()
  await expect(column('name')).toContainText('نام خدمت')
  expect(await width()).toBeCloseTo(savedWidth, 0)
  await expect(grid.locator('thead th[data-column]').first()).toHaveAttribute('data-column','status')

  for (const [tool, extension] of [['excel','xlsx'],['pdf','pdf']]) {
    const pending = page.waitForEvent('download')
    await grid.locator('[data-grid-tool="' + tool + '"]').click()
    expect((await pending).suggestedFilename()).toMatch(new RegExp('\.' + extension + '$'))
  }
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const frame = document.querySelector('iframe[aria-hidden=true]')
      if (!frame?.contentWindow) return
      observer.disconnect()
      frame.contentWindow.print = () => {
        document.documentElement.dataset.servicePrinted = String(!!frame.contentDocument.querySelector('table tbody tr'))
        frame.contentWindow.dispatchEvent(new Event('afterprint'))
      }
    })
    observer.observe(document.body, {childList:true})
  })
  await grid.locator('[data-grid-tool="print"]').click()
  await expect(page.locator('html')).toHaveAttribute('data-service-printed','true')

  let saved = false
  await page.route(url => url.pathname === '/ServiceCatalog' && url.searchParams.get('handler') === 'Save', async route => {
    const body = route.request().postData()
    for (const field of ['Name','Type','Unit']) expect(body).toContain('name="' + field + '"')
    expect(body).toMatch(/name="Unit"\r?\n\r?\nمتر/)
    expect(body).not.toMatch(/name="[^"]*Price"/)
    saved = true
    await route.fulfill({json:{id:19001,code:'42'}})
  })
  await page.route(url => url.pathname === '/ServiceCatalog' && url.searchParams.get('handler') === 'Grid', async route => {
    if (!saved) return route.continue()
    await route.fulfill({json:{items:[{id:19001,code:'42',name:'خدمت آزمون مرورگر',type:'تکمیل',unit:'متر',status:'ثبت‌شده'}],total:1,page:1,pageSize:100}})
  })
  await form.locator('[data-record-action=new]').click()
  await form.locator('#Service_Name').fill('خدمت آزمون مرورگر')
  await expect.poll(() => form.locator('#Service_Name').evaluate(input => input.validity.valid)).toBe(true)
  const typeChoice = form.locator('#Service_Type + .production-choice-trigger')
  const unitChoice = form.locator('#Service_Unit + .production-choice-trigger')
  const popup = page.locator('.production-lookup-popup:popover-open')
  async function chooseType(label) {
    await typeChoice.click()
    await expect(popup.getByRole('option',{name:'بافت و تکمیل',exact:true})).toHaveCount(0)
    await popup.getByRole('option',{name:label,exact:true}).click()
  }
  for (const [type, unit] of [
    ['چله‌کشی','کیلوگرم'], ['بافت','متر'], ['بسته‌بندی','متر'],
    ['بافت آستری','کیلوگرم'], ['تکمیل آستری','کیلوگرم'], ['خارزنی آستری','کیلوگرم']
  ]) {
    await chooseType(type)
    await expect(unitChoice).toHaveText(unit)
    await expect(unitChoice).toBeDisabled()
  }
  await chooseType('رنگرزی')
  await expect(unitChoice).toHaveText('کیلوگرم')
  await unitChoice.click()
  await expect(popup.getByRole('option')).toHaveCount(2)
  await popup.getByRole('option',{name:'متر',exact:true}).click()
  await expect(unitChoice).toHaveText('متر')
  await chooseType('سایر')
  await expect(unitChoice).toHaveText('انتخاب کنید')
  await expect(unitChoice).toBeEnabled()
  await chooseType('تکمیل')
  await expect(unitChoice).toHaveText('متر')
  await expect(unitChoice).toBeDisabled()
  await typeChoice.press('Enter')
  await popup.getByRole('searchbox').press('Enter')
  await expect(typeChoice).toBeFocused()
  const save = form.locator('[data-record-action=save]')
  expect(saved).toBe(false)
  await save.press('Enter')
  await save.press('Space')
  expect(saved).toBe(false)
  await save.press('F3')
  await expect(form.locator('#Service_Code')).toHaveValue('42')
  await expect(grid.locator('tbody tr').first()).toContainText('ثبت‌شده')
  await expect(form).toHaveAttribute('data-record-mode','browse')
})

test('dashboard text resists drag, right-click and Select All while focused editors still select their own text', async ({page}) => {
  await page.goto(base + '/Home')
  const rows = page.locator('[data-app-main-panel] tbody tr')
  const [first, second] = [rows.first().locator('td').first(), rows.nth(1).locator('td').first()]
  const start = await first.boundingBox()
  const end = await second.boundingBox()
  await page.mouse.move(start.x + start.width - 7, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width - 120, end.y + end.height / 2, {steps:8})
  await page.mouse.up()
  await first.click({button:'right'})
  await page.keyboard.press('Control+a')
  expect(await page.evaluate(() => getSelection().toString())).toBe('')
  const price = rows.first().locator('input:not([type=hidden]):enabled').first()
  await price.click()
  await price.press('Control+a')
  const [value, startAt, endAt] = await price.evaluate(input => [input.value,input.selectionStart,input.selectionEnd])
  expect(value.length).toBeGreaterThan(0)
  expect([startAt,endAt]).toEqual([0,value.length])
  await expectApplicationInteractionScope(page,false)
})

test('F1 in the app shell opens the active tab search and stays inside an open lookup', async ({page}) => {
  await page.goto(base + '/Home')
  const initialPages = page.context().pages().length
  await page.keyboard.press('F1')
  await expect(page).toHaveURL(/\/Home(?:\?|$)/)
  const menu = page.getByRole('button',{name:'قیمت‌گذاری',exact:true})
  await menu.click()
  await page.getByRole('link',{name:'قیمت موقت',exact:true}).click()
  const active = page.frameLocator('iframe.app-tab-frame.is-active')
  await expect(active.locator('[data-app-search-choice] .production-choice-trigger')).toBeVisible()
  await menu.focus()
  await page.keyboard.press('F1')
  const popup = active.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  await expect(search).toBeFocused()
  await search.fill('3831')
  await search.press('F1')
  await expect(search).toBeFocused()
  expect(await search.evaluate(input => input.selectionEnd - input.selectionStart)).toBe(4)
  expect(page.context().pages()).toHaveLength(initialPages)
})

test('F1 stays inside pages without search, including app print views', async ({page}) => {
  for (const route of ['/ChangePassword','/Privacy','/License','/Print?ProductCode=3831Z3','/CustomerPrint?ProductCode=3831Z3']) {
    const response = await page.goto(base + route)
    expect(response?.ok(),route).toBe(true)
    await expectApplicationInteractionScope(page,false)
  }
})

test('production analysis date typography and dimensions fit the shared control', async ({ page }) => {
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: /آنالیز جدید/ }).click()
  const form = page.locator('.production-analysis-workbench [data-record-mode="entry"]').first()
  const date = form.locator('.system-date-field').first()
  const day = date.locator('input.day')
  const year = date.locator('input.year')
  await expect(day).toBeFocused()
  await expect(day).toHaveCSS('font-size', '16.4px')
  await expect(year).toHaveCSS('font-weight', '700')
  const gregorian = form.locator('.system-date-equivalent.gregorian').first()
  await expect(gregorian.locator('.system-date-equivalent-label')).toHaveCSS('font-weight', '400')
  await expect(gregorian.locator('.system-date-equivalent-value')).toHaveCSS('font-weight', '400')
  await expect(gregorian.locator('.system-date-equivalent-value .year')).toHaveCSS('font-weight', '400')
  const shell = form.locator('.document-date-shell').first()
  await shell.evaluate(element => { element.style.inlineSize = '140px' })
  expect((await shell.boundingBox()).width).toBeGreaterThanOrEqual(308)
  expect((await date.boundingBox()).width).toBeGreaterThanOrEqual(172)
  const segmentsFit = await date.evaluate(element => {
    const context = document.createElement('canvas').getContext('2d')
    return [...element.querySelectorAll('input, :scope > span')].every(segment => {
      const style = getComputedStyle(segment)
      context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ')
      const text = segment instanceof HTMLInputElement ? segment.value : segment.textContent
      return context.measureText(text).width <= segment.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    })
  })
  expect(segmentsFit).toBe(true)
})

test('production analysis date and lookup preserve the approved focus behavior', async ({ page }) => {
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: /آنالیز جدید/ }).click()
  const date = page.locator('.production-analysis-workbench [data-record-mode="entry"] .system-date-field').first()
  const day = date.locator('input.day')
  const month = date.locator('input.month')
  const year = date.locator('input.year')
  await expect(day).toBeFocused()
  const size = await date.boundingBox()
  const dateBackground = () => date.evaluate(element => getComputedStyle(element).backgroundColor)
  await day.blur()
  const restingDateBackground = await dateBackground()
  await day.focus()
  const checkDateFocus = async (active) => {
    await expect(active).toBeFocused()
    await expect(active).toHaveCSS('outline-style', 'none')
    await expect(active).toHaveCSS('border-top-width', '0px')
    await expect(active).toHaveCSS('box-shadow', 'none')
    expect(await active.evaluate(input => {
      const segment = /** @type {HTMLInputElement} */ (input)
      return segment.value.length > 0 && segment.selectionStart === 0 && segment.selectionEnd === segment.value.length
    })).toBe(true)
    await expect(active).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(date.locator('.system-date-segment:not(:focus)').first()).toHaveCSS('outline-style', 'none')
    await expect.poll(dateBackground).toBe(restingDateBackground)
    expect(restingDateBackground).toBe('rgb(255, 254, 249)')
    expect(await active.evaluate(input=>getComputedStyle(input,'::selection').backgroundColor)).toBe('rgb(197, 233, 208)')
  }
  await checkDateFocus(day)
  await day.press('Enter')
  await checkDateFocus(month)
  await month.press('Enter')
  await checkDateFocus(year)
  expect(await date.boundingBox()).toEqual(size)
  await page.locator('#production-catalog-trigger').click()
  const search = page.locator('#production-catalog-popup input[type="search"]')
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('background-color', 'rgb(255, 255, 224)')
})

test('production analysis layout clamps a date width entered below its minimum', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1000 })
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: 'تنظیمات فرم', exact: true }).first().click()
  await page.getByRole('button', { name: 'تنظیم چیدمان فیلدها', exact: true }).click()
  const field = page.locator('[data-layout-id=production-analysis-date]:visible').first()
  await field.getByRole('button', { name: 'انتخاب فیلد تاریخ آنالیز' }).press('Enter')
  const width = page.getByRole('spinbutton', { name: 'عرض فیلد', exact: true })
  await width.fill('1')
  await width.press('Tab')
  expect(Number(await field.getAttribute('data-width'))).toBeGreaterThan(1)
  expect((await field.locator('.document-date-shell').boundingBox()).width).toBeGreaterThanOrEqual(384)
  expect((await field.locator('.system-date-field').boundingBox()).width).toBeGreaterThanOrEqual(172)
})

test('analysis date and number keep right-hand labels and tight layout selection', async ({page}) => {
  await page.setViewportSize({width:1550,height:950})
  await page.goto(base + '/ProductionAnalysis')
  const date = page.locator('[data-layout-id="production-analysis-date"]:visible')
  const number = page.locator('[data-layout-id="production-analysis-number"]:visible')
  const pairs = [
    { field: date, label: '.document-date > .field-label', control: '.system-date-field', date: true },
    { field: number, label: '#production-analysis-number-label', control: '#production-analysis-number' },
  ]
  const bounds = async pair => {
    const [label, control, frame] = await Promise.all([
      pair.field.locator(pair.label).boundingBox(), pair.field.locator(pair.control).boundingBox(), pair.field.boundingBox(),
    ])
    expect(label.x).toBeGreaterThanOrEqual(control.x + control.width - 1)
    expect(Math.abs(label.y + label.height / 2 - control.y - control.height / 2)).toBeLessThan(3)
    const top = Math.min(label.y, control.y)
    const bottom = Math.max(label.y + label.height, control.y + control.height)
    expect(Math.abs(frame.y - top)).toBeLessThanOrEqual(2)
    expect(Math.abs(frame.y + frame.height - bottom)).toBeLessThanOrEqual(2)
    const left = pair.date ? (await pair.field.locator('.system-date-input').boundingBox()).x : control.x
    const right = label.x + label.width
    expect(Math.abs(frame.x - left)).toBeLessThanOrEqual(2)
    expect(Math.abs(frame.x + frame.width - right)).toBeLessThanOrEqual(2)
    return { top, bottom, left, right }
  }
  for (const pair of pairs) await bounds(pair)
  const numberValue = number.locator('#production-analysis-number')
  await expect(number.locator('#production-analysis-number-label')).toHaveText('شمارهٔ آنالیز:')
  await expect(numberValue).toHaveText(/^[0-9]+$/)
  await expect(numberValue).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(numberValue).toHaveCSS('border-top-width', '0px')
  await expect(numberValue).toHaveCSS('text-align', 'right')
  await expect(numberValue).toHaveCSS('font-weight', '700')
  expect(await numberValue.evaluate(el => parseFloat(getComputedStyle(el).fontSize) -
    parseFloat(getComputedStyle(el.previousElementSibling).fontSize))).toBeCloseTo(4)
  await expect(number.locator('input')).toHaveCount(0)
  await page.getByRole('button', {name:'تنظیمات فرم', exact:true}).first().click()
  await page.getByRole('button', {name:'تنظیم چیدمان فیلدها', exact:true}).click()
  for (const pair of pairs) {
    const before = await bounds(pair)
    await pair.field.getByRole('button', { name: /انتخاب فیلد/ }).press('Enter')
    await expect(pair.field).toHaveAttribute('data-selected','true')
    await expect(pair.field).toHaveCSS('outline-style','solid')
    expect(await bounds(pair)).toEqual(before)
  }
  const width = page.getByRole('spinbutton',{name:'عرض فیلد',exact:true})
  await width.fill('1')
  await width.press('Tab')
  await bounds(pairs[1])
  await date.getByRole('button', { name: /انتخاب فیلد/ }).press('Enter')
  await width.fill('1')
  await width.press('Tab')
  await bounds(pairs[0])
})

test('production grid emphasizes base codes and keeps only the recorded BOM digit at normal size', async ({page}) => {
  const fixtures = [
    {id: 901, code: '2152', name: 'پارچهٔ پایه'},
    {id: 902, code: '21521', name: 'BOM اول', bomDigitIndex: 4, standardBomCode: true},
    {id: 903, code: '54521K01', name: 'BOM دارای حرف', bomDigitIndex: 4, standardBomCode: true},
    {id: 904, code: '98760', name: 'کد قدیمی'},
    {id: 905, code: '21520', name: 'کد پایهٔ استاندارد', bomDigitIndex: 4, standardBomCode: true},
    {id: 906, code: '54520K01', name: 'کد پایه با پسوند', bomDigitIndex: 4, standardBomCode: true},
  ]
  await page.route(/handler=WorkbenchGrid/, route => {
    const {page, pageSize} = route.request().postDataJSON()
    return route.fulfill({json:{total:fixtures.length,items:fixtures,page,pageSize}})
  })
  await page.goto(base + '/ProductionAnalysis')
  const grid = page.locator('#production-workbench-grid')
  const codeCell = code => grid.getByRole('cell',{name:code,exact:true})
  const parentCode = codeCell('2152')
  const child = codeCell('21521')
  const mixed = codeCell('54521K01')
  await expect(parentCode.locator('strong')).toHaveText('2152')
  await expect(child.locator('strong')).toHaveText('2152')
  await expect(child.locator('.production-bom-digit')).toHaveText('1')
  await expect(child.locator('.production-bom-digit')).toHaveCSS('font-weight','400')
  await expect(child.locator('strong')).toHaveCSS('font-weight','700')
  const sizeDifference = await child.locator('bdi').evaluate(el =>
    parseFloat(getComputedStyle(el.querySelector('strong')).fontSize) -
    parseFloat(getComputedStyle(el.querySelector('.production-bom-digit')).fontSize))
  expect(sizeDifference).toBeCloseTo(2)
  await expect(mixed.locator('strong')).toHaveText('5452')
  await expect(mixed.locator('.production-bom-digit')).toHaveText('1')
  await expect(mixed.locator('.production-code-suffix')).toHaveText('K01')
  await expect(mixed.locator('.production-code-suffix')).toHaveCSS('font-weight','600')
  await expect(codeCell('21520').locator('.production-bom-digit')).toHaveText('0')
  await expect(codeCell('54520K01').locator('.production-bom-digit')).toHaveText('0')
  await expect(codeCell('98760').locator('strong')).toHaveText('98760')
  expect((await parentCode.boundingBox()).height).toBeCloseTo((await child.boundingBox()).height)
})

for (const embedded of [false,true]) test('fabric registration styles the code and suggests the name ' + (embedded ? 'from analysis' : 'on the catalog page'), async ({page}) => {
  await page.goto(base + (embedded ? '/ProductionAnalysis?entry=true' : '/FabricCatalog'))
  const form = page.locator(embedded ? '#production-catalog-dialog #production-catalog-form' : '#production-catalog-form')
  if (embedded) {
    await page.locator('#production-catalog-trigger').click()
    await page.locator('#production-new-product').click()
  } else await form.locator('[data-record-action=new]').click()
  const code = form.locator('#Catalog_Code')
  const name = form.locator('#Catalog_Name')
  await expect(name).toHaveCSS('font-size', '14px')
  await expectOperationalTypography(form)
  const kind = form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت'})
  await expect(kind).toBeFocused()
  await expect(kind).toHaveText('تاری‌پودی')
  await expect(kind).toHaveAttribute('aria-expanded','false')
  expect((await kind.boundingBox()).x).toBeGreaterThan((await code.boundingBox()).x)
  await kind.press('Enter')
  await expect(code).toBeFocused()
  await expect(code).toHaveAttribute('autocomplete','off')
  const display = form.locator('[data-catalog-code-display]')
  await code.fill('99990K01')
  // Simulate a browser painting the input independently of its color.
  await code.evaluate(el => { el.style.webkitTextFillColor = 'rgb(0, 0, 0)' })
  await expect(display).toBeHidden()
  await code.press('Enter')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('99990K01')
  expect(await name.evaluate(el => [el.selectionStart,el.selectionEnd])).toEqual([0,8])
  await expect(display).toBeVisible()
  await expect(code).toHaveCSS('-webkit-text-fill-color','rgba(0, 0, 0, 0)')
  await expect(display.locator('strong')).toHaveText('9999')
  await expect(display.locator('.production-bom-digit')).toHaveText('0')
  await expect(display.locator('.production-code-suffix')).toHaveText('K01')
  await expect(display.locator('.production-code-suffix')).toHaveCSS('font-weight','600')
  const nameFontSize = await name.evaluate(el => getComputedStyle(el).fontSize)
  await expect(display.locator('strong')).toHaveCSS('font-size',nameFontSize)
  await expect(display.locator('strong')).toHaveCSS('font-weight','700')
  await expect(display.locator('.production-code-suffix')).toHaveCSS('font-size',nameFontSize)
  await expect(display.locator('.production-bom-digit')).toHaveCSS('font-size',`${parseFloat(nameFontSize) - 2}px`)
  const displayBox = await code.boundingBox()
  await code.focus()
  await expect(display).toBeHidden()
  await expect(code).toHaveCSS('-webkit-text-fill-color','rgb(0, 0, 0)')
  expect(await code.boundingBox()).toEqual(displayBox)
  await name.fill('نام مستقل')
  await code.fill('99980K01')
  await code.press('Enter')
  await expect(name).toHaveValue('نام مستقل')
})

test('shared fabric choices highlight just one item for keyboard and mouse', async ({page}) => {
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  for (const [label, expected] of [['نوع بافت', ['تاری‌پودی','گردباف']],
                                   ['نوع محصول', ['رنگی','رنگ‌شو']]]) {
    await form.getByRole('combobox', {name:'باز کردن فهرست ' + label, exact:true}).click()
    const popup = form.locator('.production-lookup-popup:popover-open')
    const options = popup.getByRole('option')
    const search = popup.getByRole('searchbox')
    await expect(options).toHaveText(expected)
    const assertActive = async index => {
      await expect(popup.locator('[data-highlighted=true]')).toHaveCount(1)
      await expect(options.nth(index)).toHaveCSS('background-color','rgb(211, 235, 227)')
      await expect(options.nth(1 - index)).toHaveCSS('background-color','rgb(255, 255, 255)')
      await expect(search).toHaveAttribute('aria-activedescendant',await options.nth(index).getAttribute('id'))
    }
    await assertActive(0)
    await search.press('ArrowDown')
    await assertActive(1)
    await expect(options.first()).toHaveAttribute('aria-selected', label === 'نوع بافت' ? 'true' : 'false')
    await options.first().hover()
    await assertActive(0)
    await options.last().hover()
    await assertActive(1)
    await search.press('ArrowUp')
    await assertActive(0)
    await search.press('Escape')
  }
})

test('new fabric code rules reject manual BOM numbers and require three digits for knit', async ({page}) => {
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  const kind = form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت'})
  const code = form.locator('#Catalog_Code')
  const error = form.locator('#catalog-code-error')
  await kind.press('Enter')
  for (const invalid of ['9376', '93761', '93761K01', '93760S1', '93760SS09']) {
    await code.fill(invalid)
    await code.press('Enter')
    await expect(code).toBeFocused()
    await expect(error).toContainText('تاری‌پودی')
    await expect.poll(() => code.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, invalid.length])
  }
  for (const valid of ['93760', '93760K01', '93760S09', '93760S10']) {
    await code.fill(valid)
    await code.press('Enter')
    await expect(form.locator('#Catalog_Name')).toBeFocused()
    await expect(error).toBeHidden()
  }
  await kind.press('ArrowDown')
  const popup = form.locator('.production-lookup-popup:popover-open')
  await popup.getByRole('option', {name:'گردباف', exact:true}).click()
  await expect(code).toBeFocused()
  await expect(code).toHaveAttribute('inputmode','numeric')
  for (const invalid of ['12', '1250', '12K']) {
    await code.fill(invalid)
    await code.press('Enter')
    await expect(code).toBeFocused()
    await expect(error).toContainText('دقیقاً سه رقم')
    await expect.poll(() => code.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, invalid.length])
  }
  await page.keyboard.insertText('۱۲۵')
  await expect(code).toHaveValue('۱۲۵')
  await code.press('Enter')
  await expect(form.locator('#Catalog_Name')).toBeFocused()
  await expect(error).toBeHidden()

  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  for (const [value, knit] of [['93761K01',false],['93760A1',false],['1250',true],['12K',true]]) {
    const response = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
      __RequestVerificationToken:token, 'Catalog.Code':value, 'Catalog.IsCircularKnit':String(knit),
      catalogLegacyCode:'true'
    }})
    expect(response.status()).toBe(400)
    expect((await response.json()).field).toBe('code')
  }
})

test('fabric code field blocks a legacy duplicate before moving to the name', async ({page}) => {
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  await form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت'}).press('Enter')
  const code = form.locator('#Catalog_Code')
  for (const duplicate of ['21520', '2152']) {
    await code.fill(duplicate)
    await code.press('Enter')
    await expect(form.locator('#catalog-code-error')).toContainText('این کد تکراری است')
    await expect(form.locator('#catalog-code-error')).toContainText('2152')
    await expect(code).toBeFocused()
    await expect.poll(() => code.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, duplicate.length])
    await expect(form.locator('#Catalog_Name')).toHaveValue('')
  }
  await page.keyboard.insertText('93760K02')
  await code.press('Enter')
  await expect(form.locator('#Catalog_Name')).toBeFocused()
  await expect(form.locator('#Catalog_Name')).toHaveValue('93760K02')

  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const response = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token, 'Catalog.Code':'21520'
  }})
  expect(response.status()).toBe(409)
  expect((await response.json()).field).toBe('code')
})

test('production analysis renames the linked fabric through the name-only catalog operation', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?draft=12&version=1')
  await page.getByRole('button',{name:'ویرایش نام کالا',exact:true}).click()
  const rename = page.locator('#production-rename-product')
  await expect(rename).toBeVisible()
  await rename.locator('input').fill('نام اصلاح‌شده')
  const captured = page.waitForRequest(request => request.url().includes('handler=CreateProduct') && request.method()==='POST')
  await page.route(/handler=CreateProduct/, route => route.fulfill({json:{id:214,name:'نام اصلاح‌شده'}}))
  const save = rename.getByRole('button',{name:'ذخیرهٔ نام'})
  const nameInput = rename.locator('input')
  await nameInput.press('Enter')
  await expect(nameInput).toBeFocused()
  await save.press('Space')
  await expect(rename).toBeVisible()
  await save.click()
  const request = await captured
  expect(request.postData()).toContain('name="catalogNameOnly"')
  expect(request.postData()).toContain('name="Catalog.Name"')
  expect(request.postData()).not.toContain('name="Catalog.Code"')
})

test('legacy analysis number is searchable and matches the number on the form', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis')
  const form = page.locator('#production-estimate')
  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const endpoint = base + '/ProductionAnalysis?handler=WorkbenchGrid'
  const request = data => page.request.post(endpoint, {headers:{RequestVerificationToken:token}, data})
  const records = await request({filters:{status:{selectedValues:['string:آنالیز قدیمی']}}})
  expect(records.ok()).toBe(true)
  const legacy = (await records.json()).items.find(row => !row.draftId && row.recipeId)
  expect(legacy?.analysisNumber).toBe('L-' + legacy?.recipeId)
  const matching = await request({search:legacy.analysisNumber, searchMode:'exact'})
  expect(matching.ok()).toBe(true)
  expect((await matching.json()).items.map(row => row.id)).toEqual([legacy.id])
  await page.goto(base + '/ProductionAnalysis?recipe=' + legacy.recipeId)
  await expect(page.locator('#production-analysis-number')).toHaveText(legacy.analysisNumber)
  await expect(page.locator('#production-workbench-grid').getByRole('button', {name:'فیلتر ستون شمارهٔ آنالیز',exact:true})).toBeVisible()
  await expect(page.locator('#production-workbench-grid').getByRole('cell', {name:legacy.analysisNumber,exact:true})).toBeVisible()
})

test('unassigned analysis number is plain text and skips entry focus', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const number=page.locator('#production-analysis-number')
  await expect(number).toHaveText('—')
  await expect(number).toHaveCSS('min-block-size','36px')
  await expect(page.locator('.system-date-segment.day').first()).toBeFocused()
  await expect(number).not.toBeFocused()
})

test('publishing a production layout keeps its saved rows in the normal panel', async ({page}) => {
  await page.setViewportSize({width:1550,height:950})
  const positions = [
    ['production-analysis-date',1,0,24], ['production-analysis-number',1,86,34],
    ['Input_Code',2,0,19], ['production-catalog-trigger',2,19,32],
    ['Input_ProductType',2,51,21], ['Input_Group',2,72,24], ['Input_Unit',2,96,24],
    ['Input_ReedCm',3,0,19], ['Input_WeftPerCm',3,20,17], ['Input_PickExtraCm',3,38,18],
    ['weft-pick-count',3,56,22], ['weft-row-count',3,79,21],
  ]
  let organization = {version:2,fields:positions.map(([id,row,start,width],index) =>
    ({id,row,start,width,group:'main',order:index+1,enter:null,skip:false,inlineGap:index===3?26:8}))}
  let publications = 0
  await seedOrganizationLayout(page, '/ProductionAnalysis', 'production-analysis', () => organization)
  await page.route(/\/FormLayout\?form=production-analysis(?:&.*)?$/, async route => {
    if(route.request().method()==='POST'){
      organization = route.request().postDataJSON()
      publications++
      return route.fulfill({status:204})
    }
    return route.fulfill({json:{canPublish:true,organization}})
  })
  await page.goto(base + '/ProductionAnalysis')
  const token = await page.locator('#production-estimate [name=__RequestVerificationToken]').inputValue()
  const records = await page.request.post(base + '/ProductionAnalysis?handler=WorkbenchGrid', {
    headers:{RequestVerificationToken:token},
    data:{search:'480', searchMode:'exact'}
  })
  expect(records.ok()).toBe(true)
  const woven = (await records.json()).items.find(row => row.code === '480' && row.draftId)
  expect(woven).toBeTruthy()
  await page.goto(base + '/ProductionAnalysis?draft=' + woven.draftId)
  const grid = page.locator('.record-editor-surface > .layout-grid[data-layout-group="main"]')
  const field = id => grid.locator(`[data-layout-id="${id}"]`).first()
  const checkRows = async () => {
    await expect(grid).toHaveAttribute('data-layout-positioned','true')
    await expect(grid).not.toHaveAttribute('data-layout-adapted','true')
    const boxes = await Promise.all(positions.map(([id]) => field(id).boundingBox()))
    expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(3)
    expect(boxes[0].width).toBeGreaterThanOrEqual(383)
    expect(boxes[0].x).toBeGreaterThanOrEqual(boxes[1].x + boxes[1].width - 1)
    for (let index=3;index<7;index++){
      expect(Math.abs(boxes[2].y - boxes[index].y)).toBeLessThan(3)
      expect(boxes[index-1].x).toBeGreaterThanOrEqual(boxes[index].x + boxes[index].width - 1)
    }
    return boxes.slice(2,7)
  }
  const gaps = boxes => boxes.slice(1).map((box,index)=>boxes[index].x-box.x-box.width)
  const expectEven = boxes => {
    const values=gaps(boxes)
    expect(Math.max(...values)-Math.min(...values)).toBeLessThan(0.1)
    for(const gap of values)expect(gap/8).toBeCloseTo(Math.round(gap/8),2)
  }
  const checkAnalysisInputs = async () => {
    const controls = ['#Input_ReedCm','#Input_WeftPerCm','#Input_PickExtraCm','#production-weft-count','#production-weft-picks']
    const boxes = await Promise.all(controls.map(selector=>grid.locator(selector).boundingBox()))
    expect(Math.max(...boxes.map(box=>box.y))-Math.min(...boxes.map(box=>box.y))).toBeLessThan(0.5)
    expect(Math.max(...boxes.map(box=>box.height))-Math.min(...boxes.map(box=>box.height))).toBeLessThan(0.5)
    expectEven(boxes)
    for(const gap of gaps(boxes))expect(gap/8).toBeCloseTo(Math.round(gap/8),2)
  }
  expectEven(await checkRows())
  await checkAnalysisInputs()
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  const before=await checkRows()
  expectEven(before)
  await expectWeftAnchored(page)
  await page.getByRole('button',{name:'پیش‌نمایش',exact:true}).click()
  const preview=await checkRows()
  expectEven(preview)
  await checkAnalysisInputs()
  preview.forEach((box,index)=>{
    expect(Math.abs(box.x-before[index].x)).toBeLessThan(0.5)
    expect(Math.abs(box.width-before[index].width)).toBeLessThan(0.5)
  })
  expect(Math.abs(preview[0].x + preview[0].width - before[0].x - before[0].width)).toBeLessThan(0.5)
  expect(Math.abs(preview.at(-1).x - before.at(-1).x)).toBeLessThan(0.5)
  await page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true}).click()
  await expect(page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true})).toBeHidden()
  expect(publications).toBe(1)
  expect(organization.fields.every(field=>field.equalizeInline)).toBe(true)
  expectEven(await checkRows())
  await page.reload()
  expectEven(await checkRows())
  await checkAnalysisInputs()
  await expectWeftAnchored(page)
  await page.setViewportSize({width:1300,height:950})
  expectEven(await checkRows())
  await checkAnalysisInputs()
  await expectWeftAnchored(page)
})

test('weft counts can be moved and resized independently in an existing layout', async ({page}) => {
  await page.setViewportSize({width:1550,height:950})
  let saved = {version:2,fields:[
    ['production-analysis-date',1,0,36], ['production-analysis-number',1,80,40], ['Input_ReedCm',3,72,24],
    ['Input_Description',2,0,24],
  ].map(([id,row,start,width],index)=>({id,row,start,width,group:'main',order:index+1,enter:null,skip:false,hidden:id==='Input_Description'}))}
  await seedOrganizationLayout(page, '/ProductionAnalysis', 'production-analysis', () => saved)
  await page.route(/\/FormLayout\?form=production-analysis(?:&.*)?$/, async route => {
    if(route.request().method()==='POST'){
      saved = route.request().postDataJSON()
      return route.fulfill({status:204})
    }
    return route.fulfill({json:{canPublish:true,organization:saved}})
  })
  await page.goto(base + '/ProductionAnalysis')
  const header = page.locator('.record-editor-surface > [data-layout-group="main"]')
  const fields = [
    {id:'weft-pick-count',label:'طول سیکل پود (جمع تکرارها)',source:'#production-weft-picks',row:2,start:0,width:16},
    {id:'weft-row-count',label:'تعداد نخ‌های پود',source:'#production-weft-count',row:3,start:0,width:17},
  ]
  const field = id => header.locator(`[data-layout-id="${id}"]`)
  const values = await Promise.all(fields.map(item=>field(item.id).locator(item.source).inputValue()))
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  const set = async (label,value) => {
    const control = page.getByRole('spinbutton',{name:label,exact:true})
    await control.fill(String(value))
    await control.press('Tab')
  }
  for(const item of fields){
    const wrapper = field(item.id)
    await wrapper.getByRole('button',{name:/^انتخاب فیلد/}).press('Enter')
    await expect(wrapper).toHaveAttribute('data-selected','true')
    await expect(wrapper.locator('.layout-resize')).not.toHaveCount(0)
    await set('ردیف فیلد',item.row)
    await set('موقعیت فیلد',item.start)
    await set('عرض فیلد',24)
    await expect(wrapper).toHaveAttribute('data-width','24')
    await set('عرض فیلد',item.width)
    await expect(wrapper).toHaveAttribute('data-width',String(item.width))
  }
  const manualGap = async () => {
    const [count,reed] = await Promise.all([field('weft-row-count').boundingBox(),field('Input_ReedCm').boundingBox()])
    return count.x - reed.x - reed.width
  }
  await set('فاصلهٔ افقی',24)
  await expect.poll(manualGap).toBeCloseTo(24,0)
  await page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true}).click()
  await expect(page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true})).toBeHidden()
  expect(saved.fields.find(field=>field.id==='Input_Description').row).toBeGreaterThan(3)
  await page.reload()
  for(const [index,item] of fields.entries()){
    const wrapper=field(item.id)
    await expect(wrapper).toHaveAttribute('data-row',String(item.row))
    await expect(wrapper).toHaveAttribute('data-start',String(item.start))
    await expect(wrapper).toHaveAttribute('data-width',String(item.width))
    await expect(wrapper.locator(item.source)).toHaveValue(values[index])
  }
})

test('production layout keeps counts above responsive and resizable yarn columns', async ({page}) => {
  await page.route(/handler=YarnOptions(?:&|$)/, route => route.fulfill({json: {
    items: [{id:11,materialId:11,code:'11',name:'نخ آزمون',detail:''}], hasMore:false,
  }}))
  await page.setViewportSize({width:1550,height:1000})
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const section = name => page.locator(`[data-production-section="production-${name}"]`)
  const weft = section('weft')
  const warp = section('beams')
  const counts = page.locator('.record-editor-surface > [data-layout-group="main"]')
  const report = page.getByRole('heading', {name:'برآورد نظری مصرف در هر متر'}).locator('..')
  await expect(counts.locator('#production-weft-picks')).toBeVisible()
  await expect(counts.locator('#production-weft-count')).toBeVisible()
  const [settingsBox, weftBox, warpBox, reportBox] = await Promise.all(
    [counts,weft,warp,report].map(locator => locator.boundingBox()))
  expect(Math.abs(weftBox.y - warpBox.y)).toBeLessThan(2)
  expect(weftBox.x).toBeGreaterThan(warpBox.x + warpBox.width)
  expect(settingsBox.width - weftBox.width - warpBox.width).toBeLessThan(40)
  expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(weftBox.y)
  expect(settingsBox.width).toBeGreaterThan(weftBox.width + warpBox.width)
  expect(reportBox.y).toBeGreaterThanOrEqual(Math.max(weftBox.y + weftBox.height, warpBox.y + warpBox.height))
  expect(reportBox.width).toBeGreaterThan(weftBox.width + warpBox.width)
  const divider = page.getByRole('separator',{name:'تنظیم عرض ستون‌های پود و چله'})
  await divider.press('ArrowRight')
  await expect.poll(async () => (await warp.boundingBox()).width).toBeGreaterThan(warpBox.width)
  const grip = await divider.boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 20)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 + 70, grip.y + 20, {steps: 6})
  await page.mouse.up()
  const share = await divider.getAttribute('aria-valuenow')
  expect(Number(share)).toBeLessThan(46)
  await page.reload()
  await expect(divider).toHaveAttribute('aria-valuenow', share)

  await setWeftCycleMode(page, true)
  await counts.locator('#production-weft-picks').fill('4')
  await counts.locator('#production-weft-count').fill('2')
  await expect(weft.locator('[data-weft-row]')).toHaveCount(2)
  const lastRepeat = weft.locator('[data-weft-field="Repeat"]').last()
  await lastRepeat.fill('2')
  const weftPickers = weft.locator('[data-production-yarn-picker]')
  const weftRepeats = weft.locator('[data-weft-field="Repeat"]')
  for (const [index,picker] of (await weftPickers.all()).entries()) {
    await picker.press('ArrowDown')
    await page.locator('#production-yarn-options [role="option"]').first().click()
    await expect(weftRepeats.nth(index)).toBeFocused()
    if (index === 0) {
      await weftRepeats.first().press('Enter')
      await expect(weftPickers.last()).toBeFocused()
    }
  }
  await lastRepeat.press('Enter')
  await expect(warp.locator('#production-toggle-beam')).toBeFocused()
  const ends = warp.locator('[data-beam-field="Ends"]').first()
  await ends.fill('1760')
  await ends.press('Enter')
  const yarnCount = warp.locator('[data-beam-field="PatternStageCount"]').first()
  await expect(yarnCount).toBeFocused()
  await yarnCount.press('Enter')
  await expect(warp.locator('[data-production-yarn-picker]').first()).toBeFocused()

  await page.setViewportSize({width:650,height:1000})
  await expect(divider).toBeHidden()
  await expect.poll(async () => {
    const [right, left] = await Promise.all([weft.boundingBox(),warp.boundingBox()])
    return left.y >= right.y + right.height && Math.abs(left.x - right.x) < 2
  }).toBe(true)
})

test('weft template keeps yarn and repeat together while their widths stay independent', async ({page}) => {
  await page.setViewportSize({width:1550,height:1100})
  let saved = {version:2,fields:[
    ['production-analysis-date','main',1,0,36], ['production-analysis-number','main',1,80,40],
    ['production-weft','main',2,0,120],
    ['weft-yarn','weft-step',1,0,60], ['weft-repeat','weft-step',1,60,30],
  ].map(([id,group,row,start,width],index)=>({id,group,row,start,width,order:index+1,enter:null,skip:false}))}
  await seedOrganizationLayout(page, '/ProductionAnalysis', 'production-analysis', () => saved)
  await page.route(/\/FormLayout\?form=production-analysis(?:&.*)?$/, async route => {
    if(route.request().method()==='POST'){
      saved = route.request().postDataJSON()
      return route.fulfill({status:204})
    }
    return route.fulfill({json:{canPublish:true,organization:saved}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('#production-weft-count').fill('2')
  await expect(page.locator('[data-weft-row]')).toHaveCount(2)
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  const template = page.locator('[data-layout-group="weft-step"]:not([data-layout-replica])')
  const yarn = template.locator('[data-layout-id="weft-yarn"]')
  const repeat = template.locator('[data-layout-id="weft-repeat"]')
  const repeatInput = repeat.locator('input')
  const yarnWidthBeforeSelection = (await yarn.boundingBox()).width
  const count = page.locator('[data-layout-id="weft-pick-count"]')
  const countRows = page.locator('[data-layout-id="weft-row-count"]')
  const set = async (label,value) => {
    const control = page.getByRole('spinbutton',{name:label,exact:true})
    await control.fill(String(value))
    await control.press('Tab')
  }
  await count.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
  await set('عرض فیلد',12)
  await expect(countRows).toHaveAttribute('data-start','0')
  await expect(countRows).toHaveAttribute('data-row','2')
  await repeat.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
  await expect(page.getByRole('spinbutton',{name:'ردیف فیلد',exact:true})).toBeDisabled()
  const originalRepeatWidth = (await repeatInput.boundingBox()).width
  const repeatTracks = String(await template.evaluate(grid =>
    Math.ceil((48 + Number(grid.dataset.layoutInlineGutter)) * 120 / grid.clientWidth)))
  await set('عرض فیلد',1)
  await expect(repeat).toHaveAttribute('data-width',repeatTracks)
  await expect.poll(async () => (await repeatInput.boundingBox()).width).toBeLessThan(originalRepeatWidth)
  await expect.poll(async () => (await repeatInput.boundingBox()).width).toBeLessThan(85)
  await expect(yarn).toHaveAttribute('data-width','60')
  await expect(yarn).toHaveAttribute('data-start','0')
  await set('موقعیت فیلد',63)
  await expect(repeat).toHaveAttribute('data-start','63')
  await yarn.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
  expect((await yarn.boundingBox()).width).toBeCloseTo(yarnWidthBeforeSelection, 0)
  const grip = yarn.getByRole('button',{name:'تغییر عرض نخ پود',exact:true})
  await grip.scrollIntoViewIfNeeded()
  const handle = await grip.boundingBox()
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2)
  await page.mouse.down()
  await page.mouse.move(handle.x+handle.width/2+110,handle.y+handle.height/2,{steps:9})
  await page.mouse.up()
  await expect(yarn).toHaveAttribute('data-selected','true')
  await expect.poll(async()=>Number(await yarn.getAttribute('data-width'))).toBeLessThan(60)
  await expect(repeat).toHaveAttribute('data-width',repeatTracks)
  await expect(repeat).toHaveAttribute('data-start','63')
  const move = repeat.getByRole('button',{name:/انتخاب فیلد/})
  await move.evaluate(element => element.scrollIntoView({block:'center', inline:'nearest'}))
  await move.hover()
  const moveHandle = await move.boundingBox()
  const moveX = moveHandle.x + moveHandle.width / 2
  const moveY = moveHandle.y + moveHandle.height / 2
  await page.mouse.move(moveX, moveY)
  await page.mouse.down()
  try {
    await page.mouse.move(moveX - 8, moveY)
    await expect(repeat).toHaveAttribute('data-selected','true')
    const rowBox = await template.boundingBox()
    await page.mouse.move(rowBox.x+rowBox.width*.1,rowBox.y+rowBox.height/2,{steps:9})
  } finally {
    await page.mouse.up()
  }
  await expect.poll(async()=>Number(await repeat.getAttribute('data-start'))).toBeGreaterThan(63)
  await expect(repeat).toHaveAttribute('data-width',repeatTracks)
  await expect(count.getByRole('button',{name:/انتخاب فیلد/})).toBeVisible()
  await count.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
  await expect(count).toHaveAttribute('data-selected','true')
  const templateWidth = await yarn.getAttribute('data-width')
  const repetitionStart = await repeat.getAttribute('data-start')
  await page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true}).click()
  await expect(page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true})).toBeHidden()
  await page.reload()
  await expect(yarn).toHaveAttribute('data-width',templateWidth)
  await page.locator('#production-weft-count').fill('3')
  await expect(page.locator('[data-weft-row]')).toHaveCount(3)
  for(const row of await page.locator('[data-layout-group="weft-step"]').all()){
    const pick=row.locator('[data-layout-id="weft-yarn"]')
    const times=row.locator('[data-layout-id="weft-repeat"]')
    await expect(pick).toHaveAttribute('data-width',templateWidth)
    await expect(times).toHaveAttribute('data-width',repeatTracks)
    await expect(times).toHaveAttribute('data-start',repetitionStart)
    expect(await pick.getAttribute('data-row')).toBe(await times.getAttribute('data-row'))
  }
})

test('a saved split warp row opens as a compact single row in entry and layout modes', async ({page}) => {
  const legacy = [
    ['warp-yarn',1,0,66], ['warp-repeat',1,89,31], ['warp-extra-cm',2,0,31],
  ].map(([id,row,start,width],index) => ({id,group:'warp-step',row,start,width,order:index+1,enter:null,skip:false}))
  await seedOrganizationLayout(page, '/ProductionAnalysis', 'production-analysis', () => ({version:2,fields:legacy}))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const stages = page.locator('[data-beam-field="PatternStageCount"]').first()
  await stages.fill('2')
  await stages.dispatchEvent('change')
  const row = page.locator('[data-layout-group="warp-step"]:not([data-layout-replica])').first()
  const field = id => row.locator(`[data-layout-id="${id}"]`)
  const yarn = field('warp-yarn')
  const repeat = field('warp-repeat')
  const extra = field('warp-extra-cm')
  const check = async () => {
    for (const control of [yarn,repeat,extra]) await expect(control).toHaveAttribute('data-row','1')
    const [yarnBox, repeatBox, extraBox] = await Promise.all([yarn,repeat,extra].map(control => control.boundingBox()))
    expect(Math.abs(yarnBox.y-repeatBox.y)).toBeLessThan(1)
    expect(Math.abs(yarnBox.y-extraBox.y)).toBeLessThan(1)
    expect(yarnBox.width).toBeGreaterThan(repeatBox.width + extraBox.width)
  }
  await check()
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  await extra.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
  await expect(page.getByRole('spinbutton',{name:'ردیف فیلد',exact:true})).toBeDisabled()
  await check()
})

test('production main fields and warp controls remain independently selectable and resizable', async ({page}) => {
  await page.setViewportSize({width:1550,height:1100})
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  const main = page.locator('.record-editor-surface > .layout-grid[data-layout-group="main"]')
  const field = (host,id) => host.locator(`[data-layout-id="${id}"]`).first()
  for (const [grid,id,neighbor] of [
    [main,'Input_ReedCm','Input_WeftPerCm'],
    [page.locator('[data-layout-group="beam-header"]:not([data-layout-replica])'),'beam-ends','beam-yarn-count'],
    [page.locator('[data-layout-group="warp-step"]:not([data-layout-replica])'),'warp-yarn','warp-extra-cm'],
  ]) {
    const control=field(grid,id)
    const other=field(grid,neighbor)
    const position=await other.getAttribute('data-start')
    const otherWidth=await other.getAttribute('data-width')
    const width=Number(await control.getAttribute('data-width'))
    await control.getByRole('button',{name:/انتخاب فیلد/}).press('Enter')
    await expect(control).toHaveAttribute('data-selected','true')
    await expect(control.locator(':scope > .layout-resize')).toBeVisible()
    const editor=page.getByRole('spinbutton',{name:'عرض فیلد',exact:true})
    const minTracks=await grid.evaluate((element,min) =>
      Math.ceil((min + Number(element.dataset.layoutInlineGutter)) * 120 / element.clientWidth), id==='beam-ends' ? 124 : 108)
    await editor.fill(String(width-3))
    await editor.press('Tab')
    await expect(control).toHaveAttribute('data-width',String(Math.max(width-3,minTracks)))
    await expect(control).toHaveAttribute('data-selected','true')
    await expect(other).toHaveAttribute('data-start',position)
    await expect(other).toHaveAttribute('data-width',otherWidth)
  }
  await page.getByRole('button',{name:'انصراف',exact:true}).last().click()
})

test('planned waste is a calculation and is absent from form entry and layout editing', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const form=page.locator('#production-estimate')
  const removed=['Input.WarpWastePercent','Input.WeftWastePercent','Input.UseSuggestedWeftWaste']
  for(const name of removed) await expect(form.locator(`[name="${name}"]`)).toHaveCount(0)
  await expect(form.locator('#Input_PickExtraCm')).toBeEditable()
  const posted=await form.evaluate(element=>{
    const url=new URL(element.action)
    url.searchParams.set('handler','Preview')
    return {url:url.href, data:Object.fromEntries([...new FormData(element)].filter(([,value])=>typeof value==='string'))}
  })
  Object.assign(posted.data,{'Input.WarpWastePercent':'not-a-number','Input.WeftWastePercent':'not-a-number','Input.UseSuggestedWeftWaste':'false'})
  const result=await page.request.post(posted.url,{multipart:posted.data})
  expect(result.ok()).toBe(true)
  const {errors}=await result.json()
  for(const name of removed) expect(errors).not.toHaveProperty(name.split('.').at(-1))
  expect(Object.keys(errors).some(name=>removed.includes(name))).toBe(false)
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  await expect(form.locator('[data-layout-id="Input_WarpWastePercent"],[data-layout-id="Input_WeftWastePercent"]')).toHaveCount(0)
})

test('weft and warp summaries stay centered and notes never shift their input rows', async ({page}) => {
  const amount = {net:'۱۲۰', waste:'۵', total:'۱۲۵'}
  const lower = {net:'۷۰', waste:'۲', total:'۷۲'}
  let showWeights = true
  await page.route(/handler=Preview(?:&|$)/, route => route.fulfill({json:{
    weights:showWeights ? {total:amount, weft:amount, warp:amount, weftRows:[amount],
      beams:{Single:amount, Upper:amount, Lower:lower},
      warpRows:{Single:[amount], Upper:[amount], Lower:[lower]}} : null,
  }}))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const weft = page.locator('[data-production-section="production-weft"]')
  const warp = page.locator('[data-production-section="production-beams"]')
  for (const [section,title] of [[weft,'پود'],[warp,'تار']]) {
    const heading = section.getByRole('heading',{name:title,exact:true})
    await expect(heading).toHaveCSS('font-size','21px')
    await expect(heading).toHaveCSS('font-weight','700')
    await expect(heading).toHaveText(title === 'پود' ? 'پـــود' : 'تــــار')
  }
  await expect(warp.locator('[data-warp-stage-caption]')).toHaveText('تعداد نخ')
  await expect(warp.locator('select[data-beam-field="Allocation"], [data-layout-id="beam-allocation"]')).toHaveCount(0)
  await page.locator('#Input_ReedCm').fill('160')
  const stages = page.locator('#production-weft-count')
  await stages.fill('2')
  await stages.dispatchEvent('change')
  const warpStages = warp.locator('[data-beam-field="PatternStageCount"]').first()
  await warpStages.fill('2')
  await warpStages.dispatchEvent('change')
  await warp.locator('[data-beam-field="Ends"]').first().fill('1760')
  const below = async (control, note) => {
    await expect(note).toBeVisible()
    const [field, text] = await Promise.all([control.boundingBox(), note.boundingBox()])
    expect(text.y).toBeGreaterThanOrEqual(field.y + field.height - 1)
  }
  await below(warp.locator('[data-beam-field="Ends"]').first(), warp.locator('[data-beam-density]').first())
  for (const [section,key] of [[weft,'weft-row'],[warp,'warp-row']]) {
    const note = section.locator(`[data-production-consumption="${key}"]`).first()
    await expect(note).toBeVisible()
    if (section === weft) {
      const [repeat, text] = await Promise.all([
        section.locator('[data-weft-field="Repeat"]').first().boundingBox(), note.boundingBox()
      ])
      expect(text.x + text.width).toBeLessThanOrEqual(repeat.x)
      expect(Math.abs(text.y + text.height / 2 - repeat.y - repeat.height / 2)).toBeLessThan(3)
    } else await below(section.locator('[data-production-yarn-picker]').first(), note)
    await expect(note.locator('[data-consumption-net]')).toHaveText('۱۲۰')
    await expect(note).toHaveCSS('color','rgb(83, 102, 108)')
  }
  const select = warp.locator('#production-toggle-beam')
  await expect(select.locator('option[value="3"]:not(:disabled)')).toHaveCount(0)
  const checkBeamHeading = async (beam, title) => {
    await expect(beam.locator('.production-beam-card')).toHaveAttribute('aria-label', title)
    await expect(beam.locator('[data-beam-ends-caption]')).toHaveText(
      title === 'چلهٔ تکی' ? 'تعداد سرنخ' : 'تعداد سرنخ ' + title)
    const [ends, count] = await Promise.all([
      beam.locator('[data-beam-field="Ends"]').boundingBox(),
      beam.locator('[data-beam-field="PatternStageCount"]').boundingBox()])
    expect(count.x + count.width).toBeLessThan(ends.x)
    expect(count.height).toBe(ends.height)
    expect(ends.y).toBe(count.y)
    const gap = await sectionGap()
    expect(ends.x - count.x - count.width).toBeCloseTo(gap, 0)
    expect(Math.abs(count.width - ends.width)).toBeLessThan(1)
    return ends
  }
  const sectionGap = () => page.locator('.production-yarn-layout').evaluate(layout =>
    parseFloat(getComputedStyle(layout).getPropertyValue('--production-yarn-gap')))
  const firstWeft = weft.locator('[data-production-yarn-picker]').first()
  await checkBeamHeading(warp.locator('[data-beam]').first(),'چلهٔ تکی')
  await expect(warp.locator('.production-beam-selector .production-row-caption')).toHaveCSS('font-weight','700')
  const firstEnds = warp.locator('[data-beam-field="Ends"]').first()
  const [warpBox,weftBox] = await Promise.all([firstEnds.boundingBox(),firstWeft.boundingBox()])
  const chooser = await select.boundingBox()
  expect(chooser.y + chooser.height).toBeLessThan(warpBox.y)
  expect(chooser.width).toBeGreaterThan(110)
  expect(chooser.height).toBe(warpBox.height)
  expect(warpBox.height).toBe(weftBox.height)
  await expect(warp.locator('.production-beam-card').first()).toHaveCSS('border-top-width','0px')
  await expect(warp.locator('[data-warp-field="ExtraPercent"]').first().locator('..')).toHaveText(/CM/)
  const [yarnWidth,repeatWidth,extraWidth] = await Promise.all(
    ['[data-production-yarn-picker]','[data-warp-field="Repeat"]','[data-warp-field="ExtraPercent"]']
      .map(selector => warp.locator(selector).first().boundingBox().then(box => box.width)))
  expect(yarnWidth).toBeGreaterThan(repeatWidth + extraWidth)
  for (const section of [weft,warp]) {
    const header = section.locator('.production-column-heading')
    const [frame,title,summary] = await Promise.all([header.boundingBox(),
      header.locator('h2').boundingBox(), header.locator('.production-consumption').boundingBox()])
    expect(Math.abs(title.y + title.height / 2 - summary.y - summary.height / 2)).toBeLessThan(3)
    expect(Math.abs(frame.x + frame.width / 2 - summary.x - summary.width / 2)).toBeLessThan(3)
  }
  const warpLabel = warp.locator('[data-production-consumption="warp"] [data-consumption-label]')
  await expect(warpLabel).toHaveText('مصرف نخ‌های چله')
  await expect(warp.locator('[data-production-consumption="beam"]')).toBeHidden()

  const inputTops = section => section.locator(':is([data-weft-row],[data-warp-row])').evaluateAll(rows => {
    const origin = rows[0].getBoundingClientRect().top
    return rows.map(row => [...row.querySelectorAll('[data-production-yarn-picker], input[data-weft-field=Repeat], input[data-warp-field=Repeat], input[data-warp-field=ExtraPercent]')]
      .map(input => input.getBoundingClientRect().top - origin))
  })
  const checkAligned = async section => {
    const tops = await inputTops(section)
    expect(tops).toHaveLength(2)
    for (const row of tops) expect(Math.max(...row) - Math.min(...row)).toBeLessThan(1)
    return tops
  }
  const checkYarnColumns = async (matchWidths = true) => {
    await expectWeftAnchored(page)
    await expect.poll(() => page.locator('.production-yarn-layout').evaluate((layout, matchWidths) => {
      const bounds = node => node.getBoundingClientRect()
      const boxes = (node, selector) => [...node.querySelectorAll(selector)].map(bounds)
      const weftRows = boxes(layout, '[data-weft-row] [data-production-yarn-picker]')
      const warpRows = boxes(layout, '#production-toggle-beam, [data-beam-field="Ends"], [data-warp-row] [data-production-yarn-picker]')
      const errors = {}
      const gap = parseFloat(getComputedStyle(layout).getPropertyValue('--production-yarn-gap'))
      const record = (key, values) => {
        const difference = Math.max(...values.map(Math.abs))
        if (difference >= 0.5) errors[key] = difference
      }
      weftRows.slice(0, warpRows.length).forEach((box, i) => record('column row ' + i, [box.top - warpRows[i].top]))
      for (const [i, row] of [...layout.querySelectorAll('[data-weft-row], [data-warp-row], [data-layout-group="beam-header"]')].entries()) {
        const controls = boxes(row, 'input:not([type="hidden"])').filter(box => box.height > 0)
        record('control alignment ' + i, controls.flatMap(box => [box.top - controls[0].top, box.height - 36]))
      }
      if (matchWidths) {
        const yarnWidth = bounds(layout.querySelector('[data-layout-id="warp-yarn"]')).width
        const repeatWidth = bounds(layout.querySelector('[data-layout-id="warp-repeat"]')).width
        for (const [i, row] of [...layout.querySelectorAll('[data-layout-group="weft-step"], [data-layout-group="warp-step"]')].entries()) {
          const [yarn, repeat, extra] = boxes(row, '[data-layout-id]').sort((a, b) => b.right - a.right)
          const compact = row.dataset.layoutGroup === 'weft-step'
          const sizes = compact
            ? [repeat.width - Math.max(40, bounds(row).width * .12), yarn.left - repeat.right - 8]
            : [yarn.width - yarnWidth, repeat.width - repeatWidth, yarn.left - repeat.right - gap]
          if (extra) sizes.push(repeat.left - extra.right - gap)
          record('column widths and gaps ' + i, sizes)
        }
      }
      return errors
    }, matchWidths)).toEqual({})
  }
  await checkYarnColumns()
  const firstPitch = (await inputTops(weft)).map(row => row[0])
  await expect(page.locator('#production-cycle')).toHaveCount(0)
  const picks = page.locator('#production-weft-picks')
  const budget = page.locator('#production-weft-budget')
  await setWeftCycleMode(page, true)
  await picks.fill('2')
  await expect(budget).toBeHidden()
  await picks.fill('3')
  await expect(budget).toContainText('جمع تکرارها هنوز به تعداد پود سیکل نرسیده است.')
  await checkYarnColumns()
  await picks.fill('2')
  await expect(budget).toBeHidden()
  const before = [await checkAligned(weft), await checkAligned(warp)]
  showWeights = false
  await page.locator('#Input_ReedCm').fill('161')
  await expect(weft.locator('[data-production-consumption="weft-row"]').first()).toBeHidden()
  await checkYarnColumns()
  for (const [index, section] of [weft,warp].entries()) {
    const after = await checkAligned(section)
    after.forEach((row,i) => row.forEach((top,j) => expect(top).toBeCloseTo(before[index][i][j], 0)))
  }
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  await checkAligned(weft)
  await checkAligned(warp)
  await checkYarnColumns(false)
  await page.getByRole('button',{name:'انصراف',exact:true}).last().click()

  if (Number(await select.getAttribute('data-max-beams')) >= 2) {
    showWeights = true
    await warpStages.fill('1')
    await warpStages.dispatchEvent('change')
    await select.selectOption('2')
    await expect(warp.locator('[data-warp-stage-caption]')).toHaveText(
      ['تعداد نوع نخ چلهٔ پایین','تعداد نوع نخ چلهٔ بالا'])
    await expect(warp.locator('[data-production-consumption="warp-row"] [data-consumption-net]').first()).toHaveText('۷۰')
    await expect(warpLabel).toHaveText('جمع چله‌ها')
    await checkYarnColumns()
    const dualPitch = (await inputTops(weft)).map(row => row[0])
    expect(dualPitch[1] - dualPitch[0]).toBeCloseTo(firstPitch[1] - firstPitch[0], 0)
    const first = await checkBeamHeading(warp.locator('[data-beam]').first(),'چلهٔ پایین')
    const secondBeam = warp.locator('[data-beam]').last()
    await expect(secondBeam.locator('#production-toggle-beam')).toHaveCount(0)
    const second = await checkBeamHeading(secondBeam,'چلهٔ بالا')
    expect(second.y).toBeGreaterThan(first.y)
    const activeChooser = await select.boundingBox()
    expect(activeChooser.y + activeChooser.height).toBeLessThan(first.y)
    for (const beam of await warp.locator('[data-beam]').all())
      await below(beam.locator('[data-beam-field="Ends"]'), beam.locator('[data-production-consumption="beam"]'))
    const splitter = page.getByRole('separator', {name:'تنظیم عرض ستون‌های پود و چله'})
    if (await splitter.isVisible()) {
      for (let i = 0; i < 7; i++) await splitter.press('ArrowRight')
      await checkYarnColumns()
    }
    const count = Math.min(8, Number(await picks.getAttribute('max')))
    // Seed the cycle without focusing its incomplete value so the row-count test can proceed.
    await picks.evaluate((control, count) => {
      control.value = String(count)
      control.dispatchEvent(new Event('input', {bubbles:true}))
    }, count)
    await stages.fill(String(count))
    await stages.dispatchEvent('change')
    await expect(weft.locator('[data-weft-row]')).toHaveCount(count)
    const upperStages = secondBeam.locator('[data-beam-field="PatternStageCount"]')
    await warpStages.fill('3')
    await warpStages.dispatchEvent('change')
    await upperStages.fill('2')
    await upperStages.dispatchEvent('change')
    await expect(warp.locator('[data-warp-row]')).toHaveCount(5)
    await checkYarnColumns()
  }
})

test('one warp count creates the rows and their contract preserves repeat order', async ({page}) => {
  await seedOrganizationLayout(page, '/ProductionAnalysis', 'production-analysis', () => ({
    version:2,fields:[
      {id:'beam-ends',group:'beam-header',row:1,start:0,width:40,order:1,enter:null,skip:false},
      {id:'beam-yarn-count',group:'beam-header',row:2,start:0,width:44,order:2,enter:null,skip:false}
    ]
  }))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const beam = page.locator('#production-beams [data-beam]').first()
  await expect(beam.locator('[data-layout-id="beam-yarn-count"]')).toHaveAttribute('data-row','1')
  const [ends, count] = await Promise.all([beam.locator('[data-beam-field="Ends"]').boundingBox(),
    beam.locator('[data-beam-field="PatternStageCount"]').boundingBox()])
  expect(Math.abs(ends.y - count.y)).toBeLessThan(2)
  expect(count.x + count.width).toBeLessThan(ends.x)
  await expect(beam.locator('[data-beam-field="YarnTypes"]')).toHaveCount(0)
  const stages = beam.locator('[data-beam-field="PatternStageCount"]')
  await expect(stages).toBeEditable()
  await expect(beam.locator('[data-warp-row]')).toHaveCount(1)
  await stages.fill('2')
  await stages.dispatchEvent('change')
  await expect(beam.locator('[data-warp-row]')).toHaveCount(2)
  await stages.fill('3')
  await stages.dispatchEvent('change')
  const repeats = beam.locator('[data-warp-field="Repeat"]')
  await expect(repeats).toHaveCount(3)
  for (const [index,repeat] of ['1','2','1'].entries()) {
    await beam.locator('[data-production-yarn-picker]').nth(index).press('ArrowDown')
    await page.locator('#production-yarn-options [role="option"]').first().click()
    await repeats.nth(index).fill(repeat)
  }
  await expect(beam.locator('[data-warp-pattern-total]')).toHaveText('جمع تکرار: ۴')
  await expect(repeats.nth(1)).toHaveValue('2')
})

test('production uses the machine setting and inherits editable per-yarn warp allowance', async ({page})=>{
  await page.goto(base+'/ProductionAnalysis?entry=true')
  const form=page.locator('#production-estimate')
  for(const name of ['RawWidthCm','FinishedWidthCm','WarpExtraPercent','CycleCapacity'])
    await expect(form.locator(`[name="Input.${name}"]`)).toHaveCount(0)
  const picks=form.locator('#production-weft-picks')
  const initial=Number(await form.getAttribute('data-cycle-capacity'))
  expect(initial).toBeLessThanOrEqual(8)
  await expect(picks).toHaveJSProperty('readOnly', true)
  const repeats = form.locator('[data-weft-row] [data-weft-field="Repeat"]')
  const count = form.locator('#production-weft-count')
  await count.fill('2')
  await count.dispatchEvent('change')
  await repeats.first().fill('12')
  await repeats.last().fill('18')
  await expect(picks).toHaveValue('30')
  await expect(repeats.last()).toHaveValue('18')

  const allowances=form.locator('[data-warp-field="ExtraPercent"]:visible')
  await allowances.first().fill('5')
  const stages=form.locator('[data-beam-field="PatternStageCount"]').first()
  await stages.fill('2')
  await stages.dispatchEvent('change')
  await expect(allowances).toHaveCount(2)
  await expect(allowances.nth(1)).toHaveValue('5')
  await allowances.nth(1).focus()
  await allowances.nth(1).press('2')
  await expect(allowances.nth(1)).toHaveValue('2')
  await allowances.first().fill('7')
  await expect(allowances.nth(1)).toHaveValue('2')

  const dialog = await openOperationalSettings(page)
  const setting = dialog.locator('#production-cycle-setting')
  await expect(setting).toHaveValue(String(initial))
  await expect(setting).toBeFocused()
  await expect(dialog.locator('#production-cycle-help')).toHaveText('تعداد تکرار هر پود را وارد کنید تا الگو دوباره از اول شروع شود.')
  await setting.fill('9')
  await dialog.locator('[data-cycle-settings-save]').click()
  await expect(dialog.locator('[data-cycle-settings-error]')).toBeVisible()
  await dialog.locator('[data-cycle-settings-cancel]').click()
  await setWeftCycleMode(page, true)
  await expect(picks).toBeEditable()
  await picks.fill('31')
  await expect(form.locator('#production-weft-budget')).toContainText('هنوز به تعداد پود سیکل نرسیده')
  await picks.fill('30')
  await expect(form.locator('#production-weft-budget')).toBeHidden()
})

test('weft capacity persists on the server and overrides posted analysis values', async ({page})=>{
  test.skip(process.env.PRICING_FORM_TEST_WRITES!=='isolated-copy','Requires an isolated writable copy')
  await page.goto(base+'/ProductionAnalysis?entry=true')
  const form=page.locator('#production-estimate')
  const original=Number(await form.getAttribute('data-cycle-capacity'))
  const request=await form.evaluate(element=>{
    const settings=new URL(element.action)
    const preview=new URL(element.action)
    settings.searchParams.set('handler','CycleSettings')
    preview.searchParams.set('handler','Preview')
    const data=Object.fromEntries([...new FormData(element)].filter(([,value])=>typeof value==='string'))
    return {settings:settings.href,preview:preview.href,data}
  })
  const originalMode = await form.getAttribute('data-weft-cycle-manual')
  const save = (capacity, requireEnteredCycle) => page.request.post(request.settings,{form:{capacity,requireEnteredCycle,
    __RequestVerificationToken:request.data.__RequestVerificationToken}})
  try {
    expect((await save(9, 'true')).status()).toBe(400)
    expect(await (await save(8, 'true')).json()).toEqual({capacity:8,requireEnteredCycle:true})
    const rows = Object.fromEntries(Array.from({length:9}, (_, i) => [
      [`Input.Weft[${i}].YarnId`, String(i + 1)], [`Input.Weft[${i}].Repeat`, '4']
    ]).flat())
    const attempt=await page.request.post(request.preview,{multipart:{...request.data,...rows,
      'Input.CycleCapacity':'12','Input.WeftStageCount':'9','Input.WeftPickCount':'36'}})
    expect(attempt.ok()).toBe(true)
    const {errors}=await attempt.json()
    expect(errors['Input.Weft']).toContain('ظرفیت')
    await page.reload()
    await expect(form.locator('#production-weft-picks')).toBeEditable()
  } finally {
    expect((await save(original, originalMode)).ok()).toBe(true)
  }
})

test('table search remains readable and the cell menu copies and filters @form-gate', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => {
      sessionStorage.setItem('form-check-clipboard', text)
    } } })
  })
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  const table = page.locator('.base-grid-boundary:visible').first()
  const cells = table.locator('tbody tr:not([aria-busy=true]) td[data-column="code"]')
  const search = table.locator('.grid-search-control input[type="search"]')
  await expect(search).toBeVisible()
  expect(await search.evaluate(input => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(13)
  await expect(cells.first()).toBeVisible()
  const value = (await cells.first().innerText()).trim()
  await cells.first().click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'عملیات سلول' })
  await expect(menu).toBeInViewport()
  await expect(menu).toHaveCSS('position', 'fixed')
  await menu.getByRole('menuitem', { name: 'کپی سلول', exact: true }).click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('form-check-clipboard'))).toBe(value)
  await cells.first().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'فقط همین مقدار', exact: true }).click()
  await expect.poll(async () => (await cells.allTextContents()).map(text => text.trim())).toEqual([value])
})

test('fabric selector returns the selected row to the analysis form', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: /آنالیز جدید/ }).click()
  await page.locator('#production-catalog-trigger').click()
  await page.locator('#production-browse-products').click()
  const dialog = page.locator('#production-catalog-dialog')
  const row = dialog.locator('tbody tr[data-row-index]:not([aria-busy=true])').first()
  const code = (await row.locator('[data-column="code"]').innerText()).trim()
  await row.click()
  const choose = dialog.locator('[data-record-action="choose"]')
  await expect(choose).toBeVisible()
  await expect(choose).toBeEnabled()
  await choose.click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('[data-production-code-picker]')).toHaveValue(code)
  expect(errors).toEqual([])
})

test('one pick and full cycles keep fixed repeats out of keyboard navigation', async ({ page }) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const form = page.locator('#production-estimate')
  const picks = form.locator('#production-weft-picks')
  const count = form.locator('#production-weft-count')
  const repeats = form.locator('[data-weft-row] [data-weft-field="Repeat"]')
  await setWeftCycleMode(page, true)
  await picks.fill('1')
  await expect(count).toHaveAttribute('max','12')
  await expect(repeats).toHaveCount(1)
  await expect(repeats.first()).toHaveValue('1')
  await expect(repeats.first()).toHaveJSProperty('readOnly',true)
  await expect(repeats.first()).toHaveAttribute('tabindex','-1')

  const capacity = Number(await form.getAttribute('data-cycle-capacity'))
  await picks.fill(String(capacity))
  await count.fill(String(capacity))
  await count.dispatchEvent('change')
  await expect(repeats).toHaveCount(capacity)
  for (const repeat of await repeats.all()) {
    await expect(repeat).toHaveValue('1')
    await expect(repeat).toHaveJSProperty('readOnly',true)
    await expect(repeat).toHaveAttribute('tabindex','-1')
  }
  if (capacity > 2) {
    await count.fill('2')
    await count.dispatchEvent('change')
    await expect(repeats.first()).toBeEditable()
    await expect(repeats.first()).not.toHaveAttribute('tabindex','-1')
  }
})

test('weft cycle accepts two editable repeats totalling three', async ({ page }) => {
  if (process.env.PRICING_FORM_GATE_ASSETS)
    await page.route(/handler=Preview(?:&|$)/, route => route.fulfill({ json: { errors:{}, lameYarns:[] } }))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const picks = page.locator('#production-weft-picks')
  const count = page.locator('#production-weft-count')
  const budget = page.locator('#production-weft-budget')
  const plan = page.locator('#Input_WeftPlanPickCount')
  const planStatus = page.locator('#production-weft-plan-status')
  await expect(plan).toBeVisible()
  await plan.fill('800')
  const repeats = page.locator('#production-weft input[data-weft-field="Repeat"]')
  await setWeftCycleMode(page, true)
  await count.focus()
  await count.press('Control+a')
  await count.press('2')
  await count.press('Enter')
  await expect(picks).toBeFocused()
  await picks.fill('3')
  await picks.press('Enter')
  await expect(page.locator('#production-weft [data-production-yarn-picker]').first()).toBeFocused()
  await page.locator('#production-yarn-options [role="option"]').first().click()
  await expect(repeats).toHaveCount(2)
  await expect(picks).toHaveJSProperty('validationMessage','')
  await expect(budget).toContainText('جمع تکرارها هنوز به تعداد پود سیکل نرسیده است.')
  await expect(picks).not.toHaveClass(/is-invalid/)
  const form = page.locator('#production-estimate')
  await form.evaluate(element => { element.noValidate = true })
  await repeats.first().press('F3')
  await expect(repeats.first()).toBeFocused()
  const rowWarning = form.locator('#production-weft-row-warning')
  await expect(rowWarning).toBeVisible()
  await expect(rowWarning).toContainText('هنوز به تعداد پود سیکل نرسیده')
  await repeats.first().fill('1')
  await repeats.last().fill('2')
  await expect(planStatus).toHaveText('۲۶۶ سیکل کامل · باقی‌مانده: ۲ پود')
  await expect(planStatus).toHaveClass(/text-danger/)
  await expect(repeats.last()).toBeFocused()
  await repeats.last().press('F3')
  await plan.fill('801')
  await expect(planStatus).toHaveText('۲۶۷ سیکل کامل')
  await expect(planStatus).not.toHaveClass(/text-danger/)
  await expect(rowWarning).toBeHidden()
  await expect(repeats.first()).toHaveValue('1')
  await expect(repeats.last()).toHaveValue('2')
  await expect(budget).toBeHidden()
  await expect(picks).toHaveJSProperty('validationMessage','')
})

test('a saved yarn can be selected back into each originating analysis row', async ({page}) => {
  const materials = [20, 76]
  const selectedIds = []
  for (const materialId of materials) {
    const response = await page.request.get(base + '/ProductionAnalysis?handler=YarnOptions&materialId=' + materialId)
    const {items} = await response.json()
    expect(items.map(row => row.materialId)).toEqual([materialId])
    selectedIds.push(String(items[0].id))
  }
  let saves = 0
  await page.route(url => url.pathname === '/Materials' && url.searchParams.get('handler') === 'Save', async route => {
    expect(new URLSearchParams(route.request().postData()).get('PickYarn')).toBe('true')
    const query = new URLSearchParams({KindFilter:'نخ', PickYarn:'true', embedded:'1', saved:'created', FocusId:String(materials[saves++])})
    await route.fulfill({status:303, headers:{location:'/Materials?' + query}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await setWeftCycleMode(page, true)
  await page.locator('#production-weft-picks').fill('3')
  const count = page.locator('#production-weft-count')
  await count.fill('2')
  await count.dispatchEvent('change')
  const pickers = page.locator('[data-weft-row] [data-production-yarn-picker]')
  await expect(pickers).toHaveCount(2)
  const dialog = page.locator('#production-yarn-catalog')
  const catalog = dialog.frameLocator('iframe')
  for (const [index, materialId] of materials.entries()) {
    const picker = pickers.nth(index)
    if (index === 0) {
      await picker.press('Enter')
      await page.locator('[data-define-yarn]').click()
    } else await picker.press('Insert')
    const form = catalog.locator('#yarn-catalog-form')
    await expect(form).toHaveAttribute('data-record-mode', 'entry')
    await expect(form.locator('#Input_Yarn_ShortName')).toHaveCSS('font-size', '15.26px')
    await expectOperationalTypography(catalog.locator('[data-app-main-panel]'))
    const choose = form.locator('[data-record-action=choose]')
    await expect(choose).toBeHidden()
    await expect(form.locator('#Input_Yarn_Code')).not.toHaveValue('')
    await form.locator('#Input_Yarn_ShortName').fill('نخ آزمایشی برای انتخاب از آنالیز')
    await form.locator('#Input_Yarn_Count').fill('200')
    await form.locator('#Input_Yarn_CountSystem').selectOption('Denier', {force:true})
    await form.locator('[data-record-action=save]').click()
    await expect(form).toHaveAttribute('data-focus-id', String(materialId))
    await expect(form.locator('.text-success[role=status]')).toContainText('نخ جدید ثبت شد.')
    await expect(choose).toBeEnabled()
    const selected = catalog.locator('#yarn-catalog-grid tbody tr.is-selected')
    await expect(selected).toBeFocused()
    if (index === 0) await choose.click()
    else await selected.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(picker.locator('..').locator('input[type=hidden]')).toHaveValue(selectedIds[index])
  }
  await expect(pickers.first().locator('..').locator('input[type=hidden]')).toHaveValue(selectedIds[0])
  await expect(page.locator('#production-weft-count')).toHaveValue('2')
  expect(saves).toBe(2)
})

test('reopening a yarn lookup highlights the committed yarn and Enter advances', async ({ page }) => {
  const selected = { id:-76, materialId:76, code:'76', name:'کروچت نایس', detail:'مشخصات ثبت‌شده' }
  const unrelated = { id:-20, materialId:20, code:'20', name:'اسپان', detail:'مشخصات ثبت‌شده' }
  await page.route(/handler=YarnOptions(?:&|$)/, route => {
    const query = new URL(route.request().url()).searchParams
    const items = query.get('search') ? [selected] : query.get('selectedId') === '-76'
      ? [selected, unrelated] : [unrelated]
    return route.fulfill({ json:{items,hasMore:false} })
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await setWeftCycleMode(page, true)
  await page.locator('#production-weft-picks').fill('1')
  const picker = page.locator('[data-weft-row] [data-production-yarn-picker]').first()
  const field = picker.locator('..')
  const committed = field.locator('input[type="hidden"]')
  const language = field.locator('.record-language')
  await expect(language).toBeVisible()
  await language.click()
  await expect(picker).toBeFocused()
  await expect(language).toHaveText('فا')
  await picker.fill('76')
  const list = page.locator('#production-yarn-options')
  await expect(list.locator('[data-highlighted="true"]')).toContainText('76')
  await picker.press('Enter')
  await expect(committed).toHaveValue('-76')
  await picker.press('Enter')
  await expect(list.locator('[data-highlighted="true"]')).toContainText('76')
  await expect(picker).toHaveAttribute('aria-activedescendant','production-yarn-option--76')
  await picker.press('Enter')
  await expect(picker).not.toBeFocused()
  await expect(committed).toHaveValue('-76')
  await expect(page.locator('#production-yarn-popup')).not.toBeVisible()
  const fixedRepeat = page.locator('[data-weft-row] [data-weft-field="Repeat"]').first()
  await expect(fixedRepeat).not.toBeFocused()
  await picker.press('Tab')
  await expect(fixedRepeat).not.toBeFocused()
})

test('fabric group and type use the code lookup and only save listed choices', async ({ page }) => {
  const popup = page.locator('[data-component-popup]:visible, .production-lookup-popup:popover-open')
  const search = popup.locator('input[type="search"]')
  async function choose(label, source, query, value) {
    const original = await source.inputValue()
    const trigger = page.getByRole('combobox', { name: 'باز کردن فهرست ' + label, exact: true })
    await trigger.press('ArrowDown')
    await expect(search).toBeFocused()
    await expect(source).toBeHidden()
    await expect(trigger).not.toHaveAttribute('aria-invalid','true')
    await expect(popup).toHaveClass(/production-lookup-popup/)
    await expect(popup.locator('.typing-language')).toBeVisible()
    await expect(popup.getByRole('option').first()).toHaveCSS('font-size','16px')
    await expect(popup.locator('.production-lookup-actions button:not([data-lookup-expand]):visible')).toHaveCount(0)
    await expect(popup.locator('.number-confirm, .number-row-add, .new-number-row')).toHaveCount(0)
    await search.fill('گزینه نامعتبر آزمایشی')
    await search.press('Enter')
    await expect(source).toHaveValue(original)
    await search.press('Escape')
    await expect(popup).toHaveCount(0)
    await expect(source).toHaveValue(original)
    await trigger.click()
    await search.fill(query)
    await expect(source).toHaveValue(original)
    await expect(popup.getByRole('option')).toHaveCount(1)
    const compact = (await popup.boundingBox()).width
    const initialField = await trigger.boundingBox()
    const toggle = popup.locator('[data-lookup-expand]')
    const active = await search.getAttribute('aria-activedescendant')
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-pressed','true')
    expect((await popup.boundingBox()).width).toBeGreaterThan(compact)
    await expect(search).toHaveValue(query)
    await expect(search).toHaveAttribute('aria-activedescendant', active)
    expect(await trigger.boundingBox()).toEqual(initialField)
    await toggle.click()
    expect((await popup.boundingBox()).width).toBeCloseTo(compact, 0)
    await popup.locator('[data-lookup-resize]').press('ArrowLeft')
    expect((await popup.boundingBox()).width).toBeGreaterThan(compact)
    await search.press('Enter')
    await expect(source).toHaveValue(value)
    await expect(popup).toHaveCount(0)
  }
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: /آنالیز جدید/ }).click()
  for (const field of ['#Input_Group', '#Input_ProductType']) {
    await expect(page.locator(field)).toHaveAttribute('readonly', '')
    await expect(page.locator(field)).toHaveAttribute('tabindex', '-1')
  }

  await page.goto(base + '/FabricCatalog')
  await page.locator('#production-catalog-form [data-record-action="new"]').click()
  await page.locator('#Catalog_Code').fill('91340L01')
  await page.locator('#Catalog_Name').fill('پارچه آزمون انتخاب')
  const group = page.locator('#Catalog_ProductGroupName')
  const groupTrigger = page.getByRole('combobox', {name:'باز کردن فهرست گروه محصول', exact:true})
  const typeTriggerFabric = page.getByRole('combobox', {name:'باز کردن فهرست نوع محصول', exact:true})
  const productType = page.locator('#Catalog_ProductType')
  await expect(groupTrigger).toBeDisabled()
  await expect(group).toHaveValue('')
  await expect(productType).toHaveValue('')
  await expect(productType).toHaveJSProperty('required', true)
  await expect(productType.locator('option:not(:disabled)')).toHaveText(['رنگی', 'رنگ‌شو'])
  expect((await typeTriggerFabric.boundingBox()).x).toBeGreaterThan((await groupTrigger.boundingBox()).x)
  await typeTriggerFabric.click()
  await search.fill('رنگی')
  await search.press('Enter')
  await expect(productType).toHaveValue('WeavingAndFinishing')
  await expect(groupTrigger).toHaveAttribute('aria-expanded','true')
  await expect(popup.getByRole('option', {name:'ساتن', exact:true})).toBeVisible()
  await expect(popup.getByRole('option', {name:'132 رنگشو', exact:true})).toHaveCount(0)
  await expect(popup.getByRole('option', {name:/^بافت و تکمیل/})).toHaveCount(0)
  await search.fill('ساتن')
  await popup.getByRole('option', {name:'ساتن', exact:true}).click()
  await expect(group).toHaveValue('ساتن')
  await typeTriggerFabric.click()
  await popup.getByRole('option', {name:'رنگ‌شو', exact:true}).click()
  await expect(group).toHaveValue('')
  await groupTrigger.click()
  await expect(popup.getByRole('option', {name:'132 رنگشو', exact:true})).toBeVisible()
  await expect(popup.getByRole('option', {name:'ساتن', exact:true})).toHaveCount(0)
  await expect(popup.getByRole('option', {name:/^بافت و تکمیل/})).toHaveCount(0)

})

test('fabric catalog rejects a group from the other color on direct submit', async ({page}) => {
  await page.goto(base + '/FabricCatalog?embedded=1')
  const token = await page.locator('#production-catalog-form [name=__RequestVerificationToken]').inputValue()
  const response = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token, 'Catalog.Code':'91460A01', 'Catalog.Name':'آزمون گروه ناسازگار',
    'Catalog.IsCircularKnit':'false', 'Catalog.StatusSelection':'ReadyForSale',
    'Catalog.ProductGroupName':'ساتن', catalogProductionKind:'WeavingAndFinishingDyed'
  }})
  expect(response.status()).toBe(400)
  expect(await response.json()).toMatchObject({field:'group'})
})

test('shared group choice supports search, adding, permissions and Insert without leaving entry', async ({page}) => {
  await page.addInitScript(() => { window.open = url => { window.relatedChoiceUrl = url } })
  let added
  await page.route(url => url.searchParams.get('handler') === 'CreateGroup', async route => {
    const body = route.request().postData() || ''
    expect(body).toContain('name="__RequestVerificationToken"')
    added = 'QA-GROUP-LOOKUP'
    expect(body).toContain(added)
    expect(body).toContain('name="catalogProductionKind"')
    await route.fulfill({json:{name:added,fabricColor:'Colored'}})
  })
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  await form.locator('#Catalog_Code').fill('91360L01')
  await form.locator('#Catalog_Name').fill('پارچه آزمون گروه')
  const group = form.getByRole('combobox', {name:'باز کردن فهرست گروه محصول', exact:true})
  const popup = page.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  const initialUrl = page.url()
  await form.locator('#Catalog_ProductType + .production-choice-trigger').click()
  await popup.getByRole('option',{name:'رنگی',exact:true}).click()
  await group.press('ArrowDown')
  await expect(search).toBeFocused()
  await expect(popup.locator('.typing-language')).toBeVisible()
  await search.press('Insert')
  await expect(group).toBeFocused()
  expect(await page.evaluate(() => new URL(window.relatedChoiceUrl, location.href).pathname)).toBe('/ProductGroups')
  expect(page.url()).toBe(initialUrl)
  await group.click()
  await search.fill('QA-GROUP-LOOKUP')
  const add = popup.getByRole('button', {name:'افزودن گروه'})
  await expect(add).toBeVisible()
  await search.press('Enter')
  await expect(add).toBeFocused()
  await add.press('Enter')
  expect(added).toBeUndefined()
  await add.press('F3')
  await expect(form.locator('#Catalog_ProductGroupName')).toHaveValue('QA-GROUP-LOOKUP')
  expect(added).toBe('QA-GROUP-LOOKUP')
  await expect(group).toContainText('QA-GROUP-LOOKUP')

  await page.route(url => url.pathname === '/FabricCatalog' && !url.searchParams.has('handler'), async route => {
    const response = await route.fetch()
    const html = (await response.text()).replace(/ data-group-(?:create|form)-url="[^"]*"/g, '')
    await route.fulfill({response, body:html})
  })
  await page.goto(base + '/FabricCatalog')
  await page.locator('[data-record-action=new]').click()
  const restricted = page.getByRole('combobox', {name:'باز کردن فهرست گروه محصول', exact:true})
  await expect(restricted).not.toHaveAttribute('aria-keyshortcuts', /Insert/)
  await page.locator('#Catalog_Code').fill('91350L01')
  await page.locator('#Catalog_Name').fill('پارچه آزمون مجوز')
  await page.locator('#Catalog_ProductType + .production-choice-trigger').click()
  await page.locator('.production-lookup-popup:popover-open').getByRole('option',{name:'رنگی',exact:true}).click()
  await restricted.press('ArrowDown')
  const restrictedPopup = page.locator('.production-lookup-popup:popover-open')
  await restrictedPopup.getByRole('searchbox').fill('QA-NOT-ALLOWED')
  await expect(restrictedPopup.getByRole('button', {name:'افزودن گروه'})).toHaveCount(0)
  const width = (await restrictedPopup.boundingBox()).width
  await restrictedPopup.getByRole('button', {name:'بزرگ‌نمایی',exact:true}).click()
  expect((await restrictedPopup.boundingBox()).width).toBeGreaterThan(width)
  await expect(restrictedPopup.getByRole('searchbox')).toHaveValue('QA-NOT-ALLOWED')
})

test('temporary price in an app tab matches the legacy analysis typography', async ({page}) => {
  const view = page.frameLocator('iframe.app-tab-frame.is-active')
  const font = locator => locator.evaluate(element => getComputedStyle(element).fontSize)
  await page.goto(base + '/Analyses?Query=2186&embedded=1')
  const reference = {
    header: await font(page.locator('[data-historical-pricing] thead th').first()),
    cell: await font(page.locator('[data-historical-pricing] tbody td').first()),
    total: await font(page.locator('[data-historical-pricing] .production-pricing-total-row td')),
    search: await font(page.locator('[data-pricing-search-field] input'))
  }
  await page.goto(base + '/Home')
  await page.getByRole('button',{name:'قیمت‌گذاری',exact:true}).click()
  await page.getByRole('link',{name:'قیمت موقت',exact:true}).click()
  const workbench = view.locator('.temporary-price-workbench')
  await expect(workbench).toBeVisible()
  const activeTab = await page.locator('iframe.app-tab-frame.is-active').elementHandle()
  await (await activeTab.contentFrame()).goto(base + '/TemporaryPrice?ProductCode=3831Z3&embedded=1')
  await expect(workbench.getByRole('button', {name:'تنظیمات فرم', exact:true})).toBeVisible()
  await expect(workbench.locator('thead th').first()).toHaveCSS('font-size',reference.header)
  await expect(workbench.locator('tbody td').first()).toHaveCSS('font-size',reference.cell)
  await expect(workbench.locator('.final-row th').first()).toHaveCSS('font-size',reference.total)
  await expect(workbench.locator('.production-choice-trigger')).toHaveCSS('font-size',reference.search)
  await expect(workbench.locator('.js-temp-material').first()).toHaveCSS('font-size','14px')
  await expect(workbench.locator('tbody .temporary-price-edit > small').first()).toHaveCSS('font-size','13px')
  await expectOperationalTypography(workbench)
})

test('temporary price edits one base rate per row, recalculates both prices and pins totals', async ({page}) => {
  await page.setViewportSize({width: 1140, height: 565})
  await page.goto(base + '/TemporaryPrice?ProductCode=3831Z3&RowCashDiscountPercent=5&RowCreditDiscountPercent=10')
  const workbench = page.locator('.temporary-price-workbench')
  const row = workbench.locator('[data-preview-line]').first()
  const rate = row.locator('input')
  const output = name => workbench.locator('[data-temp-output="' + name + '"]')
  const money = value => Math.round(Math.max(0, value) / 100) * 100
  const numeric = text => Number(text.replaceAll(',', ''))
  const read = async name => numeric(await output(name).innerText())
  await expect(workbench.locator('aside')).toHaveCount(0)
  await expect(rate).toHaveCount(1)
  await expect(row.locator('[data-display-quantity]')).toHaveText('150')
  await expect(row.locator('[data-quantity-unit]')).toHaveText('گرم')
  await expect(row.locator('.temporary-rate-unit')).toHaveText('تومان')
  await expect(rate).toHaveValue('850,000')
  const weaving = workbench.locator('tbody tr').filter({hasText:'اجرت بافت ژاکارد'})
  await expect(weaving.locator('[data-display-quantity]')).toHaveText('28')
  await expect(weaving.locator('[data-quantity-unit]')).toHaveText('تراکم')
  await expect(workbench.locator('tfoot input')).toHaveCount(3)
  const [original, originalCash, originalCredit] = await Promise.all([
    rate.inputValue(), read('cashFinal'), read('creditFinal')
  ])
  expect(originalCash).toBeGreaterThan(0)
  expect(originalCredit).toBeGreaterThan(0)
  const [originalCashCost, originalCreditCost] = await Promise.all([read('cashCost'), read('creditCost')])
  const geometry = () => row.evaluate(row => [row.offsetWidth, row.offsetHeight])
  const originalGeometry = await geometry()
  await expect(rate).toHaveCSS('background-color', 'rgb(216, 216, 216)')
  await rate.click()
  await expect(rate).toHaveCSS('background-color', 'rgb(255, 255, 224)')
  expect(await rate.evaluate(input => input.selectionEnd - input.selectionStart)).toBe(original.length)
  await rate.fill('')
  expect(await geometry()).toEqual(originalGeometry)
  expect(await read('cashFinal')).toBe(originalCash)
  await rate.pressSequentially('1234567', {delay:30})
  await expect(rate).toHaveValue('1,234,567')
  expect(await rate.evaluate(input => input.selectionStart)).toBe(9)
  await rate.evaluate(input => input.setSelectionRange(2, 2))
  await rate.press('Backspace')
  await expect(rate).toHaveValue('234,567')
  await rate.evaluate(input => input.setSelectionRange(3, 3))
  await rate.press('9')
  await expect(rate).toHaveValue('2,349,567')
  expect(await rate.evaluate(input => input.selectionStart)).toBe(5)
  await rate.fill('۱۰٬۰۰۰')
  await expect(rate).toHaveValue('10,000')
  await expect(row.locator('[data-temp-before]')).toHaveText('(قبلی ' + original + ')')
  expect(await geometry()).toEqual(originalGeometry)
  const quantity = Number(await rate.getAttribute('data-quantity'))
  const multiplier = Number(await workbench.getAttribute('data-credit-multiplier'))
  expect(numeric(await row.locator('[data-temp-output="cashAmount"]').innerText())).toBe(money(quantity * 10000))
  expect(numeric(await row.locator('[data-temp-output="creditAmount"]').innerText())).toBe(money(quantity * 10000 * multiplier))
  expect(await read('cashCost')).toBeLessThan(originalCashCost)
  expect(await read('creditCost')).toBeLessThan(originalCreditCost)
  await expect(workbench.locator('[data-temp-final-before="cashFinal"]')).toContainText('قبلی')
  expect(await read('cashDiscounted')).toBe(money((await read('cashSale')) * .95))
  expect(await read('creditDiscounted')).toBe(money((await read('creditSale')) * .90))
  await expect(output('cashSavings')).toHaveText(/تخفیف/)
  await rate.press('Escape')
  await expect(rate).toHaveValue(original)
  await expect(row.locator('[data-temp-change]')).toBeHidden()
  expect(await read('cashFinal')).toBe(originalCash)
  expect(await read('creditFinal')).toBe(originalCredit)
  await workbench.locator('#TempWaste').fill('۱۰')
  expect(await read('cashCost')).toBe((await read('cashTotal')) + money((await read('cashTotal')) * .10))
  expect(await read('creditCost')).toBe((await read('creditTotal')) + money((await read('creditTotal')) * .10))
  await workbench.locator('#TempProfit').fill('20')
  expect(await read('cashSale')).toBe(money((await read('cashCost')) * 1.20))
  await workbench.locator('#TempVat').fill('9')
  await expect(workbench.locator('#TempVat + .temporary-percent-unit')).toHaveText('٪')
  expect(await read('creditFinal')).toBe(money((await read('creditDiscounted')) * 1.09))

  const scroll = workbench.locator('.temporary-price-scroll')
  const pinned = () => scroll.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return [element.scrollTop,
      Math.round(element.querySelector('thead').getBoundingClientRect().top - rect.top),
      Math.round(rect.bottom - element.querySelector('tfoot').getBoundingClientRect().bottom)]
  })
  await scroll.evaluate(element => { element.scrollTop = 0 })
  const before = await pinned()
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight })
  const after = await pinned()
  expect(after[0]).toBeGreaterThan(before[0])
  expect(before.slice(1)).toEqual([0, 0])
  expect(after.slice(1)).toEqual([0, 0])
  await expect(output('cashFinal')).toBeInViewport()
  await expect(output('creditFinal')).toBeInViewport()

  await page.emulateMedia({media:'print'})
  await expect(rate).toBeHidden()
  await expect(row.locator('[data-temp-output="unitPrice"]')).toBeVisible()
  await expect(scroll).toHaveCSS('overflow', 'visible')
})

test('temporary price converts dollar-priced materials and edits them in whole hundreds of toman', async ({page}) => {
  await page.goto(base + '/TemporaryPrice?ProductCode=2128')
  const workbench = page.locator('.temporary-price-workbench')
  const exchange = workbench.locator('thead #TempDollarRate')
  const dollarRate = workbench.locator('tbody .js-temp-material[data-is-dollar="true"]').first()
  await expect(exchange).toBeVisible()
  await expect(dollarRate).toBeVisible()
  const originalExchange = await exchange.inputValue()
  const row = dollarRate.locator('xpath=ancestor::tr')
  const quantity = Number(await dollarRate.getAttribute('data-quantity'))
  const multiplier = Number(await workbench.getAttribute('data-credit-multiplier'))
  const usd = Number(await dollarRate.getAttribute('data-source-dollar-price'))
  const format = value => (Math.round(value / 100) * 100).toLocaleString('en-US')
  await expect(row.locator('.temporary-rate-unit')).toHaveText('تومان')
  await expect(dollarRate).toHaveValue(format(usd * Number(originalExchange.replaceAll(',', ''))))
  await exchange.fill('1000000')
  await expect(exchange.locator('xpath=..').locator('[data-temp-before]')).toHaveText('(قبلی ' + originalExchange + ')')
  await expect(dollarRate).toHaveValue(format(usd * 1000000))
  await dollarRate.fill('')
  await dollarRate.pressSequentially('1250049', {delay:25})
  await dollarRate.press('Tab')
  await expect(dollarRate).toHaveValue('1,250,000')
  const cash = quantity * 1250000
  await expect(row.locator('[data-temp-output="cashAmount"]')).toHaveText(format(cash))
  await expect(row.locator('[data-temp-output="creditAmount"]')).toHaveText(format(cash * multiplier))
})

test('shared dollar banner saves explicitly and refreshes the open temporary price @form-gate', async ({page}) => {
  let submissions = 0
  await page.route(/handler=SaveDollar/, async route => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.postData()).toMatch(/name="DollarRate"\r\n\r\n280,050\r\n/)
    expect(request.postData()).toContain('name="__RequestVerificationToken"')
    submissions++
    await route.fulfill({ json: { dollarRate: 280050, effectiveDollarRate: 280050,
      isDollarOutdated: false, isDollarUpdatedToday: submissions > 1, outdatedGoodsCount: 2, outdatedServicesCount: 1 } })
  })
  await page.goto(base + '/TemporaryPrice?ProductCode=2128')
  const banner = page.locator('[data-dollar-banner]')
  await expect(banner).toBeVisible()
  await banner.evaluate(node => node.classList.remove('freshness-alert--current'))
  const rate = banner.locator('input[name=DollarRate]')
  await rate.fill('۲۸۰۰۵۰')
  await expect(rate).toHaveValue('280,050')
  await rate.press('Enter')
  expect(submissions).toBe(0)
  await rate.press('F3')
  await expect(banner).toHaveClass(/freshness-alert--current/)
  expect(submissions).toBe(1)
  await expect(rate).toHaveValue('280,050')
  await expect(banner.locator('[data-dollar-other-status]')).toContainText('2 کالا')
  const workbench = page.locator('.temporary-price-workbench')
  await expect(workbench.locator('#TempDollarRate')).toHaveValue('280,050')
  const first = workbench.locator('[data-is-dollar="true"]').first()
  const usd = Number(await first.getAttribute('data-source-dollar-price'))
  await expect(first).toHaveValue((Math.round(usd * 280050 / 100) * 100).toLocaleString('en-US'))
  const description = first.locator('xpath=ancestor::tr').locator('.temporary-price-dollar-description')
  await expect(description.locator('.temporary-price-dollar-label')).toHaveText('(' + usd + ' دلار)')
  await expect(description).toHaveCSS('color', 'rgb(167, 29, 42)')
  await rate.press('F3')
  await expect(description).toHaveCSS('color', 'rgb(21, 85, 155)')
  expect(submissions).toBe(2)
})

test('temporary price shows a distinct product name beside the code without labeling toman-priced rows', async ({page}) => {
  await page.goto(base + '/TemporaryPrice?ProductCode=2146%2F1')
  const title = page.locator('.temporary-price-title')
  await expect(title).toContainText('2146/1')
  await expect(title.locator('.temporary-price-product-name')).toHaveText('کازان تستی')
  expect(await title.evaluate(node => {
    const [code, name] = [...node.children].map(child => child.getBoundingClientRect())
    return code.left - name.right
  })).toBeGreaterThanOrEqual(16)

  const form = page.locator('#temporary-price-form')
  const dollar = form.locator('.temporary-price-dollar-description')
  await expect(dollar).toHaveCount(2)
  await expect(dollar.first().locator('.temporary-price-dollar-label')).toHaveText('(5.5 دلار)')
  const today = await form.getAttribute('data-dollar-updated-today') === 'true'
  await expect(dollar.first()).toHaveCSS('color', today ? 'rgb(21, 85, 155)' : 'rgb(167, 29, 42)')
  await expect(form.locator('tr', {has: form.locator('[data-is-dollar="false"]')})
    .locator('.temporary-price-dollar-label')).toHaveCount(0)

  await page.goto(base + '/TemporaryPrice?ProductCode=3831Z3')
  await expect(title).toHaveText('محصول 3831Z3')
  await expect(title.locator('.temporary-price-product-name')).toHaveCount(0)
})

test('temporary price matches the primary toman prices and restores one or all values', async ({page}) => {
  const product = '3831Z3'
  await page.goto(base + '/Analyses?Query=' + product)
  const analysisRow = page.locator('[data-historical-pricing] tbody tr').first()
  const mainRate = (await analysisRow.locator(':scope > :is(th, td)').nth(4).innerText()).trim()
  const mainAmount = (await analysisRow.locator(':scope > :is(th, td)').nth(5).innerText()).trim()
  await page.goto(base + '/FactoryPrices?Query=' + product)
  const factoryRow = page.locator('article.factory-price-row').filter({hasText:product}).first()
  const factoryWithVat = async label =>
    (await factoryRow.locator('.factory-price-metric').filter({has:page.getByText(label,{exact:true})}).locator('.factory-vat-value').first().innerText()).match(/با مالیات:\s*([\d,]+)/)[1]
  const [mainCash, mainCredit] = await Promise.all([factoryWithVat('فروش نقدی'), factoryWithVat('فروش اعتباری')])

  await page.goto(base + '/TemporaryPrice?ProductCode=' + product)
  const form = page.locator('#temporary-price-form')
  const rows = form.locator('[data-preview-line]')
  const firstRate = rows.first().locator('input')
  const nextRate = rows.nth(1).locator('input')
  const initialNextRate = await nextRate.inputValue()
  const editors = form.locator('.temporary-price-edit input')
  const values = () => editors.evaluateAll(inputs => inputs.map(input => input.value))
  const initial = await values()
  const output = name => form.locator('[data-temp-output="' + name + '"]')
  await expect(firstRate).toHaveValue(mainRate)
  await expect(rows.first().locator('[data-temp-output="cashAmount"]')).toHaveText(mainAmount)
  await expect(output('cashFinal')).toHaveText(mainCash)
  await expect(output('creditFinal')).toHaveText(mainCredit)

  const edge = await firstRate.boundingBox()
  for (const id of ['TempWaste', 'TempProfit', 'TempVat']) {
    const bounds = await form.locator('#' + id).boundingBox()
    expect(Math.abs(bounds.x - edge.x)).toBeLessThan(1)
    expect(bounds.width).toBeCloseTo(edge.width, 0)
  }

  await firstRate.fill('910000')
  await nextRate.fill('1490000')
  await form.locator('#TempWaste').fill('12')
  const firstToggle = rows.first().locator('[data-temp-reset]')
  const wasteToggle = form.getByRole('button', {name:'بازگردانی درصد کسری و ضایعات',exact:true})
  const allToggle = form.locator('[data-temp-reset-all]')
  await expect(allToggle).toHaveText('')
  const left = (await firstToggle.boundingBox()).x
  for (const button of [rows.nth(1).locator('[data-temp-reset]'), wasteToggle]) {
    expect((await button.boundingBox()).x).toBeCloseTo(left, 0)
    await expect(button).toHaveCSS('border-left-width', '0px')
    await expect(button).toHaveAttribute('tabindex', '-1')
  }
  expect((await allToggle.boundingBox()).x).toBeCloseTo(left, 0)
  expect((await allToggle.boundingBox()).width).toBeGreaterThan((await firstToggle.boundingBox()).width)
  await expect(allToggle).toHaveCSS('border-left-width', '1px')
  await expect(allToggle).toHaveJSProperty('tabIndex', 0)
  await expect(firstToggle).toHaveCSS('background-color', 'rgb(233, 237, 240)')
  await expect(firstToggle).toHaveCSS('color', 'rgb(37, 78, 107)')
  expect(edge.width).toBeCloseTo(132, 0)

  await firstToggle.click()
  await expect(firstRate).toHaveValue(mainRate)
  await expect(firstToggle).toHaveAttribute('data-temp-reapply', '')
  const editedNote = rows.first().locator('[data-temp-before]')
  await expect(editedNote).toHaveText('(جدید 910,000)')
  await nextRate.fill('12345678')
  await rows.nth(1).locator('[data-temp-reset]').click()
  const wideNote = rows.nth(1).locator('[data-temp-before]')
  await expect(wideNote).toHaveText('(جدید 12,345,678)')
  expect(await wideNote.evaluate(note => note.scrollWidth <= note.clientWidth)).toBe(true)
  await nextRate.fill('1490000')
  await expect(nextRate).toHaveValue('1,490,000')
  await firstToggle.press('Enter')
  await expect(firstRate).toHaveValue(mainRate)
  expect(await editedNote.evaluate(note => note.scrollWidth <= note.clientWidth)).toBe(true)
  await firstToggle.click()
  await expect(firstRate).toHaveValue('910,000')
  await expect(firstToggle).not.toHaveAttribute('data-temp-reapply')
  await wasteToggle.click()
  await expect(form.locator('#TempWaste')).toHaveValue(initial.at(-3))
  await firstRate.fill('890000')
  await form.locator('#TempProfit').fill('15')
  await form.locator('#TempVat').fill('9')
  const edited = await values()
  const changedCash = await output('cashFinal').innerText()
  await allToggle.click()
  expect(await values()).toEqual(initial)
  await expect(nextRate).toHaveValue(initialNextRate)
  await expect(allToggle).toHaveAttribute('data-temp-reapply', '')
  await expect(output('cashFinal')).toHaveText(mainCash)
  await expect(output('creditFinal')).toHaveText(mainCredit)
  await allToggle.click()
  expect(await values()).toEqual(edited)
  await expect(output('cashFinal')).toHaveText(changedCash)
  await expect(allToggle).not.toHaveAttribute('data-temp-reapply')
})

test('temporary price only moves through numeric fields down on Enter and back up on ArrowUp', async ({page}) => {
  await page.setViewportSize({width:1180,height:620})
  await page.goto(base + '/TemporaryPrice?ProductCode=2128')
  const form = page.locator('#temporary-price-form')
  const fields = form.locator('.temporary-price-edit input')
  const last = await fields.count() - 1
  await expect(fields.first()).toHaveAttribute('id','TempDollarRate')
  await expect(fields.last()).toHaveAttribute('id','TempVat')
  const firstRate = form.locator('.js-temp-material').first()
  await firstRate.fill('1234')
  const toggle = form.locator('tbody [data-temp-reset]:visible').first()
  await expect(toggle).toHaveAttribute('tabindex','-1')
  await firstRate.press('Tab')
  await expect(form.locator('.js-temp-material').nth(1)).toBeFocused()

  await fields.first().focus()
  await page.keyboard.press('ArrowUp')
  await expect(fields.first()).toBeFocused()
  for (let index = 1; index <= last; index++) {
    await page.keyboard.press('Enter')
    await expect(fields.nth(index)).toBeFocused()
  }
  await page.keyboard.press('Enter')
  await expect(fields.last()).toBeFocused()
  for (let index = last - 1; index >= 0; index--) {
    await page.keyboard.press('ArrowUp')
    await expect(fields.nth(index)).toBeFocused()
    const visible = await fields.nth(index).evaluate(input => {
      if (!input.closest('tbody')) return true
      const table = input.closest('table')
      const box = input.getBoundingClientRect()
      return box.top >= table.tHead.getBoundingClientRect().bottom - 1 &&
        box.bottom <= table.tFoot.getBoundingClientRect().top + 1
    })
    expect(visible).toBe(true)
  }

  await page.goto(base + '/Settings')
  const ordinaryPercent = page.locator('#Input_DollarIncreasePercent')
  const before = Number(await ordinaryPercent.inputValue())
  await ordinaryPercent.press('ArrowUp')
  await expect(ordinaryPercent).toBeFocused()
  expect(Number(await ordinaryPercent.inputValue())).toBeGreaterThan(before)
  await expect(page.locator('[data-local-enter-navigation]')).toHaveCount(0)
})

test('temporary price toggles the focused row on a Shift tap and preserves Shift text selection', async ({page}) => {
  await page.goto(base + '/TemporaryPrice?ProductCode=3831Z3')
  const form = page.locator('#temporary-price-form')
  const firstRate = form.locator('.js-temp-material').first()
  const waste = form.locator('#TempWaste')
  const initialRate = await firstRate.inputValue()
  const initialWaste = await waste.inputValue()
  await firstRate.fill('910000')
  await firstRate.press('Shift')
  await expect(firstRate).toHaveValue(initialRate)
  await firstRate.press('Shift')
  await expect(firstRate).toHaveValue('910,000')

  await firstRate.evaluate(input => input.setSelectionRange(input.value.length,input.value.length))
  await firstRate.press('Shift+ArrowLeft')
  await expect(firstRate).toHaveValue('910,000')
  expect(await firstRate.evaluate(input => input.selectionEnd - input.selectionStart)).toBe(1)

  await waste.fill('12')
  await waste.press('Shift')
  await expect(waste).toHaveValue(initialWaste)
  await expect(firstRate).toHaveValue('910,000')
  await waste.press('Shift')
  await expect(waste).toHaveValue('12')
  const allToggle = form.locator('[data-temp-reset-all]')
  await form.locator('.js-temp-material').last().press('Tab')
  await expect(allToggle).toBeFocused()
  await allToggle.press('Shift')
  await expect(allToggle).toBeFocused()
  await expect(firstRate).toHaveValue(initialRate)
  await expect(waste).toHaveValue(initialWaste)
  await allToggle.press('Shift')
  await expect(firstRate).toHaveValue('910,000')
  await expect(waste).toHaveValue('12')
  const customer = form.locator('#CustomerId')
  await customer.press('Shift+Enter')
  await expect(customer).toBeFocused()
  await expect(firstRate).toHaveValue(initialRate)
  await expect(waste).toHaveValue(initialWaste)
  await customer.press('Shift+Enter')
  await expect(firstRate).toHaveValue('910,000')
  await expect(waste).toHaveValue('12')
  await waste.press('Enter')
  await expect(form.locator('#TempProfit')).toBeFocused()
  await form.locator('#TempProfit').press('ArrowUp')
  await expect(waste).toBeFocused()
})

test('temporary price bulk Shift+Enter works from the active tab chrome', async ({page}) => {
  await page.goto(base + '/Home')
  const menu = page.getByRole('button',{name:'قیمت‌گذاری',exact:true})
  await menu.click()
  await page.getByRole('link',{name:'قیمت موقت',exact:true}).click()
  const activeTab = await page.locator('iframe.app-tab-frame.is-active').elementHandle()
  await (await activeTab.contentFrame()).goto(base + '/TemporaryPrice?ProductCode=3831Z3&embedded=1')
  const active = page.frameLocator('iframe.app-tab-frame.is-active')
  const rate = active.locator('.js-temp-material').first()
  const original = await rate.inputValue()
  await rate.fill('910000')
  await menu.focus()
  await page.keyboard.press('Shift+Enter')
  await expect(menu).toBeFocused()
  await expect(rate).toHaveValue(original)
  await page.keyboard.press('Shift+Enter')
  await expect(rate).toHaveValue('910,000')
})

test('temporary price colors original and edited values and discards edits after a 1500 ms hold', async ({page}) => {
  await page.goto(base + '/TemporaryPrice?ProductCode=3831Z3')
  await page.clock.install()
  const form = page.locator('#temporary-price-form')
  const rows = form.locator('[data-preview-line]')
  const rate = rows.first().locator('input')
  const button = rows.first().locator('[data-temp-reset]')
  const note = rows.first().locator('[data-temp-before]')
  const original = await rate.inputValue()
  await expect(rate).toHaveCSS('color', 'rgb(0, 0, 0)')
  await rate.fill('912345')
  await expect(rate).toHaveCSS('color', 'rgb(115, 72, 6)')
  await expect(note).toHaveCSS('color', 'rgb(0, 0, 0)')
  await button.click()
  await expect(rate).toHaveValue(original)
  await expect(rate).toHaveCSS('color', 'rgb(0, 0, 0)')
  await expect(note).toHaveCSS('color', 'rgb(115, 72, 6)')

  async function hold(toggle, beforeThreshold) {
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 5000))
    const rect = await toggle.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.clock.runFor(1499)
    await beforeThreshold()
    await page.clock.runFor(1)
    await page.mouse.up()
    await page.clock.resume()
  }

  await hold(button, async () => await expect(note).toHaveText('(جدید 912,345)'))
  await expect(note).toBeEmpty()
  await expect(button).toBeHidden()
  await rate.press('Shift')
  await expect(rate).toHaveValue(original)

  const waste = form.locator('#TempWaste')
  const originalWaste = await waste.inputValue()
  const final = form.locator('[data-temp-output="cashFinal"]')
  const originalFinal = await final.innerText()
  await rate.fill('912345')
  await waste.fill('5')
  const all = form.locator('[data-temp-reset-all]')
  await all.click()
  await expect(note).toHaveText('(جدید 912,345)')
  await hold(all, async () => await expect(note).toHaveText('(جدید 912,345)'))
  await expect(all).toBeHidden()
  await expect(waste).toHaveValue(originalWaste)
  await expect(rate).toHaveValue(original)
  await expect(final).toHaveText(originalFinal)
  await expect(form.locator('[data-temp-change]:visible')).toHaveCount(0)
  await expect(form.locator('[data-temp-final-before="cashFinal"]')).toBeEmpty()
  await waste.press('Shift+Enter')
  await expect(rate).toHaveValue(original)

  await waste.fill('5')
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 5000))
  await page.keyboard.down('Shift')
  await page.clock.runFor(1499)
  await expect(waste).toHaveValue('5')
  await page.clock.runFor(1)
  await page.keyboard.up('Shift')
  await page.clock.resume()
  await expect(waste).toHaveValue(originalWaste)
  await expect(form.locator('tfoot [data-temp-reset]:visible')).toHaveCount(0)
})

test('temporary price uses the form settings and keeps short tables contiguous at saved widths', async ({page}) => {
  await page.goto(base + '/TemporaryPrice?ProductCode=3831Z3')
  const form = page.locator('#temporary-price-form')
  const settings = form.getByRole('button', {name:'تنظیمات فرم', exact:true})
  const width = async () => (await form.boundingBox()).width
  const layout = () => form.locator('.temporary-price-scroll').evaluate(scroller => {
    const last = scroller.querySelector('tbody tr:last-child').getBoundingClientRect()
    const firstTotal = scroller.querySelector('tfoot tr').getBoundingClientRect()
    return { gap: Math.round(firstTotal.top - last.bottom), scroll: scroller.scrollHeight - scroller.clientHeight }
  })
  const original = await width()
  expect(original).toBeLessThan(1100)
  expect(await layout()).toEqual({gap:0, scroll:0})
  const left = page.getByRole('button', {name:'تغییر اندازهٔ فرم از لبهٔ چپ', exact:true})
  const handle = await left.boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2, {steps:5})
  await page.mouse.up()
  const narrower = await width()
  expect(narrower).toBeLessThan(original - 95)
  await left.press('ArrowLeft')
  const enlarged = await width()
  expect(enlarged).toBeGreaterThan(narrower)
  expect(enlarged).toBeLessThan(original)
  await expect(form.locator('[data-form-settings]')).toBeHidden()
  await settings.click()
  const popup = form.locator('[data-form-settings]:popover-open')
  await expect(popup).toBeVisible()
  await popup.locator('input[type=range]').press('ArrowRight')
  const size = await form.locator('tbody td').first().evaluate(cell => getComputedStyle(cell).fontSize)
  expect(size).not.toBe('15px')
  await page.reload()
  await expect(form.locator('tbody td').first()).toHaveCSS('font-size',size)
  expect(await width()).toBeCloseTo(enlarged, 0)
  expect((await layout()).gap).toBe(0)
})

test('temporary price product uses the shared choice and selects by keyboard', async ({page}) => {
  await page.goto(base + '/TemporaryPrice')
  const control = page.locator('[data-product-combobox] .production-choice-trigger')
  await control.press('ArrowDown')
  const popup = page.locator('.production-lookup-popup:popover-open')
  await expect(popup.getByRole('searchbox')).toBeFocused()
  await expect(popup.locator('.typing-language')).toBeVisible()
  const current = await page.locator('#ProductCode').inputValue()
  const alternative = popup.getByRole('option')
  await expect(alternative.first()).toBeVisible()
  const value = await alternative.evaluateAll((options, code) =>
    options.find(option => option.dataset.productId !== code)?.dataset.productId, current)
  expect(value).toBeTruthy()
  await popup.getByRole('searchbox').fill(value)
  await expect(popup.getByRole('option').first()).toHaveAttribute('data-product-id', value)
  await popup.getByRole('searchbox').press('Enter')
  await expect(page.locator('#ProductCode')).toHaveValue(value)
})

test('yarn unit search receives Enter, suggests recorded units and can register an equivalent name', async ({page}) => {
  await page.route(url => url.searchParams.get('handler') === 'AddYarnCountUnit', route =>
    route.fulfill({json:{name:'واحد نمونه دنیر',system:'Denier'}}))
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  await page.getByRole('button', { name: /نخ جدید/ }).click()
  const name = page.locator('#Input_Yarn_ShortName')
  const count = page.locator('#Input_Yarn_Count')
  const units = page.locator('#Input_Yarn_CountSystem')
  const unit = page.getByRole('combobox', { name:'باز کردن فهرست واحد نمره' })
  const popup = page.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  const positions = () => unit.evaluate(button => {
    const row = button.closest('[data-layout-group]')
    const root = row.getBoundingClientRect()
    return [...row.querySelectorAll('.layout-field:not([hidden]) :is(input:not([type=hidden]), select, button[role=combobox])')]
      .filter(field => field.getClientRects().length)
      .map(field => {
        const rect = field.getBoundingClientRect()
        return [rect.top - root.top, rect.height, rect.left - root.left, rect.width]
      })
  })
  const baseline = await positions()
  for (const [family, label] of [['شانل', 'Nm'], ['اسپان', 'Ne'], ['DTY', 'دنیر'], ['FDY', 'دنیر']]) {
    await name.fill(family + ' آزمایشی')
    await expect(unit).toHaveText(label)
    await expect(units).toHaveValue('')
    expect(await positions()).toEqual(baseline)
  }
  await name.fill('شانل آزمایشی')
  await count.fill('3')
  await count.press('Enter')
  await expect(unit).toBeFocused()
  await unit.press('Enter')
  await expect(search).toBeFocused()
  await expect(popup.locator('.typing-language')).toBeVisible()
  await expect(popup.locator('[data-highlighted]')).toHaveText('Nm')
  await search.press('Enter')
  await expect(units).toHaveValue('Nm')
  await expect(page.locator('#Input_Yarn_Plies')).toBeFocused()
  await expect(page.locator('[data-yarn-name-caption]')).toContainText('شانل آزمایشی 3 Nm')
  await expect(count).toHaveAttribute('max','20')
  await count.fill('100')
  expect(await count.evaluate(field => field.validity.rangeOverflow)).toBe(true)
  await count.press('Enter')
  await expect(count).toBeFocused()
  await count.fill('20')
  expect(await count.evaluate(field => field.validity.valid)).toBe(true)
  await unit.click()
  await search.fill('Ne')
  await search.press('Enter')
  await expect(count).toHaveAttribute('max','100')
  await page.locator('#Input_Yarn_Plies').fill('2')
  await count.fill('101')
  expect(await count.evaluate(field => field.validity.rangeOverflow)).toBe(true)
  await count.fill('100')
  expect(await count.evaluate(field => field.validity.valid)).toBe(true)
  await expect(page.locator('#Input_Yarn_Plies')).toHaveValue('2')
  await unit.click()
  await search.fill('Nm')
  await search.press('Enter')
  await expect(count).toBeFocused()
  await count.fill('3')
  await page.locator('#Input_Yarn_Plies').fill('')
  await expect(units).toHaveValue('Nm')
  const warning = page.locator('[data-yarn-unit-warning]')
  await expect(warning).toBeHidden()
  await unit.click()
  await search.fill('Tex')
  await search.press('Enter')
  await expect(unit).toHaveText('Tex')
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('معمولاً با واحد Nm')
  expect(await positions()).toEqual(baseline)
  await unit.click()
  await search.fill('Nm')
  await search.press('Enter')
  await expect(warning).toBeHidden()
  expect(await positions()).toEqual(baseline)
  await unit.click()
  await search.fill('میکرون')
  await expect(popup.getByRole('option', {name:'میکرون',exact:true})).toHaveCount(0)
  await search.press('Escape')
  const plies = page.locator('#Input_Yarn_Plies')
  const slot = page.locator('[data-layout-control="Input_Yarn_Plies"]')
  const pliesBounds = await plies.boundingBox()
  await name.fill('سیم طلایی')
  await expect(units).toHaveValue('Micron')
  await expect(unit).toHaveText('میکرون')
  await expect(unit).toBeDisabled()
  await expect(unit).toHaveAttribute('aria-expanded','false')
  await expect(plies).toBeHidden()
  await expect(plies).toBeDisabled()
  await expect(slot.locator('[data-wire-dimensions] .input-group-text')).toHaveText('1/')
  const cuts = slot.locator('#Input_Yarn_CutsPerInch')
  await count.press('Enter')
  await expect(cuts).toBeFocused()
  const cutBounds = await slot.locator('.input-group').boundingBox()
  expect(cutBounds).toEqual(pliesBounds)
  await expect(count).toHaveValue('25')
  await expect(count).toHaveAttribute('max','30')
  await expect(page.locator('#yarn-wire-thickness option')).toHaveCount(4)
  await cuts.fill('69')
  await count.fill('1500')
  expect(await count.evaluate(field => field.validity.valid)).toBe(false)
  await count.fill('30')
  expect(await count.evaluate(field => field.validity.valid)).toBe(true)
  await name.fill('DTY آزمایشی')
  await expect(plies).toBeVisible()
  await expect(unit).toBeEnabled()
  await expect(units).toHaveValue('')
  await count.fill('1500')
  await unit.press('ArrowDown')
  await search.fill('واحد نمونه دنیر')
  await search.press('Enter')
  await expect(popup.getByLabel('واحد معادل', {exact:true})).toBeFocused()
  await popup.getByLabel('واحد معادل', {exact:true}).selectOption('Denier')
  await popup.getByRole('button', {name:'ثبت واحد', exact:true}).click()
  await expect(units).toHaveValue('alias:واحد نمونه دنیر')
  await expect(page.locator('[data-yarn-name-caption]')).toContainText('واحد نمونه دنیر')
})

test('yarn name suggestions open at the right edge, highlight the best match and accept Enter', async ({page}) => {
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  await page.getByRole('button', {name:/نخ جدید/}).click()
  const name = page.locator('#Input_Yarn_ShortName')
  const options = page.locator('.yarn-name-popup')
  const language = name.locator('..').locator('.record-language')
  await expect(name).toHaveAttribute('type','search')
  await name.focus()
  const before = await name.boundingBox()
  await expect(language).toHaveText('EN')
  await name.press('KeyA')
  await expect(name).toHaveValue('ش')
  await expect(options).toBeVisible()
  await language.click()
  await expect(name).toBeFocused()
  await expect(language).toHaveText('فا')
  await name.press('KeyA')
  await expect(name).toHaveValue('شa')
  await name.press('Alt')
  await expect(language).toHaveText('EN')
  expect(await name.boundingBox()).toEqual(before)
  await name.fill('شانل')
  await expect(options).toBeVisible()
  const suggested = options.locator('[data-highlighted]')
  await expect(suggested).toHaveText('شانل')
  await expect(name).toHaveAttribute('aria-activedescendant', await suggested.getAttribute('id'))
  const bounds = await name.boundingBox()
  const popup = await options.boundingBox()
  expect(Math.abs(bounds.x + bounds.width - popup.x - popup.width)).toBeLessThan(1)
  await expect(name).toBeFocused()
  await name.fill('شان')
  await expect(suggested).toHaveText('شانل')
  await name.press('Enter')
  await expect(name).toHaveValue('شانل')
  await expect(name).not.toBeFocused()
  await expect(options).toBeHidden()
})

test('registered yarns show count details in both suggestion lists and flag a duplicate', async ({page}) => {
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  const form = page.locator('#yarn-catalog-form')
  const rows = JSON.parse(await form.locator('[data-yarn-registered]').textContent())
  const existing = rows.find(row => row.code === '130' && row.count === 4.2) ??
    rows.find(row => row.count > 0 && row.selection && !row.cutsPerInch && (!row.plies || row.plies === 1))
  expect(existing).toBeDefined()
  await form.locator('[data-record-action=new]').click()
  const name = form.locator('#Input_Yarn_ShortName')
  const count = form.locator('#Input_Yarn_Count')
  await name.fill(existing.shortName + ' ' + existing.count)
  const item = page.locator('#yarn-name-options-record-' + existing.id)
  await expect(item).toBeVisible()
  await expect(item).toContainText('نمرهٔ ' + Number(existing.count.toFixed(6)))
  await item.click()
  await expect(count).toHaveValue('')
  await count.fill(String(existing.count))
  const duplicate = form.locator('[data-yarn-duplicate]')
  await expect(duplicate).toBeVisible()
  await expect(duplicate).toContainText('قبلاً با کد')
  expect((await duplicate.boundingBox()).y).toBeLessThan((await count.boundingBox()).y)
  await count.press('Enter')
  await expect(count).not.toBeFocused()
  const prefix = String(existing.count).split('.')[0]
  await count.fill(prefix)
  const references = page.locator('.yarn-count-references:popover-open')
  await expect(references).toContainText('کد ' + existing.code)
  await expect(references.locator('[role=option]').first()).toHaveCSS('white-space','nowrap')
  const fieldBox = await count.boundingBox()
  const popupBox = await references.boundingBox()
  expect(popupBox.x).toBeLessThan(fieldBox.x)
  expect(popupBox.width).toBeGreaterThan(fieldBox.width)
  if (existing.code === '115') await expect(references).not.toContainText('چله')
  await count.fill(String(existing.count + 0.000123))
  await expect(duplicate).toBeHidden()
})

for (const [label, path, selector, nameSelector] of [
  ['yarn', '/Materials?KindFilter=%D9%86%D8%AE', '#yarn-catalog-form', '#Input_Yarn_ShortName'],
  ['fabric', '/FabricCatalog', '#production-catalog-form', '[name="Catalog.Name"]']
]) test(label + ' F2 and F4 copy while entering a record', async ({page}) => {
  await page.goto(base + path)
  const form = page.locator(selector)
  const name = form.locator(nameSelector)
  await expect(name).not.toHaveValue('')
  const selected = (await name.inputValue()).replace(/^چل[هۀ](?:[ٔ‌]?[یي])?[\s‌]+(?=\S)/u, '')
  await form.locator('[data-record-action=new]').click()
  const count = form.locator('#Input_Yarn_Count')
  const field = label === 'yarn' ? form.locator('#Input_Yarn_Code') : form.locator('[name="Catalog.Code"]')
  if (label === 'fabric') {
    const construction = form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت', exact:true})
    await expect(construction).toBeFocused()
    await construction.press('Enter')
    await expect(construction).toHaveAttribute('aria-expanded','false')
    await expect(field).toBeFocused()
    await field.fill('91410C01')
  } else {
    await expect(field).toBeFocused()
  }
  await field.press('F4')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
  await expect(name).toHaveValue(selected)
  if (label === 'yarn') {
    await expect(count).toHaveValue('')
    await expect(count).toBeFocused()
    await expect(count).toHaveAccessibleName('نمره')
  }
  const latestField = label === 'yarn' ? count : field
  const draftValue = label === 'yarn' ? '99' : '91410C02'
  await latestField.fill(draftValue)
  await latestField.press('F2')
  await expect(latestField).not.toHaveValue(draftValue)
  await expect(name).not.toHaveValue('')
  if (label === 'yarn') {
    await expect(count).toHaveValue('')
    await expect(count).toBeFocused()
    await expect(count).toHaveAccessibleName('نمره')
  }
})

test('yarn full name is submitted only after confirming the correction', async ({ page }) => {
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  const caption = page.locator('[data-yarn-name-caption]')
  const registered = page.locator('#yarn-catalog-grid tbody tr.is-selected [data-column=name]').first()
  await expect(registered).toBeVisible()
  await expect(caption).toHaveText((await registered.textContent()).trim())
  await expect(caption).toBeInViewport()
  await page.getByRole('button', { name: /نخ جدید/ }).click()
  await page.locator('[name="Input.Yarn.ShortName"]').fill('شنیل آزمایشی')
  await expect(caption).toBeInViewport()
  await page.getByRole('button', { name: 'اصلاح نام کامل', exact: true }).click()
  const draft = page.locator('#YarnNameCorrectionDraft')
  const confirmed = page.locator('#YarnNameCorrection')
  await draft.fill('نام اصلاح‌شده')
  await expect(confirmed).toHaveValue('')
  await page.getByRole('button', { name: 'تأیید اصلاح', exact: true }).click()
  await expect(confirmed).toHaveValue('نام اصلاح‌شده')
  await expect(caption).toHaveText('نام اصلاح‌شده')
  await expect(caption).toBeVisible()
  await page.getByRole('button', { name: 'لغو اصلاح نام', exact: true }).click()
  await expect(confirmed).toHaveValue('')
  await expect(page.locator('[data-yarn-name-caption]')).toContainText('شنیل آزمایشی')
})

test('a newly added count unit and the full yarn name persist after saving with F3', async ({page}) => {
  test.skip(process.env.PRICING_FORM_TEST_WRITES !== 'isolated-copy', 'Requires an isolated writable copy of the pricing database')
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  const form = page.locator('#yarn-catalog-form')
  await form.locator('[data-record-action=new]').click()
  const code = form.locator('#Input_Yarn_Code')
  await expect(code).not.toHaveValue('')
  await expect.poll(() => code.evaluate(field => field.validationMessage)).toBe('')
  const savedCode = await code.inputValue()
  const stamp = Date.now()
  const shortName = 'DTY نخ آزمایشی ' + stamp
  const alias = 'معادل دنیر ' + stamp
  await form.locator('#Input_Yarn_ShortName').fill(shortName)
  const count = form.locator('#Input_Yarn_Count')
  await count.fill('300')
  await count.press('Enter')
  const unit = form.getByRole('combobox', {name:'باز کردن فهرست واحد نمره'})
  await expect(unit).toBeFocused()
  await unit.press('Enter')
  const popup = page.locator('.production-lookup-popup:popover-open')
  await popup.getByRole('searchbox').fill(alias)
  await popup.getByRole('searchbox').press('Enter')
  await popup.getByLabel('واحد معادل', {exact:true}).selectOption('Denier')
  await popup.getByRole('button',{name:'ثبت واحد',exact:true}).click()
  await expect(popup).toHaveCount(0)
  const plies = form.locator('#Input_Yarn_Plies')
  await expect(plies).toBeFocused()
  await plies.fill('1')
  const fullName = shortName + ' 300 ' + alias + ' 1 لا'
  const caption = form.locator('[data-yarn-name-caption]')
  await expect(caption).toHaveText(fullName)
  await expect(caption).toBeInViewport()
  await plies.press('F3')
  await expect(page).toHaveURL(/saved=created/i)
  await expect(code).toHaveValue(savedCode)
  await expect(caption).toHaveText(fullName)
  await expect(caption).toBeInViewport()
  await expect(form.locator('#Input_Yarn_CountSystem')).toHaveValue('alias:' + alias)
  await expect(form.locator('#yarn-equivalent-denier')).toHaveValue('300')

  await form.locator('[data-record-action=new]').click()
  const nextName = form.locator('#Input_Yarn_ShortName')
  await nextName.fill(shortName)
  await expect(page.locator('.yarn-name-popup [role=option]').filter({hasText: fullName})).toContainText('نمرهٔ 300')
  await nextName.press('Enter')
  await count.fill('30')
  await expect(page.locator('.yarn-count-references:popover-open')).toContainText(savedCode)
  await count.fill('300')
  await count.press('Enter')
  await unit.press('Enter')
  await popup.getByRole('searchbox').fill(alias)
  await popup.getByRole('searchbox').press('Enter')
  await plies.fill('1')
  const duplicate = form.locator('[data-yarn-duplicate]')
  await expect(duplicate).toContainText(savedCode)
  await expect(duplicate).toBeVisible()
  await plies.press('F3')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')

  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const reply = await page.request.post(base + '/Materials?handler=Save', {
    maxRedirects: 0,
    form: {
      __RequestVerificationToken: token, 'Input.Kind': 'نخ', 'Input.Yarn.Code': 'QA-DUP-' + stamp,
      'Input.Yarn.ShortName': shortName, 'Input.Yarn.Count': '۳۰۰٫۰', 'Input.Yarn.Plies': '1',
      YarnCountSelection: 'Denier', YarnNameCorrection: 'نام دیگر ' + stamp
    }
  })
  expect(reply.status()).toBe(200)
  const validation = await page.evaluate(html =>
    new DOMParser().parseFromString(html, 'text/html').querySelector('[data-yarn-duplicate]')?.textContent,
  await reply.text())
  expect(validation).toContain('این نخ قبلاً با کد ' + savedCode)
})

for (const adjustedDensity of [null, 8.7]) test(
  adjustedDensity === null ? 'copied production analysis saves directly with F3' :
    'copying a saved production analysis permits a density-only change', async ({page}) => {
  test.skip(process.env.PRICING_FORM_TEST_WRITES !== 'isolated-copy', 'Requires an isolated writable copy of the pricing database')
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const form = page.locator('#production-estimate')
  const trigger = form.getByRole('button', {name:'کپی از آنالیز دیگر'})
  await expect(trigger).toBeDisabled()
  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const groups = JSON.parse(await form.locator('#production-group-options').textContent())
  const code = '91510C' + String(Date.now()).slice(-2)
  const name = 'پارچه مقصد آزمون کپی'
  const created = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken: token, 'Catalog.Code': code, 'Catalog.Name': name,
    'Catalog.ProductGroupName': groups[0], catalogProductionKind:'WeavingAndFinishing',
    'Catalog.MeasurementUnit':'متر', 'Catalog.StatusSelection':'ReadyForSale',
    'Catalog.WeftDesign': JSON.stringify({fixedDensity:20,totalPicks:null,zones:[]})
  }})
  expect(created.ok(), await created.text()).toBe(true)
  await form.locator('#production-catalog-trigger').click()
  const catalog = page.locator('#production-catalog-popup')
  await catalog.locator('input[type=search]').fill(code)
  await catalog.getByRole('option', {name:new RegExp(code)}).click()
  await expect(trigger).toBeEnabled()
  await trigger.press('Enter')
  const picker = page.locator('#production-copy-popup')
  const search = picker.locator('input[type=search]')
  await expect(search).toBeFocused()
  await search.fill('480')
  const source = picker.getByRole('option', {name:/^480 /})
  await expect(source).toBeVisible()
  await expect(search).toHaveAttribute('aria-activedescendant', await source.getAttribute('id'))
  await search.press('Enter')
  await expect(page).toHaveURL(/copyDraft=/)
  await expect(form.locator('#Input_Code')).toHaveValue(code)
  await expect(form.locator('#Input_Description')).toHaveValue(name)
  const density = form.locator('#Input_WeftPerCm')
  await expect(density).toBeFocused()
  expect(Number(await density.inputValue())).toBe(8.5)
  const repeats = form.locator('[data-weft-row] [data-weft-field=Repeat]')
  await expect(repeats.nth(0)).toHaveValue('1')
  await expect(repeats.nth(1)).toHaveValue('2')
  if (adjustedDensity !== null) await density.fill(String(adjustedDensity))
  await page.keyboard.press('F3')
  await expect(page).toHaveURL(/[?&]draft=\d+/)
  await expect(form.locator('#Input_Code')).toHaveValue(code)
  expect(Number(await density.inputValue())).toBe(adjustedDensity ?? 8.5)
  await expect(repeats.nth(0)).toHaveValue('1')
  await expect(repeats.nth(1)).toHaveValue('2')
})

test('new fabric remains selected after save and is returned to the calling analysis', async ({ page }) => {
  test.skip(process.env.PRICING_FORM_TEST_WRITES !== 'isolated-copy', 'Requires an isolated writable copy of the pricing database')
  await page.goto(base + '/ProductionAnalysis')
  await page.getByRole('button', { name: /آنالیز جدید/ }).click()
  const group = 'گروه آزمون انتخاب ' + Date.now()
  await page.getByRole('button', { name: 'افزودن شماره گروه کالا' }).click()
  const popup = page.locator('.standard-value-popup:visible')
  await popup.locator('.new-number-row textarea').fill(group)
  const added = page.waitForResponse(response => response.url().includes('handler=CreateGroup') && response.request().method() === 'POST')
  await popup.locator('.number-confirm').click()
  expect((await added).ok()).toBe(true)
  await expect(page.locator('#Input_Group')).toHaveValue(group)
  await page.locator('#production-catalog-trigger').click()
  await page.locator('#production-new-product').click()
  const catalog = page.locator('#production-catalog-dialog')
  const code = '91520C' + String(Date.now()).slice(-2)
  await catalog.locator('[name="Catalog.Code"]').fill(code)
  await catalog.locator('[name="Catalog.Name"]').fill('پارچه آزمون انتخاب')
  await catalog.getByRole('combobox',{name:'باز کردن فهرست نوع محصول'}).click()
  await catalog.getByRole('option',{name:'رنگی',exact:true}).click()
  await catalog.getByRole('combobox',{name:'باز کردن فهرست گروه محصول'}).click()
  await catalog.locator('.production-lookup-popup:popover-open input[type=search]').fill(group)
  await catalog.getByRole('option',{name:group,exact:true}).click()
  await catalog.getByRole('combobox', {name:'باز کردن فهرست وضعیت پارچه'}).click()
  await page.getByRole('option', {name:'آماده', exact:true}).click()
  await catalog.locator('[data-design-mode]').selectOption('fixed', {force:true})
  await catalog.locator('#Catalog_Density').fill('20')
  const saved = page.waitForResponse(response => response.url().includes('handler=CreateProduct') && response.request().method() === 'POST')
  await catalog.locator('[data-record-action="save"]').click()
  expect((await saved).ok()).toBe(true)
  await expect(catalog.locator('tbody tr.is-selected [data-column="code"]')).toHaveText(code)
  await catalog.locator('[data-record-action="choose"]').click()
  await expect(catalog).not.toBeVisible()
  await expect(page.locator('[data-production-code-picker]')).toHaveValue(code)
})

test('Space opens a new yarn on load, selects a serial code and blocks a duplicate', async ({page}) => {
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE')
  const form = page.locator('#yarn-catalog-form')
  await expect(form.locator('#yarn-catalog-grid tbody tr.is-selected').first()).toBeVisible()
  await page.keyboard.press('Space')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
  const code = form.locator('[name="Input.Yarn.Code"]')
  await expect(code).toBeFocused()
  await expect(code).not.toHaveValue('')
  const selected = await code.evaluate(field => field.selectionStart === 0 && field.selectionEnd === field.value.length)
  expect(selected).toBe(true)
  const suggestion = await code.inputValue()
  expect(suggestion).not.toMatch(/^YRN-/)
  const check = await page.request.get(new URL(await form.getAttribute('data-code-url'), base).href + '&code=125')
  expect(await check.json()).toMatchObject({available:false})
  await code.fill('۱۲۵')
  await expect(form.locator('#yarn-code-message')).toContainText('قبلاً ثبت')
  await code.press('Tab')
  await expect(code).toBeFocused()
  await code.press('Enter')
  await expect(code).toBeFocused()
  await form.locator('[name="Input.Yarn.ShortName"]').click()
  await expect(code).toBeFocused()
  await code.fill(suggestion)
  await expect(form.locator('#yarn-code-message')).toBeHidden()
  await form.locator('[name="Input.Yarn.ShortName"]').click()
  await expect(form.locator('[name="Input.Yarn.ShortName"]')).toBeFocused()
})

test('native entry retains focus at the end and saves explicitly @form-gate', async ({page}) => {
  for (const [path, selector] of [
    ['/Home', '.home-quick-card'],
    ['/ProductGroups', 'form[action*="handler=Save"]'],
    ['/ProfitTiers', 'form[action*="handler=Save"]'],
    ['/WasteTiers', 'form[action*="handler=Save"]'],
    ['/Settings', '.settings-compact-form']
  ]) {
    await page.goto(base + path + '?embedded=1')
    const form = page.locator(selector).first()
    const fields = form.locator('input:enabled:visible:not([type=hidden],[type=submit],[type=button],[readonly]), select:enabled:visible')
    const field = fields.first()
    const last = fields.last()
    const save = form.locator('button[type=submit]').first()
    await expect(save).toBeVisible()
    await form.evaluate(node => {
      node.noValidate = true
      node.dataset.testSaves = '0'
      node.addEventListener('submit', event => {
        event.preventDefault()
        event.stopImmediatePropagation()
        node.dataset.testSaves = String(Number(node.dataset.testSaves) + 1)
      }, true)
    })
    if (await fields.count() > 1) {
      await field.press('Enter')
      await expect(fields.nth(1)).toBeFocused()
    }
    await last.press('Enter')
    await expect(last).toBeFocused()
    await last.press('Enter')
    await expect(last).toBeFocused()
    await expect(form).toHaveAttribute('data-test-saves','0')
    await save.press('Enter')
    await expect(form).toHaveAttribute('data-test-saves','0')
    await save.press('Space')
    await expect(form).toHaveAttribute('data-test-saves','0')
    await save.evaluate(button => {
      button.form.requestSubmit()
      button.form.requestSubmit(button)
      button.click()
    })
    await expect(form).toHaveAttribute('data-test-saves','0')
    await field.press('F3')
    await expect(form).toHaveAttribute('data-test-saves','1')
    await save.click()
    await expect(form).toHaveAttribute('data-test-saves','2')
  }
});

test('customer assignment entry keeps focus on the last checkbox @form-gate', async ({page}) => {
  await page.route(url => url.pathname === '/CustomerProductAssignments' && url.searchParams.get('handler') === 'Relations',
    route => route.fulfill({json:{ids:[]}}))
  await page.goto(base + '/CustomerProductAssignments?embedded=1')
  const workspace = page.locator('[data-assignment-workspace]')
  await workspace.locator('[data-side=product] .assignment-edit').first().click()
  const checkboxes = workspace.locator('[data-side=customer] .assignment-row input[type=checkbox]:visible:enabled')
  const last = checkboxes.last()
  await expect(last).toBeVisible()
  await last.press('Enter')
  await expect(last).toBeFocused()
})

test('customer assignment searches on the server and keeps off-page draft selections', async ({page}) => {
  await page.route(url => url.pathname === '/CustomerProductAssignments' && url.searchParams.get('handler') === 'Relations',
    route => route.fulfill({json:{ids:[910001], related:[{id:910001,name:'ارتباط قبلی'}]}}))
  await page.goto(base + '/CustomerProductAssignments?embedded=1')
  const products = page.locator('[data-side=product]')
  const customers = page.locator('[data-side=customer]')
  const code = await products.locator('.assignment-row').first().getAttribute('data-code')
  const results = page.waitForResponse(response => new URL(response.url()).searchParams.get('handler') === 'Choices')
  await products.locator('input[type=search]').fill(code)
  const response = await results
  expect(response.ok()).toBeTruthy()
  expect((await response.json()).rows.some(row => row.code === code)).toBeTruthy()
  await products.locator('.assignment-edit').first().click()
  const middle = page.locator('[data-assignment-relations]')
  await expect(middle.getByText('ارتباط قبلی', { exact: true })).toBeVisible()
  const customer = customers.locator('.assignment-row').first()
  const name = await customer.getAttribute('data-label')
  await customer.locator('input[type=checkbox]').check()
  await customers.locator('input[type=search]').fill('QZ-NO-ASSIGNMENT-QA')
  await expect(customers.locator('.assignment-row')).toHaveCount(0)
  await expect(middle.getByText(name, { exact: true })).toBeVisible()
  await expect(middle.getByText('ارتباط قبلی', { exact: true })).toBeVisible()
})

test('catalog starts a single first-page request before the shared editor bundle is ready @form-gate', async ({page}) => {
  let release
  const bundleGate = new Promise(resolve => { release = resolve })
  await page.route(/\/laboratory-grid\/pricing-grid\.js(?:\?|$)/, async route => {
    await bundleGate
    return route.continue()
  })
  const firstPages = []
  const isGrid = request => new URL(request.url()).searchParams.get('handler') === 'Grid' && request.method() === 'POST'
  page.on('request', request => { if (isGrid(request)) firstPages.push(request.postDataJSON()) })
  try {
    const firstPage = page.waitForResponse(response => isGrid(response.request()))
    await page.goto(base + '/FabricCatalog?embedded=1', {waitUntil:'commit'})
    expect((await firstPage).ok()).toBeTruthy()
  } finally {
    release()
  }
  await expect(page.locator('#production-catalog-grid tbody tr').first()).toBeVisible()
  expect(firstPages.filter(query => query.page === 1 && !query.search)).toHaveLength(1)
})

test('narrow catalogs fetch compressed pages of 40 and keep virtual row positions', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const isGrid = (response, pageNumber) => {
    const request = response.request()
    return request.method() === 'POST' && new URL(response.url()).searchParams.get('handler') === 'Grid' &&
      request.postDataJSON()?.page === pageNumber
  }
  const first = page.waitForResponse(response => isGrid(response,1))
  const document = await page.goto(base + '/FabricCatalog?embedded=1')
  expect(document.headers()['content-encoding']).toBeUndefined()
  const initial = await first
  expect(initial.request().postDataJSON().pageSize).toBe(40)
  expect(initial.headers()['content-encoding']).toMatch(/^(br|gzip)$/)
  const initialPage = await initial.json()
  expect(initialPage.items).toHaveLength(40)
  const grid = page.locator('#production-catalog-grid')
  const firstRow = grid.locator('tbody tr[data-row-index]').first()
  await expect(firstRow).toBeVisible()
  const secondPage = page.waitForResponse(response => isGrid(response,2))
  const height = (await firstRow.boundingBox()).height
  await grid.locator('.base-grid-table-wrap').evaluate((table, top) => table.scrollTop = top, height * 42)
  const next = await secondPage
  expect(next.request().postDataJSON().pageSize).toBe(40)
  const {items} = await next.json()
  await expect(grid.locator('tbody tr[data-row-index="42"] [data-column="code"]'))
    .toHaveText(items[2].code)
})

test('selecting a production row reads just the editor fragment and keeps the full-page address', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?embedded=1')
  const rows = page.locator('#production-workbench-grid tbody tr[data-row-index]')
  await expect(rows.first()).toBeVisible()
  const row = page.locator('#production-workbench-grid tbody tr[data-row-index][aria-selected="false"]:not([aria-busy=true])').first()
  const request = page.waitForResponse(response => new URL(response.url()).searchParams.get('handler') === 'EditorPanel')
  await row.locator('[data-column="code"]').click()
  const response = await request
  expect(response.ok()).toBeTruthy()
  const html = await response.text()
  expect(html).toContain('class="record-workbench-editor"')
  expect(html).not.toContain('id="production-yarn-popup"')
  expect(html).not.toContain('data-app-tabbar')
  await expect(page.locator('#production-estimate')).toHaveAttribute('data-panel-preview','true')
  expect(new URL(page.url()).searchParams.has('handler')).toBeFalsy()
})

test('cached record bootstraps survive a workspace refresh and keep forms and tables mounted @form-gate', async ({page}) => {
  await page.route(/\/js\/(fabric-catalog|yarn-catalog|production-analysis|service-catalog)\.js\?/, async route => {
    const response = await route.fetch()
    const source = (await response.text()).replace(/(querySelector\("#(?:production|yarn|service)-grid-module"\))\.src/g, '$1.href')
    await route.fulfill({response,body:source})
  })
  await page.goto(base + '/Home')
  const cases = [
    ['اطلاعات پایه', 'تعریف پارچه', '/FabricCatalog'],
    ['اطلاعات پایه', 'تعریف نخ', '/Materials'],
    ['اطلاعات پایه', 'تعریف خدمات', '/ServiceCatalog'],
    ['محصولات و آنالیز', 'ثبت آنالیز تولید', '/ProductionAnalysis'],
  ]
  const active = () => page.frameLocator('iframe.app-tab-frame.is-active')
  for (const [menu, label, path] of cases) {
    await page.getByRole('button', {name:menu, exact:true}).click()
    await page.getByRole('link', {name:label, exact:true}).click()
    await expectMountedRecordForm(active(),path)
  }
  await page.reload()
  await expectMountedRecordForm(active(),'/ProductionAnalysis')
  for (const [,label,path] of cases.slice(0,3)) {
    await page.locator('.app-tab').filter({hasText:label}).click()
    await expectMountedRecordForm(active(),path)
  }
})

test('restored background tabs fetch only when activated @form-gate', async ({page}) => {
  await page.goto(base + '/Home')
  const open = async (group, label, key, marker) => {
    await page.getByRole('button', {name:group, exact:true}).click()
    await page.getByRole('link', {name:label, exact:true}).click()
    await expect(page.locator(`.app-tab.is-active[data-app-tab-key="${key}"]`)).toBeVisible()
    await expect(page.frameLocator('iframe.is-active').locator(marker).first()).toBeVisible()
  }
  await open('اطلاعات پایه', 'تعریف پارچه', '/FabricCatalog', '#production-catalog-grid tbody tr')
  await open('محصولات و آنالیز', 'ثبت آنالیز تولید', '/ProductionAnalysis', '#production-estimate .record-editor-title')
  const background = []
  page.on('request', request => {
    if (request.isNavigationRequest() && new URL(request.url()).pathname === '/FabricCatalog') background.push(request.url())
  })
  await page.reload()
  await expect(page.frameLocator('iframe.is-active').locator('#production-estimate .record-editor-title')).toBeVisible()
  const tab = page.locator('.app-tab[data-app-tab-key="/FabricCatalog"]')
  await expect(tab).toBeVisible()
  expect(background).toHaveLength(0)
  await tab.click()
  await expect(page.frameLocator('iframe.is-active').locator('#production-catalog-grid tbody tr').first()).toBeVisible()
  expect(background).toHaveLength(1)
})

test('new yarn advances from its list and keeps focus on the last field @form-gate', async ({page}) => {
  await page.goto(base + '/Materials?KindFilter=%D9%86%D8%AE&embedded=1')
  const form = page.locator('#yarn-catalog-form')
  await form.locator('[data-record-action=new]').click()
  const measurementUnit = form.locator('#Input_MeasurementUnit')
  await measurementUnit.press('Enter')
  const picker = form.locator('.record-entry-select-menu:popover-open select')
  await expect(picker).toBeFocused()
  await picker.selectOption('متر')
  await picker.press('Enter')
  await expect(measurementUnit).toHaveValue('متر')
  const description = form.locator('#Input_Yarn_Description')
  await expect(description).toBeFocused()
  await description.fill('شرح آزمون')
  await description.press('Enter')
  await expect(description).toBeFocused()
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
})

test('F3 saves the active editor from the app menu but respects an open picker', async ({page}) => {
  await page.goto(base + '/Home')
  const menu = page.getByRole('button', {name:'محصولات و آنالیز', exact:true})
  await menu.click()
  await page.getByRole('link', {name:'ثبت آنالیز تولید', exact:true}).click()
  const frame = page.frameLocator('iframe.app-tab-frame.is-active')
  await frame.locator('#production-estimate [data-record-action=new]').click()
  const form = frame.locator('#production-estimate')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
  await form.evaluate(node => {
    node.noValidate = true
    node.dataset.testSaves = '0'
    node.addEventListener('submit', event => {
      event.preventDefault()
      event.stopImmediatePropagation()
      node.dataset.testSaves = String(Number(node.dataset.testSaves) + 1)
    }, true)
  })
  await form.locator('#production-catalog-trigger').click()
  await expect(form.locator('#production-catalog-popup')).toBeVisible()
  await page.keyboard.press('F3')
  await expect(form).toHaveAttribute('data-test-saves', '0')
  await page.keyboard.press('Escape')
  const save = form.locator('[data-record-action=save]')
  await save.press('Enter')
  await save.press('Space')
  await expect(form).toHaveAttribute('data-test-saves', '0')
  await menu.click()
  await expect(menu).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('F3')
  await expect(form).toHaveAttribute('data-test-saves', '1')
})

test('Space opens yarn entry from an app tab and the table while remaining a space in text fields', async ({page}) => {
  await page.goto(base + '/Home')
  await page.getByRole('button', {name:'اطلاعات پایه', exact:true}).click()
  await page.getByRole('link', {name:'تعریف نخ', exact:true}).click()
  const frame = page.frameLocator('iframe.app-tab-frame.is-active')
  const form = frame.locator('#yarn-catalog-form')
  await expect(form.locator('#yarn-catalog-grid tbody tr.is-selected').first()).toBeVisible()
  const tab = page.locator('[data-app-tab-list] .app-tab.is-active')
  await tab.focus()
  await expect(tab).toBeFocused()
  await page.mouse.move(12, 12)
  await page.keyboard.press('Space')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
  const code = form.locator('#Input_Yarn_Code')
  await expect(code).toBeFocused()
  await expect(code).not.toHaveValue('')
  const name = form.locator('#Input_Yarn_ShortName')
  await name.fill('نخ')
  await name.press('End')
  await name.press('Space')
  await expect(name).toHaveValue('نخ ')

  await form.locator('[data-record-action="cancel"]').click()
  const search = form.getByRole('searchbox', {name:'جست‌وجو در جدول'})
  await search.focus()
  await page.keyboard.press('Space')
  await expect(form).toHaveAttribute('data-record-mode', 'browse')
  await expect(search).toHaveValue(' ')
  await search.fill('')
  const rows = form.locator('.base-grid-table-wrap')
  await rows.focus()
  await page.keyboard.press('Space')
  await expect(form).toHaveAttribute('data-record-mode', 'entry')
  await expect(code).toBeFocused()
})

for (const [label, url, formId] of [
  ['yarn', '/Materials?KindFilter=%D9%86%D8%AE', '#yarn-catalog-form'],
  ['production analysis', '/ProductionAnalysis', '#production-estimate'],
  ['fabric', '/FabricCatalog', '#production-catalog-form']
]) test(label + ' starts with Space without moving the editor frame', async ({page}) => {
  await page.setViewportSize({width:1250,height:670})
  await page.goto(base + url)
  const form = page.locator(formId)
  const grid = form.locator('.base-grid-table-wrap').first()
  await expect(grid).toBeVisible()
  await grid.evaluate(table => {
    table.scrollTop = 180
    table.focus({preventScroll:true})
  })
  const geometry = () => form.evaluate(node => {
    const frame = node.parentElement
    const editor = node.querySelector('.record-workbench-editor')
    const bounds = frame.getBoundingClientRect()
    const editorBounds = editor.getBoundingClientRect()
    return [document.scrollingElement.scrollTop, frame.scrollTop,
      bounds.x, bounds.y, bounds.width, bounds.height, editorBounds.x, editorBounds.y, editorBounds.width]
      .map(value => Math.round(value))
  })
  const before = await geometry()
  await page.keyboard.press('Space')
  await expect(form).toHaveAttribute('data-record-mode','entry')
  await expect.poll(geometry).toEqual(before)
  if (label === 'fabric') {
    await expect(form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت', exact:true})).toBeFocused()
  } else {
    await expect(form.locator('.record-workbench-editor input:focus')).toHaveCount(1)
  }
  if (label === 'production analysis') await expect(form.locator('[data-record-split-grid]')).toBeHidden()
})

test('embedded new analysis keeps the list painted until the expanded editor is ready', async ({page}) => {
  test.setTimeout(60000)
  await page.setViewportSize({width:1036,height:896})
  await page.goto(base + '/Home')
  await page.getByRole('button',{name:'محصولات و آنالیز',exact:true}).click()
  await page.getByRole('link',{name:'ثبت آنالیز تولید',exact:true}).click()
  const active = page.locator('iframe.app-tab-frame.is-active')
  const analysis = page.frameLocator('iframe.app-tab-frame.is-active').locator('#production-estimate')
  const grid = analysis.locator('[data-record-split-grid]')
  await expect(grid).toBeVisible()
  await analysis.evaluate(form => { form.dataset.panelPreview = 'true' })
  const before = await active.boundingBox()
  let release
  const pause = new Promise(resolve => { release = resolve })
  await page.route(url => url.pathname === '/ProductionAnalysis' && url.searchParams.has('entry'), async route => {
    await pause
    await route.continue()
  })
  try {
    await analysis.locator('[data-record-action=new]').click()
    await expect(page.locator('iframe.is-staged-analysis')).toHaveCount(1)
    await expect(active).toHaveAttribute('inert','')
    await expect(grid).toBeVisible()
    expect(await active.boundingBox()).toEqual(before)
  } finally { release() }
  await expect(analysis).toHaveAttribute('data-production-entry-ready','true')
  await expect(analysis.locator('[data-record-action=save]')).toBeVisible()
  await expect(analysis.locator('.system-date-segment.day')).toBeFocused()
  expect(await active.boundingBox()).toEqual(before)
  await expect(page.locator('iframe.is-previous-analysis,iframe.is-staged-analysis')).toHaveCount(0)
  await expect(analysis.locator('[data-record-action=save]')).toContainText('ذخیرهٔ آنالیز')

  let releaseReturn
  const pauseReturn = new Promise(resolve => { releaseReturn = resolve })
  await page.route(url => url.pathname === '/ProductionAnalysis' && !url.searchParams.has('entry'), async route => {
    if (!route.request().isNavigationRequest()) return route.continue()
    await pauseReturn
    await route.continue()
  })
  try {
    await analysis.locator('.system-date-segment.day').press('Escape')
    await expect(page.locator('iframe.is-staged-analysis')).toHaveCount(1)
    await expect(analysis.locator('[data-record-action=save]')).toBeVisible()
    expect(await active.boundingBox()).toEqual(before)
  } finally { releaseReturn() }
  await expect(grid).toBeVisible({timeout:15000})
  expect(await active.boundingBox()).toEqual(before)
  await expect(page.locator('iframe.is-previous-analysis,iframe.is-staged-analysis')).toHaveCount(0)
})

test('product analysis uses production rows and keeps source data and old analyses read-only', async ({page}) => {
  await page.goto(base + '/Analyses?Query=6398&EditId=174&EditMode=true&EditPricing=true')
  await expect(page.locator('[data-production-pricing-row="dyeing"]')).toHaveCount(0)
  const status = page.locator('[data-production-pricing-status]')
  await expect(status).toHaveText(/تخمینی|قطعی · راستی‌آزمایی‌شده/)
  await expect(status).toHaveClass((await status.textContent()).includes('تخمینی') ? /text-danger/ : /text-success/)
  const heading = page.locator('#product-details-form .record-editor-heading')
  const headingBox = await heading.boundingBox()
  const statusBox = await status.boundingBox()
  expect(Math.abs(statusBox.x + statusBox.width / 2 - headingBox.x - headingBox.width / 2)).toBeLessThan(1)
  expect(await status.evaluate(element => parseFloat(getComputedStyle(element).fontSize) /
    parseFloat(getComputedStyle(element.parentElement).fontSize))).toBeGreaterThanOrEqual(1.5)
  await expect(page.locator('#Input_Name')).toBeDisabled()
  await expect(page.locator('#Input_WarpDensity')).toHaveValue(/^\d+$/)
  await expect(page.locator('label[for="Input_WeftDensity"]')).toHaveText('تراکم پود')
  const weftCount = Number(await page.locator('#Input_WeftCount').inputValue())
  const weftRows = page.locator('[data-production-pricing-row^="weft-"]')
  await expect(weftRows).toHaveCount(weftCount)
  await expect(weftRows.first().locator('th')).toContainText('جمع تکرار')
  await expect(page.locator('[data-production-pricing-row^="warp-"]').first().locator('th')).toContainText('جمع تکرار')
  const chainType = await page.locator('#Input_ChainType').inputValue()
  await expect(page.locator('[data-production-pricing-row^="warping-service"]')).toHaveCount(
    chainType === 'سه‌چله' ? 3 : chainType === 'دوچله' ? 2 : 1)
  if (await page.locator('#Input_LayerType').inputValue() === 'دولایه')
    await expect(page.locator('[data-production-pricing-row="lamination-service"]')).toBeVisible()
  const token = await page.locator('#product-details-form [name=__RequestVerificationToken]').inputValue()
  const rejected = await page.request.post(base + '/Analyses?handler=Save', {
    maxRedirects:0, timeout:8000,
    form:{__RequestVerificationToken:token,'Input.Id':'174','Input.Name':'تغییر غیرمجاز'}
  })
  expect([302,403]).toContain(rejected.status())
  if (rejected.status() === 302) expect(rejected.headers().location).toContain('/Home?ReturnUrl=')
  const version = await page.locator('#analysis-items-panel [name=version]').inputValue()
  const rejectedYarn = await page.request.post(base + '/Analyses?handler=SaveProductionPricing&productId=174', {
    maxRedirects:0, timeout:8000,
    form:{__RequestVerificationToken:token,version,'RuleComponents[0].RowKey':'weft-1',
      'RuleComponents[0].MaterialId':'1','RuleComponents[0].Quantity':'100'}
  })
  expect(rejectedYarn.status()).toBe(400)
  const rejectedDyeing = await page.request.post(base + '/Analyses?handler=SaveProductionPricing&productId=174', {
    maxRedirects:0, timeout:8000,
    form:{__RequestVerificationToken:token,version,'RuleComponents[0].RowKey':'dyeing',
      'RuleComponents[0].MaterialId':'1','RuleComponents[0].Quantity':'1'}
  })
  expect(rejectedDyeing.status()).toBe(400)

  await page.goto(base + '/Analyses?Query=99999&EditId=212&EditPricing=true')
  const dyeing = page.locator('[data-production-pricing-row="dyeing"]')
  await expect(dyeing).toBeVisible()
  await expect(dyeing.getByRole('combobox',{name:'باز کردن فهرست اجرت رنگرزی'})).toBeEnabled()

  const openByStatus = async text => {
    await page.goto(base + '/Analyses')
    const entry = page.locator('.product-list__item').filter({hasText:text}).first()
    await entry.click()
  }
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14')
  const estimatedBadge = page.locator('[data-compact-pricing] [data-production-pricing-status]')
  await expect(estimatedBadge).toHaveText('تخمینی')
  const estimatedHeadingSize = parseFloat(await estimatedBadge.evaluate(element => getComputedStyle(element).fontSize))

  await openByStatus('آنالیز قدیمی')
  await expect(page.locator('[data-production-pricing-status]')).toHaveText('آنالیز قدیمی')
  const legacyHeading = page.locator('[data-compact-pricing] .record-editor-heading')
  const legacyBadge = legacyHeading.locator('[data-production-pricing-status]')
  await expect(legacyHeading).toBeVisible()
  expect(parseFloat(await legacyBadge.evaluate(element => getComputedStyle(element).fontSize))).toBeCloseTo(estimatedHeadingSize * 0.9, 1)
  await expect(page.locator('.product-list__item.active small')).toHaveCSS('font-size', '13px')
  const legacyHeadingBox = await legacyHeading.boundingBox()
  const legacyBadgeBox = await legacyBadge.boundingBox()
  expect(legacyBadgeBox.x + legacyBadgeBox.width / 2).toBeCloseTo(legacyHeadingBox.x + legacyHeadingBox.width / 2, 0)
  for (const badge of [page.locator('[data-production-pricing-status]'), page.locator('.product-list__item.active small')]) {
    await expect(badge).toHaveCSS('background-color', 'rgb(255, 240, 217)')
    await expect(badge).toHaveCSS('color', 'rgb(133, 70, 14)')
    await expect(badge).toHaveCSS('font-weight', '500')
    await expect(badge).toHaveCSS('font-family', /Vazirmatn/)
  }
  await expect(page.locator('[data-compact-pricing]')).toBeVisible()
  await expect(page.locator('#analysis-items-panel').locator('form, input:not([type=hidden]), select')).toHaveCount(0)
  await expect(page.getByRole('group',{name:'عملیات فرم'}).getByRole('button',{name:'حذف',exact:true})).toHaveCount(0)
  await page.getByRole('link',{name:'ویرایش در ثبت آنالیز تولید'}).click()
  await expect(page).toHaveURL(/\/ProductionAnalysis\?/i)
  await expect(page.locator('#production-estimate')).toBeVisible()

  await openByStatus('بدون آنالیز تولید')
  await expect(page.locator('[data-production-pricing-status]')).toHaveText('بدون آنالیز تولید')
  await expect(page.getByRole('link',{name:'ثبت آنالیز تولید'})).toBeVisible()
  await expect(page.getByRole('link',{name:'مشاهده قیمت'})).toHaveCount(0)
  await expect(page.locator('#analysis-items-panel form')).toHaveCount(0)
})

test('fabric code entry and searches keep English suffixes and reject leading letters', async ({page}) => {
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  const gridSearch = form.locator('#production-catalog-grid input[type=search]').first()
  await gridSearch.pressSequentially('9252k6')
  await expect(gridSearch).toHaveValue('9252k6')
  await expect(form.locator('tbody [data-column=code]').filter({hasText:'9252K6'})).toBeVisible()
  await form.locator('[data-record-action=new]').click()
  const code = form.locator('[name="Catalog.Code"]')
  await code.pressSequentially('A21B52')
  await expect(code).toHaveValue('21B52')
  await page.keyboard.insertText('ش')
  await expect(code).toHaveValue('21B52')
  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const invalid = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token, 'Catalog.Code':'آ21B52', 'Catalog.StatusSelection':'ReadyForSale',
    catalogProductionKind:'WeavingAndFinishing'
  }})
  expect(invalid.status()).toBe(400)
  expect((await invalid.json()).field).toBe('code')
  const leading = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token, 'Catalog.Code':'A21B52', 'Catalog.StatusSelection':'ReadyForSale',
    catalogProductionKind:'WeavingAndFinishing'
  }})
  expect(leading.status()).toBe(400)
  expect((await leading.json()).field).toBe('code')
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const picker = page.locator('[data-production-code-picker]')
  await picker.press('Enter')
  const lookup = page.locator('#production-catalog-search input')
  await expect(lookup).toBeFocused()
  await lookup.pressSequentially('9252k6')
  await expect(lookup).toHaveValue('9252k6')
  const option = page.locator('#production-catalog-options [data-product-code="9252K6"]')
  await expect(option).toBeVisible()
  await lookup.press('Enter')
  await expect(picker).toHaveValue('9252K6')
})

test('BOM entry uses the analysis form and updates consumption within 30 percent of its base density', async ({page}) => {
  await page.goto(base + '/Analyses?Query=2152&EditId=214')
  await expect(page.locator('#Input_Code')).toHaveValue('2152')
  await page.getByRole('link', {name:'BOM جدید', exact:true}).click()
  await expect(page.getByRole('heading', {name:'ثبت BOM جدید'})).toBeVisible()
  const form = page.locator('#production-estimate[data-production-bom=true]')
  await expect(form).toHaveAttribute('data-production-entry-ready','true')
  await expect(form.locator('[name=expectedCode]')).toHaveValue(/^2152[1-9]$/)
  const density = form.locator('#Input_WeftPerCm')
  const name = form.locator('#production-product-name')
  await expect(name).toBeFocused()
  await expect(form.locator('#Input_Code')).toBeDisabled()
  await expect(form.locator('[data-bom-code-display] .production-bom-digit')).toHaveCSS('font-weight','400')
  const proposedCode = await form.locator('[name=expectedCode]').inputValue()
  await name.fill(proposedCode + ' پارچهٔ آزمایشی')
  await name.press('Enter')
  await expect(density).toBeFocused()
  await expect(form.locator('[data-bom-name-display] .production-bom-digit')).toHaveText(proposedCode.at(-1))
  await expect(form.locator('#Input_ReedCm')).toBeDisabled()
  await expect(form.locator('#production-toggle-beam')).toBeDisabled()
  const yarns = form.locator('[data-bom-yarn] [data-production-yarn-picker]')
  expect(await yarns.count()).toBeGreaterThan(0)
  await expect(form.locator('[data-weft-field=Repeat]').first()).toBeDisabled()
  await expect(form.locator('.system-date-segment.day')).toBeDisabled()
  const report = form.locator('[data-production-woven-report]')
  const weight = report.locator('[data-weight-fabric]')
  await expect(weight).not.toBeEmpty()
  const before = await weight.textContent()
  const densityBase = Number(await density.inputValue())
  await density.fill(String(Number((densityBase * 1.2).toFixed(8))))
  await expect(weight).not.toHaveText(before)
  await density.press('Enter')
  await expect(yarns.first()).toBeFocused()
  await expect(yarns.first()).toHaveAttribute('aria-expanded','true')
  const options = form.locator('#production-yarn-options [data-product-id]')
  for (const yarn of await yarns.all()) {
    await expect(yarn).toBeFocused()
    await expect(options.first()).toBeVisible()
    await yarn.press('Enter')
  }
  await expect(yarns.last()).toBeFocused()
  await expect(yarns.last()).toHaveAttribute('aria-expanded','false')
  await density.fill(String(Number((densityBase * 1.31).toFixed(8))))
  await expect(density).toHaveClass(/is-invalid/)
  await expect(report.locator('[data-provisional-weft-density]')).toBeVisible()
  await expect(form.locator('[data-record-action=save]')).toContainText('علت توقف ثبت')
  await page.goto(base + '/FabricCatalog')
  const catalog = page.locator('#production-catalog-form')
  await catalog.locator('[data-record-action=new]').click()
  await expect(catalog.locator('#Catalog_LegacyCode')).toHaveCount(0)
})

test('BOM variable density scales all zones while keeping the source cycle locked', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?bomDraft=7&bomVersion=1')
  const form = page.locator('#production-estimate[data-production-bom=true]')
  const density = form.locator('#Input_WeftPerCm')
  const name = form.locator('#production-product-name')
  await expect(name).toBeFocused()
  await name.press('Enter')
  await expect(density).toBeFocused()
  const zones = form.locator('[data-zone-index]')
  await expect(zones).toHaveCount(3)
  const zoneDensities = zones.locator('[data-zone-density]')
  const cycles = zones.locator('[data-zone-cycle-text]')
  const originalCycles = await cycles.allTextContents()
  const originalDensities = await zoneDensities.allTextContents()
  await expect(zones.locator('[data-zone-add-yarn]').first()).toBeHidden()
  await density.fill(String(Number((Number(await density.inputValue()) * 1.1).toFixed(8))))
  await expect.poll(() => zoneDensities.allTextContents()).not.toEqual(originalDensities)
  expect(await cycles.allTextContents()).toEqual(originalCycles)
  const yarns = form.locator('[data-bom-yarn] [data-production-yarn-picker]')
  await density.press('Enter')
  await expect(yarns.first()).toBeFocused()
})

test('variable weft shows one rounded density in product details and weaving fees', async ({page}) => {
  await page.goto(base + '/Analyses?Query=88888888&EditId=211')
  await expect(page.locator('label[for="Input_WeftDensity"]')).toHaveText('تراکم پود متغیر')
  const density = await page.locator('#Input_WeftDensity').inputValue()
  expect(density).toMatch(/^\d+(?:\.5)?$/)
  expect(Number(density)).toBeGreaterThan(0)
  const fee = page.locator('[data-production-pricing-row="weaving-fee"]')
  await expect(fee.locator('td').nth(1)).toHaveText(density)
  const amount = async index => Number((await fee.locator('td').nth(index).innerText()).replaceAll(',', ''))
  expect(await amount(4)).toBe(Math.round(Number(density) * await amount(3)))
})

test('resumed entry restores the consumption report and recalculates after another edit', async ({page}) => {
  await page.route(/\/ProductionAnalysis\?entry=true$/, async route => {
    const response = await route.fetch()
    const saved = '<script>for(const [name,value] of Object.entries({unfinishedToken:"qa-resume","Input.WeftPerCm":"15"})){'
      + 'const field=document.querySelector("#production-estimate").elements.namedItem(name);field.defaultValue=field.value=value;}</script>'
    await route.fulfill({response,body:(await response.text()).replace('</body>',saved+'</body>')})
  })
  await page.route(/handler=Preview(?:&|$)/, async route => {
    const density = new URLSearchParams(route.request().postData()).get('Input.WeftPerCm')
    const grams = density === '10' ? '۱۰' : '۱۵'
    const amount = {net:grams,waste:'۱',total:density === '10' ? '۱۱' : '۱۶'}
    const warp = {net:'۹۲',waste:'۰',total:'۹۲'}
    await route.fulfill({json:{
      estimate:{isPartial:true,lines:[
        {field:'Single',rowIndex:0,yarnId:15,count:5040,meters:5544,grams:92,plannedWasteGrams:0},
        {field:'Weft',rowIndex:0,yarnId:12,count:100,meters:110,grams:15,plannedWasteGrams:1}
      ]},
      weights:{total:amount,warp,weft:amount,weftRows:[amount],warpRows:{},beams:{},lines:[warp,amount]}
    }})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const rows = page.locator('#production-result li')
  await expect(rows.last()).toContainText('مصرف ۱۵ گرم')
  await expect(rows.locator('[data-consumption-total]')).toHaveText(['۹۲','۱۶'])
  await expect(page.locator('[data-production-estimate-status]')).toBeVisible()
  await page.locator('#Input_WeftPerCm').fill('10')
  await expect(rows.last()).toContainText('مصرف ۱۰ گرم')
  await expect(rows.locator('[data-consumption-total]')).toHaveText(['۹۲','۱۱'])
})

test('unfinished entry preserves partial values and resumes instead of starting another analysis', async ({page}) => {
  test.skip(process.env.PRICING_FORM_TEST_WRITES !== 'isolated-copy', 'Requires an isolated writable copy of the pricing database')
  test.setTimeout(60000)
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const form = page.locator('#production-estimate')
  await expect(form.locator('[data-record-action=save]')).toContainText('ذخیرهٔ آنالیز')
  await form.locator('#Input_PickExtraCm').fill('17.5')
  await form.locator('#production-photos-upload').setInputFiles({
    name: 'checkpoint.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNk+A8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64')
  })
  await expect(form.locator('#Input_ReedCm')).toHaveValue('')
  const kept = page.waitForResponse(response => new URL(response.url()).searchParams.get('handler') === 'KeepUnfinished')
  await form.locator('[data-record-action=keep-unfinished]').click()
  const response = await kept
  expect(response.status()).toBe(200)
  await expect(form).toHaveAttribute('data-record-mode','browse',{timeout:15000})
  await expect(form.locator('[data-record-action=new]')).toContainText('ادامهٔ آنالیز نیمه‌تمام')
  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const rejected = await page.request.post(base + '/ProductionAnalysis?handler=Save', {
    form: { __RequestVerificationToken: token }
  })
  expect(rejected.status()).toBe(409)
  const resumedPreview = page.waitForResponse(response => new URL(response.url()).searchParams.get('handler') === 'Preview')
  await form.locator('[data-record-action=new]').click()
  await expect(form).toHaveAttribute('data-record-mode','entry')
  expect((await resumedPreview).status()).toBe(200)
  await expect(form.locator('#Input_PickExtraCm')).toHaveValue('17.5')
  await expect(form.locator('#Input_ReedCm')).toHaveValue('')
  const photoLink = await form.locator('#production-saved-photos a').first().getAttribute('href')
  expect((await page.request.get(new URL(photoLink,base).href)).headers()['content-type']).toBe('image/png')
})

test('Space opens the customer editor from the list and types in search', async ({page}) => {
  await page.goto(base + '/Customers')
  const search = page.locator('input[data-live-search-input]').first()
  await search.focus()
  await page.keyboard.press('Space')
  await expect(search).toHaveValue(' ')
  await search.fill('')
  const row = page.locator('.product-list__item').first()
  await row.focus()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/NewCustomer=true/i)
})

test('saved temporary fabric is searchable and has live material rates and editable service rows', async ({page}) => {
  await page.goto(base + '/Analyses?EditPricing=true&Query=' + encodeURIComponent('۳۸۵'))
  await expect(page.locator('[data-temporary-pricing-draft]').filter({hasText:'385'})).toHaveCount(1)
  await expect(page.locator('[data-temporary-pricing]')).toContainText('385')
  const items = page.locator('#analysis-items-panel')
  await expect(items.locator('[data-production-locked]').first()).toBeVisible()
  await expect(items.locator('[data-production-locked] td:nth-last-child(2)').first()).toHaveText(/\d/)
  await expect(items.locator('thead th').getByText('فی (تومان)',{exact:true})).toBeVisible()
  await expect(items.locator('thead th').getByText('مبلغ (تومان)',{exact:true})).toBeVisible()
  const initialTotal = await items.locator('[data-production-pricing-total]').textContent()
  const weaving = items.locator('[data-production-pricing-row="weaving-fee"]')
  const warping = items.locator('[data-production-pricing-row^="warping-service"]').first()
  await weaving.getByRole('combobox').press('Enter')
  const popup = page.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  await expect(search).toBeFocused()
  await search.fill('آستری')
  await expect(popup.getByRole('option')).toHaveCount(0)
  await search.fill('اجرت بافت دابی')
  await expect(popup.getByRole('option').first()).toContainText('بافت')
  await search.press('Enter')
  await expect(weaving.locator('[name$=".MaterialId"]')).toHaveValue(/^\d+$/)
  await expect(weaving.locator('[data-production-price]')).not.toHaveText('—')
  await expect(items.locator('[data-production-pricing-total]')).not.toHaveText(initialTotal)
  await warping.getByRole('combobox').click()
  await expect(popup.getByRole('option').first()).toBeVisible()
  for (const option of await popup.getByRole('option').all())
    await expect(option).toHaveText(/چله[\s‌]*کشی/)
  await search.fill('بافت')
  await expect(popup.getByRole('option')).toHaveCount(0)
  await search.fill('چله')
  await popup.getByRole('option').first().click()
  await expect(warping.locator('[name$=".MaterialId"]')).toHaveValue(/^\d+$/)
  const finishing = items.locator('[data-production-pricing-row="finishing"]')
  await finishing.getByRole('combobox').press('Enter')
  await expect(popup.getByRole('option').first()).toBeVisible()
  for (const option of await popup.getByRole('option').all())
    await expect(option).toHaveText(/^(?!.*(?:بافت|آستر|رنگرزی)).*(?:تکمیل|فینیش)/)
  await search.fill('آستری')
  await expect(popup.getByRole('option')).toHaveCount(0)
  await search.press('Escape')
  for (const key of ['airo', 'packaging']) {
    const row = items.locator('[data-production-pricing-row="' + key + '"]')
    await expect(row.locator('[data-production-derived-quantity]')).toHaveText('1')
    await expect(row.locator('[data-production-pricing-unit]')).toHaveText('متر')
    await expect(row.locator('input[type=number]')).toHaveCount(0)
    await row.getByRole('combobox').press('Enter')
    await popup.getByRole('option').first().click()
    await expect(row.locator('[data-production-derived-quantity]')).toHaveText(/[1۱]/)
    await expect(row.locator('[data-production-pricing-unit]')).toHaveText('متر')
  }
  await expect(page.getByRole('button',{name:'ثبت اقلام قیمت‌دهی'})).toBeVisible()
})

test('temporary pricing gives service names more room and restores the resized lookup', async ({page}) => {
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14&EditPricing=true')
  const table = page.locator('[data-production-pricing-table]')
  const headers = table.locator('thead th')
  const headingWidths = await headers.evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().width))
  expect(headingWidths[1]).toBeGreaterThan(2 * headingWidths[2])
  expect(headingWidths[2] + headingWidths[3] + headingWidths[4]).toBeLessThan(headingWidths[1] + headingWidths[0])
  const fontSize = field => field.evaluate(element => parseFloat(getComputedStyle(element).fontSize))
  const tableSize = await fontSize(headers.first())
  expect(tableSize).toBeGreaterThanOrEqual(12.32 * 1.2)
  const amount = table.locator('[data-production-pricing-total]')
  expect(await fontSize(amount)).toBeGreaterThanOrEqual(tableSize * 1.3)
  await expect(amount).toHaveCSS('font-weight', '700')
  await expect(amount.locator('..')).toContainText('تومان')
  await expect(table.locator('.production-pricing-total-row th')).toHaveText('جمع قیمت مواد اولیه و خدمات (با ضایعات نخ)')
  const waste = table.locator('[data-production-waste-cost]')
  expect(Number(await waste.getAttribute('data-production-waste-cost'))).toBeGreaterThan(0)
  for (const grams of await table.locator('[data-production-locked] td:nth-child(3), tfoot tr:has([data-production-waste-cost]) td:nth-child(2)').all())
    await expect(grams).toHaveText(/^\d+$/)
  await expect(table.locator('[data-production-pricing-row^="warping-service"]').first()
    .locator('[data-production-derived-quantity]')).toContainText(/0[/\u066b.]0?92/)
  const cost = await table.evaluate(element => {
    const waste = Number(element.querySelector('[data-production-waste-cost]').dataset.productionWasteCost)
    return [...element.querySelectorAll('[data-production-amount]')]
      .reduce((sum, row) => sum + Number(row.dataset.productionAmount || 0), waste)
  })
  expect((await amount.textContent()).replace(/[^0-9]/g, '')).toBe(String(Math.round(cost)))

  const picker = table.locator('[data-production-pricing-row^="warping-service"]').first().getByRole('combobox')
  const popup = page.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  await picker.press('Enter')
  await expect(search).toBeFocused()
  await expect(popup.getByRole('option').first()).toBeVisible()
  const fieldWidth = (await picker.boundingBox()).width
  const initial = await popup.boundingBox()
  expect(initial.width).toBeCloseTo(fieldWidth, 0)
  const grip = popup.locator('[data-lookup-resize]')
  const handle = await grip.boundingBox()
  const above = await popup.getAttribute('data-lookup-above') !== null
  const x = handle.x + handle.width / 2
  const y = handle.y + handle.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 64, y + (above ? 28 : -28), {steps: 4})
  await page.mouse.up()
  const resized = await popup.boundingBox()
  expect(resized.width).toBeGreaterThan(initial.width + 50)
  expect(resized.height).toBeLessThan(initial.height - 20)
  await search.press('Escape')
  await picker.press('Enter')
  expect((await popup.boundingBox()).width).toBeCloseTo(resized.width, 0)
  expect((await popup.boundingBox()).height).toBeCloseTo(resized.height, 0)
  await page.reload()
  await picker.press('Enter')
  expect((await popup.boundingBox()).width).toBeCloseTo(resized.width, 0)
  expect((await popup.boundingBox()).height).toBeCloseTo(resized.height, 0)
})

test('pricing workbench keeps commands visible and shares appearance and width settings', async ({page}) => {
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14&EditPricing=true')
  const workbench = page.locator('[data-analysis-workbench]')
  const body = workbench.locator('.analysis-workbench-body')
  const footer = workbench.getByRole('group', {name:'عملیات فرم'})
  const save = footer.getByRole('button', {name:'ثبت اقلام قیمت‌دهی'})
  const gear = workbench.getByRole('button', {name:'تنظیمات فرم',exact:true})
  await expect(gear).toBeVisible()
  await expect(save).toBeInViewport()
  await expect(save).toHaveAttribute('form','production-pricing-form')
  const wrapper = workbench.locator('[data-record-natural-table]')
  expect(await wrapper.evaluate(e => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1)
  await expect(workbench.locator('[data-production-pricing-total]')).toBeInViewport()
  const scrollFree = await body.evaluate(e => e.scrollHeight - e.clientHeight)
  expect(scrollFree).toBeLessThanOrEqual(1)

  const grip = page.getByRole('button', {name:'تنظیم عرض فرم و فهرست محصولات'})
  const initial = (await workbench.boundingBox()).width
  await grip.press('ArrowRight')
  const wider = (await workbench.boundingBox()).width
  expect(wider).toBeGreaterThan(initial + 10)
  const handle = await grip.boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 + 38, handle.y + handle.height / 2, {steps:4})
  await page.mouse.up()
  const dragged = (await workbench.boundingBox()).width
  expect(dragged).toBeGreaterThan(wider + 25)

  await gear.click()
  const appearance = page.getByRole('dialog', {name:'تنظیمات فرم',exact:true})
  await expect(appearance.getByRole('button',{name:'تنظیم چیدمان فیلدها'})).toBeEnabled()
  await appearance.getByLabel('زمینهٔ پنل',{exact:true}).fill('#edf5f8')
  await expect(workbench.locator('#analysis-items-panel')).toHaveCSS('background-color','rgb(237, 245, 248)')
  await appearance.getByRole('button',{name:'تنظیم چیدمان فیلدها'}).click()
  await expect(workbench.locator('[data-layout-editing] [data-layout-id=temporary-description]')).toBeVisible()
  await page.reload()
  await expect(gear).toBeVisible()
  expect((await workbench.boundingBox()).width).toBeCloseTo(dragged,0)
  await workbench.getByRole('button',{name:'بزرگ‌نمایی پنل',exact:true}).click()
  await expect(page.locator('.product-list-panel')).toBeHidden()
  await expect(save).toBeInViewport()
  await workbench.getByRole('button',{name:'بازگرداندن اندازهٔ پنل',exact:true}).click()
  expect((await workbench.boundingBox()).width).toBeCloseTo(dragged,0)
  await expect(workbench.locator('#analysis-items-panel')).toHaveCSS('background-color','rgb(237, 245, 248)')

  await page.setViewportSize({width:1500,height:620})
  await expect(save).toBeInViewport()
  const before = await save.boundingBox()
  await body.evaluate(element => element.scrollTop = element.scrollHeight)
  await expect(save).toBeInViewport()
  expect((await save.boundingBox()).y).toBeCloseTo(before.y,0)
  await page.route(url => url.searchParams.get('handler') === 'SaveProductionPricing', route => route.fulfill({status:204}))
  await workbench.locator('[data-production-pricing-row] button[role=combobox]').last().focus()
  const submitted = page.waitForRequest(url => url.url().includes('handler=SaveProductionPricing'))
  await page.keyboard.press('F3')
  expect((await submitted).method()).toBe('POST')

  await page.goto(base + '/Analyses?Query=3852')
  await expect(gear).toBeVisible()
  await gear.click()
  await expect(appearance.getByRole('button',{name:'تنظیم چیدمان فیلدها'})).toBeEnabled()
})

test('customer price rows open the matching temporary price in a workspace tab', async ({page}) => {
  await page.goto(base + '/CustomerPrices?Query=2146')
  const active = page.frameLocator('iframe.app-tab-frame.is-active')
  const actions = page.locator('article.customer-price-row')
  await expect(actions).toHaveCount(2)
  const link = actions.getByRole('link', {name:'قیمت موقت محصول 2146/1',exact:true})
  const url = new URL(await link.getAttribute('href'),base)
  expect(url.searchParams.get('ProductCode')).toBe('2146/1')
  expect(url.searchParams.has('CustomerId')).toBe(false)
  await link.click()
  await expect(active.locator('#ProductCode')).toHaveValue('2146/1')
  await expect(page.locator('.app-tab.is-active')).toContainText('قیمت موقت')
  await page.locator('.app-tab').filter({hasText:'قیمت مشتریان'}).click()
  await expect(page.locator('#Query')).toHaveValue('2146')
  await actions.getByRole('link',{name:'قیمت موقت محصول 2146',exact:true}).click()
  await expect(active.locator('#ProductCode')).toHaveValue('2146')

  await page.goto(base + '/Home')
  await page.getByRole('button', {name:'قیمت‌گذاری',exact:true}).click()
  const menu = page.getByRole('link', {name:'قیمت فروش مشتریان',exact:true})
  await menu.evaluate(link => {
    const url = new URL(link.href)
    url.searchParams.set('Query','2146')
    url.searchParams.set('CustomerId','31')
    link.href = url.href
  })
  await menu.click()
  const customerLink = active.getByRole('link', {name:'قیمت موقت محصول 2146',exact:true})
  await customerLink.click()
  await expect(active.locator('#ProductCode')).toHaveValue('2146')
  await expect(active.locator('#CustomerId')).toHaveValue('31')
})

test('live price lists mark only products whose own costs depend on the dollar @form-gate', async ({page}) => {
  for (const [path, rowSelector] of [
    ['/FactoryPrices', 'article.factory-price-row'],
    ['/CustomerPrices', 'article.customer-price-row'],
    ['/CustomerPanel', 'tbody tr'],
    ['/QuickPrice', '.product-list__item']
  ]) {
    await page.goto(base + path + '?Query=2146%2F1&embedded=1')
    const dollar = page.locator(rowSelector).filter({hasText:'2146/1'}).first().locator('[data-dollar-rate-indicator]')
    await expect(dollar).toBeVisible()
    for (const [current, color] of [[false, 'rgb(167, 29, 42)'], [true, 'rgb(23, 105, 66)']]) {
      await page.evaluate(current => window.dispatchEvent(new CustomEvent('pricing-dollar-rate-changed',
        {detail:{updatedToday:String(current), current}})), current)
      await expect(dollar).toHaveCSS('background-color', color)
    }

    await page.goto(base + path + '?Query=3831Z3&embedded=1')
    const toman = page.locator(rowSelector).filter({hasText:'3831Z3'}).first()
    await expect(toman).toBeVisible()
    await expect(toman.locator('[data-dollar-rate-indicator]')).toHaveCount(0)
  }
})

test('analysis pricing appends source dollar rates and colors only dollar descriptions', async ({page}) => {
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14&embedded=1')
  const table = page.locator('#analysis-items-panel [data-analysis-dollar-status]')
  await expect(table).toBeVisible()
  const dollar = table.locator('[data-production-locked] td.analysis-dollar-description').first()
  await expect(dollar.locator('.temporary-price-dollar-label')).toHaveText(/^\([\d,.]+ دلار\)$/)
  const toman = table.locator('[data-production-locked] td:nth-child(2):not(.analysis-dollar-description)').first()
  await expect(toman.locator('.temporary-price-dollar-label')).toHaveCount(0)
  const existingColor = await toman.evaluate(node => getComputedStyle(node).color)
  const visibleAmount = dollar.locator('xpath=..').locator('[data-production-amount]')
  const existingAmount = await visibleAmount.textContent()
  for (const [updatedToday, color] of [['false', 'rgb(167, 29, 42)'], ['true', 'rgb(21, 85, 155)']]) {
    await page.evaluate(updatedToday => window.dispatchEvent(new CustomEvent('pricing-dollar-rate-changed',
      {detail:{updatedToday}})), updatedToday)
    await expect(dollar).toHaveCSS('color', color)
    await expect(toman).toHaveCSS('color', existingColor)
    await expect(visibleAmount).toHaveText(existingAmount)
  }

  await page.goto(base + '/Analyses?Query=2146%2F1&embedded=1')
  const source = page.locator('[data-production-pricing-table] .analysis-dollar-description')
  await expect(source.first().locator('.temporary-price-dollar-label')).toHaveText('(5.5 دلار)')

  await page.goto(base + '/Analyses?Query=2128&embedded=1')
  await expect(page.locator('[data-historical-pricing] .analysis-dollar-description')
    .first().locator('.temporary-price-dollar-label')).toHaveText(/^\([\d,.]+ دلار\)$/)
})

test('temporary pricing centers its status, has frame rails and keeps slow searches in place', async ({page}) => {
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14&embedded=1&EditPricing=true')
  const header = page.locator('[data-temporary-pricing] .record-editor-heading')
  const status = header.getByText('تخمینی', {exact:true})
  await expect(status).toBeVisible()
  await expect(status).toHaveClass(/text-danger/)
  const headingBox = await header.boundingBox()
  const statusBox = await status.boundingBox()
  expect(statusBox.x + statusBox.width / 2).toBeCloseTo(headingBox.x + headingBox.width / 2, 0)
  expect(statusBox.y).toBeGreaterThanOrEqual(headingBox.y)
  expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(headingBox.y + headingBox.height)
  const description = page.locator('.temporary-pricing-description span')
  await expect(description).toContainText('چله')
  const descriptionBox = await description.boundingBox()
  expect(descriptionBox.y).toBeGreaterThan(statusBox.y + statusBox.height)
  expect(Math.abs(descriptionBox.x + descriptionBox.width / 2 - (statusBox.x + statusBox.width / 2))).toBeLessThanOrEqual(5)
  const code = page.locator('.temporary-pricing-code')
  await expect(code).toHaveText('385 (موقت)')
  await expect(code).toHaveCSS('font-weight', '600')
  const chrome = page.locator('[data-pricing-frame-rails]')
  for (const edge of ['left', 'right', 'top']) {
    const grip = chrome.locator('.pricing-frame-edge-' + edge)
    await expect(grip).toBeVisible()
    const box = await grip.boundingBox()
    expect(edge === 'top' ? box.height : box.width).toBeCloseTo(96 * 2 / 25.4, 0)
  }
  const frameBox = await page.locator('.analyses-layout').boundingBox()
  const editorBox = await page.locator('[data-temporary-pricing]').boundingBox()
  expect(editorBox.x - frameBox.x).toBeLessThan(10)

  const packaging = page.locator('[data-production-pricing-row="packaging"]')
  await expect(packaging.locator('[name$=".MaterialId"]')).toHaveValue(/^\d+$/)
  await expect(packaging.locator('[data-production-derived-quantity]')).toContainText(/1|۱/)
  await expect(packaging.locator('[data-production-amount]')).toHaveAttribute('data-production-amount', /^[1-9]/)

  const input = page.locator('[data-pricing-search-field] input[type=search]')
  await expect(page.locator('[data-pricing-search-field] .typing-language')).toBeVisible()
  const results = page.locator('[data-pricing-search-results]')
  const originalNode = await input.elementHandle()
  const responseFor = value => page.waitForResponse(response => {
    const params = new URL(response.url()).searchParams
    return params.get('handler') === 'PricingSearch' && params.get('Query') === value && response.ok()
  })
  const firstResponse = responseFor('3')
  await input.fill('3')
  await firstResponse
  await expect(results).not.toHaveAttribute('aria-busy', 'true')
  await expect(input).toBeFocused()
  expect(await originalNode.evaluate(element => element.isConnected)).toBe(true)
  const finalResponse = responseFor('385')
  await input.pressSequentially('85', {delay: 70})
  await finalResponse
  await expect(input).toHaveValue('385')
  await expect(input).toBeFocused()
  await expect(results.locator('[data-temporary-pricing-draft="14"]')).toBeVisible()
  await expect(packaging).toBeVisible()
  await expect(results.locator('[aria-selected="true"]')).toHaveAttribute('data-temporary-pricing-draft', '14')
  await input.press('Enter')
  await expect(page).toHaveURL(url => url.searchParams.get('TemporaryDraftId') === '14' && !url.searchParams.has('EditPricing'))
})

test('record search uses F1 and one softly highlighted result navigable with arrows', async ({page}) => {
  await page.goto(base + '/Analyses?Query=2152&embedded=1')
  const input = page.locator('[data-pricing-search-field] input')
  const list = page.locator('[data-pricing-search-results]')
  const selected = list.locator('[aria-selected="true"]')
  await expect(input).toHaveAttribute('aria-keyshortcuts', 'F1')
  await expect(input).toHaveAttribute('placeholder', /F1/)
  await page.keyboard.press('F1')
  await expect(input).toBeFocused()
  await expect(input).toHaveCSS('background-color', 'rgb(255, 255, 224)')
  await expect(selected).toHaveCount(1)
  await expect(selected.locator('strong')).toHaveText('2152')
  await expect(selected).toHaveCSS('background-color', 'rgb(215, 235, 230)')
  await input.press('ArrowDown')
  await expect(selected.locator('strong')).toHaveText('21521')
  await expect(input).toBeFocused()
  await input.press('ArrowUp')
  await expect(selected.locator('strong')).toHaveText('2152')
  await input.press('ArrowDown')
  const pickedId = new URL(await selected.getAttribute('href'), base).searchParams.get('EditId')
  await input.press('Enter')
  await expect(page).toHaveURL(url => url.searchParams.get('EditId') === pickedId)
  await expect(page.getByRole('link', {name:'محصول جدید'})).toHaveCount(0)
})

test('right panel opens by default and compact shortcuts reclaim the form space', async ({page}) => {
  await page.goto(base + '/Analyses?Query=385&TemporaryDraftId=14&embedded=1')
  const panel = page.locator('.analyses-layout > .side-panel')
  const toggle = page.locator('.analyses-layout .side-panel-toggle')
  const shortcuts = page.locator('.analyses-layout > .side-panel-shortcuts')
  const workbench = page.locator('[data-analysis-workbench]')
  const arrowDirection = control => control.locator('svg path').evaluate(path =>
    Math.sign(path.getPointAtLength(path.getTotalLength() / 4).x - path.getPointAtLength(0).x))
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await arrowDirection(toggle)).toBe(1)
  await expect(panel).toBeVisible()
  await expect(shortcuts).toBeHidden()
  expect((await toggle.boundingBox()).height).toBeLessThanOrEqual(32)
  const panelBox = await panel.boundingBox()
  const toggleBox = await toggle.boundingBox()
  expect(toggleBox.x + toggleBox.width / 2).toBeLessThan(panelBox.x + panelBox.width / 2)
  const openWidth = (await workbench.boundingBox()).width
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(await arrowDirection(toggle)).toBe(-1)
  await expect(toggle).toBeFocused()
  await expect(panel).toBeHidden()
  await expect(shortcuts.getByRole('button', {name:'محصول جدید', exact:true})).toHaveCount(0)
  expect((await workbench.boundingBox()).width).toBeGreaterThan(openWidth + 100)
  expect((await shortcuts.boundingBox()).height).toBeLessThan(110)
  await shortcuts.getByRole('button', {name:'جست‌وجو در پنل', exact:true}).click()
  const search = panel.locator('input[type=search]')
  await expect(search).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await page.keyboard.press('F1')
  await expect(search).toBeFocused()
  await expect(panel).toBeVisible()
  await toggle.click()
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  await page.goto(base + '/MaterialUsage')
  const reportToggle = page.locator('.material-usage-layout .side-panel-toggle')
  await expect(reportToggle).toHaveAttribute('aria-expanded', 'true')
  expect(await arrowDirection(reportToggle)).toBe(1)
  await page.waitForTimeout(2600)
  await expect(reportToggle).toHaveAttribute('aria-expanded', 'true')
  await reportToggle.click()
  await expect(page.locator('.material-usage-layout > .side-panel')).toBeHidden()
  expect(await arrowDirection(reportToggle)).toBe(-1)
  await reportToggle.click()
  await expect(page.locator('.material-usage-layout > .side-panel')).toBeVisible()
})

test('pricing sidebar renders compact rows and outer grips contract and expand the frame', async ({page}) => {
  await page.goto(base + '/Analyses?Query=3831&embedded=1')
  const frame = page.locator('.analyses-layout')
  const item = page.locator('[data-pricing-search-results] .product-list__item').filter({has: page.getByText('3831',{exact:true})}).first()
  await expect(item.locator('strong')).toHaveText('3831')
  await expect(item.locator('.product-list__summary')).toHaveText('عمومی')
  await expect(item.locator('small')).toContainText('آنالیز قدیمی')
  expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(36)
  expect((await item.boundingBox()).height).toBeLessThanOrEqual(43)
  const columns = await item.locator('strong, span, small').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top))
  expect(Math.max(...columns) - Math.min(...columns)).toBeLessThan(6)
  const initial = (await frame.boundingBox()).width
  const grips = page.locator('[data-pricing-frame-rails]')
  const left = grips.locator('.pricing-frame-edge-left')
  const right = grips.locator('.pricing-frame-edge-right')
  async function drag(handle, extension, movement) {
    const box = await handle.boundingBox()
    const x = box.x + box.width / 2 + extension
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    try { await page.mouse.move(x + movement, y, {steps: 5}) }
    finally { await page.mouse.up() }
  }
  await drag(left, 9, 60)
  expect((await frame.boundingBox()).width).toBeCloseTo(initial - 120, 0)
  await drag(right, -9, -40)
  expect((await frame.boundingBox()).width).toBeCloseTo(initial - 200, 0)
  await drag(left, 9, -60)
  await drag(right, -9, 40)
  expect((await frame.boundingBox()).width).toBeCloseTo(initial, 0)
  await drag(left, 9, 80)
  const withSidebarWidth = (await frame.boundingBox()).width
  await page.getByRole('button',{name:'جمع کردن پنل سمت راست'}).click()
  await expect.poll(async () => (await frame.boundingBox()).width).toBeCloseTo(initial, 0)
  await drag(right, -9, -45)
  expect((await frame.boundingBox()).width).toBeCloseTo(initial - 90, 0)
  await page.getByRole('button',{name:'نمایش پنل سمت راست'}).click()
  await expect.poll(async () => (await frame.boundingBox()).width).toBeCloseTo(withSidebarWidth, 0)
  const workbench = page.locator('[data-analysis-workbench]')
  const mainWidth = (await workbench.boundingBox()).width
  await page.getByRole('button',{name:'تنظیم عرض فرم و فهرست محصولات'}).press('Home')
  await expect.poll(async () => (await workbench.boundingBox()).width).toBeGreaterThan(mainWidth + 80)
})

test('analysis restores frame, sidebar width and split after reopening at different sizes', async ({page, browser}) => {
  await page.setViewportSize({width:1600,height:950})
  const path = base + '/Analyses?Query=2186&embedded=1'
  await page.goto(path)
  const frame = page.locator('.analyses-layout')
  const panel = frame.locator('.product-list-panel')
  const dimensions = async surface => {
    const region = surface.locator('.analyses-layout')
    const box = await region.boundingBox()
    return [box.width, box.height, (await region.locator('.product-list-panel').boundingBox()).width,
      (await region.locator('[data-analysis-workbench]').boundingBox()).width]
  }
  await page.locator('[data-pricing-frame-rails] .pricing-frame-edge-right').press('ArrowLeft')
  await page.locator('[data-pricing-frame-rails] .pricing-frame-edge-bottom').press('ArrowUp')
  await frame.getByRole('button',{name:'تنظیم عرض فرم و فهرست محصولات'}).press('End')
  const preferred = await dimensions(page)
  expect(preferred[2]).toBeGreaterThan(400)
  await page.setViewportSize({width:1100,height:720})
  await page.reload()
  await expect(panel).toBeVisible()
  expect((await panel.boundingBox()).width).toBeLessThan(preferred[2])
  const storageState = await page.context().storageState()
  const reopened = await browser.newContext({viewport:{width:1600,height:950}, storageState})
  try {
    const restored = await reopened.newPage()
    await restored.goto(path)
    await expect(restored.getByRole('button',{name:'تنظیم عرض فرم و فهرست محصولات'})).toBeVisible()
    await expect.poll(async () => (await dimensions(restored)).map(Math.round)).toEqual(preferred.map(Math.round))
  } finally {
    await reopened.close()
  }
})

test('production analysis frame resizes from all four edges and stays centered after reload', async ({page}) => {
  await page.setViewportSize({width:1740,height:1000})
  await page.goto(base + '/ProductionAnalysis?draft=14&version=1&embedded=1')
  const workspace = page.locator('[data-app-main-panel]')
  const frame = workspace.locator('> .standard-record-workbench[data-frame-centered]')
  const chrome = page.locator('.pricing-frame-chrome[data-centered-frame]:visible')
  await expect(chrome.locator('.pricing-frame-edge-top')).toBeVisible()
  const drag = async (edge, dx, dy) => {
    const handle = chrome.locator('.pricing-frame-edge-' + edge)
    const box = await handle.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    try { await page.mouse.move(x + dx, y + dy, {steps: 5}) }
    finally { await page.mouse.up() }
  }
  const checkFrame = async (width, height) => {
    await expect.poll(async () => {
      const box = await frame.boundingBox()
      const area = await workspace.boundingBox()
      return [
        Math.abs(box.width - width),
        Math.abs(box.height - height),
        Math.abs(box.x + box.width / 2 - (area.x + area.width / 2)),
        Math.abs(box.y + box.height / 2 - (area.y + area.height / 2))
      ].reduce((largest, difference) => Math.max(largest, difference))
    }).toBeLessThan(2)
  }
  const {width, height} = await frame.boundingBox()
  await drag('bottom', 0, -70)
  await checkFrame(width, height - 140)
  await drag('top', 0, -35)
  await checkFrame(width, height - 70)
  await drag('right', 45, 0)
  await checkFrame(width + 90, height - 70)
  await drag('left', 30, 0)
  await checkFrame(width + 30, height - 70)
  await chrome.locator('.pricing-frame-edge-left').press('ArrowLeft')
  await checkFrame(width + 54, height - 70)
  await page.reload()
  await expect(chrome.locator('.pricing-frame-edge-top')).toBeVisible()
  await checkFrame(width + 54, height - 70)
})

test('pricing searches displayed statuses and uses one summary for existing analyses across a wide screen', async ({page}) => {
  await page.setViewportSize({width:1840,height:950})
  await page.goto(base + '/Analyses?Query=385')
  const frame = page.locator('.analyses-layout')
  expect((await frame.boundingBox()).width).toBeGreaterThan(1770)
  const grip = page.getByRole('button', {name:'تنظیم عرض فرم و فهرست محصولات'})
  await expect(grip).toBeVisible()
  expect((await grip.boundingBox()).width).toBeGreaterThan(12)
  const search = page.locator('[data-pricing-search-field] input')
  const list = page.locator('[data-pricing-search-results]')
  const statusSearch = async term => {
    const response = page.waitForResponse(message => {
      const parameters = new URL(message.url()).searchParams
      return parameters.get('handler') === 'PricingSearch' && parameters.get('Query') === term && message.ok()
    })
    await search.fill(term)
    await response
    await expect(list).not.toHaveAttribute('aria-busy', 'true')
  }
  await statusSearch('تخمینی')
  const options = list.getByRole('option')
  await expect(options.first()).toContainText('تخمینی')
  await expect(list.locator('[data-temporary-pricing-draft="14"]')).toContainText('تخمینی')
  await expect.poll(async () => options.count()).toBeGreaterThan(1)
  expect((await options.allTextContents()).every(text => text.includes('تخمینی'))).toBe(true)
  await statusSearch('آنالیز قدیمی')
  await expect(options.first()).toContainText('آنالیز قدیمی')
  await search.press('Enter')
  await expect(page.locator('[data-compact-pricing] .record-editor-heading')).toContainText('آنالیز قدیمی')
  await expect(page.locator('[data-historical-pricing] tbody tr').first()).toBeVisible()
  await expect(page.getByRole('link', {name:'محصول جدید'})).toHaveCount(0)
  await page.goto(base + '/Analyses?NewProduct=true')
  await expect(page).toHaveURL(/\/FabricCatalog(?:[?]|$)/)
})

test('saved pricing opens in browse mode and edit unlocks only manual rows until save', async ({page}) => {
  const savedUrl = base + '/Analyses?TemporaryDraftId=14&Query=385'
  await page.goto(savedUrl)
  const items = page.locator('[data-production-pricing-table]')
  const packaging = items.locator('[data-production-pricing-row="packaging"]')
  const edit = page.getByRole('link', {name:'ویرایش اقلام قیمت‌دهی'})
  const save = page.getByRole('button', {name:'ثبت اقلام قیمت‌دهی'})
  await expect(edit).toBeVisible()
  await expect(save).toHaveCount(0)
  await expect(items.locator('select, input, button')).toHaveCount(0)
  await expect(packaging.locator('[data-production-pricing-material]')).toContainText(/بسته/)
  const browseHeight = (await packaging.boundingBox()).height
  await edit.click()
  await expect(save).toBeVisible()
  await expect(edit).toHaveCount(0)
  await expect(items.locator('[data-production-locked]').locator('select, input, button')).toHaveCount(0)
  const picker = packaging.getByRole('combobox')
  await expect(picker).toBeEnabled()
  await picker.blur()
  await expect(picker).toHaveCSS('background-color', 'rgb(216, 216, 216)')
  await expect(packaging.locator('[data-production-derived-quantity]')).toBeVisible()
  expect((await packaging.boundingBox()).height).toBeCloseTo(browseHeight, 0)

  await page.route(url => url.searchParams.get('handler') === 'SaveProductionPricing',
    route => route.fulfill({status:303, headers:{location: savedUrl + '&saved=rules'}}))
  const posted = page.waitForRequest(request => request.url().includes('handler=SaveProductionPricing'))
  await save.click()
  expect(new URLSearchParams((await posted).postData()).get('version')).toMatch(/^\d+$/)
  await expect(page.getByText('اقلام قیمت‌دهی ثبت شد.', {exact:true})).toBeVisible()
  await expect(edit).toBeVisible()
  await expect(save).toHaveCount(0)
  await expect(items.locator('select, input, button')).toHaveCount(0)
  await page.goto(savedUrl)
  await expect(edit).toBeVisible()
  await expect(save).toHaveCount(0)
})

test('price report returns to the original analysis in its embedded workspace', async ({page}) => {
  await page.goto(base + '/Analyses?Query=2186&embedded=1')
  const analysis = page.locator('[data-compact-pricing]')
  await expect(analysis.locator('.temporary-pricing-code')).toHaveText('2186')
  const analysisFont = await page.locator('[data-historical-pricing] tbody td').first().evaluate(element => getComputedStyle(element).fontSize)
  const searchFont = await page.locator('[data-pricing-search-field] input').evaluate(element => getComputedStyle(element).fontSize)
  const codeFont = await page.locator('.product-list__item.active strong').evaluate(element => getComputedStyle(element).fontSize)
  const originalId = new URL(await page.getByRole('link',{name:'مشاهده قیمت',exact:true}).getAttribute('href'),base).searchParams.get('AnalysisId')
  expect(Number(originalId)).toBeGreaterThan(0)
  await page.getByRole('link',{name:'مشاهده قیمت',exact:true}).click()
  await expect(page.locator('.report-title h2')).toHaveText('2186')
  await expect(page.locator('.quick-price-layout .pricing-table tbody td').first()).toHaveCSS('font-size', analysisFont)
  await expect(page.locator('.quick-price-layout input[type="search"]')).toHaveCSS('font-size', searchFont)
  await expect(page.locator('.quick-price-layout .product-list__item strong').first()).toHaveCSS('font-size', codeFont)
  await expectOperationalTypography(page.locator('.quick-price-layout'))
  const back = page.getByRole('link',{name:'بازگشت به آنالیز محصول'})
  await expect(back).toBeVisible()
  const anotherProduct = page.locator('.quick-price-layout .product-list__item:not(.active)').first()
  const otherCode = await anotherProduct.locator('strong').textContent()
  await anotherProduct.click()
  await expect(page.locator('.report-title h2')).toHaveText(otherCode)
  await back.click()
  await expect(analysis.locator('.temporary-pricing-code')).toHaveText('2186')
  await expect(page.locator('[data-pricing-search-field] input')).toHaveValue('2186')
  expect(new URL(page.url()).searchParams.get('EditId')).toBe(originalId)
  expect(new URL(page.url()).searchParams.get('embedded')).toBe('1')

  await page.goto(base + '/QuickPrice?ProductCode=2186')
  await back.click()
  await expect(page).toHaveURL(/\/Analyses\?/)
  await expect(analysis.locator('.temporary-pricing-code')).toHaveText('2186')
})

test('pricing tab refreshes on committed production changes', async ({page}) => {
  await page.goto(base + '/Home')
  const menu = page.getByRole('button',{name:'محصولات و آنالیز',exact:true})
  await menu.click()
  await page.getByRole('link',{name:'تعریف و آنالیز محصول',exact:true}).click()
  await expect(page.frameLocator('iframe.app-tab-frame.is-active').locator('.analyses-layout')).toBeVisible()
  await menu.click()
  await page.getByRole('link',{name:'ثبت آنالیز تولید',exact:true}).click()
  const form = page.frameLocator('iframe.app-tab-frame.is-active').locator('#production-estimate')
  await expect(form).toBeVisible()
  const refresh = page.waitForResponse(response => new URL(response.url()).pathname === '/Analyses' &&
    response.request().isNavigationRequest())
  await form.evaluate(() => window.parent.postMessage({type:'app-data-changed', committed:true}, location.origin))
  expect((await refresh).ok()).toBe(true)
  await expect(form).toBeVisible()
})

test('temporary fabric needs a designer, description and photos before applying', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('#production-catalog-trigger').click()
  await page.getByRole('button', {name:'موقت', exact:true}).click()
  const modal = page.locator('#production-photos-dialog')
  const confirm = modal.getByRole('button', {name:'تأیید', exact:true})
  const code = modal.getByLabel('کد موقت')
  const designer = modal.getByLabel('نام طراح')
  const description = modal.getByLabel('شرح پارچه')
  const pictures = modal.getByLabel('عکس‌های پارچه')
  await expect(code).toBeFocused()
  await code.fill('385')
  await confirm.click()
  await expect(designer).toBeFocused()
  await designer.fill('طراح آزمون')
  await confirm.click()
  await expect(description).toBeFocused()
  await description.fill('پارچه آزمایشی')
  await confirm.click()
  await expect(pictures).toBeFocused()
  await expect(modal).toBeVisible()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5UAAAAASUVORK5CYII=', 'base64')
  await pictures.setInputFiles(['one.png', 'two.png'].map(name => ({name, mimeType:'image/png', buffer:png})))
  await confirm.click()
  await expect(modal).toBeHidden()
  const appliedCode = page.locator('#Input_Code')
  await expect(appliedCode).toHaveValue('385')
  await expect(page.locator('#Input_TemporaryDesigner')).toHaveValue('طراح آزمون')
  await expect(page.locator('#Input_TemporaryCode')).toHaveValue('true')
  expect(await page.locator('#production-photos-upload').evaluate(input => input.files.length)).toBe(2)
  const nextField = page.getByRole('searchbox', {name:'جست‌وجوی نوع کالا', exact:true})
  await expect(nextField).toBeFocused()

  await appliedCode.press('Enter')
  await expect(nextField).toBeFocused()
  await expect(page.locator('#production-catalog-popup')).toBeHidden()

  await page.locator('[data-production-temp-edit]').click()
  await code.press('Enter')
  await expect(modal).toBeHidden()
  await expect(nextField).toBeFocused()
  await nextField.press('Enter')
  await expect(appliedCode).not.toBeFocused()
  await expect(appliedCode).toHaveValue('385')

  await page.locator('[data-production-temp-edit]').click()
  await modal.getByLabel('نوع بافت').selectOption('knit')
  const gsm = modal.getByLabel('وزن اسمی (گرم بر متر مربع)', {exact:true})
  const meters = modal.getByLabel('متر در هر کیلوگرم', {exact:true})
  await confirm.click()
  await expect(gsm).toBeFocused()
  await gsm.fill('85')
  await meters.fill('8')
  const preview = page.waitForResponse(async response => {
    if (!response.url().includes('handler=Preview')) return false
    return new URLSearchParams(response.request().postData()).get('TemporaryCircularKnit') === 'true'
  })
  await confirm.click()
  await expect(modal).toBeHidden()
  await expect(page.locator('#Input_TemporaryKind')).toHaveValue('Lining')
  await expect(page.locator('#Input_Unit')).toHaveValue('کیلوگرم')
  await expect(page.locator('#production-knitted-gsm')).toHaveValue('85')
  await expect(page.locator('#production-knit-linear-weight')).toHaveValue('125')
  await expect(page.locator('#Input_WeftPerCm')).toBeHidden()
  const {errors} = await (await preview).json()
  expect(errors['Input.KnitUnderYarnId']).toBeTruthy()
  expect(errors['Input.WeftPerCm']).toBeUndefined()
})

test('server rejects a temporary fabric submission with no photos', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const {url, data} = await page.locator('#production-estimate').evaluate(form => ({
    url: form.action,
    data: Object.fromEntries([...new FormData(form)].filter(([, value]) => typeof value === 'string')),
  }))
  const response = await page.request.post(url, {
    multipart: {...data, 'Input.TemporaryCode':'true', 'Input.Code':'TMP-NO-PHOTO',
      'Input.TemporaryDesigner':'طراح آزمون', 'Input.TemporaryDescription':'پارچه آزمایشی'},
    maxRedirects: 0,
  })
  expect(response.status()).toBe(200)
  const errors = (await response.text()).match(/<ul class="text-danger" role="alert">[\s\S]*?<\/ul>/)?.[0] ?? ''
  const html = errors.replace(/&#x([\dA-F]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)))
  expect(html).toContain('عکس پارچه الزامی است')
})

test('fabric photos are optional with an official code', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.getByRole('button', {name:'ضمیمهٔ عکس', exact:true}).click()
  const modal = page.locator('#production-photos-dialog')
  await expect(modal.getByLabel('عکس‌های پارچه')).toBeFocused()
  await expect(modal.getByLabel('نام طراح')).toBeHidden()
  await modal.getByRole('button', {name:'تأیید', exact:true}).click()
  await expect(modal).toBeHidden()
  await expect(page.locator('#Input_Code')).toBeFocused()
})

test('analysis catalog fields keep native browse appearance and stay read-only during entry', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis')
  const token = await page.locator('#production-estimate [name=__RequestVerificationToken]').inputValue()
  const records = await page.request.post(base + '/ProductionAnalysis?handler=WorkbenchGrid', {
    headers:{RequestVerificationToken:token},
    data:{search:'480', searchMode:'exact'}
  })
  expect(records.ok()).toBe(true)
  const woven = (await records.json()).items.find(row => row.code === '480' && row.draftId)
  expect(woven).toBeTruthy()
  await page.goto(base + '/ProductionAnalysis?draft=' + woven.draftId)
  const form = page.locator('#production-estimate')
  const nativeField = form.locator('#Input_PickExtraCm')
  const catalogFields = [form.locator('#Input_Group'), form.locator('#Input_ProductType')]
  const appearance = ['background-color', 'border-top-color', 'border-top-width', 'border-radius', 'height', 'color']

  await expect(nativeField).toBeDisabled()
  for (const field of catalogFields) {
    await expect(field).toBeVisible()
    await expect(field).toHaveAttribute('readonly', '')
    for (const property of appearance) {
      await expect(field).toHaveCSS(property, await nativeField.evaluate((input, key) =>
        getComputedStyle(input).getPropertyValue(key), property))
    }
  }

  await page.getByRole('button', {name: /آنالیز جدید/}).click()
  await expect(nativeField).toBeEnabled()
  await expect(nativeField).toHaveCSS('background-color', 'rgb(216, 216, 216)')
  for (const field of catalogFields) {
    await expect(field).toBeVisible()
    await expect(field).toHaveAttribute('readonly', '')
    await expect(field).toHaveAttribute('tabindex', '-1')
  }
})

test('all rendered analysis entry fields share the Global Trade palette', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const editor = page.locator('#production-estimate[data-record-mode="entry"] .record-workbench-editor')
  const day = editor.locator('.system-date-segment.day')
  const gray = 'rgb(216, 216, 216)'
  const yellow = 'rgb(255, 255, 224)'
  const surfaces = editor.locator([
    'input:not([type=hidden], [type=checkbox], [type=radio], [type=search], [type=date], .system-date-segment, .person-number-control *):visible',
    'input[type=search][role=combobox]:visible', 'select:visible', 'textarea:not(.person-number-control *):visible',
    '.person-number-control:visible',
  ].join(', '))
  await day.focus()
  await expect(day).toBeFocused()
  await expect(editor.locator('#production-analysis-number')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  for (const selector of ['#Input_Code', '#production-product-name',
    '[data-production-yarn-picker]', '[name="Input.Weft[0].Repeat"]']) {
    await expect(editor.locator(selector).first()).toHaveCSS('background-color', gray)
  }
  expect(await surfaces.count()).toBeGreaterThan(15)
  for (const surface of await surfaces.all()) await expect(surface).toHaveCSS('background-color', gray)

  const lookup = editor.locator('#Input_Code')
  const width = editor.locator('#Input_ReedCm')
  await lookup.focus()
  await expect(lookup).toHaveCSS('background-color', yellow)
  await width.fill('160')
  await expect(width).toHaveCSS('background-color', yellow)
  await expect(lookup).toHaveCSS('background-color', gray)
  await day.focus()
  await expect(width).toHaveValue('160')
  await expect(width).toHaveCSS('background-color', gray)
  await expect(editor.locator('.system-date-field')).toHaveCSS('background-color','rgb(255, 254, 249)')

  const weftRows = editor.locator('[name="Input.WeftStageCount"]')
  await weftRows.fill('2')
  await expect(editor.locator('[name="Input.Weft[1].Repeat"]')).toHaveCSS('background-color', gray)
  const dynamicPicker = editor.locator('[name="Input.Weft[1].YarnId"]').locator('..').locator('[data-production-yarn-picker]')
  await expect(dynamicPicker).toHaveCSS('background-color', gray)
  await expect(dynamicPicker.locator('..').locator('.record-language')).toBeVisible()
  await dynamicPicker.focus()
  await expect(dynamicPicker).toHaveCSS('background-color', yellow)
  await dynamicPicker.press('ArrowDown')
  await page.locator('#production-yarn-options [role="option"]').first().click()
  await expect(editor.locator('[name="Input.Weft[1].YarnId"]')).not.toHaveValue('')
  await day.focus()
  await expect(day).toBeFocused()
  await expect(dynamicPicker).toHaveCSS('background-color', gray)
})


test('product lookup commits the current match and advances with Enter and click', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const code = page.locator('[data-production-code-picker]')
  const popup = page.locator('#production-catalog-popup')
  const search = popup.locator('input[type=search]')
  await expect(code).toHaveValue('')
  await expect(code.locator('..').locator('.record-language')).toHaveCount(0)
  await code.press('Enter')
  await expect(search).toBeFocused()
  await expect(popup.locator('.typing-language, .record-language')).toHaveCount(1)
  await expect(popup.locator('.typing-language')).toBeVisible()
  await expect(popup.getByRole('option').first()).toBeVisible()
  await expect(popup.locator('[data-highlighted=true]')).toHaveCount(1)
  await search.press('Enter')
  await expect(code).toHaveValue('')
  await expect(search).toBeFocused()
  await search.fill('تست 2')
  await expect(popup.locator('[data-highlighted]')).toContainText('تست 2')
  await search.press('Enter')
  await expect(code).toHaveValue('00')
  await expect(page.locator('#production-product-name')).toHaveValue('تست 2')
  await expect(code).not.toBeFocused()
  await expect(page.locator('form#production-estimate input:focus, form#production-estimate [role=combobox]:focus')).toHaveCount(1)
  await page.getByRole('spinbutton',{name:'عرض شانه (سانتی‌متر)',exact:true}).fill('154')
  await code.click()
  await search.fill('480')
  await popup.locator('[data-product-code="480"]').click()
  await expect(code).toHaveValue('480')
  await expect(code).not.toBeFocused()
  await expect(page.locator('#Input_Unit')).toHaveAttribute('readonly', '')
})

test('direct fabric catalog displays density fields and saves the inline zone design', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{items:[{id:900000,code:'WOVEN-QA',name:'پارچه تاری‌پودی آزمایشی',group:'آستری',
      type:'WeavingAndFinishing',typeLabel:'بافت و تکمیل',status:'ReadyForSale',statusLabel:'آماده',unit:'متر',
      weftDesign:{fixedDensity:24,totalPicks:null,zones:[]}}],total:1,page:1,pageSize:100}}))
  let payload
  await page.route(url => url.searchParams.get('handler') === 'CreateProduct', async route => {
    payload = route.request().postData()
    await route.fulfill({ status: 422, json: { error: 'آزمون ارسال فرم' } })
  })
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  const panel = form
  const mode = panel.getByRole('combobox', {name:'باز کردن فهرست نوع تراکم پود'})
  const modeSource = panel.locator('[data-design-mode]')
  await expect(mode).toBeVisible()
  await expect(mode).toBeDisabled()
  const browseBackground = await form.locator('#Catalog_Code').evaluate(field => getComputedStyle(field).backgroundColor)
  await expect(mode).toHaveCSS('background-color', browseBackground)
  await form.locator('[data-record-action=new]').click()
  await expect(mode).toBeEnabled()
  await expect(modeSource).toHaveValue('fixed')
  await expect(modeSource.locator('option')).toHaveText(['تراکم ثابت', 'تراکم متغیر'])
  await form.locator('#Catalog_Code').fill('91420W01')
  await form.locator('#Catalog_Name').fill('طرح آزمون')
  const group = form.locator('#Catalog_ProductGroupName')
  const catalogType = form.locator('#Catalog_ProductType + .production-choice-trigger')
  await catalogType.click()
  await form.locator('.production-lookup-popup:popover-open').getByRole('option',{name:'رنگی',exact:true}).click()
  const groupName = (await group.locator('option:not([value=""]):enabled').first().textContent()).trim()
  await form.getByRole('combobox', { name: 'باز کردن فهرست گروه محصول' }).click()
  await page.locator('.production-lookup-popup:popover-open input[type=search]').fill(groupName)
  await page.getByRole('option', { name: groupName, exact: true }).click()
  const status = form.getByRole('combobox', {name:'باز کردن فهرست وضعیت پارچه'})
  const statusError = form.locator('#Catalog_StatusSelection-choice-error')
  await status.press('Enter')
  const lookup = page.locator('.production-lookup-popup:popover-open')
  await expect(lookup.locator('input[type=search]')).toBeFocused()
  await expect(statusError).toBeHidden()
  await lookup.locator('input[type=search]').press('Escape')
  await expect(statusError).toBeHidden()
  await form.locator('[data-record-action=save]').click()
  await expect(statusError).toContainText('از فهرست انتخاب کنید')
  await status.click()
  await expect(statusError).toBeHidden()
  await lookup.getByRole('option', {name:'آماده', exact:true}).click()
  const name = form.locator('#Catalog_Name')
  const original = await name.boundingBox()
  const density = panel.locator('#Catalog_Density')
  const densityLabel = panel.locator('[data-density-label]')
  await expect(density).toBeEditable()
  await form.locator('[data-record-action=save]').click()
  await expect(panel.locator('[data-design-error]')).toHaveText('تراکم ثابت پود را وارد کنید.')
  await expect(density).toBeFocused()
  expect(payload).toBeUndefined()
  await density.fill('24')
  const fieldFont = await form.locator('#Catalog_Name').evaluate(field => getComputedStyle(field).fontSize)
  await expect(density).toHaveCSS('font-size', fieldFont)
  await expect(mode).toHaveCSS('font-size', fieldFont)
  const fixedTotal = panel.locator('[data-design-total]')
  await expect(fixedTotal).toBeVisible()
  const requiresFixedTotal = await form.getAttribute('data-require-fixed-plan-picks') === 'true'
  expect(await fixedTotal.evaluate(field => field.required)).toBe(requiresFixedTotal)
  expect(await name.boundingBox()).toEqual(original)
  await form.locator('[data-design-mode]').selectOption('variable', {force:true})
  await expect(density).toHaveAttribute('readonly', '')
  await expect(densityLabel).toHaveText('میانگین تراکم متغیر')
  const zoneCount = panel.getByLabel('تعداد زون‌ها', {exact:true})
  await expect(zoneCount).toHaveAttribute('placeholder', 'حداکثر ۵')
  await expect(zoneCount).toHaveAttribute('max', '5')
  await expect(density).toHaveValue('')
  const total = panel.locator('[data-design-total]')
  const count = panel.locator('[data-design-zone-count]')
  await total.fill('4000')
  await total.press('Enter')
  await expect(count).toBeFocused()
  await count.fill('2')
  await count.press('Enter')
  const fields = panel.locator('[data-design-zone] input:visible')
  await expect(fields.first()).toBeFocused()
  for (const [i, value] of ['1000', '20', '2999', '40'].entries()) await fields.nth(i).fill(value)
  await form.locator('[data-record-action=save]').click()
  await expect(panel.locator('[data-design-error]')).toContainText('جمع تعداد پود')
  expect(payload).toBeUndefined()
  await fields.nth(2).fill('3000')
  await expect(panel.locator('[data-zone-range]').nth(1)).toHaveText('پود ۱٬۰۰۱ تا ۴٬۰۰۰')
  await expect(density).toHaveValue('32')
  const labelFont = await form.locator('label[for=Catalog_Name]').evaluate(field => getComputedStyle(field).fontSize)
  await expect(form.locator('label[for=Catalog_Zone2Picks]')).toHaveCSS('font-size', labelFont)
  await expect(form.locator('#Catalog_Zone2Picks')).toHaveCSS('font-size', fieldFont)
  await form.locator('[data-design-mode]').selectOption('fixed', {force:true})
  await expect(density).toHaveValue('24')
  await form.locator('[data-design-mode]').selectOption('variable', {force:true})
  await expect(density).toHaveValue('32')
  await mode.press('Enter')
  await expect(lookup.locator('[aria-selected=true][data-highlighted=true]')).toHaveText('تراکم متغیر')
  await lookup.getByRole('searchbox').press('Enter')
  await expect(total).toBeFocused()
  await total.press('Enter')
  await expect(count).toBeFocused()
  await count.press('Enter')
  for (const field of await fields.all()) {
    await expect(field).toBeFocused()
    await field.press('Enter')
  }
  const layer = form.getByRole('combobox', {name:'باز کردن فهرست نوع لایه', exact:true})
  await expect(layer).toHaveAttribute('aria-expanded', 'true')
  await lookup.getByRole('searchbox').press('Enter')
  await expect(layer).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('F3')
  await expect(form.locator('#production-catalog-error')).toHaveText('آزمون ارسال فرم')
  expect(payload).toContain('"totalPicks":4000')
  expect(payload).toContain('"zones":[{"picks":1000,"density":20},{"picks":3000,"density":40}]')
  await expect(form.locator('[data-production-yarn-picker]')).toHaveCount(0)
})

test('linked fabric permits color and name edits without unlocking technical fields', async ({page}) => {
  const row = {id:123, code:'LINKED-QA', name:'آستری · 85 گرم', group:'آستری', type:'Lining', typeLabel:'آستری',
    unit:'کیلوگرم', status:'SemiFinished', statusLabel:'نیمه‌آماده', knittedGsm:85, nameOnly:true, isLegacy:true}
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{total:1,page:1,pageSize:100,items:[row]}}))
  let posted
  await page.route(url => url.searchParams.get('handler') === 'CreateProduct', async route => {
    posted = route.request().postData()
    await route.fulfill({json:{...row,name:'آستری اصلاح‌شده · 85 گرم'}})
  })
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  const notice = form.locator('[data-catalog-restriction]')
  await expect(notice).toContainText('نام، نوع رنگ و گروه محصول')
  await expect(form.locator('[data-status="پارچه قدیمی"]')).toHaveCSS('background-color','rgb(255, 240, 217)')
  await expect(notice).toBeVisible()
  await expect(form.locator('[data-record-action=delete]')).toBeDisabled()
  await expect(form.locator('[data-record-action=edit]')).toContainText('ویرایش مشخصات')
  await form.locator('[data-record-action=edit]').click()
  const name = form.locator('#Catalog_Name')
  await expect(name).toBeFocused()
  for (const id of ['Catalog_Code','Catalog_IsCircularKnit','Catalog_ProductGroupName',
    'Catalog_StatusSelection','Catalog_KnitMetersPerKg','Catalog_KnitFinishedWidthCm'])
    await expect(form.locator('#'+id)).toBeDisabled()
  await name.fill('آستری اصلاح‌شده')
  const colorChoice = form.getByRole('combobox', {name:'باز کردن فهرست نوع محصول', exact:true})
  await colorChoice.click()
  await form.locator('.production-lookup-popup:popover-open').getByRole('option', {name:'آستری رنگرزی', exact:true}).click()
  await page.keyboard.press('F3')
  await expect.poll(() => posted).toContain('name="catalogNameOnly"')
  expect(posted).toContain('LiningDyed')
  expect(posted).not.toContain('name="Catalog.KnitMetersPerKg"')
  await expect(form).toHaveAttribute('data-record-mode', 'browse')
})

test('the real catalog handler accepts 7.5 meters at 160 centimeters', async ({page}) => {
  await page.goto(base + '/FabricCatalog')
  const token = await page.locator('#production-catalog-form [name=__RequestVerificationToken]').inputValue()
  const response = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token,
    'Catalog.Code':'973', 'Catalog.Name':'',
    'Catalog.IsCircularKnit':'true', 'Catalog.KnitMetersPerKg':'7.5', 'Catalog.KnitFinishedWidthCm':'160',
    catalogProductionKind:'Lining'
  }})
  expect(response.status()).toBe(400)
  const result = await response.json()
  expect(result.field).toBeUndefined()
  expect(result.error).toContain('نام')
  const missingColor = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken:token, 'Catalog.Code':'973', 'Catalog.Name':'بدون انتخاب رنگ',
    'Catalog.IsCircularKnit':'true', 'Catalog.KnitMetersPerKg':'7.5', 'Catalog.KnitFinishedWidthCm':'160'
  }})
  expect(missingColor.status()).toBe(400)
  expect((await missingColor.json()).field).toBe('kind')
})

test('fabric list shows the latest day and exposes both historical dates on hover', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{total:2,page:1,pageSize:100,items:[
      {id:123, code:'DATES-1', name:'پارچه اول', group:'عمومی', type:'WeavingAndFinishing',
        typeLabel:'بافت و تکمیل', unit:'متر', status:'ReadyForSale', statusLabel:'آماده',
        createdOn:'1405/09/01', editedOn:'1405/09/12', latestDate:'1405/09/12'},
      {id:124, code:'DATES-2', name:'پارچه دوم', group:'عمومی', type:'WeavingAndFinishing',
        typeLabel:'بافت و تکمیل', unit:'متر', status:'ReadyForSale', statusLabel:'آماده',
        createdOn:'1405/09/11', editedOn:'1405/09/11', latestDate:'1405/09/11'}
    ]}}))
  await page.goto(base + '/FabricCatalog')
  const rows = page.locator('#production-catalog-grid tbody tr')
  const changed = rows.filter({hasText:'DATES-1'}).locator('[data-column=latestDate]')
  const same = rows.filter({hasText:'DATES-2'}).locator('[data-column=latestDate]')
  await expect(changed).toHaveText('1405/09/12')
  await changed.hover()
  await expect(changed.locator('span[title]')).toHaveAttribute('title', /ثبت 1405\/09\/01[\s\S]*آخرین ویرایش 1405\/09\/12/)
  await expect(same).toHaveText('1405/09/11')
  await expect(same.locator('span[title]')).toHaveCount(0)
})

test('circular knit locks lining fields and keeps focus on the last editable field @form-gate', async ({page}) => {
  let payload
  await page.route(url => url.searchParams.get('handler') === 'CreateProduct', async route => {
    payload = route.request().postData()
    await route.fulfill({ status: 422, json: { error: 'آزمون ارسال فرم' } })
  })
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  const kind = form.locator('#Catalog_IsCircularKnit')
  await expect(kind).toHaveValue('false')
  await expect(kind.locator('option')).toHaveText(['تاری‌پودی', 'گردباف'])
  const unit = form.locator('#Catalog_MeasurementUnit')
  await expect(unit).toHaveValue('متر')
  await expect(unit).toHaveAttribute('readonly', '')
  const code = form.locator('#Catalog_Code')
  const name = form.locator('#Catalog_Name')
  const construction = form.getByRole('combobox', {name:'باز کردن فهرست نوع بافت'})
  const group = form.getByRole('combobox', {name:'باز کردن فهرست گروه محصول'})
  const status = form.getByRole('combobox', {name:'باز کردن فهرست وضعیت پارچه'})
  const type = form.getByRole('combobox', {name:'باز کردن فهرست نوع محصول'})
  const popup = form.locator('.production-lookup-popup:popover-open')
  await type.click()
  await expect(popup.getByRole('option')).toHaveText(['رنگی', 'رنگ‌شو'])
  await popup.getByRole('searchbox').press('Escape')
  await construction.press('ArrowDown')
  await popup.getByRole('option', {name:'گردباف', exact:true}).click()
  await expect(code).toBeFocused()
  await code.fill('973')
  await code.press('Enter')
  await expect(name).toBeFocused()
  await name.fill('گردباف آزمایشی')
  await name.press('Enter')
  await expect(type).toHaveText('آستری رنگی')
  await type.click()
  await expect(popup.getByRole('option')).toHaveText(['آستری رنگی', 'آستری سفید', 'آستری رنگرزی'])
  await popup.getByRole('searchbox').fill('آستری رنگرزی')
  await popup.getByRole('searchbox').press('Enter')
  await expect(form.locator('#Catalog_KnitMetersPerKg')).toBeFocused()
  await expect(group).toBeHidden()
  await expect(status).toBeHidden()
  await expect(form.locator('.fabric-knit-fixed-value')).toHaveText(['آستری', 'نیمه‌آماده'])
  await expect(form.locator('.fabric-knit-fixed-value').first()).toBeVisible()
  await expect(form.locator('.fabric-knit-fixed-value').last()).toBeVisible()
  await expect(unit).toHaveValue('کیلوگرم')
  for (const id of ['Catalog_DensityMode', 'Catalog_Density', 'Catalog_TotalPicks', 'Catalog_LayerType']) {
    await expect(form.locator('[data-layout-id="' + id + '"]')).toBeHidden()
    await expect(form.locator('#' + id)).toBeDisabled()
  }
  await expect(form.locator('#Catalog_KnittedGsm')).toHaveAttribute('readonly', '')
  const meters = form.locator('#Catalog_KnitMetersPerKg')
  const width = form.locator('#Catalog_KnitFinishedWidthCm')
  await expect(width).toHaveValue('160')
  await meters.fill('14.67')
  await page.keyboard.press('F3')
  await expect(form.locator('[data-design-error]')).toContainText('بیش از ۵٪')
  expect(payload).toBeUndefined()
  await meters.fill('8')
  await expect(form.locator('#Catalog_KnitGramsPerMeter')).toHaveValue('125')
  await expect(form.locator('#Catalog_KnitActualGsm')).toHaveValue('78.125')
  await expect(form.locator('#Catalog_KnittedGsm')).toHaveValue('80')
  await meters.fill('7.62')
  await expect(form.locator('#Catalog_KnittedGsm')).toHaveValue('80')
  await meters.fill('7.5')
  await expect(form.locator('#Catalog_KnittedGsm')).toHaveValue('85')
  await expect(form.locator('[data-fabric-full-name]')).toHaveText('گردباف آزمایشی · 85 گرم')
  await form.locator('[data-fabric-correct-name]').click()
  const fullNameDraft = form.locator('#Catalog_FullNameDraft')
  await fullNameDraft.fill('آستری اصلاح‌شده · 85 گرم')
  await fullNameDraft.press('Enter')
  await expect(form.locator('[data-fabric-full-name]')).toHaveText('آستری اصلاح‌شده · 85 گرم')
  await meters.fill('')
  await meters.pressSequentially('7.5')
  await meters.press('Enter')
  await expect(width).toBeFocused()
  await width.fill('0')
  await width.press('Enter')
  await expect(width).toBeFocused()
  expect(payload).toBeUndefined()
  await width.fill('')
  await width.pressSequentially('160')
  await width.press('Enter')
  await expect(width).toBeFocused()
  await width.press('Enter')
  await expect(width).toBeFocused()
  const save = form.locator('[data-record-action=save]')
  await save.press('Enter')
  await save.press('Space')
  await save.evaluate(button => {
    button.click()
    button.form.requestSubmit(button)
  })
  expect(payload).toBeUndefined()
  await expect(form).toHaveAttribute('data-record-mode','entry')
  await save.click()
  await expect(form.locator('#production-catalog-error')).toHaveText('آزمون ارسال فرم')
  expect(payload).toContain('name="Catalog.KnitFinishedWidthCm"')
  await expect(form.locator('#Catalog_KnittedGsm')).toHaveValue('85')
  await form.locator('#Catalog_Code').focus()
  const rightInset = await form.locator('#Catalog_Code').evaluate(field =>
    field.closest('.record-editor-viewport').getBoundingClientRect().right - field.getBoundingClientRect().right)
  expect(rightInset).toBeGreaterThanOrEqual(5)
  await page.locator('[data-app-main-panel]').evaluate(panel => {
    panel.tabIndex = -1
    panel.focus()
  })
  await page.keyboard.press('F3')
  await expect.poll(() => payload).toContain('name="Catalog.KnitFinishedWidthCm"')
  expect(payload).toContain('name="Catalog.KnitMetersPerKg"')
  expect(payload).not.toContain('name="Catalog.ProductGroupName"')
  expect(payload).toContain('LiningDyed')
  expect(payload).not.toContain('name="Catalog.LayerType"')
  expect(payload).not.toContain('name="Catalog.ProductType"')
  expect(payload).not.toContain('name="Catalog.StatusSelection"')
  await kind.selectOption('false', {force:true})
  await expect(status).toBeEnabled()
  await expect(group).toBeDisabled()
  await expect(type).toBeEnabled()
  await expect(form.locator('.fabric-knit-fixed-value').first()).toBeHidden()
  await expect(unit).toHaveValue('متر')
  await expect(form.getByRole('combobox', {name:'باز کردن فهرست نوع تراکم پود'})).toBeVisible()
  await expect(form.locator('#Catalog_KnittedGsm')).toBeHidden()
  await code.fill('91730K01')
  await code.press('Enter')
  await expect(name).toBeFocused()
  await type.click()
  await expect(popup.getByRole('option')).toHaveText(['رنگی', 'رنگ‌شو'])
})

test('production analysis shows two knit yarn roles and restores woven fields when switching fabric', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid', route => {
    const shared = {type:'WeavingAndFinishing',typeLabel:'بافت و تکمیل',status:'ReadyForSale',statusLabel:'آماده'}
    const rows = [
      {...shared,id:900000,code:'KNIT-QA',name:'گردباف آزمایشی',group:'آستری',type:'Lining',typeLabel:'آستری',unit:'کیلوگرم',knittedGsm:85,knitMetersPerKg:8,knitGramsPerMeter:125},
      {...shared,id:900001,code:'WOVEN-QA',name:'تاری‌پودی آزمایشی',group:'ساتن',unit:'متر',legacyDensity:8}
    ]
    return route.fulfill({json:{items:rows,total:2,page:1,pageSize:30}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const code = page.locator('[data-production-code-picker]')
  const search = page.locator('#production-catalog-popup input[type=search]')
  async function choose(value) {
    await code.click()
    await search.fill(value)
    await page.locator('#production-catalog-options').getByRole('option', {name:new RegExp(value)}).click()
    await expect(code).toHaveValue(value)
  }
  await choose('KNIT-QA')
  await expect(page.locator('#production-knitted-gsm')).toHaveValue('85')
  await expect(page.locator('#production-knit-meters')).toHaveValue('8')
  await expect(page.locator('#production-knit-linear-weight')).toHaveValue('125')
  await expect(page.locator('#Input_Group')).toHaveValue('آستری')
  await expect(page.locator('#Input_ProductType')).toHaveValue('آستری')
  await expect(page.locator('#Input_ProductType')).toHaveAttribute('readonly', '')
  const kind = page.locator('#Input_TemporaryKind')
  const kindTrigger = page.getByRole('combobox', {name:'باز کردن فهرست نوع کالا', exact:true})
  const kindPopup = page.locator('.production-lookup-popup:popover-open')
  await expect(kind).toHaveValue('Lining')
  await kindTrigger.click()
  await expect(kindPopup.getByRole('option')).toHaveText(['آستری رنگی','آستری سفید','آستری رنگرزی'])
  await kindPopup.getByRole('option', {name:'آستری رنگرزی', exact:true}).click()
  await expect(kindTrigger).toHaveText('آستری رنگرزی')
  const facePicker = page.locator('[data-production-knit-fields] [data-production-yarn-picker]').last()
  await facePicker.fill('111')
  await expect(page.locator('#production-yarn-options').getByRole('option', {name:/^111 /})).toBeVisible()
  await facePicker.press('Escape')
  await kindTrigger.click()
  await kindPopup.getByRole('option', {name:'آستری رنگی', exact:true}).click()
  await facePicker.fill('94')
  await expect(page.locator('#production-yarn-options').getByRole('option', {name:/^94 /})).toBeVisible()
  await facePicker.press('Escape')
  await kindTrigger.click()
  await kindPopup.getByRole('option', {name:'آستری سفید', exact:true}).click()
  await expect(kindTrigger).toHaveText('آستری سفید')
  expect(await kind.evaluate(select => new FormData(select.form).get(select.name))).toBe('LiningWhite')
  await expect(page.locator('#Input_Unit')).toHaveValue('کیلوگرم')
  const yarns = page.locator('[data-production-knit-fields] [data-production-yarn-picker]')
  await expect(yarns).toHaveCount(2)
  await expect(yarns.first()).toBeVisible()
  const boxes = await page.locator('#production-knitted-gsm, [data-production-knit-fields] [data-production-yarn-picker]')
    .evaluateAll(fields => fields.map(field => { const {top, height} = field.getBoundingClientRect(); return {top, height} }))
  expect(boxes).toHaveLength(3)
  expect(boxes.every(box => Math.abs(box.top - boxes[0].top) < 1 && Math.abs(box.height - boxes[0].height) < 1)).toBe(true)
  await expect(page.locator('#Input_WeftPerCm')).toBeHidden()
  await expect(page.locator('#production-toggle-beam')).toBeHidden()
  const under = page.locator('#Input_KnitUnderGrams')
  const face = page.locator('#Input_KnitFaceGrams')
  const waste = page.locator('#Input_KnitWastePercent')
  await yarns.first().fill('111')
  await expect(page.locator('#production-yarn-options').getByRole('option', {name:/^111 /})).toBeVisible()
  await yarns.first().press('Enter')
  await expect(under).toHaveValue('1000')
  await expect(under).toHaveAttribute('readonly', '')
  const filtered = page.waitForResponse(response => {
    const query = new URL(response.url()).searchParams
    return query.get('handler') === 'YarnOptions' && query.get('search') === '94'
      && query.get('liningRole') === 'Face' && query.get('liningKind') === 'LiningWhite'
  })
  await yarns.last().fill('94')
  expect((await (await filtered).json()).items).toEqual([])
  await yarns.last().fill('54')
  await expect(page.locator('#production-yarn-options').getByRole('option', {name:/^54 /})).toBeVisible()
  await yarns.last().press('Enter')
  await expect(under).toBeFocused()
  await expect(under).toHaveValue('')
  await under.fill('1000')
  await under.press('Enter')
  await expect(under).toBeFocused()
  await expect(face).toHaveValue('')
  await under.fill('250')
  await expect(face).toHaveValue('750')
  await expect(face).toHaveAttribute('readonly', '')
  await under.fill('250.1')
  await expect(face).toHaveValue('749.9')
  await under.press('Enter')
  await expect(waste).toBeFocused()
  await waste.fill('2')
  await waste.press('Enter')
  await expect(waste).toBeFocused()
  await choose('WOVEN-QA')
  await expect(page.locator('#Input_Unit')).toHaveValue('متر')
  await expect(page.locator('#Input_WeftPerCm')).toHaveValue('8')
  await expect(yarns.first()).toBeHidden()
})

test('knit consumption calculates the second weight and saves the waste percentage', async ({page}) => {
  test.skip(process.env.PRICING_FORM_TEST_WRITES !== 'isolated-copy', 'Requires an isolated writable copy of the pricing database')
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const form = page.locator('#production-estimate')
  const token = await form.locator('[name=__RequestVerificationToken]').inputValue()
  const code = '973'
  const created = await page.request.post(base + '/ProductionAnalysis?handler=CreateProduct', {form:{
    __RequestVerificationToken: token, 'Catalog.Code': code, 'Catalog.Name': 'گردباف آزمون مصرف',
    'Catalog.IsCircularKnit': 'true', 'Catalog.KnitMetersPerKg':'7.5', 'Catalog.KnitFinishedWidthCm':'160',
    catalogProductionKind:'Lining'
  }})
  expect(created.ok(), await created.text()).toBe(true)
  const {id} = await created.json()
  await page.goto(base + '/ProductionAnalysis?entry=true&recipe=' + id)
  const knit = form.locator('[data-production-knit-fields]')
  const yarns = knit.locator('[data-production-yarn-picker]')
  const under = knit.locator('#Input_KnitUnderGrams')
  const face = knit.locator('#Input_KnitFaceGrams')
  const waste = knit.locator('#Input_KnitWastePercent')
  await expect(form.locator('[data-cycle-settings-open]')).toBeHidden()
  await expect(under).toBeDisabled()
  await expect(face).toBeDisabled()

  await yarns.first().fill('111')
  const underChoice = page.locator('#production-yarn-options').getByRole('option', {name:/^111 /})
  await expect(underChoice).toBeVisible()
  await yarns.first().press('Enter')
  await expect(yarns.last()).toBeFocused()
  await yarns.last().fill('94')
  const faceChoice = page.locator('#production-yarn-options').getByRole('option', {name:/^94 /})
  await expect(faceChoice).toBeVisible()
  await yarns.last().press('Enter')
  await expect(under).toBeFocused()
  await yarns.last().press('Enter')
  await expect(under).toBeFocused()
  await under.fill('650.5')
  await expect(face).toHaveValue('349.5')
  await under.press('Enter')
  await expect(waste).toBeFocused()
  await waste.fill('2.5')
  await waste.press('Enter')
  await expect(waste).toBeFocused()
  await page.keyboard.press('F3')
  await expect(page).toHaveURL(/[?&]draft=\d+/)
  await page.reload()
  await expect(under).toHaveValue('650.5')
  await expect(face).toHaveValue('349.5')
  await expect(waste).toHaveValue('2.5')
})

test('catalog density fields join existing layouts and resize in the designer', async ({page}) => {
  const identity = ['Catalog_Code','Catalog_Name','Catalog_ProductGroupName','Catalog_ProductType','Catalog_StatusSelection','Catalog_MeasurementUnit']
  let saved = {version:2,fields:identity.map((id,i)=>({
    id,group:'main',row:i<4?1:2,start:i<4?i*30:(i-4)*35,width:i<4?30:35,order:i+1,enter:null,skip:false
  }))}
  await seedOrganizationLayout(page, '/FabricCatalog', 'fabric-catalog', () => saved)
  await page.route(url => url.pathname === '/FormLayout' && url.searchParams.get('form') === 'fabric-catalog', async route => {
    if(route.request().method()==='POST') {
      saved=route.request().postDataJSON()
      return route.fulfill({status:204})
    }
    return route.fulfill({json:{canPublish:true,organization:saved}})
  })
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{items:[{id:900000,code:'ZONE-QA',name:'پارچه آزمون چیدمان',group:'ساتن',
      type:'WeavingAndFinishing',typeLabel:'بافت و تکمیل',status:'ReadyForSale',statusLabel:'آماده',unit:'متر',
      weftDesign:{fixedDensity:null,totalPicks:860,zones:[{picks:300,density:25},{picks:300,density:30},{picks:260,density:40}]}}],
      total:1,page:1,pageSize:100}}))
  await page.goto(base + '/FabricCatalog')
  const field = id => page.locator('[data-layout-id="'+id+'"]')
  const zone = field('Catalog_Zone3Density')
  await expect(zone.locator('input')).toHaveValue('40')
  const average = page.locator('#Catalog_Density')
  await expect(average).toHaveValue('30.175')
  const background = await page.locator('#Catalog_Code').evaluate(field => getComputedStyle(field).backgroundColor)
  await expect(average).toHaveCSS('background-color', background)
  await expect(zone.locator('input')).toHaveCSS('background-color', background)
  const constructionBox = await field('Catalog_IsCircularKnit').boundingBox()
  const codeBox = await field('Catalog_Code').boundingBox()
  expect(constructionBox.x).toBeGreaterThan(codeBox.x)
  expect(constructionBox.y).toBeCloseTo(codeBox.y)
  await expect(field('Catalog_ProductType')).toHaveAttribute('data-row','1')
  await expect(field('Catalog_StatusSelection')).toHaveAttribute('data-row','2')
  const viewport = page.locator('#production-catalog-form .record-editor-viewport')
  await expect(field('Catalog_StatusSelection')).toBeInViewport()
  await expect(average).not.toBeInViewport()
  await expect(zone.locator('input')).not.toBeInViewport()
  await viewport.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(zone.locator('input')).toBeInViewport()
  await viewport.evaluate(el => { el.scrollTop = 0 })
  const compact = await viewport.boundingBox()
  await page.getByRole('button',{name:'بزرگ‌نمایی پنل',exact:true}).first().click()
  await expect.poll(async () => (await viewport.boundingBox()).height).toBeGreaterThan(compact.height)
  expect((await viewport.boundingBox()).width).toBeCloseTo(compact.width, 0)
  await expect(page.locator('#production-catalog-grid tbody tr').first()).toBeInViewport()
  await viewport.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(zone.locator('input')).toBeInViewport()
  await viewport.evaluate(el => { el.scrollTop = 0 })
  await page.getByRole('button',{name:'بازگرداندن اندازهٔ پنل',exact:true}).first().click()
  await expect(zone.locator('input')).not.toBeInViewport()
  await page.getByRole('button',{name:'تنظیمات فرم',exact:true}).first().click()
  await page.getByRole('button',{name:'تنظیم چیدمان فیلدها',exact:true}).click()
  await zone.getByRole('button',{name:'انتخاب فیلد تراکم زون ۳',exact:true}).press('Enter')
  await expect(zone).toHaveAttribute('data-selected','true')
  await expect(zone.locator('.layout-resize')).toBeVisible()
  const width = page.getByRole('spinbutton',{name:'عرض فیلد',exact:true})
  await width.fill('38')
  await width.press('Tab')
  await expect(zone).toHaveAttribute('data-width','38')
  await page.getByRole('button',{name:'انتشار چیدمان سازمانی',exact:true}).click()
  await expect.poll(()=>saved.fields.find(field=>field.id==='Catalog_Zone3Density')?.width).toBe(38)
  await page.reload()
  await expect(zone).toHaveAttribute('data-width','38')
  await expect(zone.locator('input')).toHaveValue('40')
})

for (const [label, embedded, height] of [['standalone', '', 900], ['embedded', '?embedded=1', 580]]) {
  test(`fabric variable entry keeps its commands visible on the ${label} page`, async ({page}) => {
    await page.setViewportSize({width: 1280, height})
    await page.goto(base + '/FabricCatalog' + embedded)
    await page.locator('#production-catalog-form').evaluate(form =>
      localStorage.setItem(form.dataset.preferencesKey + '.splitHeightV2', '250'))
    await page.reload()
    const form = page.locator('#production-catalog-form')
    const editor = form.locator(':scope > .record-workbench-editor')
    const table = form.locator('#production-catalog-grid')
    await expect(table.getByRole('table')).toBeVisible()
    await expect.poll(async () => Math.abs((await editor.boundingBox()).height - 250)).toBeLessThan(2)
    const before = await editor.boundingBox()
    await form.locator('[data-record-action=new]').click()
    await form.locator('#Catalog_Code').fill('91440W01')
    const mode = form.getByRole('combobox', {name:'باز کردن فهرست نوع تراکم پود'})
    await form.locator('[data-design-mode]').selectOption('variable', {force:true})
    const collapse = form.getByRole('button',{name:'بازگرداندن اندازهٔ پنل',exact:true})
    const expand = form.getByRole('button',{name:'بزرگ‌نمایی پنل',exact:true})
    await expect(collapse).toHaveAttribute('aria-pressed', 'true')
    await expect(table.getByRole('table')).toBeInViewport()
    await expect(table.locator('tbody tr').first()).toBeInViewport()
    await expect.poll(async () => (await editor.boundingBox()).height).toBeGreaterThan(before.height)
    expect((await editor.boundingBox()).width).toBeCloseTo(before.width, 0)
    await collapse.click()
    await expect(expand).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(async () => Math.abs((await editor.boundingBox()).height - before.height)).toBeLessThan(2)
    await expand.click()
    await expect(collapse).toBeInViewport()
    const tableSearch = table.getByRole('searchbox').first()
    await tableSearch.focus()
    await expect(tableSearch).toBeFocused()
    const save = form.locator('[data-record-action=save]')
    const cancel = form.locator('[data-record-action=cancel]')
    const initial = await save.boundingBox()
    await expect(save).toBeInViewport({ratio: 1})
    await expect(cancel).toBeInViewport({ratio: 1})

    const zoneCount = form.locator('[data-design-zone-count]')
    await expect(zoneCount).toHaveAttribute('max', '5')
    await zoneCount.fill('6')
    expect(await zoneCount.evaluate(field => field.validity.rangeOverflow)).toBe(true)
    await expect(form.locator('[data-design-zone] input:visible')).toHaveCount(0)
    await zoneCount.fill('5')
    await expect(form.locator('[data-design-zone] input:visible')).toHaveCount(10)
    const last = form.locator('[data-design-zone] input:visible').last()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    if (embedded) expect(await editor.locator('.record-editor-viewport').evaluate(pane => pane.scrollTop)).toBeGreaterThan(0)
    await expect(save).toBeInViewport({ratio: 1})
    await expect(cancel).toBeInViewport({ratio: 1})
    expect(await save.boundingBox()).toEqual(initial)
    await form.locator('[data-design-mode]').selectOption('fixed', {force:true})
    await expect(table).toBeVisible()
    await expect.poll(async () => Math.abs((await editor.boundingBox()).height - before.height)).toBeLessThan(2)
    await form.locator('[data-design-mode]').selectOption('variable', {force:true})
    await cancel.click()
    await expect(table).toBeVisible()
    await expect(form.locator('[data-design-mode]')).toBeDisabled()
  })
}

test('fabric creation from analysis requires a color and opens density on Enter', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('[data-production-code-picker]').press('Enter')
  await page.locator('#production-new-product').click()
  const form = page.locator('#production-catalog-dialog #production-catalog-form')
  const popup = form.locator('.production-lookup-popup:popover-open')
  const search = popup.getByRole('searchbox')
  const confirm = async text => {
    await expect(search).toBeFocused()
    await expect(popup.locator('[aria-selected=true][data-highlighted=true]')).toHaveText(text)
    await search.press('Enter')
  }

  const code = form.locator('#Catalog_Code')
  const name = form.locator('#Catalog_Name')
  await code.fill('91430F01')
  await code.press('Enter')
  await name.fill('پارچه آزمایشی ورود')
  await name.press('Enter')
  await expect(search).toBeFocused()
  await expect(popup.getByRole('option')).toHaveText(['رنگی','رنگ‌شو'])
  await search.fill('رنگی')
  await search.press('Enter')
  await expect(form.locator('#Catalog_ProductType')).toHaveValue('WeavingAndFinishing')
  await expect(search).toBeFocused()
  await search.fill('ساتن')
  await search.press('Enter')
  await expect(form.locator('#Catalog_ProductGroupName')).toHaveValue('ساتن')
  const status = form.getByRole('combobox', {name:'باز کردن فهرست وضعیت پارچه'})
  await expect(status).toBeFocused()
  await status.press('Enter')
  await search.fill('آماده')
  await search.press('Enter')
  await confirm('تراکم ثابت')
  await expect(form.locator('#Catalog_Density')).toBeFocused()
})

test('variable fabric entry opened from production keeps the command bar in the dialog', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 580})
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('[data-production-code-picker]').press('Enter')
  await page.locator('#production-new-product').click()
  const dialog = page.locator('#production-catalog-dialog')
  await dialog.locator('#Catalog_Code').fill('91440W01')
  const before = await dialog.boundingBox()
  await dialog.locator('[data-design-mode]').selectOption('variable', {force:true})
  await expect(dialog.getByRole('button',{name:'بازگرداندن اندازهٔ پنل',exact:true})).toBeVisible()
  expect((await dialog.boundingBox()).width).toBeCloseTo(before.width, 0)
  await expect(dialog.locator('#production-catalog-grid tbody tr').first()).toBeInViewport()
  await dialog.locator('[data-design-zone-count]').fill('5')
  await dialog.locator('[data-design-zone] input:visible').last().scrollIntoViewIfNeeded()
  await expect(dialog.locator('[data-record-action=save]')).toBeInViewport({ratio: 1})
  const cancel = dialog.locator('[data-record-action=cancel]')
  await expect(cancel).toBeInViewport({ratio: 1})
  await cancel.click()
  await expect(dialog.locator('#production-catalog-grid')).toBeVisible()
})

test('variable density groups yarns by zone and checks live totals and the shared yarn count', async ({page}) => {
  await page.setViewportSize({width:1550,height:1100})
  await page.route(url => url.pathname === "/FabricCatalog" && url.searchParams.get("handler") === "Grid", async route => {
    const row = {id: 900000, code: 'VARIABLE-QA', name: 'پارچه تراکم متغیر', group: 'ساتن', type: 'WeavingAndFinishing',
      typeLabel: 'بافت و تکمیل', unit: 'کیلوگرم', status: 'ReadyForSale', statusLabel: 'آماده',
      weftDesign: {fixedDensity: null, totalPicks: 4500, zones: [{picks: 1000, density: 20}, {picks: 3000, density: 40}, {picks: 500, density: 32}]}}
    await route.fulfill({json: {items: [row], total: 1, page: 1, pageSize: 30}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('[data-production-code-picker]').press('Enter')
  const search = page.locator('#production-catalog-popup input[type=search]')
  await search.fill('VARIABLE-QA')
  await search.press('Enter')
  await expect(page.locator('[data-production-code-picker]')).toHaveValue('VARIABLE-QA')
  const plan = page.locator('#Input_WeftPlanPickCount')
  await expect(plan).toHaveValue('4500')
  await expect(plan).toHaveJSProperty('readOnly', true)
  await expect(page.locator('#Input_Unit')).toHaveValue('کیلوگرم')
  const density = page.locator('#Input_WeftPerCm')
  const cycleSummary = page.locator('#production-zone-cycle-summary')
  await expect(density).toHaveValue('32')
  await expect(density).toHaveJSProperty('readOnly', true)
  await expect(cycleSummary).toBeVisible()
  await expect(cycleSummary).toHaveValue('زون ۱: — · زون ۲: — · زون ۳: —')
  const count = page.locator('#production-weft-count')
  await expect(count).toHaveAttribute('max','8')
  await page.locator('#Input_ReedCm').fill('154')
  await count.fill('3')
  await expect(count).toHaveValue('3')
  const firstDensity = page.locator('[name="Input.WeftZones[0].Density"]')
  await expect(firstDensity).toHaveValue('20')
  await expect(firstDensity).toHaveAttribute('type','hidden')
  await expect(density).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  await expect(cycleSummary).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  const zones = page.locator('[data-zone-index]')
  const first = zones.nth(0)
  const second = zones.nth(1)
  const third = zones.nth(2)
  await expect(first.getByRole('heading', {name:'زون ۱'})).toBeVisible()
  const initialRow = first.locator('[data-zone-yarn-slot="new"]')
  const initialPicker = initialRow.locator('[data-production-yarn-picker]')
  const initialRepeat = initialRow.locator('[data-zone-yarn-repeat]')
  await expect(initialPicker).toBeVisible()
  await expect(initialRepeat).toBeDisabled()
  await expect(initialRepeat).toBeVisible()
  const pickerBox = await initialPicker.boundingBox()
  const repeatBox = await initialRepeat.boundingBox()
  expect(Math.abs(pickerBox.y - repeatBox.y)).toBeLessThan(1)
  expect(pickerBox.height).toBe(repeatBox.height)
  expect(pickerBox.width).toBeGreaterThan(repeatBox.width)
  await expect(first.locator('[data-zone-density]')).toHaveText('۲۰')
  await expect(second.locator('[data-zone-density]')).toHaveText('۴۰')
  await expect(second.locator('[data-zone-cycle-text]')).toHaveText('—')
  await expect(second.locator('[data-zone-total]')).toHaveText('۳٬۰۰۰')
  const visibleMetrics = '.production-zone-metrics .production-zone-value'
  await expect(first.locator('.production-zone-metrics input, .production-zone-metrics .form-control')).toHaveCount(0)
  for(const metric of await first.locator(visibleMetrics).all()){
    await expect(metric).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
    await expect(metric).toHaveCSS('border-top-width','0px')
  }
  const metrics = await first.locator(visibleMetrics).evaluateAll(fields =>
    fields.map(field => ({top: field.getBoundingClientRect().top, height: field.getBoundingClientRect().height})))
  expect(metrics).toHaveLength(4)
  expect(metrics.map(metric=>Math.round(metric.top - metrics[0].top))).toEqual([0,0,0,0])
  expect(metrics.map(metric=>Math.round(metric.height - metrics[0].height))).toEqual([0,0,0,0])
  const horizontalOffsets = await second.locator(visibleMetrics).evaluateAll(fields => fields.map(field => {
    const rightEdge = element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getBoundingClientRect().right
    }
    return Math.abs(rightEdge(field) - rightEdge(field.previousElementSibling))
  }))
  expect(horizontalOffsets.every(offset => offset < 1)).toBe(true)
  await expect(page.locator('#production-weft')).toBeHidden()

  const yarns = [11, 12, 13, 14].map(id=>({id, materialId:id, code:String(id), name:'نخ آزمون ' + id, detail:''}))
  await page.route(/handler=YarnOptions(?:&|$)/, route=>{
    const term=new URL(route.request().url()).searchParams.get('search')
    return route.fulfill({json:{items:yarns.filter(yarn=>!term||yarn.code.includes(term)), hasMore:false}})
  })
  async function addYarn(zone, code) {
    const picker=zone.locator('[data-zone-yarn-slot="new"] [data-production-yarn-picker]')
    if(!await picker.isVisible()) await zone.locator('[data-zone-add-yarn]').click()
    await picker.fill(code)
    await expect(page.locator('#production-yarn-popup [data-highlighted]')).toBeVisible()
    await picker.press('Enter')
  }

  await count.press('Enter')
  await expect(initialPicker).toBeFocused()
  await expect(initialPicker).toHaveAccessibleName('نخ ۱ (جدید) زون ۱')
  await expect(initialPicker).toHaveAttribute('aria-expanded','true')
  await addYarn(first,'11')
  const firstRepeat = first.locator('[data-zone-yarn-slot="0"] [data-zone-yarn-repeat]')
  await expect(firstRepeat).toBeFocused()
  await expect(first.locator('[data-zone-error]')).toBeEmpty()
  await expect(second.locator('[data-zone-error]')).toBeEmpty()
  await expect(first.locator('[data-zone-difference]')).toHaveText('—')
  await expect(page.locator('#production-weft-row-warning')).toBeHidden()

  await firstRepeat.press('Enter')
  await expect(first.locator('[data-zone-error]')).toContainText('تکرار نخ‌های این زون را وارد کنید')
  const addFirst = first.locator('[data-zone-add-yarn]')
  await expect(addFirst).toBeFocused()
  await addFirst.press('Enter')
  await expect(first.locator('[data-zone-yarn-slot="new"] [data-production-yarn-picker]')).toBeFocused()
  await expect(first.locator('[data-zone-yarn-slot="new"] [data-production-yarn-picker]')).toHaveAttribute('aria-expanded','true')
  await addYarn(first,'12')
  await expect(second.locator('[data-zone-yarn-slot="1"] [data-production-yarn-picker]')).toHaveAccessibleName('نخ ۲ زون ۲')
  await expect(third.locator('[data-zone-yarn-slot="1"] [data-production-yarn-picker]')).toHaveAccessibleName('نخ ۲ زون ۳')
  await firstRepeat.fill('1000')
  await expect(first.locator('[data-zone-error]')).toBeEmpty()
  await firstRepeat.clear()
  await expect(first.locator('[data-zone-error]')).toContainText('تکرار نخ‌های این زون را وارد کنید')
  await firstRepeat.fill('-1')
  await expect(first.locator('[data-zone-error]')).toContainText('عدد صحیح بین صفر و ۱٬۰۰۰')
  await expect(second.locator('[data-zone-yarn-slot]')).toHaveCount(2)
  await expect(third.locator('[data-zone-yarn-slot]')).toHaveCount(2)
  await expect(second.locator('[data-zone-yarn-repeat]').first()).toHaveValue('')
  const firstRepeats = first.locator('[data-zone-yarn-repeat]')
  await firstRepeats.nth(0).fill('1')
  const beforeWarning = await first.locator('.production-zone-metrics').boundingBox()
  await firstRepeats.nth(1).fill('2')
  await expect(first.locator('[data-zone-total]')).toHaveText('۱٬۰۰۰')
  await expect(first.locator('[data-zone-cycle-text]')).toHaveText('۳')
  await expect(first.locator('[data-zone-cycle-text]')).toHaveClass(/text-danger/)
  await expect(first.locator('[data-zone-total]')).toHaveClass(/text-danger/)
  await expect(first.locator('[data-zone-difference]')).toHaveText('۳۳۳')
  await expect(first.locator('header > [data-zone-error]')).toContainText('بخش‌پذیر نیست')
  await expect(first.locator('[data-zone-cycle-text]')).toHaveCSS('font-weight','700')
  await expect(first.locator('[data-zone-total]')).toHaveCSS('font-weight','700')
  const afterWarning = await first.locator('.production-zone-metrics').boundingBox()
  expect(afterWarning.y).toBeCloseTo(beforeWarning.y, 0)
  expect(afterWarning.height).toBeCloseTo(beforeWarning.height, 0)
  await expect(first.locator('[data-zone-error]')).toContainText('باقی‌مانده: ۱ پود')
  await expect(firstRepeats.nth(1)).toBeFocused()
  await expect(page.locator('#production-weft-row-warning')).toBeHidden()
  await firstRepeats.nth(1).press('Enter')
  await expect(addFirst).toBeFocused()
  await addFirst.press('Escape')
  await expect(first.locator('[data-zone-error]')).toContainText('باقی‌مانده: ۱ پود')
  const inherited = second.locator('[data-zone-yarn-slot="0"] [data-production-yarn-picker]')
  await inherited.press('Escape')
  await firstRepeats.nth(1).fill('4')
  await expect(first.locator('[data-zone-cycle-text]')).toHaveText('۵')
  await expect(first.locator('[data-zone-error]')).toBeEmpty()
  await firstRepeats.nth(1).press('Enter')
  await expect(addFirst).toBeFocused()
  await addFirst.press('Enter')
  const nextBlank = first.locator('[data-zone-yarn-slot="new"] [data-production-yarn-picker]')
  await expect(nextBlank).toBeFocused()
  await nextBlank.press('Escape')
  const secondPicker = second.locator('[data-zone-yarn-slot="0"] [data-production-yarn-picker]')
  await expect(secondPicker).toBeFocused()
  await expect(first.locator('[data-zone-difference]')).toHaveText('۲۰۰')
  await expect(first.locator('[data-zone-cycle-text]')).not.toHaveClass(/text-danger/)
  await expect(first.locator('[data-zone-total]')).not.toHaveClass(/text-danger/)
  await expect(second.locator('[data-zone-error]')).toBeEmpty()
  await expect(third.locator('[data-zone-error]')).toBeEmpty()
  await expect(second.locator('[data-zone-difference]')).toHaveText('—')
  await secondPicker.press('Escape')

  await second.getByRole('button',{name:'حذف نخ ۱ از زون ۲',exact:true}).click()
  await expect(first.locator('[data-zone-yarn-slot="0"]')).toBeVisible()
  await expect(second.locator('[data-zone-yarn-slot="0"]')).toHaveCount(0)
  await count.fill('2')
  await count.press('Tab')
  await expect(second.locator('[data-zone-add-yarn]')).toBeDisabled()
  await expect(second.locator('[data-zone-yarn-slot="new"]')).toHaveCount(0)
  await expect(page.locator('[name="Input.Weft[0].YarnId"]')).toHaveValue('11')
  await count.fill('3')
  await count.press('Tab')
  await addYarn(second,'13')
  await expect(second.locator('[data-zone-yarn-slot="2"]')).toBeVisible()
  await expect(third.locator('[data-zone-yarn-slot="2"] [data-zone-yarn-repeat]')).toHaveValue('')
  await expect(third.locator('[data-zone-yarn-slot="0"]')).toBeVisible()
  await expect(second.locator('[data-zone-yarn-slot="0"]')).toHaveCount(0)
  await second.locator('[data-zone-yarn-slot="1"] [data-zone-yarn-repeat]').fill('1000')
  await second.locator('[data-zone-yarn-slot="2"] [data-zone-yarn-repeat]').fill('2000')
  await expect(cycleSummary).toHaveValue('زون ۱: ۵ · زون ۲: ۳٬۰۰۰ · زون ۳: —')
  await expect(page.locator('[name="Input.Weft[0].ZoneRepeats[1]"]')).toHaveValue('')
  await expect(page.locator('[name="Input.Weft[2].ZoneRepeats[1]"]')).toHaveValue('2000')
  await setWeftCycleMode(page, true)
  const cycle=first.locator('[data-zone-cycle]')
  await expect(cycle).toHaveAttribute('type','hidden')
  await expect(cycle).toHaveValue('5')
  await expect(first.locator('[data-zone-cycle-text]')).toHaveText('۵')
  await expect(first.locator('[data-zone-error]')).toBeEmpty()
  for (const zone of [first, second, third]) await expect(zone.locator('[data-zone-add-yarn]')).toBeDisabled()
  const amount = {net:'۱۶', waste:'۱', total:'۱۷'}
  await page.route(/handler=Preview(?:&|$)/, route => route.fulfill({json:{
    quality:{blocked:true,issues:[{message:'مصرف نخ کمتر از ۲۰ گرم است.',blocking:true,yarnIds:[13]},
      {message:'مصرف «نخ آزمون 12» کمتر از ۲۰ گرم است.',blocking:false,confirmLowWeft:true}]},
    estimate:{reedWarpDensity:65,pickLengthCm:169,lines:[11,12,13].map(yarnId=>({yarnId,field:'Weft',count:1,meters:1}))},
    weights:{total:amount,weft:amount,warp:amount,weftRows:[amount,amount,amount],lines:[amount,amount,amount],
      zoneWeftRows:[[{net:'۶'}, {net:'۹۹۸٫۶'}, null], [null, {net:'۸'}, {net:'۴'}], [{net:'۲'}, null, {net:'۱۶'}]],
      beams:{},warpRows:{}},
  }}))
  await third.locator('[data-zone-yarn-repeat]').first().fill('500')
  await expect(third.locator('[data-zone-yarn-slot="2"] [data-production-yarn-picker]')).toHaveClass(/is-invalid/)
  const warningRow = first.locator('[data-zone-yarn-slot="1"]')
  await expect(warningRow.locator('[data-production-yarn-picker]')).not.toHaveClass(/is-invalid/)
  const badgeBesideUsage = warningRow.locator('.production-row-note > output + .production-review-badge')
  await expect(badgeBesideUsage).toHaveText('نیازمند بررسی')
  await expect(warningRow.locator('[data-consumption-net]')).toHaveText('۹۹۹')
  await expect(warningRow.locator('.production-code-control > .production-review-badge')).toHaveCount(0)
  await expect(page.locator('#production-result li.production-report-blocked')).toHaveCount(1)
  await expect(page.locator('#production-result li:not(.text-danger)')).toHaveCount(2)
  await expect(page.locator('#production-result .production-review-badge')).toHaveText('نیازمند بررسی')
  await expect(page.locator('#production-result .production-report-review')).toHaveCSS('color', 'rgb(23, 23, 23)')
  await expect(warningRow.locator('[data-production-yarn-picker]')).toHaveCSS('color', 'rgb(23, 23, 23)')
  await expect(warningRow.locator('.production-review-badge')).toHaveCSS('color', 'rgb(166, 31, 48)')
  await expect(third.locator('[data-zone-yarn-slot="2"] [data-consumption-net]')).toHaveText('۱۶')
  const usage = third.locator('[data-zone-yarn-slot="2"] [data-production-consumption]')
  await expect(usage.locator('[data-consumption-waste]')).toBeHidden()
  await expect(usage).toHaveAttribute('title', 'مصرف این زون در یک تکرار طرح ۱۶ گرم')
  await expect(second.locator('[data-zone-yarn-slot="2"] [data-consumption-net]')).toHaveText('۴')
  await expect(third.locator('[data-zone-yarn-slot="1"] [data-production-consumption]')).toBeHidden()
  const remove = third.getByRole('button',{name:'حذف نخ ۳ از زون ۳',exact:true})
  await expect(remove).toHaveCSS('border-radius','50%')
  await expect(remove).toHaveCSS('color','rgb(180, 35, 48)')
  await expect(remove).toHaveCSS('width','24px')
  const [repeatBoxWithUsage, usageBox] = await Promise.all([
    third.locator('[data-zone-yarn-slot="2"] [data-zone-yarn-repeat]').boundingBox(),
    third.locator('[data-zone-yarn-slot="2"] [data-production-consumption]').boundingBox()
  ])
  expect(usageBox.x + usageBox.width).toBeLessThanOrEqual(repeatBoxWithUsage.x)
  expect(Math.abs(usageBox.y + usageBox.height / 2 - repeatBoxWithUsage.y - repeatBoxWithUsage.height / 2)).toBeLessThan(3)
  await page.locator('#production-quality [data-quality-dismiss]').click()
  await third.locator('[data-zone-yarn-repeat]').last().press('Enter')
  await expect(page.locator('[data-beam-field="Ends"]:visible').first()).toBeFocused()
  await page.locator('[data-beam-field="Ends"]:visible').first().fill('10120')
  const existing = third.locator('[data-zone-yarn-slot="2"] [data-production-yarn-picker]')
  await existing.press('Enter')
  await expect(existing).toBeFocused()
  await existing.fill('14')
  await expect(page.locator('#production-yarn-options [data-product-id="14"]')).toBeVisible()
  await existing.press('Enter')
  await expect(page.locator('[name="Input.Weft[2].YarnId"]')).toHaveValue('14')
  await expect(second.locator('[data-zone-yarn-slot="2"] [data-production-yarn-picker]')).toHaveValue(/۱۴|14/)
  await expect(first.locator('[data-zone-yarn-slot="2"]')).toHaveCount(0)

  await page.setViewportSize({width:420,height:900})
  const compact = await first.locator(visibleMetrics).evaluateAll(fields =>
    fields.map(field=>field.getBoundingClientRect().top))
  expect(Math.abs(compact[0]-compact[1])).toBeLessThan(1)
  expect(Math.abs(compact[2]-compact[3])).toBeLessThan(1)
  expect(compact[2]).toBeGreaterThan(compact[0])
  const compactYarn = await first.locator('[data-production-yarn-picker]').first().boundingBox()
  const compactRepeat = await firstRepeats.first().boundingBox()
  expect(Math.abs(compactYarn.y-compactRepeat.y)).toBeLessThan(1)
})

test('embedded production warning opens beside system management and follows its tab', async ({page}) => {
  await page.setViewportSize({width:1700,height:950})
  const reason = 'مصرف نخ در یک متر به حداقل ۲۰ گرم نمی‌رسد.'
  await page.route(/handler=Preview(?:&|$)/, route =>
    route.fulfill({json:{quality:{blocked:true,issues:[{message:reason,blocking:true}]}}}))
  await page.goto(base + '/Home')
  await page.getByRole('button',{name:'محصولات و آنالیز',exact:true}).click()
  await page.getByRole('link',{name:'ثبت آنالیز تولید',exact:true}).click()
  const form = page.frameLocator('iframe.app-tab-frame.is-active').locator('#production-estimate')
  await form.locator('[data-record-action=new]').click()
  await form.locator('#Input_ReedCm').fill('154')
  const panel = page.locator('body > #production-quality:popover-open')
  await expect(panel).toContainText(reason)
  const menu = page.getByRole('button',{name:'مدیریت سیستم',exact:true})
  const [messageBox, menuBox] = await Promise.all([panel.boundingBox(),menu.boundingBox()])
  expect(Math.abs(messageBox.y - menuBox.y)).toBeLessThan(2)
  expect(messageBox.x + messageBox.width).toBeLessThan(menuBox.x)
  const tabs = page.locator('[data-app-tab-list] .app-tab')
  await tabs.filter({hasText:'داشبورد'}).click()
  await expect(panel).toBeHidden()
  await tabs.filter({hasText:'ثبت آنالیز تولید'}).click()
  await expect(panel).toBeVisible()
  await panel.getByRole('button',{name:'بستن پیام'}).click()
  await expect(panel).toBeHidden()
})

test('production save explains a dismissed validation block and recovers when corrected', async ({page}) => {
  const reason = 'مصرف نخ در یک متر به حداقل ۲۰ گرم نمی‌رسد.'
  let quality = {blocked:true,issues:[{message:reason,blocking:true}]}
  let errors = {}
  let postCount = 0
  await page.route(/handler=Save(?:&|$)/, route => {
    postCount++
    return route.abort()
  })
  await page.route(/handler=Preview(?:&|$)/, route => route.fulfill({json:{quality,errors}}))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const reed = page.locator('#Input_ReedCm')
  await reed.fill('154')
  const panel = page.locator('#production-quality')
  const dismiss = panel.getByRole('button',{name:'بستن پیام'})
  const save = page.locator('#production-estimate [data-record-action="save"]')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText(reason)
  const before = await reed.boundingBox()
  expect(await panel.evaluate(element => {
    const list = element.querySelector('[data-quality-issues]')
    return element.scrollHeight <= element.clientHeight &&
      list.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom
  })).toBe(true)
  await dismiss.click()
  await expect(panel).toBeHidden()
  expect(await reed.boundingBox()).toEqual(before)
  await expect(save).toContainText('علت توقف ثبت')
  await save.click()
  await expect(panel).toBeVisible()
  await expect(dismiss).toBeFocused()
  await dismiss.click()
  await reed.press('F3')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText(reason)
  expect(postCount).toBe(0)
  await dismiss.click()

  quality = null
  errors = {'Input.ReedCm':'عرض شانه را بررسی کنید.'}
  await reed.fill('155')
  await expect(panel.locator('[data-quality-issues]')).toHaveText('عرض شانه را بررسی کنید.')
  await expect(panel).toBeHidden()
  await save.click()
  await expect(panel).toContainText('عرض شانه را بررسی کنید.')
  await dismiss.click()

  errors = {}
  await reed.fill('156')
  await expect(save).toContainText('ذخیرهٔ آنالیز')
  await expect(save).toBeEnabled()
  await expect(panel).toBeHidden()
})

test('fixed weft rows commit on Enter and proceed directly to the first yarn in automatic mode', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await setWeftCycleMode(page, false)
  const count = page.locator('#production-weft-count')
  const cycle = page.locator('#production-weft-picks')
  await expect(cycle).toHaveJSProperty('readOnly', true)
  await expect(cycle).toHaveAttribute('tabindex', '-1')
  const [countBox, cycleBox] = await Promise.all([count.boundingBox(), cycle.boundingBox()])
  expect(countBox.x).toBeGreaterThan(cycleBox.x)
  await count.fill('5')
  const captions = page.locator('[data-weft-row-caption]')
  await expect(captions).toHaveText(['پود ۱', 'پود ۲', 'پود ۳', 'پود ۴', 'پود ۵'])
  await count.press('Tab')
  await count.focus()
  await count.press('Control+a')
  await count.press('3')
  await count.press('Enter')
  await expect(captions).toHaveText(['پود ۱', 'پود ۲', 'پود ۳'])
  const firstYarn = page.locator('#production-weft [data-production-yarn-picker]').first()
  await expect(firstYarn).toBeFocused()
  await expect(firstYarn).toHaveAttribute('aria-expanded', 'true')
  await page.locator('#production-yarn-options [role="option"]').first().click()
  const fixedRows = page.locator('#production-weft [data-weft-row]')
  await expect(fixedRows.getByRole('button', {name:'×'})).toHaveCount(0)
  for (const index of [1, 2]) {
    const row = fixedRows.nth(index)
    const yarn = row.locator('[data-production-yarn-picker]')
    await yarn.press('Enter')
    await page.locator('#production-yarn-options [role="option"]').nth(index).click()
    const repeat = row.locator('[data-weft-field="Repeat"]')
    await expect(repeat).toBeFocused()
    await repeat.press('Control+a')
    await repeat.press('2')
    await expect(repeat).toHaveValue('2')
  }
  await page.locator('#Input_WeftPlanPickCount').fill('2860')
  await expect(cycle).toHaveValue('5')
  await expect(page.locator('#production-weft-plan-status')).toHaveText('۵۷۲ سیکل کامل')
})

test('fixed woven fabric accepts an optional plan total and keeps it when supplied', async ({page}) => {
  let submitted
  await page.route(/handler=CreateProduct(?:&|$)/, async route => {
    submitted = route.request().postData()
    await route.fulfill({ status:422, json:{error:'آزمون بدون ثبت'} })
  })
  await page.goto(base + '/FabricCatalog')
  const form = page.locator('#production-catalog-form')
  await form.locator('[data-record-action=new]').click()
  await form.locator('#Catalog_Code').fill('91450W01')
  await form.locator('#Catalog_Name').fill('پارچه آزمایشی تعداد پود')
  await form.locator('#Catalog_ProductType + .production-choice-trigger').click()
  await form.locator('.production-lookup-popup:popover-open').getByRole('option',{name:'رنگی',exact:true}).click()
  const group = form.getByRole('combobox', {name:'باز کردن فهرست گروه محصول'})
  await group.press('Enter')
  await form.locator('.production-lookup-popup:popover-open [role=option]').first().click()
  const status = form.getByRole('combobox', {name:'باز کردن فهرست وضعیت پارچه'})
  await status.press('Enter')
  await form.locator('.production-lookup-popup:popover-open [role=option]').first().click()
  const density = form.locator('#Catalog_Density')
  const total = form.locator('#Catalog_TotalPicks')
  await density.fill('29')
  await expect(total).toBeVisible()
  await expect(total).toHaveJSProperty('required', false)
  const save = form.locator('[data-record-action=save]')
  await save.click()
  await expect.poll(() => submitted).toContain('"fixedTotalPicks":null')
  await total.fill('2860')
  await save.click()
  await expect.poll(() => submitted).toContain('"fixedTotalPicks":2860')
})

test('fixed woven plan count is optional and becomes required through operational settings', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{page:1,pageSize:30,total:1,items:[{
      id:900001,code:'91450W01',name:'پارچهٔ بدون تعداد پود نقشه',group:'ساتن',
      type:'WeavingAndFinishing',typeLabel:'بافت و تکمیل رنگی',unit:'متر',
      weftDesign:{fixedDensity:29,totalPicks:null,zones:[]}
    }]}}))
  await page.route(/handler=CycleSettings/, async route => {
    const fields = new URLSearchParams(route.request().postData())
    expect(fields.get('requireFixedPlanPicks')).toBe('true')
    await route.fulfill({json:{capacity:Number(fields.get('capacity')),requireEnteredCycle:false,requireFixedPlanPicks:true}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('[data-production-code-picker]').press('Enter')
  const search = page.locator('#production-catalog-popup input[type=search]')
  await search.fill('91450W01')
  await search.press('Enter')
  await page.locator('#Input_ReedCm').fill('154')
  const count = page.locator('#production-weft-count')
  await count.fill('3')
  await count.press('Tab')
  await expect(page.locator('#production-weft-picks')).toHaveValue('3')
  const status = page.locator('#production-weft-plan-status')
  await expect(status).toHaveText('')
  const operational = await openOperationalSettings(page)
  const requirement = operational.locator('#production-plan-picks-setting')
  await expect(requirement).toHaveValue('false')
  await requirement.selectOption('true')
  await operational.locator('[data-cycle-settings-save]').click()
  await expect(operational).toBeHidden()
  await expect(status).toHaveText('تعداد کل پود نقشه را در تعریف این پارچه وارد کنید.')
})

test('fixed woven analysis reads the plan total from the selected product', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({json:{page:1,pageSize:30,total:1,items:[{
      id:900001,code:'91450W01',name:'پارچه آزمایشی تعداد پود',group:'ساتن',
      type:'WeavingAndFinishing',typeLabel:'بافت و تکمیل رنگی',unit:'متر',
      weftDesign:{fixedDensity:29,totalPicks:null,zones:[],fixedTotalPicks:2860}
    }]}}))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  await page.locator('[data-production-code-picker]').press('Enter')
  const search = page.locator('#production-catalog-popup input[type=search]')
  await search.fill('91450W01')
  await search.press('Enter')
  const plan = page.locator('#Input_WeftPlanPickCount')
  await expect(plan).toHaveValue('2860')
  await expect(plan).toBeHidden()
  await expect(page.locator('[data-production-plan-text]')).toHaveText('۲٬۸۶۰')
  await expect(plan).toHaveJSProperty('readOnly', true)
  await expect(plan).toHaveAttribute('tabindex', '-1')
  await page.locator('#Input_ReedCm').fill('154')
  const count = page.locator('#production-weft-count')
  await count.fill('3')
  await count.press('Tab')
  const status = page.locator('#production-weft-plan-status')
  await expect(status).toHaveText('۹۵۳ سیکل کامل · باقی‌مانده: ۱ پود')
  await expect(status).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(status).toHaveCSS('border-top-width', '0px')
  expect(await status.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2)
})

test('fixed weft gives the yarn more width while keeping the same repeat width as zones', async ({page}) => {
  await page.route(url => url.pathname === '/FabricCatalog' && url.searchParams.get('handler') === 'Grid',
    route => route.fulfill({ json:{ page:1, pageSize:30, total:1, items:[{
      id:900000, code:'ZONE-WIDTH-QA', name:'پارچه آزمایشی', group:'ساتن', type:'WeavingAndFinishing',
      typeLabel:'بافت و تکمیل رنگی', unit:'متر',
      weftDesign:{ fixedDensity:null, totalPicks:800, zones:[{ picks:800, density:30 }] }
    }] } }))
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const fixed = page.locator('#production-weft [data-weft-row]').first()
  const size = async (row, repeat) => [
    (await row.locator('[data-production-yarn-picker]').boundingBox()).width,
    (await row.locator(repeat).boundingBox()).width
  ]
  await expect(fixed.locator('[data-layout-group="weft-step"]')).toBeVisible()
  const baseline = await size(fixed, '[data-weft-field="Repeat"]')
  await page.locator('[data-production-code-picker]').press('Enter')
  const search = page.locator('#production-catalog-popup input[type=search]')
  await search.fill('ZONE-WIDTH-QA')
  await search.press('Enter')
  const variable = page.locator('[data-zone-yarn-slot="new"]').first()
  await expect(variable).toBeVisible()
  const zone = await size(variable, '[data-zone-yarn-repeat]')
  expect(baseline[0]).toBeGreaterThan(zone[0] + 20)
  expect(Math.abs(baseline[1] - zone[1])).toBeLessThan(1)
})

test('production typing fields select on entry and allow slow density typing and arrow adjustments', async ({page}) => {
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const reed = page.locator('#Input_ReedCm')
  await reed.fill('154')
  const density = page.locator('#Input_WeftPerCm')
  await density.click()
  await density.press('1')
  await page.waitForTimeout(800)
  await density.press('5')
  await expect(density).toHaveValue('15')
  await density.press('ArrowUp')
  await expect(density).toHaveValue('16')
  await density.press('ArrowDown')
  await expect(density).toHaveValue('15')
  await density.fill('15.5')
  await density.press('ArrowUp')
  await expect(density).toHaveValue('16.5')
  await reed.click()
  await reed.pressSequentially('160', {delay:60})
  await expect(reed).toHaveValue('160')
  const yarn = page.locator('#production-weft [data-production-yarn-picker]').first()
  await yarn.evaluate(input => { input.value = input.defaultValue = '14 — نخ آزمایشی' })
  await yarn.click()
  await expect.poll(() => yarn.evaluate(input => input.selectionEnd - input.selectionStart))
    .toBe('14 — نخ آزمایشی'.length)
  await yarn.press('1')
  await expect(yarn).toHaveValue('1')
})

test('density tolerance requires explicit save from the existing settings', async ({page}) => {
  let saves = 0
  await page.route(url => url.searchParams.get("handler") === "DensitySettings", async route => {
    const submitted = new URLSearchParams(route.request().postData())
    expect(submitted.get('tolerance')).toBe('15')
    saves++
    await route.fulfill({json: {tolerance: 15}})
  })
  await page.goto(base + '/ProductionAnalysis?entry=true')
  const capacity = await openOperationalSettings(page)
  const opener = capacity.locator('[data-density-settings-open]')
  await opener.click()
  const dialog = page.locator('#production-density-settings')
  const field = dialog.locator('input')
  await expect(field).toBeFocused()
  await expect(field).not.toBeEmpty()
  await field.fill('15')
  await field.press('Enter')
  await expect(dialog).toBeVisible()
  expect(saves).toBe(0)
  await field.press('F3')
  await expect(dialog).not.toBeVisible()
  expect(saves).toBe(1)
  await expect(capacity).toBeVisible()
  await opener.click()
  await expect(field).toHaveValue('15')
})

test('user status aligns with the final field and keeps a compact blue checkbox @form-gate', async ({page})=>{
  for (const width of [1500, 820]) {
    await page.setViewportSize({width,height:950})
    await page.goto(base+'/Users')
    const checkbox=page.getByRole('checkbox',{name:'فعال',exact:true})
    await expect(checkbox).toBeVisible()
    const boxes=await checkbox.evaluate(input=>{
      const rect=element=>{const box=element.getBoundingClientRect();return {x:box.x,right:box.right,y:box.y+box.height/2,width:box.width}}
      const password=document.querySelector('#Input_Password')
      const label=input.labels[0].querySelector('span')
      return {box:rect(input),label:rect(label),previous:rect(password),color:getComputedStyle(input).accentColor,
        font:parseFloat(getComputedStyle(label).fontSize)}
    })
    expect(Math.abs(boxes.box.y-boxes.label.y)).toBeLessThan(3)
    expect(Math.abs(boxes.box.y-boxes.previous.y)).toBeLessThan(3)
    expect(boxes.previous.x-boxes.label.right).toBeCloseTo(10,0)
    expect(boxes.label.x-boxes.box.right).toBeLessThan(8)
    expect(boxes.box.width).toBeCloseTo(boxes.font*.95,0)
    expect(boxes.color).toBe('rgb(36, 91, 196)')
  }
})
