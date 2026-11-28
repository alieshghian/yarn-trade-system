import type { FormTestRecord } from './formBehavior'
import type { RecoverableForm } from './formDocumentRecovery'
import type { InvoiceAttachmentTransport } from './InvoiceAttachments'

export type OperationalRecordSave = {
  mode: 'create' | 'edit'
  recordId: string | null
  values: Readonly<Record<string, string>>
}

/** An explicitly mounted operational form owns all access to persistent records. */
export type LaboratoryOperationalAdapter = {
  approved: RecoverableForm
  read: (signal: AbortSignal) => Promise<readonly FormTestRecord[]>
  fieldOptions?: Readonly<Record<string, string[]>>
  createDefaults?: () => Readonly<Record<string, string>>
  editValues?: (record: FormTestRecord) => Record<string, string>
  packingList?: (invoiceId: string, containerNumber: string) => InvoiceAttachmentTransport
  save: (request: OperationalRecordSave, signal: AbortSignal) => Promise<FormTestRecord>
  remove?: (recordId: string, signal: AbortSignal) => Promise<void>
  onClose?: () => void
}
