import { Profiler, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LaboratoryEntryGrid, type DemoGridSettings } from '../src/components/base-form/LaboratoryEntryGrid'
import type { FormSchemaTable } from '../src/components/base-form/formSchema'
import type { GridColumn } from '../src/components/base-form/BaseFormGridBoundary'

const fields = ['billOfLading', 'containerNumber', 'yarn', 'netWeight', 'grossWeight', 'cbm', 'lineAmount'] as const
const table = { id: 'demo.items', title: { fa: 'اقلام فاکتور مصنوعی', en: 'Synthetic invoice items' } } as FormSchemaTable
const host = document.createElement('section')
host.className = 'laboratory-entry-invoice'
host.dataset.shipmentPerformanceInvoice = ''
Object.assign(host.style, { position: 'fixed', inset: '20px', background: 'white', zIndex: '10000', overflow: 'auto' })
document.body.append(host)
const root = createRoot(host)
const context = { id: 'draft', number: 'SYNTHETIC', supplier: 'Synthetic', others: [] }

export function mountInvoice(count: number, editable: boolean, interactive = false, validateHiddenRow = false) {
  const rows = Array.from({ length: count }, (_, index) => {
    const container = Math.floor(index / 5)
    return { id: 'item-' + index, billOfLading: 'BL-' + Math.floor(container / 4),
      containerNumber: 'BOX-' + container, equipmentType: '40HC', yarn: 'Synthetic yarn',
      packageCount: 1, netWeight: 35, grossWeight: 40, cbm: 0.1, unitPriceCNY: 2,
      ...(interactive || validateHiddenRow ? { yarnItemId: 'fixture-yarn', yarnCode: 'TEST' } : {}),
      ...(validateHiddenRow ? { packaging: 'کارتن', transportMode: 'SEA', cbmPerTon: 3, grossWeight: index === count - 1 ? 10 : 40 } : {}) }
  })
  const columns: GridColumn<DemoGridSettings['rows'][number]>[] = fields.map(id => ({
    id, label: id, width: id === 'billOfLading' ? 350 : 150, type: 'text', value: row => row[id],
  }))
  const review = { current: null as (() => import('../src/components/base-form/LaboratoryEntryGrid').InvoiceRowProblem[]) | null }
  const reveal = {current:null as ((issue:import('../src/components/base-form/LaboratoryEntryGrid').InvoiceRowProblem)=>void)|null}
  const shipmentContext = validateHiddenRow ? { ...context, saveReview: review, revealSaveIssue:reveal, validateShipmentRoster: async () => {} } : context
  const stats = { commits: 0, renderMs: 0, mountMs: 0, rowCount: 0, gross: '', review: () => review.current?.() ?? [], reveal: () => {const issue=review.current?.().find(item=>item.id===`item-${count-1}`);if(issue)reveal.current?.(issue)} }
  const productLookup = interactive ? {
    Control: ({ displayItem }: import('../src/components/base-form/SystemLookup').SystemLookupProps) =>
      <input data-field="fixture-yarn" defaultValue={displayItem?.name} />,
    source: {
      id: 'fixture-yarn', title: { fa: 'نخ آزمون', en: 'Fixture yarn', zh: 'Fixture yarn' },
      viewPermission: '', search: async () => ({ items: [], total: 0, page: 1, pageSize: 1 }),
      byId: async () => ({ id: 'fixture-yarn', code: 'TEST', name: 'Synthetic yarn' }),
    },
  } : undefined
  function Invoice() {
    const [demo, setDemo] = useState<DemoGridSettings>({ rows, invoiceSummary: true, transportModes: true, editors: {} })
    return <Profiler id="invoice" onRender={(_, phase, duration) => {
      if (phase === 'mount') stats.mountMs += duration
      stats.commits++
      stats.renderMs += duration
      stats.rowCount = demo.rows.length
      stats.gross = String(demo.rows[0]?.grossWeight ?? '')
    }}>
      <LaboratoryEntryGrid table={table} demo={demo} onChange={setDemo} editable={editable}
        rows={rows} columns={columns} language="fa" gridId="shipment-performance-invoice" shipmentContext={shipmentContext}
        productLookup={productLookup} />
    </Profiler>
  }
  root.render(<Invoice />)
  return stats
}

export async function mountPostedInvoiceFixture() {
  const [{ default: FormLaboratoryPage }, { yarnPurchasePrototype }, { createManagedLaboratoryForm },
    { emptyDesignerDraft, attachDesignerDocument, createDesignerHistory }] = await Promise.all([
    import('../src/FormLaboratoryPage'), import('../src/components/base-form/yarnPurchasePrototype'),
    import('../src/components/base-form/laboratoryFormDraftState'), import('../src/components/base-form/designer'),
  ])
  const schema = yarnPurchasePrototype()
  schema.actions = [
    { id: 'operational.edit', code: 'Insert', sectionId: 'fixture.footer', label: { fa: 'ویرایش', en: 'Edit', zh: '编辑' } },
    { id: 'demo-save', code: 'F3', sectionId: 'fixture.footer', label: { fa: 'ثبت', en: 'Save', zh: '保存' } },
  ]
  schema.sections.push({ id: 'fixture.footer', kind: 'footer' })
  const draft = emptyDesignerDraft(schema.id)
  const form = createManagedLaboratoryForm({ id: schema.id, name: schema.title.fa, mode: 'operational',
    templateSchema: schema, templateDesigner: draft, frame: {device:'desktop',width:1440,height:null,fitToPage:true} })
  const approved = { form, designerHistory: attachDesignerDocument(createDesignerHistory(draft),form.schema),
    structureHistory: { present: form.schema, past: [], future: [] } }
  const rows = Array.from({length:1000},(_,i)=>({id:'posting-'+i,yarn:'Synthetic yarn',yarnItemId:'fixture-yarn',
    yarnCode:'TEST',packaging:'کارتن',transportMode:'SEA',packageCount:1,netWeight:35,grossWeight:i===999?10:40,
    cbm:.12,cbmPerTon:3,unitPriceCNY:2,containerNumber:'BOX-'+Math.floor(i/5),billOfLading:'BL-'+Math.floor(i/20),equipmentType:'40HC'}))
  const key = '__invoiceItems:demo.items'
  const grid = { ...schema.tables?.[0]?.settings?.demoEntries, rows, operational:true, invoiceSummary:true, transportModes:true, editors: { grossWeight:{type:'number' as const} } }
  const values = { ...Object.fromEntries(schema.fields.map(field=>[field.id,String(field.settings?.demoValue??'')])),
    externalInvoiceNumber:'FIXTURE-1000', [key]:JSON.stringify(grid) }
  const stats = { calls:0, rows:0, unique:0, lastGross:'', state:'draft' }
  const adapter: import('../src/components/base-form/laboratoryOperationalAdapter').LaboratoryOperationalAdapter = {
    approved, read:async()=>[{id:'invoice-synthetic',values}],
    validateShipmentRoster:async()=>{},
    invoiceProductLookup: {
      Control: ({displayItem})=><input data-field="fixture-yarn" defaultValue={displayItem?.name}/>,
      source:{ id:'yarn-fixture',title:{fa:'نخ',en:'Yarn',zh:'纱'},viewPermission:'',
        search:async()=>({items:[],total:0,page:1,pageSize:1}),byId:async()=>({id:'fixture-yarn',code:'TEST',name:'Synthetic yarn'}) },
    },
    save:async ({values: saved})=>{
      stats.calls++
      const payload = JSON.parse(saved[key]) as DemoGridSettings
      stats.rows = payload.rows.length
      stats.unique = new Set(payload.rows.map(row=>row.id)).size
      stats.lastGross = String(payload.rows.find(row=>row.id==='posting-999')?.grossWeight)
      await new Promise(resolve=>setTimeout(resolve,150))
      if(stats.calls!==1 || stats.rows!==1000 || stats.unique!==1000 || stats.lastGross!=='42')
        throw Error('Synthetic final save rejected partial or duplicate payload')
      stats.state='posted'
      return {id:'invoice-synthetic',values:saved}
    },
  }
  root.render(<FormLaboratoryPage language="fa" authenticatedUserId="shipment-final-save-test" operationalAdapter={adapter}/>)
  return stats
}

export function unmountInvoice() {
  root.unmount()
  host.remove()
}
