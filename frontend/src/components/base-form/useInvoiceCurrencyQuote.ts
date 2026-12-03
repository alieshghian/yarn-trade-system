import { useEffect, useState } from 'react'

export type InvoiceCurrencyQuote = {
  referenceRate: number | null
  vat: number | null
  effectiveRate?: number
  totalUsd?: number
  finalized: boolean
  source: string | null
  date: string | null
}
export type InvoiceQuoteReader = (date: string, invoiceId: string, signal: AbortSignal) => Promise<InvoiceCurrencyQuote>

export function useInvoiceCurrencyQuote(read: InvoiceQuoteReader | undefined, date = '', invoiceId = '') {
  const key = JSON.stringify([date, invoiceId])
  const [state, setState] = useState<{ key: string; quote?: InvoiceCurrencyQuote; failed?: boolean }>()
  useEffect(() => {
    if (!read || !date) return
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const quote = await read(date, invoiceId, request.signal)
        if (request.signal.aborted) return
        setState({ key, quote })
        if (!quote.finalized) timer = setTimeout(refresh, 15 * 60_000)
      } catch {
        if (request.signal.aborted) return
        setState({ key, failed: true })
        timer = setTimeout(refresh, 60_000)
      }
    }
    void refresh()
    return () => { request.abort(); clearTimeout(timer) }
  }, [read, key, date, invoiceId])
  return read && date && state?.key === key ? state : undefined
}
