import type { FormTestRecord } from './formBehavior'
import type { RecoverableForm } from './formDocumentRecovery'
import type { InvoiceAttachmentTransport } from './InvoiceAttachments'
import type { DemoGridSettings, InvoiceProductLookup } from './LaboratoryEntryGrid'
import type { SystemLookupSettings } from './systemLookupSources'
import type { ComponentType } from 'react'
import type { Language } from '../../i18n'
import type { InvoicePackagingProfile } from './invoicePackaging'
import type { OperationalDraftStorage } from './operationalDraftStorage'

export type OperationalFieldControlProps = {
  field: string
  label: string
  language: Language
  value: string
  disabled: boolean
  onChange: (value: string) => void
}

export type OperationalRecordSave = {
  mode: 'create' | 'edit'
  recordId: string | null
  values: Readonly<Record<string, string>>
  retainDraft?: () => Promise<void>
}

/** An explicitly mounted operational form owns all access to persistent records. */
export type LaboratoryOperationalAdapter = {
  approved: RecoverableForm
  previewOnly?: boolean
  viewOnly?: boolean
  preserveApprovedCanvas?: boolean
  title?: string
  hiddenFields?: readonly string[]
  read: (signal: AbortSignal) => Promise<readonly FormTestRecord[]>
  neighbor?: (direction:'first'|'last'|'previous'|'next',id:string|null,signal:AbortSignal)=>Promise<FormTestRecord|null>
  directory?: ComponentType<{choose:(id:string)=>void;close:()=>void}>
  readDetail?: (id: string, signal: AbortSignal) => Promise<FormTestRecord>
  fieldOptions?: Readonly<Record<string, string[]>>
  requiredFields?: readonly string[]
  systemDocumentNumbers?: readonly string[]
  fieldControls?: Readonly<Record<string, ComponentType<OperationalFieldControlProps>>>
  fieldDisplay?: Readonly<Record<string, (value: string) => string>>
  fieldLookups?: Readonly<Record<string, SystemLookupSettings>>
  createDefaults?: (signal: AbortSignal) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>
  emptyInvoiceGrid?: DemoGridSettings
  invoiceCurrencyQuote?: import('./useInvoiceCurrencyQuote').InvoiceQuoteReader
  searchInvoiceItems?: (invoiceId:string, query:import('./excelGrid').GridQuery, signal?:AbortSignal)=>Promise<import('./excelGrid').GridPage<import('./invoiceItemGroups').InvoiceItem>>
  invoiceProductLookup?: InvoiceProductLookup
  findEquipment?: (number: string, signal: AbortSignal) => Promise<import('./invoiceShipments').EquipmentMatch>
  validateShipmentRoster?: (roster: import('./invoiceShipments').BillRoster, signal: AbortSignal) => Promise<void>
  openFormSettings?: () => void
  invoiceFreightReview?: boolean
  invoiceOrderSource?: (yarnId: string, supplierId: string) => import('./systemLookupSources').SystemLookupSource
  invoicePriceSuggestion?: (yarnId: string, color: string, date: string, signal: AbortSignal) => Promise<{price: string; exactColor: boolean} | null>
  draftStorage?: OperationalDraftStorage
  invoicePackaging?: (id: string, signal: AbortSignal) => Promise<InvoicePackagingProfile[]>
  editValues?: (record: FormTestRecord) => Record<string, string>
  packingList?: (invoiceId: string, containerNumber: string) => InvoiceAttachmentTransport
  billDocuments?: (bill: string) => InvoiceAttachmentTransport
  save: (request: OperationalRecordSave, signal: AbortSignal) => Promise<FormTestRecord>
  remove?: (recordId: string, signal: AbortSignal) => Promise<void>
  onClose?: () => void
}
