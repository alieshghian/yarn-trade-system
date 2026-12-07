import { createRoot } from 'react-dom/client'
import { recoverRegisteredDesign } from '../src/components/base-form/formDesignServerReleases'
import { YarnPurchaseApprovedPage } from '../src/forms/YarnPurchaseApprovedPage'
import delivery from '../src/forms/yarn-purchase-phase1-delivery.json'
import '../src/styles.css'
import '../src/components/base-form/formTheme.css'
import '../src/forms/yarnPurchaseEntryWorkspace.css'

if (!import.meta.env.DEV) throw Error('Development fixture only')
const root = createRoot(document.querySelector('#root')!)
const params = new URLSearchParams(location.search)
void recoverRegisteredDesign(delivery.source.formId, { expected: delivery.source }).then(approved => {
  if (!approved) throw Error('Exact approved release is unavailable')
  root.render(<div data-registered-yarn-purchase-preview={delivery.source.releaseId} data-purchase-entry-workspace="true">
    <YarnPurchaseApprovedPage approved={approved} language="fa" userId="release-browser-test"
      initialInvoiceId={params.get('invoice') ?? undefined} preserveApprovedCanvas viewOnly={params.has('view')} />
  </div>)
}).catch(error => root.render(<p role="alert">{String(error)}</p>))
