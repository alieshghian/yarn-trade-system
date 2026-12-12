const fixture = location.port === '5175' && (
  location.hostname === '127.1.0.1' ||
  (location.hostname === '127.0.0.1' && import.meta.env.VITE_APPROVED_OPERATIONAL_FIXTURE === '1')
)
const localApp = location.port === '5173' && import.meta.env.VITE_RESTORED_PREVIEW === '1' &&
  (location.hostname === '127.0.0.1' || location.hostname === '127.1.0.1')

export const restoredPreview = import.meta.env.DEV && (fixture || localApp)
