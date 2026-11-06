import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const baseline = Bun.spawnSync(['git', 'show', 'f3bf20a:src/renderer/src/SuperChatBoard.tsx'])
if (baseline.exitCode !== 0) throw Error('Cannot read the pinned pre-optimization SC board')
const directory = resolve('test-results/adoption-validation/sc-baseline')
await mkdir(directory, { recursive: true }); await writeFile(resolve(directory, 'SuperChatBoard.tsx'), baseline.stdout)
const result = await Bun.build({ entrypoints: ['tests/research/sc-board-benchmark.tsx'], outdir: 'test-results/adoption-validation/sc-renderer',
  target: 'browser', format: 'esm', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' },
  plugins: [{ name: 'workspace-imports', setup(build) {
    build.onResolve({ filter: /^@icons$/ }, () => ({ path: resolve('src/renderer/src/icons.ts') }))
    build.onResolve({ filter: /^@shared\// }, args => ({ path: resolve('src/shared', args.path.slice(8) + '.ts') }))
    build.onResolve({ filter: /^\.\/(ChatItem|superChats|useFlip)$/ }, args => args.importer.startsWith(directory)
      ? { path: resolve('src/renderer/src', args.path.slice(2) + (args.path === './ChatItem' ? '.tsx' : '.ts')) } : undefined)
  } }],
})
for (const log of result.logs) console.log(log)
if (!result.success) process.exit(1)
