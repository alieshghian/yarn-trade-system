export const dualCalendarContract = {
  version: 4,
  componentId: 'base-form.date-input',
  settingsFlag: 'dualCalendar',
  value: 'shared-date-only-iso',
  pickerSide: 'left',
  defaultPersianPosition: 'right',
  labelLayout: 'per-calendar-above-and-swaps-with-input',
  entryPosition: 'right',
  equivalentPosition: 'left',
  equivalentInteraction: 'output-only-no-focus-or-selection',
  activeLabel: 'bold-black-during-entry-only',
  equivalentLabel: 'muted-during-entry',
  viewLabels: 'shared-form-label-style',
  defaultTypography: 'shared-form-label-and-control-sizes',
  designerFontSize: 'separate-label-and-input-overrides',
  lockIndicatorSide: 'left',
  lockIndicatorPlacement: 'upper-left-overlay-without-resizing-switch',
  lockHoldMs: 2000,
  lockScope: 'user-in-current-browser',
  lockedClick: 'ignore',
  labels: {
    fa: { group: 'تاریخ', fa: 'تاریخ شمسی', en: 'تاریخ میلادی' },
    en: { group: 'Date', fa: 'Jalali date', en: 'Gregorian date' },
    zh: { group: '日期', fa: '波斯历日期', en: '公历日期' }
  }
} as const
