import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import SystemDateInput from '../../SystemDateInput'
import { dualCalendarContract } from './dualCalendarContract'
import './dualCalendarInput.css'

/** Both calendar editors share one date-only ISO value and the application's validators. */
export function DualCalendarInput({ value, onChange, disabled, language, userId, captionStyle, entryActive = !disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean
  language: 'fa' | 'en' | 'zh'; userId?: string
  captionStyle?: CSSProperties
  entryActive?: boolean
}) {
  const storageKey = 'yarn-trade:dual-calendar-order:v1:' + encodeURIComponent(userId ?? 'developer-local')
  const [lockedOrder, setLockedOrder] = useState<'fa' | 'en' | null>(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      return saved === 'fa' || saved === 'en' ? saved : null
    } catch { return null }
  })
  const [order, setOrder] = useState<'fa' | 'en'>(lockedOrder ?? 'fa')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const held = useRef(false)
  const activeSlot = useRef<HTMLDivElement>(null)
  const focusAfterSwap = useRef(false)
  const stopHold = () => { clearTimeout(timer.current); timer.current = undefined }
  useEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    if (!focusAfterSwap.current) return
    focusAfterSwap.current = false
    activeSlot.current?.querySelector<HTMLInputElement>('.system-date-segment.day:not(:disabled)')?.focus({preventScroll:true})
  }, [order])

  const startHold = () => {
    stopHold()
    held.current = false
    timer.current = setTimeout(() => {
      held.current = true
      const next = lockedOrder ? null : order
      setLockedOrder(next)
      try {
        if (next) localStorage.setItem(storageKey, next)
        else localStorage.removeItem(storageKey)
      } catch {}
    }, dualCalendarContract.lockHoldMs)
  }
  const swap = () => {
    if (lockedOrder) return
    focusAfterSwap.current = !disabled
    setOrder(current => current === 'fa' ? 'en' : 'fa')
  }
  const activatingKey = (key: string) => key === ' ' || key === 'Enter'
  const seconds = (dualCalendarContract.lockHoldMs / 1000).toLocaleString(language)
  const actionLabel = language === 'fa'
    ? lockedOrder ? `ترتیب تقویم‌ها قفل است. برای باز کردن ${seconds} ثانیه نگه دارید` : `جابه‌جایی تقویم‌ها. برای قفل کردن ${seconds} ثانیه نگه دارید`
    : language === 'zh'
      ? lockedOrder ? `日历顺序已锁定，按住 ${seconds} 秒解锁` : `交换日历顺序，按住 ${seconds} 秒锁定`
      : lockedOrder ? `Calendar order locked. Hold for ${seconds} seconds to unlock.` : `Swap calendars. Hold for ${seconds} seconds to lock.`
  const labels = dualCalendarContract.labels[language]
  const calendar = (locale: 'fa' | 'en', active: boolean) => <div key={locale} className="laboratory-calendar-slot"
    ref={active ? activeSlot : undefined} data-calendar-entry={active ? 'active' : 'equivalent'}
    onPointerDown={active ? undefined : event => { event.preventDefault(); event.stopPropagation() }}
    onContextMenu={active ? undefined : event => { event.preventDefault(); event.stopPropagation() }}>
    <span className="laboratory-calendar-label" dir={language === 'fa' ? 'rtl' : 'ltr'} style={captionStyle} aria-hidden="true">{labels[locale]}</span>
    <SystemDateInput key={active ? 'editor' : 'equivalent'} value={value} onChange={onChange}
      disabled={disabled || !active} equivalentOnly={!active} language={locale}
      pickerSide={dualCalendarContract.pickerSide} ariaLabel={labels[locale]}/>
  </div>

  return <div className="laboratory-dual-date" role="group" data-calendar-editing={entryActive && !disabled} aria-label={labels.group} dir="ltr">
    {calendar(order === 'fa' ? 'en' : 'fa', false)}
    <button key="swap" type="button" className="laboratory-date-conversion" aria-label={actionLabel} title={actionLabel}
      data-order-locked={Boolean(lockedOrder)} onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        startHold()
      }}
      onPointerUp={stopHold} onPointerCancel={stopHold} onLostPointerCapture={stopHold} onBlur={stopHold}
      onClick={() => { if (!held.current) swap(); held.current = false }}
      onKeyDown={event => {
        if (!activatingKey(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) startHold()
      }}
      onKeyUp={event => {
        if (!activatingKey(event.key) || (!timer.current && !held.current)) return
        event.preventDefault()
        stopHold()
        if (!held.current) swap()
        held.current = false
      }}>
      <svg aria-hidden="true" className="laboratory-date-order-arrows" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10h22m-5-5 5 5-5 5M25 20H3m5-5-5 5 5 5"/>
      </svg>
      {lockedOrder && <svg aria-hidden="true" className="laboratory-date-order-lock" viewBox="0 0 12 12">
        <path d="M3.5 5V3.5a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" strokeWidth="1.4"/>
        <rect x="2" y="5" width="8" height="6" rx="1.4" fill="currentColor"/>
      </svg>}
    </button>
    {calendar(order, true)}
  </div>
}
