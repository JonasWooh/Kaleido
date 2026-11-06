import { resolve } from 'node:path'

const result = await Bun.build({
  entrypoints: process.argv.slice(2), root: 'src', target: 'node', format: 'cjs', external: ['electron'],
  outdir: 'test-results/integration',
  // Bun otherwise embeds the source directory. Match electron-vite's runtime directory for preload and workers.
  define: { __dirname: JSON.stringify(resolve('test-results/integration/main')) },
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
console.log(`Built ${result.outputs.length} integration files (test only).`)
