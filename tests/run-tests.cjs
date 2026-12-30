// Quick checks, selected changes, full regression and explicit integration/desktop runs.
const { spawn } = require('node:child_process')
const { join, resolve, dirname, basename } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, openSync, writeSync, closeSync } = require('node:fs')
const { removeNow } = require('./support/temp-dir.cjs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = resolve(__dirname, '..'), mode = process.argv[2] || 'quick'
if (!['quick', 'all', 'integration', 'desktop', 'changed'].includes(mode)) throw Error('Use quick, all, integration, desktop or changed')
const args = process.argv.slice(3).filter(arg => arg !== '--')
const preview = mode === 'changed' && args[0] === '--plan'
const pushBase = mode === 'changed' && args[0]?.match(/^--pre-push=([0-9a-f]{40,64})$/)?.[1]
if ((mode === 'quick' && args.length) || (mode === 'changed' && (args.length > 1 || (args.length && !preview && !pushBase)))) {
  throw Error('Use test:changed -- --plan to preview checks. Suite/repeat options apply to integration checks.')
}
const { changes, mergeBase, git, fingerprint, reusable } = require('./support/changes.cjs')
const base = mode === 'changed' && (pushBase || mergeBase(root, 'HEAD') || git(root, 'rev-parse', 'HEAD'))
const plan = base ? changes(root, base) : null
const options = plan ? { suites: plan.suites, repeat: 1 } : mode === 'quick' ? { suites: [], repeat: 1 }
  : require('./support/suites.cjs').options(args, mode)
if (plan) {
  console.log(`Changed files: ${plan.files.length} (base ${base.slice(0, 8)})`)
  if (plan.version) console.log('Version check: package.json, README.md and release notes')
  if (plan.logic === 'all') console.log('Typecheck + all logic tests:', plan.full.join(', '))
  else {
    if (plan.typecheck) console.log('Typecheck: tsconfig.web.json')
    if (plan.logic.length) console.log(`Logic tests (${plan.logic.length}):`, plan.logic.join(', '))
  }
  for (const [suite, paths] of Object.entries(plan.reasons)) console.log(`  ${suite} ← ${paths.join(', ')}`)
  // No work means no report either. In particular, don't evict the last successful code check.
  if (!plan.version && !plan.typecheck && !plan.logic.length && !plan.suites.length) {
    console.log('No checks needed: ' + (plan.files.length ? 'documentation only' : 'no changes'))
    process.exit(0)
  }
  if (preview) process.exit(0)
}
// Keep the logs of a temporary checkout after the hook removes it.
const output = (pushBase && process.env.KALEIDO_PUSH_REPORT) || join(root, 'test-results/checks')
mkdirSync(output, { recursive: true })
const latest = join(output, 'latest.json')
const report = { mode, ...options, plan, startedAt: new Date().toISOString(), stages: [] }, start = performance.now()
const save = () => writeFileSync(latest, JSON.stringify(report, null, 2))
const key = plan && (plan.logic.length || plan.suites.length) ? fingerprint(root, plan) : null
if (pushBase && key) {
  let previous
  try { previous = JSON.parse(readFileSync(latest, 'utf8')) } catch { /* no usable report */ }
  if (reusable(previous, key)) {
    console.log(`PASS: reusing identical checks from ${previous.finishedAt}`)
    process.exit(0)
  }
}
// The scenario the integration process had reached, from its own report, for a timeout that cut it off.
const runningCase = () => {
  try {
    const current = JSON.parse(readFileSync(join(output, 'integration.json'), 'utf8')).cases?.findLast(item => item.ok === undefined)
    return current ? `, while running ${current.name}${options.repeat > 1 ? ` (${current.iteration}/${options.repeat})` : ''}` : ''
  } catch { return '' }
}
// With the children it started: the startup scenario's own Electron would otherwise outlive the one that timed out.
const stopTree = child => {
  if (process.platform !== 'win32' || !child.pid) { child.kill(); return }
  const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  killer.once('error', () => child.kill())
  killer.once('exit', code => { if (code !== 0) child.kill() })
}
const run = async (name, command, args, env = process.env, timeout = 120000) => {
  const before = performance.now(), log = join(output, `${name}.log`), file = openSync(log, 'w')
  const result = await new Promise(resolve => {
    const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let error, pending = ''
    const timer = setTimeout(() => { error = Error(`${name} timed out (${timeout / 1000}s)${name === 'integration' ? runningCase() : ''}`); stopTree(child) }, timeout)
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
      writeSync(file, chunk)
      if (name === 'integration') {
        pending += chunk.toString()
        const lines = pending.split('\n'); pending = lines.pop()
        for (const line of lines) if (/^(PASS:|capturePage retry)/.test(line)) console.log(line)
      }
    })
    child.once('error', cause => { error = cause })
    child.once('close', (status, signal) => { clearTimeout(timer); closeSync(file); resolve({ status, signal, error }) })
  })
  const text = readFileSync(log, 'utf8')
  const stage = { name, code: result.status, seconds: +((performance.now() - before) / 1000).toFixed(2), log, error: result.error?.message }
  report.stages.push(stage); save()
  if (result.error || result.status !== 0) {
    console.error(text.split('\n').slice(-70).join('\n'))
    throw Error(`${name} failed (${result.error?.message || result.status || result.signal}); log: ${log}`)
  }
  if (name !== 'integration') console.log(`PASS: ${name} ${stage.seconds}s${name === 'logic' ? `, ${text.match(/\d+ pass/)?.[0] || 'complete'}` : ''}`)
}
;(async () => { try {
  save()
  // macos-port publishes Mac releases even when signing or checking on another OS.
  if (plan?.version) await run('version', 'bun', ['run', 'release', 'version', '--mac'])
  const full = mode === 'quick' || mode === 'all' || plan?.logic === 'all'
  if (full) await run('typecheck', 'bun', ['run', 'typecheck'])
  else if (plan?.typecheck) await run('typecheck', 'bun', ['run', 'tsc', '--noEmit', '-p', 'tsconfig.web.json'])
  if (full || plan?.logic.length) {
    const tests = full ? [] : plan.logic.map(file => './' + file)
    await run('logic', 'bun', ['test', ...(tests.length === 1 ? [] : ['--parallel=4']), ...tests])
  }
  if (options.suites.length) {
    const { INTEGRATION_MODULES, integrationBudget } = require('./support/suites.cjs')
    await run('build', 'bun', [join(__dirname, 'build-integration.ts'), ...(options.suites.some(name => ['round', 'hls', 'nopicture', 'shifthls', 'shift-preview', 'shiftspeedhls', 'replayhls', 'replay-cost', 'wakehls', 'alignmenthls'].includes(name)) ? ['--mp4'] : []),
      'src/preload/index.ts', ...INTEGRATION_MODULES.map(name => `src/main/${name}.ts`)])
    const dir = resolve(mkdtempSync(join(tmpdir(), 'kaleido-check-')))
    assert.equal(dirname(dir), resolve(tmpdir())); assert(basename(dir).startsWith('kaleido-check-'))
    try {
      report.integrationReport = join(output, 'integration.json')
      writeFileSync(report.integrationReport, JSON.stringify({ ...options, cases: [] }, null, 2))
      await run('integration', process.env.KALEIDO_TEST_ELECTRON || require('electron'), ['--mute-audio', join(__dirname, 'integration.cjs')],
        { ...process.env, KALEIDO_TEST_DIR: dir, KALEIDO_TEST_OPTIONS: JSON.stringify(options), KALEIDO_TEST_REPORT: join(output, 'integration.json') },
        integrationBudget(options))
    } finally {
      // A report cut off mid-write or a profile Electron still holds must not replace the error of the run itself.
      try { report.integration = JSON.parse(readFileSync(join(output, 'integration.json'), 'utf8')) } catch { /* the stage error says why */ }
      removeNow(dir)
    }
    // Pictures in the page: their child windows, the overlay's picture, and the clean-up after a reload or a crash, in
    // visible windows (E6 of plan-video-in-dom; results in test-results/video-in-dom/e6).
    if (mode === 'desktop') await run('pictures', 'bun', [join(__dirname, 'research/video-in-dom.cjs'), 'e6'], process.env, 300000)
  }
  if (key && fingerprint(root, changes(root, base)) === key) report.key = key
  report.finishedAt = new Date().toISOString()
  report.ok = true
  console.log(`PASS: ${mode}, total ${((performance.now() - start) / 1000).toFixed(2)}s`)
} catch (error) {
  report.ok = false; report.error = error.stack; process.exitCode = 1; console.error(error.message)
} finally { report.seconds = +((performance.now() - start) / 1000).toFixed(2); save(); console.log(`Report: ${join(output, 'latest.json')}`) } })()
