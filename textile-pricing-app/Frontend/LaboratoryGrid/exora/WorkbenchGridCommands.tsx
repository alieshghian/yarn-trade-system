export function WorkbenchGridCommands({ onClear, filterCount, canClear }: {
  onClear: () => void; filterCount: number; canClear: boolean
}) {
  return (
    <button type="button" className="record-grid-icon record-grid-clear" data-grid-tool="clearFilters" aria-label="پاک کردن فیلترها" title="پاک کردن فیلترها" disabled={!canClear} data-active={filterCount>0||undefined} onClick={onClear}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 4h18l-7 8v4l-4 2v-6L3 4m14 12 5 5m0-5-5 5"/></svg>
      {filterCount>0&&<span className="grid-filter-count" aria-label={filterCount+' ستون فیلترشده'}>{filterCount.toLocaleString('fa')}</span>}
    </button>
  )
}
