import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import FormLaboratoryPage from '../FormLaboratoryPage'
import type { Language } from '../i18n'
import { designRegistrationTimeoutMs, recoverRegisteredDesign } from '../components/base-form/formDesignServerReleases'
import type { RecoverableForm } from '../components/base-form/formDocumentRecovery'
import type { LaboratoryOperationalAdapter } from '../components/base-form/laboratoryOperationalAdapter'
import delivery from './yarn-purchase-phase1-delivery.json'
import { apiRequest } from '../api'
import { YarnPurchaseApprovedPage } from './YarnPurchaseApprovedPage'
import './yarnPurchaseEntryWorkspace.css'

export function YarnPurchaseRegisteredPreview({ language, userId, onClose, onCreateModeChange }: {
  language: Language; userId: string; onClose: () => void; onCreateModeChange?: (creating: boolean) => void
}) {
  const [approved, setApproved] = useState<RecoverableForm>()
  const [failed, setFailed] = useState(false)
  const [restored, setRestored] = useState(false)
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
    if (location.port === '5175') {
      void apiRequest<{ enabled: boolean; restored: boolean }>('/api/yarn-purchase-phase1/readiness', { signal })
        .then(status => { if (!signal.aborted) setRestored(status.enabled && status.restored) }).catch(() => {})
    }
    return () => controller.abort()
  }, [userId])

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

  if (failed || !adapter) return <p role={failed ? 'alert' : 'status'} dir={fa?'rtl':'ltr'}>{
    failed ? (fa ? 'نسخهٔ مصوب از سرور تأیید نشد.' : 'The approved form could not be verified.')
      : (fa ? 'در حال بازخوانی فرم مصوب…' : 'Loading the approved form…')
  } {failed && <a href="/?form=commerce&legacyPurchase=1">{fa ? 'باز کردن فرم قبلی' : 'Open the previous form'}</a>}</p>

  return <div data-registered-yarn-purchase-preview={delivery.source.releaseId}
    data-purchase-entry-workspace={import.meta.env.DEV && restored && location.port === '5175' || undefined} dir={fa?'rtl':'ltr'}>
    <p role="status" className="form-runtime-banner">{restored
      ? (fa ? 'نسخهٔ مصوب · ثبت در پایگاه آزمایشی توسعه' : 'Approved form · Saves to the Development test database')
      : (fa ? 'نسخهٔ مصوب · دادهٔ نمونه · ثبت واقعی غیرفعال' : 'Approved form · Sample data · Live saving disabled')}</p>
    {restored && approved ? <YarnPurchaseApprovedPage approved={approved} language={language} userId={userId} onClose={closeForm}
      onCreateModeChange={import.meta.env.DEV && location.port === '5175' ? onCreateModeChange : undefined}/>
      : <FormLaboratoryPage language={language} authenticatedUserId={userId} operationalAdapter={adapter}/>}
  </div>
}
