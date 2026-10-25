import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: resolve('src/main/index.ts'), 'archive-worker': resolve('src/main/archive-worker.ts') } },
      minify: true,
      // @laplace.live/ws is ESM-only; bundle it into the CJS main output instead of requiring it at runtime.
      externalizeDeps: { exclude: ['@laplace.live/ws', '@laplace.live/internal'] },
    },
    resolve: { alias: { '@shared': resolve('src/shared') } },
  },
  preload: {
    build: { minify: true },
    resolve: { alias: { '@shared': resolve('src/shared') } },
  },
  renderer: {
    build: { minify: true },
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [react()],
  },
})
