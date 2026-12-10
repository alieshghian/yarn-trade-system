import { defaultInlineGap, minimumPixels, standardInlineGap, tracks, type PositionedField } from './layoutGeometry'

type Box = { id: string; row: number; start: number; width: number }

export function projectFormSpacing(fields: PositionedField[], width: number, preserveFieldWidths = false) {
  const placements = new Map<string, Box>()
  const rows = new Map<number, PositionedField[]>()
  for (const field of fields) {
    if (field.hidden || field.width === tracks) continue
    const row = rows.get(field.row) ?? []
    row.push(field)
    rows.set(field.row, row)
  }

  const unit = width / tracks
  let minimum = 0
  const orderedRows = [...rows.values()].sort((a, b) => a[0].row - b[0].row)
  const sharedStarts = new Map<string, number>()
  const alignedPeers = new Map<string, PositionedField>()
  let previous: PositionedField[] = []
  for (const row of orderedRows) {
    row.sort((a, b) => a.start - b.start)
    for (const field of row) {
      const match = previous.find(peer => peer.start === field.start) ??
        previous.find(peer => peer.width === field.width && Math.abs(peer.start - field.start) === 1)
      if (!match) continue
      const track = sharedStarts.get(match.id) ?? match.start
      sharedStarts.set(match.id, track)
      sharedStarts.set(field.id, track)
      alignedPeers.set(field.id, match)
    }
    previous = row
  }

  for (const row of orderedRows) {
    // Keep deliberately empty slots between groups, such as document date and number.
    const declaredGap = row.at(-1)?.inlineGap === 0 && row.slice(0, -1).every(field => field.inlineGap === row[0].inlineGap)
      ? row[0].inlineGap : null
    const groups: PositionedField[][] = []
    for (const field of row) {
      const group = groups.at(-1)
      const neighbor = group?.at(-1)
      if (group && neighbor && (declaredGap != null || field.start - neighbor.start - neighbor.width < tracks / 10)) group.push(field)
      else groups.push([field])
    }

    let rowMinimum = 0
    for (const [groupIndex, group] of groups.entries()) {
      const last = group.at(-1)!
      const begin = group[0].start * unit
      const nextGroup = groups[groupIndex + 1]?.[0]
      const limit = nextGroup ? nextGroup.start * unit - defaultInlineGap : width
      const plannedEnd = (last.start + last.width) * unit
      const aligned = alignedPeers.get(last.id)
      const alignedBox = aligned?.width === last.width ? placements.get(aligned.id) : undefined
      const sharedEnd = alignedBox && alignedBox.start + alignedBox.width
      const alignedEnd = sharedEnd !== undefined && Math.abs(sharedEnd - plannedEnd) <= 2 * unit ? sharedEnd : plannedEnd
      const end = Math.min(limit, Math.max(alignedEnd, group.length === 1 ? begin + minimumPixels(last.id) : begin))
      const gaps = group.slice(1).map((field, index) => {
        const neighbor = group[index]
        return Math.max(0, field.start - neighbor.start - neighbor.width) * unit + (neighbor.inlineGap ?? defaultInlineGap)
      })
      const step = defaultInlineGap
      const mean = gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : step
      const requested = standardInlineGap(declaredGap ?? (preserveFieldWidths ? group[0].inlineGap ?? step : mean))
      const floors = group.map(field => Math.min(field.width * unit * 0.8, minimumPixels(field.id)))
      const floorSum = floors.reduce((sum, value) => sum + value, 0)
      const feasible = gaps.length ? Math.floor((end - begin - floorSum) / gaps.length / step) * step : requested
      const gap = Math.min(requested, Math.max(step, feasible))
      rowMinimum += group.reduce((sum, field) => sum + minimumPixels(field.id), 0) + gaps.length * step

      if (preserveFieldWidths) {
        let start = begin
        for (const [index, field] of group.entries()) {
          const fieldWidth = index === group.length - 1 ? end - start : field.width * unit - gap
          placements.set(field.id, { id: field.id, row: field.row, start, width: Math.max(1, fieldWidth) })
          start += fieldWidth + gap
        }
        continue
      }

      if (group[0].group !== 'main') {
        // Repeating detail rows keep each field's independent width when the row fits.
        const preferred = group.map(field => Math.max(1, field.width * unit - step))
        const size = preferred.reduce((sum, value) => sum + value, 0) + gaps.length * requested
        if (begin + size <= limit + 0.1) {
          let start = begin
          group.forEach((field, index) => {
            placements.set(field.id, { id: field.id, row: field.row, start, width: preferred[index] })
            start += preferred[index] + requested
          })
          continue
        }
      }

      // Shared starts become fixed boundaries. Fit the field widths between them.
      const anchors = [{ index: 0, start: begin }]
      let remainingFloor = floorSum
      let required = 0
      for (const [index, field] of group.entries()) {
        const track = sharedStarts.get(field.id)
        const anchor = track === undefined ? undefined : track * unit
        const preceding = anchors.at(-1)!
        if (anchor !== undefined && Math.abs(anchor - field.start * unit) < unit + 0.1 &&
            anchor >= (index ? preceding.start + required : begin) &&
            end - anchor >= remainingFloor + gap * (group.length - index - 1)) {
          if (index) anchors.push({ index, start: anchor })
          else anchors[0].start = anchor
          required = 0
        }
        remainingFloor -= floors[index]
        required += floors[index] + gap
      }
      anchors.push({ index: group.length, start: end + gap })
      for (const [index, { index: first, start }] of anchors.slice(0, -1).entries()) {
        const next = anchors[index + 1]
        const span = Math.max(0, next.start - start - (next.index - first) * gap)
        const segment = group.slice(first, next.index)
        const floor = floors.slice(first, next.index).reduce((sum, value) => sum + value, 0)
        const spare = Math.max(0, span - floor)
        const weights = segment.reduce((sum, field) => sum + field.width, 0)
        let left = start
        for (const [offset, field] of segment.entries()) {
          const fieldFloor = floors[first + offset]
          const fieldWidth = span >= floor ? fieldFloor + spare * field.width / weights : span * field.width / weights
          placements.set(field.id, { id: field.id, row: field.row, start: left, width: fieldWidth })
          left += fieldWidth + gap
        }
      }
    }
    minimum = Math.max(minimum, rowMinimum)
  }
  return { minimum: Math.ceil(minimum), placements }
}
