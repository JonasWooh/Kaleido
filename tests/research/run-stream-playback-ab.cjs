// Test-only compilation. No production build/package and no user profile access.
const { spawnSync } = require('node:child_process')
const { resolve, join } = require('node:path')
const { mkdirSync } = require('node:fs')
const root = resolve(__dirname, '../..'), output = join(root, 'test-results/adoption-validation')
mkdirSync(output, { recursive: true })
const build = spawnSync('bun', ['build', 'src/main/stream-proxy.ts', 'tests/research/stream-prefix.ts', '--target=node', '--format=cjs', '--outdir=' + join(output, 'built')], { cwd: root, stdio: 'inherit' })
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status ?? 1)
const result = spawnSync(require('./runtime-path.cjs')(), ['--mute-audio', join(__dirname, 'stream-playback-ab.cjs')], { cwd: root, stdio: 'inherit', env: { ...process.env, KALEIDO_RESEARCH_ROOT: output, KALEIDO_RESEARCH_NETWORK: process.argv.includes('--real') ? 'real' : 'local', KALEIDO_RESEARCH_PREFIX: process.argv.includes('--soft') ? 'soft' : 'hard' } })
if (result.error) throw result.error
process.exit(result.status ?? 1)
