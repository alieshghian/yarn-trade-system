import type { Language } from '../i18n'
import type { PurchaseEntryKind } from './purchaseEntryKind'

const labels = {
  partnership: { fa: 'سفارش خرید شراکتی', en: 'Partnership purchase order', zh: '合伙采购订单' },
  partner: { fa: 'سفارش به شریک', en: 'Order to partner', zh: '合伙人采购订单' },
  free: { fa: 'سفارش خرید آزاد', en: 'Independent purchase order', zh: '独立采购订单' },
}
export const orderKindValue = { partnership: 'Partnership', partner: 'Partner', free: 'Free' } as const
export type OrderKind = typeof orderKindValue[PurchaseEntryKind]
export const purchaseOrderTitle = (kind: PurchaseEntryKind, language: Language) => labels[kind][language]
export const orderKindLabel = (kind: OrderKind | undefined, language: Language) => {
  if (kind === 'Partnership') return purchaseOrderTitle('partnership', language)
  if (kind === 'Partner') return purchaseOrderTitle('partner', language)
  if (kind === 'Free') return purchaseOrderTitle('free', language)
  return language === 'fa' ? 'نوع تعیین‌نشده' : language === 'zh' ? '未分类' : 'Unclassified'
}
