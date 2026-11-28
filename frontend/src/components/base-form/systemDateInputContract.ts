export const systemDateInputContract = {
  version: 2,
  componentId: 'base-form.date-input',
  popupSurface: 'component-overlay',
  yearJumps: [-10, -1, 1, 10],
  monthJumps: [-6, -1, 1, 6],
  shortYearEntry: 'expand-and-select-in-place-before-confirmation',
  selectionHighlight: 'digits-only',
  newRecordFocus: 'day',
  enterOrder: ['day', 'month', 'year'],
  latestEntryDate: 'local-today',
  futurePickerJumps: 'disabled-with-the-same-future-date-error'
} as const
