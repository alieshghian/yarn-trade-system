import { tmpdir } from 'node:os'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  cacheDir: join(tmpdir(), 'yarn-trade-phase1-173e8f-vite'),
  define: { 'import.meta.env.VITE_API_URL': '""' },
  server: {
    host: '127.0.0.1', port: 5175, strictPort: true,
    proxy: {
      '/health/yarn-phase1b': 'http://127.0.0.1:5224',
      '/api': {
        target: 'http://127.0.0.1:5224',
        configure(proxy) {
          proxy.on('proxyReq', (request, incoming) =>
            request.setHeader('X-YarnTrade-Development-Client', incoming.socket.remoteAddress ?? 'unknown'))
        },
      },
    },
  },
})
