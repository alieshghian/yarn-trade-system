import { defineConfig } from 'vite'

export default defineConfig({
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: '../../wwwroot/laboratory-grid',
    emptyOutDir: true,
    manifest: 'module-manifest.json',
    minify: 'oxc',
    rolldownOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
    lib: {
      entry: {
        'pricing-grid': 'pricing-grid.tsx',
        'lookup-controls': 'lookup-controls.tsx',
        'standalone-date': 'standalone-date.tsx',
        'temporary-price-appearance': 'temporary-price-appearance.tsx'
      },
      formats: ['es'],
      fileName: (_format, name) => name + '.js',
      cssFileName: 'pricing-grid'
    }
  },
  esbuild: { jsx: 'automatic' }
})
