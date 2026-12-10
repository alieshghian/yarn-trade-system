import { defaultInlineGap, type PositionedField } from './layoutGeometry'
import { projectFormSpacing } from './formSpacing'

export interface FrameGridSize {
  width: number
  gap: number
  reference: number
  scale: number
  balanced?: boolean
}

export function readFrameGridSize(grid: HTMLElement): FrameGridSize {
  const css = getComputedStyle(grid)
  const width = grid.clientWidth
  const currentFrame = Number.parseFloat(css.getPropertyValue('--layout-frame-width'))
  const peakFrame = Number.parseFloat(css.getPropertyValue('--layout-frame-peak-width'))
  const initialFrame = Number.parseFloat(css.getPropertyValue('--layout-frame-start-width'))
  const reference = currentFrame > 0 && peakFrame > 0 ? width + Math.max(0, peakFrame - currentFrame) : 0
  const baseline = initialFrame > 0 && currentFrame > 0 ? width + initialFrame - currentFrame : width
  return {
    width,
    gap: Number.parseFloat(css.columnGap) || 0,
    balanced: css.getPropertyValue('--layout-frame-balanced').trim() === '1',
    reference,
    scale: reference > 0 && baseline > 0 ? reference / baseline : 1
  }
}

export function minimumFrameWidth(frame: HTMLElement, fallback: number) {
  const width = frame.getBoundingClientRect().width
  return Math.max(fallback, ...Array.from(frame.querySelectorAll<HTMLElement>('[data-layout-frame-min]'), grid =>
    grid.clientWidth > 0 ? width - grid.clientWidth + Number(grid.dataset.layoutFrameMin) : 0))
}

type FrameBox = { id: string; row: number; start: number; width: number }
type AutoRows = { width: number; boxes: FrameBox[] }

export function measureAutoRows(grid: HTMLElement, selector: string, reference: number): AutoRows {
  const initial = grid.style.inlineSize
  if (reference > 0 && Math.round(reference) !== grid.clientWidth) grid.style.inlineSize = reference + 'px'
  const area = grid.getBoundingClientRect()
  const rtl = getComputedStyle(grid).direction === 'rtl'
  const tops: number[] = []
  const boxes = [...grid.querySelectorAll<HTMLElement>(selector)].flatMap(field => {
    if (field.hidden) return []
    const own = field.getBoundingClientRect()
    const rect = own.width ? own : unionContents(field)
    if (!rect) return []
    let row = tops.findIndex(top => Math.abs(top - rect.top) < 2)
    if (row < 0) row = tops.push(rect.top) - 1
    return [{
      id: field.dataset.layoutId!, row: row + 1,
      start: rtl ? area.right - rect.right : rect.left - area.left,
      width: rect.width
    }]
  })
  const width = grid.clientWidth
  grid.style.inlineSize = initial
  return { width, boxes }
}

function unionContents(field: HTMLElement) {
  const boxes = [...field.querySelectorAll(':scope > .layout-field-content > *')]
    .map(element => element.getBoundingClientRect()).filter(box => box.width > 0)
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map(box => box.left))
  const right = Math.max(...boxes.map(box => box.right))
  return { left, right, top: Math.min(...boxes.map(box => box.top)), width: right - left }
}

export function frameGridGeometry(fields: PositionedField[], size: FrameGridSize, auto?: AutoRows) {
  if (size.width && fields.length) return projectFormSpacing(fields, size.width)

  const placements = new Map<string, FrameBox>()
  if (!size.width || !auto?.width || !size.reference) return { minimum: 0, placements }

  const width = size.reference
  const boxRows: FrameBox[][] = []
  let minimum = 0
  const scaled = width / auto.width
  const groups = new Map<number, FrameBox[]>()
  for (const box of auto.boxes) {
    const group = groups.get(box.row) ?? []
    group.push({ ...box, start: box.start * scaled, width: box.width * scaled })
    groups.set(box.row, group)
  }
  boxRows.push(...[...groups.values()].map(group => group.sort((a, b) => a.start - b.start)))

  for (const boxes of boxRows) {
    if (boxes.length === 1 && boxes[0].width >= width - 1) {
      placements.set(boxes[0].id, { ...boxes[0], start: 0, width: size.width })
      continue
    }
    const gaps = boxes.slice(1).map((box, index) => Math.max(0, box.start - boxes[index].start - boxes[index].width))
    const minimumGaps = gaps.map(gap => Math.min(defaultInlineGap, gap))
    const rowMinimum = boxes.reduce((total, box) => total + box.width, 0) + minimumGaps.reduce((total, gap) => total + gap, 0)
    minimum = Math.max(minimum, rowMinimum)
    if (!size.reference) continue
    const space = width - rowMinimum
    const ratio = space > 0 ? Math.max(0, Math.min(1, (size.width - rowMinimum) / space)) : 0
    let start = boxes[0].start * ratio
    for (const [index, box] of boxes.entries()) {
      placements.set(box.id, { ...box, start })
      const gap = minimumGaps[index] ?? 0
      start += box.width + gap + ((gaps[index] ?? 0) - gap) * ratio
    }
  }

  return { minimum: Math.ceil(minimum), placements }
}

export function projectedInlineGap(fields: PositionedField[], field: PositionedField, width: number) {
  const peers = fields.filter(peer => peer.group === field.group && !peer.hidden)
  const next = peers.filter(peer => peer.row === field.row && peer.start > field.start)
    .sort((a, b) => a.start - b.start)[0]
  if (!next || !width) return undefined
  const { placements } = projectFormSpacing(peers, width)
  const box = placements.get(field.id)
  const following = placements.get(next.id)
  return box && following ? Math.round(following.start - box.start - box.width) : undefined
}
