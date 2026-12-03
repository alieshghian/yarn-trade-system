import { useEffect, useState, type FormEvent } from 'react'
import { api, apiRequest } from '../api'
import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'

type Review = {
  container: { rowVersion: string; containerNumber: string }
  receipt?: { receivedAtUtc: string }
  cargo: { id: string; product: string; netWeightKg: number; grossWeightKg: number; packageCount: number }[]
  discrepancies: { allocationId: string; actualNetKg: number; actualGrossKg: number; actualPackages: number;
    reason: string; correctedAtUtc?: string }[]
}

type Difference = { netKg: string; grossKg: string; packages: string; reason: string }

export function YarnContainerReceipt({ containers, warehouses, onReceipt }: {
  containers: { id: string; number: string }[]
  warehouses: { id: string; nameFa: string }[]
  onReceipt: () => void
}) {
  const [open, setOpen] = useState(false)
  const [container, setContainer] = useState('')
  const [warehouse, setWarehouse] = useState('')
  const [review, setReview] = useState<Review>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actual, setActual] = useState<Record<string, Difference>>({})
  const [correction, setCorrection] = useState<Record<string, string>>({})
  const selected = containers.some(item => item.id === container) ? container : containers[0]?.id ?? ''
  const path = '/api/yarn-purchase-phase1/containers/' + selected + '/receipt'
  useEffect(() => {
    if (!open || !selected) return
    let current = true
    setReview(undefined)
    setError('')
    setActual({})
    setCorrection({})
    void api<Review>(path).then(value => { if (current) setReview(value) })
      .catch(() => { if (current) setError('محتویات کانتینر بارگیری نشد.') })
    return () => { current = false }
  }, [open, path, selected])

  async function confirm(event: FormEvent) {
    event.preventDefault()
    if (!review || review.receipt || !warehouse || busy) return
    setBusy(true)
    setError('')
    try {
      const changes = Object.entries(actual).map(([allocationId, value]) => ({
        allocationId, netKg: Number(value.netKg), grossKg: Number(value.grossKg),
        packages: Number(value.packages), reason: value.reason.trim(),
      }))
      await apiRequest(path, { method: 'POST', body: JSON.stringify({
        warehouseId: warehouse, rowVersion: review.container.rowVersion, actual: changes,
      }) })
      setReview(await api<Review>(path))
      onReceipt()
    } catch {
      setError('دریافت ثبت نشد. وضعیت کانتینر و ردیف‌های تخصیص‌یافته را بررسی کنید.')
    } finally {
      setBusy(false)
    }
  }

  async function reconcile(allocationId: string) {
    if (!review?.receipt || busy || !correction[allocationId]?.trim()) return
    setBusy(true)
    setError('')
    try {
      await apiRequest(path + '/reconcile', { method: 'POST', body: JSON.stringify({
        allocationId, rowVersion: review.container.rowVersion, reason: correction[allocationId].trim(),
      }) })
      setReview(await api<Review>(path))
      onReceipt()
    } catch {
      setError('تأیید مغایرت انجام نشد. وضعیت را دوباره بررسی کنید.')
    } finally {
      setBusy(false)
    }
  }

  return <span style={{ position: 'relative', flex: '0 0 auto' }}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} disabled={!selected || busy}>دریافت کانتینر</button>
    {open && <section aria-label="بررسی دریافت کانتینر" onKeyDown={event => {
      if (event.key === 'Escape' && !busy) setOpen(false)
    }} style={{ position: 'absolute', insetBlockStart: 'calc(100% + 6px)', insetInlineEnd: 0, zIndex: 30,
      minWidth: 340, maxWidth: 'min(520px, 90vw)', maxHeight: '70dvh', overflow: 'auto', padding: 12,
      border: '1px solid var(--border, #afb9b4)', borderRadius: 8, background: 'var(--surface, white)' }}>
      <form onSubmit={confirm}>
        <label>کانتینر <select aria-label="کانتینر برای دریافت" value={selected} disabled={busy} onChange={event => {
          setReview(undefined)
          setContainer(event.target.value)
        }}>
          {containers.map(item => <option key={item.id} value={item.id}>{item.number}</option>)}
        </select></label>
        {error && <p role="alert">{error}</p>}
        {review && <>
          <ul aria-label="محتویات کانتینر">
            {review.cargo.map(item => {
              const edit = actual[item.id]
              const difference = review.discrepancies.find(value => value.allocationId === item.id)
              return <li key={item.id}>
                {item.product} · {item.packageCount} بسته · خالص <bdi>{item.netWeightKg} kg</bdi> · ناخالص <bdi>{item.grossWeightKg} kg</bdi>
                {!review.receipt && !edit && <button type="button" onClick={() => setActual(value => ({ ...value, [item.id]: {
                  netKg: String(item.netWeightKg), grossKg: String(item.grossWeightKg),
                  packages: String(item.packageCount), reason: '',
                } }))}>ثبت مغایرت</button>}
                {!review.receipt && edit && <fieldset disabled={busy}>
                  {([
                    ['netKg', 'خالص واقعی', item.netWeightKg, '0.000001'],
                    ['grossKg', 'ناخالص واقعی', item.grossWeightKg, '0.000001'],
                    ['packages', 'تعداد واقعی', item.packageCount, '1'],
                  ] as const).map(([key, label, max, step]) =>
                    <label key={key}>{label} <GroupedNumberInput required min={0} max={max} step={step} value={edit[key]}
                      onValueChange={number => setActual(value => ({ ...value, [item.id]: { ...edit, [key]: number } }))}/></label>)}
                  <label>دلیل مغایرت <input required maxLength={500} value={edit.reason}
                    onChange={event => setActual(value => ({ ...value, [item.id]: { ...edit, reason: event.target.value } }))}/></label>
                  <button type="button" onClick={() => setActual(value => Object.fromEntries(
                    Object.entries(value).filter(([id]) => id !== item.id)))}>لغو مغایرت</button>
                </fieldset>}
                {difference && <div>
                  دریافت اولیه <bdi>{difference.actualNetKg} / {item.netWeightKg} kg</bdi> · {difference.actualPackages} بسته · {difference.reason}
                  {difference.correctedAtUtc ? <span> · اصلاح شد</span> : <>
                    <label>دلیل تأیید اصلاح <input value={correction[item.id] ?? ''} maxLength={500}
                      onChange={event => setCorrection(value => ({ ...value, [item.id]: event.target.value }))}/></label>
                    <button type="button" disabled={busy || !correction[item.id]?.trim()}
                      onClick={() => void reconcile(item.id)}>تأیید دریافت مانده یا اصلاح مغایرت</button>
                  </>}
                </div>}
              </li>
            })}
          </ul>
          {review.receipt ? <p role="status">{review.discrepancies.some(value => !value.correctedAtUtc) ? 'دریافت ناقص ثبت شد' : 'دریافت ثبت شد'}</p> : <>
            <label>انبار <select aria-label="انبار دریافت" value={warehouse} disabled={busy} onChange={event => setWarehouse(event.target.value)}>
              <option value="">انتخاب انبار</option>
              {warehouses.map(item => <option key={item.id} value={item.id}>{item.nameFa}</option>)}
            </select></label>
            <button type="submit" disabled={!warehouse || !review.cargo.length || busy}>تأیید دریافت</button>
          </>}
        </>}
      </form>
    </section>}
  </span>
}
