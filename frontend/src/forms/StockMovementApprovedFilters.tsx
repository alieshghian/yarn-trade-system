import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { DualCalendarInput, DualCalendarRange } from '../components/base-form/DualCalendarInput'
import type { ReportDateRangeValue } from '../components/base-form/ReportDateRange'
import { bottomOf, type DesignerCanvas, type DesignerRect } from '../components/base-form/designer'
import type { Language } from '../i18n'
import { fitStockMovementFilters } from './stockMovementPresentation'
import design from './stock-movement-approved-presentation.json'

const canvas: DesignerCanvas = design.canvas
const ids = design.fields.map(field => field.id)
const words = {
  fa: { dateRangeEnabled: 'بازهٔ تاریخ', dateFrom: 'از:', dateTo: 'تا:', incoming: 'ورود', outgoing: 'خروج' },
  en: { dateRangeEnabled: 'Date range', dateFrom: 'From:', dateTo: 'To:', incoming: 'Incoming', outgoing: 'Outgoing' },
  zh: { dateRangeEnabled: '日期范围', dateFrom: '从：', dateTo: '到：', incoming: '入库', outgoing: '出库' },
}
const captionRoom = 22

export function StockMovementApprovedFilters({ language, userId, range, setRange, ready, incoming, setIncoming, outgoing, setOutgoing }: {
  language: Language; userId?: string; range: ReportDateRangeValue; setRange: (value: ReportDateRangeValue) => void; ready: boolean
  incoming: boolean; outgoing: boolean; setIncoming: (value: boolean) => void; setOutgoing: (value: boolean) => void
}) {
  const boundId = useId()
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(canvas.width)
  const firstDate = useRef<HTMLDivElement>(null)
  const requestedFocus = useRef(false)
  useLayoutEffect(() => {
    const node = host.current
    if (!node) return
    const resize = () => { if (node.clientWidth) setWidth(node.clientWidth) }
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    resize()
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!requestedFocus.current || !ready || !range.enabled) return
    requestedFocus.current = false
    const day = firstDate.current?.querySelector<HTMLInputElement>('.system-date-segment.day:enabled')
    day?.focus({ preventScroll: true })
    day?.select()
  }, [range.enabled, ready])
  const projection = fitStockMovementFilters(canvas, width, language === 'fa', ids, true)
  const boxes = projection.canvas.fields
  const top = Math.min(0, boxes.dateFrom.input.top - captionRoom, ...Object.values(boxes).map(box => box.label.top))
  const height = Math.max(...Object.values(boxes).flatMap(box => [bottomOf(box.input), bottomOf(box.label)])) - top
  const place = (rect: DesignerRect): CSSProperties => ({
    position: 'absolute', left: rect.left + projection.shift, top: rect.top - top, width: rect.width, height: rect.height,
  })
  const toggle = (id: 'dateRangeEnabled' | 'incoming' | 'outgoing', checked: boolean, update: (value: boolean) => void) => {
    const { input, label } = boxes[id]
    return <label data-field-id={id} className="active-check" data-centered-checkbox-pair>
      <span className="designer-label-part" style={place(label)}>{words[language][id]}</span>
      <span className="designer-input-part" style={place({ ...input, top: label.top + (label.height - input.height) / 2 })}>
        <input type="checkbox" aria-keyshortcuts={id === 'dateRangeEnabled' ? 'Space' : undefined} checked={checked} disabled={id === 'dateRangeEnabled' && !ready}
          onChange={event => update(event.currentTarget.checked)} />
      </span>
    </label>
  }
  return <div ref={host} data-report-row-id="stock-ledger-filters" dir={language === 'fa' ? 'rtl' : 'ltr'}>
    <div data-toolbar-positioned className="stock-movement-approved-fields laboratory-form-grid has-fixed-geometry" style={{ position: 'relative', height: height + 6 }}>
      <DualCalendarRange userId={userId}>
        {(['from', 'to'] as const).map(bound => {
          const id = bound === 'from' ? 'dateFrom' : 'dateTo'
          const { input, label } = boxes[id]
          const showCaptions = bound === 'from'
          return <div key={id} data-field-id={id} role="group" aria-labelledby={boundId + bound}>
            <span id={boundId + bound} className="designer-label-part stock-date-endpoint-caption" dir={language === 'fa' ? 'rtl' : 'ltr'} style={place(label)}>{words[language][id]}</span>
            <div ref={showCaptions ? firstDate : undefined} className="designer-input-part"
              style={place(input)}>
              <DualCalendarInput rangeMember reportCaptions showCaptions={showCaptions} language={language} userId={userId}
                value={range[bound]} disabled={!range.enabled || !ready} onChange={date => setRange({ ...range, [bound]: date })} />
            </div>
          </div>
        })}
      </DualCalendarRange>
      {toggle('dateRangeEnabled', range.enabled, enabled => { requestedFocus.current = enabled; setRange({ ...range, enabled }) })}
      {toggle('incoming', incoming, setIncoming)}
      {toggle('outgoing', outgoing, setOutgoing)}
    </div>
  </div>
}
