import { createRoot } from 'react-dom/client'
import { tryDevelopmentSession } from '../src/api'
import type { RecoverableForm } from '../src/components/base-form/formDocumentRecovery'
import { installFormInteraction } from '../src/formInteraction'
import { YarnPurchaseApprovedPage } from '../src/forms/YarnPurchaseApprovedPage'
import '../src/styles.css'

async function start() {
  const identity = await fetch('/health/yarn-purchase-restore').then(response => response.json())
  if (identity.databaseGuid !== '477634b1-6254-44ce-9656-0a9ce6d36c86' || !await tryDevelopmentSession())
    throw new Error('The approved-form API fixture requires the isolated restore.')
  const approved = JSON.parse(sessionStorage.getItem('approvedTestDocument') ?? 'null') as RecoverableForm | null
  if (!approved) throw new Error('Load the verified approved JSON before this fixture.')
  const invoice = new URLSearchParams(location.search).get('invoice') ?? undefined
  installFormInteraction()
  createRoot(document.getElementById('root')!).render(<YarnPurchaseApprovedPage approved={approved} language="fa" userId="isolated-approved-purchase" initialInvoiceId={invoice}/>)
}
void start().catch(error => { document.getElementById('root')!.textContent = error.message })
