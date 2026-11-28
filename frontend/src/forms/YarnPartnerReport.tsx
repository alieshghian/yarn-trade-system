import { useEffect, useRef, useState } from 'react'
import { api, apiFile, currentUserKey } from '../api'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { assertYarnPurchaseIsolated } from './yarnPurchaseIsolation'
import { downloadPartnerFile, downloadPartnerPdf, type PartnerPrintData } from './yarnPartnerPdf'
import './yarnPartnerReport.css'

const endpoint = '/api/yarn-purchase-phase1/partner/containers'
type Page<T> = { items: T[]; total: number; pageSize: number }
type Container = { id: string; containerNumber: string; billNumber: string }
type Attachment = { id: string; originalFileName: string; documentType: string }
type ReportRow = { id: string } & Record<string, string | number | null | undefined>

function column(id: string, label: string, type: GridColumn<ReportRow>['type'] = 'text', width = 156): GridColumn<ReportRow> {
  return { id, label, type, width, value: row => row[id] }
}

function utcColumn(id: string, label: string): GridColumn<ReportRow> {
  return { ...column(id, label, 'text', 175), value: row => typeof row[id] === 'string'
    ? row[id].slice(0, 19).replace('T', ' ') : undefined }
}

const cargoColumns = [
  column('invoiceNumber', '发票号码'), column('originalDescription', '产品', 'text', 240),
  column('billNumber', '提单号'), column('containerNumber', '集装箱编号'),
  column('netWeightKg', '净重（公斤）', 'number'), column('grossWeightKg', '毛重（公斤）', 'number'),
  column('packageCount', '件数', 'number'), column('commercialCbm', '体积（立方米）', 'number'),
  column('unitPriceUSD', '单价（美元）', 'number'), column('goodsTotal', '发票金额（美元）', 'number'),
  column('originalCnyAmount', '发票金额（人民币）', 'number'), utcColumn('receivedAtUtc', '入库时间（UTC）'),
]
const movementColumns = [
  column('documentNumber', '单据号码'), column('yarnName', '产品', 'text', 240),
  column('warehouseCode', '仓库'), utcColumn('movementDateUtc', '时间（UTC）'),
  column('quantityIn', '入库（公斤）', 'number'), column('quantityOut', '出库（公斤）', 'number'),
  column('unitCostUSD', '单位成本（美元）', 'number'),
]
const operational = { allowColumnReordering: true, protectExportSnapshot: true, intrinsicToolbarHeight: true }

function ReportGrid({ id, title, columns, rows }: { id: string; title: string; columns: GridColumn<ReportRow>[]; rows: ReportRow[] }) {
  const root = useRef<HTMLElement>(null)
  const [print, setPrint] = useState<PartnerPrintData>()
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const snapshot = () => {
    const table = root.current?.querySelector('table')
    const headings = Array.from(table?.querySelectorAll('thead .column-title') ?? [], node => node.textContent?.trim() ?? '')
    const visibleRows = Array.from(table?.querySelectorAll('tbody tr[data-record-id]') ?? [], row =>
      Array.from(row.querySelectorAll('td[data-column]'), cell => cell.textContent?.trim() ?? ''))
    return { title, headings, rows: visibleRows }
  }
  async function pdf() {
    const data = snapshot()
    if (exporting || !data.headings.length) return
    setError('')
    setExporting(true)
    try { await downloadPartnerPdf(data) }
    catch { setError('无法导出 PDF。') }
    finally { setExporting(false) }
  }
  return <section ref={root} aria-label={title}>
    <button type="button" onClick={() => void pdf()} disabled={exporting} aria-label={title + ' PDF'}>下载 PDF</button>
    {error && <p role="alert">{error}</p>}
    <BaseFormGridBoundary gridId={id} title={title} language="zh" rows={rows} columns={columns} operational={operational}
      columnPreferencesStorageKey={'yarn-partner:' + currentUserKey() + ':' + id}
      onPrintDocument={() => setPrint(snapshot())}/>
    {print && <FormDocumentDialog language="zh" title={title + ' · 打印预览'} onClose={() => setPrint(undefined)}>
      <section className="partner-print-surface">
        <h2>{print.title}</h2>
        <table><thead><tr>{print.headings.map((label, index) => <th key={index}>{label}</th>)}</tr></thead>
          <tbody>{print.rows.map((row, index) => <tr key={index}>{row.map((value, columnIndex) =>
            <td key={columnIndex}>{value}</td>)}</tr>)}</tbody>
        </table>
      </section>
      <button type="button" onClick={() => window.print()}>打印</button>
    </FormDocumentDialog>}
  </section>
}

export function YarnPartnerReport({ operational = false }: { operational?: boolean }) {
  const [allowed, setAllowed] = useState(false)
  const [containers, setContainers] = useState<Page<Container>>()
  const [listPage, setListPage] = useState(1)
  const [container, setContainer] = useState('')
  const [cargo, setCargo] = useState<Page<ReportRow>>()
  const [documents, setDocuments] = useState<Page<Attachment>>()
  const [movement, setMovement] = useState<ReportRow[]>([])
  const [error, setError] = useState('')
  const [cargoPage, setCargoPage] = useState(1)
  const [docPage, setDocPage] = useState(1)

  useEffect(() => {
    let active = true
    void (operational ? Promise.resolve() : assertYarnPurchaseIsolated()).then(() => api<Page<Container>>(endpoint + '?page=' + listPage))
      .then(value => {
        if (!active) return
        setAllowed(true)
        setContainers(value)
        setContainer(id => value.items.some(item => item.id === id) ? id : value.items[0]?.id ?? '')
      }).catch(() => { if (active) { setAllowed(false); setError('请使用有权限的合作伙伴帐户登录。') } })
    return () => { active = false }
  }, [listPage, operational])

  useEffect(() => {
    if (!allowed) return
    let active = true
    void api<{ rows: ReportRow[] }>('/api/reports/yarn-transactions?reportLanguage=zh')
      .then(result => { if (active) setMovement(result.rows) })
      .catch(() => { if (active) setError('无法读取仓库记录。') })
    return () => { active = false }
  }, [allowed])

  useEffect(() => {
    if (!allowed || !container) return
    let active = true
    setCargo(undefined)
    setDocuments(undefined)
    const path = endpoint + '/' + container
    void Promise.all([api<Page<ReportRow>>(path + '?page=' + cargoPage), api<Page<Attachment>>(path + '/documents?page=' + docPage)])
      .then(([rows, packingLists]) => { if (active) { setCargo(rows); setDocuments(packingLists) } })
      .catch(() => { if (active) setError('无法读取该集装箱或装箱单。') })
    return () => { active = false }
  }, [allowed, container, cargoPage, docPage])

  async function download(document: Attachment) {
    try {
      const { blob } = await apiFile(endpoint + '/' + container + '/documents/' + document.id)
      downloadPartnerFile(blob, document.originalFileName)
    } catch { setError('无法下载装箱单。') }
  }

  return <main lang="zh" dir="ltr" className="form-laboratory-page yarn-partner-report">
    <h1>纱线采购合作报告</h1>
    {error && <p role="alert">{error}</p>}
    {allowed && <>
      <section aria-label="运输和装箱单">
        <label>集装箱 <select value={container} onChange={event => {
          setCargo(undefined); setDocuments(undefined); setContainer(event.target.value); setCargoPage(1); setDocPage(1)
        }}><option value="" disabled>选择集装箱</option>{containers?.items.map(item =>
          <option value={item.id} key={item.id}>{item.containerNumber} · {item.billNumber}</option>)}</select></label>
        {containers && containers.total > containers.pageSize && <nav aria-label="集装箱分页">
          <button type="button" disabled={listPage <= 1} onClick={() => { setCargoPage(1); setDocPage(1); setListPage(listPage - 1) }}>上页</button>
          <button type="button" disabled={listPage * containers.pageSize >= containers.total}
            onClick={() => { setCargoPage(1); setDocPage(1); setListPage(listPage + 1) }}>下页</button>
        </nav>}
        <ReportGrid id="partner-cargo" title="集装箱货物" columns={cargoColumns} rows={cargo?.items ?? []}/>
        {cargo && cargo.total > cargo.pageSize && <nav aria-label="货物分页">
          <button type="button" disabled={cargoPage <= 1} onClick={() => setCargoPage(cargoPage - 1)}>上页</button>
          <button type="button" disabled={cargoPage * cargo.pageSize >= cargo.total} onClick={() => setCargoPage(cargoPage + 1)}>下页</button>
        </nav>}
        <h2>装箱单</h2>
        <ul>{documents?.items.map(item => <li key={item.id}>
          <button type="button" onClick={() => void download(item)}>{item.originalFileName}</button>
        </li>)}</ul>
        {documents && documents.total > documents.pageSize && <nav aria-label="装箱单分页">
          <button type="button" disabled={docPage <= 1} onClick={() => setDocPage(docPage - 1)}>上页</button>
          <button type="button" disabled={docPage * documents.pageSize >= documents.total} onClick={() => setDocPage(docPage + 1)}>下页</button>
        </nav>}
      </section>
      <ReportGrid id="partner-inventory" title="仓库记录" columns={movementColumns} rows={movement}/>
    </>}
  </main>
}
