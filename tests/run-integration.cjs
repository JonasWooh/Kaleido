// One test-only build and one Electron process. No production build or package.
const { spawnSync } = require('node:child_process')
const { join, resolve, dirname } = require('node:path')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..')
const desktop = process.argv.includes('--desktop')
if (process.argv.slice(2).some(arg => arg !== '--desktop')) throw Error('Use --desktop for native window checks')
function run(command, args) {
  // Explicit env: Bun's spawnSync does not inherit runtime process.env changes such as LAPLACE_TEST_DIR.
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: process.env })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(`${command} exited with ${result.status ?? result.signal}`)
}
const modules = ['archive', 'archive-client', 'archive-worker', 'buffered-archive', 'settings', 'bili/cookies',
  'ledger', 'ledger-db', 'risk-planner', 'risk-worker', 'auto-send', 'sc-reservations', 'preferences-files', 'bili/revenue',
  'bili/revenue-api', 'overlay', 'overlay-window', 'layered-window', 'startup', 'player-view', 'playback', 'stream-proxy', 'popout']
const start = performance.now()
run('bun', ['build', 'src/preload/index.ts', ...modules.map(name => `src/main/${name}.ts`),
  '--root=src', '--target=node', '--format=cjs', '--external=electron', '--outdir=test-results/integration'])
const dir = resolve(mkdtempSync(join(tmpdir(), 'laplace-integration-')))
assert.equal(dirname(dir), resolve(tmpdir()))
process.env.LAPLACE_TEST_DIR = dir
try { run(process.env.LAPCHAT_TEST_ELECTRON || require('electron'), ['--mute-audio', join(__dirname, 'integration.cjs'), ...(desktop ? ['--desktop'] : [])]) }
finally { rmSync(dir, { recursive: true, force: true }) } // Child exited; Chromium/SQLite handles are closed.
console.log(`PASS: ${desktop ? 'desktop' : 'background integration'} total ${((performance.now() - start) / 1000).toFixed(2)}s`)
