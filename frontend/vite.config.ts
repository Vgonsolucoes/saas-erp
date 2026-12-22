import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// Serve the worker untransformed and keep the OCR model on the ERP origin.
function localOcr(): Plugin {
  const resolve = createRequire(import.meta.url).resolve
  const assets = [
    'tesseract.js/dist/worker.min.js',
    'tesseract.js-core/tesseract-core-lstm.wasm.js',
    '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  ].map(spec => ({ fileName: 'ocr/' + path.basename(spec), file: resolve(spec) }))
  return {
    name: 'local-ocr',
    configureServer(server) {
      for (const asset of assets) {
        server.middlewares.use('/' + asset.fileName, (_, res) => {
          res.setHeader('Content-Type', asset.fileName.endsWith('.js') ? 'application/javascript' : 'application/octet-stream')
          res.end(readFileSync(asset.file))
        })
      }
    },
    generateBundle() {
      for (const { file, fileName } of assets) this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
    },
  }
}

export default defineConfig({
  plugins: [react(), localOcr()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    port: 5001,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
})
