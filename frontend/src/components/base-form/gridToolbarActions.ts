import gridToolbarActions from './gridToolbarActions.json'

export { gridToolbarActions }

export function countActiveGridFilters(filters: Record<string, unknown>) {
  return Object.values(filters).filter(Boolean).length
}

export function gridToolbarAvailability({ filterCount, rows, locked = false, busy = false }: {
  filterCount: number
  rows: number
  locked?: boolean
  busy?: boolean
}) {
  return {
    clearFilters: filterCount > 0 && !locked,
    output: rows > 0 && !locked && !busy,
  }
}
