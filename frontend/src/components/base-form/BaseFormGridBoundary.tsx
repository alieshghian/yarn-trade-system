import './reportWorkspace.css'
import {useDefinitionRowSelection} from './useDefinitionRowSelection'
import {designerResizeHandles} from './designer'
import { captureDesignerVisualPointer, createDesignerStylePreview } from './designerGesturePreview'
import { fitToolbarPanel, reportToolbarResizeBounds, reserveToolbarSpace } from './toolbarLayoutContract'
import { anchorToolbarColumnWidth, toolbarPartStyle, toolbarPanels, toolbarPartLabel, beginToolbarMove, toolbarMoveKey, toolbarPartLabels, updateToolbarSelectionFrames, type GridToolbarSettings, type GridToolbarPart, type GridToolbarPartStyle } from './gridToolbarLayout'
import { Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ExcelGridColumnHeader, ExcelGridFilterScope } from './ExcelGridColumnHeader'
import { gridDisplayValue, reconcileGridColumns, resizedGridColumnWidth, applyGridFiltersAndSort, gridRowMatchesSearch, gridValueKey, gridValueLabel, type ExcelGridColumn, type GridFilterState, type GridPage, type GridQuery, type GridSearchMode, type GridSortState, type GridValue } from './excelGrid'
import type { GridSearchPosition } from './designer'
import { VirtualPageCache, virtualQueryKey, virtualRange, VIRTUAL_PAGE_SIZE } from './virtualGrid'
import { defaultFormTheme } from './formTheme'
import { functionKeyFromEvent } from './functionKeys'
import operationalBehavior from './laboratoryOperationalBehavior.json'
import { OperationalGridCustomizationContext } from './operationalGridCustomization'
import { downloadGridWorkbook } from './exportGridWorkbook'
import { GridToolbarIcon } from './GridToolbarIcon'
import { ReverseDirectionIcon } from './ReverseDirectionIcon'
import { countActiveGridFilters, gridToolbarActions, gridToolbarAvailability } from './gridToolbarActions'
import { printTabularDocument } from './printTabularDocument'
import './baseFormGridActions.css'

export type GridColumn<Row> = ExcelGridColumn<Row>
export type GridNavigationRequest = { sequence: number, command: 'first' | 'last' | 'previous' | 'next' | 'up' | 'down', pageStep?: number }
type OperationalGridOptions = {
  allowColumnReordering?: boolean
  clearColumnFilters?: boolean
  preserveSelectionOnRefresh?: boolean
  protectExportSnapshot?: boolean
  bulkSelectionOnly?: boolean
  intrinsicToolbarHeight?: boolean
  preserveApprovedCellStyles?: boolean
  initialColumnPreferences?: readonly { id: string; width: number; visible: boolean }[]
}
type GridTypography = { textAlign?:'start'|'center'|'end'|'left'|'right'; verticalTextAlign?:'top'|'center'|'bottom'; bold?: boolean; italic?: boolean; underline?: 'single' | 'double'; strikeThrough?: boolean; script?: 'superscript' | 'subscript'; textColor?: string; backgroundColor?: string; borderColor?: string; fontFamily?: string; fontSize?: number }
export type RenderGridToolbarPart = (part: GridToolbarPart, content: React.ReactNode, className?: string) => React.ReactNode

export type BaseFormGridBoundaryProps<Row> = { windowLargeLocalRows?:boolean; retainedLocalRowId?: string; localOrderRef?: {current: readonly Row[]}; entryMode?: boolean; fillLocalBlankRows?: boolean; groupEnds?: (rows: readonly Row[]) => ReadonlySet<number>; groupEndBeforeColumn?: string; billGroupEnds?: (rows: readonly Row[]) => ReadonlySet<number>; onPrintDocument?: () => void; showClearFilters?: boolean; onCellPointerEnter?: (row: Row, columnId: string) => void; configuredRowHeight?: number; localGroupOrder?: (rows: readonly Row[]) => Row[]; localCellSpans?: (rows: readonly Row[]) => ReadonlyMap<string, readonly number[]>; rowActions?: (row: Row) => readonly { id: string; label: string; run: () => void }[]; renderCell?: (row: Row, columnId: string) => React.ReactNode, autoSelectFirstRow?:boolean, fillViewport?: boolean, reportWorkspace?: boolean, rows: Row[], columns: GridColumn<Row>[], language: 'fa' | 'en' | 'zh', title?: string, gridId?: string, columnPreferencesStorageKey?: string, columnVisibilityStorageKey?: string, headerContent?:Partial<Record<GridToolbarPart,React.ReactNode>>, toolbarSplitter?: boolean, toolbarSettings?: GridToolbarSettings, renderToolbarContent?: (render: RenderGridToolbarPart) => React.ReactNode, designerToolbarSelection?: readonly GridToolbarPart[], onDesignerToolbarSelect?: (part:GridToolbarPart,toggle:boolean)=>void, onDesignerToolbarContextMenu?: (part:GridToolbarPart,x:number,y:number,additive?:boolean)=>void, onDesignerToolbarChange?: (part: GridToolbarPart, patch: GridToolbarPartStyle, related?:GridToolbarSettings) => void, appearanceStyle?: CSSProperties, filterPopupFontSize?: number, remoteQuery?: (query: GridQuery, signal?: AbortSignal) => Promise<GridPage<Row>>, remoteQueryOnInteraction?:boolean, remoteQueryScope?: number | string, resetRequest?: number, selectedRowId?: string | null, navigationRequest?: GridNavigationRequest, gridSearchPosition?: GridSearchPosition, designerMode?: boolean, readOnly?: boolean, designerHeaderHeight?: number, designerContentWidth?: boolean, onDesignerHeaderHeightChange?: (height: number, phase: 'start' | 'change' | 'end') => void, onDesignerColumnWidthChange?: (columnId: string, width: number, measured?: Record<string, number>) => void, onDesignerColumnOrderChange?: (sourceColumnId: string, targetColumnId: string, position: 'before' | 'after') => void, designerColumnStyles?: Record<string, GridTypography>, designerHeaderStyles?: Record<string, GridTypography>, designerSelectedColumnIds?: string[], onDesignerColumnSelect?: (columnId: string, toggle: boolean) => void, onDesignerContextMenu?: (target: 'header' | 'row' | 'search', columnId: string | undefined, left: number, top: number, additive?: boolean) => void, onRowSelectionChange?: (row: Row | null) => void, onRowDoubleClick?: (row: Row) => void, onTotalChange?: (total: number) => void, onBulkDelete?:(rows:Row[])=>Promise<void>, bulkDeleteConfirm?:(count:number)=>string }
type SelectedCell = { key: string, rowKey: string, rowIndex: number, columnId: string, columnLabel: string, value: GridValue }
type CellContextMenu = { activeCell: SelectedCell, selectedCells: SelectedCell[], left: number, top: number }

const cellSelectionKey = (rowKey: string, columnId: string) => JSON.stringify([rowKey, columnId])
const gridFontFamily = (font: string) => ({ inherit: 'inherit', vazirmatn: "'Vazirmatn',Tahoma,Arial,sans-serif", tahoma: 'Tahoma,Arial,sans-serif', segoe: "'Segoe UI',Tahoma,sans-serif", arial: 'Arial,sans-serif', naskh: "'Noto Naskh Arabic','B Nazanin',serif", aptos: 'Aptos,Arial,sans-serif', calibri: 'Calibri,Arial,sans-serif', cambria: 'Cambria,serif', consolas: 'Consolas,monospace', courier: "'Courier New',monospace", georgia: 'Georgia,serif', times: "'Times New Roman',serif", verdana: 'Verdana,sans-serif' }[font] ?? 'inherit')

// Adapter boundary: shares the same typed Excel filtering and sorting used by the Persons grid.
export function BaseFormGridBoundary<Row>({ windowLargeLocalRows=false, retainedLocalRowId, localOrderRef, entryMode = false, fillLocalBlankRows = false, groupEnds, groupEndBeforeColumn, billGroupEnds, onPrintDocument, showClearFilters, onCellPointerEnter, configuredRowHeight, localGroupOrder, localCellSpans, rowActions, renderCell, autoSelectFirstRow=false, fillViewport = false, reportWorkspace = false, rows, columns: initialColumns, language, title, gridId, columnPreferencesStorageKey, columnVisibilityStorageKey, headerContent, toolbarSplitter = false, toolbarSettings = {}, renderToolbarContent, onDesignerToolbarChange, designerToolbarSelection=[], onDesignerToolbarSelect, onDesignerToolbarContextMenu, appearanceStyle, filterPopupFontSize = 16, remoteQuery: queryServer, remoteQueryOnInteraction=false, remoteQueryScope, resetRequest = 0, selectedRowId, navigationRequest, gridSearchPosition = 'right', designerMode = false, readOnly = false, designerHeaderHeight = 42, designerContentWidth = false, onDesignerHeaderHeightChange, onDesignerColumnWidthChange, onDesignerColumnOrderChange, designerColumnStyles, designerHeaderStyles, designerSelectedColumnIds = [], onDesignerColumnSelect, onDesignerContextMenu, onRowSelectionChange, onRowDoubleClick, onTotalChange, onBulkDelete, bulkDeleteConfirm, operational }: BaseFormGridBoundaryProps<Row> & { operational?: OperationalGridOptions }) {
  const personalGrid = useContext(OperationalGridCustomizationContext)
  const personalGridId = gridId ?? title ?? 'main'
  const personalLayout = personalGrid?.layouts[personalGridId]
  const personalLayoutKey = JSON.stringify(personalLayout ?? {})
  const operationalResizeAllowed = Boolean(personalGrid?.canResize && (!readOnly || personalGrid.settingsOpen))
  const resizeHeader = designerMode || operationalResizeAllowed
  const [previewContentWidth, setPreviewContentWidth] = useState(false)
  const allowColumnReordering = !readOnly && operational?.allowColumnReordering === true
  const radioGroupId = useId().replaceAll(':', '')
  const [columnState, setColumns] = useState(() => {
    let saved: { id?: string; key?: string; width?: number; visible?: boolean }[] = []
    try { const value = JSON.parse(columnPreferencesStorageKey ? localStorage.getItem(columnPreferencesStorageKey) ?? '[]' : '[]'); if (Array.isArray(value)) saved = value } catch { /* Use the schema's initial grid columns. */ }
    const preferences = operational?.initialColumnPreferences ?? saved
    const preferredOrder = new Map(preferences.map((item, index) => [item.id, index]))
    const orderDefault = allowColumnReordering ? Infinity : -1
    const columnOrder = operational?.initialColumnPreferences || allowColumnReordering
      ? [...initialColumns].sort((left,right) => (preferredOrder.get(left.id) ?? orderDefault) - (preferredOrder.get(right.id) ?? orderDefault))
      : initialColumns
    return columnOrder.map(column => {
      const preference = preferences.find(item => (item.id ?? ("key" in item ? item.key : undefined)) === column.id)
      return { ...column, width: personalLayout?.columnWidths?.[column.id] ?? preference?.width ?? column.width, visible: preference?.visible ?? true }
    })
  })
  const initialColumnWidths = useRef(Object.fromEntries(initialColumns.flatMap(column => column.width === undefined ? [] : [[column.id, column.width]])) as Record<string, number>)
  useEffect(() => {
    if (!columnPreferencesStorageKey) return
    try { localStorage.setItem(columnPreferencesStorageKey, JSON.stringify(columnState.map(({ id, width, visible }) => ({ id, width, visible })))) } catch { /* Keep the in-memory grid usable when storage is unavailable. */ }
  }, [columnPreferencesStorageKey, columnState])
  const previousColumnSchema = useRef(initialColumns)
  // Value adapters must match the current rows in the very first render when
  // switching datasets. Keep user widths/visibility without remounting the grid.
  const savedVisibility = useMemo(() => {
    if (!columnVisibilityStorageKey) return new Map<string, boolean>()
    try {
      const value: unknown = JSON.parse(localStorage.getItem(columnVisibilityStorageKey) ?? '{}')
      if (value && typeof value === 'object' && !Array.isArray(value))
        return new Map(Object.entries(value).filter((entry): entry is [string,boolean] => typeof entry[1] === 'boolean'))
    } catch { /* The table remains usable when browser storage is unavailable. */ }
    return new Map<string, boolean>()
  }, [columnVisibilityStorageKey])
  const [visibilityEdit, setVisibilityEdit] = useState<{ saved: typeof savedVisibility; values: typeof savedVisibility }>()
  const visibility = visibilityEdit?.saved === savedVisibility ? visibilityEdit.values : savedVisibility
  const columns = useMemo(() => {
    const resolved = designerMode || (readOnly && !operational?.initialColumnPreferences)
      ? reconcileGridColumns(initialColumns, columnState, previousColumnSchema.current)
      : columnState.map(column => ({...column,value:initialColumns.find(item=>item.id===column.id)?.value??column.value}))
    return columnVisibilityStorageKey ? resolved.map(column => ({...column,visible:visibility.get(column.id) ?? column.visible})) : resolved
  }, [initialColumns,columnState,designerMode,readOnly,operational?.initialColumnPreferences,columnVisibilityStorageKey,visibility])
  const toggleColumnVisibility = (id: string, wasVisible: boolean) => {
    if (columnVisibilityStorageKey) {
      const values = new Map(visibility).set(id, !wasVisible)
      setVisibilityEdit({ saved:savedVisibility, values })
      try { localStorage.setItem(columnVisibilityStorageKey, JSON.stringify(Object.fromEntries(values))) }
      catch { /* Keep the in-memory visibility when storage is unavailable. */ }
    } else {
      setColumns(current => current.map(column => column.id === id ? {...column,visible:!column.visible} : column))
    }
    if (operational?.clearColumnFilters && wasVisible) setFilters(current => ({...current,[id]:undefined}))
  }
  useLayoutEffect(() => {
    if (!designerMode && (!readOnly || operational?.initialColumnPreferences)) return
    const previous = previousColumnSchema.current
    previousColumnSchema.current = initialColumns
    setColumns(current => reconcileGridColumns(initialColumns, current, previous))
  }, [initialColumns])
  useLayoutEffect(() => {
    if (!personalGrid?.canResize) return
    const widths = personalGrid.layouts[personalGridId]?.columnWidths ?? {}
    setColumns(current => current.map(column => {
      const width = widths[column.id] ?? initialColumnWidths.current[column.id]
      return width === undefined || width === column.width ? column : { ...column, width }
    }))
  }, [personalLayoutKey, personalGridId])
  const [sort, setSort] = useState<GridSortState>()
  const [filters, setFilters] = useState<GridFilterState>({})
  const [selectedRow, setSelectedRow] = useState<string | null>(null)
  useLayoutEffect(() => { if (selectedRowId !== undefined) setSelectedRow(selectedRowId) }, [selectedRowId])
  const selectedIndex = useRef<number | null>(null)
  const pendingNavigation = useRef<{ index: number, queryKey: string } | null>(null)
  const lastNavigationSequence = useRef<number | undefined>(undefined)
  const columnDetails=useRef<HTMLDetailsElement>(null)
  const [columnPopup,setColumnPopup]=useState<{left:number;top:number;maxHeight:number}|null>(null)
  const columnPopupRef=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(!columnPopup)return;const close=()=>{if(columnDetails.current)columnDetails.current.open=false;setColumnPopup(null)};const outside=(event:PointerEvent)=>{if(!columnDetails.current?.contains(event.target as Node)&&!columnPopupRef.current?.contains(event.target as Node))close()};const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();close()}};window.addEventListener('pointerdown',outside);window.addEventListener('keydown',key,true);window.addEventListener('resize',close);return()=>{window.removeEventListener('pointerdown',outside);window.removeEventListener('keydown',key,true);window.removeEventListener('resize',close)}},[columnPopup])
  const [expanded, setExpanded] = useState(false)
  const [reportView, setReportView] = useState<{ mode: "wide" | "compact"; scale: number; left: number; width: number } | null>(null)
  const [expandedBounds, setExpandedBounds] = useState<{ left: number, width: number } | null>(null)
  const [localNavigation, setLocalNavigation] = useState(0)
  const [selectedCells, setSelectedCells] = useState<SelectedCell[]>([])
  const [exporting, setExporting] = useState(false)
  const [exportStatus, setExportStatus] = useState('')
  const [selectionAnchor, setSelectionAnchor] = useState<SelectedCell | null>(null)
  const [searchDraft, setSearchDraft] = useState('')
  const [searchMode, setSearchMode] = useState<GridSearchMode>('startsWith')
  const [reverseSearch, setReverseSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState<{ text: string, mode: GridSearchMode, reverse: boolean }>({ text: '', mode: 'startsWith', reverse: false })
  // A grouped invoice can keep its saved display order until the user applies a query.
  const hasQuery = Boolean(searchQuery.text || sort?.length || Object.values(filters).some(Boolean))
  const remoteQuery = remoteQueryOnInteraction && !hasQuery ? undefined : queryServer
  const [remoteCache, setRemoteCache] = useState<VirtualPageCache<Row>>()
  const [cacheRevision, setCacheRevision] = useState(0)
  const [viewport, setViewport] = useState({ top: 0, height: 200 })
  const [rowHeight, setRowHeight] = useState<number>(defaultFormTheme.rowHeight)
  const tableWrap = useRef<HTMLDivElement>(null)
  const boundary = useRef<HTMLDivElement>(null)
  const firstRow = useRef<HTMLTableRowElement>(null)
  const tableHeader = useRef<HTMLTableSectionElement>(null)
  const localDataBody = useRef<HTMLTableSectionElement>(null)
  const [blankRows,setBlankRows]=useState({count:0,height:30})
  const headerHeightDrag = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null)
  const columnOrderDrag = useRef<{ pointerId: number; sourceId: string; startX: number; startY: number; active: boolean; target?: { id: string; position: 'before' | 'after' } } | null>(null)
  const columnOrderCleanup = useRef<(() => void) | null>(null)
  const [cellMenu, setCellMenu] = useState<CellContextMenu | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const cellMenuRef = useRef<HTMLDivElement>(null)
  const fa = language === 'fa'
  const tableRtl = operationalBehavior.table.rtlLanguages.includes(language)
  const presentationStyles = designerMode || readOnly || operational?.preserveApprovedCellStyles
  const columnResizeScroll = useRef<{ offset: number; negative: boolean } | null>(null)
  const designerScroll = useRef<{ offset: number; negative: boolean; order: string; tableRtl: boolean } | null>(null)
  const readColumnScroll = (wrap: HTMLElement) => {
    const max = Math.max(0, wrap.scrollWidth - wrap.clientWidth)
    const negative = getComputedStyle(wrap).direction === 'rtl'
    const offset = tableRtl ? (negative ? -wrap.scrollLeft : max - wrap.scrollLeft)
      : (negative ? max + wrap.scrollLeft : wrap.scrollLeft)
    return { negative, offset: Math.max(0, offset) }
  }
  useLayoutEffect(() => {
    const wrap = tableWrap.current
    if (!wrap || operationalBehavior.table.initialScroll !== 'logical-start') return
    const overflow = Math.max(0, wrap.scrollWidth - wrap.clientWidth)
    const rtlScroll = getComputedStyle(wrap).direction === 'rtl'
    wrap.scrollLeft = tableRtl === rtlScroll ? 0 : tableRtl ? overflow : -overflow
  }, [tableRtl, Boolean(remoteQuery), operationalBehavior.table.initialScroll])
  useEffect(() => { if (designerMode || readOnly) setCellMenu(null) }, [designerMode, readOnly])
  useEffect(() => {
    const focusGridSearch = (event: KeyboardEvent) => {
      if (readOnly || functionKeyFromEvent(event) !== 'F1' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
      // A focused hierarchy column owns F1; the grid must not steal its search.
      if (event.target instanceof Element && event.target.closest('.cascading-tree-panels [data-tree-depth]')) return
      const visibleBoundaries = Array.from(document.querySelectorAll<HTMLElement>('.base-grid-boundary'))
        .filter(item => item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden')
      const targetBoundary = event.target instanceof Element ? event.target.closest<HTMLElement>('.base-grid-boundary') : null
      const owner = targetBoundary && visibleBoundaries.includes(targetBoundary) ? targetBoundary : visibleBoundaries[0]
      if (owner !== boundary.current) return
      const search = owner?.querySelector<HTMLInputElement>('.grid-search-control input[type="search"]:not(:disabled):not([readonly])')
      if (!search) return
      event.preventDefault()
      event.stopImmediatePropagation()
      search.focus({ preventScroll: true })
      search.setSelectionRange(0, search.value.length)
    }
    window.addEventListener('keydown', focusGridSearch, true)
    return () => window.removeEventListener('keydown', focusGridSearch, true)
  }, [readOnly])
  const visible = columns.filter(column => column.visible)
  const visibleOrder = visible.map(column => column.id).join('|')
  const visibleWidths = visible.map(column => column.width).join('|')
  useLayoutEffect(() => {
    const wrap = tableWrap.current
    if (!wrap) return
    const previous = designerMode ? designerScroll.current : null
    // Undo/Redo replaces schema widths without starting a resize gesture.
    const anchor = columnResizeScroll.current
      ?? (previous?.order === visibleOrder && previous.tableRtl === tableRtl ? previous : null)
    if (anchor) {
      const max = Math.max(0, wrap.scrollWidth - wrap.clientWidth)
      const offset = Math.min(max, anchor.offset)
      wrap.scrollLeft = tableRtl ? (anchor.negative ? -offset : max - offset)
        : (anchor.negative ? offset - max : offset)
    }
    designerScroll.current = designerMode ? { ...readColumnScroll(wrap), order: visibleOrder, tableRtl } : null
  }, [visibleWidths, visibleOrder, tableRtl, designerMode])
  const searchOrder = fa ? ({ right: 0, center: 1, left: 2 } as const)[gridSearchPosition] : ({ left: 0, center: 1, right: 2 } as const)[gridSearchPosition]
  const columnsOrder = fa ? 0 : 2
  useEffect(() => {
    if (!resetRequest) return
    setFilters({}); setSort([]); setSearchDraft(''); setSearchMode('startsWith'); setReverseSearch(false); setSearchQuery({ text: '', mode: 'startsWith', reverse: false })
  }, [resetRequest])
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearchQuery({ text: searchDraft.trim(), mode: searchMode, reverse: reverseSearch }) }, 300)
    return () => window.clearTimeout(timer)
  }, [searchDraft, searchMode, reverseSearch])
  const queryKey = virtualQueryKey({ scope: remoteQueryScope, searchQuery, filters, sort: sort ?? [], language, resetRequest })
  const queryWithoutRevision = virtualQueryKey({ searchQuery, filters, sort: sort ?? [], language, resetRequest })
  const previousQuery = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (!remoteQuery) { setRemoteCache(undefined); return }
    const cache = new VirtualPageCache<Row>(queryKey, (page, signal) => remoteQuery({ page, pageSize: VIRTUAL_PAGE_SIZE, search: searchQuery.text, searchMode: searchQuery.mode, reverseSearch: searchQuery.reverse, filters, sort: sort ?? [], language }, signal))
    const unsubscribe = cache.subscribe(() => setCacheRevision(value => value + 1))
    const retainSelection = operational?.preserveSelectionOnRefresh &&
      (previousQuery.current === undefined || previousQuery.current === queryWithoutRevision)
    previousQuery.current = queryWithoutRevision
    setRemoteCache(cache); setSelectedRow(retainSelection ? selectedRowId ?? null : operational?.preserveSelectionOnRefresh ? null : selectedRowId ?? null)
    setSelectedCells([]); setSelectionAnchor(null); setCellMenu(null)
    if (!retainSelection) onRowSelectionChange?.(null)
    selectedIndex.current = null; pendingNavigation.current = null
    // A command awaiting results from the previous query must not replay here.
    lastNavigationSequence.current = navigationRequest?.sequence
    if (tableWrap.current) tableWrap.current.scrollTop = 0
    setViewport(current => ({ ...current, top: 0 }))
    return () => { unsubscribe(); cache.dispose() }
  }, [remoteQuery, queryKey, queryWithoutRevision, onRowSelectionChange, operational?.preserveSelectionOnRefresh])
  const activeCache = remoteCache?.queryKey === queryKey ? remoteCache : undefined
  const searchableRows = useMemo(() => {
    if (!searchQuery.text) return rows
    return rows.filter(row => gridRowMatchesSearch(row, columns, searchQuery.text, searchQuery.mode) !== searchQuery.reverse)
  }, [rows, columns, searchQuery])
  const filtered = useMemo(() => {
    if (remoteQuery) return activeCache?.loadedRows() ?? []
    const matches = applyGridFiltersAndSort(searchableRows, columns, filters, sort, language)
    return localGroupOrder?.(matches) ?? matches
  }, [remoteQuery, activeCache, cacheRevision, searchableRows, columns, filters, sort, language, localGroupOrder])
  useLayoutEffect(() => {
    if (localOrderRef) localOrderRef.current = filtered
  }, [filtered, localOrderRef])
  const menuRow = cellMenu && filtered.find((row,index)=>String((row as {id?:unknown}).id ?? index)===cellMenu.activeCell.rowKey)
  const showMenuFilters = !cellMenu || columns.find(column=>column.id===cellMenu.activeCell.columnId)?.filterable!==false
  const endOfGroups = useMemo(() => groupEnds?.(filtered), [filtered, groupEnds])
  const endColumn = groupEndBeforeColumn ? visible.findIndex(column => column.id === groupEndBeforeColumn) : -1
  const endOfBills = useMemo(() => billGroupEnds?.(filtered), [filtered, billGroupEnds])
  const localWindow=windowLargeLocalRows && !remoteQuery && filtered.length>250
  const windowed=Boolean(remoteQuery)||localWindow
  useLayoutEffect(()=>{
    if(!fillLocalBlankRows||windowed)return
    const wrap=tableWrap.current, head=tableHeader.current, body=localDataBody.current
    if(!wrap||!head||!body)return
    const measure=()=>{
      const row=body.querySelector('tr[data-record-id]')
      const height=Math.max(1,Math.ceil(row?.getBoundingClientRect().height||configuredRowHeight||30))
      const available=wrap.clientHeight-head.getBoundingClientRect().height-body.getBoundingClientRect().height-2
      const count=Math.max(0,Math.floor(available/height))
      setBlankRows(current=>current.count===count&&current.height===height?current:{count,height})
    }
    const observer=new ResizeObserver(measure)
    observer.observe(wrap);observer.observe(head);observer.observe(body)
    measure()
    return ()=>observer.disconnect()
  },[fillLocalBlankRows,windowed,configuredRowHeight,filtered.length,visible.length,expanded])
  const bulk=useDefinitionRowSelection<{id:string;record:Row}>({
    enabled:Boolean(onBulkDelete)&&!readOnly&&!designerMode,scope:queryKey,confirmText:bulkDeleteConfirm,
    onDelete:async selected=>{await onBulkDelete?.(selected.map(item=>item.record))},
    range:async(start,end,signal)=>{
      const result:{id:string;record:Row}[]=[]
      for(let index=start;index<=end;){
        if(signal.aborted)throw Error('انتخاب لغو شد.')
        const page=Math.floor(index/VIRTUAL_PAGE_SIZE)+1
        const items=remoteQuery?(await remoteQuery({page,pageSize:VIRTUAL_PAGE_SIZE,search:searchQuery.text,searchMode:searchQuery.mode,reverseSearch:searchQuery.reverse,filters,sort:sort??[],language},signal)).items:filtered
        const offset=remoteQuery?(page-1)*VIRTUAL_PAGE_SIZE:0,limit=remoteQuery?Math.min(end,page*VIRTUAL_PAGE_SIZE-1):end
        for(;index<=limit;index++){const row=items[index-offset],id=(row as {id?:string}|undefined)?.id;if(!row||!id)throw Error('شناسهٔ ردیف دریافت نشد؛ دوباره انتخاب کنید.');result.push({id,record:row})}
      }
      return result
    }
  })
  async function deleteGridSelection(){
    if(!onBulkDelete||readOnly||designerMode||bulk.busy||pendingNavigation.current)return
    if(!bulk.selection.size){
      if (operational?.bulkSelectionOnly) return
      const candidates=remoteQuery?activeCache?.loadedRows()??[]:filtered
      const row=candidates.find((item,index)=>String((item as {id?:unknown}).id??index)===selectedRow)
      if(!row)return
      await bulk.select({id:String((row as unknown as {id:unknown}).id),record:row},selectedIndex.current??0,{ctrlKey:false,metaKey:false,shiftKey:false})
    }
    await bulk.remove()
  }
  const total = remoteQuery ? activeCache?.total ?? 0 : filtered.length
  useEffect(() => { onTotalChange?.(total) }, [onTotalChange, total])
  const range = virtualRange(remoteQuery ? activeCache?.total ?? VIRTUAL_PAGE_SIZE : total, viewport.top, viewport.height, rowHeight)
  const editIndex = useMemo(() => localWindow && retainedLocalRowId !== undefined
    ? filtered.findIndex(row => String((row as {id?: unknown}).id) === retainedLocalRowId) : -1,
  [localWindow, retainedLocalRowId, filtered])
  const retainedBefore = editIndex >= 0 && editIndex < range.start
  const retainedAfter = editIndex >= range.end
  // A merged cell crossing a window boundary begins again at the first visible row.
  const windowRows=useMemo(()=>localWindow?filtered.slice(range.start,range.end):filtered,[filtered,localWindow,range.start,range.end])
  const spans=useMemo(()=>remoteQuery?undefined:localCellSpans?.(windowRows),[remoteQuery,windowRows,localCellSpans])
  useEffect(()=>{
    if(!autoSelectFirstRow||readOnly||designerMode||selectedRow||selectedRowId||pendingNavigation.current||!onRowSelectionChange)return
    const row=remoteQuery?activeCache?.row(0):filtered[0]
    if(!row)return
    const id=String((row as {id?:unknown}).id??0);setSelectedRow(id);selectedIndex.current=0;onRowSelectionChange(row)
  },[autoSelectFirstRow,readOnly,designerMode,selectedRow,selectedRowId,remoteQuery,activeCache,cacheRevision,filtered,onRowSelectionChange])
  const page = Math.floor(range.first / VIRTUAL_PAGE_SIZE) + 1
  const revealNavigationRow = useCallback((index: number) => {
    const wrap = tableWrap.current
    if (!wrap) return
    const viewportRect = wrap.getBoundingClientRect()
    const viewportTop = viewportRect.top + wrap.clientTop
    const headerBottom = tableHeader.current?.getBoundingClientRect().bottom ?? viewportTop
    const top = Math.max(viewportTop, Math.min(headerBottom, viewportTop + wrap.clientHeight))
    const bottom = viewportTop + wrap.clientHeight
    const row = wrap.querySelector<HTMLElement>(`tbody tr[data-row-index="${index}"]`)
    const rect = row?.getBoundingClientRect()
    const bodyTop = wrap.querySelector('tbody')?.getBoundingClientRect().top ?? viewportTop
    const rowTop = rect?.top ?? bodyTop + index * rowHeight
    const rowBottom = rect?.bottom ?? rowTop + rowHeight
    const delta = rowTop < top ? rowTop - top : rowBottom > bottom ? rowBottom - bottom : 0
    if (delta) wrap.scrollTop += delta
    if (windowed) setViewport(current => current.top === wrap.scrollTop ? current : { ...current, top: wrap.scrollTop })
  }, [windowed, rowHeight])
  useEffect(() => { activeCache?.setViewport(range.first, range.start, range.end) }, [activeCache, range.first, range.start, range.end, cacheRevision])
  useEffect(()=>{
    if(!selectedRowId||pendingNavigation.current)return
    const index=remoteQuery?Array.from({length:range.end-range.start},(_,offset)=>range.start+offset).find(index=>String((activeCache?.row(index) as {id?:unknown}|undefined)?.id??'')===selectedRowId):filtered.findIndex(row=>String((row as {id?:unknown}).id??'')===selectedRowId)
    if(index===undefined||index<0)return
    selectedIndex.current=index;revealNavigationRow(index)
  },[selectedRowId,activeCache,cacheRevision,remoteQuery,filtered,revealNavigationRow])
  useEffect(() => {
    if (!navigationRequest || navigationRequest.sequence === lastNavigationSequence.current || !total) return
    lastNavigationSequence.current = navigationRequest.sequence
    const anchor = pendingNavigation.current?.index ?? selectedIndex.current ?? range.first
    const step = navigationRequest.pageStep ?? Math.max(1, Math.floor(viewport.height / rowHeight))
    const target = { first: 0, last: total - 1, previous: anchor - step, next: anchor + step, up: anchor - 1, down: anchor + 1 }[navigationRequest.command]
    const index = Math.max(0, Math.min(total - 1, target))
    pendingNavigation.current = { index, queryKey }
    revealNavigationRow(index)
    setLocalNavigation(current => current + 1)
  }, [navigationRequest, total, queryKey, range.first, viewport.height, rowHeight, revealNavigationRow])
  useEffect(() => {
    const pending = pendingNavigation.current
    if (!pending || pending.queryKey !== queryKey) return
    const row = remoteQuery ? activeCache?.row(pending.index) : filtered[pending.index]
    if (!row) return
    setSelectedRow(String((row as { id?: unknown }).id ?? pending.index))
    selectedIndex.current = pending.index
    pendingNavigation.current = null
    setSelectedCells([]); setSelectionAnchor(null); setCellMenu(null)
    onRowSelectionChange?.(row)
    revealNavigationRow(pending.index)
  }, [navigationRequest, localNavigation, viewport.top, activeCache, cacheRevision, queryKey, remoteQuery, filtered, onRowSelectionChange, revealNavigationRow])
  useLayoutEffect(() => {
    if (!windowed || !tableWrap.current) return
    const wrap = tableWrap.current
    const measure = () => {
      // Reusing the first visible row as the ruler makes merged or edited rows
      // rescale scrollTop during a scroll. Keep the local estimate tied to row zero.
      const row = firstRow.current
      const measured = !localWindow || row?.dataset.rowIndex === '0' ? row?.getBoundingClientRect().height : undefined
      const nextHeight = measured && measured > 0 ? measured : rowHeight
      if (Math.abs(nextHeight - rowHeight) > .5) {
        if (!localWindow) wrap.scrollTop = wrap.scrollTop / rowHeight * nextHeight
        setRowHeight(nextHeight)
      }
      const height = Math.max(1, wrap.clientHeight - (tableHeader.current?.getBoundingClientRect().height ?? 0))
      setViewport(current => current.top === wrap.scrollTop && current.height === height ? current : { top: wrap.scrollTop, height })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    if (!localWindow && firstRow.current) observer.observe(firstRow.current)
    if (tableHeader.current) observer.observe(tableHeader.current)
    measure()
    return () => observer.disconnect()
  }, [windowed, localWindow, activeCache, rowHeight, localWindow ? 0 : range.start, appearanceStyle, configuredRowHeight])
  const loadFilterValues = useCallback(async (columnId: string, query: string): Promise<{ values: GridValue[], colors?: (string | null)[] }> => {
    if (!queryServer) return { values: [] }
    const result = await queryServer({ page, pageSize: 100, search: searchQuery.text, searchMode: searchQuery.mode, reverseSearch: searchQuery.reverse, filters, sort: sort ?? [], optionsColumn: columnId, optionsSearch: query, language })
    return { values: result.filterValues ?? [], colors: result.colorValues }
  }, [queryServer, page, searchQuery, filters, sort, language])
  const selectAllVisibleGridCells = () => {
    const first = range.start, last = Math.min(range.end, remoteQuery ? activeCache?.total ?? 0 : filtered.length)
    const next: SelectedCell[] = []
    for (let index = first; index < last; index++) {
      const row = remoteQuery ? activeCache?.row(index) : filtered[index]
      if (!row) continue
      const rowKey = String((row as { id?: unknown }).id ?? index)
      for (const column of visible) next.push(makeSelectedCell(row, rowKey, index, column))
    }
    setSelectedCells(next); setSelectionAnchor(next[0] ?? null)
    if (next[0]) setSelectedRow(next[0].rowKey)
  }
  const exportGrid = async (format: 'excel' | 'pdf' | 'print' = 'excel') => {
    if (exporting) return
    setExporting(true); setExportStatus('')
    try {
      let exportRows = filtered
      let outputPolicy: string | undefined
      if (remoteQuery) {
        exportRows = []
        let expected = activeCache?.total ?? 0
        let snapshotTotal: number | undefined
        const seen = new Set<unknown>()
        for (let currentPage = 1, guard = 0; guard < 100000; currentPage++, guard++) {
          const result = await remoteQuery({ page: currentPage, pageSize: VIRTUAL_PAGE_SIZE, search: searchQuery.text, searchMode: searchQuery.mode, reverseSearch: searchQuery.reverse, filters, sort: sort ?? [], language })
          if (currentPage === 1) outputPolicy = result.outputPolicy
          if (outputPolicy !== result.outputPolicy) {
            throw Error(fa ? 'قلمرو خروجی تغییر کرد. دوباره تلاش کنید.' : 'Output access changed. Try again.')
          }
          exportRows.push(...result.items)
          if (operational?.protectExportSnapshot) {
            snapshotTotal ??= result.total
            for (const row of result.items) seen.add((row as {id: unknown}).id)
            if (result.total !== snapshotTotal || exportRows.length !== seen.size || exportRows.length > snapshotTotal || (!result.items.length && exportRows.length < snapshotTotal)) {
              throw Error(fa ? 'فهرست هنگام خروجی تغییر کرد. دوباره تلاش کنید.' : 'The result set changed during export. Try again.')
            }
          }
          expected = result.total
          if (!result.items.length || exportRows.length >= expected) break
        }
      }
      const pdf = format === 'pdf' ? await import('./downloadGridPdf') : undefined
      const verifyOutput = remoteQuery && outputPolicy && exportRows.length ? async () => {
        // Re-check every row immediately before the file or print view is published.
        await remoteQuery({
          page: 1, pageSize: VIRTUAL_PAGE_SIZE, search: searchQuery.text, searchMode: searchQuery.mode,
          reverseSearch: searchQuery.reverse, filters, sort: sort ?? [], language, outputPolicy,
          outputIds: exportRows.map(row => (row as { id: string }).id),
        })
      } : undefined
      if (!pdf) await verifyOutput?.()
      const outputTitle = title ?? (fa ? 'جدول داده' : 'Table data')
      if (format === 'excel') {
        downloadGridWorkbook({ title: outputTitle, language, columns: visible, rows: exportRows })
        setExportStatus(fa ? 'فایل اکسل آماده شد.' : language === 'zh' ? 'Excel 文件已生成。' : 'Excel file created.')
      } else {
        const snapshot = {
          title: outputTitle,
          headings: visible.map(column => column.label),
          rows: exportRows.map(row => visible.map(column => gridDisplayValue(column.value(row)))),
          direction: tableRtl ? 'rtl' as const : 'ltr' as const,
        }
        if (pdf) await pdf.downloadGridPdf(snapshot, verifyOutput)
        else printTabularDocument({ ...snapshot, language, fields: [], totals: [] })
      }
    } catch (error) {
      setExportStatus(error instanceof Error ? error.message : (fa ? 'خروجی جدول انجام نشد.' : 'Table output failed.'))
    } finally { setExporting(false) }
  }
  const columnResizeDirection = tableRtl ? 'rtl' : 'ltr'
  const rememberColumnResizeScroll = () => {
    const wrap = tableWrap.current
    if (!wrap) return
    columnResizeScroll.current = readColumnScroll(wrap)
  }
  const setColumnWidth = (id: string, width: number) =>
    setColumns(current => current.map(column => column.id === id ? { ...column, width } : column))
  useLayoutEffect(() => {
    if (!reportWorkspace || !boundary.current) return
    const node = boundary.current
    const frame = node.closest<HTMLElement>('.laboratory-form-frame')
    const shell = node.closest('.app-shell') ?? document.querySelector('.app-shell')
    const workspace = shell?.querySelector<HTMLElement>(':scope > main')
    const sidebar = shell?.querySelector<HTMLElement>(':scope > .sidebar')
    const update = () => {
      if (!workspace || !(expanded || frame?.dataset.previewFit === 'true')) {
        setReportView(null)
        return
      }
      const rect = workspace.getBoundingClientRect()
      if (!rect.width) return
      const menuWidth = parseFloat(getComputedStyle(shell!).getPropertyValue('--report-open-menu-width')) || 250
      const gained = Math.max(0, menuWidth - (sidebar?.getBoundingClientRect().width ?? menuWidth))
      const mode = shell?.classList.contains('sidebar-collapsed') ? 'wide' : 'compact'
      const width = Math.max(1, rect.width - 24)
      const tableRoom = expanded ? width : Math.max(1, node.clientWidth)
      const scale = tableRoom / Math.max(1, tableRoom - Math.min(gained, tableRoom / 2))
      const next = { mode, scale, left: rect.left + 12, width } as const
      setReportView(current => current?.mode === next.mode && current.scale === next.scale &&
        current.left === next.left && current.width === next.width ? current : next)
    }
    const resize = new ResizeObserver(update)
    resize.observe(node)
    if (workspace) resize.observe(workspace)
    if (sidebar) resize.observe(sidebar)
    const attributes = new MutationObserver(update)
    if (shell) attributes.observe(shell, { attributes: true, attributeFilter: ['class'] })
    if (frame) attributes.observe(frame, { attributes: true, attributeFilter: ['data-preview-fit'] })
    update()
    return () => { resize.disconnect(); attributes.disconnect() }
  }, [reportWorkspace, expanded])
  const reportWidthScale = reportView?.scale ?? 1
  const fillsAvailableWidth = fillViewport && !designerContentWidth && !personalLayout?.contentWidth && !previewContentWidth
  const captureVisibleWidths = (id: string) => {
    if (!fillsAvailableWidth || (designerMode ? !onDesignerColumnWidthChange : !operationalResizeAllowed || visible.at(-1)?.id !== id)) return
    return Object.fromEntries([...tableHeader.current?.querySelectorAll<HTMLTableCellElement>('th[data-column]') ?? []]
      .map(cell => [cell.dataset.column!, cell.getBoundingClientRect().width / reportWidthScale]))
  }
  const applyColumnWidth = (id: string, width: number, measured?: Record<string, number>) => {
    if (!measured) { setColumnWidth(id, width); return }
    setColumns(current => current.map(column => ({ ...column, width: column.id === id ? width : measured[column.id] ?? column.width })))
  }
  const persistColumnWidth = (id: string, width: number, measured?: Record<string, number>) => {
    if (designerMode) onDesignerColumnWidthChange?.(id, width, measured)
    else if (operationalResizeAllowed) personalGrid?.updateLayout(personalGridId, {
      columnWidths: { ...measured, [id]: width }, ...(measured ? { contentWidth: true } : {}),
    })
  }
  const resize = (id: string, event: ReactPointerEvent<HTMLSpanElement>) => {
    const start = event.clientX
    const column = columns.find(column => column.id === id)
    const measured = captureVisibleWidths(id)
    const width = measured?.[id] ?? column?.width
    if (width === undefined || event.button !== 0) return
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    rememberColumnResizeScroll()
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer capture is unavailable in some embedded browsers. */ }
    let nextWidth = width
    const move = (next: PointerEvent) => {
      nextWidth = resizedGridColumnWidth(width, 0, (next.clientX - start) / reportWidthScale, columnResizeDirection, column?.minWidth)
      if (measured && nextWidth !== width) setPreviewContentWidth(true)
      if (!measured || nextWidth !== width) applyColumnWidth(id, nextWidth, measured)
    }
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
      if (nextWidth !== width) persistColumnWidth(id, nextWidth, measured)
      else if (measured) applyColumnWidth(id, width, measured)
      if (measured) setPreviewContentWidth(false)
      requestAnimationFrame(()=>{columnResizeScroll.current=null})
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
  }
  const startColumnOrderDrag = useCallback((sourceId: string, event: PointerEvent) => {
    if (!(designerMode ? onDesignerColumnOrderChange : allowColumnReordering) || event.button !== 0) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (target?.closest('.base-grid-resizer,.header-height-handle,.excel-filter-trigger')) return
    const sourceHeader = target?.closest<HTMLTableCellElement>('th[data-column]')
    if (!sourceHeader || sourceHeader.dataset.column !== sourceId || event.clientY >= sourceHeader.getBoundingClientRect().bottom - 7) return
    columnOrderCleanup.current?.()
    const drag = { pointerId: event.pointerId, sourceId, startX: event.clientX, startY: event.clientY, active: false as boolean, target: undefined as { id: string; position: 'before' | 'after' } | undefined }
    columnOrderDrag.current = drag
    const header = tableHeader.current
    const table = header?.closest('table')
    let dragGhost: HTMLDivElement | undefined
    document.body.classList.add('is-designer-column-grab-pressed')
    const clearDropIndicator = () => header?.querySelectorAll('.is-designer-column-drop-before,.is-designer-column-drop-after').forEach(element => element.classList.remove('is-designer-column-drop-before', 'is-designer-column-drop-after'))
    const move = (next: PointerEvent) => {
      if (next.pointerId !== drag.pointerId) return
      if (!drag.active) {
        if (Math.hypot(next.clientX - drag.startX, next.clientY - drag.startY) < 6) return
        drag.active = true
        table?.classList.add('is-column-reordering')
        sourceHeader.classList.add('is-designer-column-dragging')
        dragGhost = document.createElement('div')
        dragGhost.className = 'designer-column-drag-ghost'
        dragGhost.dir = fa ? 'rtl' : 'ltr'
        dragGhost.setAttribute('aria-hidden', 'true')
        const title = document.createElement('span')
        title.className = 'designer-column-drag-ghost-title'
        title.textContent = sourceHeader.querySelector('.column-title')?.textContent?.trim() || sourceId
        const hint = document.createElement('small')
        hint.className = 'designer-column-drag-ghost-hint'
        hint.textContent = fa ? 'برای جابه‌جایی رها کنید' : language === 'zh' ? '松开以移动列' : 'Release to move column'
        dragGhost.append(title, hint)
        document.body.append(dragGhost)
      }
      next.preventDefault()
      if (dragGhost) {
        dragGhost.style.left = `${Math.max(8, Math.min(next.clientX + 16, window.innerWidth - dragGhost.offsetWidth - 8))}px`
        dragGhost.style.top = `${Math.max(8, Math.min(next.clientY + 16, window.innerHeight - dragGhost.offsetHeight - 8))}px`
      }
      clearDropIndicator()
      const dropHeader = document.elementFromPoint(next.clientX, next.clientY)?.closest<HTMLTableCellElement>('th[data-column]')
      const targetId = dropHeader?.dataset.column
      if (!dropHeader || !targetId || targetId === sourceId || !header?.contains(dropHeader)) { drag.target = undefined; return }
      const rect = dropHeader.getBoundingClientRect()
      const before = fa ? next.clientX > rect.left + rect.width / 2 : next.clientX < rect.left + rect.width / 2
      const position = before ? 'before' : 'after'
      drag.target = { id: targetId, position }
      dropHeader.classList.add(position === 'before' ? 'is-designer-column-drop-before' : 'is-designer-column-drop-after')
    }
    const clear = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      table?.classList.remove('is-column-reordering')
      document.body.classList.remove('is-designer-column-grab-pressed')
      dragGhost?.remove()
      dragGhost = undefined
      header?.querySelectorAll('.is-designer-column-dragging,.is-designer-column-drop-before,.is-designer-column-drop-after').forEach(element => element.classList.remove('is-designer-column-dragging', 'is-designer-column-drop-before', 'is-designer-column-drop-after'))
      columnOrderCleanup.current = null
    }
    const finish = (next: PointerEvent) => {
      if (next.pointerId !== drag.pointerId) return
      move(next)
      const result = drag.target
      clear()
      columnOrderDrag.current = null
      if (!drag.active || !result) return
      if (designerMode) onDesignerColumnOrderChange?.(sourceId, result.id, result.position)
      else setColumns(columns => {
        const source = columns.find(column => column.id === sourceId)
        const remaining = columns.filter(column => column.id !== sourceId)
        const targetIndex = remaining.findIndex(column => column.id === result.id)
        if (!source || targetIndex < 0) return columns
        remaining.splice(targetIndex + (result.position === 'after' ? 1 : 0), 0, source)
        return remaining
      })
    }
    const cancel = (next: PointerEvent) => {
      if (next.pointerId !== drag.pointerId) return
      clear()
      columnOrderDrag.current = null
    }
    columnOrderCleanup.current = () => { clear(); columnOrderDrag.current = null }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }, [allowColumnReordering, designerMode, fa, language, onDesignerColumnOrderChange])
  useEffect(() => {
    if (!(designerMode ? onDesignerColumnOrderChange : allowColumnReordering) || !tableHeader.current) return
    const header = tableHeader.current
    const begin = (event: PointerEvent) => {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLTableCellElement>('th[data-column]') : null
      const id = target?.dataset.column
      if (id) startColumnOrderDrag(id, event)
    }
    header.addEventListener('pointerdown', begin, true)
    return () => header.removeEventListener('pointerdown', begin, true)
  }, [allowColumnReordering, designerMode, onDesignerColumnOrderChange, startColumnOrderDrag])
  useEffect(() => () => { columnOrderCleanup.current?.() }, [])
  const startHeaderHeightResize = (event: ReactPointerEvent<HTMLElement>) => {
    // Cells are sticky, but their thead scrolls out of view. Measure the
    // visible cell or a filter/sort click is mistaken for an edge resize.
    const target = event.target instanceof Element ? event.target : null
    const rect = (target?.closest('th') ?? event.currentTarget).getBoundingClientRect()
    if (!resizeHeader || event.button !== 0 || (!target?.closest('.header-height-handle') && (event.clientY < rect.bottom - 7 || event.clientY > rect.bottom + 3))) return
    event.preventDefault(); event.stopPropagation()
    if (event.currentTarget instanceof HTMLTableSectionElement) event.currentTarget.focus({ preventScroll: true })
    headerHeightDrag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: operationalResizeAllowed && !designerMode ? personalLayout?.headerHeight ?? designerHeaderHeight : designerHeaderHeight }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer capture is unavailable in embedded browsers. */ }
    if (designerMode) onDesignerHeaderHeightChange?.(designerHeaderHeight, 'start')
  }
  const moveHeaderHeightResize = (event: ReactPointerEvent<HTMLTableSectionElement>) => {
    const drag = headerHeightDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const height = Math.max(28, Math.min(120, drag.startHeight + event.clientY - drag.startY))
    if (designerMode) onDesignerHeaderHeightChange?.(height, 'change')
    else if (operationalResizeAllowed) personalGrid?.updateLayout(personalGridId, { headerHeight: height })
  }
  const endHeaderHeightResize = (event: ReactPointerEvent<HTMLTableSectionElement>) => {
    const drag = headerHeightDrag.current
    if (drag?.pointerId !== event.pointerId) return
    headerHeightDrag.current = null
    if (designerMode) onDesignerHeaderHeightChange?.(designerHeaderHeight, 'end')
  }
  const handleDesignerHeaderKeys = (event: React.KeyboardEvent<HTMLTableSectionElement>) => {
    const target = event.target as HTMLElement
    if (!resizeHeader || !event.currentTarget.contains(target) || target.closest('input, select, textarea, [contenteditable], .excel-filter-trigger')) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault(); event.stopPropagation()
      const height = Math.max(28, Math.min(120, (personalLayout?.headerHeight ?? designerHeaderHeight) + (event.key === 'ArrowUp' ? -2 : 2)))
      if (designerMode) onDesignerHeaderHeightChange?.(height, 'change')
      else if (operationalResizeAllowed) personalGrid?.updateLayout(personalGridId, { headerHeight: height })
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const columnId = target.closest<HTMLElement>('[data-column]')?.dataset.column ?? designerSelectedColumnIds.at(-1)
      const column = columns.find(item => item.id === columnId)
      if (!column) return
      event.preventDefault(); event.stopPropagation()
      const step = operationalBehavior.table.keyboardColumnResize.stepPixels
      const movement = event.key === 'ArrowLeft' ? -step : step
      const measured = captureVisibleWidths(column.id)
      const initial = measured?.[column.id] ?? column.width
      const width = Math.min(Math.max(1200, initial), resizedGridColumnWidth(initial, 0, movement / reportWidthScale, columnResizeDirection, column.minWidth))
      if (width === initial) return
      rememberColumnResizeScroll()
      if (measured) {
        setPreviewContentWidth(true)
        requestAnimationFrame(() => setPreviewContentWidth(false))
      }
      applyColumnWidth(column.id, width, measured)
      persistColumnWidth(column.id, width, measured)
      requestAnimationFrame(() => { columnResizeScroll.current = null })
    }
  }
  const applyFilter = (id: string, filter: GridFilterState[string]) => setFilters(current => { const next = { ...current }; if (filter) next[id] = filter; else delete next[id]; return next })
  const filterSelection = (menu: CellContextMenu, mode: 'include' | 'exclude') => {
    const grouped = new Map<string, Set<string>>()
    for (const cell of menu.selectedCells) {
      const values = grouped.get(cell.columnId) ?? new Set<string>()
      values.add(gridValueKey(cell.value)); grouped.set(cell.columnId, values)
    }
    setFilters(current => {
      const next = { ...current }
      for (const [columnId, values] of grouped) next[columnId] = { selectedValues: [...values], selectionMode: mode }
      return next
    })
    setCellMenu(null)
  }
  const filterCellContains = (menu: CellContextMenu) => {
    const cell = menu.activeCell
    applyFilter(cell.columnId, { custom: { logic: 'and', first: { operator: 'contains', value: String(cell.value ?? '') } } })
    setCellMenu(null)
  }
  const sortByCell = (menu: CellContextMenu, direction: 'asc' | 'desc') => {
    setSort(current => [...(current ?? []).filter(item => item.id !== menu.activeCell.columnId), { id: menu.activeCell.columnId, direction }])
    setCellMenu(null)
  }
  const makeSelectedCell = (row: Row, rowKey: string, rowIndex: number, column: GridColumn<Row>): SelectedCell => ({ key: cellSelectionKey(rowKey, column.id), rowKey, rowIndex, columnId: column.id, columnLabel: column.label, value: column.value(row) })
  const selectCell = (cell: SelectedCell, event: ReactMouseEvent<HTMLTableCellElement>) => {
    setSelectedRow(cell.rowKey)
    const current = selectedCells
    const selection = (() => {
      if (event.shiftKey && selectionAnchor?.columnId === cell.columnId) {
        const start = Math.min(selectionAnchor.rowIndex, cell.rowIndex), end = Math.max(selectionAnchor.rowIndex, cell.rowIndex)
        const column = visible.find(item => item.id === cell.columnId)
        if (end - start >= 500 || !column) return [cell]
        const next: SelectedCell[] = []
        for (let index = start; index <= end; index++) {
          const row = remoteQuery ? activeCache?.row(index) : filtered[index]
          if (row === undefined) return [cell]
          const rowKey = String((row as { id?: unknown }).id ?? index)
          next.push(makeSelectedCell(row, rowKey, index, column))
        }
        return next.length ? next : [cell]
      }
      if (event.ctrlKey || event.metaKey) return current.some(item => item.key === cell.key) ? current.filter(item => item.key !== cell.key) : [...current, cell]
      return [cell]
    })()
    setSelectedCells(selection)
    setSelectionAnchor(cell)
    return selection
  }
  const openCellMenu = (cell: SelectedCell, event: ReactMouseEvent<HTMLTableCellElement>) => {
    event.preventDefault(); event.stopPropagation()
    if (designerMode) { setCellMenu(null); onDesignerContextMenu?.('row', cell.columnId, event.clientX, event.clientY); return }
    setSelectedRow(cell.rowKey)
    selectedIndex.current = cell.rowIndex; pendingNavigation.current = null
    if (rowActions && !event.ctrlKey && !event.metaKey && !event.shiftKey) onRowSelectionChange?.(filtered[cell.rowIndex] ?? null)
    const selection = event.ctrlKey || event.metaKey || event.shiftKey ? selectCell(cell, event) : selectedCells.some(item => item.key === cell.key) ? selectedCells : [cell]
    if (selection !== selectedCells) { setSelectedCells(selection); setSelectionAnchor(cell) }
    setCellMenu({ activeCell: cell, selectedCells: selection, left: event.clientX, top: event.clientY })
  }
  const copyCellsToClipboard = async (cells: SelectedCell[]) => {
    if (!cells.length) return false
    const visibleColumns = columns.filter(column => designerMode && readOnly || column.visible)
    const visibleColumnIds = new Set(visibleColumns.map(column => column.id))
    const visibleCells = cells.filter(cell => visibleColumnIds.has(cell.columnId))
    const cellsToCopy = visibleCells.length ? visibleCells : [cells[0]]
    const selectedColumnIds = new Set(cellsToCopy.map(cell => cell.columnId))
    const columnIndexes = visibleColumns.map((column, index) => selectedColumnIds.has(column.id) ? index : -1).filter(index => index >= 0)
    const firstColumn = Math.min(...columnIndexes), lastColumn = Math.max(...columnIndexes)
    const selectedRows = [...new Set(cellsToCopy.map(cell => cell.rowIndex))].sort((left, right) => left - right)
    const byCell = new Map(cellsToCopy.map(cell => [JSON.stringify([cell.rowIndex, cell.columnId]), cell]))
    const text = selectedRows.map(rowIndex => visibleColumns.slice(firstColumn, lastColumn + 1).map(column => {
      const cell = byCell.get(JSON.stringify([rowIndex, column.id]))
      const value = cell?.value
      return value instanceof Date ? value.toLocaleDateString() : String(value ?? '')
    }).join('\t')).join('\n')
    const fallbackText = cellsToCopy[0].value instanceof Date ? cellsToCopy[0].value.toLocaleDateString() : String(cellsToCopy[0].value ?? '')
    const clipboardText = columnIndexes.length ? text || fallbackText : fallbackText
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clipboardText)
        return true
      }
    } catch { /* Fall through to the document copy command for restricted clipboard contexts. */ }
    const activeElement = document.activeElement as HTMLElement | null
    const textarea = document.createElement('textarea')
    textarea.value = clipboardText
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    textarea.style.pointerEvents = 'none'
    document.body.append(textarea)
    textarea.select()
    let copied = false
    try { copied = document.execCommand('copy') } catch { copied = false }
    textarea.remove()
    activeElement?.focus()
    return copied
  }
  useEffect(() => {
    const copySelectedCells = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'c' || !selectedCells.length) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]') || !window.getSelection()?.isCollapsed) return
      event.preventDefault()
      void copyCellsToClipboard(selectedCells)
    }
    document.addEventListener('keydown', copySelectedCells, true)
    return () => document.removeEventListener('keydown', copySelectedCells, true)
  }, [selectedCells, columns])
  useEffect(() => {
    if (!cellMenu) return
    const outside = (event: PointerEvent) => { if (!cellMenuRef.current?.contains(event.target as Node)) setCellMenu(null) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setCellMenu(null) } }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true) }
  }, [cellMenu])
  useLayoutEffect(() => {
    if (!cellMenu || !cellMenuRef.current) return
    const rect = cellMenuRef.current.getBoundingClientRect()
    cellMenuRef.current.style.left = `${Math.max(8, Math.min(cellMenu.left, window.innerWidth - rect.width - 8))}px`
    cellMenuRef.current.style.top = `${Math.max(8, Math.min(cellMenu.top, window.innerHeight - rect.height - 8))}px`
  }, [cellMenu])
  const expandLabel = fa
    ? expanded ? 'کوچک کردن فرم' : 'بزرگ کردن فرم'
    : language === 'zh'
      ? expanded ? '缩小表单' : '放大表单'
      : expanded ? 'Shrink form' : 'Expand form'
  const exportLabel = fa ? 'خروجی اکسل' : language === 'zh' ? '导出 Excel' : 'Excel export'
  const columnsLabel = fa ? 'ستون‌ها' : language === 'zh' ? '列' : 'Columns'
  const resetLabel = fa ? 'پاک کردن فیلترها' : language === 'zh' ? '清除筛选' : 'Clear filters'
  const resetColumnFilters = () => { setFilters({}); setCellMenu(null) }
  const filterCount = countActiveGridFilters(filters)
  const toolbarAvailability = gridToolbarAvailability({
    filterCount,
    locked: readOnly,
    rows: total,
    busy: exporting,
  })
  const toggleExpanded = () => {
    if (expanded) {
      setExpanded(false)
      setExpandedBounds(null)
      return
    }
    const formFrame = boundary.current?.closest('.laboratory-form-frame')
    const rect = formFrame?.getBoundingClientRect()
    if (rect) {
      const width = Math.min(rect.width, Math.max(320, window.innerWidth - 24))
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
      setExpandedBounds({ left, width })
    }
    setExpanded(true)
  }
  const fullscreenBounds = expanded && reportView ? reportView : expandedBounds
  const reportTableWidth = visible.reduce((sum, column) => sum + column.width, 0) * reportWidthScale
  const expandedColumnsStyle: CSSProperties = { order: columnsOrder }
  const boundaryStyle: CSSProperties = { ...appearanceStyle, ...({'--grid-header-height':(operationalResizeAllowed&&!designerMode?personalLayout?.headerHeight??designerHeaderHeight:designerHeaderHeight)+'px'} as CSSProperties), ...(fullscreenBounds ? { left: fullscreenBounds.left, right: 'auto', width: fullscreenBounds.width } : {}) }
  const toolbarLayoutKey=JSON.stringify(toolbarSettings)
  useLayoutEffect(()=>{
    const panels=boundary.current?.querySelectorAll<HTMLElement>('.grid-toolbar');if(!panels)return
    const update=(node:HTMLElement)=>{if(!node.isConnected||!node.getClientRects().length||node.dataset.toolbarGesture)return;const compact=String(node.clientWidth<720);if(node.dataset.toolbarCompact!==compact)node.dataset.toolbarCompact=compact;fitToolbarPanel(node,toolbarSettings);if(boundary.current)updateToolbarSelectionFrames(boundary.current)}
    let frame=0
    const pending=new Set<HTMLElement>()
    const observer=new ResizeObserver(entries=>{for(const entry of entries){const panel=(entry.target as HTMLElement).closest<HTMLElement>('.grid-toolbar');if(panel)pending.add(panel)}if(!frame)frame=requestAnimationFrame(()=>{frame=0;for(const panel of pending)update(panel);pending.clear()})})
    for (const node of panels) {
      update(node)
      observer.observe(node)
      for (const content of node.querySelectorAll<HTMLElement>('[data-toolbar-part],.grid-toolbar-field-content')) {
        // The default counter changes digit width on local scroll. Watch its panel
        // for actual wrapping while avoiding a complete toolbar fit on each row.
        if (localWindow && !designerMode && toolbarLayoutKey === '{}' && content.dataset.toolbarPart === 'counter') continue
        observer.observe(content)
      }
    }
    return ()=>{observer.disconnect();if(frame)cancelAnimationFrame(frame)}
  },[toolbarLayoutKey,title,total,language,headerContent,localWindow,designerMode])
  const selected = (part:GridToolbarPart) => designerMode && designerToolbarSelection.includes(part)
  useLayoutEffect(()=>{if(boundary.current)updateToolbarSelectionFrames(boundary.current)},[designerMode,designerToolbarSelection.join('|'),toolbarLayoutKey,title,total,language,headerContent])
  const adjustingToolbarPanel = designerMode && toolbarSplitter && designerToolbarSelection.includes('header')
  useLayoutEffect(() => {
    if (!adjustingToolbarPanel) return
    const panel = boundary.current?.querySelector<HTMLElement>('.grid-toolbar[data-toolbar-resizable]')
    if (panel) panel.scrollTop = 0
  }, [adjustingToolbarPanel])
  const toolProps = (part:GridToolbarPart, selectable=true) => {
    return {
    'data-designer-tool-selected':selected(part)||undefined,
    tabIndex:designerMode&&selectable?0:undefined,
    onClickCapture:designerMode&&selectable?(event:ReactMouseEvent<HTMLElement>)=>{const target=event.target as Element,root=event.currentTarget.closest<HTMLElement>('.base-grid-boundary');if(target.closest('.grid-toolbar-fixed-control')||target.closest('.laboratory-form-grid')||target.closest('.designer-edge-handle,.grid-tool-move-handle')||target.closest('[data-toolbar-part]')!==event.currentTarget)return;if(root?.dataset.toolbarDragClickPart===part){delete root.dataset.toolbarDragClickPart;return}const pointerModifier=event.currentTarget.dataset.toolbarPointerModifier;delete event.currentTarget.dataset.toolbarPointerModifier;const modified=event.ctrlKey||event.metaKey||pointerModifier==='multi';if(modified){if(event.detail===0&&pointerModifier!=='multi')onDesignerToolbarSelect?.(part,true);return}if(!selected(part)||designerToolbarSelection.length!==1||designerToolbarSelection[0]!==part)onDesignerToolbarSelect?.(part,false)}:undefined,
    onPointerDown:designerMode&&selectable?(event:React.PointerEvent<HTMLElement>)=>{if(event.button!==0)return;if((event.target as Element).closest('.grid-toolbar-fixed-control')||(event.target as Element).closest('.laboratory-form-grid')||(event.target as Element).closest('[data-toolbar-part]')!==event.currentTarget)return;if((event.target as Element).closest('.designer-edge-handle,.grid-tool-move-handle'))return;const current=event.currentTarget,modified=event.ctrlKey||event.metaKey;current.dataset.toolbarPointerModifier=modified?'multi':'single';const marker=current.dataset.toolbarPointerModifier;window.setTimeout(()=>{if(current.dataset.toolbarPointerModifier===marker)delete current.dataset.toolbarPointerModifier},750);const isSelected=selected(part);if(modified&&isSelected){event.preventDefault();event.stopPropagation();onDesignerToolbarSelect?.(part,true);return}const moveSelection=modified?[...designerToolbarSelection,part]:isSelected?designerToolbarSelection:[part];if(modified||!isSelected)onDesignerToolbarSelect?.(part,modified);beginToolbarMove(event,part,toolbarSettings[part],commitToolbarGeometry,moveSelection,toolbarSettings)}:undefined,
    onKeyDown:designerMode&&selectable?(event:React.KeyboardEvent<HTMLElement>)=>{if(event.target!==event.currentTarget)return;toolbarMoveKey(event,part,toolbarSettings[part],commitToolbarGeometry,designerToolbarSelection,toolbarSettings)}:undefined,
    onContextMenu:designerMode&&selectable?(event:ReactMouseEvent<HTMLElement>)=>{if((event.target as Element).closest('.grid-toolbar-fixed-control')||(event.target as Element).closest('.laboratory-form-grid')||(event.target as Element).closest('[data-toolbar-part]')!==event.currentTarget)return;event.preventDefault();event.stopPropagation();onDesignerToolbarContextMenu?.(part,event.clientX,event.clientY,event.ctrlKey||event.metaKey)}:undefined
    }
  }
  const commitToolbarGeometry: typeof onDesignerToolbarChange = onDesignerToolbarChange && ((part, patch, related) => {
    const geometry = (id: GridToolbarPart, change: GridToolbarPartStyle) => anchorToolbarColumnWidth(
      boundary.current?.querySelector<HTMLElement>('[data-toolbar-part="' + id + '"]'), change)
    onDesignerToolbarChange(part, geometry(part, patch), related && Object.fromEntries(Object.entries(related).map(([id, value]) => [id, geometry(id as GridToolbarPart, value!)])))
  })
  const toolHandle = (part:GridToolbarPart) => selected(part) && onDesignerToolbarChange ? <>
    <button type="button" className="grid-tool-move-handle" aria-label={'جابجایی '+toolbarPartLabel(part)} title="جابجایی با موس یا کلید جهت" onClick={event=>{event.preventDefault();event.stopPropagation()}} onPointerDown={event=>beginToolbarMove(event,part,toolbarSettings[part],commitToolbarGeometry,designerToolbarSelection,toolbarSettings)} onKeyDown={event=>toolbarMoveKey(event,part,toolbarSettings[part],commitToolbarGeometry,designerToolbarSelection,toolbarSettings)}>↕</button>
    {designerResizeHandles.map(edge=><button key={edge} type="button" className={'designer-edge-handle designer-edge-'+edge} aria-label={'تغییر اندازه '+toolbarPartLabel(part)+' '+edge} onClick={event=>{event.preventDefault();event.stopPropagation()}} onPointerDown={event=>beginToolbarMove(event,part,toolbarSettings[part],commitToolbarGeometry,designerToolbarSelection,toolbarSettings,edge)} onKeyDown={event=>toolbarMoveKey(event,part,toolbarSettings[part],commitToolbarGeometry,designerToolbarSelection,toolbarSettings,edge)}/>)}
  </> : null
  const toolbarAction = (part: GridToolbarPart) => part === 'reset' ? 'clearFilters' : ['export', 'pdf', 'print'].includes(part) ? part : undefined
  const actionAppearance = (part: GridToolbarPart): CSSProperties => {
    const style = toolbarPartStyle(toolbarSettings[part])
    return { ...style, position: undefined, transform: undefined, color: style.color ?? (part === 'pdf' ? gridToolbarActions.pdfColor : undefined) }
  }
  const renderToolbarPart: RenderGridToolbarPart = (part, content, className) => <div className={className}
    data-toolbar-part={part} data-grid-tool={toolbarAction(part)} {...toolProps(part)}
    style={toolbarAction(part) ? { ...toolbarPartStyle(toolbarSettings[part]), border: 0, padding: 0, background: undefined } : toolbarPartStyle(toolbarSettings[part])}>
    {content}{toolHandle(part)}
  </div>
  const showBulkStatus=Boolean(onBulkDelete)&&!designerMode&&!readOnly&&bulk.multiSelection&&(bulk.selection.size>0||bulk.busy||Boolean(bulk.error))
  const canSplitToolbar = toolbarSplitter && Boolean(onDesignerToolbarChange || (!designerMode && operationalResizeAllowed))
  const resizeToolbarTrack = () => {
    const root = boundary.current
    const panel = root?.querySelector<HTMLElement>('.grid-toolbar-panels > [data-toolbar-part="header"]')
    if (!root || !panel || !tableWrap.current || !canSplitToolbar) return
    const height = panel.getBoundingClientRect().height
    const footerBounds = reportToolbarResizeBounds(panel)
    const minimum = designerMode ? 48 : footerBounds?.minimum ?? 56
    const tableHeight = tableWrap.current.getBoundingClientRect().height
    const available = height + Math.max(0, tableHeight - 80)
    const maximum = footerBounds?.maximum ?? (designerMode ? available : Math.min(600, available))
    const targetHeight = (delta: number) => Math.round(Math.max(minimum, Math.min(maximum, height + delta)))
    return { root, panel, targetHeight, height,
      commit: (next: number) => {
        if (Math.abs(height - next) < 1) return
        if (onDesignerToolbarChange) onDesignerToolbarChange('header', { height: next, heightMode: 'scroll' })
        else personalGrid?.updateLayout(personalGridId, { toolbarHeight: next })
      } }
  }
  const startToolbarSplit = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary) return
    const track = resizeToolbarTrack()
    if (!track || !track.panel.parentElement) return
    event.currentTarget.focus({ preventScroll: true })
    const preview = createDesignerStylePreview(track.root, [track.panel, track.panel.parentElement])
    let height = track.height
    track.panel.dataset.toolbarGesture = 'true'
    captureDesignerVisualPointer(event, (_dx, dy) => {
      height = track.targetHeight(dy)
      track.panel.style.setProperty('--toolbar-overflow', 'auto')
      track.panel.style.minHeight = '0px'
      track.panel.style.height = height + 'px'
      reserveToolbarSpace(track.panel)
    }, preview.restore, () => track.commit(height), () => { delete track.panel.dataset.toolbarGesture })
  }
  const splitLabel = fa ? 'تغییر ارتفاع پنل فیلترها و جدول' : language === 'zh' ? '调整筛选区和表格的高度' : 'Resize filter panel and table'
  const inPanel=(part:GridToolbarPart,panel:GridToolbarPart)=>(toolbarSettings[part]?.panelId??'header')===panel
  const panels=toolbarPanels(toolbarSettings).filter(panel => designerMode || panel === 'header' || Boolean(headerContent?.[panel]) || ['expand','title','counter','search','columns','export','reset','pdf','print'].some(part => (toolbarSettings[part as GridToolbarPart]?.panelId ?? 'header') === panel))
  return <div ref={boundary} data-grid-id={personalGridId} data-report-workspace={reportWorkspace || undefined} data-report-view={reportView?.mode} data-toolbar-layout="laboratory" data-table-tools={designerMode ? undefined : gridToolbarActions.version} className={`base-grid-boundary${expanded ? ' is-expanded' : ''}${readOnly ? ' is-read-only' : ''}`} style={boundaryStyle} onKeyDownCapture={event=>{if(!(event.ctrlKey||event.metaKey)||event.altKey||(event.code!=='KeyA'&&event.key.toLowerCase()!=='a'))return;const target=event.target instanceof Element?event.target:null;if(target?.closest('input,textarea,select,[contenteditable="true"]'))return;if(target?.closest('.base-grid-table td[data-column]')){event.preventDefault();event.stopPropagation();selectAllVisibleGridCells();return}event.preventDefault()}}>
    <div className="grid-toolbar-panels">{panels.map((panel,index)=><Fragment key={panel}>{toolbarSettings[panel]?.placement==='below'&&<span className="grid-toolbar-row-break" aria-hidden="true"/>}<div className={'grid-toolbar'+(panel==='header'&&showBulkStatus?' has-definition-selection':'')} data-toolbar-part={panel} data-designer-scroll={designerMode && !reportView && toolbarSettings[panel]?.heightMode === 'scroll' || undefined} data-toolbar-direction={fa?'rtl':'ltr'} data-report-toolbar-footer={reportWorkspace && toolbarSplitter && panel === 'header' && Boolean(renderToolbarContent) || undefined} data-panel-placement={toolbarSettings[panel]?.placement} data-toolbar-resizable={toolbarSplitter && panel === 'header' || undefined} data-toolbar-free-layout={toolbarSplitter && panel === 'header' && Boolean(renderToolbarContent) || undefined} {...toolProps(panel)} style={{...toolbarPartStyle(toolbarSettings[panel]), ...(toolbarSplitter && panel === 'header' ? { '--toolbar-overflow': toolbarSettings.header?.heightMode === 'fit' && !personalLayout?.toolbarHeight ? 'visible' : 'auto' } as CSSProperties : {}),...(panel==='header'&&reportView?{width:'100%',transform:toolbarPartStyle({...toolbarSettings[panel],x:undefined}).transform}:{}),...(panel==='header'&&!designerMode?{width:'100%',minWidth:0,maxWidth:'100%',minHeight:personalLayout?.toolbarHeight??toolbarSettings[panel]?.height??120,transform:undefined}:{}),height:panel==='header'&&operational?.intrinsicToolbarHeight&&!personalLayout?.toolbarHeight?'auto':panel==='header'?(personalLayout?.toolbarHeight??toolbarSettings[panel]?.height??120):toolbarSettings[panel]?.height??120,direction:'ltr',gridRow:toolbarSettings[panel]?.placement==='below'?index+1:1,flex:panel==='header'&&!designerMode?'1 1 auto':toolbarSettings[panel]?.width?'0 0 auto':'1 1 420px'}}>
      {panel==='header'&&!showBulkStatus&&bulk.error&&<span role="alert">{bulk.error}</span>}
      {panel==='header'&&(showBulkStatus&&<div className="definition-bulk-status" role="status" aria-live="polite">{bulk.selection.size>0&&<span>{bulk.selection.size} {fa?'ردیف انتخاب‌شده':'rows selected'}</span>}{bulk.selection.size>0&&<button type="button" data-definition-bulk-delete disabled={bulk.busy} onClick={()=>void bulk.remove()}>{fa?'حذف انتخاب‌ها':'Delete selected'}</button>}{bulk.busy&&<span>{fa?'در حال بررسی…':'Checking…'}</span>}{bulk.error&&<span role="alert">{bulk.error}</span>}</div>)}
      {toolbarSplitter && designerMode && panel === 'header' && <button type="button" className="grid-toolbar-panel-select grid-toolbar-fixed-control"
        aria-label={fa ? 'انتخاب پنل فیلترها' : language === 'zh' ? '选择筛选面板' : 'Select filter panel'}
        aria-pressed={selected(panel)} onClick={event => {
          event.stopPropagation()
          onDesignerToolbarSelect?.(panel, event.ctrlKey || event.metaKey)
        }}>{selected(panel) ? '✓' : '+'}</button>}
      {toolHandle(panel)}{designerMode&&panel!=='header'&&!['expand','title','counter','search','columns','export','reset','pdf','print'].some(part=>inPanel(part as GridToolbarPart,panel))&&<span className="grid-toolbar-empty">هدر افزوده — اجزا را از «پنل میزبان» به این هدر منتقل کنید.</span>}
      {(headerContent?.[panel] || panel === 'header' && renderToolbarContent) && <div className="grid-toolbar-field-content" data-toolbar-content-for={panel}>{headerContent?.[panel]}{panel === 'header' && renderToolbarContent?.(renderToolbarPart)}</div>}
      {inPanel('expand',panel)&&<div className="grid-expand-slot" data-toolbar-part="expand" {...toolProps('expand')} style={{...toolbarPartStyle(toolbarSettings.expand),border:0,padding:0,background:undefined}}><button type="button" className="grid-expand-toggle" style={{...toolbarPartStyle(toolbarSettings.expand),position:undefined,transform:undefined,width:toolbarSettings.expand?.width,height:toolbarSettings.expand?.height,minHeight:toolbarSettings.expand?.height}} aria-label={expandLabel} title={expandLabel} aria-pressed={expanded} onClick={toggleExpanded}>
        <GridToolbarIcon kind={expanded ? 'restore' : 'expand'} />
      </button>{toolHandle('expand')}</div>}
      {(inPanel('title',panel)||inPanel('counter',panel))&&<div className="grid-title-row">
        <div className="grid-title-area">{inPanel('title',panel)&&<h2 data-toolbar-part="title" {...toolProps('title')} style={toolbarPartStyle(toolbarSettings.title)}>{toolHandle('title')}{title ?? (fa ? 'جدول دادهٔ مصنوعی' : 'Synthetic data table')}</h2>}{inPanel('counter',panel)&&<span data-toolbar-part="counter" {...toolProps('counter')} style={toolbarPartStyle(toolbarSettings.counter)}>{toolHandle('counter')}{fa ? `${total ? range.first + 1 : 0} تا ${Math.min(total, remoteQuery ? range.last : total)} از ${total} رکورد` : `${total ? range.first + 1 : 0}–${Math.min(total, remoteQuery ? range.last : total)} of ${total} records`}</span>}</div>
      </div>}
      {!entryMode&&inPanel('search',panel)&&<div className="grid-search-panel" data-toolbar-part="search" {...toolProps('search',false)} style={{ order: searchOrder, ...toolbarPartStyle(toolbarSettings.search), direction:operationalBehavior.search.reverseResultsPlacement[language] === 'left' ? 'rtl' : 'ltr', borderWidth:0, borderStyle:'none' }} >
        {toolHandle('search')}<label className="grid-search-control" dir={fa ? 'rtl' : 'ltr'} data-toolbar-part="searchInput" {...toolProps('searchInput')} style={{...toolbarPartStyle(toolbarSettings.searchInput),border:0,padding:0,background:undefined}}>{toolHandle('searchInput')}<input style={{...toolbarPartStyle({...toolbarSettings.search,...toolbarSettings.searchInput}),position:undefined,transform:undefined,width:'100%',height:toolbarSettings.searchInput?.height,borderRadius:toolbarSettings.searchInput?.borderRadius??toolbarSettings.search?.borderRadius}} ref={searchInput} type="search" aria-label={fa ? 'جست‌وجو در دادهٔ مصنوعی' : 'Search synthetic data'} value={searchDraft} readOnly={readOnly} onChange={event => setSearchDraft(event.target.value)} placeholder={fa ? 'جست‌وجو… (F1)' : language === 'zh' ? '搜索… (F1)' : 'Search… (F1)'} /></label>
        <span className="grid-search-reverse-slot" dir={fa ? 'rtl' : 'ltr'} data-toolbar-part="searchReverse" {...toolProps('searchReverse')} style={{...toolbarPartStyle(toolbarSettings.searchReverse),border:0,padding:0,background:undefined}}>{toolHandle('searchReverse')}<button type="button" style={{...toolbarPartStyle(toolbarSettings.searchReverse),transform:undefined}} className="grid-search-reverse" aria-label={fa ? `وارونه‌سازی نتیجهٔ جست‌وجو: ${reverseSearch ? 'فعال' : 'غیرفعال'}` : `Reverse search results: ${reverseSearch ? 'on' : 'off'}`} title={fa ? `وارونه‌سازی نتیجهٔ جست‌وجو: ${reverseSearch ? 'فعال' : 'غیرفعال'}` : `Reverse search results: ${reverseSearch ? 'on' : 'off'}`} aria-pressed={reverseSearch} disabled={readOnly || !searchDraft.trim()} onClick={() => setReverseSearch(value => !value)}>
          <ReverseDirectionIcon search/>
          <span className="grid-search-reverse-state" aria-hidden="true">{reverseSearch ? '✓' : ''}</span>
        </button></span>
        <div className="grid-search-options" dir={fa ? 'rtl' : 'ltr'} data-toolbar-part="searchOptions" {...toolProps('searchOptions',false)} style={toolbarPartStyle(toolbarSettings.searchOptions)} role="group" aria-label={fa ? 'روش جست‌وجو' : 'Search mode'}>
          {toolHandle('searchOptions')}{(['startsWith', 'contains', 'exact'] as const).map(mode => { const active = searchMode === mode; return <label key={mode} className={active?'is-active-search-mode':undefined} data-search-active={active} data-toolbar-part={'searchOption:'+mode} {...toolProps(('searchOption:'+mode) as GridToolbarPart)} style={{...toolbarPartStyle(toolbarSettings[('searchOption:'+mode) as GridToolbarPart]),fontWeight:active?700:400}}>{toolHandle(('searchOption:'+mode) as GridToolbarPart)}<input type="radio" name={`laboratory-grid-search-mode-${radioGroupId}`} checked={active} aria-checked={active} disabled={readOnly} onChange={event => { if (event.currentTarget.checked) setSearchMode(mode) }} />{fa ? mode === 'startsWith' ? 'از ابتدای واژه یا عدد' : mode === 'contains' ? 'هر جای مقدار' : 'تطبیق کامل' : mode === 'startsWith' ? 'From word start' : mode === 'contains' ? 'Anywhere' : 'Exact match'}</label> })}
        </div>
      </div>}
      {inPanel('export',panel) && operationalBehavior.gridExport.enabled && renderToolbarPart('export', <>
        <button type="button" className="grid-export-toggle" aria-label={exportLabel} title={exportLabel}
          style={actionAppearance('export')} disabled={!designerMode && !toolbarAvailability.output} aria-busy={exporting} onClick={() => { if (!exporting && (designerMode || toolbarAvailability.output)) void exportGrid() }}><GridToolbarIcon kind="excel" /></button>
        <span className="grid-export-status" role="status" aria-live="polite">{exportStatus}</span>
      </>, 'grid-export-slot')}
      {inPanel('reset',panel) && renderToolbarPart('reset', <>
        <button type="button" className="grid-export-toggle" aria-label={resetLabel} title={resetLabel}
          style={actionAppearance('reset')} aria-keyshortcuts={operational?.clearColumnFilters ? 'F8' : undefined} disabled={!designerMode && !toolbarAvailability.clearFilters}
          data-active={filterCount > 0 || undefined} onClick={() => { if (toolbarAvailability.clearFilters) resetColumnFilters() }}><GridToolbarIcon kind="reset" /></button>
        {filterCount > 0 && <span className="grid-filter-count" aria-label={fa ? filterCount+' ستون فیلترشده' : filterCount+' filtered columns'}>{filterCount.toLocaleString(fa ? 'fa' : 'en')}</span>}
      </>, 'grid-clear-filters-slot')}
      {inPanel('pdf',panel) && renderToolbarPart('pdf',
        <button type="button" className="grid-export-toggle" aria-label={fa ? 'دریافت PDF' : 'Download PDF'}
          title={fa ? 'دریافت PDF' : 'Download PDF'} style={actionAppearance('pdf')}
          disabled={!designerMode && !toolbarAvailability.output} onClick={() => { if (toolbarAvailability.output) void exportGrid('pdf') }}><GridToolbarIcon kind="pdf" /></button>, 'grid-pdf-slot')}
      {inPanel('print',panel) && renderToolbarPart('print',
        <button type="button" className="grid-export-toggle" aria-label={fa ? 'چاپ سند' : 'Print document'}
          title={fa ? 'چاپ سند' : 'Print document'} style={actionAppearance('print')} disabled={!designerMode && !onPrintDocument && !toolbarAvailability.output}
          onClick={() => { if (onPrintDocument) onPrintDocument(); else if (toolbarAvailability.output) void exportGrid('print') }}><GridToolbarIcon kind="print" /></button>, 'grid-export-slot grid-print-slot')}
      {inPanel('columns',panel)&&<div className="grid-columns-slot" data-toolbar-part="columns" {...toolProps('columns')} style={{...toolbarPartStyle(toolbarSettings.columns),border:0,padding:0,background:undefined}}>{toolHandle('columns')}<details ref={columnDetails} style={expandedColumnsStyle} onToggle={event=>{if(event.currentTarget.open){const r=event.currentTarget.getBoundingClientRect();const desired=Math.min(window.innerHeight*.55,columns.length*34+16),below=window.innerHeight-r.bottom-8,above=r.top-8,useBelow=below>=desired||below>=above,maxHeight=Math.max(40,Math.min(desired,useBelow?below:above));setColumnPopup({left:Math.max(8,Math.min(window.innerWidth-260,r.right-250)),top:useBelow?r.bottom+4:Math.max(8,r.top-maxHeight-4),maxHeight})}else setColumnPopup(null)}}><summary aria-label={columnsLabel} title={columnsLabel} style={{...toolbarPartStyle(toolbarSettings.columns),transform:undefined,width:toolbarSettings.columns?.width?'100%':undefined}}><GridToolbarIcon kind="columns" /></summary>{columnPopup&&createPortal(<div ref={columnPopupRef} style={{left:columnPopup.left,top:columnPopup.top,maxHeight:columnPopup.maxHeight}} className="grid-column-visibility-list" role="group" aria-label={fa?'نمایش ستون‌ها':'Column visibility'}>{columns.map(column => <label key={column.id}><input type="checkbox" checked={column.visible} disabled={Boolean(operational?.initialColumnPreferences && column.visible && visible.length === 1)} onChange={() => toggleColumnVisibility(column.id,column.visible)} /><span>{column.label}</span></label>)}{operational?.initialColumnPreferences&&<button type="button" onClick={()=>setColumns(initialColumns.map(column=>({...column,visible:true})))}>{fa?'حالت پیش‌فرض':'Reset columns'}</button>}</div>,document.body)}</details></div>}
      {designerMode&&designerToolbarSelection.length>1&&<div className="grid-toolbar-multiselection-frame" data-toolbar-selection-parts={JSON.stringify(designerToolbarSelection)} aria-hidden="true" hidden/>}
    </div></Fragment>)}</div>
    {canSplitToolbar && <button type="button" className="base-form-splitter grid-toolbar-splitter"
      aria-label={splitLabel} title={splitLabel} aria-keyshortcuts="ArrowUp ArrowDown" onPointerDown={startToolbarSplit}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        event.stopPropagation()
        const track = resizeToolbarTrack()
        if (track) track.commit(track.targetHeight(event.key === 'ArrowUp' ? -8 : 8))
      }}><span /></button>}
    {onBulkDelete&&!designerMode&&!readOnly&&!showBulkStatus&&(bulk.selection.size>0||(!operational?.bulkSelectionOnly&&Boolean(selectedRow)))&&<button hidden type="button" data-definition-bulk-delete disabled={bulk.busy} onClick={()=>void deleteGridSelection()}/>}
    <div ref={tableWrap} dir="rtl" className={`base-grid-table-wrap${windowed ? ' base-grid-virtual-wrap' : ''}`} onKeyDownCapture={event=>{if((event.target as Element).closest('[data-grid-filter-owner]'))return;if(event.key==='Delete'&&onBulkDelete&&!operational?.bulkSelectionOnly&&!readOnly&&!designerMode&&!bulk.selection.size&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!(event.target as Element).closest('input,textarea,select,button,[contenteditable="true"]')){event.preventDefault();event.stopPropagation();void deleteGridSelection();return}bulk.keyDown(event)}} data-definition-bulk-active={onBulkDelete&&(bulk.selection.size>0||(!operational?.bulkSelectionOnly&&Boolean(selectedRow)))||undefined} data-virtual-metrics={activeCache ? JSON.stringify({ requests: activeCache.metrics.requests, peakConcurrent: activeCache.metrics.peakConcurrent, cachedPages: activeCache.cacheSize, loads: activeCache.metrics.completed }) : undefined} tabIndex={readOnly ? undefined : 0} onKeyDown={event => {
      if (readOnly || designerMode || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !['ArrowUp','ArrowDown'].includes(event.key)) return
      if ((event.target as HTMLElement).closest('input,textarea,select,button,a,[contenteditable="true"],thead')) return
      event.preventDefault(); event.stopPropagation()
      if (!total) return
      const currentIndex = remoteQuery ? selectedIndex.current : filtered.findIndex((row, index) => String((row as { id?: unknown }).id ?? index) === selectedRow)
      const anchor = pendingNavigation.current?.index ?? (currentIndex === null || currentIndex < 0 ? null : currentIndex)
      const index = anchor === null ? (event.key === 'ArrowDown' ? 0 : total - 1) : Math.max(0, Math.min(total - 1, anchor + (event.key === 'ArrowDown' ? 1 : -1)))
      pendingNavigation.current = { index, queryKey }
      revealNavigationRow(index)
      setLocalNavigation(current => current + 1)
    }} aria-label={fa ? 'ردیف‌های جدول' : 'Table rows'} onScroll={windowed || designerMode ? event => {
      const wrap = event.currentTarget
      if (designerMode) designerScroll.current = { ...readColumnScroll(wrap), order: visibleOrder, tableRtl }
      if (windowed) {
        const top = wrap.scrollTop
        setViewport(current => current.top === top || (localWindow && Math.floor(current.top / rowHeight) === Math.floor(top / rowHeight))
          ? current : { ...current, top })
      }
    } : undefined}>
      <ExcelGridFilterScope key={resetRequest} onReset={designerMode || readOnly ? undefined : () => {
        if (operational?.clearColumnFilters) { resetColumnFilters(); return }
        setFilters({}); setSearchDraft(''); setReverseSearch(false)
        setSearchQuery({text:'', mode:searchMode, reverse:false}); setCellMenu(null)
      }}>
        <table className={`person-table excel-grid base-grid-table${designerMode ? ' is-designer-mode' : ''}`} dir={fa ? 'rtl' : 'ltr'} aria-rowcount={windowed ? remoteQuery && activeCache?.total === undefined ? -1 : total + 1 : undefined} style={{ width: fillsAvailableWidth ? '100%' : reportTableWidth, minWidth: reportTableWidth, tableLayout: 'fixed', marginLeft: tableRtl?'auto':0, marginRight: tableRtl?0:'auto', ...(remoteQuery ? { '--virtual-row-height': `${rowHeight}px` } as CSSProperties : {}) }}>
          <colgroup>{visible.map(column => <col key={column.id} style={{ width: column.width * reportWidthScale }} />)}</colgroup>
          <thead ref={tableHeader} tabIndex={resizeHeader ? 0 : undefined} aria-label={resizeHeader ? (fa ? 'تغییر ارتفاع سرستون: با موس لبهٔ پایین را بکشید؛ بالا و پایین ارتفاع و چپ و راست عرض ستون را تغییر می‌دهند.' : 'Resize the header: drag its bottom edge; arrows change height or column width.') : undefined} style={resizeHeader ? { height: operationalResizeAllowed && !designerMode ? personalLayout?.headerHeight ?? designerHeaderHeight : designerHeaderHeight } : undefined} onPointerDown={startHeaderHeightResize} onPointerMove={moveHeaderHeightResize} onPointerUp={endHeaderHeightResize} onPointerCancel={endHeaderHeightResize} onKeyDown={handleDesignerHeaderKeys}><tr style={resizeHeader ? { height: operationalResizeAllowed && !designerMode ? personalLayout?.headerHeight ?? designerHeaderHeight : designerHeaderHeight } : undefined}>{visible.map(column => {
            const style = designerHeaderStyles?.[column.id]
            const decoration = [style?.underline ? 'underline' : '', style?.strikeThrough ? 'line-through' : ''].filter(Boolean).join(' ')
            return <ExcelGridColumnHeader key={column.id} column={column} rows={searchableRows} locale={language} language={language} direction={fa ? 'rtl' : 'ltr'} filter={filters[column.id]} sort={sort} filterPopupFontSize={filterPopupFontSize} onSort={readOnly ? () => undefined : setSort} loadFilterValues={queryServer ? query => loadFilterValues(column.id, query) : undefined} onApplyFilter={readOnly ? () => undefined : filter => applyFilter(column.id, filter)} titleProps={{ style: { textAlign:style?.textAlign, width:'100%', fontWeight: style?.bold === undefined ? undefined : style.bold ? 700 : 400, fontStyle: style?.italic === undefined ? undefined : style.italic ? 'italic' : 'normal', textDecorationLine: decoration || undefined, textDecorationStyle: style?.underline === 'double' ? 'double' : undefined, verticalAlign: style?.script === 'superscript' ? 'super' : style?.script === 'subscript' ? 'sub' : undefined, color: style?.textColor, fontFamily: style?.fontFamily ? gridFontFamily(style.fontFamily) : undefined, fontSize: style?.fontSize ? `${style.script ? style.fontSize * 0.75 : style.fontSize}px` : undefined } }} thProps={{ 'data-column': column.id, className: [sort?.some(item => item.id === column.id) ? 'is-sorted' : '', designerMode && designerSelectedColumnIds.includes(column.id) ? 'is-designer-column-selected' : ''].filter(Boolean).join(' ') || undefined, title: designerMode ? (fa ? 'برای انتخاب چند ستون Ctrl یا Command را نگه دارید و سرستون را کلیک کنید.' : 'Ctrl/Command-click headers to select multiple columns.') : undefined, style: { '--lab-header-bg': style?.backgroundColor, '--lab-header-text': style?.textColor, borderColor: style?.borderColor, verticalAlign: style?.verticalTextAlign === 'center' ? 'middle' : style?.verticalTextAlign } as CSSProperties, onClickCapture: designerMode ? event => { const target=event.target as HTMLElement;if(target.closest('.header-height-handle'))return; event.preventDefault(); event.stopPropagation(); const focusTarget=target.closest<HTMLElement>('.base-grid-resizer')??event.currentTarget.querySelector<HTMLButtonElement>('.column-title'); focusTarget?.focus({preventScroll:true}); onDesignerColumnSelect?.(column.id, event.ctrlKey || event.metaKey) } : undefined, onContextMenu: designerMode ? event => { event.preventDefault(); event.stopPropagation(); onDesignerContextMenu?.('header', column.id, event.clientX, event.clientY, event.ctrlKey || event.metaKey) } : undefined }} resizer={readOnly && !designerMode && !operationalResizeAllowed ? undefined : <><span className="base-grid-resizer" tabIndex={0} role="separator" aria-orientation="vertical" aria-label={fa ? `تغییر عرض ستون ${column.label}` : `Resize column ${column.label}`} aria-valuenow={column.width} aria-valuemin={column.minWidth ?? 80} onPointerDown={event => resize(column.id, event)} />{resizeHeader&&<span className="header-height-handle" role="separator" aria-label={fa ? 'تغییر ارتفاع سرستون با موس' : 'Resize table header'} onPointerDown={startHeaderHeightResize}/>}</>} />
          })}</tr></thead>
          <tbody ref={localDataBody}>
            {(() => {
              const spacer = (start: number, end: number) => end > start
                ? <tr key={`spacer-${start}-${end}`} className="base-grid-virtual-spacer" aria-hidden="true">
                    <td colSpan={visible.length} style={{ height: (end - start) * rowHeight }} />
                  </tr>
                : null
              const renderRow = (row: Row | undefined, index: number, offset: number) => {
                const rowPage = Math.floor(index / VIRTUAL_PAGE_SIZE) + 1
                const error = activeCache?.error(rowPage)
                const key = String((row as { id?: unknown } | undefined)?.id ?? index)
                return <tr ref={windowed && offset === 0 ? firstRow : undefined} key={remoteQuery ? index : key} data-row-index={index} data-grid-index={remoteQuery ? index : undefined} aria-rowindex={windowed ? index + 2 : undefined} aria-busy={!row || undefined} data-record-id={row ? key : undefined} aria-selected={onBulkDelete&&bulk.selection.size?bulk.selection.has(key):selectedRow===key} className={`${remoteQuery ? 'base-grid-virtual-row ' : ''}${index % 2 ? 'is-alternate' : ''}${(onBulkDelete&&bulk.selection.size?bulk.selection.has(key):selectedRow===key) ? ' is-selected' : ''}${bulk.blocked.has(key)?' bulk-delete-blocked':' '}`} onClick={row && !readOnly ? event => { if(bulk.busy)return; tableWrap.current?.focus({ preventScroll: true }); if(onBulkDelete&&!designerMode){void bulk.select({id:key,record:row},index,event);if(event.ctrlKey||event.metaKey||event.shiftKey){event.preventDefault();return;}} setSelectedCells([]); setSelectionAnchor(null); setCellMenu(null); selectedIndex.current = index; pendingNavigation.current = null; setSelectedRow(key); onRowSelectionChange?.(row) } : undefined} onDoubleClick={row && !readOnly ? () => onRowDoubleClick?.(row) : undefined}>
                  {!row && error ? <td colSpan={visible.length} title={error}>{index === Math.max(range.start, (rowPage - 1) * VIRTUAL_PAGE_SIZE) && <button className="base-grid-page-retry" type="button" onClick={() => activeCache?.retry(rowPage)}>{fa ? 'دریافت نشد؛ تلاش مجدد' : 'Unable to load; retry'}</button>}</td> : visible.map((column, columnIndex) => {
                    if (!row) return <td key={column.id}><span className="base-grid-row-placeholder" aria-hidden="true">…</span></td>
                    const cell = makeSelectedCell(row, key, index, column)
                    const isSelected = selectedCells.some(item => item.key === cell.key)
                    const style = designerColumnStyles?.[column.id]
                    const decoration = [style?.underline ? 'underline' : '', style?.strikeThrough ? 'line-through' : ''].filter(Boolean).join(' ')
                    const rowSpan = offset < 0 ? undefined : spans?.get(column.id)?.[localWindow?offset:index]
                    if (rowSpan === 0) return null
                    const lastRow = index + (rowSpan ?? 1) - 1
                    return <td key={column.id} data-column={column.id} onPointerEnter={onCellPointerEnter ? () => onCellPointerEnter(row,column.id) : undefined} rowSpan={rowSpan && rowSpan > 1 ? rowSpan : undefined} data-group-end={((endColumn < 0 || columnIndex < endColumn) && endOfGroups?.has(lastRow)) || undefined} data-bill-group-end={endOfBills?.has(lastRow) || undefined} style={{...(configuredRowHeight && (!rowSpan || rowSpan===1) ? {height:configuredRowHeight} : {}),...(presentationStyles ? { textAlign: style?.textAlign, verticalAlign: style?.verticalTextAlign === 'center' ? 'middle' : style?.verticalTextAlign, color: style?.textColor, backgroundColor: style?.backgroundColor, fontFamily: style?.fontFamily ? gridFontFamily(style.fontFamily) : undefined, fontSize: style?.fontSize ? `${style.fontSize}px` : undefined, fontWeight: style?.bold === undefined ? undefined : style.bold ? 700 : 400, fontStyle: style?.italic === undefined ? undefined : style.italic ? 'italic' : 'normal', textDecorationLine: decoration || undefined, textDecorationStyle: style?.underline === 'double' ? 'double' : undefined } : {})}} className={[column.multiline ? 'is-multiline' : '', isSelected ? 'is-cell-selected' : '', presentationStyles && style?.bold ? 'is-designer-bold' : ''].filter(Boolean).join(' ') || undefined} aria-selected={isSelected || undefined} title={readOnly ? undefined : fa ? 'کلیک برای انتخاب ردیف؛ راست‌کلیک برای انتخاب سلول و عملیات آن. Ctrl یا Shift همراه راست‌کلیک برای انتخاب چند سلول.' : 'Click to select a row; right-click for cell actions. Ctrl/Shift-right-click selects multiple cells.'} onClick={undefined} onContextMenu={readOnly && !designerMode ? undefined : event => openCellMenu(cell, event)}><span style={presentationStyles && style?.script ? { verticalAlign: style.script === 'superscript' ? 'super' : 'sub', fontSize: '0.75em' } : undefined}>{renderCell ? renderCell(row, column.id) : gridDisplayValue(cell.value)}</span></td>
                  })}
                </tr>
              }
              const rows = (remoteQuery ? Array.from({ length: range.end - range.start }, (_, offset) => ({ row: activeCache?.row(range.start + offset), index: range.start + offset })) : windowRows.map((row, offset) => ({ row, index:localWindow?range.start+offset:offset }))).map(({ row, index }, offset) => renderRow(row, index, offset))
              if (!windowed) return rows
              const end = localWindow ? total : activeCache?.total ?? VIRTUAL_PAGE_SIZE
              // Keep the active editor mounted, even when it is outside the visible slice.
              return [
                ...(retainedBefore ? [spacer(0, editIndex), renderRow(filtered[editIndex], editIndex, -1), spacer(editIndex + 1, range.start)] : [spacer(0, range.start)]),
                ...rows,
                ...(retainedAfter ? [spacer(range.end, editIndex), renderRow(filtered[editIndex], editIndex, -1), spacer(editIndex + 1, end)] : [spacer(range.end, end)]),
              ]
            })()}
            {(remoteQuery ? activeCache?.total === 0 : !fillLocalBlankRows && filtered.length === 0) && <tr><td colSpan={visible.length}>{fa ? 'رکوردی یافت نشد.' : 'No records found.'}</td></tr>}
          </tbody>
          {fillLocalBlankRows&&!windowed&&blankRows.count>0&&<tbody aria-hidden="true" data-grid-blank-rows>
            {Array.from({length:blankRows.count},(_,index)=><tr key={index} className={(filtered.length+index)%2?'is-alternate':undefined}>
              {visible.map(column=><td key={column.id} data-column={column.id} style={{height:blankRows.height}}/>)}
            </tr>)}
          </tbody>}
        </table>
      </ExcelGridFilterScope>
    </div>
    {!readOnly && cellMenu && createPortal(<div ref={cellMenuRef} className="base-grid-cell-context-menu" role="menu" dir={fa ? 'rtl' : 'ltr'} style={{ ...appearanceStyle, left: cellMenu.left, top: cellMenu.top }} onPointerDown={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}>
      <strong>{cellMenu.selectedCells.length > 1 ? (fa ? `${cellMenu.selectedCells.length} سلول انتخاب‌شده` : `${cellMenu.selectedCells.length} selected cells`) : `${cellMenu.activeCell.columnLabel}: ${gridValueLabel(cellMenu.activeCell.value)}`}</strong>
      {rowActions && cellMenu.selectedCells.length === 1 && menuRow && rowActions(menuRow).map(action => <button key={action.id} type="button" role="menuitem" onClick={() => {setCellMenu(null);action.run()}}>{action.label}</button>)}
      <button type="button" role="menuitem" onClick={() => { void copyCellsToClipboard(cellMenu.selectedCells); setCellMenu(null) }}>{cellMenu.selectedCells.length > 1 ? (fa ? 'کپی سلول‌های انتخاب‌شده' : 'Copy selected cells') : (fa ? 'کپی سلول' : 'Copy cell')}</button>
      {showMenuFilters && <><button type="button" role="menuitem" onClick={() => filterSelection(cellMenu, 'include')}>{cellMenu.selectedCells.length > 1 ? (fa ? 'فقط مقادیر انتخاب‌شده' : 'Filter to selected values') : (fa ? 'فقط همین مقدار' : 'Filter to this value')}</button>
      <button type="button" role="menuitem" onClick={() => filterSelection(cellMenu, 'exclude')}>{cellMenu.selectedCells.length > 1 ? (fa ? 'به‌جز مقادیر انتخاب‌شده' : 'Exclude selected values') : (fa ? 'به‌جز همین مقدار' : 'Exclude this value')}</button>
      {cellMenu.selectedCells.length === 1 && cellMenu.activeCell.value !== null && cellMenu.activeCell.value !== undefined && String(cellMenu.activeCell.value).length > 0 && <button type="button" role="menuitem" onClick={() => filterCellContains(cellMenu)}>{fa ? 'شامل این متن' : 'Contains this text'}</button>}
      <button type="button" role="menuitem" onClick={() => sortByCell(cellMenu, 'asc')}>{fa ? 'مرتب‌سازی صعودی' : 'Sort ascending'}</button>
      <button type="button" role="menuitem" onClick={() => sortByCell(cellMenu, 'desc')}>{fa ? 'مرتب‌سازی نزولی' : 'Sort descending'}</button></>}
    </div>, document.body)}
  </div>
}
