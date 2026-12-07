import type { DesignerCanvas } from '../components/base-form/designer.ts'
import purchaseDelivery from './yarn-purchase-phase1-delivery.json' with { type: 'json' }

export const dispatchOrderTitle = 'دستور حوالهٔ انبار'
export const dispatchLineTitle = 'اقلام دستور حواله'
export const dispatchHeaderSources = {
  documentDate: 'invoiceDate', number: 'internalNumber', customerId: 'supplierId',
  releaseNumber: 'externalInvoiceNumber', allowImmediateIssue: 'payer',
} as const

const purchaseCanvas = purchaseDelivery.designerDraft.sectionCanvases['demo.header']
export const dispatchHeaderCanvas: DesignerCanvas = {
  width: purchaseCanvas.width, height: purchaseCanvas.height,
  fields: Object.fromEntries(Object.values(dispatchHeaderSources).map(source => [source, purchaseCanvas.fields[source]])),
}
export const dispatchDesignCanvas: DesignerCanvas = {
  ...dispatchHeaderCanvas,
  fields: Object.fromEntries(Object.entries(dispatchHeaderSources).map(([field, source]) => [field, dispatchHeaderCanvas.fields[source]])),
}

export const dispatchLinePresentation = {
  code: { label: 'کد کالا', width: 125, type: 'text' },
  name: { label: 'کالا', width: 250, type: 'text' },
  color: { label: 'کد رنگ', width: 145, type: 'text' },
  net: { label: 'وزن خالص (کیلوگرم)', width: 185, type: 'number' },
} as const
