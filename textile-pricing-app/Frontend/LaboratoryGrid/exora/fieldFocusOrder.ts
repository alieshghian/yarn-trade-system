export type FocusRect = { left: number; right: number; top: number; bottom: number }
export type FocusItem<T> = { value: T; rect: FocusRect; order?: number }

/** Group controls by their actual input row, then follow the reading direction. */
export function visualFocusOrder<T>(items: readonly FocusItem<T>[], rtl: boolean): FocusItem<T>[] {
  const rows: FocusItem<T>[][] = []
  for (const item of [...items].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)) {
    const height = item.rect.bottom - item.rect.top
    const row = rows.find(group => {
      const first = group[0].rect, firstHeight = first.bottom - first.top
      return Math.abs(item.rect.top - first.top) <= Math.max(4, Math.min(height, firstHeight) / 2) + 1
    })
    if (row) row.push(item); else rows.push([item])
  }
  return rows.flatMap(row => row.sort((a, b) => rtl ? b.rect.right - a.rect.right : a.rect.left - b.rect.left))
}

/** Valid, unique explicit positions come first; remaining fields retain visual order. */
export function orderedFocusItems<T>(items: readonly FocusItem<T>[], rtl: boolean): FocusItem<T>[] {
  const visual = visualFocusOrder(items, rtl)
  const ranks = visual.map(item => item.order).filter((order): order is number => order !== undefined)
  if (ranks.some(order => !Number.isSafeInteger(order) || order < 1) || new Set(ranks).size !== ranks.length) return visual
  return visual.map((item, index) => ({ item, index })).sort((a, b) => (a.item.order ?? Infinity) - (b.item.order ?? Infinity) || a.index - b.index).map(entry => entry.item)
}
