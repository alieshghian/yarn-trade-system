export const systemDateInputContract = {
  version: 5,
  componentId: 'base-form.date-input',
  popupSurface: 'component-overlay',
  numberingSystems: { persian: 'arabext', gregorian: 'latn' },
  dateDigitsMinimumWeight: 700,
  dateDigitsColor: '#000',
  pickerIcon: 'shared-calendar-icon-18px',
  yearJumps: [-10, -1, 1, 10],
  monthJumps: [-6, -1, 1, 6],
  shortYearEntry: 'expand-and-select-in-place-before-confirmation',
  selectionHighlight: 'digits-only',
  newRecordFocus: 'day',
  enterOrder: ['day', 'month', 'year'],
  segmentAdvance: 'valid-complete-or-no-valid-second-digit',
  latestEntryDate: 'local-today',
  futurePickerJumps: 'disabled-with-the-same-future-date-error'
} as const
