import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {designerActionLabel,designerActionStyle,designerActionTextStyle,designerActionVisible,designerResizeHandles,orderedDesignerActions,type DesignerDraft} from './designer'
import {invoiceSummaryAction,invoiceSummaryActions,type InvoiceSummaryCardId} from './invoiceSummaryDesign'
import type {InvoiceTabDesign} from './InvoiceDetailsTabs'
import { DesignerActionMoveHandle } from './DesignerActionMoveHandle'
import { BaseFormGridBoundary, type BaseFormGridBoundaryProps } from './BaseFormGridBoundary'
import type { FormSchemaTable } from './formSchema'
import { printTabularDocument, type PrintedField } from './printTabularDocument'
import { purchaseInvoiceCurrency } from './purchaseInvoiceCurrency'
import { BillRosterDisplay, BillRosterEditor, ShipmentContainerDetails } from './InvoiceBillOfLading'
import type { InvoiceAttachmentTransport } from './InvoiceAttachments'
import { containerAllocations, containerKey, measuredWeight, occupiedVolume, shipmentKey, type BillRoster, type ShipmentData, type ShipmentInvoice } from './invoiceShipments'
import type { DemoContainer } from './ContainerLoadPreview'
import { InvoiceContainerPerspective } from './InvoiceContainerIndicator'
import { invoiceContainerIndicatorDefaults, invoiceContainerLoad } from './invoiceContainerBinding'
import { formatInvoiceNumber, invoiceBillGroupEnds, invoiceBillNumber, invoiceCellSpans, invoiceContainerGroupEnds, invoiceContainerNumber, invoiceNumericColumns, invoiceItemVolume, orderedInvoiceItems, updateInvoiceItem, type InvoiceItem } from './invoiceItemGroups'

type Row = InvoiceItem
export type DemoGridSettings = {
  rows: Row[]
  editors: Record<string, { type: 'text' | 'number' | 'select'; options?: string[]; readOnly?: boolean }>
  invoiceSummary?: boolean
  readRecordedAmounts?: boolean
  operational?: boolean
  referenceRate?: number
  vat?: number
  containers?: DemoContainer[]
  invoiceId?: string
  supplier?: string
  shipment?: ShipmentData
}

/** Opt-in, schema-owned sample data. Never invokes an operational adapter. */
export function LaboratoryEntryGrid({ table, demo, onChange, editable = false, onContainerHover, invoiceLoading, printDocument, summaryDraft, summaryDesign, shipmentContext, ...props }: BaseFormGridBoundaryProps<Row> & {
  table: FormSchemaTable; demo: DemoGridSettings; onChange: (value: DemoGridSettings) => void; editable?: boolean; onContainerHover?: (row:Row)=>void
  invoiceLoading?: {onOpen:(number:string)=>void;openNumber:string; invoiceId?:string; cargoSelection?:{rowId:string}}
  printDocument?: {title:string;fields:PrintedField[]}
  summaryDraft?: DesignerDraft; summaryDesign?: InvoiceTabDesign
  shipmentContext?: { id: string; number: string; supplier: string; others: readonly ShipmentInvoice[]; packingList?: (invoiceId:string, containerNumber:string) => InvoiceAttachmentTransport }
}) {
  const [selectedId, setSelectedId] = useState<string | number | null>(null)
  const [editingId, setEditingId] = useState<string | number | null>(null)
  const scrollHost = useRef<HTMLDivElement>(null)
  const cargoSelection = invoiceLoading?.cargoSelection
  const [previewNumber, setPreviewNumber] = useState('')
  const [billRow, setBillRow] = useState<Row | null>(null)
  const [documentContainer, setDocumentContainer] = useState('')
  useEffect(() => { if (!editable) {setSelectedId(null);setEditingId(null)} },[editable])
  useLayoutEffect(()=>{setSelectedId(null);setEditingId(null);setBillRow(null);setDocumentContainer('')},[invoiceLoading?.invoiceId])
  useLayoutEffect(()=>{
    if(!cargoSelection)return
    const target=demo.rows.find(row=>String(row.id)===cargoSelection.rowId)
    if(!target)return
    setSelectedId(target.id)
    const row=scrollHost.current?.querySelector<HTMLElement>(`tr[data-record-id="${CSS.escape(cargoSelection.rowId)}"]`)
    const viewport=row?.closest<HTMLElement>('.base-grid-table-wrap')
    if(!row||!viewport)return
    if(editable)row.click()
    const rect=row.getBoundingClientRect(), bounds=viewport.getBoundingClientRect()
    const top=viewport.querySelector('thead')?.getBoundingClientRect().bottom??bounds.top
    if(rect.top<top)viewport.scrollTop+=rect.top-top
    else if(rect.bottom>bounds.bottom)viewport.scrollTop+=rect.bottom-bounds.bottom
  },[cargoSelection])

  const editing = editable ? editingId : null
  let nextLine = 0
  const rows: (Row & { lineNumber: number | ''; lineAmount: number | ''; cbm: number|string })[] = (editing === null ? orderedInvoiceItems(demo.rows) : demo.rows).map(row => ({ ...row,
    lineNumber: ['yarn','orderReference','containerNumber','billOfLading'].some(column=>String(row[column]??'').trim()) ||
      [...invoiceNumericColumns].some(column=>column!=='lineNumber'&&column!=='lineAmount'&&Number(row[column])!==0&&Number.isFinite(Number(row[column]))) ? ++nextLine : '',
    lineAmount: demo.readRecordedAmounts ? (typeof row.lineAmount === "number" ? row.lineAmount : "")
      : Math.round(Number(row.netWeight || 0) * Number(row.unitPriceCNY || 0) * 100) / 100,
    cbm: invoiceLoading ? row.cbm??'' : invoiceItemVolume(row)
  }))
  const computeSpans = useCallback((visible: readonly Row[]) => invoiceCellSpans(visible,editing),[editing])
  const total = rows.reduce((sum, row) => sum + Number(row.lineAmount), 0)
  const currency = demo.readRecordedAmounts || demo.operational && (demo.referenceRate === undefined || demo.vat === undefined)
    ? null : purchaseInvoiceCurrency(demo.referenceRate ?? 6.67, total, demo.vat ?? 13)
  const update = (id: string | number, column: string, value: string) => {
    if (!editable || editing !== id) return
    onChange({...demo,rows:updateInvoiceItem(demo.rows,id,column,value)})
  }
  const linkSharedContainer = (row: Row, value: string) => {
    if (!shipmentContext || !editable || !value.trim()) return
    const planned = [...shipmentContext.others.flatMap(item=>item.shipment?.rosters ?? []),...(demo.shipment?.rosters ?? [])]
    const allocation = containerAllocations(value, shipmentContext.others).flatMap(item=>item.rows).find(item=>invoiceBillNumber(item))
    const plan = planned.find(item=>item.containers.some(number=>containerKey(number)===containerKey(value)))
    const bill = allocation ? invoiceBillNumber(allocation) : plan?.number
    if (!bill || invoiceBillNumber(row)) return
    const number = allocation ? invoiceContainerNumber(allocation) : plan?.containers.find(item=>containerKey(item)===containerKey(value)) ?? value
    const updated = updateInvoiceItem(demo.rows,row.id,'containerNumber',number)
    onChange({...demo,rows:updateInvoiceItem(updated,row.id,'billOfLading',bill)})
  }
  const realRow = (id: string | number | null) => demo.rows.some(row => row.id === id)
  const editRow = (row: Row) => {
    if (!editable || !realRow(row.id)) return
    setSelectedId(row.id); setEditingId(row.id)
  }
  const removeRows = (ids: ReadonlySet<string | number>) => {
    if (!editable || !demo.rows.some(row => ids.has(row.id))) return
    if (editingId !== null && ids.has(editingId)) setEditingId(null)
    if (selectedId !== null && ids.has(selectedId)) setSelectedId(null)
    onChange({...demo,rows:demo.rows.filter(row => !ids.has(row.id))})
  }
  const addRow = () => {
    if (!editable) return
    const id = crypto.randomUUID()
    setSelectedId(id); setEditingId(id)
    onChange({...demo,rows:[...demo.rows,{id,packaging:'کارتن',packageCount:0,netWeight:shipmentContext?'':0,unitPriceCNY:0}]})
  }
  let blankIndex=0; const blankRows:Row[]=[]; while(rows.length+blankRows.length<10){const id='empty.'+blankIndex++;if(!rows.some(row=>row.id===id))blankRows.push({id})} const displayRows:Row[]=demo.readRecordedAmounts ? rows : [...rows,...blankRows]
  const label = (id: string) => table.columns.find(column => column.id === id)?.label[props.language] ?? id
  const fa = props.language === 'fa'
  const editLabel = fa ? 'اصلاح ردیف' : 'Edit row'
  const deleteLabel = fa ? 'حذف ردیف انتخاب‌شده' : 'Delete selected row'
  const totalVolume = (items:readonly Row[]) => items.reduce((sum,row) => sum + (Number.isFinite(Number(row.cbm))&&Number(row.cbm)>0 ? Number(row.cbm) : 0),0)
  const volumeFor = (container: string) => totalVolume(rows.filter(row => invoiceContainerNumber(row) === container))
  const displayInvoiceCell=(row:Row,id:string)=>
    ((demo.invoiceSummary&&invoiceNumericColumns.has(id))||props.columns.some(column=>column.id===id&&column.type==='number'))
      ? formatInvoiceNumber(row[id]) : String(row[id]??'')
  const printInvoice = printDocument && (()=>printTabularDocument({
    ...printDocument, direction:fa?'rtl':'ltr', language:props.language,
    headings:props.columns.map(column=>column.label),
    rows:rows.filter(row=>row.lineNumber!=='').map(row=>props.columns.map(column=>displayInvoiceCell(row,column.id))),
    totals:[
      [fa?'جمع فاکتور':'Invoice total',formatInvoiceNumber(total)+' CNY'],
      [fa?'مبلغ کل فاکتور':'Total amount',currency?currency.totalUsd.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' USD':'—'],
      [fa?'جمع وزن':'Total weight',formatInvoiceNumber(rows.reduce((sum,row)=>sum+Number(row.netWeight||0),0))+' kg'],
      ...(shipmentContext ? [[fa?'جمع وزن ناخالص':'Total gross weight',formatInvoiceNumber(measuredWeight(rows,'grossWeight'))+' kg'] as [string,string]] : []),
      [fa?'جمع حجم':'Total volume',formatInvoiceNumber(totalVolume(rows).toFixed(2))+' CBM'],
    ],
  }))
  const capacityFor = (container:string) => demo.containers?.find(item=>item.number===container)?.capacity ?? 68
  const shipmentDisplay = shipmentContext && { invoice: { ...shipmentContext, rows, shipment:demo.shipment }, others:shipmentContext.others, language:props.language, capacityFor }
  const applyRoster = (plan: BillRoster) => {
    if (!billRow || !editable) return
    const rosters = demo.shipment?.rosters ?? []
    const shipment = plan.number ? { ...demo.shipment, rosters: [...rosters.filter(item => shipmentKey(item.number) !== shipmentKey(plan.number)), plan] } : demo.shipment
    onChange({...demo, shipment, rows:updateInvoiceItem(demo.rows,billRow.id,'billOfLading',plan.number)})
    setBillRow(null)
  }
  const preview = !invoiceLoading && invoiceContainerLoad(rows,previewNumber,invoiceContainerIndicatorDefaults,capacityFor(previewNumber),true)
  const configuredRowHeight = typeof table.settings?.rowHeight==='number' ? table.settings.rowHeight : undefined
  useLayoutEffect(()=>{
    if(!demo.invoiceSummary)return
    const host=scrollHost.current
    const row=host?.querySelector<HTMLTableRowElement>('tbody tr[data-record-id]')
    if(!host||!row)return
    const update=()=>{
      if(row.offsetHeight>0)host.style.setProperty('--invoice-measured-row-height',row.offsetHeight+'px')
    }
    const observer=new ResizeObserver(update)
    observer.observe(row)
    update()
    return ()=>observer.disconnect()
  },[configuredRowHeight,demo.invoiceSummary,rows[0]?.id])
  const summaryVisible = (action: ReturnType<typeof invoiceSummaryAction>) => !summaryDraft || designerActionVisible(summaryDraft, action)
  const visibleSummary = demo.invoiceSummary ? orderedDesignerActions(summaryDraft, invoiceSummaryActions(table)).filter(summaryVisible) : []
  const summaryCard=(id:InvoiceSummaryCardId,renderValue:(title:string,style:CSSProperties)=>React.ReactNode,className='')=>{
    const action=invoiceSummaryAction(table,id)
    if (!summaryVisible(action)) return null
    const title=summaryDraft?designerActionLabel(summaryDraft,action,props.language):action.label[props.language]
    const draftStyle=summaryDraft?designerActionStyle(summaryDraft,action.id):{}
    const textStyle=(part:typeof props.language|'value')=>summaryDraft?designerActionTextStyle(summaryDraft,action.id,part):{}
    const selected=summaryDesign?.selected.includes(action.id)
    return <div key={action.id} className={['invoice-summary-card',className,selected?'designer-part-selected':''].filter(Boolean).join(' ')}
      data-invoice-summary-card={id} data-designer-action-surface="" data-action-id={action.id} data-enter-enabled="false"
      style={{
        '--invoice-saved-width':action.designerDefaultSize?.width===undefined?undefined:action.designerDefaultSize.width+'px',
        '--invoice-saved-height':action.designerDefaultSize?.height===undefined?undefined:action.designerDefaultSize.height+'px',
        ...draftStyle,
      } as CSSProperties}
      onClick={summaryDesign?event=>{
        if((event.target as Element).closest('.designer-edge-handle'))return
        summaryDesign.onSelect(action.id,event.ctrlKey||event.metaKey)
      }:undefined}>
      <span data-summary-label style={textStyle(props.language)}>{title}</span>
      {renderValue(title,textStyle('value'))}
      {selected && summaryDesign?.onMoveAction && <DesignerActionMoveHandle id={action.id} label={title} language={props.language} onMove={summaryDesign.onMoveAction} onMoveKey={summaryDesign.onMoveActionKey} />}
      {selected&&summaryDesign&&designerResizeHandles.map(edge=><button key={edge} type="button"
        className={`designer-edge-handle designer-edge-${edge}`} aria-label={(fa?'تغییر اندازهٔ ':'Resize ')+title+' '+edge}
        onPointerDown={event=>summaryDesign.onResize(event,action.id,edge)}
        onKeyDown={event=>{
          const step=event.shiftKey?10:1
          const dx=edge.includes('left')||edge.includes('right')?(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0):0
          const dy=edge.includes('top')||edge.includes('bottom')?(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0):0
          const surface=event.currentTarget.parentElement
          if(!surface||(!dx&&!dy))return
          event.preventDefault();event.stopPropagation()
          summaryDesign.onResizeKey(surface,action.id,edge,dx,dy)
        }}/>)}
    </div>
  }
  const summaryValue=(value:string)=> (title:string,style:CSSProperties)=>
    <output aria-label={title}><strong data-summary-value style={style}>{value}</strong></output>
  const values: Record<InvoiceSummaryCardId, string> = {
    reference:demo.operational ? String(demo.referenceRate ?? '—') : String(demo.referenceRate ?? 6.67),
    effective:currency?.effectiveRate.toFixed(2) ?? '—',
    'total-cny':total.toLocaleString('en'),
    'total-usd':currency?.totalUsd.toLocaleString('en',{minimumFractionDigits:2}) ?? '—',
    goods:total.toLocaleString('en')+' CNY',
    weight:rows.reduce((sum,row)=>sum+Number(row.netWeight||0),0).toLocaleString('en')+' kg',
    volume:totalVolume(rows).toFixed(2)+' CBM',
  }
  const summaryClass: Partial<Record<InvoiceSummaryCardId, string>> = {effective:'invoice-effective','total-usd':'invoice-final-usd'}
  return <div className="laboratory-entry-invoice" data-invoice-fill-rows={demo.invoiceSummary||undefined} style={{'--invoice-row-height':(configuredRowHeight??22)+'px'} as CSSProperties}>
    {editable && <div className="invoice-row-actions">
      <button type="button" onClick={addRow}>{fa ? 'افزودن ردیف' : 'Add row'}</button>
      {editing !== null && <button type="button" onClick={() => setEditingId(null)}>{fa ? 'پایان اصلاح ردیف' : 'Finish row edit'}</button>}
      {demo.invoiceSummary && !demo.operational && <label>{invoiceSummaryAction(table,'reference').label[props.language]} <input data-invoice-reference-rate-editor type="number" min="0.01" step="0.01" value={demo.referenceRate ?? 6.67} onChange={event=>onChange({...demo,referenceRate:Number(event.target.value)})} /></label>}
    </div>}
    {billRow && shipmentDisplay && editable && <BillRosterEditor initialNumber={invoiceBillNumber(billRow)} container={invoiceContainerNumber(billRow)}
      invoices={[...shipmentDisplay.others,shipmentDisplay.invoice]} language={props.language} onSave={applyRoster} onClose={()=>setBillRow(null)}/>}
    {documentContainer && shipmentDisplay && <ShipmentContainerDetails {...shipmentDisplay} container={documentContainer} editable={editable} packingList={shipmentContext?.packingList}
      onChange={shipment=>{if(editable)onChange({...demo,shipment})}}
      onPreview={()=>{const row=rows.find(item=>containerKey(invoiceContainerNumber(item))===containerKey(documentContainer));setDocumentContainer('');if(row){onContainerHover?.(row);invoiceLoading?.onOpen(invoiceContainerNumber(row))}}}
      onClose={()=>setDocumentContainer('')}/>}
    {preview && <InvoiceContainerPerspective load={preview} language={props.language} onClose={()=>setPreviewNumber('')}/>}
    {editable && shipmentContext && <datalist id="invoice-shipment-container-options">
      {[...new Set([...shipmentContext.others.flatMap(item=>item.rows),...demo.rows].map(invoiceContainerNumber).concat(
        [...shipmentContext.others.flatMap(item=>item.shipment?.rosters ?? []),...(demo.shipment?.rosters ?? [])].flatMap(plan=>plan.containers)
      ).filter(Boolean))].map(number=><option key={number} value={number}/>)}
    </datalist>}
    <div ref={scrollHost} className="laboratory-entry-rows" style={demo.invoiceSummary?undefined:{maxHeight:340,overflow:'auto'}}
      onKeyDown={event => {if(event.key==='Delete'&&!editable)event.stopPropagation()}}>
      <BaseFormGridBoundary {...props} fillLocalBlankRows={demo.invoiceSummary} title={table.title?.[props.language]} toolbarSettings={table.settings?.toolbar as BaseFormGridBoundaryProps<Row>["toolbarSettings"]}
        configuredRowHeight={configuredRowHeight} showClearFilters={demo.invoiceSummary}
        onPrintDocument={printInvoice} groupEnds={demo.invoiceSummary?invoiceContainerGroupEnds:undefined}
        billGroupEnds={shipmentContext?invoiceBillGroupEnds:undefined}
        rows={demo.invoiceSummary?rows:displayRows} readOnly={Boolean(!editable && props.designerMode)} designerMode={!editable && props.designerMode} remoteQuery={undefined}
        selectedRowId={realRow(selectedId) ? String(selectedId) : null}
        onRowSelectionChange={row => setSelectedId(row && realRow(row.id) ? row.id : null)}
        onRowDoubleClick={editable ? editRow : undefined} localCellSpans={demo.invoiceSummary ? computeSpans : undefined}
        localGroupOrder={demo.invoiceSummary && editing===null ? orderedInvoiceItems : undefined}
        onBulkDelete={editable ? async selected => removeRows(new Set(selected.map(row => row.id))) : undefined}
        rowActions={editable ? row => realRow(row.id) ? [
          {id:'edit',label:editLabel,run:() => editRow(row)},
          {id:'delete',label:fa ? 'حذف ردیف' : 'Delete row',run:() => removeRows(new Set([row.id]))}
        ] : [] : undefined}
        renderCell={(row, id) => {
        if (shipmentDisplay && id === 'billOfLading') {
          const bill = invoiceBillNumber(row)
          if (row.id === editing) return <button type="button" className="invoice-bill-edit" onClick={event=>{event.stopPropagation();setBillRow(row)}}>{bill || (fa ? 'تعیین بارنامه…' : 'Set bill of lading…')}</button>
          return bill ? <BillRosterDisplay {...shipmentDisplay} bill={bill} onSelect={setDocumentContainer}/> : null
        }
        let editor = demo.editors[id] ?? (id === 'billOfLading' ? {type:'text' as const} : id === 'grossWeight' && shipmentDisplay ? {type:'number' as const} : undefined)
        if (invoiceLoading && id==='cbm') editor={...editor,type:'number'}
        if (invoiceLoading && id==='packaging') editor={...editor,type:'select',options:[...new Set([...(editor?.options??[]),'کارتن','گونی','پالت'])]}
        const container = id === 'containerNumber' ? invoiceContainerNumber(row) : ''
        if (row.id !== editing || !editor || editor.readOnly) {
          if (!container) return displayInvoiceCell(row,id)
          const aggregateRows = shipmentDisplay ? containerAllocations(container,[...shipmentDisplay.others,shipmentDisplay.invoice]).flatMap(item=>item.rows) : undefined
          const used = aggregateRows ? occupiedVolume(aggregateRows) : volumeFor(container), capacity = capacityFor(container)
          const grossTitle = aggregateRows && aggregateRows.every(item=>Number(item.grossWeight)>0) ? `${fa?'وزن ناخالص':'Gross weight'} ${formatInvoiceNumber(measuredWeight(aggregateRows,'grossWeight'))} kg` : undefined
          const percent = capacity>0?Math.round(100*used/capacity):0
          return <div className="invoice-container-cell">
            <button type="button" className="invoice-container-gauge" data-invoice-container={container}
              aria-haspopup="dialog" aria-expanded={(invoiceLoading?.openNumber??previewNumber) === container} dir="ltr" title={grossTitle}
              onPointerEnter={()=>onContainerHover?.(row)} onFocus={()=>onContainerHover?.(row)}
              onClick={event => {event.stopPropagation();onContainerHover?.(row);if(invoiceLoading)invoiceLoading.onOpen(container);else setPreviewNumber(container)}}>
              <span aria-hidden="true" style={{width:Math.min(100,percent)+'%'}}/>
              <bdi>{container}</bdi><small>{used.toFixed(2)} / {capacity} CBM · {percent}%</small>
            </button>
            {shipmentDisplay && <button type="button" className="invoice-container-documents-trigger" aria-haspopup="dialog" title={fa?'مدارک و وزن کانتینر':'Container documents and weight'} onClick={event=>{event.stopPropagation();setDocumentContainer(container)}}>{fa?'مدارک':'Documents'}</button>}
          </div>
        }
        const common = { 'aria-label': `${label(id)} ${row.lineNumber}`, value: row[id] ?? '', style: { width: '100%', minWidth: 0 }, onClick: (event: React.MouseEvent) => event.stopPropagation(), onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => update(row.id, id, event.target.value) }
        return editor.type === 'select' ? <select {...common}><option value=""/>{editor.options?.map(value => <option key={value}>{value}</option>)}</select> : <input {...common} type={editor.type} onBlur={id==='containerNumber'?event=>linkSharedContainer(row,event.currentTarget.value):undefined} list={id==='containerNumber'&&shipmentContext?'invoice-shipment-container-options':undefined} required={id==='grossWeight'||undefined} data-invoice-row-editor={id} step="any" min={editor.type === 'number' ? 0 : undefined}/>
      }}/>
    </div>
    {editable && <div className="invoice-row-actions">
      <button type="button" disabled={!realRow(selectedId)} onClick={() => {if(selectedId!==null)removeRows(new Set([selectedId]))}}>{deleteLabel}</button>
    </div>}
    {visibleSummary.length > 0 && <div className="laboratory-invoice-summary" data-designer-action-group="" dir={fa?"rtl":"ltr"}
      style={{ '--invoice-summary-inset': `${summaryDraft?.invoiceSummaryInset ?? 0}px` } as CSSProperties}>
      {summaryDesign?.onMoveSummary && visibleSummary.every(action => summaryDesign.selected.includes(action.id)) &&
        <button type="button" className="designer-edge-handle invoice-summary-move" aria-keyshortcuts="ArrowUp ArrowDown"
          aria-label={fa ? 'جابه‌جایی گروه کادرهای خلاصه' : 'Move summary cards as a group'}
          title={fa ? 'برای جابه‌جایی گروه خلاصه بکشید' : 'Drag to move summary cards'}
          onPointerDown={summaryDesign.onMoveSummary}
          onKeyDown={event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault(); event.stopPropagation()
            summaryDesign.onMoveSummaryKey?.((event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? -1 : 1))
          }} />}
      {visibleSummary.map(({summaryId:id}) => summaryCard(id,summaryValue(values[id]),summaryClass[id]))}
    </div>}
  </div>
}
