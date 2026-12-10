import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { TypingInput } from './exora/TypingField'
export { choiceMatches } from './exora/operationalLists'

export function mountLookupSearch(host: HTMLElement, typingDefault?: 'fa' | 'en') {
  const original = host.querySelector('input')
  if (!original) return
  const focused = document.activeElement === original
  const root = createRoot(host)
  flushSync(() => root.render(<TypingInput type="search" typingDefault={typingDefault} className="form-control"
    aria-label={original.getAttribute('aria-label') ?? undefined}
    aria-controls={original.getAttribute('aria-controls') ?? undefined}
    aria-activedescendant={original.getAttribute('aria-activedescendant') ?? undefined} name={original.name || undefined}
    autoComplete="off" placeholder={original.placeholder} defaultValue={original.value} />))
  if (focused) host.querySelector('input')?.focus({ preventScroll: true })
  return () => root.unmount()
}
