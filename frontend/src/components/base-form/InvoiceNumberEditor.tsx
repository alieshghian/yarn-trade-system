import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { GroupedNumberInput } from './GroupedNumberInput'

// Typing and pausing only edit this cell. Leaving or saving commits its value.
export function InvoiceNumberEditor({advanceNumber, ...props}: ComponentProps<typeof GroupedNumberInput> & {
  advanceNumber?: (raw: string, accepted: () => void, destination?: HTMLInputElement) => boolean
}) {
  const [draft, setDraft] = useState<string>()
  const pending = useRef<string | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const live = useRef(props.onValueChange)
  const advance = useRef(advanceNumber)
  useLayoutEffect(() => { live.current = props.onValueChange; advance.current = advanceNumber })
  const published = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (published.current === undefined || (pending.current !== undefined && published.current !== pending.current) || String(props.value ?? '') !== published.current) return
    pending.current = undefined
    published.current = undefined
    setDraft(undefined)
  }, [props.value])
  const flush = () => {
    if (pending.current === undefined) return
    const raw = pending.current
    pending.current = undefined
    published.current = undefined
    flushSync(() => { setDraft(undefined); live.current?.(raw) })
  }
  useLayoutEffect(() => {
    if (draft === undefined) return
    const accept = (raw:string)=>{
      published.current=raw
      pending.current=undefined
      if(String(props.value??'')===raw)setDraft(undefined)
    }
    const sameSequence=(target:EventTarget|null)=>target instanceof HTMLInputElement && target.hasAttribute('data-invoice-row-editor') &&
      target.hasAttribute('data-grouped-number') && target.closest('tr')===input.current?.closest('tr')
    const blur=(event:FocusEvent)=>{
      if(event.target!==input.current)return
      const next=event.relatedTarget,raw=pending.current
      if(raw!==undefined && next instanceof HTMLInputElement && sameSequence(next) && advance.current?.(raw,()=>accept(raw),next))return
      flush()
    }
    const navigate = (event: KeyboardEvent) => {
      if (event.key==='Enter' && !event.repeat && !event.isComposing && pending.current!==undefined && advance.current) {
        const raw=pending.current
        if (advance.current(raw,()=>accept(raw))) {
          event.preventDefault()
          event.stopImmediatePropagation()
          return
        }
      }
      if (['Enter','Tab','F3'].includes(event.key)) flush()
    }
    const pointer=(event:PointerEvent)=>{if(event.target!==input.current&&!sameSequence(event.target))flush()}
    window.addEventListener('keydown', navigate, true)
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('focusout', blur, true)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('keydown', navigate, true)
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('focusout', blur, true)
      window.removeEventListener('pagehide', flush)
    }
  }, [draft !== undefined])
  return <GroupedNumberInput {...props} inputRef={props.inputRef??input} data-invoice-number-pending={pending.current!==undefined||undefined} value={draft ?? props.value} onValueChange={raw => {
    pending.current = raw
    published.current = undefined
    setDraft(raw)
  }}/>
}
