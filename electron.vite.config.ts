import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { rendererIcons } from './scripts/renderer-icons.mjs'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: resolve('src/main/index.ts'), 'archive-worker': resolve('src/main/archive-worker.ts'), 'risk-worker': resolve('src/main/risk-worker.ts') } },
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
    cacheDir: resolve('node_modules/.vite-kaleido-dev'),
    // Include lazy CommonJS dependencies too; opening a panel must not restart the dev optimizer.
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@icons', 'qrcode', 'mpegts.js', 'hls.js/dist/hls.light.min.js', 'anime4k-webgpu'] },
    server: { warmup: { clientFiles: ['./src/main.tsx', './src/mount.tsx', './src/App.tsx'] } },
    // The stylesheets ship as written. The CSS minifier changed what two rules mean (it emptied `border-image: none`
    // and dropped `translate` beside `transform`), which only showed in packaged builds; the size saved is about 100 kB.
    build: { minify: true, cssMinify: false },
    // scripts/package-internal.mjs sets the variable; an ordinary build leaves the constant undefined.
    define: process.env.KALEIDO_INTERNAL === '1' ? { __INTERNAL_BUILD__: 'true' } : {},
    resolve: { alias: { '@shared': resolve('src/shared'), '@icons': resolve('src/renderer/src/icons.ts') } },
    plugins: [react(), rendererIcons(resolve('src/renderer/src/icons.ts'), resolve('node_modules/.vite-kaleido-dev'))],
  },
})
