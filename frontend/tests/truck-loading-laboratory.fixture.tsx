import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {CargoElevation} from '../src/components/base-form/container-loading/CargoOrthographic'
import {planLaboratoryTruck,truckLaboratoryMeasurements,truckReference,type TruckLaboratoryRow} from '../src/components/base-form/container-loading/truckLaboratory'

const labels = {SACK:'گونی', CARTON:'کارتن', PALLET:'پالت'}
const caseLabels = {sacks:'تمام‌گونی', cartons:'تمام‌کارتن', pallets:'تمام‌پالت', mixed:'بار ترکیبی'}
const cases = {
  sacks: [['SACK',80,21999]],
  cartons: [['CARTON',80,20000]],
  pallets: [['PALLET',80,21500]],
  mixed: [['SACK',23,6500],['CARTON',26,7300],['PALLET',30.7,7900]],
} as const
type Scenario = keyof typeof cases
function sample(scenario:Scenario):TruckLaboratoryRow[] {
  return cases[scenario].map(([category,commercialCBM,grossKg],index)=>({
    id:String(index),invoiceRowId:String(index+1),product:'نخ آزمایشی',supplier:'آزمایشگاه',
    category,commercialCBM,grossKg,
  }))
}

function TruckLaboratory() {
  const requested = new URLSearchParams(location.search).get('case')
  const initial = requested && Object.hasOwn(cases,requested) ? requested as Scenario : 'mixed'
  const [scenario,setScenario] = useState(initial)
  const [rows,setRows] = useState(()=>sample(initial))
  const [measurements,setMeasurements] = useState(truckLaboratoryMeasurements)
  const [confirmed,setConfirmed] = useState(false)
  const result = planLaboratoryTruck(rows,measurements)
  const format = (value:number|null|undefined) => value == null ? '—' : value.toLocaleString('en',{maximumFractionDigits:4})
  const notes:Record<string,string> = {
    GROSS_WEIGHT_REQUIRED:'وزن ناخالص هر ردیف را وارد کنید.',
    GROSS_WEIGHT_LIMIT:'وزن ناخالص از ۲۲٬۰۰۰ کیلوگرم بیشتر است.',
    COMMERCIAL_CBM_LIMIT:'حجم تجاری از ۸۰ متر مکعب بیشتر است.',
    SECTION_BOUNDS:'ابعاد بلوک در محفظه جا نمی‌شود.',
    MEASUREMENTS_REQUIRED:'اندازه‌های داخلی و عرض بلوک کارتن را کامل کنید.',
    ROW_WITHOUT_BLOCK:'برای یک ردیف، بلوک مصوب قابل‌تخصیص نیست.',
    ROW_CBM_REQUIRED:'حجم تجاری هر ردیف باید بیشتر از صفر باشد.',
  }
  return <>
    <h1>آزمایشگاه بارگیری تراک</h1>
    <p>عرض و ارتفاع داخلی و عرض بلوک کارتن، مقادیر نمونهٔ آزمایشگاه‌اند. برای بررسی یک وسیلهٔ واقعی، اندازه‌ها را از اندازه‌گیری وارد کنید.</p>
    <label>سناریو<select value={scenario} onChange={event=>{
      const selected=event.currentTarget.value as Scenario
      setScenario(selected);setRows(sample(selected));setConfirmed(false)
    }}>{Object.keys(cases).map(key=><option key={key} value={key}>{caseLabels[key as Scenario]}</option>)}</select></label>
    {([['widthMm','عرض محفظه (mm)'],['heightMm','ارتفاع محفظه (mm)'],['cartonBlockWidthMm','عرض بلوک کارتن (mm)']] as const).map(([key,label])=>
      <label key={key}>{label}<input type="number" min={1} value={measurements[key]||''} onChange={event=>{
        setMeasurements({...measurements,[key]:Number(event.currentTarget.value)});setConfirmed(false)
      }}/></label>)}
    {result.plan&&<CargoElevation plan={result.plan} view="side" width={truckReference.width} reference={{...truckReference,interior:result.equipment.interior}}/>}
    <table>
      <thead><tr>{['ردیف','بسته‌بندی','حجم تجاری (CBM)','وزن ناخالص (kg)','بلوک','طول (mm)','حجم تخصیصی (CBM)','حجم هندسی (CBM)'].map(heading=><th key={heading}>{heading}</th>)}</tr></thead>
      <tbody>{rows.map((row,index)=>{
        const allocation=result.plan?.rows[index]
        return <tr key={row.id}><td>{row.invoiceRowId}</td><td>{labels[row.category]}</td>
          {(['commercialCBM','grossKg'] as const).map(key=><td key={key}>
            <input aria-label={`${key==='grossKg'?'وزن ناخالص':'حجم تجاری'} ردیف ${row.invoiceRowId}`} type="number" min={0} step="any"
              data-row-measure={key} value={row[key]??''} onChange={event=>{
                const value=event.currentTarget.value
                setRows(rows.map((item,itemIndex)=>itemIndex!==index?item:{...item,[key]:value===''&&key==='grossKg'?null:Number(value)}))
                setConfirmed(false)
              }}/></td>)}
          <td>{format(allocation?.lengthsMm.length)}</td><td>{format(allocation?.allocatedLengthMm)}</td>
          <td>{format(allocation?.allocatedPlanningCBM)}</td><td>{format(allocation?.physicalBoundingCBM)}</td></tr>
      })}</tbody>
    </table>
    <p>حجم تجاری {format(result.commercialCBM)} CBM · حجم تخصیصی {format(result.plan?.rows.reduce((sum,row)=>sum+row.allocatedPlanningCBM,0))} CBM · حجم هندسی {format(result.plan?.visualBoundingCBM)} CBM · طول خالی {format(result.plan?.remainingLengthMm)} mm · وزن ناخالص {format(result.grossKg)} kg</p>
    {result.errors.length>0&&<ul role="alert">{result.errors.map((error,index)=><li key={error+index}>{notes[error]??error}</li>)}</ul>}
    <button type="button" disabled={!result.canConfirm} onClick={()=>setConfirmed(true)}>تأیید آزمایشگاهی بار</button>
    <output>{confirmed?'در آزمایشگاه تأیید شد.':''}</output>
    <script type="application/json" id="truck-result">{JSON.stringify(result)}</script>
  </>
}

createRoot(document.getElementById('root')!).render(<TruckLaboratory/>)
