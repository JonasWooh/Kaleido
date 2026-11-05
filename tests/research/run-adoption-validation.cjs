const { spawnSync } = require('node:child_process')
const { resolve } = require('node:path')
const root = resolve(__dirname, '../..')
const runtime = require('./runtime-path.cjs')()
function run(executable, args) {
  const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit', env: { ...process.env, LAPCHAT_RESEARCH_ELECTRON: runtime } })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(`${executable} exited with ${result.status}`)
}
run('bun', ['test', 'tests/stream-prefix-research.test.ts', 'tests/stream-readiness.test.ts', 'tests/stream.test.ts', 'tests/latency.test.ts', 'tests/danmaku-sender.test.ts', 'tests/emoticons.test.ts'])
run('bun', ['run', 'tests/research/local-adoption-checks.ts'])
run('bun', ['run', 'tests/research/build-list-benchmark.ts'])
run(runtime, ['--mute-audio', 'tests/research/list-benchmark.cjs'])
run(process.execPath, ['tests/research/run-stream-playback-ab.cjs'])
run(process.execPath, ['tests/research/run-stream-playback-ab.cjs', '--soft'])
if (process.argv.includes('--real')) run(process.execPath, ['tests/research/run-stream-playback-ab.cjs', '--real', '--soft'])
