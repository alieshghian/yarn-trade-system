export function WorkbenchGridCommands({ onClear, onReset }: { onClear: () => void; onReset: () => void }) {
  return <>
    <button type="button" className="record-grid-icon record-grid-clear" aria-label="پاک کردن فیلترها" title="پاک کردن فیلترها" onClick={onClear}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 4h18l-7 8v4l-4 2v-6L3 4m14 12 5 5m0-5-5 5"/></svg>
    </button>
    <button type="button" className="record-grid-icon record-grid-reset" aria-label="بازنشانی جدول" title="بازنشانی جدول" onClick={onReset}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 10a8 8 0 1 1 2 8M4 4v6h6"/></svg>
    </button>
  </>
}
