import {packagingVolumeSettings} from './packagingVolume'
import {FieldComponentSettingsControls} from './ComponentListSettingsControls'
import {isListComponentField} from './componentListSettings'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FieldRulesControls } from './FieldRulesControls'
import type { FormSchemaDraft, FormSchemaField, FormSchemaLocale } from './formSchema'
import { invoiceAttachmentsComponentId } from './documentAttachmentContract'
import { getFormComponentById, getFormComponentPresets, getFormComponents } from './componentRegistry'
import { addDocumentAction, addDocumentField, convertDocumentFieldToComponent, effectiveFieldComponentId, fieldComponentChoice, findDocumentFieldByLabel, type FieldBlueprint } from './formDocumentControls'
import { addDocumentColumn, fieldColumnConflict, columnSourceFields, columnLabelMismatch, fieldColumnLinks, keepColumnLabelIndependent, keepIndependentField, linkFieldToColumn, syncColumnLabelFromField, syncColumnLabelToField, unresolvedFormFields, unlinkFieldFromColumn, updateDocumentColumn } from './formTableStructure'
import { removeManagedFormField, renameManagedFormField } from './laboratoryFormDraftState'
import {normalizeCodeComponentSettings,codeSettingsError,suggestComponentCode,type CodeComponentSettings} from './serialCode'
import {fieldCodeSettings} from './componentBehavior'
import {derivedFieldSettings, moveDerivedSource, type DerivedFieldSettings} from './derivedField'
import {invoiceContainerBinding,invoiceContainerIndicatorId,type InvoiceContainerBinding} from './invoiceContainerBinding'

/** One settings fragment for the existing creation/editor/library screens; not a new input renderer. */
export function codeSettingsControls(settings:CodeComponentSettings,onChange:(settings:CodeComponentSettings)=>void,sample=false,forceIncremental=false){
 const parts=Array.isArray(settings.segments)?settings.segments.filter(part=>part&&typeof part.kind==='string'):[],update=(patch:Partial<CodeComponentSettings>)=>onChange({...settings,...patch})
 return <fieldset className="code-settings-controls"><legend>تنظیم کد</legend>
  <label>قالب کاراکتر<select aria-label={sample?'قالب کد آزمایشی':'قالب کد'} value={settings.mode} onChange={event=>update({mode:event.target.value as CodeComponentSettings['mode']})}><option value="number">فقط عدد</option><option value="letters">فقط حروف انگلیسی A-Z</option><option value="alphanumeric">حروف انگلیسی و عدد</option></select></label>
  <label className="form-document-check"><input type="checkbox" aria-label="کد اجباری" checked={settings.required} onChange={event=>update({required:event.target.checked})}/>ورود اجباری</label>
  <label className="form-document-check"><input type="checkbox" aria-label="کد یکتا" checked={settings.unique} onChange={event=>update({unique:event.target.checked})}/>کنترل یکتایی</label>
  <label className="form-document-check"><input type="checkbox" aria-label="پیشنهاد افزایشی کد" disabled={forceIncremental} checked={forceIncremental||settings.incremental} onChange={event=>update({incremental:event.target.checked})}/>پیشنهاد افزایشی برای ثبت جدید</label>
  <label>سیاست قالب<select aria-label="سیاست قالب کد" value={settings.format??'legacy'} onChange={event=>update({format:event.target.value as 'legacy'|'segments',...(event.target.value==='segments'&&!parts.length?{segments:settings.mode==='number'?[{kind:'number',length:settings.suffixWidth}]:settings.mode==='letters'?[{kind:'letters',length:2}]:[{kind:'letters',length:2},{kind:'number',length:settings.suffixWidth}]}:{})})}><option value="legacy">سازگاری با کد قدیمی؛ جداکننده مجاز</option><option value="segments">قالب چندبخشی محدود</option></select></label>
  <label>طول ثابت (خالی یعنی آزاد)<input type="number" min="1" max="128" aria-label="طول ثابت کد" value={settings.fixedLength??''} onChange={event=>update({fixedLength:event.target.value?Number(event.target.value):undefined})}/></label>
  <label>حداکثر طول<input type="number" min="1" max="128" aria-label="حداکثر طول کد" value={settings.maxLength??''} onChange={event=>update({maxLength:event.target.value?Number(event.target.value):undefined})}/></label>
  {settings.format==='segments'?<>
   {parts.map((part,index)=><fieldset key={index}><legend>بخش {index+1} از چپ</legend><label>نوع بخش<select aria-label={'نوع بخش کد '+(index+1)} value={part.kind} onChange={event=>update({segments:parts.map((p,i)=>i===index?{...p,kind:event.target.value as 'number'|'letters'}:p)})}><option value="letters">حروف انگلیسی</option><option value="number">عدد</option></select></label><label>طول بخش<input type="number" min="1" max={part.kind==='number'?12:64} aria-label={'طول بخش کد '+(index+1)} value={part.length} onChange={event=>update({segments:parts.map((p,i)=>i===index?{...p,length:Number(event.target.value)}:p)})}/></label>{part.kind==='number'&&<label>شروع پس از سرریز<select aria-label={'شروع بخش عددی '+(index+1)} value={part.minimum??1} onChange={event=>update({segments:parts.map((p,i)=>i===index?{...p,minimum:Number(event.target.value) as 0|1}:p)})}><option value="0">صفر</option><option value="1">یک</option></select></label>}<button type="button" onClick={()=>update({segments:parts.filter((_,i)=>i!==index),incrementOrder:undefined})}>حذف بخش {index+1}</button></fieldset>)}
   <button type="button" disabled={parts.length>=16} onClick={()=>update({segments:[...parts,{kind:settings.mode==='letters'?'letters':'number',length:1}],incrementOrder:undefined})}>افزودن بخش کد</button>
   <label>ترتیب افزایش؛ شمارهٔ بخش‌ها از سریع‌ترین<input dir="ltr" aria-label="ترتیب افزایش بخش‌های کد" value={settings.incrementOrder?.map(i=>i+1).join(',')??''} placeholder={parts.map((_,i)=>parts.length-i).join(',')} onChange={event=>update({incrementOrder:event.target.value?event.target.value.split(',').map(i=>Number(i.trim())-1):undefined})}/></label>
  </>:<label>حداقل رقم انتهایی در قالب قدیمی<input type="number" min="1" max="12" aria-label={sample?'تعداد رقم شماره آزمایشی':'تعداد رقم انتهایی'} value={settings.suffixWidth} onChange={event=>update({suffixWidth:Number(event.target.value)})}/></label>}
  <small>کدها با ارقام ASCII و حروف بزرگ انگلیسی ذخیره می‌شوند. انتخاب قالب جدید، دادهٔ قدیمی را تبدیل نمی‌کند. قالب محدود در انتهای ظرفیت متوقف می‌شود.</small>
  {codeSettingsError(settings)&&<p role="alert">{codeSettingsError(settings)}</p>}
 </fieldset>
}

type Common = { schema: FormSchemaDraft; language: FormSchemaLocale; onChange: (schema: FormSchemaDraft) => void }

export function DerivedSourceControls({ fields, language, selectedIds, separator, onSelectionChange, onOrderChange, onSeparatorChange, formats={},onFormatsChange, excludeId }: {
  fields: readonly FormSchemaField[]; language: FormSchemaLocale; selectedIds: readonly string[]; separator: string
  formats?:DerivedFieldSettings['sourceFormats'];onFormatsChange?:(formats:NonNullable<DerivedFieldSettings['sourceFormats']>)=>void;
  onSelectionChange: (ids: string[]) => void; onOrderChange: (ids: string[]) => void; onSeparatorChange: (separator: string) => void; excludeId?: string
}) {
  const fa=language==='fa', selected=selectedIds.filter((id,index)=>id!==excludeId&&selectedIds.indexOf(id)===index&&fields.some(field=>field.id===id))
  const labels:Record<FormSchemaLocale,{sources:string;order:string;separator:string;empty:string;up:string;down:string;remove:string}>={
    fa:{sources:`فیلدهای منبع؛ فقط موارد انتخاب‌شده نمایش داده می‌شوند (${selected.length}/${fields.filter(field=>field.id!==excludeId).length})`,order:`ترتیب نمایش؛ مورد بالاتر زودتر می‌آید (${selected.length})`,separator:'جداکنندهٔ بین مقادیر',empty:'هنوز فیلد منبعی انتخاب نشده است.',up:'جابجایی به ترتیب بالاتر',down:'جابجایی به ترتیب پایین‌تر',remove:'حذف منبع'},
    en:{sources:`Source fields; only selected fields are displayed (${selected.length}/${fields.filter(field=>field.id!==excludeId).length})`,order:`Display order; earlier items appear first (${selected.length})`,separator:'Separator between values',empty:'No source fields selected yet.',up:'Move earlier',down:'Move later',remove:'Remove source'},
    zh:{sources:`来源字段（仅显示已选字段，${selected.length}/${fields.filter(field=>field.id!==excludeId).length}）`,order:`显示顺序；排在前面的先显示（${selected.length}）`,separator:'值之间的分隔符',empty:'尚未选择来源字段。',up:'上移',down:'下移',remove:'移除来源'}
  }
  const text=labels[language]
  return <section className="derived-source-controls" dir={fa?'rtl':'ltr'}>
    <label>{text.separator}<input aria-label={text.separator} value={separator} onChange={event=>onSeparatorChange(event.target.value)}/></label>
    <details className="form-structure-disclosure"><summary>{text.sources}</summary><fieldset className="derived-source-fields">
      {fields.filter(field=>field.id!==excludeId).map(field=><label className="form-document-check" key={field.id}><input type="checkbox" aria-label={(fa?'نمایش فیلد منبع ':'Include source field ')+field.label[language]} checked={selected.includes(field.id)} onChange={event=>onSelectionChange(event.target.checked?[...selected,field.id]:selected.filter(id=>id!==field.id))}/>{field.label[language]}</label>)}
      {!fields.some(field=>field.id!==excludeId)&&<small>{fa?'فیلد دیگری در این فرم برای انتخاب وجود ندارد.':language==='zh'?'此表单中没有其他可选字段。':'There are no other fields to select in this form.'}</small>}
    </fieldset></details>
    <details className="form-structure-disclosure"><summary>{text.order}</summary><fieldset>
      {selected.map((id,index)=>{const field=fields.find(item=>item.id===id)!;return <div className="derived-source-order-row" data-derived-source-id={id} key={id}><span>{index+1}. {field.label[language]}</span><button type="button" aria-label={`${text.up}: ${field.label[language]}`} disabled={index===0} onClick={()=>onOrderChange(moveDerivedSource(selected,id,-1))}>↑</button><button type="button" aria-label={`${text.down}: ${field.label[language]}`} disabled={index===selected.length-1} onClick={()=>onOrderChange(moveDerivedSource(selected,id,1))}>↓</button><button type="button" aria-label={`${text.remove}: ${field.label[language]}`} onClick={()=>onSelectionChange(selected.filter(sourceId=>sourceId!==id))}>×</button></div>})}
      {!selected.length&&<small>{text.empty}</small>}
    </fieldset></details>
    <details className="form-structure-disclosure"><summary>{fa?'مقدار و برچسب هر بخش نام کامل':'Value and label in the full name'}</summary><fieldset>{selected.map(id=>{const field=fields.find(f=>f.id===id)!,format=formats[id]??{},labelWords=[...new Set(field.label[language].trim().split(/\s+/).filter(Boolean))];const patch=(change:Partial<NonNullable<DerivedFieldSettings['sourceFormats']>[string]>)=>onFormatsChange?.({...formats,[id]:{...format,...change}});return <fieldset key={id}><legend>{field.label[language]}</legend><label>{fa?'نحوه نمایش':'Display mode'}<select aria-label={'ترکیب '+field.label[language]} value={format.mode??'value'} onChange={e=>patch({mode:e.target.value as typeof format.mode})}><option value="value">{fa?'فقط مقدار':'Value only'}</option><option value="valueLabel">{fa?'مقدار سپس برچسب':'Value then label'}</option><option value="labelValue">{fa?'برچسب سپس مقدار':'Label then value'}</option><option value="label">{fa?'فقط برچسب':'Label only'}</option></select></label>{format.mode&&format.mode!=='value'&&<><label>{fa?'برچسب کامل فیلد یا متن دلخواه':'Full field label or custom text'}<select aria-label={'نوع برچسب '+field.label[language]} value={format.label===undefined?'field':labelWords.includes(format.label)?'word:'+labelWords.indexOf(format.label):'custom'} onChange={e=>patch({label:e.target.value==='field'?undefined:e.target.value.startsWith('word:')?labelWords[Number(e.target.value.slice(5))]:''})}><option value="field">{fa?'برچسب کامل فیلد':'Full field label'}</option>{labelWords.length>1&&labelWords.map((word,index)=><option key={word} value={'word:'+index}>{fa?'فقط «'+word+'»':language==='zh'?'仅“'+word+'”':'Only “'+word+'”'}</option>)}<option value="custom">{fa?'متن دلخواه، مثل لا یا دنیر':'Custom text, e.g. ply or denier'}</option></select></label>{format.label!==undefined&&<label>{fa?'متن همراه مقدار':'Text beside value'}<input aria-label={'متن همراه '+field.label[language]} value={format.label} onChange={e=>patch({label:e.target.value})}/></label>}</>}</fieldset>})}</fieldset></details>
    <small>{fa?'ترتیب بالا همان ترتیب ترکیب است. مقادیر خالی حذف می‌شوند و جهت هر بخش فارسی، انگلیسی یا عددی جداگانه حفظ می‌شود.':'The order above is the composition order. Empty values are skipped, and each Persian, English, or numeric part keeps its own text direction.'}</small>
  </section>
}

export function FieldCreationControls({ schema, language, onChange, initialSectionId, initialSourceId, blueprints, onSaveBlueprint }: Common & { initialSectionId?: string; initialSourceId?: string; blueprints: FieldBlueprint[]; onSaveBlueprint: (blueprint: FieldBlueprint) => boolean }) {
  const fa = language === 'fa'
  const [sectionId, setSectionId] = useState(schema.sections.some(section => section.id === initialSectionId && section.kind === 'editor') ? initialSectionId! : schema.sections.find(section => section.kind === 'editor')?.id ?? '')
  const [label, setLabel] = useState(blueprints.find(item => item.id === initialSourceId)?.name ?? getFormComponentPresets().find(item => item.id === initialSourceId)?.title[language] ?? getFormComponentById(initialSourceId??'')?.title[language] ?? '')
  const [source, setSource] = useState(initialSourceId ?? 'text')
  const [valueType, setValueType] = useState<FieldBlueprint['valueType']>(blueprints.find(item => item.id === initialSourceId)?.valueType ?? 'text')
  const [codeSettings,setCodeSettings]=useState<CodeComponentSettings>(normalizeCodeComponentSettings(blueprints.find(item=>item.id===initialSourceId)?.componentSettings))
  const [codeSample,setCodeSample]=useState('AB9')
  const [suggestToday,setSuggestToday]=useState(blueprints.find(item=>item.id===initialSourceId)?.suggestToday??false)
  const [derivedSources,setDerivedSources]=useState<string[]>([]),[derivedSeparator,setDerivedSeparator]=useState(' '),[derivedFormats,setDerivedFormats]=useState<NonNullable<DerivedFieldSettings['sourceFormats']>>({})
  const [status, setStatus] = useState(''), [allowComposite,setAllowComposite]=useState(false)
  const [lastAddedId, setLastAddedId] = useState<string | null>(null)
  const inserting = useRef(false)
  useLayoutEffect(() => { inserting.current = false }, [lastAddedId])
  const [columnMode, setColumnMode] = useState('none'), [tableId, setTableId] = useState(schema.tables?.[0]?.id ?? ''), [columnId, setColumnId] = useState('')
  const existingColumn=schema.tables?.find(table=>table.id===tableId)?.columns.find(column=>column.id===columnId)
  const existingSources=existingColumn?columnSourceFields(schema,existingColumn):[]
  const presets = getFormComponentPresets()
  const components = getFormComponents().filter(item => item.category === 'input' && item.schemaKind && ['valueList', 'select','lookup','date','text','custom'].includes(item.schemaKind))
  const selectedComponentId=blueprints.find(item=>item.id===source)?.componentId??presets.find(item=>item.id===source)?.componentId??source
  const existingField = findDocumentFieldByLabel(schema, sectionId, label)
  const added = existingField?.id === lastAddedId
  const codeError = ['base-form.code-input','base-form.incremental-code'].includes(selectedComponentId) && Boolean(codeSettingsError(codeSettings))
  const cannotAdd = Boolean(existingField || !label.trim() || !sectionId || codeError
    || selectedComponentId === 'base-form.derived-display' && !derivedSources.length
    || columnMode !== 'none' && (!tableId || columnMode === 'existing' && (!columnId || existingSources.length > 0 && !allowComposite)))
  const definition = () => {
    const saved = blueprints.find(item => item.id === source)
    const preset = presets.find(item => item.id === source)
    const component = components.find(item => item.id === source)
    const componentId=saved?.componentId ?? preset?.componentId ?? component?.id ?? 'definition.field'
    return { kind: saved?.kind ?? preset?.schemaKind ?? component?.schemaKind ?? (source === 'textarea' ? 'textarea' : valueType === 'number' ? 'number' : 'text'), componentDefinitionId:saved?.componentDefinitionId, listSettings:saved?.listSettings,lookupSettings:saved?.lookupSettings,packagingVolumeSettings:saved?.packagingVolumeSettings, componentId, valueType:['base-form.code-input','base-form.incremental-code','base-form.derived-display',invoiceAttachmentsComponentId].includes(componentId)?'text':valueType, multiline: saved?.multiline ?? preset?.defaults?.multiline, ...(['base-form.code-input','base-form.incremental-code'].includes(componentId)?{componentSettings:{...codeSettings,incremental:componentId==='base-form.incremental-code'||codeSettings.incremental}}:{}),...(componentId==='base-form.derived-display'?{derivedSettings:{sourceFieldIds:derivedSources,separator:derivedSeparator,sourceFormats:derivedFormats}}:{}),...(componentId==='base-form.date-input'?{suggestToday}:{}),...(saved?.suggestToday!==undefined?{suggestToday:saved.suggestToday}:{}) } as Omit<FieldBlueprint, 'id' | 'name'>
  }
  const insertField = () => {
    if (cannotAdd || inserting.current) return
    const id = `field.${crypto.randomUUID()}`
    const blueprint = definition()
    let next = addDocumentField(schema, sectionId, id, label, blueprint)
    if (next === schema) return
    next = {...next,fields:next.fields.map(field => field.id === id ? {...field,columnLinks:[]} : field)}
    if (columnMode === 'new') next = addDocumentColumn(next, tableId, `column.${crypto.randomUUID()}`, label, blueprint.valueType, id)
    else if (columnMode === 'existing') next = linkFieldToColumn(next, id, tableId, columnId)
    inserting.current = true
    setLastAddedId(id)
    onChange(next)
  }
  const addStatus = existingField
    ? (added ? (fa ? 'فیلد اضافه شد.' : 'Field added.') : (fa ? 'این فیلد قبلاً به این پنل اضافه شده است.' : 'This field already exists in this panel.'))
    : ''
  return <div className="form-structure-controls">
    <label>{fa ? 'محل افزودن فیلد' : 'Field destination'}<select value={sectionId} onChange={event => setSectionId(event.target.value)}>{schema.sections.filter(section => section.kind === 'editor').map(section => <option key={section.id} value={section.id}>{section.title?.[language] || section.id}</option>)}</select></label>
    <label>{fa ? 'کتابخانهٔ کامپوننت‌ها و فیلدها' : 'Component and field library'}<select value={source} onChange={event => { setSource(event.target.value);setDerivedSources([]);setDerivedSeparator(' '); const item = blueprints.find(item => item.id === event.target.value); if (item) { setLabel(item.name); setValueType(item.valueType);setCodeSettings(normalizeCodeComponentSettings(item.componentSettings));setSuggestToday(item.suggestToday??false) } else { const preset = presets.find(item => item.id === event.target.value); const component=components.find(item=>item.id===event.target.value); if (preset) setLabel(preset.title[language]);else if(component)setLabel(component.title[language]);setCodeSettings(normalizeCodeComponentSettings({incremental:component?.id==='base-form.incremental-code'}));setSuggestToday(false) } }}><option value="text">{fa ? 'فیلد ساده' : 'Simple field'}</option><option value="textarea">{fa ? 'متن چندخطی' : 'Multiline text'}</option>{presets.map(item => <option key={item.id} value={item.id}>{item.title[language]}</option>)}{components.map(item => <option key={item.id} value={item.id}>{item.title[language]}</option>)}{blueprints.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>{fa ? 'برچسب فیلد جدید' : 'New field label'}<input value={label} onChange={event => setLabel(event.target.value)} /></label>
    {!['base-form.code-input','base-form.incremental-code',invoiceAttachmentsComponentId].includes(selectedComponentId)&&<label>{fa ? 'نوع دادهٔ فیلد جدید' : 'New field data type'}<select value={valueType} onChange={event => setValueType(event.target.value as FieldBlueprint['valueType'])}><option value="text">{fa ? 'متنی؛ کد و تلفن با صفر ابتدایی' : 'Text; preserves leading zeros'}</option><option value="number">{fa ? 'عددی' : 'Number'}</option><option value="alphanumeric">{fa ? 'حروف و عدد' : 'Alphanumeric'}</option></select></label>}
    {selectedComponentId==='base-form.date-input'&&<label><input type="checkbox" aria-label="پیشنهاد تاریخ امروز" checked={suggestToday} onChange={event=>setSuggestToday(event.target.checked)}/>پیشنهاد خودکار تاریخ امروز برای فیلد خالی</label>}
    {selectedComponentId==='base-form.derived-display'&&<DerivedSourceControls fields={schema.fields} language={language} selectedIds={derivedSources} separator={derivedSeparator} onSelectionChange={setDerivedSources} onOrderChange={setDerivedSources} onSeparatorChange={setDerivedSeparator} formats={derivedFormats} onFormatsChange={setDerivedFormats}/>}
    {(['base-form.code-input','base-form.incremental-code'].includes(selectedComponentId))&&<>{codeSettingsControls(codeSettings,setCodeSettings,false,selectedComponentId==='base-form.incremental-code')}<label>نمونهٔ آخرین کد<input aria-label="نمونهٔ آخرین کد" value={codeSample} onChange={event=>setCodeSample(event.target.value)}/></label><output aria-label="پیشنهاد کد بعدی">پیشنهاد بعدی: {suggestComponentCode([codeSample],codeSettings).error??suggestComponentCode([codeSample],codeSettings).value}</output></>}
    <label>{fa ? 'ارتباط فیلد جدید با جدول' : 'New field table link'}<select value={columnMode} onChange={event => {setColumnMode(event.target.value);setAllowComposite(false)}}><option value="none">{fa ? 'فقط فیلد؛ بدون ستون' : 'Field only; no column'}</option><option value="new" disabled={!schema.tables?.length}>{fa ? 'ساخت ستون جدید همراه فیلد' : 'Create a linked column'}</option><option value="existing" disabled={!schema.tables?.length}>{fa ? 'اتصال به ستون موجود' : 'Link an existing column'}</option></select></label>
    {columnMode !== 'none' && <><label>{fa ? 'جدول مقصد فیلد جدید' : 'New field target table'}<select value={tableId} onChange={event => { setTableId(event.target.value); setColumnId('') }}><option value="">—</option>{schema.tables?.map(table => <option key={table.id} value={table.id}>{table.title?.[language] ?? table.id}</option>)}</select></label>{columnMode === 'existing' && <label>{fa ? 'ستون مقصد فیلد جدید' : 'New field target column'}<select value={columnId} onChange={event => {setColumnId(event.target.value);setAllowComposite(false)}}><option value="">—</option>{schema.tables?.find(table => table.id === tableId)?.columns.map(column => <option key={column.id} value={column.id}>{column.label[language]}</option>)}</select></label>}</>}
    {columnMode==='existing'&&existingSources.length>0&&<label className="form-document-check"><input type="checkbox" checked={allowComposite} onChange={event=>setAllowComposite(event.target.checked)}/>{fa?'این ستون منبع دارد؛ ترکیب عمدی با فیلد جدید را تأیید می‌کنم.':'This column already has sources; explicitly combine the new field.'}</label>}
    <div className="form-document-settings-buttons">
      <button type="button" data-add-document-field disabled={cannotAdd} onClick={insertField}>
        {existingField ? (fa ? 'اضافه شد' : 'Added') : (fa ? 'افزودن فیلد به فرم' : 'Add field to form')}
      </button>
      <span role="status" data-field-add-status>{addStatus}</span>
      <button type="button" disabled={!label.trim() || (['base-form.code-input','base-form.incremental-code'].includes(selectedComponentId)&&Boolean(codeSettingsError(codeSettings)))} onClick={() => { const reusable=definition();delete reusable.derivedSettings;setStatus(onSaveBlueprint({ ...reusable, id: `blueprint.${crypto.randomUUID()}`, name: label.trim() }) ? (fa ? 'تعریف قابل استفادهٔ مجدد در کتابخانه ذخیره شد.' : 'Reusable definition saved in library.') : (fa ? 'ذخیرهٔ کتابخانه ممکن نشد.' : 'Library save failed.')) }}>{fa ? 'ذخیرهٔ تعریف در کتابخانه' : 'Save definition to library'}</button>
    </div>
    <small>{fa ? 'تعریف کتابخانه از کامپوننت موجود استفاده می‌کند؛ رفتار یا اتصال عملیاتی تازه نیازمند پیاده‌سازی کد است.' : 'Definitions reuse existing components; new behavior requires implementation.'}</small>{status && <p role="status">{status}</p>}
  </div>
}

export function FieldEditingControls({ schema, language, onChange, field, allowRemove, focusColumnLinks = false, blueprints = [] }: Common & { field: FormSchemaField; allowRemove: boolean; focusColumnLinks?: boolean; visualFieldIds?: readonly string[]; blueprints?: FieldBlueprint[] }) {
  const fa = language === 'fa', isDerived=field.componentId==='base-form.derived-display'
  const componentOptions = [
    { key: 'ordinary', label: fa ? 'فیلد عادی' : language === 'zh' ? '普通字段' : 'Ordinary field', definition: { componentId: 'definition.field', kind: field.valueType === 'number' ? 'number' : 'text', valueType: field.valueType ?? 'text' } as Omit<FieldBlueprint, 'id' | 'name'> },
    ...getFormComponents().filter(item => item.category === 'input' && item.schemaKind && ['valueList', 'select', 'lookup', 'date', 'text', 'custom'].includes(item.schemaKind)).map(item => ({
      key: `component:${item.id}`, label: item.title[language], definition: { componentId: item.id, kind: item.schemaKind!, valueType: field.valueType ?? 'text' } as Omit<FieldBlueprint, 'id' | 'name'>
    })),
    ...getFormComponentPresets().map(item => ({
      key: `preset:${item.id}`, label: item.title[language], definition: { componentId: item.componentId, componentPresetId: item.id, kind: item.schemaKind, valueType: field.valueType ?? 'text', multiline: item.defaults?.multiline } as Omit<FieldBlueprint, 'id' | 'name'>
    })),
    ...blueprints.map(item => ({
      key: `blueprint:${item.id}`, label: item.name, definition: (({ id, name: _name, ...definition }) => ({...definition,componentDefinitionId:id}))(item)
    }))
  ]
  // Read from the actual dialog draft, so opening, conversion, Undo and reopen agree.
  const componentChoice = fieldComponentChoice(field, componentOptions.map(item => item.key))
  const nativeKindLabels: Partial<Record<FormSchemaField['kind'], Record<FormSchemaLocale,string>>> = {
 textarea:{fa:'متن چندخطی',en:'Multiline text',zh:'多行文本'},select:{fa:'فهرست انتخابی',en:'Select list',zh:'下拉选择'},lookup:{fa:'انتخاب از فهرست',en:'Lookup list',zh:'列表选择'},multiSelect:{fa:'انتخاب چندگانه',en:'Multiple selection',zh:'多选'},checkbox:{fa:'تیک انتخاب',en:'Checkbox',zh:'复选框'},date:{fa:'تاریخ',en:'Date',zh:'日期'}
 }
 const currentComponentLabel = effectiveFieldComponentId(field)==='definition.field'
 ? nativeKindLabels[field.kind]?.[language]??field.kind
 : getFormComponents().find(item=>item.id===effectiveFieldComponentId(field))?.title[language]??effectiveFieldComponentId(field)
  const derived:DerivedFieldSettings=derivedFieldSettings(field)
  const updateDerived=(patch:Partial<DerivedFieldSettings>)=>onChange({...schema,fields:schema.fields.map(item=>item.id===field.id?{...item,readOnly:true,kind:'text',valueType:'text',settings:{...item.settings,derivedSettings:{...derived,...patch}}}:item)})
  const changeValueBehavior=(behavior:'editable'|'readOnly'|'derived')=>onChange({...schema,fields:schema.fields.map(item=>{
    if(item.id!==field.id)return item
    const settings={...item.settings}
    if(behavior==='derived'){
      if(item.componentId!=='base-form.derived-display')settings.derivedEditorOriginal={componentId:item.componentId,kind:item.kind,valueType:item.valueType,readOnly:item.readOnly}
      settings.derivedSettings=item.componentId==='base-form.derived-display'?derivedFieldSettings(item):{sourceFieldIds:[],separator:' '}
      return {...item,componentId:'base-form.derived-display',kind:'text',valueType:'text',readOnly:true,settings}
    }
    if(item.componentId==='base-form.derived-display'){
      const original=settings.derivedEditorOriginal as {componentId?:string;kind?:FormSchemaField['kind'];valueType?:FormSchemaField['valueType']}|undefined
      delete settings.derivedEditorOriginal;delete settings.derivedSettings
      return {...item,componentId:original?.componentId??'definition.field',kind:original?.kind??'text',valueType:original?.valueType,readOnly:behavior==='readOnly',settings}
    }
    return {...item,readOnly:behavior==='readOnly'}
  })})
  const valueBehavior=isDerived?'derived':field.readOnly?'readOnly':'editable'
  return <div className="form-structure-controls" data-field-settings={field.id}>
    {field.componentId===invoiceContainerIndicatorId&&<InvoiceContainerSourceControls schema={schema} field={field} language={language} onChange={onChange}/>}
    <label>{fa ? 'برچسب فیلد' : 'Field label'}<input required aria-invalid={!field.label[language].trim()||undefined} value={field.label[language]} onChange={event => onChange(renameManagedFormField(schema, field.id, language, event.target.value))} /></label>
    {!field.label[language].trim()&&<p role="alert" style={{color:'var(--danger, #b42318)'}}>{fa?'برچسب فیلد را وارد کنید.':language==='zh'?'请输入字段标签。':'Enter a field label.'}</p>}
    <fieldset className="field-component-conversion"><legend>{fa?'تبدیل همین فیلد به کامپوننت':language==='zh'?'将此字段转换为组件':'Convert this field to a component'}</legend>
      <label>{fa?'کامپوننت کتابخانه':language==='zh'?'组件库':'Component library'}<select aria-label={fa?'کامپوننت کتابخانه':language==='zh'?'组件库':'Component library'} value={componentChoice} onChange={event=>{const selected=componentOptions.find(item=>item.key===event.target.value);if(selected&&selected.key!==componentChoice)onChange(convertDocumentFieldToComponent(schema,field.id,selected.definition))}}>{componentChoice==='current'&&<option value="current">{currentComponentLabel}</option>}{componentOptions.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
      <small>{fa?'شناسه، برچسب، مقدار، جایگاه، قواعد و ارتباط‌های این فیلد حفظ می‌شوند؛ فقط رفتار کامپوننت عوض می‌شود.':language==='zh'?'保留字段标识、标签、值、位置、规则和关联，仅更换组件行为。':'Keeps this field’s ID, label, value, layout, rules and links; only its component behavior changes.'}</small>
    </fieldset>
    <label>{fa ? 'نوع داده' : 'Data type'}<select disabled={isDerived||field.componentId===invoiceContainerIndicatorId} value={field.valueType ?? (field.kind === 'number' ? 'number' : 'text')} onChange={event => onChange({ ...schema, fields: schema.fields.map(item => item.id === field.id ? { ...item, valueType: event.target.value as FieldBlueprint['valueType'], kind: ['text', 'number'].includes(item.kind) ? event.target.value === 'number' ? 'number' : 'text' : item.kind } : item) })}><option value="text">{fa ? 'متنی' : 'Text'}</option><option value="number">{fa ? 'عددی' : 'Number'}</option><option value="alphanumeric">{fa ? 'حروف و عدد' : 'Alphanumeric'}</option></select></label>
    <fieldset><legend>{fa?'رفتار مقدار فیلد':language==='zh'?'字段值行为':'Field value behavior'}</legend>
      <label>{fa?'نوع مقدار':language==='zh'?'值类型':'Value type'}<select aria-label={fa?'رفتار مقدار فیلد':language==='zh'?'字段值行为':'Field value behavior'} disabled={field.componentId===invoiceContainerIndicatorId} value={valueBehavior} onChange={event=>changeValueBehavior(event.target.value as 'editable'|'readOnly'|'derived')}><option value="editable">{fa?'ورود و ویرایش معمولی':language==='zh'?'可编辑':'Editable'}</option><option value="readOnly">{fa?'فقط‌خواندنی؛ مقدار مستقل':language==='zh'?'只读；独立值':'Read-only; independent value'}</option><option value="derived">{fa?'ساخت مقدار از فیلدهای همین فرم':language==='zh'?'由此表单字段组合计算':'Compose from fields in this form'}</option></select></label>
      <small>{isDerived?(fa?'این فیلد از منابع انتخاب‌شده ساخته می‌شود؛ مقدار نهایی با همان ترتیب ذخیره خواهد شد.':language==='zh'?'此字段由所选来源生成，并按指定顺序保存最终值。':'This field is composed from selected sources; its final value is saved in the configured order.'):(fa?'حالت فقط‌خواندنی مقدار فعلی را نگه می‌دارد و تایپ و فوکوس را می‌بندد. برای ساخت مقدار، گزینهٔ ترکیب فیلدهای همین فرم را انتخاب کنید.':language==='zh'?'只读模式保留当前值并禁止输入与聚焦。要组合值，请选择由此表单字段计算。':'Read-only preserves the current value and prevents typing and focus. Choose composition to build this value from fields in this form.')}</small>
    </fieldset>
    {isDerived&&<DerivedSourceControls fields={schema.fields} language={language} selectedIds={derived.sourceFieldIds} separator={derived.separator??' '} excludeId={field.id} onSelectionChange={sourceFieldIds=>updateDerived({sourceFieldIds})} onOrderChange={sourceFieldIds=>updateDerived({sourceFieldIds})} onSeparatorChange={separator=>updateDerived({separator})} formats={derived.sourceFormats} onFormatsChange={sourceFormats=>updateDerived({sourceFormats})}/>}
    {['base-form.code-input','base-form.incremental-code'].includes(field.componentId)&&codeSettingsControls(fieldCodeSettings(field),config=>onChange({...schema,fields:schema.fields.map(item=>item.id===field.id?{...item,kind:'text',valueType:'text',required:config.required,validation:[...(item.validation??[]).filter(rule=>rule.type!=='unique'),...(config.unique?[{type:'unique' as const}]:[])],settings:{...item.settings,componentSettings:config}}:item)}),false,field.componentId==='base-form.incremental-code')}
    {field.componentId==='base-form.cascading-tree-panels'&&<CascadingTreeSettingsControls schema={schema} field={field} language={language} onChange={onChange}/>}
    {field.componentId==='base-form.packaging-volume'&&<fieldset><legend>تنظیمات بسته‌بندی و حجم کالا</legend><label>تعداد رقم اعشار CBM<select aria-label="اعشار حجم بسته‌بندی" value={packagingVolumeSettings(field.settings?.packagingVolumeSettings).decimalPlaces} onChange={e=>onChange({...schema,fields:schema.fields.map(item=>item.id===field.id?{...item,settings:{...item.settings,packagingVolumeSettings:{...packagingVolumeSettings(item.settings?.packagingVolumeSettings),decimalPlaces:Number(e.target.value)}}}:item)})}>{[2,3,4,5,6].map(n=><option key={n} value={n}>{n}</option>)}</select></label><label className="form-document-check"><input type="checkbox" checked={packagingVolumeSettings(field.settings?.packagingVolumeSettings).allowNewTypes} onChange={e=>onChange({...schema,fields:schema.fields.map(item=>item.id===field.id?{...item,settings:{...item.settings,packagingVolumeSettings:{...packagingVolumeSettings(item.settings?.packagingVolumeSettings),allowNewTypes:e.target.checked}}}:item)})}/>اجازه تعریف نوع بسته‌بندی جدید</label><small>مرجع نوع بسته‌بندی مشترک است؛ ضریب حجم به همان کالا تعلق دارد. واحد: مترمکعب به ازای هر تن وزن خالص.</small></fieldset>}
    {isListComponentField(field)&&<FieldComponentSettingsControls schema={schema} field={field} language={language} onChange={onChange}/>}
    <FieldRulesControls schema={schema} field={field} language={language} onChange={onChange}/><FieldColumnLinksControls schema={schema} field={field} language={language} onChange={onChange} focusOpen={focusColumnLinks}/>
    {allowRemove&&<button type="button" onClick={()=>onChange(removeManagedFormField(schema,field.id))}>{fa?'حذف از این فرم':'Remove from this form'}</button>}
  </div>
}

function InvoiceContainerSourceControls({schema,field,language,onChange}:Common & {field:FormSchemaField}) {
 const fa=language==='fa',binding=invoiceContainerBinding(field.settings?.containerIndicator,schema.tables?.[0]?.id)
 const source=schema.tables?.find(table=>table.id===binding.tableId)
 const update=(patch:Partial<InvoiceContainerBinding>)=>onChange({...schema,fields:schema.fields.map(item=>item.id===field.id?{...item,readOnly:true,enterEnabled:false,settings:{...item.settings,containerIndicator:{...binding,...patch}}}:item)})
 const columns=[['containerColumnId',fa?'ستون شمارهٔ کانتینر':'Container number column'],['packagingColumnId',fa?'ستون نوع بسته‌بندی':'Packaging column'],['volumeColumnId',fa?'ستون حجم بار':'Cargo volume column']] as const
 return <fieldset><legend>{fa?'منبع نمای کانتینر · فقط‌خواندنی':'Container preview source · read-only'}</legend>
   <label>{fa?'جدول منبع':'Source table'}<select value={binding.tableId} onChange={event=>update({tableId:event.target.value})}>
     {!source&&<option value={binding.tableId}>—</option>}
     {schema.tables?.map(table=><option key={table.id} value={table.id}>{table.title?.[language]??table.id}</option>)}
   </select></label>
   {columns.map(([key,label])=><label key={key}>{label}<select value={binding[key]} onChange={event=>update({[key]:event.target.value})}>
     {!source?.columns.some(column=>column.id===binding[key])&&<option value={binding[key]}>—</option>}
     {source?.columns.map(column=><option key={column.id} value={column.id}>{column.label[language]}</option>)}
   </select></label>)}
 </fieldset>
}

export function ActionCreationControls({ schema, language, onChange, initialSectionId }: Common & { initialSectionId?: string }) {
  const [label, setLabel] = useState('')
  const [sectionId, setSectionId] = useState(schema.sections.some(section => section.id === initialSectionId && section.kind === 'footer') ? initialSectionId! : schema.sections.find(section => section.kind === 'footer')?.id ?? '')
  const fa = language === 'fa'
  return <div className="form-structure-controls"><label>{fa ? 'نوار کلید مقصد' : 'Action bar'}<select value={sectionId} onChange={event => setSectionId(event.target.value)}>{schema.sections.filter(section => section.kind === 'footer').map(section => <option key={section.id} value={section.id}>{section.title?.[language] || section.id}</option>)}</select></label><label>{fa ? 'عنوان کلید جدید' : 'New action label'}<input value={label} onChange={event => setLabel(event.target.value)} /></label><button type="button" disabled={!sectionId || !label.trim()} onClick={() => onChange(addDocumentAction(schema, sectionId, `action.${crypto.randomUUID()}`, label))}>{fa ? 'افزودن کلید نمایشی' : 'Add presentation action'}</button><small>{fa ? 'این کلید فعلاً رفتار عملیاتی ندارد؛ شرح عملکرد آن را در تنظیمات فرم ثبت کنید.' : 'This action has no operational handler yet; record its purpose in the form instructions.'}</small></div>
}


function FieldColumnLinksControls({ schema, field, language, onChange, focusOpen = false }: Common & { field: FormSchemaField; focusOpen?: boolean }) {
  const fa = language === 'fa', review = unresolvedFormFields(schema).some(item => item.id === field.id)
  const disclosureRef = useRef<HTMLDetailsElement>(null)
  const [purpose, setPurpose] = useState(field.independentPurpose ?? ''), [target, setTarget] = useState(()=>{const link=fieldColumnLinks(schema,field.id).find(link=>schema.tables?.find(table=>table.id===link.tableId)?.columns.some(column=>column.id===link.columnId&&columnSourceFields(schema,column).includes(field.id)));return link?JSON.stringify([link.tableId,link.columnId]):''}), [allowComposite,setAllowComposite]=useState(false)
  const [newColumnTableId,setNewColumnTableId]=useState(schema.tables?.[0]?.id??''),[newColumnLabel,setNewColumnLabel]=useState(field.label[language]),[newColumnValueType,setNewColumnValueType]=useState<'text'|'number'|'alphanumeric'>(field.valueType??(field.kind==='number'?'number':'text'))
  const [targetTable,targetColumn]=target?JSON.parse(target):[]
  const destination=schema.tables?.find(table=>table.id===targetTable)?.columns.find(column=>column.id===targetColumn)
  const newColumnTable=schema.tables?.find(table=>table.id===newColumnTableId)??schema.tables?.[0]
  const otherSources=destination?columnSourceFields(schema,destination).filter(id=>id!==field.id&&schema.fields.some(item=>item.id===id)):[]
  const links = fieldColumnLinks(schema, field.id)
  const currentLinks=links.filter(link=>schema.tables?.find(table=>table.id===link.tableId)?.columns.some(column=>column.id===link.columnId&&columnSourceFields(schema,column).includes(field.id)))
  const linkKey=JSON.stringify(currentLinks)
  useEffect(()=>{const link=currentLinks[0];setTarget(link?JSON.stringify([link.tableId,link.columnId]):'')},[field.id,linkKey])
  const linkedName=(link:{tableId:string;columnId:string})=>{const table=schema.tables?.find(table=>table.id===link.tableId);return (table?.title?.[language]??link.tableId)+' / '+(table?.columns.find(column=>column.id===link.columnId)?.label[language]??link.columnId)}

  useEffect(() => { if (focusOpen && disclosureRef.current) { disclosureRef.current.open = true; disclosureRef.current.scrollIntoView({ block: 'nearest' }) } }, [focusOpen, field.id])
  const createLinkedColumn=()=>{
    const table=newColumnTable,label=newColumnLabel.trim()
    if(!table||!label)return
    const id=`column.${crypto.randomUUID()}`
    const created=addDocumentColumn(schema,table.id,id,label,newColumnValueType,field.id)
    const localized=updateDocumentColumn(created,table.id,id,{label:{...field.label},labelSnapshot:{...field.label}})
    onChange(localized)
    setTarget(JSON.stringify([table.id,id]));setAllowComposite(false)
  }
  return <details ref={disclosureRef} className="form-structure-disclosure form-column-links-disclosure"><summary>{fa ? 'ارتباط فیلد و ستون‌ها' : 'Field and column links'} — {currentLinks.length?currentLinks.map(linkedName).join('، '):(fa?'بدون ستون':'No column')}</summary><fieldset className={review ? 'form-column-needs-review' : ''}>
    <div className="form-column-connection-status" role="status" aria-label={fa?'وضعیت اتصال فیلد و ستون':'Field column connection status'}>
      {currentLinks.length?currentLinks.map(link=><div key={JSON.stringify(link)} data-live-column-connection style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBlock:8}}><span style={{background:'#d7ebe6',color:'#185e52',border:'1px solid #1d7d73',borderRadius:6,padding:'6px 10px'}}>{fa?'فیلد: ':'Field: '}{field.label[language]}</span><span aria-hidden="true">↔</span><span style={{background:'#d7ebe6',color:'#185e52',border:'1px solid #1d7d73',borderRadius:6,padding:'6px 10px'}}>{fa?'ستون: ':'Column: '}{linkedName(link)}</span><span>{fa?'متصل':'Connected'}</span></div>):<p data-no-column>{field.label[language]} — <strong>{fa?'بدون ستون':'No column'}</strong>{field.independentPurpose?.trim()?(fa?' — تأیید شده':' — confirmed'):''}</p>}
    </div>
    {review && <p role="status">{fa ? 'ستون مرتبط حذف یا ارتباط آن قطع شده است؛ تکلیف فیلد را مشخص کنید.' : 'A related column was removed or disconnected; resolve this field.'}</p>}
    <ul className="form-field-column-links">{links.map(link => { const table = schema.tables?.find(table => table.id === link.tableId), column = table?.columns.find(column => column.id === link.columnId), mismatch = column && columnLabelMismatch(schema, column, language).includes(field.id); return <li data-field-column-link={`${link.tableId}/${link.columnId}`} className={mismatch ? 'form-column-needs-review' : ''} key={JSON.stringify(link)}>{(table?.title?.[language] ?? link.tableId) + ' / ' + (column?.label[language] ?? link.columnId) + (!column ? (fa ? ' — حذف‌شده' : ' — removed') : '')}{mismatch&&<><p>عنوان فعلی فیلد: {field.label[language]} — عنوان فعلی ستون: {column?.label[language]}</p><strong role="status">{fa?' — عنوان فیلد و ستون متفاوت است؛ تصمیم لازم است.':' — Field and column labels differ; a decision is needed.'}</strong><button type="button" onClick={()=>onChange(syncColumnLabelFromField(schema,link.tableId,link.columnId,field.id,language))}>{fa?'تأیید عنوان پیشنهادی ستون: '+field.label[language]:'Sync column label from this field'}</button><button type="button" onClick={()=>onChange(syncColumnLabelToField(schema,link.tableId,link.columnId,language,field.id))}>{fa?'تأیید عنوان پیشنهادی این فیلد: '+column?.label[language]:'Sync this field label from column'}</button><button type="button" onClick={()=>onChange(keepColumnLabelIndependent(schema,link.tableId,link.columnId))}>{fa?'نگه‌داشتن عنوان ستون به‌صورت مستقل':'Keep column label independent'}</button></>}{column&&<button type="button" onClick={()=>onChange(unlinkFieldFromColumn(schema,field.id,link.tableId,link.columnId))}>{fa?'حذف فقط این ارتباط':'Remove only this link'}</button>}</li> })}</ul>
    <label>{fa ? 'اتصال فیلد به ستون موجود' : 'Link field to an existing column'}<select value={target} onChange={event => {setTarget(event.target.value);setAllowComposite(false)}}><option value="">{fa?'بدون ستون — انتخاب اتصال جدید':'No column — choose a connection'}</option>{schema.tables?.flatMap(table => table.columns.map(column => <option key={JSON.stringify([table.id, column.id])} value={JSON.stringify([table.id, column.id])} disabled={fieldColumnConflict(schema,field.id,table.id,column.id)}>{(table.title?.[language] ?? table.id) + ' / ' + column.label[language]}</option>))}</select></label>
    {otherSources.length>0&&<label className="form-document-check"><input type="checkbox" checked={allowComposite} onChange={event=>setAllowComposite(event.target.checked)}/>{fa?'این ستون منبع دیگری دارد؛ ترکیب عمدی منابع را تأیید می‌کنم.':'This column has other sources; explicitly combine them.'}</label>}
    <button type="button" disabled={!target||otherSources.length>0&&!allowComposite} onClick={() => { const [tableId, columnId] = JSON.parse(target); onChange(linkFieldToColumn(schema, field.id, tableId, columnId)) }}>{fa ? 'تأیید ارتباط با ستون' : 'Confirm column link'}</button>
    {schema.tables?.length ? <details className="form-field-create-column"><summary>{fa ? 'ساخت ستون جدید و اتصال به این فیلد' : 'Create a new column and link this field'}</summary><label>{fa?'جدول مقصد':'Destination table'}<select aria-label={fa?'جدول مقصد ستون جدید':'New column destination table'} value={newColumnTable?.id??''} onChange={event=>setNewColumnTableId(event.target.value)}>{schema.tables.map(table=><option key={table.id} value={table.id}>{table.title?.[language]??table.id}</option>)}</select></label><label>{fa?'عنوان ستون جدید':'New column label'}<input aria-label={fa?'عنوان ستون جدید':'New column label'} value={newColumnLabel} onChange={event=>setNewColumnLabel(event.target.value)}/></label><label>{fa?'نوع دادهٔ ستون جدید':'New column data type'}<select aria-label={fa?'نوع دادهٔ ستون جدید':'New column data type'} value={newColumnValueType} onChange={event=>setNewColumnValueType(event.target.value as typeof newColumnValueType)}><option value="text">{fa?'متنی':'Text'}</option><option value="number">{fa?'عددی':'Number'}</option><option value="alphanumeric">{fa?'حروف و عدد':'Alphanumeric'}</option></select></label><button type="button" data-create-field-column disabled={!newColumnTable||!newColumnLabel.trim()||fieldColumnConflict(schema,field.id,newColumnTable.id)} onClick={createLinkedColumn}>{fa?'ساخت ستون و اتصال فیلد':'Create column and link field'}</button></details> : <p role="status">{fa?'برای اتصال این فیلد، ابتدا یک جدول به ساختار فرم اضافه کنید.':'Add a table to this form before creating a linked column.'}</p>}
    <label>{fa ? 'وظیفهٔ فیلد مستقل' : 'Independent field purpose'}<input value={purpose} onChange={event => setPurpose(event.target.value)} /></label>
    <button type="button" disabled={!purpose.trim()} onClick={() => onChange(keepIndependentField(schema, field.id, purpose))}>{fa ? 'تثبیت فیلد بدون ستون' : 'Keep field without a column'}</button>
  </fieldset></details>
}
import { CascadingTreeSettingsControls } from './CascadingTreeSettingsControls'
