import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const archivePath = process.argv[2]
if (!archivePath) throw new Error('Supply the verified server handoff file.')
const archive = JSON.parse(readFileSync(archivePath, 'utf8').replace(/^\uFEFF/, ''))
const snapshot = archive.snapshot
const canonical = JSON.stringify(snapshot, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)
const digest = createHash('sha256').update(canonical).digest('hex')
const releaseId = '9631b776-5de9-4bb1-b050-5c048e95e550'
const formId = 'form.new.yarn-purchase-demo-20261115-9f36c2'
if (archive.releaseId !== releaseId || snapshot?.form?.id !== formId || snapshot?.diagnostics?.length !== 0
    || digest !== 'fae2e970954700552e40281a77abe1298ef2d71d7aff9d134468950d7f960b82') {
  throw new Error('Unexpected approved Laboratory artifact.')
}

const { schema } = snapshot.form
// Exclude stored sample invoices and preview settings tied to sample data.
for (const table of schema.tables ?? []) {
  const demo = table.settings?.demoEntries
  if (demo) {
    demo.rows = []
    delete demo.supplier
    delete demo.invoiceId
    delete demo.referenceRate
  }
}
const delivery = {
  artifact: 'yarn-trade.yarn-purchase-phase1-delivery',
  version: 1,
  source: { formId, releaseId, digest },
  intendedRoute: 'commerce',
  activation: 'pending',
  schema,
  designerDraft: snapshot.designerDraft,
  customization: snapshot.form.customization,
  structurePermissions: snapshot.form.structurePermissions
}
const target = new URL('../../frontend/src/forms/yarn-purchase-phase1-delivery.json', import.meta.url)
writeFileSync(target, JSON.stringify(delivery, null, 2) + '\n')
