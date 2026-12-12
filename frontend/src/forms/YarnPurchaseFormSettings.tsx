import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../api'
import type { Language } from '../i18n'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { defaultPurchasePackageWeights, type PurchasePackageWeights } from '../components/base-form/purchasePackageWeights'

export const yarnPurchaseFormSettingsPath = '/api/yarn-purchase-phase1/form-settings'
type ApiRanges = {sack:PurchasePackageWeights['SACK'];carton:PurchasePackageWeights['CARTON'];pallet:PurchasePackageWeights['PALLET']}
export type PurchaseFormSettings = { requireOrder: boolean; packageWeights?: ApiRanges; fobWithTax?: boolean; allowMixedTransport?: boolean }
export function purchasePackageWeights(settings: PurchaseFormSettings): PurchasePackageWeights {
  const weights = settings.packageWeights
  return weights ? {SACK:weights.sack,CARTON:weights.carton,PALLET:weights.pallet} : defaultPurchasePackageWeights
}

export function YarnPurchaseFormSettings({ language, onClose, onSaved }: { language: Language; onClose: () => void; onSaved: (settings: PurchaseFormSettings) => void }) {
  const [required, setRequired] = useState<boolean>()
  const [fobWithTax, setFobWithTax] = useState(false)
  const [mixedTransport, setMixedTransport] = useState(false)
  const [ranges, setRanges] = useState(defaultPurchasePackageWeights)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const fa = language === 'fa'
  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<PurchaseFormSettings>(yarnPurchaseFormSettingsPath, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) {setRequired(value.requireOrder);setRanges(purchasePackageWeights(value));setFobWithTax(value.fobWithTax ?? false);setMixedTransport(value.allowMixedTransport ?? false)} })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
    return () => { controller.abort(); request.current?.abort() }
  }, [])
  return <FormDocumentDialog language={language} title={fa ? 'تنظیمات ثبت خرید نخ' : 'Yarn purchase settings'} onClose={() => { if (!saving) onClose() }}>
    <form onSubmit={async event => {
      event.preventDefault()
      if (required === undefined || request.current) return
      const controller = new AbortController()
      request.current = controller
      setSaving(true)
      setError('')
      try {
        if (Object.values(ranges).some(range => !(range.min > 0 && range.max >= range.min && range.max <= 100000)))
          throw new Error(fa ? 'محدودهٔ وزن هر بسته را به‌درستی وارد کنید.' : 'Enter a valid weight range for each package.')
        const settings = {requireOrder:required,fobWithTax,allowMixedTransport:mixedTransport,packageWeights:{sack:ranges.SACK,carton:ranges.CARTON,pallet:ranges.PALLET}}
        await apiRequest(yarnPurchaseFormSettingsPath, { method: 'PUT', body: JSON.stringify(settings), signal: controller.signal })
        if (!controller.signal.aborted) { onSaved(settings); onClose() }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        request.current = null
        if (!controller.signal.aborted) setSaving(false)
      }
    }}>
      <label><input type="checkbox" checked={required ?? true} disabled={required === undefined || saving}
        onChange={event => setRequired(event.target.checked)}/> {fa ? 'شماره سفارش برای ثبت فاکتور الزامی باشد' : 'Require a purchase order when saving an invoice'}</label>
      <fieldset disabled={required === undefined || saving}>
        <legend>{fa ? 'تنظیمات عملیاتی · وزن خالص هر بسته (کیلوگرم)' : 'Operational settings · Net weight per package (kg)'}</legend>
        {(['SACK','CARTON','PALLET'] as const).map((kind,index) => <div key={kind} className="form-document-settings-pair">
          {(['min','max'] as const).map(limit => <label key={limit}>{fa
            ? (limit==='min'?'حداقل ':'حداکثر ')+['گونی','کارتن','پالت'][index]
            : (limit==='min'?'Minimum ':'Maximum ')+['sack','carton','pallet'][index]}
            <input type="number" min="0.001" max="100000" step="any" value={ranges[kind][limit] || ''}
              onChange={event=>setRanges({...ranges,[kind]:{...ranges[kind],[limit]:Number(event.target.value)}})}/>
          </label>)}
        </div>)}
      </fieldset>
      <label><input type="checkbox" checked={fobWithTax} disabled={required === undefined || saving}
        onChange={event => setFobWithTax(event.target.checked)}/> {fa ? 'هزینهٔ یوانی FOB به‌طور پیش‌فرض با مالیات محاسبه شود' : 'Apply tax by default to CNY FOB'}</label>
      <label><input type="checkbox" checked={mixedTransport} disabled={required === undefined || saving}
        onChange={event => setMixedTransport(event.target.checked)}/> {fa ? 'ترکیب روش‌های حمل در عملیات مستقل بارنامه مجاز باشد' : 'Allow mixed transport modes in standalone waybill operations'}</label>
      {error && <p role="alert">{error}</p>}
      <div className="form-document-settings-buttons">
        <button type="submit" disabled={required === undefined || saving}>{fa ? 'ذخیره تنظیمات' : 'Save settings'}</button>
        <button type="button" disabled={saving} onClick={onClose}>{fa ? 'انصراف' : 'Cancel'}</button>
      </div>
    </form>
  </FormDocumentDialog>
}
