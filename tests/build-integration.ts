import { resolve } from 'node:path'

const result = await Bun.build({
  entrypoints: process.argv.slice(2).filter(arg => arg !== '--mp4'), root: 'src', target: 'node', format: 'cjs', external: ['electron'],
  outdir: 'test-results/integration',
  // Bun otherwise embeds the source directory. Match electron-vite's runtime directory for preload and workers.
  define: { __dirname: JSON.stringify(resolve('test-results/integration/main')) },
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
console.log(`Built ${result.outputs.length} integration files (test only).`)
if (process.argv.includes('--mp4')) {
  const mux = await Bun.build({ entrypoints: ['node_modules/mpegts.js/src/remux/mp4-generator.js'], target: 'node', format: 'cjs',
    outdir: 'test-results/integration', naming: 'mp4-generator.cjs' })
  if (!mux.success) throw new Error(mux.logs.join('\n'))
}
