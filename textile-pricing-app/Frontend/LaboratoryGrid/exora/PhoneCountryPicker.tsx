import {useEffect,useId,useRef,useState} from 'react'
import {matchesTelephoneCountry,telephoneCountries,type TelephoneCountry} from './countryDialing'
import {TypingInput} from './TypingField'

export function PhoneCountryPicker({current,onSelect,onClose}:{
  current?:TelephoneCountry;onSelect:(country:TelephoneCountry)=>void;onClose:()=>void
}) {
  const [query,setQuery]=useState('')
  const [active,setActive]=useState(current?.iso)
  const listId=useId()
  const search=useRef<HTMLInputElement>(null)
  const options=telephoneCountries.filter(country=>matchesTelephoneCountry(country,query))
  const activeOption=options.find(country=>country.iso===active)??options[0]
  useEffect(()=>{search.current?.focus()},[])
  useEffect(()=>{
    document.getElementById(listId+'-'+activeOption?.iso)?.scrollIntoView({block:'nearest'})
  },[activeOption,listId])

  return <div className="phone-country-picker" data-phone-country-picker dir="rtl">
    <div className="phone-country-search">
      <TypingInput ref={search} type="search" role="combobox" aria-label="جست‌وجوی کشور" aria-expanded="true"
        aria-controls={listId} aria-activedescendant={activeOption?listId+'-'+activeOption.iso:undefined}
        value={query} placeholder="نام کشور یا کد تماس" onChange={event=>{setQuery(event.target.value);setActive(undefined)}}
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing||!['ArrowDown','ArrowUp','Enter'].includes(event.key))return
          event.preventDefault();event.stopPropagation()
          if(!activeOption)return
          if(event.key==='Enter'){onSelect(activeOption);return}
          const index=options.indexOf(activeOption)
          setActive(options[(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length].iso)
        }}/>
      <button type="button" className="quiet" aria-label="بستن فهرست کشورها" onClick={onClose}>×</button>
    </div>
    <div className="phone-country-options" id={listId} role="listbox" aria-label="کشورها">
      {options.map(country=><button key={country.iso} id={listId+'-'+country.iso} type="button" role="option"
        tabIndex={-1} aria-selected={current?.iso===country.iso} data-active={activeOption?.iso===country.iso}
        onClick={()=>onSelect(country)}>
        <span aria-hidden="true">{country.flag}</span><span>{country.fa} <small dir="ltr">{country.en}</small></span>
        <b dir="ltr">{country.code}</b>
      </button>)}
      {!options.length&&<p role="status">کشوری پیدا نشد.</p>}
    </div>
  </div>
}
