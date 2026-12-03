import { useState } from 'react'
import { FormValueList } from '../components/base-form/FormValueList'
import { normalizeChoiceSearch } from '../components/base-form/componentListSettings'
import type { OperationalFieldControlProps } from '../components/base-form/laboratoryOperationalAdapter'
import type { Language } from '../i18n'
import './yarnPurchasePaymentTerms.css'

const initialTerms = { values: ['0', '30', '60', '90', '120', '150', '180'], defaultValue: '120' }
const minimumCreditDays = 30
const storageKey = (userId: string) => 'yarn-trade:purchase-payment-terms:v1:' + encodeURIComponent(userId)

function dayCount(value: string) {
  const digits = normalizeChoiceSearch(value)
  return /^\d+$/.test(digits) && Number.isSafeInteger(Number(digits)) ? String(Number(digits)) : undefined
}

export function paymentTermsDays(value: string) {
  const normalized = normalizeChoiceSearch(value)
  if (['نقدی', 'cash', '现金'].includes(normalized)) return '0'
  const labeled = normalized.match(/^(\d+)\s*(?:روز\s*ه|days?|天)$/)
  const days = dayCount(labeled?.[1] ?? value)
  return days !== undefined && Number(days) < minimumCreditDays ? '0' : days
}

export function paymentTermsLabel(days: string, language: Language) {
  if (days === '0') return language === 'fa' ? 'نقدی' : language === 'zh' ? '现金' : 'Cash'
  if (language === 'fa') return Number(days).toLocaleString('fa-IR', { useGrouping: false }) + ' روزه'
  return language === 'zh' ? days + ' 天' : days + (days === '1' ? ' day' : ' days')
}

export function readPurchasePaymentTerms(userId: string): { values: string[]; defaultValue: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null')
    if (Array.isArray(saved?.values)) {
      const values = [...new Set<string>(saved.values.flatMap((item: unknown) =>
        typeof item === 'string' && dayCount(item) === item && (item === '0' || Number(item) >= minimumCreditDays) ? [item] : []))]
      if (values.length && values.includes(saved.defaultValue)) return { values, defaultValue: saved.defaultValue }
    }
  } catch { /* Start from the approved invoice's standard options. */ }
  return initialTerms
}

export function YarnPurchasePaymentTerms({ userId, field, label, language, value, disabled, onChange }: OperationalFieldControlProps & { userId: string }) {
  const [preferences, setPreferences] = useState(() => readPurchasePaymentTerms(userId))
  const primary = paymentTermsDays(value)
  const formatValue = (days: string) => dayCount(days) === undefined ? days : paymentTermsLabel(days,language)
  return <FormValueList field={field} label={label} primary={primary ?? (disabled ? value : '')}
    numbers={preferences.values} listPrimary={preferences.defaultValue}
    required multiline disabled={disabled} fa={language === 'fa'}
    entryInputMode="numeric"
    removeButtonClassName="payment-term-remove"
    canEdit={item=>item!=='0'} canRemove={item=>item!=='0'}
    formatValue={formatValue} normalizeEntry={value=>dayCount(value) ?? value.trim()}
    listSettings={{ allowEmpty:false, searchEnabled:true }}
    addLabel={language === 'fa' ? 'افزودن مهلت پرداخت (روز)' : language === 'zh' ? '添加付款期限（天）' : 'Add payment term (days)'}
    onSelectValue={onChange} onChange={(defaultValue, options, origins) => {
      const invalid = language === 'fa' ? 'مهلت را به‌صورت تعداد روز، با عدد صحیح وارد کنید.' : language === 'zh' ? '请输入整数天数。' : 'Enter a whole number of days.'
      const values = options.map(option => {
        const days = dayCount(option)
        if (days === undefined) throw new Error(invalid)
        if (days !== '0' && Number(days) < minimumCreditDays)
          throw new Error(language === 'fa' ? 'مدت پرداخت باید حداقل ۳۰ روز باشد. برای کمتر از ۳۰ روز «نقدی» را انتخاب کنید.' : language === 'zh' ? '账期至少为 30 天。少于 30 天请选择现金。' : 'Payment terms must be at least 30 days. Choose Cash for shorter terms.')
        return days
      })
      const nextDefault = dayCount(defaultValue)
      if (!nextDefault || !values.includes(nextDefault) || new Set(values).size !== values.length)
        throw new Error(language === 'fa' ? 'مدت‌ها باید یکتا باشند و یکی از آنها پیش‌فرض باشد.' : language === 'zh' ? '付款期限必须唯一且须选择默认项。' : 'Payment terms must be unique and include a default.')
      const next = { values, defaultValue: nextDefault }
      localStorage.setItem(storageKey(userId), JSON.stringify(next))
      setPreferences(next)
      if (!primary || !preferences.values.includes(primary)) return
      const retained = options.find(option => (origins.get(option) ?? option) === primary)
      const current = retained === undefined ? '' : dayCount(retained) ?? ''
      if (current !== primary) onChange(current)
    }}/>
}
