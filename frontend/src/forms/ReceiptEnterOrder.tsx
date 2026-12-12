import {useEffect,useRef} from 'react'

// Exora PaymentLines — preserve the direction switch, two-second lock, and glyphs.
export type EnterOrder = 'across' | 'down'
export function EnterOrderButton({order,locked,disabled,changeDirection,toggleLock}:{
  order:EnterOrder;locked:boolean;disabled:boolean;changeDirection:()=>void;toggleLock:()=>void
}) {
  const timer=useRef<number|undefined>(undefined)
  const cancel=()=>{window.clearTimeout(timer.current);timer.current=undefined}
  const hold=()=>{
    if(timer.current!==undefined)return
    timer.current=window.setTimeout(()=>{
      timer.current=undefined
      toggleLock()
    },2000)
  }
  const release=()=>{
    const short=timer.current!==undefined
    cancel()
    if(short&&!disabled&&!locked)changeDirection()
  }
  useEffect(()=>cancel,[])
  useEffect(()=>{if(disabled)cancel()},[disabled])
  return <button type="button" className="quiet payment-enter-direction" disabled={disabled}
    aria-label="بالا به پایین" aria-pressed={order==='down'}
    title={locked?'جهت قفل است. برای باز کردن قفل دو ثانیه نگه دارید.':
      'برای تغییر جهت کوتاه بزنید. برای قفل کردن جهت دو ثانیه نگه دارید.'}
    onPointerDown={event=>{
      if(event.button!==0||!event.isPrimary)return
      if(document.activeElement?.closest('[data-payment-row]'))event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      hold()
    }} onPointerUp={event=>{if(event.button===0&&event.isPrimary)release()}}
    onLostPointerCapture={cancel} onPointerCancel={cancel}
    onContextMenu={event=>event.preventDefault()} onBlur={cancel}
    onClick={event=>{if(event.detail===0&&!locked)changeDirection()}}
    onKeyDown={event=>{
      if(event.key!=='Enter'&&event.key!==' ')return
      event.preventDefault()
      if(!event.repeat)hold()
    }} onKeyUp={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();release()}}}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d={order==='down'?'M12 4v16m-6-6 6 6 6-6':'M20 12H4m6-6-6 6 6 6'}/>
    </svg>
    {locked&&<svg className="payment-enter-lock" role="img" aria-label="جهت قفل است"
      width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M5 8V5a3 3 0 0 1 6 0v3"/>
      <rect x="3" y="8" width="10" height="7" rx="2" fill="#facc15"/>
    </svg>}
  </button>
}
