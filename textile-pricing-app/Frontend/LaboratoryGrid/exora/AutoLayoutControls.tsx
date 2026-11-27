import { useState } from 'react'
import { TypingInput } from './TypingField'
import { defaultInlineGap, maxInlineGap, maxRowGap, maxRows, type AutoLayoutSettings } from './layoutGeometry'

const maxFieldsPerRow=12
type Override={key:number;row:string;count:string}

export function AutoLayoutControls({groups,groupTitles,rowsByGroup,busy,apply}:{
  groups:string[];groupTitles?:Map<string,string>;rowsByGroup:Map<string,number[]>;busy:boolean;apply:(group:string,settings:AutoLayoutSettings)=>void
}) {
  const [group,setGroup]=useState('')
  const [scope,setScope]=useState('row')
  const [row,setRow]=useState('')
  const [count,setCount]=useState('4')
  const [inlineGap,setInlineGap]=useState(String(defaultInlineGap))
  const [rowGap,setRowGap]=useState('14')
  const [overrides,setOverrides]=useState<Override[]>([])
  const [nextKey,setNextKey]=useState(1)
  const activeGroup=group||groups[0]
  const rows=rowsByGroup.get(activeGroup)??[]
  const activeRow=rows.includes(+row)?+row:rows[0]
  const single=scope==='row'
  const valid=(raw:string,min:number,max:number)=>raw!==''&&Number.isInteger(+raw)&&+raw>=min&&+raw<=max
  const rowCounts=Object.fromEntries(overrides.map(item=>[+item.row,+item.count]))
  const canApply=valid(count,1,maxFieldsPerRow)&&valid(inlineGap,0,maxInlineGap)&&valid(rowGap,0,maxRowGap)&&
    (single?Boolean(activeRow):overrides.every(item=>valid(item.row,1,maxRows)&&valid(item.count,1,maxFieldsPerRow))&&
      Object.keys(rowCounts).length===overrides.length)
  function update(key:number,patch:Partial<Override>){
    setOverrides(items=>items.map(item=>item.key===key?{...item,...patch}:item))
  }
  return <details className="layout-auto-arrange">
    <summary>چیدمان خودکار ردیف‌ها</summary>
    <div className="layout-navigation-controls">
      {groups.length>1&&<label>بخش فرم <select aria-label="بخش فرم" value={group||groups[0]} onChange={event=>setGroup(event.target.value)}>
        {groups.map(item=><option key={item} value={item}>{groupTitles?.get(item)||(item==='main'?'اصلی':'اطلاعات مالک')}</option>)}
      </select></label>}
      <label>محدوده <select aria-label="محدوده" value={scope} onChange={event=>setScope(event.target.value)}>
        <option value="row">فقط یک ردیف</option>
        <option value="all">همهٔ ردیف‌های این بخش</option>
      </select></label>
      {single&&<label>ردیف برای چیدمان <select aria-label="ردیف برای چیدمان" value={activeRow??''} onChange={event=>setRow(event.target.value)}>
        {rows.map(number=><option key={number} value={number}>{number}</option>)}
      </select></label>}
      <label>{single?'تعداد جای فیلد در ردیف':'تعداد فیلد در هر ردیف'} <TypingInput type="number" min={1} max={maxFieldsPerRow}
        aria-label={single?'تعداد جای فیلد در ردیف':'تعداد فیلد در هر ردیف'}
        value={count} onChange={event=>setCount(event.target.value)}/></label>
      <label>فاصلهٔ افقی (پیکسل) <TypingInput type="number" aria-label="فاصلهٔ افقی چیدمان خودکار" min={0} max={maxInlineGap}
        value={inlineGap} onChange={event=>setInlineGap(event.target.value)}/></label>
      <label>فاصلهٔ عمودی (پیکسل) <TypingInput type="number" aria-label="فاصلهٔ عمودی چیدمان خودکار" min={0} max={maxRowGap}
        value={rowGap} onChange={event=>setRowGap(event.target.value)}/></label>
      {!single&&<button type="button" className="quiet" disabled={busy||overrides.length===maxRows} onClick={()=>{
        const row=Array.from({length:maxRows},(_,index)=>index+1).find(row=>!(row in rowCounts))
        setOverrides(items=>[...items,{key:nextKey,row:String(row??''),count}])
        setNextKey(key=>key+1)
      }}>تعداد متفاوت برای یک ردیف</button>}
      <button type="button" disabled={busy||!canApply||!groups.length} onClick={()=>
        apply(activeGroup,{count:+count,rowCounts,inlineGap:+inlineGap,rowGap:+rowGap,onlyRow:single?activeRow:undefined})
      }>{single?'چیدن همین ردیف':'چیدن فیلدها'}</button>
    </div>
    {single&&<p>جای اضافه خالی می‌ماند. اگر فیلدهای ردیف بیشتر باشند، فیلدهای اضافه به انتهای بخش می‌روند.</p>}
    {!single&&overrides.map((item,index)=><div key={item.key} className="layout-navigation-controls">
      <label>شمارهٔ ردیف <TypingInput type="number" aria-label={'شمارهٔ ردیف استثنا '+(index+1)} min={1} max={maxRows}
        value={item.row} onChange={event=>update(item.key,{row:event.target.value})}/></label>
      <label>تعداد فیلد <TypingInput type="number" aria-label={'تعداد فیلد ردیف استثنا '+(index+1)} min={1} max={maxFieldsPerRow}
        value={item.count} onChange={event=>update(item.key,{count:event.target.value})}/></label>
      <button type="button" className="quiet" aria-label={'برداشتن استثنا '+(index+1)}
        onClick={()=>setOverrides(items=>items.filter(row=>row.key!==item.key))}>برداشتن استثنا</button>
    </div>)}
    {!single&&Object.keys(rowCounts).length!==overrides.length&&<p role="status">شمارهٔ ردیف‌های استثنا باید متفاوت باشد.</p>}
  </details>
}
