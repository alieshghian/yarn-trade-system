import {memo,useRef} from 'react'
import {CargoElevation} from './CargoOrthographic'
import {truckLimits,truckReference} from './truckLaboratory'
import {truckIssueMessage,type InvoiceTruckLoading} from './invoiceTruckLoading'
import {truckHeaderViewBox,useTruckHeaderBounds} from './useTruckHeaderBounds'

export const TruckLoadingPreview=memo(function TruckLoadingPreview({loading,language,compact=false}:{
  loading:InvoiceTruckLoading; language:'fa'|'en'|'zh'; compact?:boolean
}) {
  const {result,issue,grossKg,commercialCBM,warnings}=loading
  const message=truckIssueMessage(issue,language)
  const fa=language==='fa', zh=language==='zh'
  const plan=result.plan
  const surface=useRef<HTMLElement>(null)
  useTruckHeaderBounds(surface,compact?'TRUCK':false)
  const Surface=compact?'span':'section'
  const format=(value:number|null)=>value===null?'—':value.toLocaleString(language,{maximumFractionDigits:4})
  const labels={SACK:fa?'گونی':zh?'袋装':'Sacks',CARTON:fa?'کارتن':zh?'纸箱':'Cartons',PALLET:fa?'پالت':zh?'托盘':'Pallets'}
  return <Surface ref={surface} className={compact?'invoice-approved-truck-compact':'invoice-approved-truck-full'} data-approved-truck-preview={compact?'compact':'full'} data-truck-issue={issue}>
    {plan&&<CargoElevation plan={plan} width={truckReference.width} view="side"
      reference={{...truckReference,interior:result.equipment.interior,viewBox:compact?`0 ${truckHeaderViewBox.top} ${truckHeaderViewBox.width} ${truckHeaderViewBox.height}`:undefined}}/>}
    {!compact&&<>
      <p dir="ltr"><bdi>{format(commercialCBM)} / {truckLimits.capacityCBM} CBM</bdi>{' · '}<bdi>{format(grossKg)} / {truckLimits.grossKg.toLocaleString(language)} kg</bdi></p>
      {message&&<p role="alert">{message}</p>}
      {warnings.map((warning,index)=><p key={index} role="status">{warning}</p>)}
      <p>{fa?'ابعاد محفظه و عرض بلوک کارتن بر مبنای مقادیر نمونهٔ آزمایشگاه‌اند.':zh?'车厢尺寸及纸箱宽度使用实验室示例值。':'Cargo bay and carton widths use Laboratory sample measurements.'}</p>
      {plan?.rows.length ? <table>
        <caption>{fa?'تخصیص ردیف‌های تراک':zh?'卡车货物分配':'Truck row allocations'}</caption>
        <thead><tr>{(fa?['ردیف','بسته‌بندی','تعداد بلوک','طول (mm)','حجم تجاری (CBM)','حجم تخصیصی (CBM)','وزن ناخالص (kg)']:
          zh?['行','包装','块数','长度 (mm)','商业体积 (CBM)','分配体积 (CBM)','毛重 (kg)']:
          ['Row','Packaging','Blocks','Length (mm)','Commercial (CBM)','Allocated (CBM)','Gross (kg)']).map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{plan.rows.map(row=><tr key={row.id}><td>{row.invoiceRowId}</td><td>{labels[row.category]}</td>
          <td>{format(row.lengthsMm.length)}</td><td>{format(row.allocatedLengthMm)}</td><td>{format(row.commercialCBM)}</td>
          <td>{format(row.allocatedPlanningCBM)}</td><td>{format('grossKg' in row?Number(row.grossKg)||null:null)}</td></tr>)}</tbody>
      </table>:null}
    </>}
    {compact&&message&&<small role="status" title={message}>{message}</small>}
  </Surface>
})
