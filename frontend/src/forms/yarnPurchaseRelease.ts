import { restoredPreview } from '../restoredPreview'
import { apiRequest } from '../api'
import { operationalAcceptanceBlockers, type OperationalAcceptanceEvidence } from '../components/base-form/operationalAcceptance'
import type { FormSchemaDraft } from '../components/base-form/formSchema'
import release from './yarn-purchase-phase1-delivery.json'

export async function yarnPurchaseAvailable(signal: AbortSignal): Promise<boolean> {
  const status = await apiRequest<{ enabled: boolean; restored: boolean; evidence?: OperationalAcceptanceEvidence }>(
    '/api/yarn-purchase-phase1/readiness', { signal })
  if (!status.enabled) return false
  if (status.restored) return location.hostname === '127.0.0.1' && restoredPreview
  return !operationalAcceptanceBlockers(release.schema as unknown as FormSchemaDraft,
    release.source.releaseId, release.source.digest, status.evidence).length
}
