import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../api'
import { initialReportDateRange, type ReportDateRangeValue } from '../components/base-form/ReportDateRange'

export function useStockDateRange(scope: string | null) {
  const [stored, setStored] = useState<{ scope: string | null; range: ReportDateRangeValue; failed: boolean }>()
  const [pendingScope, setPendingScope] = useState<string>()
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [scope])
  const dateSeed = stored?.scope === scope ? stored : undefined
  const range = dateSeed?.range ?? initialReportDateRange()
  const setRange = (next: ReportDateRangeValue) => {
    if (!next.enabled || dateSeed || scope === null) {
      setStored({ scope, range: next, failed: dateSeed?.failed ?? false })
      return
    }
    request.current?.abort()
    const active = new AbortController()
    request.current = active
    setPendingScope(scope)
    apiRequest<{ firstDate: string | null }>('/api/reports/stock/activity/first-date?' + scope, { signal: active.signal })
      .then(({ firstDate }) => {
        if (!active.signal.aborted) setStored({ scope, range: { ...next, from: firstDate ?? '' }, failed: false })
      })
      .catch(() => {
        if (!active.signal.aborted) setStored({ scope, range: next, failed: true })
      })
      .finally(() => { if (!active.signal.aborted) setPendingScope(undefined) })
  }

  const enabled = range.enabled
  const dates = new URLSearchParams()
  if (enabled && range.from) dates.set('from', range.from)
  if (enabled && range.to) dates.set('to', range.to)
  const valid = !enabled || !range.from || !range.to || range.from <= range.to
  return { range, setRange, dates, valid, ready: pendingScope !== scope || Boolean(dateSeed), failed: dateSeed?.failed ?? false }
}
