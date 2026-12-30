import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { rendererIcons } from './scripts/renderer-icons.mjs'
import { hostRuntimePlatform, runtimeId } from './scripts/runtime-id.mjs'

export default defineConfig(({ command }) => {
  // Maps for the minified main and preload code, so a stack in a user's logs/main.log can be read against the source. Not
  // referenced from the code and not packaged (package.json `build.files`); `bun run package` keeps them in dist/. Off for
  // the internal build, whose check for the repository's name would find it in the maps' copy of the sources, and for
  // `electron-vite dev`, where nothing reads them.
  const sourcemap = command === 'build' && process.env.KALEIDO_INTERNAL !== '1' ? 'hidden' as const : false
  return {
    main: {
      build: {
        // `boot` is the package's entry (package.json `main`); it loads `index`, from here or from a downloaded code bundle.
        rollupOptions: { input: { boot: resolve('src/main/boot.ts'), index: resolve('src/main/index.ts'), 'archive-worker': resolve('src/main/archive-worker.ts'), 'risk-worker': resolve('src/main/risk-worker.ts'), 'recordings-worker': resolve('src/main/recordings-worker.ts') } },
        minify: true,
        sourcemap,
        // @laplace.live/ws is ESM-only; bundle it into the CJS main output instead of requiring it at runtime.
        externalizeDeps: { exclude: ['@laplace.live/ws', '@laplace.live/internal'] },
      },
      // What a code bundle cannot replace, as one id (scripts/runtime-id.mts): the id of the platform this machine makes
      // packages for. Only boot.ts reads it. And the version of this code, for version.ts.
      define: { __RUNTIME_ID__: JSON.stringify(runtimeId(resolve('.'), hostRuntimePlatform())), __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version),
        __INTERNAL_BUILD__: JSON.stringify(process.env.KALEIDO_INTERNAL === '1') },
      resolve: { alias: { '@shared': resolve('src/shared') } },
    },
    preload: {
      build: { minify: true, sourcemap },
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
  }
})
