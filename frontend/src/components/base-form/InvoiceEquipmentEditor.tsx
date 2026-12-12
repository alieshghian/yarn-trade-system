import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { currentUserKey } from '../../api'
import { FormDocumentDialog } from './FormDocumentDialog'
import { FormValueList } from './FormValueList'
import { containerKey, type EquipmentMatch } from './invoiceShipments'

type Candidate = { equipment: EquipmentMatch; verify?:boolean; index?:number; unavailable?:string; full?:boolean; review: {
  issue?: {column:string;message:string}; load:number; capacity:number; occupied:number; incoming:number;
  gross:number; incomingGross:number; payload:number
} }

export function InvoiceEquipmentEditor({ number, type, mode, language, find, onSave, onClose, candidates, onCorrectWeight, swapTargets, onSwap, preview, oversize, onUseTruck, fittingTypes }: {
  number: string; type: string; mode: string; language: 'fa' | 'en' | 'zh'
  find: (number: string, signal: AbortSignal) => Promise<EquipmentMatch>
  onSave: (value: EquipmentMatch, shownLoad?:number) => string | undefined
  onClose: () => void
  candidates: readonly Candidate[]
  onCorrectWeight: (candidate:Candidate) => void
  swapTargets: readonly string[]
  onSwap: (number:string, approved:boolean) => {message?:string;overage?:boolean;totals?:{number:string;volume:number;gross:number}[]}
  preview?: (equipment:EquipmentMatch)=>Candidate['review']|undefined
  oversize?: Candidate
  onUseTruck?: ()=>void
  fittingTypes?: readonly string[]
}) {
  const fa = language === 'fa'
  const road = mode === 'ROAD'
  const eligibleContainerTypes = fittingTypes ?? (mode === 'RAIL' ? ['40HQ', '40GP'] : ['40HQ', '40GP', '20GP'])
  const preferenceKey = 'invoice-equipment-default:' + currentUserKey() + ':' + mode
  const [preferredType, setPreferredType] = useState(() => globalThis.localStorage?.getItem(preferenceKey) ?? '40HQ')
  const defaultType = eligibleContainerTypes.includes(preferredType) ? preferredType
    : eligibleContainerTypes.includes('40HQ') ? '40HQ' : eligibleContainerTypes[0] ?? '40HQ'
  const selectable = (candidate:Candidate) => !candidate.unavailable && !candidate.review.issue
  const available = candidates.filter(selectable)
  const continuation = !road && !number && available.length === 1 && !available[0].verify ? available[0] : undefined
  const [input, setInput] = useState(road ? '' : continuation?.equipment.number ?? number)
  const [selected, setSelected] = useState(road ? 'TRUCK' : type === '40HC' ? '40HQ' : type || defaultType)
  const [error, setError] = useState('')
  const [numberInvalid, setNumberInvalid] = useState(false)
  const [chosen, setChosen] = useState<Candidate | undefined>(continuation)
  const [inspected, setInspected] = useState<Candidate>()
  const [newNumber, setNewNumber] = useState(!road && !number && candidates.length > 0 && candidates.every(candidate=>candidate.full))
  const [checked, setChecked] = useState<Candidate>()
  const [registration, setRegistration] = useState<EquipmentMatch>()
  const [swap, setSwap] = useState('')
  const swapReview = swap ? onSwap(swap,false) : undefined
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const typeControl = useRef<HTMLDivElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const numberControl = useRef<HTMLInputElement>(null)
  const correction = useRef<HTMLButtonElement>(null)
  const firstAvailable = fittingTypes?.map(type=>candidates.find(candidate=>selectable(candidate) &&
    (candidate.equipment.containerType==='40HC'?'40HQ':candidate.equipment.containerType)===type)).find(Boolean) ?? candidates.find(selectable)
  const firstCorrectable = candidates.find(candidate=>!candidate.unavailable && candidate.review.issue)
  const typedTruck = road ? candidates.find(candidate=>containerKey(candidate.equipment.number)===containerKey(input)) : undefined
  const truckEquipment = {number:input.trim(),containerType:'TRUCK',transportMode:mode}
  const truckReview = road && !typedTruck && preview?.(truckEquipment)
  const liveTruck:Candidate|undefined = typedTruck ?? (truckReview ? {equipment:truckEquipment,review:truckReview} : undefined)
  const current = inspected ?? chosen ?? checked ?? liveTruck ?? firstAvailable ?? firstCorrectable ?? candidates[0]
  const canCorrect = current && (road || current===checked) && current.review.issue && !current.unavailable
  const statusOnly = !input && !newNumber && current && !selectable(current)
  useLayoutEffect(() => {
    ;((chosen ? confirm.current : numberControl.current) ?? correction.current)?.focus({preventScroll:true})
  }, [])
  useLayoutEffect(() => {
    if (busy) return
    if (registration) typeControl.current?.querySelector('input')?.focus({preventScroll:true})
    else if (checked?.review.issue) correction.current?.focus({preventScroll:true})
  }, [busy,registration,checked])
  const validNumber = (value: string) => road || /^[A-Z0-9]+$/i.test(value) || (number !== '' && value === number)
  useEffect(() => () => request.current?.abort(), [])
  const label = road ? fa ? 'شماره تراک' : 'Truck number' : fa ? 'شماره کانتینر' : 'Container number'
  const newContainerLabel = fa ? 'شماره کانتینر جدید' : 'New container number'
  const focusType = () => typeControl.current?.querySelector('input')?.focus({preventScroll:true})
  const selectCurrent = (candidate:Candidate) => {
    if (!selectable(candidate)) return
    setChosen(candidate)
    setChecked(undefined)
    setNewNumber(false)
    setInspected(undefined)
    setInput(candidate.equipment.number)
    setSelected(candidate.equipment.containerType==='40HC' ? '40HQ' : candidate.equipment.containerType ?? '40HQ')
    setError('')
    setNumberInvalid(false)
    confirm.current?.focus()
  }
  const inputCandidate = () => {
    if (!input) return
    // A real equipment identifier takes precedence over a positional shortcut.
    return candidates.find(candidate=>containerKey(candidate.equipment.number)===containerKey(input)) ??
      (!road && !newNumber && /^[1-9]\d*$/.test(input) ? candidates.find(candidate=>candidate.index===Number(input)) : undefined)
  }
  const pickFromInput = (candidate:Candidate) => {
    if (selectable(candidate)) selectCurrent(candidate)
    else {
      setInspected(undefined)
      setChosen(undefined)
      setChecked(candidate)
      setError('')
      setNumberInvalid(true)
    }
  }
  const finishEquipment = (equipment:EquipmentMatch, shownLoad?:number) => {
    const review = preview?.(equipment)
    setRegistration(undefined)
    if (review && (review.issue || review.load>Math.max(1,shownLoad ?? 0)+1e-8)) {
      const candidate={equipment,review}
      setInspected(undefined)
      if (review.issue) {
        setChosen(undefined)
        setChecked(candidate)
      } else {
        selectCurrent(candidate)
        requestAnimationFrame(()=>confirm.current?.focus())
      }
      return
    }
    setError(onSave(equipment,shownLoad) ?? '')
  }

  if (oversize) return <FormDocumentDialog language={language} title={label} onClose={onClose}>
    <div className="invoice-shipment-form">
      <EquipmentForecast candidate={oversize} fa={fa}/>
      <p className="invoice-shipment-error">{road
        ? fa?'بار این ردیف از ظرفیت مجاز تراک بیشتر است.':'This row exceeds truck capacity.'
        : fa?'این ردیف در هیچ‌یک از انواع کانتینر جا نمی‌شود.':'This row exceeds the capacity of every container type.'}</p>
      <div className="form-document-settings-buttons">
        <button ref={correction} type="button" data-equipment-correct onClick={()=>onCorrectWeight(oversize)}>{fa?'اصلاح وزن':'Correct weight'}</button>
        {onUseTruck && <button type="button" onClick={onUseTruck}>{fa?'حمل با تراک':'Use truck'}</button>}
        <button type="button" onClick={onClose}>{fa?'انصراف':'Cancel'}</button>
      </div>
    </div>
  </FormDocumentDialog>

  return <FormDocumentDialog language={language} title={newNumber ? newContainerLabel : label} onClose={onClose}>
    <form className="invoice-shipment-form" noValidate onKeyDown={event => {
      if (event.key !== 'Enter' || typeControl.current?.contains(event.target as Node) || !(event.target instanceof HTMLInputElement ||
        event.target === confirm.current || event.target instanceof HTMLButtonElement && event.target.hasAttribute('data-equipment-candidate')) || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat || busy) return
      if (road && event.target===numberControl.current && canCorrect) { correction.current?.focus(); return }
      if (event.target instanceof HTMLButtonElement && event.target.hasAttribute('data-equipment-candidate')) event.target.click()
      else if (chosen && event.target===numberControl.current) confirm.current?.focus()
      else if (event.target===numberControl.current) {
        const candidate = road ? undefined : inputCandidate() ?? (!input && !newNumber ? firstAvailable ?? firstCorrectable : undefined)
        if (candidate) pickFromInput(candidate)
        else if (newNumber && input && validNumber(input)) focusType()
        else event.currentTarget.requestSubmit()
      }
      else if (road || event.target === confirm.current) event.currentTarget.requestSubmit()
    }} onSubmit={async event => {
      event.preventDefault()
      if (request.current) return
      if (swap) { if (!swapReview?.message) setError(onSwap(swap,true).message ?? ''); return }
      if (registration) { finishEquipment({...registration,containerType:selected}); return }
      if (chosen && !chosen.verify && !chosen.review.issue) { setError(onSave(chosen.equipment,chosen.review.load) ?? ''); return }
      const typedCandidate = !chosen && (road && typedTruck && selectable(typedTruck) ? undefined : inputCandidate() ?? (statusOnly ? current : undefined))
      if (typedCandidate) { pickFromInput(typedCandidate); return }
      if (!input.trim() || !validNumber(input)) {
        setError(fa ? 'شماره را به‌درستی وارد کنید.' : 'Enter a valid equipment number.')
        setNumberInvalid(true)
        numberControl.current?.focus()
        return
      }
      const controller = new AbortController()
      request.current = controller
      setBusy(true)
      setError('')
      try {
        const match = await find(input.trim(), controller.signal)
        controller.signal.throwIfAborted()
        if (match.loadingClosed && containerKey(match.number) !== containerKey(number)) {
          setNumberInvalid(true)
          setError(fa ? 'بارگیری این کانتینر بسته شده است.' : 'Loading for this container is closed.')
          return
        }
        const registeredType = match.containerType === '40HC' ? '40HQ' : match.containerType
        const existingType = containerKey(match.number)===containerKey(number) ? (type==='40HC' ? '40HQ' : type) : ''
        const nextType = registeredType || chosen?.equipment.containerType || existingType || (road ? 'TRUCK' : newNumber ? selected : defaultType)
        if ((match.transportMode && match.transportMode !== mode) || (nextType && (nextType === 'TRUCK') !== road)) {
          setError(fa ? 'روش حمل با وسیلهٔ ثبت‌شده مطابقت ندارد.' : 'The transport method does not match the registered equipment.')
          return
        }
        setSelected(nextType)
        const equipment = {...match,roster:match.roster ?? chosen?.equipment.roster,containerType:nextType}
        if (!road && !newNumber && !chosen && !registeredType && !existingType && !match.roster) {
          setRegistration(equipment)
          return
        }
        const shownTruckLoad = road && current===liveTruck && liveTruck && selectable(liveTruck) ? liveTruck.review.load : undefined
        finishEquipment(equipment,chosen?.review.load ?? shownTruckLoad)
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        request.current = null
        if (!controller.signal.aborted) setBusy(false)
      }
    }}>
      {!swap && !registration && current && <EquipmentForecast candidate={current} fa={fa}/>}
      {!swap && !registration && candidates.length>0 && <ol className="equipment-candidates" aria-label={fa?'کانتینرهای بارنامه':'Containers on the bill'}>
        {candidates.map(candidate=>{
          const {equipment,review,index}=candidate
          const disabled=!selectable(candidate)
          return <li key={equipment.number} onPointerEnter={()=>setInspected(candidate)}>
            <button type="button" data-equipment-candidate disabled={disabled}
              aria-pressed={chosen?.equipment.number===equipment.number}
              aria-invalid={Boolean(review.issue)||undefined}
              title={[equipment.number,equipment.containerType,candidate.unavailable ?? review.issue?.message].filter(Boolean).join(' · ')}
              onFocus={()=>setInspected(candidate)} onClick={()=>selectCurrent(candidate)}>
              <span className="equipment-choice-shape">
                <span aria-hidden="true" style={{width:Math.min(100,100*review.occupied/review.capacity)+'%'}}/>
                <bdi>{equipment.number}</bdi>
              </span>
              <span className="equipment-choice-index">{index?.toLocaleString(fa?'fa-IR':'en-US')}</span>
            </button>
          </li>
        })}
      </ol>}
      {!swap && !registration && (canCorrect || !road) && <div className="equipment-forecast-actions">
        {canCorrect && <button ref={correction} type="button" data-equipment-correct
          onClick={()=>onCorrectWeight(current)}>{fa?'اصلاح وزن':'Correct weight'}</button>}
        {!road && <button type="button" onClick={()=>{
          setChosen(undefined);setInspected(undefined);setChecked(undefined);setInput('');setError('');setNumberInvalid(false)
          setSelected(defaultType)
          setNewNumber(true);numberControl.current?.focus()
        }}>{fa?'کانتینر جدید':'New container'}</button>}
      </div>}
      {swapTargets.length>0 && <label>{fa?'جابه‌جایی کل بار با کانتینر':'Swap all cargo with container'} <select aria-label={fa?'جابه‌جایی بار':'Swap cargo'} value={swap}
        onChange={event=>{setSwap(event.target.value);setError('')}}><option value="">{fa?'انتخاب کانتینر…':'Choose container…'}</option>
        {swapTargets.map(target=><option key={target}>{target}</option>)}</select></label>}
      {swapReview?.message && <p role="alert">{swapReview.message}</p>}
      {swapReview?.overage && <p>{fa?'جابه‌جایی مجاز است و اضافه‌بار با همین تأیید ثبت می‌شود.':'The swap is allowed. Confirm to accept the overage.'}</p>}
      {swapReview?.totals && <ul aria-label={fa?'بار پس از جابه‌جایی':'Cargo after swap'}>
        {swapReview.totals.map(item=><li key={item.number}><bdi>{item.number} · {item.volume.toFixed(2)} CBM · {item.gross.toLocaleString()} kg</bdi></li>)}
      </ul>}
      {!swap && <>
      <div className={road ? undefined : 'invoice-equipment-fields'}>
      {registration ? <span>{label} <bdi>{registration.number}</bdi></span> : <label>{newNumber ? newContainerLabel : label}<input ref={numberControl} aria-invalid={numberInvalid || undefined} maxLength={40} dir="ltr" lang={road ? undefined : 'en'} data-typing-language={road ? undefined : 'en'}
        aria-describedby={candidates.length && !road && !newNumber ? 'equipment-number-hint' : undefined}
        value={input} readOnly={busy} onFocus={road ? undefined : event => event.currentTarget.select()} onChange={event => {
          const value = road ? event.target.value : event.target.value.replace(/[۰-۹٠-٩]/g,digit=>
            String(digit.charCodeAt(0)-(digit>='۰' ? '۰' : '٠').charCodeAt(0)))
          if (!value || validNumber(value)) { setInput(road ? value : value.toUpperCase());setChosen(undefined);setInspected(undefined);setChecked(undefined);setError('');setNumberInvalid(false) }
          else { setNumberInvalid(true);setError(fa ? 'شماره کانتینر فقط حروف و ارقام انگلیسی می‌پذیرد.' : 'Use only English letters and digits for the container number.') }
        }}/></label>}
      {!road && !current && !newNumber && !registration && <span>{fa?'نوع پیشنهادی':'Default type'} <bdi>{selected}</bdi></span>}
      {(newNumber || registration) && <>
        <div ref={typeControl} data-equipment-type>
          <span>{fa?'نوع کانتینر جدید':'New container type'}</span>
          <FormValueList field="container-type" label={fa?'نوع کانتینر جدید':'New container type'}
            primary={selected} listPrimary={defaultType} numbers={[...eligibleContainerTypes]} disabled={busy} fa={fa}
            listLabel={fa?'نمایش نوع کانتینر':'Show container types'} fitResults browseOnly canAdd={false}
            canEdit={()=>false} canRemove={()=>false} onChange={()=>false}
            onSelectValue={value=>{
              setSelected(value)
              requestAnimationFrame(()=>requestAnimationFrame(()=>confirm.current?.focus({preventScroll:true})))
            }}/>
        </div>
        <button type="button" disabled={selected === defaultType} onClick={()=>{
          localStorage.setItem(preferenceKey, selected)
          setPreferredType(selected)
        }}>{fa?'ذخیرهٔ نوع پیش‌فرض':'Save type as default'}</button>
        {registration && <button type="button" onClick={()=>{
          setRegistration(undefined)
          requestAnimationFrame(()=>numberControl.current?.focus())
        }}>{fa?'بازگشت به شماره':'Back to number'}</button>}
      </>}
      </div>
      {candidates.length>0 && !road && !newNumber && !registration && <small id="equipment-number-hint">{fa?'شمارهٔ زیر کادر یا شمارهٔ واقعی کانتینر را وارد کنید.':'Enter the number below a container or its actual identifier.'}</small>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="form-document-settings-buttons">
        <button ref={confirm} type="submit" disabled={busy||Boolean(swapReview?.message || chosen?.review.issue || road && input && current && !selectable(current))}>
          {statusOnly && !registration && !swap ? (fa?'بررسی ظرفیت':'Review capacity') : (fa?'تأیید':'Confirm')}</button>
        <button type="button" onClick={onClose}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}

function EquipmentForecast({candidate,fa}:{candidate:Candidate;fa:boolean}) {
  const {equipment,review,unavailable}=candidate
  const {capacity,occupied,incoming,gross,incomingGross,issue,load,payload}=review
  const addedVolume = unavailable ? 0 : incoming
  const addedGross = unavailable ? 0 : incomingGross
  const volume=occupied+addedVolume
  const volumeUse=100*volume/capacity
  const volumeExcess=Math.max(0,volumeUse-100)
  const excess=Math.max(0,100*(Math.max(load,(gross+incomingGross)/payload)-1))
  const over=!unavailable && excess>0.001
  const volumeIsLimit=Math.abs(volumeExcess-excess)<0.001
  const status=unavailable ?? issue?.message ?? (over
    ? fa ? `مجاز · ${volumeIsLimit ? 'حجم' : 'بارگیری مرجع'} ${excess.toFixed(1)}٪ بیش از ظرفیت`
      : `Allowed · ${excess.toFixed(1)}% over ${volumeIsLimit ? 'CBM' : 'planning'} capacity`
    : fa ? 'مجاز' : 'Allowed')
  const availability=unavailable || issue ? 'blocked' : over ? 'allowed' : 'normal'
  return <div className="equipment-forecast">
    <div className="equipment-preview invoice-container-cell" dir="ltr"
      data-equipment-overage={over ? availability : undefined}
      style={{'--prior':Math.min(100,100*occupied/capacity)+'%','--projected':Math.min(100,volumeUse)+'%',
        '--excess':excess+'%'} as React.CSSProperties}>
      <div className="invoice-container-gauge">
        <span aria-hidden="true"/>
        <bdi>{equipment.number && equipment.number+' · '}{equipment.containerType==='40HC' ? '40HQ' : equipment.containerType}</bdi>
        <small>{volume.toFixed(2)} / {capacity} CBM · {volumeUse.toFixed(1)}%</small>
      </div>
    </div>
    <div className="equipment-forecast-metrics" aria-live="polite">
      <span>{fa?'وزن ناخالص':'Gross weight'} <bdi>{unavailable ? gross.toLocaleString() :
        `${gross.toLocaleString()} + ${addedGross.toLocaleString()} = ${(gross+addedGross).toLocaleString()}`} kg</bdi></span>
      <strong data-equipment-load-status={availability}>{candidate.verify && equipment.roster &&
        <span>{fa?'آزاد در بارنامهٔ':'Available on bill'} <bdi>{equipment.roster.number}</bdi> · </span>}{status}</strong>
    </div>
  </div>
}
