import { laboratoryPreview } from '../laboratoryPreview'
import { restoredPreview } from '../restoredPreview'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import FormLaboratoryPage from '../FormLaboratoryPage'
import type { Language } from '../i18n'
import { designRegistrationTimeoutMs, recoverRegisteredDesign } from '../components/base-form/formDesignServerReleases'
import type { RecoverableForm } from '../components/base-form/formDocumentRecovery'
import type { LaboratoryOperationalAdapter } from '../components/base-form/laboratoryOperationalAdapter'
import delivery from './yarn-purchase-phase1-delivery.json'
import { apiRequest } from '../api'
import {InvoiceOpeningFrame} from './InvoiceOpeningFrame'
import { readLatestPurchase,YarnPurchaseApprovedPage } from './YarnPurchaseApprovedPage'
import { purchaseEntryTitle, type PurchaseEntryKind } from './purchaseEntryKind'
import './yarnPurchaseEntryWorkspace.css'
const ShipmentJourneyWorkspace = lazy(() => import('./ShipmentJourneyWorkspace'))

export async function prepareInvoiceDesign(signal:AbortSignal){
  const source=delivery.source
  return recoverRegisteredDesign(source.formId,{expected:source,signal})
}

export function YarnPurchaseRegisteredPreview({ language, userId, onClose, onCreateModeChange, viewOnly = false, operational = false, entryKind, initialInvoiceId }: {
  viewOnly?: boolean; operational?: boolean
  entryKind?: PurchaseEntryKind
  initialInvoiceId?: string
  language: Language; userId: string; onClose: () => void; onCreateModeChange?: (creating: boolean) => void
}) {
  const [approved, setApproved] = useState<RecoverableForm>()
  const [failed, setFailed] = useState(false)
  const [restored, setRestored] = useState<boolean|undefined>(()=>restoredPreview?undefined:false)
  const openingRead=useRef<Promise<Awaited<ReturnType<typeof readLatestPurchase>>|undefined>|undefined>(undefined)
  const [journeys, setJourneys] = useState(false)
  const close = useRef(onClose)
  close.current = onClose
  const closeForm = useCallback(() => close.current(), [])
  const fa = language === 'fa'

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(designRegistrationTimeoutMs)])
    const source = delivery.source
    void recoverRegisteredDesign(source.formId, { signal, expected: source }).then(snapshot => {
      if (controller.signal.aborted) return
      if (snapshot) setApproved(snapshot)
      else setFailed(true)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    if (restoredPreview) {
      void apiRequest<{ enabled: boolean; restored: boolean }>('/api/yarn-purchase-phase1/readiness', { signal })
        .then(status => {
          if(signal.aborted)return
          const enabled=status.enabled && status.restored
          if(enabled && !entryKind)openingRead.current=readLatestPurchase(controller.signal).catch(()=>undefined)
          setRestored(enabled)
        }).catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    }
    return () => controller.abort()
  }, [userId, entryKind])

  const adapter = useMemo<LaboratoryOperationalAdapter | undefined>(() => {
    if (!approved) return
    const schema = approved.form.schema
    const values: Record<string, string> = {}
    for (const field of schema.fields) {
      if (field.settings?.demoValue != null) values[field.id] = String(field.settings.demoValue)
    }
    for (const table of schema.tables ?? []) {
      if (table.settings?.demoEntries) values['__invoiceItems:' + table.id] = JSON.stringify(table.settings.demoEntries)
    }
    return {
      approved, onClose: closeForm, previewOnly: true,
      read: async () => [{ id: 'approved-yarn-purchase-example', values }],
      save: async () => { throw new Error('This preview cannot write purchase records.') },
    }
  }, [approved, closeForm])

  if(!failed&&(!adapter||restored===undefined))return <InvoiceOpeningFrame sale={false} language={language}/>
  if (failed || !adapter) return <p role={failed ? 'alert' : 'status'} dir={fa?'rtl':'ltr'}>{
    failed ? (fa ? 'نسخهٔ مصوب از سرور تأیید نشد.' : 'The approved form could not be verified.')
      : (fa ? 'در حال بازخوانی فرم مصوب…' : 'Loading the approved form…')
  } {failed && <a href="/?form=commerce&legacyPurchase=1">{fa ? 'باز کردن فرم قبلی' : 'Open the previous form'}</a>}</p>

  if (operational && !restored) return <p role="alert" dir={fa?'rtl':'ltr'}>
    {fa ? 'اتصال به پایگاه آزمایشی خرید نخ در دسترس نیست.' : 'The purchase test database is unavailable.'}
  </p>

  return <div data-registered-yarn-purchase-preview={delivery.source.releaseId} data-purchase-operational-view={viewOnly || undefined}
    data-purchase-entry-kind={entryKind}
    data-purchase-entry-workspace={import.meta.env.DEV && restored && restoredPreview || undefined} dir={fa?'rtl':'ltr'}>
    <p role="status" className="form-runtime-banner">{restored
      ? (viewOnly ? (fa ? 'ثبت خرید نخ · مشاهدهٔ عملیاتی' : 'Yarn purchases · Operational view')
        : operational ? (entryKind ? purchaseEntryTitle(entryKind, language) : fa ? 'ثبت خرید نخ · عملیاتی در پایگاه آزمایشی' : 'Yarn purchases · Operational on the test database')
        : (fa ? 'نسخهٔ مصوب · ثبت در پایگاه آزمایشی توسعه' : 'Approved form · Saves to the Development test database'))
      : (fa ? 'نسخهٔ مصوب · دادهٔ نمونه · ثبت واقعی غیرفعال' : 'Approved form · Sample data · Live saving disabled')}</p>
    {viewOnly && !initialInvoiceId && <button type="button" onClick={closeForm}>{fa ? 'بازگشت به آزمایشگاه' : 'Back to the Laboratory'}</button>}
    {restored && !viewOnly && <button type="button" onClick={()=>setJourneys(true)}>{fa?'بارگیری و پیگیری حمل':language==='zh'?'装载和运输跟踪':'Loading and transport'}</button>}
    {journeys && <Suspense fallback={null}><ShipmentJourneyWorkspace language={language} onClose={()=>setJourneys(false)}/></Suspense>}
    {restored && approved ? <YarnPurchaseApprovedPage approved={approved} openingRead={openingRead} entryKind={entryKind} initialInvoiceId={initialInvoiceId} language={language} userId={userId} onClose={closeForm}
      viewOnly={viewOnly} preserveApprovedCanvas={operational} onCreateModeChange={!viewOnly && import.meta.env.DEV && restoredPreview ? onCreateModeChange : undefined}/>
      : <FormLaboratoryPage language={language} authenticatedUserId={userId} operationalAdapter={adapter}/>}
  </div>
}
