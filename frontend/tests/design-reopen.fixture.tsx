import {createRoot} from 'react-dom/client'
import FormLaboratoryPage from '../src/FormLaboratoryPage'
import {stockMovementFiltersCanvas} from '../src/forms/stockMovementPresentation'
import {createOperationalRedesign,operationalFormCatalog} from '../src/components/base-form/operationalFormCatalog'
import {emptyDesignerDraft,createDesignerHistory} from '../src/components/base-form/designer'
import {createManagedFormStructureHistory,saveManagedLaboratoryForm,loadManagedLaboratoryForms} from '../src/components/base-form/laboratoryFormDraftState'
import {writeFormRecovery,readFormRecovery} from '../src/components/base-form/formDocumentRecovery'
import '../src/styles.css'
import '../src/components/base-form/formTheme.css'
if(!import.meta.env.DEV)throw Error('Development fixture only')
const owner='reopen-test'
const responsiveReport = new URLSearchParams(location.search).has('responsiveReport')
const contract=operationalFormCatalog.find(form=>form.route===(new URLSearchParams(location.search).get('route')??'brands'))!
if(!loadManagedLaboratoryForms(localStorage,owner)?.forms.length){
 for(const [id,at] of [['old','2026-11-01T10:00:00Z'],['recent','2026-11-09T10:00:00Z']]){
  const form=createOperationalRedesign(contract,id,emptyDesignerDraft('form-laboratory.persons-synthetic'),{device:'desktop',width:1000,height:new URLSearchParams(location.search).has('scatteredLedger') ? 960 : 700,fitToPage:responsiveReport})
  if(new URLSearchParams(location.search).has('legacyLedger')){
   const sectionId=form.schema.fields.find(field=>field.id==='dateFrom')!.sectionId
   form.schema.fields=[{
    ...form.schema.fields.find(field=>field.id==='dateFrom')!, id:'dateRange', componentId:'base-form.report-date-range',
    kind:'custom', settings:{layout:{grid:{columns:20,columnStart:1,columnSpan:13,rowStart:1}}},
   }, ...form.schema.fields.filter(field=>field.sectionId!==sectionId || ['incoming','outgoing'].includes(field.id)).map((field,index)=>({
    ...field, settings:{...field.settings,layout:{grid:{columns:20,columnStart:14+index*2,columnSpan:2,rowStart:1}}}
   }))]
  }
  saveManagedLaboratoryForm(localStorage,owner,form)
  const designer={...emptyDesignerDraft(id),overrides:{'brandName::input':{fontSize:23}}}
  if(responsiveReport || new URLSearchParams(location.search).has('narrowLedger')){
   const sectionId=form.schema.fields.find(field=>field.id==='incoming')!.sectionId
   const canvas=structuredClone(stockMovementFiltersCanvas)
   canvas.width=1460
   if(responsiveReport){
    for(const [id,left] of [['incoming',780],['outgoing',680]] as const){
     const field=canvas.fields[id]
     field.input.left=left
     field.label.left=left-field.label.width-5
     field.input.top=field.label.top=226
    }
   }
   for(const id of ['dateFrom','dateTo','dateRangeEnabled']){
    canvas.fields[id].input.left+=620
    canvas.fields[id].label.left+=620
   }
   designer.layoutMode='canvas'
   designer.sectionCanvases={[sectionId]:canvas}
   const table=form.schema.tables![0]
   table.settings={...table.settings,toolbar:{header:{width:980,height:responsiveReport ? 326 : 340,heightMode:responsiveReport ? 'scroll' : 'fit',backgroundColor:'#f7e18a'},searchOptions:{y:-35},'searchOption:startsWith':{y:-12}}}
  }
  if(new URLSearchParams(location.search).has('scatteredLedger')){
   const sectionId=form.schema.fields.find(field=>field.id==='incoming')!.sectionId
   const canvas=structuredClone(stockMovementFiltersCanvas)
   canvas.height=300
   canvas.fields.incoming.input.top=225
   canvas.fields.incoming.label.top=225
   designer.layoutMode='canvas'
   designer.sectionCanvases={[sectionId]:canvas}
   const table=form.schema.tables![0]
   table.settings={...table.settings,toolbar:{header:{height:440,y:-64,backgroundColor:'#f7e18a'}}}
  }
  if(new URLSearchParams(location.search).has('legacyLedger')){
   const sectionId=form.schema.fields.find(field=>field.id==='dateRange')!.sectionId
   const {incoming,outgoing}=stockMovementFiltersCanvas.fields
   designer.layoutMode='canvas'
   designer.sectionCanvases={[sectionId]:{width:930,height:260,fields:{incoming,outgoing,dateRange:{
    input:{left:300,top:25,width:610,height:72},label:{left:300,top:4,width:610,height:18},
   }}}}
  }
  writeFormRecovery(localStorage,owner,{form,designerHistory:createDesignerHistory(designer),structureHistory:createManagedFormStructureHistory(form.schema)},'initial',at)
 }
}
window.fetch=async input=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url
 return new Response(JSON.stringify(url.includes('form-design-backups')?{versions:[],id:'test-backup'}:url.includes('navigation')?{nodes:[]}:{items:[],total:0,page:1,pageSize:100}),{status:200,headers:{'Content-Type':'application/json'}})
}
Object.assign(window,{testDesignRecords:()=>({forms:loadManagedLaboratoryForms(localStorage,owner),recovery:readFormRecovery(localStorage,owner)})})
const page = <FormLaboratoryPage language="fa" authenticatedUserId={owner}/>
createRoot(document.getElementById('root')!).render(responsiveReport
 ? <div className="app-shell" dir="rtl">
   <aside className="sidebar"><button data-toggle-report-sidebar onClick={event => event.currentTarget.closest('.app-shell')?.classList.toggle('sidebar-collapsed')}>منو</button></aside>
   <main>{page}</main>
 </div>
 : page)

