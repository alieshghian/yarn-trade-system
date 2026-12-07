import { useLayoutEffect, useRef } from 'react'
import type { Language } from '../../i18n'
import { localTodayIso } from '../../dateCalendar'
import { DualCalendarInput, DualCalendarRange } from './DualCalendarInput'
import './reportDateRange.css'
import './centeredCheckboxPair.css'

export type ReportDateRangeValue = { enabled: boolean; from: string; to: string }

export function initialReportDateRange(firstDate = ''): ReportDateRangeValue {
  return { enabled: false, from: firstDate, to: localTodayIso() }
}

export function sampleReportDateRange(serialized: string): ReportDateRangeValue {
  if (serialized) {
    try {
      const sample = JSON.parse(serialized)
      if (typeof sample?.enabled === 'boolean' && typeof sample.from === 'string' && typeof sample.to === 'string') return sample
    } catch { /* use the synthetic initial sample */ }
  }
  return initialReportDateRange('2025-01-01')
}

const labels = {
  fa: { range: 'محدودهٔ تاریخ', from: 'از', to: 'تا' },
  en: { range: 'Date range', from: 'From', to: 'To' },
  zh: { range: '日期范围', from: '从', to: '到' },
}

export function ReportDateRange({ value, onChange, language, userId, disabled, fitField }: {
  value: ReportDateRangeValue
  onChange: (value: ReportDateRangeValue) => void
  language: Language
  userId?: string
  disabled?: boolean
  fitField?: boolean
}) {
  const start = useRef<HTMLDivElement>(null)
  const focusOnEnable = useRef(false)
  const words = labels[language]
  const editable = value.enabled && !disabled

  useLayoutEffect(() => {
    if (!editable || !focusOnEnable.current) return
    const frame = requestAnimationFrame(() => {
      focusOnEnable.current = false
      const day = start.current?.querySelector<HTMLInputElement>('.system-date-segment.day:enabled')
      day?.focus({ preventScroll: true })
      day?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [editable])

  return <DualCalendarRange userId={userId}><div className="report-date-range" data-fit-field={fitField || undefined} role="group" aria-label={words.range} dir={language === 'fa' ? 'rtl' : 'ltr'}>
    {(['from', 'to'] as const).map(bound => <div key={bound} ref={bound === 'from' ? start : undefined}
      className="stock-date-bound" role="group" aria-label={words[bound]}>
      <label className={bound === 'from' ? 'centered-checkbox-pair' : undefined}>
        {bound === 'from' && <input type="checkbox" aria-label={words.range} checked={value.enabled} disabled={disabled}
          onChange={event => {
            focusOnEnable.current = event.currentTarget.checked
            onChange({ ...value, enabled: event.currentTarget.checked })
          }} />}
        {fitField ? words[bound] + ':' : words[bound]}
      </label>
      <div className="stock-date-editor person-form-grid laboratory-form-grid" inert={!editable}>
        <DualCalendarInput rangeMember reportCaptions showCaptions={!fitField || bound === 'from'} language={language} userId={userId} value={value[bound]} disabled={!editable}
          onChange={date => onChange({ ...value, [bound]: date })} />
      </div>
    </div>)}
  </div></DualCalendarRange>
}
