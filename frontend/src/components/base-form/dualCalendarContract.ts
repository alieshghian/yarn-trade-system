const gregorianCaption = 'Date' as const

export const dualCalendarContract = {
  version: 10,
  gregorianCaption,
  componentId: 'base-form.date-input',
  settingsFlag: 'dualCalendar',
  value: 'shared-date-only-iso',
  calendar: 'persian',
  numberingSystem: 'arabext',
  alternateNumberingSystem: 'latn',
  alternateCalendar: 'gregorian',
  pickerSide: 'left',
  defaultPersianPosition: 'right',
  labelLayout: 'per-calendar-above-and-swaps-with-input',
  entryPosition: 'right',
  equivalentPosition: 'left',
  equivalentInteraction: 'output-only-no-focus-or-selection',
  activeLabel: 'bold-black-during-entry-only',
  equivalentLabel: 'muted-during-entry',
  viewLabels: 'shared-form-label-style',
  gregorianTypography: { labelWeight: 400, entryWeight: 700, equivalentWeight: 400, viewWeight: 400 },
  defaultTypography: 'shared-form-label-and-control-sizes',
  designerFontSize: 'separate-label-and-input-overrides',
  activeEntryDigitIncreasePx: 2,
  switchIcon: 'shared-reverse-direction-17px',
  lockIndicatorSide: 'left',
  lockIndicatorPlacement: 'upper-left-overlay-without-resizing-switch',
  lockHoldMs: 2000,
  lockScope: 'user-in-current-browser',
  lockedClick: 'ignore',
  labels: {
    fa: { group: 'تاریخ', fa: 'تاریخ شمسی', en: gregorianCaption },
    en: { group: 'Date', fa: 'Jalali date', en: gregorianCaption },
    zh: { group: '日期', fa: '波斯历日期', en: gregorianCaption }
  }
} as const
