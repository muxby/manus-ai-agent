


import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
