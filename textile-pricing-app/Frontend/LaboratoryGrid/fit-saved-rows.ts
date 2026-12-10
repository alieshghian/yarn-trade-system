import { defaultInlineGap, equalizeRowGaps, inlineGeometry, minimumPixels, tracks, type PositionedField } from './exora/layoutGeometry'

type RowBox = { id: string; row: number; start: number; width: number }

export function useUniformRowGap(fields: PositionedField[]) {
  return fields.some(field => field.group === 'main' && field.equalizeInline)
}

export function spaceFormRows(rows: RowBox[][]): RowBox[][] {
  const metadata = new Set(['production-analysis-date', 'production-analysis-number'])
  const regular = rows.filter(row => row.length > 1 && !row.every(box => metadata.has(box.id)))
    .sort((a, b) => a[0].row - b[0].row)
  const reference = regular.find(row => row.length > 2) ?? regular[0]
  if (!reference) return rows
  const span = (row: RowBox[]) => row.at(-1)!.start + row.at(-1)!.width - row[0].start
  const sumWidths = (row: RowBox[]) => row.reduce((sum, box) => sum + box.width, 0)
  const floor = (box: RowBox) => Math.min(box.width, minimumPixels(box.id))
  const mean = (span(reference) - sumWidths(reference)) / (reference.length - 1)
  const gap = Math.max(0, Math.min(mean, ...regular.map(row =>
    (span(row) - row.reduce((sum, box) => sum + floor(box), 0)) / (row.length - 1))))
  return rows.map(row => {
    if (!regular.includes(row)) return row
    const total = sumWidths(row)
    const change = span(row) - gap * (row.length - 1) - total
    const stretchable = change < 0 ? row.reduce((sum, box) => sum + box.width - floor(box), 0) : total
    let start = row[0].start
    return row.map(box => {
      const share = (change < 0 ? box.width - floor(box) : box.width) / (stretchable || 1)
      const width = box.width + change * share
      const placed = {...box, start, width}
      start += width + gap
      return placed
    })
  })
}

export function fitSavedRows(fields: PositionedField[], width: number) {
  const { gutter, offsets } = inlineGeometry(fields,width)
  const rows = new Map<number, PositionedField[]>()
  const placements = new Map<string, RowBox>()
  const uniform = useUniformRowGap(fields)
  const fittedRows: RowBox[][] = []
  let minimum = 0

  for (const field of fields) {
    if (field.hidden || field.width === tracks) continue
    const peers = rows.get(field.row) ?? []
    peers.push(field)
    rows.set(field.row, peers)
  }

  for (const peers of rows.values()) {
    const boxes = peers.sort((a, b) => a.start - b.start).map(field => ({
      id: field.id, row: field.row,
      start: field.start * width / tracks + (offsets.get(field.id) ?? 0),
      width: Math.max(0, field.width * width / tracks - gutter),
      minimum: minimumPixels(field.id),
    }))
    const required = boxes.reduce((sum, box) => sum + box.minimum, 0)
    const gap = Math.min(defaultInlineGap, gutter)
    const rowMinimum = required + (boxes.length - 1) * gap
    minimum = Math.max(minimum, rowMinimum)
    const needsFit = boxes.some(box => box.width + 0.5 < box.minimum)
    if (!needsFit) {
      if (uniform) fittedRows.push(boxes)
      continue
    }

    // Keep saved row membership and order. Reclaim gaps and surplus width within this row only.
    const preferred = boxes.map(box => Math.max(box.width, box.minimum))
    const surplus = preferred.reduce((sum, value, index) => sum + value - boxes[index].minimum, 0)
    const spare = Math.max(0, width - rowMinimum)
    const ratio = surplus ? Math.min(1, spare / surplus) : 0
    const widths = boxes.map((box, index) => box.minimum + (preferred[index] - box.minimum) * ratio)
    let remaining = widths.reduce((sum, value) => sum + value, 0) + (boxes.length - 1) * gap
    let edge = 0
    const fitted=boxes.map((box, index) => {
      const start = Math.max(edge, Math.min(box.start, width - remaining))
      edge = start + widths[index] + gap
      remaining -= widths[index] + gap
      return {id:box.id,row:box.row,start,width:widths[index]}
    })
    if (uniform) fittedRows.push(fitted)
    else for (const box of peers.some(field=>field.equalizeInline)?equalizeRowGaps(fitted):fitted) placements.set(box.id,box)
  }
  if (uniform) for (const row of spaceFormRows(fittedRows)) for (const box of row) placements.set(box.id,box)
  return { minimum: Math.ceil(minimum), placements }
}
