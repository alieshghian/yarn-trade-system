import type { Language } from '../i18n'

export const purchaseEntryKinds = ['partnership', 'partner', 'free'] as const
export type PurchaseEntryKind = typeof purchaseEntryKinds[number]

const labels = {
  partnership: { fa: 'ثبت خرید شراکتی', en: 'Register partnership purchase', zh: '登记合伙采购' },
  partner: { fa: 'ثبت خرید از شریک', en: 'Register purchase from partner', zh: '登记向合伙人采购' },
  free: { fa: 'ثبت خرید آزاد', en: 'Register independent purchase', zh: '登记独立采购' },
}

export function purchaseEntryTitle(kind: PurchaseEntryKind, language: Language) {
  return labels[kind][language]
}

export function purchaseEntryFromNumber(number: string): PurchaseEntryKind {
  return number.startsWith('KP') ? 'partner' : number.startsWith('KF') ? 'free' : 'partnership'
}
