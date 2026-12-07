import { restoredPreview } from '../restoredPreview'
import { createRoot } from 'react-dom/client'
import { YarnPurchasePhaseOnePreview } from './YarnPurchasePhaseOnePreview'
import { YarnPartnerReport } from './YarnPartnerReport'

if (import.meta.env.DEV && restoredPreview)
  createRoot(document.getElementById('root')!).render(new URLSearchParams(location.search).get('view') === 'partner'
    ? <YarnPartnerReport/> : <YarnPurchasePhaseOnePreview isolated/>)
