import { bottomOf, fieldGroupRect, rightOf, translateCanvasField, type DesignerCanvas, type DesignerCanvasField } from '../components/base-form/designer.ts'

const date = (left: number, top: number) => ({
  label: { left: left + 368, top, width: 36, height: 34 },
  input: { left, top, width: 362, height: 34 },
})
const check = (left: number, labelWidth: number) => ({
  label: { left: left - labelWidth - 5, top: 56, width: labelWidth, height: 24 },
  input: { left, top: 56, width: 24, height: 24 },
})

export const stockMovementFiltersCanvas: DesignerCanvas = {
  width: 1215,
  height: 146,
  fields: {
    dateRangeEnabled: check(1175, 58),
    dateFrom: date(704, 40),
    dateTo: date(704, 92),
    incoming: check(281, 40),
    outgoing: check(179, 40),
  },
}

/** Recover stale/off-canvas positions for display, keeping the draft and control sizes intact. */
export function fitStockMovementFilters(canvas: DesignerCanvas, width: number, rtl: boolean, ids: readonly string[], alignApprovedDateRange = false) {
  // The range captions keep half of their authored clearance from the input.
  const compactLabels = { ...canvas.fields }
  for (const id of ['dateFrom', 'dateTo']) {
    const field = compactLabels[id]
    if (!field) continue
    const { input, label } = field
    const gap = label.left >= rightOf(input) ? label.left - rightOf(input)
      : rightOf(label) <= input.left ? rightOf(label) - input.left : 0
    const widening = alignApprovedDateRange ? Math.max(0, 352 - input.width) : 0
    compactLabels[id] = {
      ...field,
      input: { ...input, left: input.left - widening, width: input.width + widening },
      label: { ...label, left: label.left - (alignApprovedDateRange ? gap * 0.75 : gap / 2) },
    }
  }
  // Older range layouts can put the checkbox label over an endpoint caption.
  // Keep the label and checkbox together and reserve a gap from the date controls.
  let range = compactLabels.dateRangeEnabled
  const from = compactLabels.dateFrom?.input, to = compactLabels.dateTo?.input
  if (range && from && to && alignApprovedDateRange) {
    const datesCenter = (from.top + from.height / 2 + to.top + to.height / 2) / 2
    range = translateCanvasField(range, 0, datesCenter - range.label.top - range.label.height / 2)
    compactLabels.dateRangeEnabled = range
  }
  if (range) {
    const rangeBounds = fieldGroupRect(range)
    const clearance = ['dateFrom', 'dateTo'].flatMap(id => {
      const date = compactLabels[id]
      if (!date) return []
      const bounds = fieldGroupRect(date)
      return bounds.top < bottomOf(rangeBounds) && rangeBounds.top < bottomOf(bounds) &&
        bounds.left < rightOf(rangeBounds) && rangeBounds.left < rightOf(bounds)
        ? [rightOf(bounds) - rangeBounds.left + 6] : []
    })
    if (clearance.length) compactLabels.dateRangeEnabled = translateCanvasField(range, Math.max(...clearance), 0)
  }
  canvas = { ...canvas, fields: compactLabels }
  const fields = ids.filter(id => canvas.fields[id]).map(id => ({ id, bounds: fieldGroupRect(canvas.fields[id]) }))
  const inset = 6
  const preferred = rtl ? width - canvas.width : 0
  const clampShift = (left: number, right: number, shift: number) =>
    Math.min(width - inset - right, Math.max(inset - left, shift))
  const left = Math.min(...fields.map(field => field.bounds.left))
  const right = Math.max(...fields.map(field => rightOf(field.bounds)))
  if (!fields.length || left + preferred >= inset && right + preferred <= width - inset) {
    return { canvas: { ...canvas, width, centeredFieldIds: ids.slice() },
      shift: fields.length ? preferred : 0, overflowing: false }
  }

  // Bring the dates back together while keeping other visible fields in place.
  const dates = fields.filter(field => ['dateFrom', 'dateTo', 'dateRange', 'dateRangeEnabled'].includes(field.id))
  const dateLeft = Math.min(...dates.map(field => field.bounds.left))
  const dateRight = Math.max(...dates.map(field => rightOf(field.bounds)))
  const dateShift = dates.length && dateRight - dateLeft <= width - inset * 2
    ? clampShift(dateLeft, dateRight, preferred) : undefined
  const fitted = { ...canvas.fields }
  for (const { id, bounds } of fields) {
    const shift = dateShift !== undefined && dates.some(date => date.id === id)
      ? dateShift : clampShift(bounds.left, rightOf(bounds), preferred)
    fitted[id] = translateCanvasField(canvas.fields[id], shift, 0)
  }
  if (dateShift === undefined && fitted.dateFrom && fitted.dateTo) {
    const from = fieldGroupRect(fitted.dateFrom), to = fieldGroupRect(fitted.dateTo)
    if (from.left < rightOf(to) && to.left < rightOf(from) && from.top < bottomOf(to) && to.top < bottomOf(from)) {
      const room = Math.max(0, (width - inset * 2 - 8) / 2)
      const place = (field: DesignerCanvasField, left: number) => {
        const bounds = fieldGroupRect(field)
        const scale = Math.min(1, room / Math.max(1, bounds.width))
        return Object.fromEntries(Object.entries(field).map(([key, rect]) => [key, {
          ...rect, left: left + (rect.left - bounds.left) * scale, width: rect.width * scale
        }])) as DesignerCanvasField
      }
      const fromOnRight = canvas.fields.dateFrom.input.left > canvas.fields.dateTo.input.left
      fitted.dateFrom = place(fitted.dateFrom, fromOnRight ? inset + room + 8 : inset)
      fitted.dateTo = place(fitted.dateTo, fromOnRight ? inset : inset + room + 8)
    }
  }
  return { canvas: { ...canvas, width, fields: fitted, centeredFieldIds: undefined }, shift: 0, overflowing: false }
}

export const stockMovementPresentation = {
  tableId: 'trade-stock-movements',
  filtersSectionId: 'stock-ledger-filters',
  title: 'گردش موجودی',
  colors: { title: '#a0b51a', toolbar: '#f7e18a', incoming: '#d8efcf', outgoing: '#f9e3d8' },
  columns: [
    { id: 'date', label: 'تاریخ ورود یا خروج', type: 'date', width: 160 },
    { id: 'reference', label: 'شماره فاکتور / سند', type: 'text', width: 155 },
    { id: 'documentDate', label: 'تاریخ سند', type: 'date', width: 115 },
    { id: 'warehouse', label: 'انبار', type: 'text', width: 95 },
    { id: 'color', label: 'رنگ', type: 'text', width: 90 },
    { id: 'incoming', label: 'ورود (کیلوگرم)', type: 'number', width: 125 },
    { id: 'outgoing', label: 'خروج (کیلوگرم)', type: 'number', width: 125 },
    { id: 'balance', label: 'مانده (کیلوگرم)', type: 'number', width: 135 },
  ],
} as const

export const isStockMovementToggle = (field?: { id: string; sectionId?: string }) =>
  field?.sectionId === stockMovementPresentation.filtersSectionId && ['incoming', 'outgoing', 'dateRangeEnabled'].includes(field.id)
