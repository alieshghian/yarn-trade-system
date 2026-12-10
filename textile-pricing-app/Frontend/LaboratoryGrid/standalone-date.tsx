import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import SystemDateInput from './exora/SystemDateInput'

function StandaloneDate({ field, label }: { field: HTMLInputElement; label?: string }) {
  const [value, setValue] = useState(field.value)
  return <SystemDateInput value={value} ariaLabel={label} onChange={next => {
    field.value = next
    setValue(next)
  }} />
}

for (const host of document.querySelectorAll<HTMLElement>('[data-standalone-date]')) {
  const field = host.querySelector<HTMLInputElement>('input[type=hidden]')
  const slot = host.querySelector('[data-date-ui]')
  if (field && slot) createRoot(slot).render(<StandaloneDate field={field} label={host.dataset.dateLabel} />)
}
