import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {designerActionLabel,designerActionStyle,designerActionTextStyle,designerActionVisible,designerResizeHandles,orderedDesignerActions,type DesignerDraft} from './designer'
import {invoiceSummaryAction,invoiceSummaryActions,type InvoiceSummaryCardId} from './invoiceSummaryDesign'
import type {InvoiceTabDesign} from './InvoiceDetailsTabs'
import { DesignerActionMoveHandle } from './DesignerActionMoveHandle'
import { BaseFormGridBoundary, type BaseFormGridBoundaryProps } from './BaseFormGridBoundary'
import type { FormSchemaTable } from './formSchema'
import { printTabularDocument, type PrintedField } from './printTabularDocument'
import { purchaseInvoiceCurrency } from './purchaseInvoiceCurrency'
import { useInvoiceCurrencyQuote, type InvoiceQuoteReader } from './useInvoiceCurrencyQuote'
import { BillRosterDisplay, BillRosterEditor, ShipmentContainerDetails } from './InvoiceBillOfLading'
import { InvoiceEquipmentEditor } from './InvoiceEquipmentEditor'
import { InvoiceNumberEditor } from './InvoiceNumberEditor'
import { InvoicePaperclip, type InvoiceAttachmentTransport } from './InvoiceAttachments'
import { completedInvoiceBills, confirmInvoicePlanningOverage, containerAllocations, containerKey, hasInvoiceCargo, invoiceEquipmentCapacityIssue, invoiceEquipmentPayload, invoicePlanningLoad, invoiceShipmentIssue, measuredWeight, occupiedVolume, remainingInvoiceGrossKg, shipmentAfterRemovingInvoiceRows, shipmentKey, shipmentRoster, type BillRoster, type EquipmentMatch, type ShipmentData, type ShipmentInvoice } from './invoiceShipments'
import type { DemoContainer } from './ContainerLoadPreview'
import { InvoiceContainerPerspective } from './InvoiceContainerIndicator'
import { invoiceEquipmentName, invoiceEquipmentType } from './invoiceShipments'
import { invoiceContainerIndicatorDefaults, invoiceContainerLoad } from './invoiceContainerBinding'
import { formatInvoiceNumber, hasInvoiceShipmentAssignment, invoiceBillGroupEnds, invoiceBillNumber, invoiceCellSpans, invoiceContainerGroupEnds, invoiceContainerNumber, invoiceNumericColumns, invoiceItemVolume, orderedInvoiceItems, orderedPurchaseShipmentItems, updateInvoiceItem, type InvoiceItem } from './invoiceItemGroups'
import type { SystemLookupProps } from './SystemLookup'
import type { SystemLookupSource } from './systemLookupSources'
import { allowsFieldArrow } from './fieldArrowNavigation'
import { GroupedNumberInput } from './GroupedNumberInput'
import { purchasePackageWeightIssue, type PurchasePackageWeights } from './purchasePackageWeights'

type Row = InvoiceItem
export type InvoiceRowProblem = {id:Row['id'];line:number;column:string;message:string}
export type InvoiceProductLookup = { source: SystemLookupSource; Control: ComponentType<SystemLookupProps>; colorVariants?:boolean;
  codeSource?: SystemLookupSource; colorSource?: (yarnId: string) => SystemLookupSource }
export type DemoGridSettings = {
  rows: Row[]
  editors: Record<string, { type: 'text' | 'number' | 'select'; options?: string[]; readOnly?: boolean }>
  invoiceSummary?: boolean
  readRecordedAmounts?: boolean
  operational?: boolean
  transportModes?: boolean
  referenceRate?: number
  vat?: number
  containers?: DemoContainer[]
  invoiceId?: string
  supplier?: string
  shipment?: ShipmentData
}

/** Opt-in, schema-owned sample data. Never invokes an operational adapter. */
export function LaboratoryEntryGrid({ table, demo, onChange, editable = false, productLookup, onContainerHover, invoiceLoading, printDocument, summaryDraft, summaryDesign, shipmentContext, ...props }: BaseFormGridBoundaryProps<Row> & {
  table: FormSchemaTable; demo: DemoGridSettings; onChange: (value: DemoGridSettings) => void; editable?: boolean; onContainerHover?: (row:Row)=>void
  invoiceLoading?: {onOpen:(number:string)=>void;openNumber:string; invoiceId?:string; cargoSelection?:{rowId:string}; truckPreview?:boolean}
  printDocument?: {title:string;fields:PrintedField[]}
  summaryDraft?: DesignerDraft; summaryDesign?: InvoiceTabDesign
  productLookup?: InvoiceProductLookup
  shipmentContext?: { id: string; number: string; supplier: string; others: readonly ShipmentInvoice[];
    orderSource?: (yarnId: string, supplierId: string) => SystemLookupSource
    searchInvoiceItems?: import('./laboratoryOperationalAdapter').LaboratoryOperationalAdapter['searchInvoiceItems']
    orderRequired?: boolean
    supplierId?: string
    invoiceDate?: string
    currencyQuote?: InvoiceQuoteReader
    packageLimits?: PurchasePackageWeights
    packagingDefaults?: boolean
    priceSuggestion?: (yarnId: string, color: string, date: string, signal: AbortSignal) => Promise<{price: string; exactColor: boolean} | null>
    packingList?: (invoiceId:string, containerNumber:string) => InvoiceAttachmentTransport
    billDocuments?: (bill:string) => InvoiceAttachmentTransport
    findEquipment?: (number: string, signal: AbortSignal) => Promise<EquipmentMatch>
    validateShipmentRoster?: (roster: BillRoster, signal: AbortSignal) => Promise<void>
    saveReview?: {current:(()=>InvoiceRowProblem[])|null}
    revealSaveIssue?: {current:((issue:InvoiceRowProblem)=>void)|null} }
}) {
  const [selectedId, setSelectedId] = useState<string | number | null>(null)
  const [editingId, setEditingId] = useState<string | number | null>(null)
  const scrollHost = useRef<HTMLDivElement>(null)
  const localOrder = useRef<readonly Row[]>([])
  const pendingCell = useRef<{ id: Row['id']; column: string; afterDialog?: boolean } | null>(null)
  // Generic sample grids edit their supplied rows directly. Invoice grids keep
  // their established row activation and blank display tracks.
  const sampleGrid = !demo.invoiceSummary && !demo.operational && !demo.readRecordedAmounts &&
    !demo.transportModes && table.id !== 'demo.items'
  const sampleEntry = sampleGrid && table.settings?.demoReadOnly !== true && !props.designerMode
  const inlineEntry = Boolean(productLookup && editable)
  const cargoSelection = invoiceLoading?.cargoSelection
  const [previewNumber, setPreviewNumber] = useState('')
  const [billRow, setBillRow] = useState<Row | null>(null)
  const [equipmentRowId, setEquipmentRowId] = useState<Row['id'] | null>(null)
  const [entryIssue, setEntryIssue] = useState<{id: Row['id']; column: string; message: string} | null>(null)
  const [issueAnchor, setIssueAnchor] = useState<{left:number;top:number} | null>(null)
  const equipmentEdit = useRef(false)
  const weightCorrection = useRef<{id: Row['id']; equipment: EquipmentMatch} | null>(null)
  const equipmentRow = demo.rows.find(row => row.id === equipmentRowId)
  const findEquipment = shipmentContext?.findEquipment
  const rosterCards = Boolean(shipmentContext?.validateShipmentRoster)
  const [documentContainer, setDocumentContainer] = useState('')
  const [pointerContainer, setPointerContainer] = useState<{number: string; anchor?: HTMLElement; details?: string} | null>(null)
  const [focusedContainer, setFocusedContainer] = useState('')
  const linkedContainer = rosterCards ? containerKey(documentContainer || invoiceLoading?.openNumber || previewNumber ||
    pointerContainer?.number || focusedContainer) : ''
  const markContainerPointer = (number: string, anchor?: HTMLElement, details?: string) => {
    if (rosterCards) setPointerContainer(number ? {number, anchor, details} : null)
  }
  useEffect(() => {
    if (!pointerContainer) return
    const clear = () => setPointerContainer(null)
    window.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    return () => {
      window.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
    }
  }, [pointerContainer])
  useEffect(() => { if (!editable) {setSelectedId(null);setEditingId(null)} },[editable])
  useLayoutEffect(()=>{setSelectedId(null);setEditingId(null);setBillRow(null);setEquipmentRowId(null);setDocumentContainer('');setPointerContainer(null);setFocusedContainer('')},[invoiceLoading?.invoiceId])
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
  const activeProduct = demo.rows.find(row=>row.id === editing)
  const activeNewProduct = Boolean(activeProduct?.inlineNew)
  const activeYarnId = String(activeProduct?.yarnItemId ?? '')
  const activeColor = String(activeProduct?.yarnColorCode ?? '')
  const colorLookup = useMemo(()=>activeYarnId ? productLookup?.colorSource?.(activeYarnId) : undefined,[productLookup?.colorSource,activeYarnId])
  const latestDemo = useRef({demo,onChange})
  latestDemo.current = {demo,onChange}
  const suggestPrice = shipmentContext?.priceSuggestion
  const invoiceDate = shipmentContext?.invoiceDate
  useEffect(()=>{
    if (!activeNewProduct || !activeYarnId || editing === null || !suggestPrice || !invoiceDate) return
    const request = new AbortController()
    const apply = (server: {price:string;exactColor:boolean} | null) => {
      if (request.signal.aborted) return
      const current = latestDemo.current
      const index = current.demo.rows.findIndex(row=>row.id===editing && row.yarnItemId===activeYarnId
        && String(row.yarnColorCode ?? '')===activeColor && !row.manualUnitPrice)
      if (index < 0) return
      const prior = current.demo.rows.slice(0,index).reverse().find(row=>row.yarnItemId===activeYarnId && Number(row.unitPriceCNY)>0)
      const price = (server?.exactColor ? server.price : prior?.unitPriceCNY ?? server?.price) ?? ''
      if (current.demo.rows[index].unitPriceCNY === price) return
      current.onChange({...current.demo,rows:current.demo.rows.map((row,position)=>position===index?{...row,unitPriceCNY:price}:row)})
    }
    apply(null)
    void suggestPrice(activeYarnId,activeColor,invoiceDate,request.signal).then(apply).catch(()=>{})
    return ()=>request.abort()
  },[activeColor,activeNewProduct,activeYarnId,editing,invoiceDate,suggestPrice])
  const recordedVolume = Boolean(invoiceLoading)
  const groupRows = rosterCards ? orderedPurchaseShipmentItems : editing === null && !inlineEntry ? orderedInvoiceItems : undefined
  const rows = useMemo<(Row & {lineNumber:number|'';lineAmount:number|string;cbm:number|string})[]>(() => {
    let nextLine = 0
    const data = groupRows?.(demo.rows) ?? demo.rows
    return data.map(stored => {
      const legacyBlank = rosterCards && stored.inlineNew && stored.packageCount===0 && stored.unitPriceCNY===0 &&
        !stored.yarnItemId && !stored.yarnCode && !stored.packaging && !stored.manualUnitPrice && !hasInvoiceCargo(stored)
      const row = legacyBlank ? {...stored,packageCount:'',unitPriceCNY:'',transportMode:''} : stored
      const canCalculate = !rosterCards || (Number(row.netWeight)>0 && String(row.unitPriceCNY ?? '').trim()!=='')
      return {...row,
      lineNumber: row.inlineNew || ['yarn','orderReference','containerNumber','billOfLading'].some(column=>String(row[column]??'').trim()) ||
        [...invoiceNumericColumns].some(column=>column!=='lineNumber'&&column!=='lineAmount'&&Number(row[column])!==0&&Number.isFinite(Number(row[column]))) ? ++nextLine : '' as const,
      lineAmount: demo.readRecordedAmounts ? (typeof row.lineAmount === 'number' ? row.lineAmount : '')
        : canCalculate ? Math.round(Number(row.netWeight || 0) * Number(row.unitPriceCNY || 0) * 100) / 100 : '',
      cbm: recordedVolume ? row.cbm??'' : rosterCards && !Number(row.packageCount) ? '' : invoiceItemVolume(row),
      }
    })
  },[demo.readRecordedAmounts,demo.rows,groupRows,recordedVolume,rosterCards])
  const searchSaved=shipmentContext?.searchInvoiceItems
  const savedId=shipmentContext?.id
  const remoteItemQuery=useMemo(()=>{
    if(editable || !searchSaved || !savedId || savedId==='draft')return undefined
    const byId=new Map(rows.map(row=>[row.id,row]))
    return async (query:import('./excelGrid').GridQuery,signal?:AbortSignal)=>{
      const result=await searchSaved(savedId,query,signal)
      return {...result,items:result.items.map(item=>byId.get(item.id)??item)}
    }
  },[editable,searchSaved,savedId,rows])
  const cargoByEquipment = useMemo(()=>{
    const cargo = new Map<string, Row[]>()
    for (const row of [...rows,...(shipmentContext?.others.flatMap(invoice=>invoice.rows) ?? [])]) {
      const key = containerKey(invoiceContainerNumber(row))
      if (!key) continue
      const current = cargo.get(key)
      if (current) current.push(row)
      else cargo.set(key,[row])
    }
    return cargo
  },[rows,shipmentContext?.others])
  const computeSpans = useCallback((visible: readonly Row[]) => invoiceCellSpans(visible,editing,rosterCards),[editing,rosterCards])
  const total = rows.reduce((sum, row) => sum + Number(row.lineAmount), 0)
  const readQuote = shipmentContext?.currencyQuote
  const quoteState = useInvoiceCurrencyQuote(readQuote, invoiceDate, shipmentContext?.id)
  const quote = quoteState?.quote
  const referenceRate = readQuote ? quote?.referenceRate : demo.referenceRate ?? (demo.operational ? undefined : 6.67)
  const vat = readQuote ? quote?.vat : demo.vat ?? (demo.operational ? undefined : 13)
  const currency = quote?.finalized ? quote : demo.readRecordedAmounts || referenceRate == null || vat == null
    ? null : purchaseInvoiceCurrency(referenceRate, total, vat)
  const requiredTransport = (id: Row['id']) =>
    rosterCards ? demo.rows.find(row=>row.id!==id && ['SEA','RAIL','ROAD'].includes(String(row.transportMode)))?.transportMode : undefined
  const changeTransport = (id:Row['id'],value:string) => {
    const required = requiredTransport(id)
    if (required && value!==required) {
      setEntryIssue({id,column:'transportMode',message:fa?'هر فاکتور فقط یک روش حمل دارد.':'Each invoice uses one transport mode.'})
      return
    }
    onChange({...demo, rows:demo.rows.map(row => {
      if (row.id !== id) return row
      const road = row.transportMode === 'ROAD'
      if (road === (value === 'ROAD')) return rosterCards && row.transportMode && row.transportMode!==value
        ? {...row,transportMode:value,containerNumber:'',billOfLading:'',equipmentType:'',equipmentPayload:'',equipmentOverage:''}
        : {...row, transportMode:value}
      const leaving = road ? 'truck' : 'container'
      const entering = road ? 'container' : 'truck'
      return {...row,transportMode:value,
        [leaving+'NumberDraft']:row.containerNumber ?? '', [leaving+'BillDraft']:row.billOfLading ?? '',
        [leaving+'TypeDraft']:row.equipmentType ?? '', [leaving+'PayloadDraft']:row.equipmentPayload ?? '',
        [leaving+'OverageDraft']:row.equipmentOverage ?? '',equipmentOverage:row[entering+'OverageDraft'] ?? '',
        containerNumber:row[entering+'NumberDraft'] ?? '',billOfLading:row[entering+'BillDraft'] ?? '',
        equipmentType:row[entering+'TypeDraft'] ?? '',equipmentPayload:row[entering+'PayloadDraft'] ?? '',
      }
    })})
  }
  // Consecutive numeric cells share one pending row patch. Validate against
  // it immediately; the invoice and its graphics can render after navigation.
  const numericPatch=useRef<{id:Row['id'];values:Record<string,string>} | null>(null)
  const numericTimer=useRef<number | undefined>(undefined)
  const withNumericPatch=()=>{
    const patch=numericPatch.current
    numericPatch.current=null
    window.clearTimeout(numericTimer.current)
    if (!patch) return demo
    return {...demo,rows:demo.rows.map(row=>row.id===patch.id?{...row,...patch.values}:row)}
  }
  const publishNumeric=()=>{
    if(numericPatch.current) onChange(withNumericPatch())
  }
  const publishRef=useRef(publishNumeric)
  useLayoutEffect(()=>{publishRef.current=publishNumeric})
  const numericSequence=(target:EventTarget|null)=>target instanceof HTMLInputElement &&
    target.closest('[data-invoice-inline-entry]')===scrollHost.current &&
    ['packageCount','netWeight','grossWeight','unitPriceCNY'].includes(target.dataset.invoiceRowEditor??'')
  useLayoutEffect(()=>{
    if(!rosterCards||!editable)return
    const publish=()=>{if(numericPatch.current)flushSync(()=>publishRef.current())}
    const onKey=(event:KeyboardEvent)=>{
      if(numericSequence(event.target) && (event.key.length===1 && !event.ctrlKey && !event.metaKey ||
        event.key==='Enter' && (event.target as HTMLInputElement).hasAttribute('data-invoice-number-pending') && (event.target as HTMLInputElement).dataset.invoiceRowEditor!=='unitPriceCNY' ||
        ['Backspace','Delete','Shift'].includes(event.key))){
        if(numericPatch.current){
          window.clearTimeout(numericTimer.current)
          numericTimer.current=window.setTimeout(()=>publishRef.current(),300)
        }
        return
      }
      publish()
    }
    const onPointer=(event:PointerEvent)=>{if(!numericSequence(event.target))publish()}
    const onBlur=(event:FocusEvent)=>{if(!numericSequence(event.relatedTarget))publish()}
    window.addEventListener('keydown',onKey,true)
    window.addEventListener('pointerdown',onPointer,true)
    window.addEventListener('focusout',onBlur,true)
    window.addEventListener('pagehide',publish)
    return ()=>{
      window.removeEventListener('keydown',onKey,true)
      window.removeEventListener('pointerdown',onPointer,true)
      window.removeEventListener('focusout',onBlur,true)
      window.removeEventListener('pagehide',publish)
      window.clearTimeout(numericTimer.current)
    }
  },[rosterCards,editable])
  const update = (id: string | number, column: string, value: string) => {
    if (!editable || editing !== id) return
    const currentDemo=withNumericPatch()
    if (entryIssue?.id === id) {
      const current = rows.find(row=>row.id===id)
      const fields = ['packageCount','netWeight','packaging']
      if (current && (entryIssue.column===column || fields.includes(column) && fields.includes(entryIssue.column))) {
        const next = {...current,[column]:value}
        if (next.cbmFromDefinition && ['netWeight','grossWeight'].includes(column)) {
          const basis = next.cbmPerTonBasis==='gross' ? next.grossWeight : next.netWeight
          next.cbm = Number(basis || 0) * Number(next.cbmPerTon || 0) / 1000
        }
        const correction=weightCorrection.current
        const message = fieldIssue(next,entryIssue.column) ?? (
          fields.includes(entryIssue.column) && shipmentContext?.packageLimits
            ? purchasePackageWeightIssue(next, shipmentContext.packageLimits, fa) : undefined) ??
          (correction?.id===id ? (correction.equipment.number ? capacityIssue(next,correction.equipment) : standaloneLimit(next)?.review.issue)?.message : undefined)
        setEntryIssue(message ? {...entryIssue,message} : null)
      }
    }
    if (column === 'unitPriceCNY' && suggestPrice) {
      onChange({...currentDemo,rows:currentDemo.rows.map(row=>row.id===id?{...row,unitPriceCNY:value,manualUnitPrice:1}:row)})
      return
    }
    const activeRow = demo.rows.find(row=>row.id === id)
    if (activeRow && (column === 'transportMode' || column === 'containerNumber')) onContainerHover?.(activeRow)
    if (demo.transportModes && column === 'transportMode') {
      changeTransport(id,value)
      return
    }
    const updatedRows = updateInvoiceItem(currentDemo.rows,id,column,value)
    if (column === 'packaging' && shipmentContext?.packagingDefaults) {
      onChange({...currentDemo,rows:updatedRows.map(row=>row.id === id ? {...row,packagingDefaultPending:0} : row)})
      return
    }
    onChange({...currentDemo,rows:updatedRows})
  }
  const linkSharedContainer = (row: Row, value: string) => {
    if (!shipmentContext || !editable || !value.trim() || row.transportMode === 'ROAD') return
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
    const rows = demo.rows.filter(row => !ids.has(row.id))
    const shipment = shipmentContext
      ? shipmentAfterRemovingInvoiceRows(demo.shipment, demo.rows.filter(row => ids.has(row.id)), rows)
      : demo.shipment
    onChange({...demo, rows, shipment})
  }
  const addRow = (column = 'yarnCode', current = demo, afterDialog = false) => {
    if (!editable) return
    const id = crypto.randomUUID()
    if (inlineEntry) pendingCell.current = { id, column, afterDialog }
    setSelectedId(id); setEditingId(id)
    const row = rosterCards ? {id,inlineNew:1} : {
      id,packaging:shipmentContext?.packagingDefaults?'':'کارتن',packageCount:0,
      netWeight:shipmentContext?'':0,unitPriceCNY:0,...(inlineEntry?{inlineNew:1}:{})
    }
    onChange({...current,rows:[...current.rows,row]})
  }
  const findCell = (id: Row['id'], column: string) => {
    const row = scrollHost.current?.querySelector(`tr[data-record-id="${CSS.escape(String(id))}"]`)
    return row?.querySelector<HTMLTableCellElement>(`td[data-column="${CSS.escape(column)}"]`)
  }
  useLayoutEffect(() => {
    if (!entryIssue) {setIssueAnchor(null);return}
    const place = () => {
      const cell = findCell(entryIssue.id,entryIssue.column)
      const control = cell?.querySelector('[data-invoice-row-editor]:is(input,textarea,select,button)') ?? cell
      const rect = control?.getBoundingClientRect()
      setIssueAnchor(rect && rect.bottom>0 && rect.top<innerHeight && rect.right>0 && rect.left<innerWidth
        ? {left:Math.max(4,Math.min(rect.left,innerWidth-Math.min(416,innerWidth-8))),top:rect.top-4} : null)
    }
    place()
    window.addEventListener('scroll',place,true)
    window.addEventListener('resize',place)
    return ()=>{window.removeEventListener('scroll',place,true);window.removeEventListener('resize',place)}
  },[entryIssue,editingId])
  const focusCell = (id: Row['id'], column: string) => {
    const cell = findCell(id,column)
    const control = cell?.querySelector<HTMLElement>('[data-invoice-row-editor]:is(input,select,button), [data-invoice-row-editor] [data-field]')
    if (!control) return false
    control.focus()
    if (control instanceof HTMLInputElement && !control.readOnly) control.select()
    return document.activeElement === control
  }
  const enterCell = (id: Row['id'], column: string) => {
    setSelectedId(id)
    if (id === editing && focusCell(id, column)) return
    pendingCell.current = { id, column }
    setEditingId(id)
  }
  useLayoutEffect(() => {
    const pending = pendingCell.current
    if (!inlineEntry) pendingCell.current = null
    else if (pending) {
      const focusPending = () => {
        if (pendingCell.current === pending && focusCell(pending.id, pending.column)) pendingCell.current = null
      }
      if (!pending.afterDialog) focusPending()
      else {
        // Wait for the dialog's focus restoration and the new row to finish mounting.
        const frame = requestAnimationFrame(focusPending)
        return () => cancelAnimationFrame(frame)
      }
    }
  })
  const firstProductColumn = () => scrollHost.current?.querySelector('th[data-column="yarnCode"]') ? 'yarnCode' : 'yarn'
  useLayoutEffect(() => {
    const host = scrollHost.current
    if (!host || !inlineEntry) return
    const start = () => {
      const firstVisible = host.querySelector<HTMLElement>('tbody tr[data-record-id]')?.dataset.recordId
      const first = demo.rows.find(row => String(row.id) === firstVisible)
      if (first) enterCell(first.id, firstProductColumn())
      else if (!demo.rows.length) addRow(firstProductColumn())
    }
    host.addEventListener('invoice-entry-start', start)
    return () => host.removeEventListener('invoice-entry-start', start)
  })
  const isProduct = (id: string) => id === 'yarnCode' || id === 'yarn' || id==='yarnColorCode'&&productLookup?.colorVariants
  const orderEnabled = shipmentContext?.orderRequired && shipmentContext.supplierId
  const isEditableColumn = (id: string) => id === 'orderReference' && shipmentContext?.orderSource ? Boolean(orderEnabled) :
    isProduct(id) || id === 'transportMode' || id === 'billOfLading' ||
    (id === 'grossWeight' && shipmentContext) || (id === 'cbm' && invoiceLoading) || Boolean(demo.editors[id] && !demo.editors[id].readOnly)
  const navigateCell = (cell: HTMLTableCellElement, key: 'Enter' | 'ArrowLeft' | 'ArrowRight') => {
    const row = cell.parentElement!
    const active = editing === null ? undefined : rows.find(item => item.id === editing)
    if (key === 'Enter' && rosterCards && active && cell.dataset.column) {
      const problem = fieldIssue(active, cell.dataset.column)
      if (problem) {setEntryIssue({id:active.id,column:cell.dataset.column,message:problem}); return}
      const correction = weightCorrection.current
      if (correction?.id === active.id && ['netWeight','grossWeight','packaging'].includes(cell.dataset.column)) {
        const review = correction.equipment.number ? capacityState(active,correction.equipment) : standaloneLimit(active)?.review
        if (review?.issue) {
          setEntryIssue({id:active.id,...review.issue})
          enterCell(active.id,review.issue.column)
          return
        }
        if (!correction.equipment.number || review && review.load > review.approved + 1e-8) {
          openEquipment(active,equipmentEdit.current)
          return
        }
        const error = applyEquipment(correction.equipment, active)
        if (error) setEntryIssue({id:active.id,column:cell.dataset.column,message:error})
        return
      }
    }
    const cells = [...row.querySelectorAll<HTMLTableCellElement>('td:has([data-invoice-row-editor])')]
    if (key !== 'Enter') cells.sort((left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left)
    const index = cells.indexOf(cell)
    const next = key === 'Enter' && isProduct(cell.dataset.column ?? '')
      ? cells.slice(index + 1).find(candidate => !isProduct(candidate.dataset.column ?? ''))
      : cells[index + (key === 'ArrowLeft' ? -1 : 1)]
    if (next?.dataset.column) {
      if (key === 'Enter' && cell.dataset.column === 'transportMode' && next.dataset.column === 'containerNumber' && active && findEquipment) {
        if (!active.transportMode) {
          setEntryIssue({id:active.id,column:'transportMode',message:fa?'روش حمل را انتخاب کنید.':'Select a transport mode.'})
          return
        }
        openEquipment(active,false)
        return
      }
      if (rosterCards && key === 'Enter' && next.dataset.column === 'transportMode' && active && !active.transportMode) {
        const prior = priorEquipment(active)
        const mode = requiredTransport(active.id) ?? (prior?.transportMode && !capacityIssue(active,prior) ? prior.transportMode : undefined)
        if (mode) update(active.id,'transportMode',String(mode))
      }
      return enterCell(editing!, next.dataset.column)
    }
    if (key === 'Enter' && shipmentContext?.orderSource && editing !== null) {
      const current = rows.find(item => item.id === editing)
      if (current) finishRow(demo, current)
      return
    }
    if (key !== 'Enter' || !demo.rows.find(row => row.id === editing)?.yarnItemId) return
    const indexInGrid = Number(row.dataset.rowIndex)
    const nextRow = Number.isInteger(indexInGrid) ? localOrder.current[indexInGrid + 1] : undefined
    if (nextRow) enterCell(nextRow.id, firstProductColumn())
    else addRow(firstProductColumn())
  }
  let blankIndex=0; const blankRows:Row[]=[]; while(rows.length+blankRows.length<10){const id='empty.'+blankIndex++;if(!rows.some(row=>row.id===id))blankRows.push({id})} const displayRows:Row[]=demo.readRecordedAmounts ? rows : [...rows,...blankRows]
  const label = (id: string) => props.columns.find(column => column.id === id)?.label ?? id
  const fa = props.language === 'fa'
  const transportLabels: Record<string,string> = fa
    ? {SEA:'دریایی', ROAD:'زمینی', RAIL:'ریلی'}
    : props.language === 'zh' ? {SEA:'海运', ROAD:'公路', RAIL:'铁路'} : {SEA:'Sea', ROAD:'Road', RAIL:'Rail'}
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
      [fa?'مبلغ کل فاکتور':'Total amount',currency?.totalUsd != null ? currency.totalUsd.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' USD':'—'],
      [fa?'جمع وزن':'Total weight',formatInvoiceNumber(rows.reduce((sum,row)=>sum+Number(row.netWeight||0),0))+' kg'],
      ...(shipmentContext ? [[fa?'جمع وزن ناخالص':'Total gross weight',formatInvoiceNumber(measuredWeight(rows,'grossWeight'))+' kg'] as [string,string]] : []),
      [fa?'جمع حجم':'Total volume',formatInvoiceNumber(totalVolume(rows).toFixed(2))+' CBM'],
    ],
  }))
  const capacityFor = (container:string) => {
    const equipment = cargoByEquipment.get(containerKey(container))?.[0]
    const saved = demo.containers?.find(item=>containerKey(item.number)===containerKey(container))
    const type = invoiceEquipmentType(equipment,saved?.type)
    return (invoiceEquipmentType(undefined,saved?.type) === type ? saved?.capacity : undefined)
      ?? (type === '20GP' ? 30 : type === '40GP' ? 60 : type === 'TRUCK' || equipment?.transportMode==='ROAD' ? 80 : 68)
  }
  const shipmentDisplay = shipmentContext && { invoice: { ...shipmentContext, rows, shipment:demo.shipment }, others:shipmentContext.others, language:props.language, capacityFor }
  const priorEquipment = (row: Row): EquipmentMatch | undefined => {
    const index = rows.findIndex(item => item.id === row.id)
    const prior = rows.slice(0, index).reverse().find(item => invoiceContainerNumber(item) && (!row.transportMode || item.transportMode===row.transportMode))
    if (!prior) return
    return equipmentForRow(prior)
  }
  const equipmentForRow = (row:Row):EquipmentMatch => ({
    number:invoiceContainerNumber(row),containerType:String(row.equipmentType || (row.transportMode==='ROAD'?'TRUCK':'40HQ')),
    transportMode:String(row.transportMode),verifiedPayloadKg:Number(row.equipmentPayload) || undefined,
  })
  const remainingFor = (product:Row, equipment:EquipmentMatch) => {
    const type = equipment.containerType || '40HQ'
    const capacity = equipment.number ? capacityFor(equipment.number)
      : type === 'TRUCK' ? 80 : type === '20GP' ? 30 : type === '40GP' ? 60 : 68
    const allocated = cargoByEquipment.get(containerKey(equipment.number)) ?? []
    const cargo = activeProduct && !Number(activeProduct.grossWeight)
      ? allocated.filter(row=>row.id!==activeProduct.id) : allocated
    return remainingInvoiceGrossKg(product,cargo,type,capacity,
      invoiceEquipmentPayload(type,equipment.verifiedPayloadKg))
  }
  const allowanceText = (remaining:number|undefined) => (fa?'بارگیری مجاز':'Load allowance')+' '+(
    remaining===undefined ? '—' : formatInvoiceNumber(remaining)+' kg')
  // Preview only. Confirmation in the equipment dialog owns the actual allocation.
  const suggestedEquipment = (product:Row):EquipmentMatch => {
    const previous = priorEquipment(product)
    if (previous && remainingFor(product,previous)!==0) return previous
    const priorRow = previous && cargoByEquipment.get(containerKey(previous.number))?.[0]
    const bill = priorRow && invoiceBillNumber(priorRow)
    const mode = product.transportMode || previous?.transportMode
    const plan = bill && shipmentDisplay && mode!=='ROAD' && shipmentRoster(bill,[...shipmentDisplay.others,shipmentDisplay.invoice])
    if (plan) for (const number of plan.containers.filter(Boolean)) {
      const recorded = cargoByEquipment.get(containerKey(number))?.[0]
      const option = recorded ? equipmentForRow(recorded) : {number,containerType:demo.containers?.find(item=>containerKey(item.number)===containerKey(number))?.type || '40HQ'}
      if ((!recorded || recorded.transportMode===mode) && !(mode==='RAIL' && option.containerType==='20GP') && remainingFor(product,option)!==0) return option
    }
    return {number:'',containerType:mode==='ROAD'?'TRUCK':'40HQ'}
  }
  const openEquipment = (row:Row, revise:boolean) => {
    weightCorrection.current=null
    equipmentEdit.current=revise
    setEntryIssue(null)
    setEquipmentRowId(row.id)
  }
  const capacityState = (row: Row, equipment: EquipmentMatch, completedOnly = false) => {
    const key = containerKey(equipment.number)
    const previous = cargoByEquipment.get(key)?.filter(item=>item.id!==row.id &&
      (!completedOnly || Boolean(invoiceBillNumber(item)))) ?? []
    const type = equipment.containerType || '40HQ'
    const capacity = type === 'TRUCK' ? 80 : type === '20GP' ? 30 : type === '40GP' ? 60 : capacityFor(equipment.number)
    if (!row.yarnItemId || !(Number(row.netWeight) > 0)) return
    const payload = invoiceEquipmentPayload(type,equipment.verifiedPayloadKg)
    const issue = invoiceEquipmentCapacityIssue(row, previous, capacity, payload, fa,type)
    const assigned = invoiceContainerNumber(row) && containerKey(invoiceContainerNumber(row))===key
    return {issue,load:invoicePlanningLoad([...previous,row],type,capacity),capacity,
      occupied:occupiedVolume(previous), incoming:Number(row.cbm || 0),
      gross:measuredWeight(previous,'grossWeight'), incomingGross:Number(row.grossWeight || 0), payload,
      baseLoad:invoicePlanningLoad(previous,type,capacity),
      approved:Math.max(1,assigned ? Number(row.equipmentOverage || 0) : 0,...previous.map(item=>Number(item.equipmentOverage || 0)))}
  }
  const capacityIssue = (row: Row, equipment: EquipmentMatch) => capacityState(row,equipment)?.issue
  const containerTypes = ['20GP','40GP','40HQ'] as const
  const fittingContainerTypes = (row:Row) => containerTypes.filter(containerType=>
    (row.transportMode!=='RAIL' || containerType!=='20GP') && !capacityIssue(row,{number:'',containerType}))
  const standaloneLimit = (row:Row) => {
    const road = row.transportMode==='ROAD'
    const equipment = {number:'',containerType:road?'TRUCK':'40HQ'}
    const review = capacityState(row,equipment)
    if (!review?.issue || !road && fittingContainerTypes(row).length) return
    return {equipment,review}
  }
  const fieldIssue = (row: Row, column: string) => {
    if (column === 'packaging' && row.yarnItemId && row.transportMode && Number(row.netWeight)>0 && !(Number(row.cbm)>0))
      return fa ? 'ضریب حجم این نوع بسته‌بندی برای این کالا ثبت نشده است.' : 'No volume coefficient is registered for this product and packaging.'
    if (column === 'packageCount' && (!Number.isInteger(Number(row.packageCount)) || Number(row.packageCount) <= 0))
      return fa ? 'تعداد بسته باید عدد صحیح و بیشتر از صفر باشد.' : 'Enter a positive whole package count.'
    if (column === 'netWeight' && (!(Number(row.netWeight) > 0) || !Number.isFinite(Number(row.netWeight))))
      return fa ? 'وزن خالص باید بیشتر از صفر باشد.' : 'Enter a positive net weight.'
    if (['packageCount','netWeight'].includes(column) && shipmentContext?.packageLimits) {
      const issue = purchasePackageWeightIssue(row,shipmentContext.packageLimits,fa)
      if (issue) return issue
    }
    if (column === 'grossWeight' && (!(Number(row.grossWeight) > Number(row.netWeight)) || !Number.isFinite(Number(row.grossWeight))))
      return fa ? 'وزن ناخالص باید از وزن خالص بیشتر باشد.' : 'Gross weight must exceed net weight.'
    if (column === 'unitPriceCNY' && rosterCards && !(Number.isFinite(Number(row.unitPriceCNY)) && Number(row.unitPriceCNY)>0))
      return fa ? 'قیمت واحد باید بیشتر از صفر باشد.' : 'Enter a positive unit price.'
    if (column === 'unitPriceCNY' && row.unitPriceCNY !== '' && (!Number.isFinite(Number(row.unitPriceCNY)) || Number(row.unitPriceCNY) < 0))
      return fa ? 'قیمت واحد معتبر نیست.' : 'Enter a valid unit price.'
  }
  const rowIssue = (row: Row): {column:string;message:string} | undefined => {
    if (!row.yarnItemId) return {column:firstProductColumn(),message:fa?'کالا را انتخاب کنید.':'Select a product.'}
    if (!row.packaging) return {column:'packaging',message:fa?'نوع بسته‌بندی را انتخاب کنید.':'Select a packaging type.'}
    if (rosterCards) for (const column of ['packageCount','netWeight','grossWeight','unitPriceCNY']) {
      const message = fieldIssue(row,column)
      if (message) return {column,message}
    }
    if (!Number.isInteger(Number(row.packageCount)) || Number(row.packageCount) < 0)
      return {column:'packageCount',message:fa?'تعداد بسته باید عدد صحیح باشد.':'Enter a whole package count.'}
    if (!(Number(row.netWeight) > 0) || !Number.isFinite(Number(row.netWeight)))
      return {column:'netWeight',message:fa?'وزن خالص باید بیشتر از صفر باشد.':'Enter a positive net weight.'}
    if (!(Number(row.grossWeight) > Number(row.netWeight)) || !Number.isFinite(Number(row.grossWeight)))
      return {column:'grossWeight',message:fa?'وزن ناخالص باید از وزن خالص بیشتر باشد.':'Gross weight must exceed net weight.'}
    if (row.unitPriceCNY !== '' && (!Number.isFinite(Number(row.unitPriceCNY)) || Number(row.unitPriceCNY) < 0))
      return {column:'unitPriceCNY',message:fa?'قیمت واحد معتبر نیست.':'Enter a valid unit price.'}
    if (shipmentContext?.orderRequired && (!row.orderReference || row.orderSupplierId !== shipmentContext.supplierId || row.orderYarnId !== row.yarnItemId))
      return {column:'orderReference',message:fa?'سفارش همین کالا و تأمین‌کننده را انتخاب کنید.':'Select an order for this product and supplier.'}
    if (rosterCards || row.transportMode || invoiceContainerNumber(row) || invoiceBillNumber(row)) {
      if (!row.transportMode) return {column:'transportMode',message:fa?'روش حمل را انتخاب کنید.':'Select a transport mode.'}
      if (!invoiceContainerNumber(row)) return {column:'containerNumber',message:fa?'شمارهٔ وسیلهٔ حمل را وارد کنید.':'Enter the equipment number.'}
      if (!invoiceBillNumber(row)) return {column:'billOfLading',message:fa?'بارنامه را تعیین کنید.':'Select a waybill.'}
      if (rosterCards) {
        const capacity = capacityState(row,{number:invoiceContainerNumber(row),containerType:String(row.equipmentType),
          verifiedPayloadKg:Number(row.equipmentPayload) || undefined},true)
        if (capacity?.issue) return capacity.issue
        if (capacity && capacity.load > capacity.approved + 1e-8)
          return {column:'containerNumber',message:fa?'اضافه‌بار را هنگام انتخاب کانتینر تأیید کنید.':'Confirm the overage when selecting the container.'}
      }
      if (!(Number(row.cbm) > 0)) return {column:'packaging',message:fa?'حجم این بسته‌بندی برای کالا مشخص نیست.':'Cargo volume is unavailable for this packaging.'}
      if (!rosterCards && Number(row.cbm) > capacityFor(invoiceContainerNumber(row)))
        return {column:'netWeight',message:fa?'حجم ردیف از ظرفیت وسیلهٔ حمل بیشتر است.':'Row volume exceeds the equipment capacity.'}
      if (row.transportMode === 'ROAD' && Number(row.grossWeight) > Number(row.equipmentPayload || 22000))
        return {column:'grossWeight',message:fa?'وزن ناخالص ردیف از ظرفیت تراک بیشتر است.':'Row gross weight exceeds the truck payload.'}
    }
    const shipmentIssue = invoiceShipmentIssue([row], shipmentContext?.others ?? [], fa)
    if (shipmentIssue) return {column:'billOfLading',message:shipmentIssue.message}
  }
  const saveReview = shipmentContext?.saveReview
  const revealSaveIssue = shipmentContext?.revealSaveIssue
  useLayoutEffect(()=>{
    if (!saveReview || !editable || !rosterCards) return
    saveReview.current=()=>rows.flatMap(row=>{
      if (!hasInvoiceCargo(row)) return []
      const issue = rowIssue(row)
      return issue ? [{id:row.id,line:Number(row.lineNumber),...issue}] : []
    })
    if (revealSaveIssue) revealSaveIssue.current = issue => {
      setEntryIssue(issue)
      enterCell(issue.id, issue.column)
    }
    return ()=>{
      saveReview.current=null
      if (revealSaveIssue) revealSaveIssue.current=null
    }
  })
  const finishRow = (current: DemoGridSettings, row: Row, afterDialog = false) => {
    const index = current.rows.findIndex(item => item.id === row.id)
    if (index < 0) return
    const marked = {...current,rows:current.rows.map(item=>item.id===row.id?{...item,rowChecked:1}:item)}
    const issue = rowIssue(row)
    if (issue) {
      setEntryIssue({id:row.id,...issue})
      onChange(marked)
      pendingCell.current = {id:row.id,column:issue.column === 'orderReference' && !orderEnabled ? firstProductColumn() : issue.column}
      setEditingId(row.id)
      return
    }
    setEntryIssue(null)
    const next = rosterCards
      ? marked.rows.find(item=>item.id!==row.id && !hasInvoiceShipmentAssignment(item))
      : current.rows[index + 1]
    const completed = invoiceBillNumber(row)
      ? {...marked,rows:(rosterCards ? orderedPurchaseShipmentItems : orderedInvoiceItems)(marked.rows)}
      : marked
    if (!next) return addRow(firstProductColumn(), completed, afterDialog)
    onChange(completed)
    requestAnimationFrame(()=>enterCell(next.id, firstProductColumn()))
  }
  const completedBills = completedInvoiceBills(rows, demo.shipment?.rosters ?? [])
  const fullContainer = (row: Row) => {
    const number = invoiceContainerNumber(row)
    return occupiedVolume(cargoByEquipment.get(containerKey(number)) ?? []) >= capacityFor(number) - 0.000001
  }
  const applyRoster = (plan: BillRoster) => {
    if (!billRow || !editable) return
    const rosters = demo.shipment?.rosters ?? []
    const shipment = plan.number ? { ...demo.shipment, rosters: [...rosters.filter(item => shipmentKey(item.number) !== shipmentKey(plan.number)), plan] } : demo.shipment
    const updated = billRow.transportMode==='ROAD' ? demo.rows.map(row=>
      row.transportMode==='ROAD' && containerKey(invoiceContainerNumber(row))===containerKey(invoiceContainerNumber(billRow))
        ? {...row,billOfLading:plan.number} : row) : updateInvoiceItem(demo.rows,billRow.id,'billOfLading',plan.number)
    const current = {...demo, shipment, rows:updated}
    setBillRow(null)
    const submitted = rows.find(row=>row.id === billRow.id)
    if (plan.number && submitted && inlineEntry && (shipmentContext?.orderSource || rosterCards)) {
      const cell = findCell(billRow.id,'billOfLading')
      const following = cell && [...((cell.parentElement as HTMLTableRowElement | null)?.cells ?? [])].slice(cell.cellIndex + 1)
        .find(candidate=>candidate.querySelector('[data-invoice-row-editor]'))
      if (following?.dataset.column) {
        onChange(current)
        pendingCell.current = {id:billRow.id,column:following.dataset.column}
        return
      }
      finishRow(current, {...submitted,billOfLading:plan.number},true)
      return
    }
    onChange(current)
    requestAnimationFrame(() => focusCell(billRow.id, 'billOfLading'))
  }
  const applyEquipment = (match: EquipmentMatch, target = equipmentRow, shownLoad?:number) => {
    if (!target || !editable) return
    const siblings = demo.rows.filter(row => row.id !== target.id)
    const existing = siblings.find(row => containerKey(invoiceContainerNumber(row)) === containerKey(match.number))
    const plan = match.roster ?? demo.shipment?.rosters?.find(roster => roster.containers.some(number => containerKey(number) === containerKey(match.number)))
    const road = target.transportMode === 'ROAD'
    const required = requiredTransport(target.id)
    if (required && target.transportMode!==required)
      return fa?'هر فاکتور فقط یک روش حمل دارد.':'Each invoice uses one transport mode.'
    if (rosterCards && road && siblings.some(row=>row.transportMode==='ROAD' && invoiceContainerNumber(row) &&
        containerKey(invoiceContainerNumber(row))!==containerKey(match.number)))
      return fa?'برای تراک دیگر فاکتور جداگانه ثبت کنید.':'Create a separate invoice for the other truck.'
    if (target.transportMode==='RAIL' && match.containerType==='20GP')
      return fa?'برای حمل ریلی فقط کانتینر ۴۰ فوت یا ۴۰ فوت های‌کیوب مجاز است.':'Rail accepts only 40GP and 40HQ containers.'
    if (rosterCards && road && plan?.containers.some(number => containerKey(number) !== containerKey(match.number)))
      return fa ? 'برای هر بارنامهٔ زمینی فقط یک شماره تراک مجاز است.' : 'Only one truck number is allowed per road waybill.'
    const bill = plan?.number || (existing && invoiceBillNumber(existing)) || ''
    if (bill && siblings.some(row=>shipmentKey(invoiceBillNumber(row))===shipmentKey(bill) && (row.transportMode==='ROAD')!==road))
      return fa?'این شمارهٔ بارنامه قبلاً برای روش حمل دیگری استفاده شده است.':'This bill number is already used by another transport method.'
    if (bill && !road && siblings.some(row=>row.transportMode!=='ROAD' && invoiceBillNumber(row) && shipmentKey(invoiceBillNumber(row))!==shipmentKey(bill)))
      return fa?'برای حمل دریایی و ریلی فاکتور فقط یک بارنامه مجاز است.':'Only one sea or rail bill is allowed per invoice.'
    if (existing?.equipmentType && existing.equipmentType !== match.containerType && !(existing.equipmentType === '40HC' && match.containerType === '40HQ'))
      return fa ? 'نوع این وسیله در ردیف دیگری تعیین شده است.' : 'Another row already specifies this equipment type.'
    const rosters = demo.shipment?.rosters ?? []
    const shipment = plan ? {...demo.shipment, rosters: [...rosters.filter(item => shipmentKey(item.number) !== shipmentKey(plan.number)), plan]} : demo.shipment
    const rowBill = containerKey(invoiceContainerNumber(target))===containerKey(match.number) ? invoiceBillNumber(target) : ''
    const billOfLading = road ? rowBill || (rosterCards && existing?.transportMode==='ROAD' ? invoiceBillNumber(existing) : '') : bill || rowBill
    const derived = rows.find(row=>row.id === target.id) ?? target
    const capacity = rosterCards ? capacityState(derived,match) : undefined
    if (capacity?.issue) return capacity.issue.message
    if (capacity && capacity.load > Math.max(capacity.approved,shownLoad ?? 0) + 1e-8 && !confirmInvoicePlanningOverage(capacity.load,fa))
      return fa?'بارگیری تأیید نشد.':'Loading was not confirmed.'
    const allocation = {containerNumber:match.number,equipmentType:match.containerType ?? '',equipmentPayload:match.verifiedPayloadKg ?? '',
      equipmentOverage:capacity && capacity.load > 1+1e-8 ? capacity.load : '',billOfLading}
    const current = {...demo, shipment, rows:demo.rows.map(row => row.id === target.id ? {...row,...allocation} : row)}
    weightCorrection.current = null
    setEquipmentRowId(null)
    if (rosterCards && inlineEntry && !billOfLading) {
      onChange(current)
      setSelectedId(target.id)
      setEditingId(target.id)
      setBillRow({...target,...allocation})
      return
    }
    if (equipmentEdit.current) {
      onChange(billOfLading ? {...current,rows:(rosterCards ? orderedPurchaseShipmentItems : orderedInvoiceItems)(current.rows)} : current)
      if (!billOfLading) requestAnimationFrame(()=>enterCell(target.id,'billOfLading'))
      else if (target.id===editing) requestAnimationFrame(()=>focusCell(target.id,'containerNumber'))
      return
    }
    if (rosterCards && inlineEntry && billOfLading && target.yarnItemId) {
      finishRow(current,{...derived,...allocation},true)
      return
    }
    onChange(current)
    requestAnimationFrame(() => { const cell = findCell(target.id, 'containerNumber'); if (cell) navigateCell(cell, 'Enter') })
  }
  const preview = !invoiceLoading && invoiceContainerLoad(rows,previewNumber,invoiceContainerIndicatorDefaults,capacityFor(previewNumber),true)
  const targetCargo = equipmentRow && (rows.find(row=>row.id===equipmentRow.id) ?? equipmentRow)
  const oversize = rosterCards && targetCargo ? standaloneLimit(targetCargo) : undefined
  const truckReview = oversize && targetCargo && targetCargo.transportMode!=='ROAD' && capacityState(targetCargo,{number:'',containerType:'TRUCK'})
  const eligibleTypes = rosterCards && targetCargo ? fittingContainerTypes(targetCargo) : undefined
  const candidates = (() => {
    if (!rosterCards || !targetCargo || !shipmentDisplay || oversize) return []
    const sameTransport = (row:Row) => row.transportMode===targetCargo.transportMode
    const relatedRows = rows.filter(row => row.id !== targetCargo.id && sameTransport(row) && invoiceContainerNumber(row))
    const targetIndex = rows.findIndex(row=>row.id===targetCargo.id)
    const prior = rows.slice(0,targetIndex).reverse().find(row=>sameTransport(row) && invoiceBillNumber(row))
    const currentBill = invoiceBillNumber(targetCargo) || (prior && invoiceBillNumber(prior)) || relatedRows.map(invoiceBillNumber).find(Boolean)
    const roster = currentBill && shipmentRoster(currentBill,[...shipmentDisplay.others,shipmentDisplay.invoice])
    const localRows = new Map(relatedRows.map(row=>[containerKey(invoiceContainerNumber(row)),row]))
    const numbers = roster && targetCargo.transportMode!=='ROAD' ? roster.containers : [...localRows.values()].map(invoiceContainerNumber)
    return numbers.flatMap((number,index) => {
      if (!number) return []
      const key = containerKey(number)
      const local = localRows.get(key) ?? (containerKey(invoiceContainerNumber(targetCargo))===key ? targetCargo : undefined)
      const recorded = local ?? cargoByEquipment.get(key)?.[0]
      const equipment = recorded ? equipmentForRow(recorded) : {
        number,containerType:demo.containers?.find(item=>containerKey(item.number)===key)?.type || '40HQ',
        transportMode:String(targetCargo.transportMode),
      }
      if (equipment.containerType!=='TRUCK' && eligibleTypes &&
        !eligibleTypes.some(type=>type===(equipment.containerType==='40HC'?'40HQ':equipment.containerType))) return []
      const review = capacityState(targetCargo,equipment)
      if (!review) return []
      const full = review.baseLoad >= 1-1e-8 || review.gross >= review.payload
      const unavailable = full
        ? (fa?'کانتینر پر است.':'Container is full.')
        : recorded && (recorded.transportMode!==targetCargo.transportMode ||
            (currentBill && invoiceBillNumber(recorded) && shipmentKey(invoiceBillNumber(recorded))!==shipmentKey(currentBill)))
          ? (fa?'این کانتینر برای این ردیف قابل انتخاب نیست.':'This container is unavailable for this row.')
          : undefined
      return [{equipment:{...equipment,roster:roster || undefined},review,unavailable,full,
        index:index+1,verify:!recorded}]
    })
  })()
  const swapTargets = targetCargo && equipmentEdit.current && invoiceContainerNumber(targetCargo) && targetCargo.transportMode!=='ROAD'
    ? [...new Set(rows.filter(row=>row.transportMode===targetCargo.transportMode &&
      shipmentKey(invoiceBillNumber(row))===shipmentKey(invoiceBillNumber(targetCargo))).map(invoiceContainerNumber))]
      .filter(number=>number && containerKey(number)!==containerKey(invoiceContainerNumber(targetCargo)))
    : []
  const swapCargo = (destination:string, approved=false) => {
    if (!targetCargo || !swapTargets.includes(destination)) return {}
    const source = invoiceContainerNumber(targetCargo)
    const left = containerKey(source), right = containerKey(destination)
    const group = (key:string)=>rows.filter(row=>containerKey(invoiceContainerNumber(row))===key)
    const first = group(left), second = group(right)
    if (!first.length || !second.length) return {}
    const leftEquipment = equipmentForRow(first[0]), rightEquipment = equipmentForRow(second[0])
    const check = (incoming:Row[],outgoing:Row[],equipment:EquipmentMatch,key:string)=>{
      const outside = (cargoByEquipment.get(key) ?? []).filter(row=>!outgoing.some(item=>item.id===row.id))
      const type = equipment.containerType ?? '40HQ'
      const capacity=capacityFor(equipment.number)
      const issue=invoiceEquipmentCapacityIssue(incoming[0],[...incoming.slice(1),...outside],capacity,invoiceEquipmentPayload(type,equipment.verifiedPayloadKg),fa,type)
      const combined=[...incoming,...outside]
      return {issue,load:invoicePlanningLoad(combined,type,capacity),
        total:{number:equipment.number,volume:occupiedVolume(combined),gross:measuredWeight(combined,'grossWeight')}}
    }
    const a=check(second,first,leftEquipment,left), b=check(first,second,rightEquipment,right)
    const issue=a.issue ?? b.issue
    const totals=[a.total,b.total]
    if (issue) return {message:issue.message,totals}
    const overage=Math.max(a.load,b.load)>1+1e-8
    if (!approved) return {overage,totals}
    onChange({...demo,rows:demo.rows.map(row=>{
      const key=containerKey(invoiceContainerNumber(row))
      if (key!==left && key!==right) return row
      const [equipment,load]=key===left ? [rightEquipment,b.load] : [leftEquipment,a.load]
      return {...row,containerNumber:equipment.number,equipmentType:equipment.containerType ?? '',
        equipmentPayload:equipment.verifiedPayloadKg ?? '',equipmentOverage:load>1+1e-8?load:''}
    })})
    setEquipmentRowId(null)
    return {}
  }
  const savedRowHeight = typeof table.settings?.rowHeight==='number' ? table.settings.rowHeight : undefined
  const configuredRowHeight = demo.operational && table.id==='demo.items' ? (savedRowHeight ?? 33) * 1.15 : savedRowHeight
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
      title={id === 'reference' && quote ? [quote.source, quote.date].filter(Boolean).join(' · ') : undefined}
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
    reference:String(referenceRate ?? (quoteState?.failed ? (fa ? 'نرخ در دسترس نیست' : 'Rate unavailable') : '—')),
    effective:currency?.effectiveRate?.toFixed(2) ?? (quote && vat == null ? (fa ? 'درصد مالیات ثبت نشده' : 'Tax terms missing') : '—'),
    'total-cny':total.toLocaleString('en'),
    'total-usd':currency?.totalUsd?.toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:2}) ?? '—',
    goods:total.toLocaleString('en')+' CNY',
    weight:rows.reduce((sum,row)=>sum+Number(row.netWeight||0),0).toLocaleString('en')+' kg',
    volume:totalVolume(rows).toFixed(2)+' CBM',
  }
  const summaryClass: Partial<Record<InvoiceSummaryCardId, string>> = {effective:'invoice-effective','total-usd':'invoice-final-usd'}
  const tooltipTarget = !documentContainer && !invoiceLoading?.openNumber && pointerContainer?.anchor?.isConnected
    ? pointerContainer.anchor : null
  const tooltipBounds = (tooltipTarget?.closest('.invoice-bill-containers') ?? tooltipTarget)?.getBoundingClientRect()
  const tooltipColumn = tooltipTarget?.closest('td')?.getBoundingClientRect()
  return <div className="laboratory-entry-invoice" data-invoice-fill-rows={demo.invoiceSummary||undefined} style={configuredRowHeight === undefined ? undefined : {'--invoice-row-height':configuredRowHeight+'px'} as CSSProperties}>
    {tooltipBounds && pointerContainer && createPortal(<div role="tooltip" className="invoice-container-hover-info" dir={fa ? 'rtl' : 'ltr'}
      style={{left:Math.max(8,Math.min(tooltipColumn?.left ?? tooltipBounds.left,window.innerWidth - 368)),
        ...(tooltipBounds.bottom + 150 < window.innerHeight ? {top:tooltipBounds.bottom + 5} : {bottom:window.innerHeight - tooltipBounds.top + 5})}}>
      <strong><bdi>{pointerContainer.number}</bdi></strong>
      {pointerContainer.details && <span>{pointerContainer.details.split('\n').slice(1).map((line,index) =>
        <bdi key={index} dir="auto">{line}</bdi>)}</span>}
    </div>,document.body)}
    {editable && !inlineEntry && <div className="invoice-row-actions">
      <button type="button" onClick={()=>addRow()}>{fa ? 'افزودن ردیف' : 'Add row'}</button>
      {editing !== null && <button type="button" onClick={() => setEditingId(null)}>{fa ? 'پایان اصلاح ردیف' : 'Finish row edit'}</button>}
      {demo.invoiceSummary && !demo.operational && <label>{invoiceSummaryAction(table,'reference').label[props.language]} <input data-invoice-reference-rate-editor type="number" min="0.01" step="0.01" value={demo.referenceRate ?? 6.67} onChange={event=>onChange({...demo,referenceRate:Number(event.target.value)})} /></label>}
    </div>}
    {billRow && shipmentDisplay && editable && <BillRosterEditor initialNumber={invoiceBillNumber(billRow)} container={invoiceContainerNumber(billRow)}
      invoices={[...shipmentDisplay.others,shipmentDisplay.invoice]} language={props.language} onSave={applyRoster}
      onClose={()=>{setBillRow(null);requestAnimationFrame(()=>focusCell(billRow.id,'billOfLading'))}}
      truck={Boolean(shipmentContext?.validateShipmentRoster) && billRow.transportMode === 'ROAD'}
      validate={shipmentContext?.validateShipmentRoster}
      completeRequired={Boolean(findEquipment)} lockedBill={findEquipment && billRow.transportMode!=='ROAD'
        ? demo.rows.find(row=>row.id!==billRow.id && row.transportMode!=='ROAD' && invoiceBillNumber(row))?.billOfLading?.toString() : undefined}/>}
    {equipmentRow && findEquipment && editable && <InvoiceEquipmentEditor number={invoiceContainerNumber(equipmentRow)} type={String(equipmentRow.equipmentType ?? '')}
      mode={String(equipmentRow.transportMode ?? '')} language={props.language} find={findEquipment}
      onSave={(match,shownLoad)=>applyEquipment(match,equipmentRow,shownLoad)} candidates={candidates}
      swapTargets={swapTargets} onSwap={swapCargo}
      preview={rosterCards && targetCargo ? equipment=>capacityState(targetCargo,equipment) : undefined}
      oversize={oversize}
      fittingTypes={targetCargo?.yarnItemId && Number(targetCargo.netWeight)>0 ? eligibleTypes : undefined}
      onUseTruck={truckReview && !truckReview.issue && !requiredTransport(equipmentRow.id) ? ()=>{
        changeTransport(equipmentRow.id,'ROAD')
        setEquipmentRowId(null)
        requestAnimationFrame(()=>setEquipmentRowId(equipmentRow.id))
      } : undefined}
      onCorrectWeight={candidate=>{
        if (!candidate.review.issue) return
        weightCorrection.current = {id:equipmentRow.id,equipment:candidate.equipment}
        setEquipmentRowId(null)
        setEntryIssue({id:equipmentRow.id,...candidate.review.issue})
        pendingCell.current = {id:equipmentRow.id,column:candidate.review.issue.column}
      }}
      onClose={()=>{setEquipmentRowId(null);requestAnimationFrame(()=>focusCell(equipmentRow.id,'containerNumber'))}}/>}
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
    <div ref={scrollHost} className="laboratory-entry-rows" data-invoice-inline-entry={inlineEntry || undefined} style={demo.invoiceSummary?undefined:{maxHeight:340,overflow:'auto'}}
      onClick={event => {
        if (!inlineEntry || event.ctrlKey || event.shiftKey || event.metaKey) return
        const target = event.target as HTMLElement
        const cell = target.closest<HTMLTableCellElement>('tbody td[data-column]')
        const column = cell?.dataset.column
        if (!column || !isEditableColumn(column) || target.closest('input,button,select,textarea,[role="dialog"]')) return
        const id = cell?.parentElement?.dataset.recordId
        const record = demo.rows.find(row => String(row.id) === id)
        if (record) enterCell(record.id, column)
        else if (!id) addRow(firstProductColumn())
      }}
      onKeyDown={event => {
        if (event.key==='Delete'&&!editable) event.stopPropagation()
        if (!inlineEntry || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
        const target = event.target as HTMLElement
        const cell = target.closest<HTMLTableCellElement>('tbody td[data-column]')
        if (!cell?.dataset.column || !target.closest('[data-invoice-row-editor]')) return
        const key = event.key
        if (key === 'Enter') {
          if ((target instanceof HTMLButtonElement && cell.dataset.column === 'billOfLading' &&
            !demo.rows.find(row => row.id === editing)?.billOfLading) || (isProduct(cell.dataset.column) &&
            !demo.rows.find(row => row.id === editing)?.yarnItemId)) return
          if (target instanceof HTMLSelectElement && !target.value && target.options.length > 1) {
            try { target.showPicker(); event.preventDefault(); event.stopPropagation(); return } catch { /* Continue if unavailable. */ }
          }
          if (!rosterCards && target instanceof HTMLInputElement && !target.reportValidity()) { event.preventDefault(); return }
        } else if ((key !== 'ArrowLeft' && key !== 'ArrowRight') || !allowsFieldArrow(target, key)) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat || key !== 'Enter') navigateCell(cell, key)
      }}>
      <BaseFormGridBoundary {...props} windowLargeLocalRows={!editable || Boolean(demo.invoiceSummary && shipmentContext && !props.designerMode)}
        retainedLocalRowId={editing === null ? undefined : String(editing)} localOrderRef={localOrder} fillLocalBlankRows={demo.invoiceSummary} title={table.title?.[props.language]} toolbarSettings={table.settings?.toolbar as BaseFormGridBoundaryProps<Row>["toolbarSettings"]}
        configuredRowHeight={configuredRowHeight} showClearFilters={demo.invoiceSummary}
        onPrintDocument={printInvoice}
        groupEnds={demo.invoiceSummary ? visible => rosterCards || !demo.operational ? invoiceContainerGroupEnds(visible)
          : new Set([...invoiceContainerGroupEnds(visible)].filter(index => fullContainer(visible[index]))) : undefined}
        groupEndBeforeColumn={rosterCards ? 'billOfLading' : undefined}
        billGroupEnds={shipmentContext ? visible => rosterCards || !demo.operational ? invoiceBillGroupEnds(visible)
          : new Set([...invoiceBillGroupEnds(visible)].filter(index => completedBills.has(shipmentKey(invoiceBillNumber(visible[index]))))) : undefined}
        entryMode={sampleEntry} columns={sampleEntry ? props.columns.map(column => ({ ...column, filterable: false })) : props.columns}
        rows={sampleGrid||demo.invoiceSummary?rows:displayRows} readOnly={Boolean(!editable && props.designerMode)} designerMode={!editable && props.designerMode} remoteQuery={remoteItemQuery} remoteQueryOnInteraction remoteQueryScope={savedId}
        selectedRowId={realRow(selectedId) ? String(selectedId) : null}
        onRowSelectionChange={row => setSelectedId(row && realRow(row.id) ? row.id : null)}
        onRowDoubleClick={editable ? editRow : undefined} localCellSpans={demo.invoiceSummary ? computeSpans : undefined}
        localGroupOrder={demo.invoiceSummary ? groupRows : undefined}
        onBulkDelete={editable ? async selected => removeRows(new Set(selected.map(row => row.id))) : undefined}
        rowActions={editable ? row => realRow(row.id) ? [
          {id:'edit',label:editLabel,run:() => editRow(row)},
          {id:'delete',label:fa ? 'حذف ردیف' : 'Delete row',run:() => removeRows(new Set([row.id]))}
        ] : [] : undefined}
        renderCell={(row, id) => {
        if (id === 'lineNumber' && editable && (rosterCards ? hasInvoiceCargo(row) : row.rowChecked && shipmentContext?.orderSource)) {
          const issue = rowIssue(row)
          return <span className="invoice-entry-row-status" data-row-state={issue?'invalid':'valid'} title={issue?.message ?? (fa?'ردیف معتبر است':'Valid row')}
            aria-label={issue?.message ?? (fa?'ردیف معتبر است':'Valid row')}>{row.lineNumber}</span>
        }
        if (id === 'orderReference' && shipmentContext?.orderSource) {
          if (!orderEnabled || !row.yarnItemId || row.id !== editing || !productLookup)
            return displayInvoiceCell(row,id)
          return <InvoiceOrderLookup Control={productLookup.Control} sourceFor={shipmentContext.orderSource}
            language={props.language} label={label(id)} yarnId={String(row.yarnItemId)} supplierId={String(orderEnabled)}
            number={row.orderSupplierId === shipmentContext.supplierId && row.orderYarnId === row.yarnItemId ? String(row.orderReference ?? '') : ''}
            onChoose={number=>onChange({...demo,rows:demo.rows.map(item=>item.id===row.id?{...item,orderReference:number,
              orderSupplierId:String(orderEnabled),orderYarnId:row.yarnItemId}:item)})}
            onSelected={()=>{const cell=findCell(row.id,id);if(cell)navigateCell(cell,'Enter')}}/>
        }
        if (productLookup && isProduct(id)) {
          if (!inlineEntry || row.id !== editing) return displayInvoiceCell(row,id)
          if (id === 'yarnColorCode' && productLookup.colorSource && !colorLookup) return displayInvoiceCell(row,id)
          const source = id === 'yarnColorCode' && colorLookup ? colorLookup : id === 'yarnCode' ? productLookup.codeSource ?? productLookup.source : productLookup.source
          const lookupId = String(row.yarnLookupId ?? row.yarnItemId ?? '')
          const displayItem = lookupId && row.yarnCode && row.yarn ? {id:lookupId,code:String(row.yarnCode),name:String(row.yarn),colorCode:String(row.yarnColorCode ?? '')} : undefined
          return <div data-invoice-row-editor={id}>
            <productLookup.Control displayItem={displayItem} field={id} label={label(id)} language={props.language} sourceOverride={source} fitResults
              minListWidth={id==='yarnColorCode' ? 360 : undefined} entryFocus={Boolean(shipmentContext?.orderSource)}
              onSelected={item => {
                if (id !== 'yarnColorCode' && productLookup.colorSource && !item.colorCode && findCell(row.id,'yarnColorCode')) {
                  enterCell(row.id,'yarnColorCode')
                  return
                }
                const cell = findCell(row.id,id)
                if (cell) navigateCell(cell,'Enter')
              }}
              settings={{ sourceId: source.id, selectedDisplay: id === 'yarnCode' ? 'code' : id==='yarnColorCode' ? 'colorCode' : 'name' }}
              required={Boolean(findEquipment)}
              value={lookupId} onChange={()=>{}} onChoose={item => {
                const yarnItemId = item?.recordId ?? item?.id ?? ''
                onChange({...demo,rows:demo.rows.map(line=>line.id===row.id
                  ? {...line,yarnItemId,yarnCode:item?.code ?? '',yarn:item?.name ?? '',
                    ...(shipmentContext?.packagingDefaults && String(line.yarnItemId ?? '') !== yarnItemId
                      ? {packaging:'',packagingDefaultPending:yarnItemId?1:0} : {}),
                    ...(String(line.yarnItemId)!==String(item?.recordId??item?.id??'') && suggestPrice ? {manualUnitPrice:0,unitPriceCNY:''} : {}),
                    ...(productLookup.colorVariants&&{yarnLookupId:item?invoiceYarnLookupId(item.recordId??item.id,item.colorCode):'',
                      yarnColorCode:item?.colorCode??'',yarnColorId:item?.colorId??''})} : line)})
              }}/>
          </div>
        }
        if (demo.transportModes && id === 'transportMode') {
          const value = String(row.transportMode ?? '')
          const required = requiredTransport(row.id)
          return row.id === editing
            ? <select aria-label={fa?'روش حمل':props.language==='zh'?'运输方式':'Transport mode'} data-invoice-row-editor={id}
                aria-invalid={entryIssue?.id===row.id && entryIssue.column===id || undefined}
                aria-errormessage={entryIssue?.id===row.id && entryIssue.column===id ? 'invoice-entry-alert' : undefined}
                value={value} onClick={event=>event.stopPropagation()} onChange={event=>update(row.id,id,event.target.value)}>
                <option value="" disabled={Boolean(required)}/>{Object.entries(transportLabels).filter(([code])=>!required || code===required || code===value).map(([code, name])=><option key={code} value={code} disabled={Boolean(required && code!==required)}>{name}</option>)}
              </select>
            : transportLabels[value] ?? null
        }
        if (shipmentDisplay && id === 'billOfLading') {
          const bill = invoiceBillNumber(row)
          const billControl = row.id === editing ? <button type="button" data-invoice-row-editor={id} data-enter-control className="invoice-bill-edit"
            aria-haspopup="dialog" aria-label={label(id)} onClick={event=>{event.stopPropagation();setBillRow(row)}}
            onKeyDown={event=>{
              if (!shipmentContext?.validateShipmentRoster || event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.stopPropagation()
              if (!event.repeat) setBillRow(row)
            }}>{bill || (rosterCards && !invoiceContainerNumber(row) ? '' : fa ? 'تعیین بارنامه…' : 'Set bill of lading…')}</button> : undefined
          return bill && (!billControl || shipmentContext?.orderSource) ? <BillRosterDisplay {...shipmentDisplay} bill={bill} billControl={billControl} onSelect={setDocumentContainer} strict={Boolean(findEquipment)} rosterCards={rosterCards}
            linkedContainer={linkedContainer} onContainerPointer={markContainerPointer} onContainerFocus={setFocusedContainer}
            truck={Boolean(shipmentContext?.validateShipmentRoster) && row.transportMode === 'ROAD'}
            documents={shipmentContext?.billDocuments}
            onDraftDocuments={editable && shipmentContext?.id==='draft' && shipmentContext.billDocuments?.(bill).editable ? value=>
              onChange({...demo,shipment:{...demo.shipment,billAttachments:{...demo.shipment?.billAttachments,[shipmentKey(bill)]:value}}}) : undefined}/> : billControl ?? null
        }
        let editor = demo.editors[id] ?? (id === 'billOfLading' ? {type:'text' as const} : id === 'grossWeight' && shipmentDisplay ? {type:'number' as const} : undefined)
        if (invoiceLoading && id==='cbm') editor={...editor,type:'number'}
        if (invoiceLoading && id==='packaging') editor={...editor,type:'select',options:[...new Set([...(editor?.options??[]),'کارتن','گونی','پالت'])]}
        const container = id === 'containerNumber' ? invoiceContainerNumber(row) : ''
        if (container && Boolean(findEquipment) || (!sampleEntry && row.id !== editing) || !editor || editor.readOnly) {
          if (!container) return displayInvoiceCell(row,id)
          const aggregateRows = shipmentDisplay ? cargoByEquipment.get(containerKey(container)) : undefined
          const used = aggregateRows ? occupiedVolume(aggregateRows) : volumeFor(container), capacity = capacityFor(container)
          const cargoRows = aggregateRows ?? cargoByEquipment.get(containerKey(container))
          const grossKg = cargoRows?.length && cargoRows.every(item => Number(item.grossWeight)>0)
            ? formatInvoiceNumber(measuredWeight(cargoRows,'grossWeight')) : '—'
          const grossTitle = (fa?'وزن ناخالص':'Gross weight')+' '+grossKg+' kg'
          const volumeTitle = used.toFixed(2)+' / '+capacity+' CBM'
          const percent = capacity>0?Math.round(100*used/capacity):0
          const allowance = rosterCards ? allowanceText(remainingFor(activeProduct?.yarnItemId && activeProduct.packaging ? activeProduct : row,equipmentForRow(row))) : undefined
          const type = demo.transportModes ? invoiceEquipmentType(row,
            demo.containers?.find(item=>containerKey(item.number)===containerKey(container))?.type) : undefined
          const numberAndType = [container, type === 'TRUCK' ? invoiceEquipmentName(type, props.language) : type].filter(Boolean).join(' · ')
          const itemVolumes = findEquipment && aggregateRows ? aggregateRows.map(item => [
            item.yarn, item.cbmPerTon ? formatInvoiceNumber(item.cbmPerTon) + ' CBM/t' : '',
            item.cbm !== '' && item.cbm !== undefined ? formatInvoiceNumber(item.cbm) + ' CBM' : '',
          ].filter(Boolean).join(' · ')).filter(Boolean) : []
          return <div className="invoice-container-cell" data-compact-documents={Boolean(findEquipment) || undefined}>
            <button type="button" className="invoice-container-gauge" data-invoice-container={container}
              data-invoice-row-editor={editable && row.id===editing ? id : undefined}
              data-linked-container={containerKey(container) === linkedContainer || undefined}
              data-invoice-truck-preview-trigger={invoiceLoading?.truckPreview && (row.transportMode==='ROAD'||(!row.transportMode&&
                (row.equipmentType==='TRUCK'||demo.containers?.some(item=>containerKey(item.number)===containerKey(container)&&item.type==='TRUCK'))))||undefined}
              aria-haspopup="dialog" aria-expanded={(invoiceLoading?.openNumber??previewNumber) === container} dir="ltr"
              title={[...(findEquipment || type ? [numberAndType] : []),allowance,grossTitle,volumeTitle,...itemVolumes].filter(Boolean).join('\n') || undefined}
              onPointerEnter={()=>{onContainerHover?.(row);markContainerPointer(container)}} onPointerLeave={()=>markContainerPointer('')}
              onFocus={()=>{onContainerHover?.(row);if(rosterCards)setFocusedContainer(container)}} onBlur={rosterCards ? ()=>setFocusedContainer('') : undefined}
              onKeyDown={editable && findEquipment ? event=>{
                if (event.key!=='Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                if (!event.repeat) openEquipment(row,true)
              }:undefined}
              onClick={event => {event.stopPropagation();if(editable && findEquipment){openEquipment(row,true);return} onContainerHover?.(row);if(invoiceLoading)invoiceLoading.onOpen(container);else setPreviewNumber(container)}}>
              <span aria-hidden="true" style={{width:Math.min(100,percent)+'%'}}/>
              <bdi data-invoice-equipment-number={type}>{numberAndType}</bdi><small dir="auto">{allowance ?? grossKg+' kg'} · {percent}%</small>
            </button>
            {shipmentDisplay && <button type="button" className="invoice-container-documents-trigger" aria-haspopup="dialog" title={fa?'مدارک و وزن کانتینر':'Container documents and weight'} onClick={event=>{event.stopPropagation();setDocumentContainer(container)}}>{findEquipment
              ? <InvoicePaperclip/> : fa?'مدارک':'Documents'}</button>}
          </div>
        }
        const editorLabel = demo.transportModes && id === 'containerNumber'
          ? (row.transportMode === 'ROAD' ? (fa?'شماره تراک':'Truck number') : (fa?'شماره کانتینر':'Container number'))
          : label(id)
        if (findEquipment && id === 'containerNumber') {
          const suggestion = rosterCards && row.yarnItemId && row.packaging ? suggestedEquipment(row) : undefined
          return <button type="button" className="invoice-bill-edit" data-invoice-row-editor={id} data-enter-control
          aria-haspopup="dialog" aria-label={editorLabel} onClick={event=>{event.stopPropagation();openEquipment(row,false)}}
          onKeyDown={event=>{
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) openEquipment(row,false)
          }}>
          {suggestion ? <><bdi>{suggestion.number || suggestion.containerType}</bdi><br/><small data-loading-allowance>{allowanceText(remainingFor(row,suggestion))}</small></> : container || (rosterCards && !row.transportMode ? '' : editorLabel)}</button>
        }
        const problem = entryIssue?.id === row.id && entryIssue.column === id ? entryIssue.message : undefined
        const common = { 'aria-label': `${editorLabel} ${row.lineNumber}`, 'aria-invalid':Boolean(problem) || undefined,
          'aria-errormessage':problem ? 'invoice-entry-alert' : undefined,
          value: row[id] ?? '', style: { width: '100%', minWidth: 0 }, onClick: (event: React.MouseEvent) => event.stopPropagation(), onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => update(row.id, id, event.target.value) }
        if (editor.type === 'number') {
          const NumberEditor = rosterCards ? InvoiceNumberEditor : GroupedNumberInput
          return <NumberEditor key={row.id+':'+id} {...common} data-invoice-row-editor={id}
            {...(rosterCards && ['packageCount','netWeight','grossWeight'].includes(id) ? {advanceNumber:(raw:string,accepted:()=>void,destination?:HTMLInputElement)=>{
              if(weightCorrection.current || entryIssue || editing!==row.id)return false
              const cell=findCell(row.id,id)
              const next=destination??cell?.nextElementSibling?.querySelector<HTMLInputElement>('input[data-grouped-number]')
              if(!next||!numericSequence(next))return false
              const values={...numericPatch.current?.values,[id]:raw}
              if(fieldIssue({...row,...values},id))return false
              accepted()
              const changed=String(row[id]??'')!==raw || numericPatch.current
              if(changed) numericPatch.current={id:row.id,values}
              if(!destination){next.focus({preventScroll:true});next.select()}
              window.clearTimeout(numericTimer.current)
              if(changed) numericTimer.current=window.setTimeout(()=>publishRef.current(),300)
              return true
            }} : {})}
            inputMode={id==='packageCount'?'numeric':'decimal'} min={0} step={id==='packageCount'?1:'any'}
            onFocus={id==='unitPriceCNY' ? event=>event.currentTarget.select() : undefined}
            required={id==='grossWeight'||undefined} onValueChange={value=>update(row.id,id,value)} />
        }
        const options = id === 'packaging' && shipmentContext?.packagingDefaults && row.packaging
          ? [...new Set([...(editor.options ?? []),String(row.packaging)])] : editor.options
        return editor.type === 'select' ? <select {...common} data-invoice-row-editor={id}><option value=""/>{options?.map(value => <option key={value}>{value}</option>)}</select> : <input {...common} type="text" onFocus={inlineEntry ? event=>event.currentTarget.select() : undefined} placeholder={demo.transportModes && id==='containerNumber' ? editorLabel : undefined} onBlur={id==='containerNumber'?event=>linkSharedContainer(row,event.currentTarget.value):undefined} list={id==='containerNumber'&&shipmentContext&&row.transportMode!=='ROAD'?'invoice-shipment-container-options':undefined} data-invoice-row-editor={id}/>
      }}/>
    </div>
    {editable && <div className="invoice-row-actions">
      <button type="button" disabled={!realRow(selectedId)} onClick={() => {if(selectedId!==null)removeRows(new Set([selectedId]))}}>{deleteLabel}</button>
    </div>}
    {editable && entryIssue && issueAnchor && createPortal(<div id="invoice-entry-alert" role="alert" className="invoice-entry-issue"
      dir={fa?'rtl':'ltr'} style={issueAnchor}>{entryIssue.message}</div>,document.body)}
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
import { invoiceYarnLookupId } from './invoiceYarnLookup'

function InvoiceOrderLookup({Control,sourceFor,language,label,yarnId,supplierId,number,onChoose,onSelected}:{
  Control: ComponentType<SystemLookupProps>
  sourceFor: (yarnId:string,supplierId:string) => SystemLookupSource
  language: SystemLookupProps['language']; label: string; yarnId: string; supplierId: string; number: string
  onChoose: (number:string)=>void; onSelected:()=>void
}) {
  const source = useMemo(()=>sourceFor(yarnId,supplierId),[sourceFor,yarnId,supplierId])
  return <div data-invoice-row-editor="orderReference">
    <Control field="orderReference" label={label} language={language} sourceOverride={source}
      value={number} onChange={onChoose} onSelected={onSelected} required fitResults entryFocus
      settings={{sourceId:source.id,selectedDisplay:'code'}}/>
  </div>
}
