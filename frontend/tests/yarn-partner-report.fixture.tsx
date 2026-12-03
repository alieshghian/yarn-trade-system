import { createRoot } from 'react-dom/client'
import { YarnPartnerReport } from '../src/forms/YarnPartnerReport'
import { installFormInteraction } from '../src/formInteraction'
import '../src/styles.css'
import '../src/components/base-form/formTheme.css'

if (!import.meta.env.DEV) throw Error('Development fixture only')
installFormInteraction()
const endpoint = '/api/yarn-purchase-phase1/partner/containers'
const container = { id: 'public-container', containerNumber: 'CNU 482193-4', billNumber: 'BILL-1' }
const visibleInvoice = 'PUR-PARTNER-FIXTURE'
const page = <Row,>(items: Row[]) => Response.json({ items, total: items.length, pageSize: 50 })
window.fetch = async input => {
  const url = new URL(input instanceof Request ? input.url : input, location.origin)
  if (url.pathname === endpoint) return page([container])
  if (url.pathname === endpoint + '/' + container.id) return page([{ id: 'line', invoiceNumber: visibleInvoice, originalDescription: '纱线', billNumber: container.billNumber }])
  if (url.pathname === '/api/reports/yarn-transactions') return Response.json({ rows: [{ id: 'movement', documentNumber: visibleInvoice, yarnName: '纱线' }] })
  if (url.pathname === endpoint + '/' + container.id + '/documents') return page([{ id: 'packing', originalFileName: 'packing-fixture.pdf', documentType: 'PackingList' }])
  if (url.pathname === endpoint + '/' + container.id + '/documents/packing') return new Response('%PDF-1.4\n%%EOF', { headers: { 'Content-Type': 'application/pdf' } })
  return new Response(null, { status: 404 })
}
createRoot(document.getElementById('root')!).render(<YarnPartnerReport operational />)
