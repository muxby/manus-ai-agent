


import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { readFile } from 'node:fs/promises'
import { localPdfWorker } from './vite.pdf-worker'
import { legacyGeminiBrowserEnvGuard } from './vite.legacy-gemini-env'
import { DEV_OCR_ASSET_PATHS } from './src/components/screen/localOcrAsset'

// No global dev-server filesystem route. Only these three exact public,
// locked dependency files may be returned, without Vite transforming JS
// into modules or changing its pinned bytes. The packaged build still uses
// the normal static ?url assets and the same document-side SHA-256 checks.
function localOcrDevAssets(): Plugin {
  const assets = new Map<string, { file: string; mime: string }>([
    [DEV_OCR_ASSET_PATHS.worker, {
      file: 'node_modules/tesseract.js/dist/worker.min.js', mime: 'text/javascript',
    }],
    [DEV_OCR_ASSET_PATHS.core, {
      file: 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', mime: 'text/javascript',
    }],
    [DEV_OCR_ASSET_PATHS.english, {
      file: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', mime: 'application/octet-stream',
    }],
  ])
  return {
    name: 'manus-explicit-local-ocr-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const asset = assets.get(request.url ?? '')
        if (!asset) return next()
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.statusCode = 405
          response.setHeader('Allow', 'GET, HEAD')
          response.end()
          return
        }
        // Only the fixed path above is ever used; request paths, query
        // strings or any private files cannot affect the filesystem read.
        void readFile(path.resolve(__dirname, asset.file)).then(bytes => {
          response.statusCode = 200
          response.setHeader('Content-Type', asset.mime)
          response.setHeader('Content-Length', bytes.byteLength)
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('X-Content-Type-Options', 'nosniff')
          response.end(request.method === 'HEAD' ? undefined : bytes)
        }, () => {
          response.statusCode = 503
          response.end('The locked local OCR dependency is unavailable.')
        })
      })
    },
  }
}


export default defineConfig({
  plugins: [legacyGeminiBrowserEnvGuard(), localOcrDevAssets(), localPdfWorker(__dirname), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  build: {
    target: 'ESNext',
    outDir: 'dist',
    rollupOptions: {
      external: [
        'better-sqlite3',
        'keytar',
        '@lancedb/lancedb',
        'fs',
        'path',
        'crypto',
        'child_process',
        'os',
        'url',
        'tar',
        '@xenova/transformers',
      ],
    },
  },
  optimizeDeps: {
    // The delayed OCR worker imports this entry only after a user captures a frame.
    // Prebundle it in dev so first use does not trigger a full-page reload and
    // discard that frame. The browser still loads OCR assets only on request.
    include: ['tesseract.js/dist/tesseract.esm.min.js'],
    exclude: ['better-sqlite3', 'keytar', '@lancedb/lancedb', 'tar', '@xenova/transformers'],
  },
})
