export const reportDateRangeContract = {
  version: 1,
  componentId: 'base-form.report-date-range',
  defaultEnabled: false,
  toggleBeside: 'from',
  startDefault: 'first-visible-transaction',
  endDefault: 'today',
  enabledFocus: 'start-day',
  calendar: 'switchable',
  valueFormat: 'yyyy-MM-dd',
} as const
