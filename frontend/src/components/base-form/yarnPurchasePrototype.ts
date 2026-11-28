import type { FormSchemaDraft, FormSchemaField, FormSchemaTableColumn } from './formSchema'
import { mapFormSchemaTimeline } from './formDocumentStructure.ts'
import type { DesignerHistory } from './designer'
import type { GridToolbarSettings } from './gridToolbarLayout'
import { invoiceContainerIndicatorDefaults, invoiceContainerIndicatorId } from './invoiceContainerBinding.ts'
export const yarnPurchasePrototypeId = 'form.new.yarn-purchase-demo-20261115-9f36c2'
const t = (fa: string) => ({ fa, en: fa, zh: fa })
const billOfLadingColumn: FormSchemaTableColumn = {
  id:'billOfLading',width:140,valueType:'text',binding:{kind:'dataField',dataFieldId:'billOfLading'},
  label:{fa:'شماره بارنامه',en:'Bill of lading',zh:'提单号'}
}

import { invoiceAttachmentsComponentId } from './documentAttachmentContract.ts'
export { invoiceAttachmentsComponentId } from './documentAttachmentContract.ts'
const detailSectionIds = new Set(['demo.containers','demo.payments','demo.documents'])

export function normalizeYarnPurchaseSchema(schema: FormSchemaDraft): FormSchemaDraft {
  if (schema.settings?.demoPrototype !== true) return schema
  let changed = false
  const tables = schema.tables?.map(table => {
    if (table.id !== 'demo.items' || !table.settings?.demoEntries) return table
    const hasBill = table.columns.some(column => column.id === 'billOfLading')
    const addGrossWeight = schema.id === yarnPurchasePrototypeId && !table.columns.some(column => column.id === 'grossWeight')
    const resetToolbar = table.settings.invoiceToolbarLayoutVersion !== 1
    const numberFilterEnabled=table.columns.some(column=>column.id==='lineNumber'&&column.filterable!==false)
    if (hasBill && !addGrossWeight && !resetToolbar && !numberFilterEnabled && !table.columns.some(column => column.id === 'remove' || column.id === 'barcode')) return table
    changed = true
    const columns = table.columns.filter(column => column.id !== 'remove' && column.id !== 'barcode')
      .map(column=>column.id==='lineNumber'?{...column,filterable:false,sortable:false}:column)
    if (!hasBill) {
      const containerIndex = columns.findIndex(column => column.id === 'containerNumber')
      columns.splice(containerIndex < 0 ? columns.length : containerIndex + 1,0,billOfLadingColumn)
    }
    if (addGrossWeight) {
      const net = columns.findIndex(column => column.id === 'netWeight')
      columns.splice(net < 0 ? columns.length : net + 1, 0, {
        id:'grossWeight',width:126,valueType:'number',binding:{kind:'dataField',dataFieldId:'grossWeight'},
        label:{fa:'وزن ناخالص (kg)',en:'Gross weight (kg)',zh:'毛重 (kg)'}
      })
    }
    const toolbar: GridToolbarSettings = {...table.settings.toolbar as GridToolbarSettings}
    if (resetToolbar) {
      for (const part of ['search','searchInput','searchReverse','searchOptions','searchOption:startsWith','searchOption:contains','searchOption:exact'] as const) {
        if (!toolbar[part]) continue
        const {x,y,panelId,...appearance} = toolbar[part]
        toolbar[part] = appearance
      }
    }
    return {...table,columns,settings:{...table.settings,toolbar,invoiceToolbarLayoutVersion:1}}
  })
  const editor=schema.sections.find(section=>section.id==='demo.header')
  if(!editor||!tables?.some(table=>table.id==='demo.items'))return changed?{...schema,tables}:schema
  const sections=schema.id===yarnPurchasePrototypeId?schema.sections.map(section=>{
    if(!detailSectionIds.has(section.id)||section.enabled===false)return section
    changed=true
    return {...section,enabled:false}
  }):schema.sections

  let fields=schema.fields
  let settings: FormSchemaDraft['settings'] = schema.settings
  if(schema.id===yarnPurchasePrototypeId){
    const upper=fields.find(field=>field.sectionId===editor.id&&(field.kind==='file'||field.componentId===invoiceAttachmentsComponentId))
    const original=upper??fields.find(field=>field.sectionId==='demo.documents'&&(field.kind==='file'||field.id==='attachmentNotes'||field.componentId===invoiceAttachmentsComponentId))
    const installed = settings.invoiceAttachmentsInstalled === true
    if (!installed) { settings = { ...settings, invoiceAttachmentsInstalled: true }; changed = true }
    if (upper ? upper.componentId !== invoiceAttachmentsComponentId : !installed) {
      const attachments:FormSchemaField={
        ...original,
        id:upper?.id??'demo.invoiceAttachments',
        label:{fa:'ضمائم فاکتور',en:'Invoice attachments',zh:'发票附件'},
        componentId:invoiceAttachmentsComponentId,kind:'custom',valueType:'text',enterEnabled:original?.enterEnabled??false,
        sectionId:editor.id,span:original?.span??5,minTracks:original?.minTracks??5,
        settings:upper?.settings??{...original?.settings,legacyAttachmentFieldId:original?.id,layout:{grid:{columns:20,columnStart:11,columnSpan:5}}},
      }
      fields=upper?fields.map(field=>field.id===upper.id?attachments:field):[...fields,attachments]
      changed=true
    }
  }
  const indicator = fields.find(field=>field.sectionId===editor.id &&
    (field.componentId===invoiceContainerIndicatorId || field.label.fa.trim().replace(/\s+/g,' ')==='حجم کالا در کانتینر'))
  const installed=schema.settings.invoiceContainerIndicatorInstalled===true
  if (!indicator && installed) return changed ? {...schema,tables,sections,fields,settings} : schema
  settings={...settings,invoiceContainerIndicatorInstalled:true}
  if (indicator?.componentId===invoiceContainerIndicatorId) return changed||!installed ? {...schema,tables,sections,fields,settings} : schema
  const field: FormSchemaField = {
    ...(indicator ?? {id:'demo.containerLoadIndicator',sectionId:editor.id,span:8,minTracks:5,
      label:{fa:'حجم کالا در کانتینر',en:'Container load',zh:'集装箱装载量'}}),
    componentId:invoiceContainerIndicatorId,kind:'text',valueType:'text',readOnly:true,enterEnabled:false,
    settings:{...indicator?.settings,containerIndicator:invoiceContainerIndicatorDefaults}
  }
  fields=indicator?fields.map(current=>current.id===indicator.id?field:current):[...fields,field]
  return {...schema,tables,sections,fields,settings}
}

export function normalizeYarnPurchaseTimeline<T extends {present:FormSchemaDraft;past:FormSchemaDraft[];future:FormSchemaDraft[];transactionStart?:FormSchemaDraft}>(timeline:T):T {
  return mapFormSchemaTimeline(timeline, normalizeYarnPurchaseSchema)
}

export function normalizeYarnPurchaseHistory(history:DesignerHistory | undefined) {
  const document = history?.document && normalizeYarnPurchaseTimeline(history.document)
  return history && document && document !== history.document ? {...history,document} : history
}
export function yarnPurchasePrototype(): FormSchemaDraft {
  const definitions: [string,string,string,string[]?][] = [
    ['supplierId','تأمین‌کننده','Zhejiang Huaxin Yarn',['Zhejiang Huaxin Yarn','Suzhou Textile']],
    ['invoiceDate','تاریخ فاکتور','2026-11-15'],
    ['externalInvoiceNumber','شماره فاکتور تأمین‌کننده',''],
    ['internalNumber','شماره فاکتور خرید','PUR-1405-00217'],
    ['paymentTerms','شرایط پرداخت','۱۲۰ روزه',['۱۲۰ روزه','نقدی','۶۰ روزه']],
    ['payer','متعهد پرداخت','شریک چینی',['شریک چینی','خریدار']],
    ['containerNotes','کانتینر و بارگیری','40HC — ظرفیت عملیاتی 68 CBM'],
    ['paymentNotes','جزئیات پرداخت و اقساط',''],['attachmentNotes','مدارک، پیوست‌ها و توضیحات','']
  ]
  const fields: FormSchemaField[] = definitions.map(([id,label,value,options],i)=>({id,label:t(label),componentId:id==='invoiceDate'?'base-form.date-input':'definition.field',kind:options?'select':'text',readOnly:id==='internalNumber',focusOrder:id==='invoiceDate'?1:id==='supplierId'?2:i+3,sectionId:i<6?'demo.header':i===6?'demo.containers':i===7?'demo.payments':'demo.documents',span:5,minTracks:5,settings:{demoValue:value,demoOptions:options??[],layout:{grid:{columns:20,columnStart:(i%4)*5+1,columnSpan:5,rowStart:Math.floor(i/4)+1}}}}))
  const names=[['lineNumber','ردیف'],['yarn','کالا / نخ'],['packaging','بسته‌بندی'],['packageCount','تعداد بسته'],['netWeight','وزن (kg)'],['unitPriceCNY','قیمت واحد CNY/kg'],['lineAmount','مبلغ CNY'],['orderReference','شماره سفارش'],['cbm','CBM'],['containerNumber','شماره کانتینر'],['remove','حذف']]
  return normalizeYarnPurchaseSchema({id:yarnPurchasePrototypeId,schemaVersion:1,version:1,status:'draft',mode:'operational',title:t('ثبت خرید نخ'),settings:{demoPrototype:true},layout:{direction:'vertical',gap:6},fields,
    sections:[{id:'demo.header',kind:'editor'}, {id:'demo.items',kind:'grid'}, ...[['demo.containers','کانتینر و بارگیری'],['demo.payments','شرایط پرداخت'],['demo.documents','مدارک و پیوست‌ها']].map(([id,title])=>({id,kind:'editor' as const,title:t(title),settings:{collapsible:true,expanded:false}}))],
    tables:[{id:'demo.items',sectionId:'demo.items',title:t('اقلام فاکتور'),dataSourceId:'synthetic.local',columns:names.map(([id,label])=>({id,label:t(label),width:id==='yarn'?220:id==='containerNumber'?180:110,binding:{kind:'dataField',dataFieldId:id}})),settings:{demoEntries:{invoiceSummary:true,referenceRate:6.67,vat:13,editors:{yarn:{type:'select',options:['نخ پلی‌استر 150D/48F','نخ پلی‌استر 300D/96F']},packaging:{type:'select',options:['کارتن','گونی']},packageCount:{type:'number'},netWeight:{type:'number'},unitPriceCNY:{type:'number'},orderReference:{type:'select',options:['SN0002','PO-1405-033']},containerNumber:{type:'text'}},rows:[{id:'demo.1',yarn:'نخ پلی‌استر 150D/48F',packaging:'کارتن',packageCount:120,netWeight:3000,unitPriceCNY:20,orderReference:'SN0002',containerNumber:'CNU 482193-4'},{id:'demo.2',yarn:'نخ پلی‌استر 300D/96F',packaging:'گونی',packageCount:80,netWeight:2000,unitPriceCNY:25,orderReference:'PO-1405-033',containerNumber:'CNU 482193-4'}]}}}],actions:[],behaviorInstruction:'دموی محلی؛ هیچ عملیات خرید یا ثبت مالی اجرا نمی‌شود.'}
  )
}
