import { defineConfig } from 'vite'

export default defineConfig({
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: '../../wwwroot/laboratory-grid',
    emptyOutDir: true,
    minify: true,
    lib: {
      entry: 'pricing-grid.tsx',
      formats: ['es'],
      fileName: () => 'pricing-grid.js',
      cssFileName: 'pricing-grid'
    }
  },
  esbuild: { jsx: 'automatic' }
})
