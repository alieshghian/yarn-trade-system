import test from 'node:test'
import assert from 'node:assert/strict'
import { completedInvoiceBills, containerAllocations, hasPurchaseInvoiceEntry, invoiceShipmentIssue, measuredWeight, occupiedVolume, remainingInvoiceGrossKg, shipmentAfterRemovingInvoiceRows, shipmentRoster } from './invoiceShipments.ts'
import { invoiceBillGroupEnds, invoiceContainerGroupEnds, invoiceCellSpans, orderedInvoiceItems } from './invoiceItemGroups.ts'
import { yarnPurchasePrototype } from './yarnPurchasePrototype.ts'

const row = {id:'1',yarn:'Yarn',containerNumber:'CNU 482193-4',billOfLading:'BOL-78',netWeight:1000,grossWeight:1100,cbm:20}
const first = {id:'a',number:'A-10',supplier:'Supplier A',rows:[row],shipment:{rosters:[{number:'BOL-78',containers:['CNU 482193-4','','','']}],containerDocuments:[{container:'CNU 482193-4',packingList:'A packing'}]}}
const second = {id:'b',number:'B-10',supplier:'Supplier B',rows:[{...row,id:'2',containerNumber:'cnu482193-4',netWeight:200,grossWeight:240,cbm:9}],shipment:{rosters:[{number:'bol-78',containers:['CNU 482193-4','Second','','']}]}}

test('removing the last referencing invoice row detaches dependent records without discarding a surviving plan', () => {
  const truck = {id:'truck', containerNumber:'TRUCK-9', billOfLading:'ROAD-9'}
  const sea = {number:'BOL-78', containers:[row.containerNumber,'FUTURE']}
  const shipment = {
    rosters:[sea,{number:'ROAD-9',containers:['TRUCK-9']}],
    billAttachments:{'BOL-78':'sea attachment','road-9':'truck attachment'},
    containerDocuments:[{container:'TRUCK-9',packingList:'truck'},{container:row.containerNumber,packingList:'sea'}],
  }
  const current=shipmentAfterRemovingInvoiceRows(shipment,[truck,row],[second.rows[0]])
  assert.deepEqual(current,{rosters:[sea],billAttachments:{'BOL-78':'sea attachment'},containerDocuments:[shipment.containerDocuments[1]]})
  assert.equal(shipment.rosters.length,2,'source shipment and stored history are unchanged')
})

test('nominal remaining gross kilos follow the incoming packaging and the committed mixed cargo', () => {
  const sack = {referenceGross40HQ:22000,cbmPerTonBasis:'gross',cbmPerTon:3}
  const pallet = {referenceGross40HQ:11000,cbmPerTonBasis:'gross',cbmPerTon:6}
  const cargo = [{...sack,grossWeight:18000,cbm:54}]
  assert.equal(remainingInvoiceGrossKg(sack,cargo,'40HC',68,27000),4000)
  const calibrated = {...sack,cbmPerTon:3.091,planningGrossCbmPerTon:68/22}
  assert.equal(remainingInvoiceGrossKg(calibrated,[{...calibrated,grossWeight:18000,cbm:55.638}],'40HQ',68,27000),4000)
  assert.equal(remainingInvoiceGrossKg(pallet,cargo,'40HQ',68,27000),2000)
  assert.equal(remainingInvoiceGrossKg(sack,[...cargo,{...pallet,grossWeight:2000,cbm:12}],'40HQ',68,27000),0)
  assert.equal(remainingInvoiceGrossKg(sack,cargo,'40HQ',68,19000),1000)
  assert.equal(remainingInvoiceGrossKg(pallet,[{...cargo[0],cbm:65}],'40HQ',68,27000),500)
  assert.equal(remainingInvoiceGrossKg(sack,[{...cargo[0],cbm:69}],'40HQ',68,27000),0)
  assert.equal(remainingInvoiceGrossKg({cbmPerTon:3,cbmPerTonBasis:'net'},[],'40HQ',68,27000),undefined)
  assert.equal(remainingInvoiceGrossKg(sack,[{grossWeight:'',cbm:0}],'40HQ',68,27000),undefined)
})

test('only a fully allocated declared bill is finished for the invoice', () => {
  const other = {...row,id:'second',containerNumber:'Second'}
  assert.equal(completedInvoiceBills([row,other],[]).size,0)
  assert.equal(completedInvoiceBills([row,other],first.shipment.rosters).size,0)
  const plan = [{number:'bol-78',containers:['cnu482193-4','Second']}]
  assert.equal(completedInvoiceBills([row,{...other,netWeight:0}],plan).size,0)
  assert.deepEqual([...completedInvoiceBills([row,other],plan)],['BOL-78'])
})

test('one shipment retains unknown slots and aggregates the same container across suppliers', () => {
  assert.deepEqual(shipmentRoster('bol-78',[first,second]).containers,['CNU 482193-4','Second','',''])
  const allocations = containerAllocations('CNU 482193-4',[first,second])
  assert.deepEqual(allocations.map(({number,supplier})=>[number,supplier]),[['A-10','Supplier A'],['B-10','Supplier B']])
  const rows = allocations.flatMap(item=>item.rows)
  assert.equal(measuredWeight(rows,'grossWeight'),1340)
  assert.equal(measuredWeight(rows,'netWeight'),1200)
  assert.equal(occupiedVolume(rows),29)
  assert.equal(allocations[0].shipment.containerDocuments[0].packingList,'A packing')
})

test('each populated allocation must have its own weights and cannot move another invoice’s container to a different bill', () => {
  assert.equal(invoiceShipmentIssue([{id:'empty',packaging:'Carton',netWeight:0}],[],false),undefined)
  assert.match(invoiceShipmentIssue([{...row,grossWeight:''}],[],false).message,/gross weight/)
  for (const grossWeight of [999, 1000, '1000.00']) {
    assert.match(invoiceShipmentIssue([{...row,grossWeight}],[],false).message,/gross weight must be greater than net weight/)
  }
  assert.equal(invoiceShipmentIssue([{...row,grossWeight:'1000.01'}],[],false),undefined)
  assert.match(invoiceShipmentIssue([{...row,netWeight:''}],[],false).message,/requires a net weight/)
  assert.match(invoiceShipmentIssue([{...row,containerNumber:''}],[],false).message,/requires a container/)
  assert.match(invoiceShipmentIssue([{...row,billOfLading:'BOL-91'}],[second],false).message,/different bill/)
  assert.equal(invoiceShipmentIssue([row],[second],false),undefined)
})

test('yarn purchase gross-weight column and bill dividers are separate from container dividers', () => {
  const columns = yarnPurchasePrototype().tables.find(table=>table.id==='demo.items').columns
  assert.equal(columns[columns.findIndex(column=>column.id==='netWeight')+1].id,'grossWeight')
  const rows = orderedInvoiceItems([row,...second.rows,{...row,id:'3',containerNumber:'Second'},{...row,id:'4',containerNumber:'Fourth',billOfLading:'Other'}])
  assert.deepEqual(invoiceCellSpans(rows,null).get('containerNumber'),[2,0,1,1])
  assert.deepEqual([...invoiceContainerGroupEnds(rows)],[1,2,3])
  assert.deepEqual([...invoiceBillGroupEnds(rows)],[2,3])
})
test('container capacity uses combined volume and verified gross weight', async () => {
  const {invoiceEquipmentCapacityIssue} = await import('./invoiceShipments.ts')
  const prior = [{cbm:35.7,grossWeight:11000}]
  assert.equal(invoiceEquipmentCapacityIssue({cbm:32.3,grossWeight:11000},prior,68,22000,false),undefined)
  assert.equal(invoiceEquipmentCapacityIssue({cbm:32.4,grossWeight:11000},prior,68,22000,false)?.column,'netWeight')
  assert.equal(invoiceEquipmentCapacityIssue({cbm:10,grossWeight:11001},prior,68,22000,false)?.column,'grossWeight')
  assert.equal(invoiceEquipmentCapacityIssue({cbm:'',grossWeight:11000},prior,68,22000,false)?.column,'packaging')
})

test('package weights use net kilograms and include configured boundaries', async () => {
  const {purchasePackageWeightIssue,defaultPurchasePackageWeights} = await import('./purchasePackageWeights.ts')
  assert.equal(purchasePackageWeightIssue({packaging:'کارتن',packageCount:500,netWeight:20000},defaultPurchasePackageWeights,false),undefined)
  assert.match(purchasePackageWeightIssue({packaging:'کارتن',packageCount:1,netWeight:10000},defaultPurchasePackageWeights,false),/20 to 40/)
  assert.equal(purchasePackageWeightIssue({packaging:'پالت',packageCount:4,netWeight:2000},defaultPurchasePackageWeights,false),undefined)
})

test('planning tolerance uses the packaging reference and preserves net and hard gross limits', async () => {
  const {invoiceEquipmentCapacityIssue,invoiceEquipmentPayload,invoicePlanningLoad} = await import('./invoiceShipments.ts')
  const row = {cbm:70,netWeight:20000,grossWeight:22890,referenceGross40HQ:21000}
  const review = item => invoiceEquipmentCapacityIssue(item,[],68,invoiceEquipmentPayload('40HQ'),false,'40HQ')
  assert.equal(invoicePlanningLoad([row],'40HQ',68),1.09)
  assert.equal(review(row),undefined)
  assert.equal(review({...row,grossWeight:23100})?.column,'grossWeight')
  assert.equal(review({...row,netWeight:21001})?.column,'netWeight')
  assert.equal(review({...row,referenceGross40HQ:26000,grossWeight:27001})?.column,'grossWeight')
  assert.equal(invoiceEquipmentPayload('TRUCK'),22000)
  assert.equal(invoiceEquipmentPayload('40HQ',26000),26000)
})

test('excess CBM is reported separately from the gross weight limit', async () => {
  const {invoiceEquipmentCapacityIssue} = await import('./invoiceShipments.ts')
  const review = (cbm,grossWeight) => invoiceEquipmentCapacityIssue(
    {cbm,grossWeight,netWeight:19000,referenceGross40HQ:26000},[],68,27000,false,'40HQ')
  assert.equal(review(74.12,24000),undefined)
  assert.deepEqual(review(74.8,24000),{
    column:'netWeight',message:'Combined volume is 10% above the CBM capacity.',
  })
  assert.equal(invoiceEquipmentCapacityIssue({cbm:75,grossWeight:24000,cbmPerTonBasis:'gross'},
    [],68,27000,false,'40HQ')?.column,'grossWeight')
  assert.match(review(75,28000).message,/CBM capacity.*gross weight/)
})

test('purchase saving excludes legacy empty rows with default zeros and transport', () => {
  assert.equal(hasPurchaseInvoiceEntry({id:'placeholder',inlineNew:1,transportMode:'SEA',packageCount:0,unitPriceCNY:0}),false)
  assert.equal(hasPurchaseInvoiceEntry({id:'entered',inlineNew:1,yarnCode:'1010',unitPriceCNY:0}),true)
  assert.equal(hasPurchaseInvoiceEntry({id:'partial',inlineNew:1,netWeight:120}),true)
  assert.equal(hasPurchaseInvoiceEntry({id:'recorded',netWeight:0}),true)
})
