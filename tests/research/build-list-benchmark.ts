import { resolve } from 'node:path'
const result = await Bun.build({ entrypoints: ['tests/research/list-benchmark.tsx'], outdir: 'test-results/adoption-validation/list-renderer',
  target: 'browser', format: 'esm', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' },
  plugins: [{ name: 'workspace-imports', setup(build) {
    build.onResolve({ filter: /^@icons$/ }, () => ({ path: resolve('src/renderer/src/icons.ts') }))
    build.onResolve({ filter: /^@shared\// }, args => ({ path: resolve('src/shared', args.path.slice(8) + '.ts') }))
  } }],
})
for (const log of result.logs) console.log(log)
if (!result.success) process.exit(1)
console.log(result.outputs.map(output => output.path).join('\n'))
