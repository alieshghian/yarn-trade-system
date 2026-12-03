import { GroupedNumberInput } from '../components/base-form/GroupedNumberInput'
import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest } from '../api'

type FreightRow = { containerId: string; containerNumber: string; invoiceId?: string; amount?: string; currency?: string; rowVersion?: string }
type FreightResult = {
  frozen: boolean; freightUsd: string
  totals: { currency: string; amount: string }[]
  rows: { items: FreightRow[]; total: number; pageSize: number }
}

export function YarnContainerFreight({ invoiceId, editable, revision = 0 }: { invoiceId: string; editable?: boolean; revision?: number }) {
  const [data, setData] = useState<FreightResult>()
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState('')
  const path = '/api/yarn-purchase-phase1/invoices/' + invoiceId + '/freight'
  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<FreightResult>(path + '?page=' + page, { signal: controller.signal })
      .then(setData).catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [path, page, reload, revision])

  async function save(event: FormEvent<HTMLFormElement>, row: FreightRow) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    setSaving(row.containerId)
    try {
      await apiRequest(path + '/' + row.containerId, {
        method: 'PUT',
        body: JSON.stringify({ amount: form.get('amount'), currency: 'USD', rowVersion: row.rowVersion }),
      })
      setReload(current => current + 1)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'ذخیرهٔ کرایه انجام نشد.') }
    finally { setSaving('') }
  }

  return <section aria-label="کرایه حمل کانتینرها">
    {error && <p role="alert">{error}</p>}
    {data && <>
      <p>جمع کرایه حمل{' '}
        {data.totals.length ? data.totals.map(total => <bdi key={total.currency}>{total.amount} {total.currency} </bdi>) : '—'}
        {data.frozen && <span> · معادل ثبت‌شده <bdi>{data.freightUsd} USD</bdi></span>}
      </p>
      {editable && data.rows.items.length > 0 && <table>
        <thead><tr><th scope="col">کانتینر</th><th scope="col">کرایه حمل</th></tr></thead>
        <tbody>{data.rows.items.map(row => <tr key={row.containerId}>
          <th scope="row"><bdi>{row.containerNumber}</bdi></th>
          <td>{data.frozen || row.currency && row.currency !== 'USD' || row.invoiceId && row.invoiceId !== invoiceId
            ? <bdi>{row.amount ?? '—'} {row.currency}</bdi>
            : <form key={row.rowVersion ?? 'new'} onSubmit={event => void save(event, row)}>
              <fieldset disabled={Boolean(saving)}>
                <GroupedNumberInput aria-label={'مبلغ کرایه ' + row.containerNumber} name="amount" min="0" step="0.000001" required defaultValue={row.amount ?? ''}/>
                <bdi>USD</bdi>
                <button type="submit">ذخیره کرایه</button>
              </fieldset>
            </form>}
          </td>
        </tr>)}</tbody>
      </table>}
      {editable && data.rows.total > data.rows.pageSize && <>
        <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>صفحه قبل</button>
        <button type="button" disabled={page * data.rows.pageSize >= data.rows.total} onClick={() => setPage(page + 1)}>صفحه بعد</button>
      </>}
    </>}
  </section>
}
