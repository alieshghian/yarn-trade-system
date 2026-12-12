import { ungroupNumber } from '../components/base-form/groupedNumber'
import { dueIso, persianDate, validAmount, validReceiptBankName, type Line } from './CustomerReceiptModel'

type BarcodeReader = {
  detect: (image: ImageBitmap) => Promise<{ rawValue: string }[]>
}

export type ChequeQrFields = Partial<Pick<Line, 'sayadNumber' | 'checkNumber' | 'accountNumber' | 'due' |
  'amount' | 'bankName' | 'branchCode' | 'branchName' | 'ownerName' | 'drawerNationalCode'>>

export function parseChequeQr(payload: string): ChequeQrFields | undefined {
  if (payload.length > 2048) return
  const value = payload.trim()
  const bare = ungroupNumber(value)
  if (/^\d{16}$/.test(bare)) return { sayadNumber: bare }

  let entries: [string, unknown][]
  try {
    if (value.startsWith('{')) {
      entries = Object.entries(JSON.parse(value) as object)
    } else if (/^https?:\/\//i.test(value)) {
      entries = [...new URL(value).searchParams]
    } else {
      if (!value.includes('=')) return
      entries = [...new URLSearchParams(value.replace(/[;\r\n]+/g, '&'))]
    }
  } catch { return }

  const fields = new Map<string, string>()
  for (const [key, raw] of entries) {
    if (typeof raw !== 'string' && (typeof raw !== 'number' || !Number.isSafeInteger(raw))) continue
    const name = key.toLowerCase().replace(/[_\s-]/g, '')
    const text = String(raw).trim()
    if (!text || /[\u0000-\u001f\u007f]/.test(text)) continue
    if (fields.has(name) && fields.get(name) !== text) return
    fields.set(name, text)
  }
  const get = (...keys: string[]) => keys.map(key => fields.get(key)).find(Boolean) ?? ''
  const sayad = ungroupNumber(get('sayadnumber', 'sayadid', 'sayad', 'شناسهصیادی', 'شمارهصیادی'))
  if (!/^\d{16}$/.test(sayad)) return

  const result: ChequeQrFields = { sayadNumber: sayad }
  const identifiers = /^[0-9A-Za-z][0-9A-Za-z./ -]{0,49}$/
  const cheque = ungroupNumber(get('checknumber', 'chequenumber', 'شمارهچک'))
  const account = ungroupNumber(get('accountnumber', 'شمارهحساب'))
  if (identifiers.test(cheque)) result.checkNumber = cheque
  if (identifiers.test(account)) result.accountNumber = account
  const due = ungroupNumber(get('due', 'duedate', 'سررسید')).replaceAll('/', '-')
  const year = Number(due.slice(0, 4))
  const date = year >= 1600 && /^\d{4}-\d{2}-\d{2}$/.test(due) ? persianDate(due) : due
  if (dueIso(date)) result.due = date
  const amount = ungroupNumber(get('amountirr', 'مبلغریال') || (get('currency').toUpperCase() === 'IRR' ? get('amount') : ''))
  if (validAmount(amount)) result.amount = amount
  for (const key of ['bankName', 'branchName', 'ownerName'] as const) {
    const text = get(key.toLowerCase())
    if (text && text.length <= 250 && (key!=='bankName'||validReceiptBankName(text))) result[key] = text
  }
  const branch = ungroupNumber(get('branchcode'))
  if (/^\d{1,30}$/.test(branch)) result.branchCode = branch
  const national = ungroupNumber(get('drawernationalcode'))
  if (/^\d{10}$/.test(national)) result.drawerNationalCode = national
  return result
}

type ChequeQrMatch = { rawValue: string; fields: ChequeQrFields }

async function decodeWithCanvas(bitmap: ImageBitmap) {
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
  const { default: jsQR } = await import('jsqr')
  return jsQR(data, width, height)?.data
}

export async function readChequeQr(files: readonly File[], signal: AbortSignal): Promise<ChequeQrMatch | undefined> {
  const { BarcodeDetector } = globalThis as typeof globalThis & { BarcodeDetector?: new (options?: {formats: string[]}) => BarcodeReader }
  let detector: BarcodeReader | undefined
  try { if (BarcodeDetector) detector = new BarcodeDetector({ formats: ['qr_code'] }) } catch { /* Use the image decoder. */ }

  const matches = new Map<string, ChequeQrMatch>()
  const collect = (rawValue: string) => {
    const fields = parseChequeQr(rawValue)
    if (fields) matches.set(JSON.stringify(fields), { rawValue, fields })
    return !!fields
  }
  for (const file of files.slice(0, 2)) {
    if (signal.aborted) return
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 25_000_000) continue
    try {
      const bitmap = await createImageBitmap(file)
      try {
        let codes: { rawValue: string }[] = []
        try { if (detector) codes = await detector.detect(bitmap) } catch { /* Use the image decoder. */ }
        if (signal.aborted) return
        if (!codes.map(({ rawValue }) => collect(rawValue)).includes(true)) {
          const rawValue = await decodeWithCanvas(bitmap)
          if (signal.aborted) return
          if (rawValue) collect(rawValue)
        }
      } finally { bitmap.close() }
    } catch { /* An unreadable image does not prevent reading the next attachment. */ }
  }
  if (matches.size === 1) return matches.values().next().value
}
