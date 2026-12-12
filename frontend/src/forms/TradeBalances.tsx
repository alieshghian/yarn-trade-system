import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { apiRequest, currentUserKey, hasPermission } from '../api'
import type { Language } from '../i18n'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { gridDisplayValue, type GridPage, type GridQuery } from '../components/base-form/excelGrid'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { FormDocumentHeader } from '../components/base-form/FormDocumentHeader'
import { FormCompositionSplitter } from '../components/base-form/FormCompositionSplitter'
import { formatPersianDate } from '../persianDate'
import { TradeReportTable } from './TradeReportTable'
import { TradeReportDialog, reportAppearance } from './TradeReportDialog'
import { ReportDateRange } from '../components/base-form/ReportDateRange'
import { useStockDateRange } from './useStockDateRange'
import { StockMovementDialog } from './StockMovementDialog'
import './tradeBalances.css'

export type BalanceReport = 'reports' | 'inventory' | 'partners'
type Row = { id: string } & Record<string, string | number | null>
const report = {
  reports: { path: 'stock', title: ['موجودی کالاها', 'Stock by item', '商品库存'] },
  inventory: { path: 'warehouse-stock', title: ['موجودی انبارها', 'Stock by warehouse', '仓库库存'] },
  partners: { path: 'partner-balances', title: ['ماندهٔ حساب شرکا', 'Partner balances', '合伙人余额'] },
}
const gridSettings = { allowColumnReordering: true, protectExportSnapshot: true, intrinsicToolbarHeight: true }
const balanceColumns = [
  ['debitIRR', ['بدهکار (ریال)', 'Debit (IRR)', '借方 (IRR)']],
  ['creditIRR', ['بستانکار (ریال)', 'Credit (IRR)', '贷方 (IRR)']],
  ['debitUSD', ['بدهکار (دلار)', 'Debit (USD)', '借方 (USD)']],
  ['creditUSD', ['بستانکار (دلار)', 'Credit (USD)', '贷方 (USD)']],
] as const
const reportColumn = (id: string, label: string, type: GridColumn<Row>['type'] = 'text', width = 145): GridColumn<Row> =>
  ({ id, label, type, width, value: row => row[id] ?? '' })

export default function TradeBalances({ kind, language, alternate, showPrices = false, userId }: {
  kind: BalanceReport
  language: Language
  alternate?: ReactNode
  showPrices?: boolean
  userId?: string
}) {
  const { path, title: labels } = report[kind]
  const languageIndex = language === 'fa' ? 0 : language === 'zh' ? 2 : 1
  const title = labels[languageIndex]
  const includeValues = showPrices && hasPermission('reports.view')
  const [showTransactions, setShowTransactions] = useState(false)
  const [allPipeline, setAllPipeline] = useState(false)
  const [partner, setPartner] = useState<Row>()
  const [selected, setSelected] = useState<Row | null>(null)
  const [warehouses, setWarehouses] = useState<Row[]>([])
  const [activity, setMovement] = useState<{ row: Row; warehouseIds?: string[] }>()
  const setActivity = (row: Row) => setMovement({ row })
  const canWarehouse = hasPermission('inventory.view')
  const dateFilter = useStockDateRange(kind !== 'partners' && canWarehouse ? '' : null)
  const goodsOverview = kind === 'reports' && canWarehouse
  const reportPath = kind === 'reports' && !hasPermission('reports.view') ? 'stock/warehouse-user' : path
  const columns = useMemo(() => {
    const column = (id: string, names: string[], type: 'text' | 'number' = 'text', width = 145): GridColumn<Row> =>
      reportColumn(id, names[languageIndex], type, width)
    if (kind === 'partners') return [
      column('code', ['کد شخص', 'Person code', '人员编号']),
      column('partner', ['شریک', 'Partner', '合伙人'], 'text', 205),
      ...balanceColumns.slice(0, 2).map(([id, names]) => reportColumn(id, names[languageIndex], 'number')),
      column('balanceIRR', ['ماندهٔ بستانکاری (ریال)', 'Net credit (IRR)', '净贷方 (IRR)'], 'number', 185),
      ...balanceColumns.slice(2).map(([id, names]) => reportColumn(id, names[languageIndex], 'number')),
      column('balanceUSD', ['ماندهٔ بستانکاری (دلار)', 'Net credit (USD)', '净贷方 (USD)'], 'number', 185),
      column('purchaseContributionUSD', ['سهم ثبت‌شدهٔ خرید و کرایه (دلار)', 'Posted purchase and freight contribution (USD)', '采购及运费出资 (USD)'], 'number', 235),
      column('importContributionUSD', ['سهم ثبت‌شدهٔ هزینهٔ واردات (دلار)', 'Posted import contribution (USD)', '进口费用出资 (USD)'], 'number', 235),
      column('settlementUSD', ['تسویهٔ ثبت‌شده (دلار)', 'Posted settlement (USD)', '已入账结算 (USD)'], 'number', 185),
    ]
    return [
      ...(kind === 'inventory' ? [column('warehouse', ['کد انبار', 'Warehouse code', '仓库编号'])] : []),
      column('code', ['کد کالا', 'Item code', '商品编号']),
      column('yarn', ['کالا', 'Item', '商品'], 'text', 235),
      column('color', ['کد رنگ', 'Color code', '色号']),
      ...(goodsOverview ? goodsWeightColumns : [
      column('quantity', ['وزن مانده (کیلوگرم)', 'Remaining weight (kg)', '剩余重量 (kg)'], 'number', 185),
      ...(includeValues ? [
        column('goodsUSD', ['بهای خرید (دلار)', 'Purchase cost (USD)', '采购成本 (USD)'], 'number'),
        column('freightUSD', ['کرایهٔ بین‌المللی (دلار)', 'International freight (USD)', '国际运费 (USD)'], 'number', 190),
        column('importUSD', ['هزینهٔ واردات (دلار)', 'Import cost (USD)', '进口费用 (USD)'], 'number'),
        column('valueUSD', ['بهای تمام‌شدهٔ مانده (دلار)', 'Remaining landed cost (USD)', '剩余到岸成本 (USD)'], 'number', 210),
      ] : []),
      ]),
    ]
  }, [kind, languageIndex, includeValues, goodsOverview])
  const dates = dateFilter.dates
  const dateFields = kind !== 'partners' && canWarehouse && <div className="stock-report-dates">
    <ReportDateRange language={language} userId={userId} value={dateFilter.range} onChange={dateFilter.setRange} disabled={!dateFilter.ready} />
    {dateFilter.failed && <small role="status">تاریخ اولین گردش دریافت نشد. می‌توانید تاریخ آغاز را وارد کنید.</small>}
    {!dateFilter.valid && <small role="alert">تاریخ آغاز باید قبل از تاریخ پایان یا برابر با آن باشد.</small>}
    {goodsOverview && <small>وزن‌ها بر حسب کیلوگرم · سفارش و حمل بر اساس وضعیت فعلی</small>}
  </div>
  const itemScope = (row: Row) => [
    ...(row.productId ? [['productId', String(row.productId)]] : []),
    ...(row.colorId ? [['colorId', String(row.colorId)]] : []),
  ]
  const warehouseActivity = kind === 'inventory' &&
    <div className="stock-overview-main">
      <TradeReportTable id="trade-warehouse-activity" title="ورود، خروج و ماندهٔ انبارها" path={dateFilter.valid ? 'warehouse-activity/query?' + dates : undefined}
        language={language} columns={warehouseColumns} open={setActivity} totalsAboveColumns
        render={(row, key) => key === 'warehouse' ? <label>
          <input type="checkbox" checked={warehouses.some(warehouse => warehouse.id === row.id)} aria-label={'انتخاب انبار ' + row.warehouse}
            onChange={() => setWarehouses(rows => rows.some(warehouse => warehouse.id === row.id) ? rows.filter(warehouse => warehouse.id !== row.id) : [...rows, row])} /> {row.warehouse}
        </label> : undefined} />
    </div>
  const fallbackGrid = showTransactions ? alternate : <TradeReportTable title={kind === 'inventory' ? 'موجودی امروز کالاهای انبارهای انتخاب‌شده' : title}
        id={'trade-' + path} preferencesId={path} language={language} columns={columns}
        path={reportPath + '/query?' + new URLSearchParams(warehouses.map(warehouse => ['warehouses', warehouse.id]))}
        select={setSelected} open={kind === 'partners' ? setPartner : canWarehouse ? setActivity : undefined}
        render={(row, column) => {
          if (kind === 'partners' && column === 'partner')
            return <button className="invoice-number-link" type="button" onClick={() => setPartner(row)}>{row.partner || row.code}</button>
          if (kind !== 'partners' && canWarehouse && column === 'code')
            return <button className="invoice-number-link" type="button" onClick={() => {setSelected(row); setActivity(row)}}>{row.code}</button>
        }} />
  return <OperationalFormFrame formId={'trade-' + path} title={title} language={language} permissions={reportAppearance} nativeLayout frameNativeLayout>
    {controls => <section className={'trade-balance-report' + (goodsOverview ? ' stock-overview-report' : '')} onKeyDown={event => {
      if (event.key !== 'Enter' || !(event.target as HTMLElement).matches('.base-grid-table-wrap') || !selected ||
        (event.target as HTMLElement).closest('[data-grid-id]')?.getAttribute('data-grid-id') !== 'trade-' + path) return
      if (kind === 'partners') { event.preventDefault(); setPartner(selected) }
      if (kind === 'reports' && canWarehouse) { event.preventDefault(); setActivity(selected) }
    }}>
      <FormDocumentHeader title={title} style={controls.headerStyle} actions={<>
        {kind === 'reports' && canWarehouse && <button type="button" aria-pressed={allPipeline}
          onClick={() => setAllPipeline(current => !current)}>سفارش و حمل همهٔ کالاها</button>}
        {kind === 'inventory' && <button type="button" aria-pressed={!warehouses.length}
          onClick={() => setWarehouses([])}>همهٔ انبارها{warehouses.length ? ' · ' + warehouses.length + ' انتخاب‌شده' : ''}</button>}
        {kind === 'inventory' && canWarehouse && <button type="button" data-open-warehouse-ledger
          onClick={() => setMovement({ row: warehouses[0] ?? { id: '' }, warehouseIds: warehouses.map(warehouse => warehouse.id) })}>
          {warehouses.length ? 'ریز گردش انبارهای انتخاب‌شده' : 'ریز گردش همهٔ انبارها'}
        </button>}
        {alternate && <button type="button" aria-pressed={showTransactions} onClick={() => setShowTransactions(current => !current)}>
          {['گردش نخ شرکا', 'Partner yarn transactions', '合伙人纱线交易'][languageIndex]}
        </button>}
        {!showTransactions && controls.actions}
      </>} />
      {!showTransactions && controls.tools}
      {!goodsOverview && dateFields}
      {goodsOverview ? <FormCompositionSplitter fill initialRatio={1.8} language={language}
        editor={<div className="stock-overview-main">
        <TradeReportTable id="trade-stock" preferencesId="stock" language={language} columns={columns}
          aboveToolbar={dateFields} weightTotals path={dateFilter.valid ? 'stock/overview/query?' + dates : undefined}
          select={setSelected} open={setActivity}
          render={(row, column) => {
            const showActivity = () => { setSelected(row); setActivity(row) }
            return column === 'code'
              ? <button className="invoice-number-link" type="button" onClick={showActivity}>{row.code}</button>
              : <span className="stock-overview-cell" onClick={showActivity}>{gridDisplayValue(row[column])}</span>
          }} />
      </div>}
        grid={<div className="stock-overview-detail">
        <TradeReportTable id="trade-item-warehouses" title={selected ? 'انبارهای کالا · ' + selected.code : 'انبارهای کالای انتخاب‌شده'}
          language={language} path={selected && dateFilter.valid ? 'stock/by-item-warehouses/query?' + new URLSearchParams([...dates, ...itemScope(selected)]) : undefined}
          columns={itemWarehouseColumns} open={setActivity} />
      </div>} />
        : warehouseActivity ? <FormCompositionSplitter fill language={language} editor={warehouseActivity}
          grid={<div className="stock-overview-main">{fallbackGrid}</div>} />
        : fallbackGrid}
      {goodsOverview && allPipeline &&
        <TradeReportDialog id="trade-stock-pipeline-report" title="سفارش و حمل همهٔ کالاها" language={language} onClose={() => setAllPipeline(false)}>
          <TradeReportTable id="trade-stock-pipeline" title="سفارش و حمل همهٔ کالاها"
            language={language} path="stock/pipeline/query"
            columns={pipelineColumns} />
        </TradeReportDialog>}
      {activity && <StockMovementDialog activity={activity.row} warehouseIds={activity.warehouseIds} language={language} userId={userId} onClose={() => setMovement(undefined)} />}
      {partner && <PartnerEntries partner={partner} language={language} languageIndex={languageIndex} onClose={() => setPartner(undefined)} />}
    </section>}
  </OperationalFormFrame>
}

const warehouseColumns = [
  reportColumn('warehouse','کد انبار'), reportColumn('name','انبار'), reportColumn('incoming','ورود (کیلوگرم)','number'),
  reportColumn('outgoing','خروج (کیلوگرم)','number'), reportColumn('balance','مانده تا تاریخ (کیلوگرم)','number',185),
]
const goodsWeightColumns = [
  reportColumn('incoming','ورود','number',120), reportColumn('outgoing','خروج','number',120),
  reportColumn('quantity','مانده','number',120), reportColumn('ordered','سفارش','number',120),
  reportColumn('inTransit','در راه','number',120), reportColumn('customs','گمرک','number',120),
  reportColumn('expected','جمع در انتظار ورود','number',160),
]
const itemWarehouseColumns = [
  reportColumn('warehouse','کد انبار'), reportColumn('warehouseName','انبار', 'text',210), ...goodsWeightColumns.slice(0, 3),
]
const pipelineColumns = [
  reportColumn('reference','شماره سفارش / بارنامه'), reportColumn('container','کانتینر / تراک'), reportColumn('code','کد کالا'),
  reportColumn('stage','مرحله', 'text', 235), reportColumn('date','تاریخ مرحله','date'),
  reportColumn('quantity','مقدار','number'), reportColumn('unit','واحد'),
]
const commitmentColumns = [
  reportColumn('number','فاکتور خرید'), reportColumn('payer','متعهد ثبت‌شده'), reportColumn('terms','شرایط پرداخت'),
  reportColumn('invoiceDate','تاریخ فاکتور','date'), reportColumn('due','سررسید','date'),
  reportColumn('dueStatus','وضعیت سررسید'), reportColumn('credit','بستانکاری (دلار)','number'),
  reportColumn('settled','تسویهٔ تخصیص‌یافته به شریک (دلار)','number',235),
  reportColumn('remaining','ماندهٔ بستانکاری (دلار)','number',180),
  reportColumn('lastSettlement','آخرین تسویهٔ شریک','date',175),
  reportColumn('daysDifference','اختلاف آخرین تسویه با سررسید (روز)','number',240),
]

function PartnerEntries({ partner, language, languageIndex, onClose }: {
  partner: Row; language: Language; languageIndex: number; onClose: () => void
}) {
  const title = ['گردش حساب', 'Ledger entries', '账户流水'][languageIndex] + ' · ' + (partner.partner || partner.code)
  const [view, setView] = useState<'ledger' | 'commitments' | 'profit'>('ledger')
  const columns = useMemo(() => [
    reportColumn('date', ['تاریخ', 'Date', '日期'][languageIndex], 'date'),
    reportColumn('description', ['شرح سند', 'Document description', '单据说明'][languageIndex], 'text', 260),
    ...balanceColumns.map(([id, names]) => reportColumn(id, names[languageIndex], 'number')),
    ...(view === 'profit' ? [reportColumn('unconvertedIRR','بخش تبدیل‌نشدهٔ بستانکاری (ریال)','number',240)] : []),
  ], [languageIndex, view])
  const query = useCallback((request: GridQuery, signal?: AbortSignal) =>
    apiRequest<GridPage<Row>>('/api/reports/partner-balances/' + encodeURIComponent(partner.id) + '/entries/query?' +
      new URLSearchParams({language, profitOnly: String(view === 'profit')}),
      { method: 'POST', body: JSON.stringify(request), signal }), [partner.id, language, view])
  return <TradeReportDialog id="trade-partner-ledger-report" title={title} language={language} onClose={onClose}>
    <nav aria-label="گزارش‌های شریک">
      <button type="button" aria-pressed={view==='ledger'} onClick={()=>setView('ledger')}>ریز گردش</button>
      <button type="button" aria-pressed={view==='commitments'} onClick={()=>setView('commitments')}>تعهدات خرید و سررسید</button>
      <button type="button" aria-pressed={view==='profit'} onClick={()=>setView('profit')}>گردش سود و زیان</button>
    </nav>
    {view==='commitments' ? <TradeReportTable id="trade-partner-commitments" title="تعهدات خرید و سررسید" language={language}
      columns={commitmentColumns} path={'partner-balances/' + encodeURIComponent(partner.id) + '/commitments/query'}
      render={(row, key) => key==='dueStatus' ? <strong style={{ color: row.dueStatus==='سررسید گذشته' ? '#a12626' :
        row.dueStatus==='نزدیک سررسید' ? '#885100' : undefined }}>{row.dueStatus}</strong> : undefined} /> :
    <BaseFormGridBoundary key={view} gridId={view==='profit'?'trade-partner-profit':'trade-partner-entries'} title={view==='profit'?'گردش سود و زیان':title} language={language} columns={columns} rows={[]}
      remoteQuery={query} fillViewport operational={gridSettings}
      renderCell={(row, column) => column === 'date' ? formatPersianDate(String(row.date ?? '')) : gridDisplayValue(row[column])}
      columnPreferencesStorageKey={'trade-balances:' + currentUserKey() + ':partner-' + view} />}
  </TradeReportDialog>
}
