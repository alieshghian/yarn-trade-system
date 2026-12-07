// Keep the isolated fixture port available to browser tests. The regular local
// port exposes previews only when its launcher explicitly selects the restored API.
export const restoredPreview = import.meta.env.DEV &&
  (location.hostname === '127.1.0.1' || (location.hostname === '127.0.0.1' &&
    location.port === '5173' && import.meta.env.VITE_RESTORED_PREVIEW === '1')) &&
  (location.port === '5175' || (location.port === '5173' && import.meta.env.VITE_RESTORED_PREVIEW === '1'))
