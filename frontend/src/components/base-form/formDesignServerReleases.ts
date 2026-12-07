import { apiRequest, sessionIdentity } from '../../api.ts'
import type { createFormDesignExport } from './formDesignExport.ts'
import { classifyRedesign, designDigest, type DesignHandoff, type DesignRelease } from './formDesignReleases.ts'

type ExportedDesign = ReturnType<typeof createFormDesignExport> & {
  integrationHandoff: { releaseId: string; permissionsConfirmedAt: string }
}
type BackupEntry = { id: string; formId: string; reason: string; createdAt: string }
type ServerRegistration = {
  artifact: 'yarn-trade.design-registration'
  version: 1
  state: 'registered' | 'withdrawn'
  formId: string
  releaseId: string
  handoff: DesignHandoff
}
type RegistrationBackup = Pick<BackupEntry, 'formId' | 'reason'> & { snapshot: ServerRegistration }

const backups = '/api/form-design-backups'
const reason = 'integration-registration'
export const designRegistrationTimeoutMs = 30_000
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)

async function listBackups(filter: string, formId?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ reason: filter })
  if (formId) query.set('formId', formId)
  const timeout = AbortSignal.timeout(designRegistrationTimeoutMs)
  const entries = await apiRequest<BackupEntry[]>(backups + '?' + query, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  // Older servers allow an unfiltered listing. Apply the same filter here.
  return entries.filter(entry => entry.reason === filter && (!formId || entry.formId === formId))
}

function checkRegistration(record: RegistrationBackup, formId: string) {
  const value = record.snapshot
  if (record.reason !== reason || record.formId !== formId || value?.formId !== formId ||
      value.artifact !== 'yarn-trade.design-registration' || value.version !== 1 ||
      !['registered', 'withdrawn'].includes(value.state) || !value.releaseId ||
      !validId(value.handoff?.backupId) || value.handoff.jsonAddress !== `${backups}/${value.handoff.backupId}?handoff=true` ||
      !/^[a-f0-9]{64}$/.test(value.handoff.digest) || !value.handoff.permissionsConfirmedAt) {
    throw new Error('Invalid server design registration')
  }
  return value
}

export async function readVerifiedDesignHandoff(formId: string, releaseId: string, handoff: DesignHandoff, signal?: AbortSignal) {
  if (!validId(handoff.backupId) || handoff.jsonAddress !== `${backups}/${handoff.backupId}?handoff=true`)
    throw new Error('Invalid design address')
  const design = await apiRequest<ExportedDesign>(handoff.jsonAddress, { signal })
  if (design?.artifact !== 'yarn-trade.single-form-design-export' ||
      design.form?.id !== formId || design.form.schema.id !== formId ||
      design.recoverySnapshot?.form?.id !== formId || design.designerDraft?.formId !== formId ||
      design.integrationHandoff?.releaseId !== releaseId ||
      design.integrationHandoff.permissionsConfirmedAt !== handoff.permissionsConfirmedAt ||
      design.diagnostics?.length !== 0 || await designDigest(design) !== handoff.digest) {
    throw new Error('Server design verification failed')
  }
  return design
}

async function lastRegistration(formId: string, signal?: AbortSignal) {
  const [entry] = await listBackups(reason, formId, signal)
  if (!entry) return
  const backup = await apiRequest<RegistrationBackup>(backups + '/' + entry.id, { signal })
  return { entry, registration: checkRegistration(backup, formId) }
}

export async function verifyCurrentServerDesign(formId: string, releaseId: string, handoff: DesignHandoff) {
  const [latest] = await listBackups('integration-handoff', formId)
  if (latest?.id !== handoff.backupId) throw new Error('A newer approved design exists on the server')
  const { registration } = await lastRegistration(formId) ?? {}
  if (registration?.state !== 'registered' || registration.releaseId !== releaseId ||
      registration.handoff.digest !== handoff.digest || registration.handoff.backupId !== handoff.backupId)
    throw new Error('The selected design is not the current server registration')
  return readVerifiedDesignHandoff(formId, releaseId, handoff)
}

export async function writeServerDesignRegistration(formId: string, releaseId: string, handoff: DesignHandoff, state: ServerRegistration['state'], signal = AbortSignal.timeout(designRegistrationTimeoutMs)) {
  if (state === 'registered') {
    const [latest] = await listBackups('integration-handoff', formId, signal)
    if (latest?.id !== handoff.backupId) throw new Error('The saved design is no longer the latest server version')
  } else {
    const current = await lastRegistration(formId, signal)
    if (!current) return false
    if (current.registration.state !== 'registered' || current.registration.releaseId !== releaseId ||
        current.registration.handoff.digest !== handoff.digest) throw new Error('The server registration changed')
  }
  const snapshot: ServerRegistration = { artifact: 'yarn-trade.design-registration', version: 1, state, formId, releaseId, handoff }
  const { id } = await apiRequest<{ id: string }>(backups, {
    method: 'POST', signal,
    body: JSON.stringify({ formId, reason, releaseId, digest: handoff.digest, snapshot }),
  })
  if (!validId(id)) throw new Error('Server registration ID is missing')
  const verified = checkRegistration(await apiRequest<RegistrationBackup>(backups + '/' + id, { signal }), formId)
  if (await designDigest(verified) !== await designDigest(snapshot)) throw new Error('Registration read-back mismatch')
  return true
}

export async function readRegisteredDesignRelease(formId: string, signal?: AbortSignal): Promise<DesignRelease | undefined> {
  const current = await lastRegistration(formId, signal)
  if (current?.registration.state !== 'registered') return
  const { releaseId, handoff } = current.registration
  const [latest] = await listBackups('integration-handoff', formId, signal)
  if (latest?.id !== handoff.backupId) return
  const { form } = await readVerifiedDesignHandoff(formId, releaseId, handoff, signal)
  return { id: releaseId, formId, createdAt: current.entry.createdAt, status: 'awaiting-integration',
    snapshot: form, change: classifyRedesign(form.schema), requirements: [], handoff }
}

export async function loadServerDesigns(signal?: AbortSignal) {
  const entries = await listBackups(reason, undefined, signal)
  const heads = new Map<string, BackupEntry>()
  for (const entry of entries) if (!heads.has(entry.formId)) heads.set(entry.formId, entry)
  const releases = await Promise.all([...heads.values()].map(async (entry): Promise<DesignRelease | undefined> => {
    try {
      const backup = await apiRequest<RegistrationBackup>(backups + '/' + entry.id, { signal })
      const { formId, releaseId, handoff, state } = checkRegistration(backup, entry.formId)
      if (state === 'withdrawn') return
      const design = await readVerifiedDesignHandoff(formId, releaseId, handoff, signal)
      return { id: releaseId, formId, createdAt: entry.createdAt, status: 'awaiting-integration',
        snapshot: design.form, change: classifyRedesign(design.form.schema), requirements: [], handoff }
    } catch {
      // Suppress the damaged head and any older browser entry for the same form.
      return
    }
  }))
  return { releases: releases.filter((item): item is DesignRelease => Boolean(item)), formIds: [...heads.keys()] }
}

let verifiedSnapshot:{session:object;key:string;value:Awaited<ReturnType<typeof readVerifiedDesignHandoff>>['recoverySnapshot']}|undefined

export async function recoverRegisteredDesign(formId: string, options?: {
  signal?: AbortSignal; expected?: { releaseId: string; digest: string }
}) {
  const [current, latestHandoffs] = await Promise.all([
    lastRegistration(formId, options?.signal),
    options?.expected ? listBackups('integration-handoff', formId, options.signal) : undefined,
  ])
  if (current?.registration.state !== 'registered') return
  const { releaseId, handoff } = current.registration
  if (options?.expected) {
    if (releaseId !== options.expected.releaseId || handoff.digest !== options.expected.digest)
      throw new Error('The server registration does not match the approved version.')
    if (latestHandoffs?.[0]?.id !== handoff.backupId) throw new Error('A newer approved design exists on the server.')
  }
  const key=JSON.stringify([formId,releaseId,handoff.backupId,handoff.digest,handoff.permissionsConfirmedAt])
  const session=sessionIdentity()
  if(verifiedSnapshot?.session===session && verifiedSnapshot.key===key)return structuredClone(verifiedSnapshot.value)
  const design = await readVerifiedDesignHandoff(formId, releaseId, handoff, options?.signal)
  if(session===sessionIdentity())verifiedSnapshot={session,key,value:structuredClone(design.recoverySnapshot)}
  return design.recoverySnapshot
}
