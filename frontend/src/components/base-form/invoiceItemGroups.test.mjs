import test from 'node:test'
import assert from 'node:assert/strict'
import {invoiceCellSpans, orderedInvoiceItems, updateInvoiceItem} from './invoiceItemGroups.ts'
import {invoiceContainerBinding,invoiceContainerLoad,invoiceContainerIndicatorId} from './invoiceContainerBinding.ts'
import {normalizeYarnPurchaseHistory,normalizeYarnPurchaseSchema,yarnPurchasePrototype} from './yarnPurchasePrototype.ts'

test('invoice groups nest container rows under a shared bill',()=>{
 const rows=[
  {id:'first',containerNumber:'A',billOfLading:'BOL-7',barcode:'0008'},
  {id:'other-bill',containerNumber:'C',billOfLading:'BOL-8',barcode:'0008'},
  {id:'second',containerNumber:'B',billOfLading:'BOL-7',barcode:'0008'},
  {id:'third',containerNumber:'A',billOfLading:'BOL-7',barcode:'0008'},
  {id:'unassigned',containerNumber:'A',billOfLading:'BOL-7',barcode:'0008'}
 ]
 const grouped=orderedInvoiceItems(rows)
 assert.deepEqual(grouped.map(row=>row.id),['first','third','unassigned','second','other-bill'])
 const spans=invoiceCellSpans(grouped,null)
 assert.deepEqual(spans.get('containerNumber'),[3,0,0,1,1])
 assert.deepEqual(spans.get('billOfLading'),[4,0,0,0,1])
 assert.equal(spans.has('barcode'),false)
 assert.deepEqual(invoiceCellSpans(grouped,'third').get('containerNumber'),[1,1,1,1,1])
 assert.equal(updateInvoiceItem(rows,'third','billOfLading','BOL-9').find(row=>row.id==='first').billOfLading,'BOL-9')
 assert.equal(updateInvoiceItem(rows,'second','containerNumber','A').find(row=>row.id==='second').billOfLading,'BOL-7')
})

test('container load uses the configured container, package and volume columns',()=>{
 const binding=invoiceContainerBinding({tableId:'shipping',containerColumnId:'box',packagingColumnId:'package',volumeColumnId:'volume'})
 const rows=[
  {id:1,box:'A',package:'Carton',volume:3},
  {id:2,box:'A',package:'Pallet',volume:7},
  {id:3,box:'B',package:'Pallet',volume:17},
  {id:4,box:'A',package:'Carton',volume:5}
 ]
 assert.deepEqual(invoiceContainerLoad(rows,'A',binding,68),{number:'A',capacity:68,volume:15,groups:[
  {packaging:'Carton',volume:8},{packaging:'Pallet',volume:7}
 ]})
 assert.equal(invoiceContainerLoad([{id:1,box:'A',package:'Pallet',cbm:4}],'A',{...binding,volumeColumnId:'cbm'},0).volume,4)
})

test('a saved container field is converted in place and stays removed after deletion',()=>{
 const schema=yarnPurchasePrototype()
 const legacy={...schema,settings:{...schema.settings,invoiceContainerIndicatorInstalled:false},fields:[
  ...schema.fields.filter(field=>field.componentId!==invoiceContainerIndicatorId),
  {id:'saved.load',sectionId:'demo.header',label:{fa:'حجم کالا در کانتینر'},settings:{multiline:true}}
 ]}
 const migrated=normalizeYarnPurchaseSchema(legacy)
 const indicators=migrated.fields.filter(field=>field.componentId===invoiceContainerIndicatorId)
 assert.deepEqual(indicators.map(field=>field.id),['saved.load'])
 assert.equal(indicators[0].readOnly,true)
 assert.equal(indicators[0].settings.containerIndicator.tableId,'demo.items')
 const removed={...migrated,fields:migrated.fields.filter(field=>field.id!=='saved.load')}
 assert.equal(normalizeYarnPurchaseSchema(removed),removed)
})

test('purchase recovery migrates the timeline without changing saved item data or existing toolbar styles',()=>{
 const schema=yarnPurchasePrototype(),table=schema.tables[0]
 const old={...schema,tables:[{...table,columns:table.columns.filter(column=>column.id!=='billOfLading').concat(
  {id:'remove',binding:{kind:'dataField',dataFieldId:'remove'},label:{fa:'حذف'}},{id:'barcode',binding:{kind:'dataField',dataFieldId:'barcode'},label:{fa:'بارکد'}}),
  settings:{...table.settings,demoEntries:{rows:[{id:'demo.saved',barcode:'00009',netWeight:200}]},invoiceToolbarLayoutVersion:undefined,toolbar:{searchInput:{y:130,fontSize:18},title:{x:17}}}}]}
 const timeline={present:old,past:[old],future:[old],transactionStart:old}
 const history={present:{},past:[{}],future:[{}],document:timeline}
 const normalized=normalizeYarnPurchaseHistory(history)
 const fixed=normalized.document.present
 assert.deepEqual(fixed.tables[0].columns.slice(-2).map(column=>column.id),['containerNumber','billOfLading'])
 assert.equal(fixed.tables[0].columns.some(column=>['barcode','remove'].includes(column.id)),false)
 assert.equal(fixed.tables[0].settings.demoEntries,old.tables[0].settings.demoEntries)
 assert.equal(normalized.present,history.present)
 assert.deepEqual(normalized.document.past,[fixed])
 assert.deepEqual(normalized.document.future,[fixed])
 assert.deepEqual(normalized.document.transactionStart,fixed)
 assert.deepEqual(fixed.tables[0].settings.toolbar,{searchInput:{fontSize:18},title:{x:17}})
 assert.equal(normalizeYarnPurchaseSchema(fixed),fixed)
})

test('saved purchase schemas archive lower sections and keep old attachment values addressable',()=>{
 const schema=yarnPurchasePrototype()
 const notes=schema.fields.find(field=>field.id==='attachmentNotes')
 const old={...schema,settings:{...schema.settings,invoiceAttachmentsInstalled:undefined},
  fields:schema.fields.filter(field=>field.id!=='demo.invoiceAttachments'),
  sections:schema.sections.map(section=>({...section,enabled:true})),
 }
 const fixed=normalizeYarnPurchaseSchema(old)
 const attachments=fixed.fields.find(field=>field.componentId==='base-form.invoice-attachments')
 assert.equal(attachments.sectionId,'demo.header')
 assert.equal(attachments.settings.legacyAttachmentFieldId,notes.id)
 const deleted = {...fixed,fields:fixed.fields.filter(field=>field.id!==attachments.id)}
 assert.equal(normalizeYarnPurchaseSchema(deleted),deleted,'the recovery migration never reinstalls a removed launcher')
 assert.equal(fixed.fields.find(field=>field.id===notes.id),notes)
 assert.ok(['demo.containers','demo.payments','demo.documents'].every(id=>fixed.sections.find(section=>section.id===id).enabled===false))
 assert.equal(normalizeYarnPurchaseSchema(fixed),fixed)
})
