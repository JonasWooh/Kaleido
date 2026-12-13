// One entry for quick checks, background integration, full checks and explicit desktop checks.
const { spawn } = require('node:child_process')
const { join, resolve, dirname, basename } = require('node:path')
const { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, openSync, writeSync, closeSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = resolve(__dirname, '..'), mode = process.argv[2] || 'quick'
if (!['quick', 'all', 'integration', 'desktop'].includes(mode)) throw Error('Use quick, all, integration or desktop')
if (mode === 'quick' && process.argv.length > 3) throw Error('Suite/repeat options apply to integration checks')
const options = mode === 'quick' ? { suites: [], repeat: 1 } : require('./support/suites.cjs').options(process.argv.slice(3), mode)
const output = join(root, 'test-results/checks'); mkdirSync(output, { recursive: true })
const report = { mode, ...options, startedAt: new Date().toISOString(), stages: [] }, start = performance.now()
const save = () => writeFileSync(join(output, 'latest.json'), JSON.stringify(report, null, 2))
const run = async (name, command, args, env = process.env, timeout = 120000) => {
  const before = performance.now(), log = join(output, `${name}.log`), file = openSync(log, 'w')
  const result = await new Promise(resolve => {
    const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let error, pending = ''
    const timer = setTimeout(() => { error = Error(`${name} timed out`); child.kill() }, timeout)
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
  if (mode === 'quick' || mode === 'all') {
    await run('typecheck', 'bun', ['run', 'typecheck'])
    await run('logic', 'bun', ['test'])
  }
  if (mode !== 'quick') {
    const modules = ['index', 'archive', 'archive-client', 'archive-worker', 'buffered-archive', 'settings', 'bili/cookies',
      'ledger', 'ledger-db', 'risk-planner', 'risk-worker', 'auto-send', 'sc-reservations', 'payment-consent', 'preferences-files', 'bili/revenue',
      'bili/revenue-api', 'overlay', 'overlay-window', 'layered-window', 'startup', 'player-view', 'player-dom', 'playback', 'stream-proxy', 'popout']
    await run('build', 'bun', [join(__dirname, 'build-integration.ts'), ...(options.suites.some(name => ['round', 'hls', 'nopicture'].includes(name)) ? ['--mp4'] : []),
      'src/preload/index.ts', ...modules.map(name => `src/main/${name}.ts`)])
    const dir = resolve(mkdtempSync(join(tmpdir(), 'kaleido-check-')))
    assert.equal(dirname(dir), resolve(tmpdir())); assert(basename(dir).startsWith('kaleido-check-'))
    try {
      report.integrationReport = join(output, 'integration.json')
      writeFileSync(report.integrationReport, JSON.stringify({ ...options, cases: [] }, null, 2))
      await run('integration', process.env.KALEIDO_TEST_ELECTRON || require('electron'), ['--mute-audio', join(__dirname, 'integration.cjs')],
        { ...process.env, KALEIDO_TEST_DIR: dir, KALEIDO_TEST_OPTIONS: JSON.stringify(options), KALEIDO_TEST_REPORT: join(output, 'integration.json') },
        (options.suites.length * 45000 + 30000 + (options.suites.includes('tour') ? 200000 : 0) + (options.suites.includes('player') ? 45000 : 0)) * options.repeat)
    } finally {
      report.integration = JSON.parse(readFileSync(join(output, 'integration.json'), 'utf8'))
      rmSync(dir, { recursive: true, force: true })
    }
    // Pictures in the page are the default (option B): its child windows, overlay picture, reload and crash clean-up and
    // the way back to the native views, in visible windows (E6 of plan-video-in-dom; results in test-results/video-in-dom/e6).
    if (mode === 'desktop') await run('pictures', 'bun', [join(__dirname, 'research/video-in-dom.cjs'), 'e6'], process.env, 300000)
  }
  report.ok = true
  console.log(`PASS: ${mode}, total ${((performance.now() - start) / 1000).toFixed(2)}s`)
} catch (error) {
  report.ok = false; report.error = error.stack; process.exitCode = 1; console.error(error.message)
} finally { report.seconds = +((performance.now() - start) / 1000).toFixed(2); save(); console.log(`Report: ${join(output, 'latest.json')}`) } })()
