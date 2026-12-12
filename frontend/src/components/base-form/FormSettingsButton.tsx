import { useEffect, useId, useRef, useState } from 'react'

/** One settings entry used by the Laboratory and permission-scoped runtime. */
export function FormSettingsButton({language,onClick,onOperationalSettings,expanded=false,label,className=''}:{
  language:'fa'|'en'|'zh'; onClick:()=>void; onOperationalSettings?:()=>void; expanded?:boolean; label?:string; className?:string
}) {
  const title=label??(language==='fa'?'تنظیمات فرم':language==='zh'?'表单设置':'Form settings')
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstOption = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    firstOption.current?.focus()
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open])
  const button = <button ref={trigger} type="button" className={'form-settings-button '+className} aria-label={title} title={title}
    aria-expanded={onOperationalSettings ? open : expanded} aria-controls={onOperationalSettings && open ? menuId : undefined}
    aria-pressed={onOperationalSettings ? undefined : expanded}
    onClick={onOperationalSettings ? () => setOpen(value => !value) : onClick}>⚙</button>
  if (!onOperationalSettings) return button
  const select = (action: () => void) => {
    setOpen(false)
    trigger.current?.focus()
    action()
  }
  return <div ref={root} className="form-settings-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    setOpen(false)
    trigger.current?.focus()
  }}>
    {button}
    {open && <div id={menuId} role="group" aria-label={title} className="form-settings-options">
      <button ref={firstOption} type="button" data-form-settings-option="appearance" onClick={() => select(onClick)}>
        {language === 'fa' ? 'تنظیمات ظاهر پنل' : language === 'zh' ? '面板外观设置' : 'Panel appearance'}
      </button>
      <button type="button" data-form-settings-option="operational" onClick={() => select(onOperationalSettings)}>
        {language === 'fa' ? 'تنظیمات عملیاتی' : language === 'zh' ? '业务设置' : 'Operational settings'}
      </button>
    </div>}
  </div>
}
