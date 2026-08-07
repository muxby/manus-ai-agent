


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
    exclude: ['better-sqlite3', 'keytar', '@lancedb/lancedb', 'tar', '@xenova/transformers'],
  },
})
