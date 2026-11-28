export async function assertYarnPurchaseIsolated() {
  const response = await fetch('/health/yarn-phase1b', { cache: 'no-store' })
  if (!response.ok) throw new Error('Isolated API identity is unavailable.')
  const identity = await response.json()
  if (identity.server?.toUpperCase() !== 'DESKTOP-GPMG5JH'
      || identity.database !== 'YarnTrade_Phase1_20261127_173e8f'
      || identity.databaseGuid?.toLowerCase() !== 'b0640345-dafc-4a46-9d63-9b9a2e168285')
    throw new Error('Isolated database identity does not match.')
}
