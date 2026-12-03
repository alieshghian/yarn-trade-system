import { memo, useId } from 'react'
import type { Language } from '../../i18n'
import type { InvoiceCargoRow } from './invoiceContainerBinding'
import { SideLoadingCargo } from './SideLoadingCargo'

export const TruckSideProfile = memo(function TruckSideProfile({ language, cargo, capacity = 80, onSelect }: {
  language: Language; cargo?: InvoiceCargoRow[]; capacity?: number; onSelect?: (id: string) => void
}) {
  const id = useId()
  return <svg className="invoice-truck-art" role="img" width="100%" viewBox="0 0 480 169"
    aria-label={language==='fa'?'نمای مستقیم بارگیری کامیون با کابین در سمت راست':'Straight loading elevation with truck cab on the right'}>
    <g transform="scale(1 1.08)">
    <defs>
      <linearGradient id={id+'-glass'} x2="0" y2="1">
        <stop stopColor="#b6cee0"/><stop offset=".18" stopColor="#e9f4f9"/><stop offset=".74" stopColor="#cbdde9"/><stop offset="1" stopColor="#829faf"/>
      </linearGradient>
      <linearGradient id={id+'-metal'} x2="0" y2="1">
        <stop stopColor="#b6c8d1"/><stop offset=".32" stopColor="#647d90"/><stop offset=".72" stopColor="#2b485d"/><stop offset="1" stopColor="#718b9b"/>
      </linearGradient>
      <linearGradient id={id+'-cab'} x2="0" y2="1">
        <stop stopColor="#d7f0e9"/><stop offset=".23" stopColor="#84beb5"/><stop offset=".62" stopColor="#397f79"/><stop offset="1" stopColor="#234e52"/>
      </linearGradient>
      <clipPath id={id+'-load'}><rect x="17" y="12" width="373" height="101" rx="2"/></clipPath>
    </defs>
    <path d="M12 118h453v15H12z" fill="#263e4d"/>
    <rect data-truck-body x="8" y="3" width="390" height="119" rx="4" fill={`url(#${id}-metal)`} stroke="#263f53" strokeWidth="2"/>
    <rect x="17" y="12" width="373" height="101" rx="2" fill={`url(#${id}-glass)`}/>
    <g data-truck-glass clipPath={`url(#${id}-load)`}>
      {Array.from({ length: 28 }, (_, index)=><path key={index} d={`M${18+14*index} 13v98`} stroke="#869fae" opacity=".27"/>)}
      <SideLoadingCargo rows={cargo} capacity={capacity} x={17} y={12} width={373} height={101} truck onSelect={onSelect}/>
      <path d="M17 14h373v14L17 53z" fill="#fff" opacity=".22" pointerEvents="none"/>
      <path d="M18 15h371M18 109h371" stroke="#f4fbfc" opacity=".8" pointerEvents="none"/>
    </g>
    <path d="M12 7h382m-382 110h382" stroke="#c8dce2" opacity=".75"/>
    {Array.from({length:18},(_,index)=><circle key={index} cx={22+20*index} cy="117" r="1" fill="#c6d9e3"/>)}
    <g data-truck-cab="right">
      <path d="M403 129V61q0-12 11-12h24q12 0 18 11l15 30 4 9v32h-9l-7-11h-25l-8 12z" fill={`url(#${id}-cab)`} stroke="#253f49" strokeWidth="2"/>
      <path d="M412 62q0-5 5-5h20q9 0 13 9l10 20h-48z" fill="#a5c7d7" stroke="#273d4c" strokeWidth="2"/>
      <path d="M414 61h27l6 8-33 10z" fill="#edf8ff" opacity=".72"/>
      <path d="M430 58v29m-19 2v35m3-29h9m38-16h5v11m-59 35h13m43-7h11m-10 5h10" fill="none" stroke="#355463" strokeWidth="1.5"/>
      <path d="M466 100h8v8h-8z" fill="#fff5c9" stroke="#526571"/>
      <rect x="402" y="119" width="15" height="9" rx="2" fill="#8196a1"/>
    </g>
    {[62,96,158,446].map(x=><g key={x} data-truck-wheel>
      <circle cx={x} cy="137" r="15" fill="#24313b" stroke="#152431" strokeWidth="1.5"/>
      <circle cx={x} cy="137" r="9" fill="#91a4ae" stroke="#4c6471" strokeWidth="2"/>
      <circle cx={x} cy="137" r="3" fill="#d9e4e6"/>
    </g>)}
    </g>
  </svg>
}, (previous,next)=>previous.language===next.language && previous.onSelect===next.onSelect &&
  previous.capacity===next.capacity && JSON.stringify(previous.cargo)===JSON.stringify(next.cargo))
