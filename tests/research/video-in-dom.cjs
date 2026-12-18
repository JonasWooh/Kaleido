// Experiments E1–E9 of docs/plan-video-in-dom-2026-11-26.md (pictures in the page, option B).
//
//   bun tests/research/video-in-dom.cjs <experiment> [--file] [--mode=a|b] [--rounds=N] [--seconds=N] [--streams=N]
//
// macOS: `--unseen` (e3) runs in a window nobody can see or touch, for runs while the machine is in use.
// Experiments: e1 e2 e5 (local stream, automatic) · e3 e4 (real streams, need KALEIDO_PROBE_ROOMS; `--local` runs the
// same procedure on the local stream as a rehearsal, which does not count) · e6 e7 e8 e9 (the automatic part of each).
// A visible, GPU-enabled window in an isolated profile. Real rooms are only ever read (GET); nothing is sent.
// Results: test-results/video-in-dom/<experiment>/. Thresholds fixed beforehand: tests/research/video-in-dom/thresholds.json.
const { spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { join, resolve } = require('node:path')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { pathToFileURL } = require('node:url')
const root = resolve(__dirname, '../..')
const args = process.argv.slice(2), experiment = args.find(arg => /^e[1-9]$/.test(arg))
const flag = name => args.includes(`--${name}`), option = (name, fallback) => args.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
if (!experiment) throw new Error('Usage: bun tests/research/video-in-dom.cjs <e1…e9> [--file] [--mode=a|b] [--local]')
const REAL = ['e3', 'e4'].includes(experiment) && !flag('local')
const roomIds = (process.env.KALEIDO_PROBE_ROOMS ?? '').split(',').map(value => Number(value.trim())).filter(id => Number.isSafeInteger(id) && id > 0)
// E3 plays up to 6 rooms, E4 4. Every listed room is checked to be live before each run, so list no more than are used.
const NEEDED = experiment === 'e3' ? 6 : 4
if (REAL && new Set(roomIds).size < NEEDED) {
  console.error(`${experiment.toUpperCase()} 待验证：需要环境变量 KALEIDO_PROBE_ROOMS 提供至少 ${NEEDED} 个正在直播的房间号（只做 GET 只读拉流）。加 --local 可用本地流演练流程，演练结果不计入验收。`)
  process.exit(2)
}

if (!process.versions.electron) {
  const modules = ['player-view', 'player-dom', 'playback', 'stream-proxy', 'player-gates', 'popout', 'overlay', 'overlay-window', 'layered-window', 'bili/stream', 'bili/cookies', 'full-speed']
  const build = spawnSync('bun', ['tests/build-integration.ts', '--mp4', 'src/preload/index.ts', ...modules.map(name => `src/main/${name}.ts`)], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
  // A runtime an earlier study recorded may be gone; the repository's own Electron is the one the app ships with.
  const recorded = require('./runtime-path.cjs')(), runtime = typeof recorded === 'string' && require('node:fs').existsSync(recorded) ? recorded : require('electron')
  // Each run is a process and a profile of its own. E9: 恢复播放器 on, then off. E3 and E4 compare the modes on the same
  // machine and rooms in the order A-B-B-A (E3 for 4 and for 6 rooms); `--mode` runs a single one instead.
  const prefix = REAL || experiment === 'e7' ? '' : 'rehearsal-'
  const variants = experiment === 'e9' && !option('restore') ? [['--restore=on', '--name=result-restore-on'], ['--restore=off', '--name=result-restore-off']]
    // `--schedule=short` (E4): A and B once each with shorter background stretches (5 min minimized, 2 min hidden per way of
    // hearing), then B once more at the planned length for the riskier case, a muted source. About 55 minutes, not three hours.
    : experiment === 'e4' && !option('mode') && option('schedule') === 'short' ? [
      ['--mode=a', '--minimize=300', '--hide=120', `--name=${prefix}run-1-a`],
      ['--mode=b', '--minimize=300', '--hide=120', `--name=${prefix}run-2-b`],
      ['--mode=b', '--hearing=muted', '--minimize=900', '--hide=300', `--name=${prefix}run-3-b-long`],
    ]
    : ['e4', 'e7'].includes(experiment) && !option('mode') ? ['a', 'b', 'b', 'a'].map((mode, index) => [`--mode=${mode}`, `--name=${prefix}run-${index + 1}-${mode}`])
    : experiment === 'e3' && !option('mode') ? (option('streams') ? [Number(option('streams'))] : [4, 6]).flatMap((count, group) => ['a', 'b', 'b', 'a'].map((mode, index) => [`--mode=${mode}`, `--streams=${count}`, `--name=${prefix}run-${group * 4 + index + 1}-${mode}-${count}`]))
    : [[]]
  let status = 0
  const comparisonId = randomUUID()
  for (const [index, variant] of variants.entries()) {
    const result = spawnSync(runtime, ['--mute-audio', __filename, ...args.filter(arg => !variant.some(item => item.split('=')[0] === arg.split('=')[0])), ...variant], { cwd: root, stdio: 'inherit', windowsHide: true,
      env: { ...process.env, KALEIDO_VID_REUSE_BUILD: index || flag('reuse-build') ? '1' : '', KALEIDO_VID_COMPARISON: comparisonId } })
    if (result.error) throw result.error
    status = Math.max(status, result.status ?? 1)
  }
  if (['e3', 'e4', 'e7'].includes(experiment) && variants.length > 1) {
    const summary = require('./video-in-dom/summary.cjs')(experiment, join(root, 'test-results/video-in-dom', experiment), prefix, comparisonId, variants.length)
    console.log(`${experiment.toUpperCase()} ${prefix ? '（本地流演练，不计入验收）' : ''}${summary.verdict} → test-results/video-in-dom/${experiment}/${prefix}summary.json`)
  }
  process.exit(status)
} else {
  const { app, protocol, session, BaseWindow } = require('electron')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-video-in-dom-')))
  const output = join(root, 'test-results/video-in-dom', experiment)
  mkdirSync(output, { recursive: true })
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  app.on('window-all-closed', () => {})
  // The native occlusion switch is for Windows. macOS runs use a foreground window so video and rAF keep advancing.
  const behind = process.platform !== 'darwin' && !flag('on-top')
  if (behind) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  // E3's window is nearly the size of the screen and needs nobody to look at it: it is kept off the desktop, where it
  // covers nothing (`--on-desktop` shows it behind the other windows instead, as before 2026-12-01).
  const away = behind && experiment === 'e3' && !flag('on-desktop')
  // macOS moves a window back onto a display, so there is no place off the desktop there. `--unseen` draws the window
  // on the desktop where nobody can see or touch it: fully transparent, taking no click and no focus, above the other
  // windows so that macOS never counts it as covered. Its page reads as unfocused (`document.hasFocus()` is false).
  const unseen = process.platform === 'darwin' && flag('unseen')
  protocol.registerSchemesAsPrivileged([{ scheme: 'kaleido-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
  // The load comparisons (E3, E4) run the optimized build from file://, as the packaged app does; development React is
  // several times slower under chat traffic and would measure itself. `--dev` uses the dev server for them, `--file` the build for any experiment.
  const production = flag('file') || (['e3', 'e4'].includes(experiment) && !flag('dev'))
  const minutes = Number(option('timeout', { e3: 40, e4: 100 }[experiment] ?? 12))
  const timeout = setTimeout(() => { console.error(`${experiment} timed out after ${minutes} min`); app.exit(1) }, minutes * 60 * 1000)
  const probe = { name: 'player-probe', config: () => ({ define: { __PLAYER_PROBE__: 'true' } }) }
  // Electron would show a dialog and wait for a click; a failed experiment has to end and say why.
  process.on('uncaughtException', error => { console.error('Uncaught in the main process:', error); app.exit(1) })

  /** The page as the packaged app loads it: an optimized build opened from file://. */
  async function fileBuild() {
    const { build } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    const { rendererIcons } = await import('../../scripts/renderer-icons.mts')
    // `--build=<name>` keeps a build of its own (test-results/video-in-dom/renderer-<name>), so two versions of the page
    // can be compared in turns; `--reuse-build` then runs it again as it was built, whatever the sources are now.
    const outDir = join(root, 'test-results/video-in-dom', option('build') ? `renderer-${option('build')}` : 'renderer')
    // The runner's later runs of one comparison use the build its first run made.
    if (process.env.KALEIDO_VID_REUSE_BUILD === '1' && require('node:fs').existsSync(join(outDir, 'index.html'))) return { url: pathToFileURL(join(outDir, 'index.html')).href, close: async () => {} }
    await build({ configFile: false, root: join(root, 'src/renderer'), base: './', logLevel: 'warn', define: { __PLAYER_PROBE__: 'true' },
      resolve: { alias: { '@shared': join(root, 'src/shared'), '@icons': join(root, 'src/renderer/src/icons.ts') } },
      // `--row-limit=N` builds the page with N rows mounted per column instead of LIVE_RENDER_LIMIT, without touching the
      // sources (what mounting fewer rows would still gain, e.g. a virtual list; use a `--build` name of its own).
      plugins: [...(option('row-limit') ? [{ name: 'row-limit', enforce: 'pre', transform: (code, id) => id.replaceAll('\\', '/').endsWith('src/shared/messageMemory.ts') ? code.replace(/LIVE_RENDER_LIMIT = \d+/, `LIVE_RENDER_LIMIT = ${Number(option('row-limit'))}`) : null }] : []),
        react(), rendererIcons(join(root, 'src/renderer/src/icons.ts'), join(root, 'test-results/video-in-dom/icon-cache'))],
      // A traced run keeps function names readable; production React either way.
      build: { outDir, emptyOutDir: true, minify: !option('trace') } })
    return { url: pathToFileURL(join(outDir, 'index.html')).href, close: async () => {} }
  }

  app.whenReady().then(async () => {
    let server, code = 0
    // Without the foreground window (and muted) the app counts as background work to Windows, which may then run it on
    // efficiency cores at lower clocks: a run behind other windows got about 30 % fewer frames (2026-11-27). Every
    // process of the app opts out of that through a Bun helper (Node has no FFI); only these processes, while they live.
    // `--qos=none` leaves the processes to Windows (what the app did before 2026-12-01); `--qos=app` uses the app's own
    // way of opting out (src/main/full-speed.ts, one PowerShell run per new process) instead of the Bun helper.
    let qos, qosTick
    const qosMode = option('qos', 'helper')
    if (behind && process.platform === 'win32' && qosMode === 'app') {
      const speed = require(join(root, 'test-results/integration/main/full-speed.js')).createFullSpeed({ pids: () => app.getAppMetrics().map(metric => metric.pid), log: message => console.error(message) })
      speed.setEnabled(true)
      qosTick = setInterval(() => speed.refresh(), 1000).unref()
      qos = { stdin: { end() {} }, kill() {}, app: true }
    } else if (behind && process.platform === 'win32' && qosMode !== 'none') {
      // `windowsHide`: Electron has no console, so a console program started from it would open a window of its own.
      qos = require('node:child_process').spawn('bun', [join(__dirname, 'video-in-dom/high-qos.ts')], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
      qos.on('error', error => console.error('[high-qos] not available:', error.message))
      qos.stdin.on('error', () => { clearInterval(qosTick) })
      const send = () => {
        if (!qos.stdin.writable || qos.stdin.writableEnded) return
        qos.stdin.write(app.getAppMetrics().map(metric => metric.pid).join(',') + '\n')
      }
      send(); qosTick = setInterval(send, 1000).unref()
    }
    // A locked or sleeping screen stops all drawing, and someone using the machine can disturb the windows; both are noted.
    const { powerMonitor } = require('electron')
    const system = () => ({ at: new Date().toISOString(), idle: powerMonitor.getSystemIdleState(60), idleSeconds: powerMonitor.getSystemIdleTime() })
    const report = { experiment, comparisonId: process.env.KALEIDO_VID_COMPARISON, startedAt: new Date().toISOString(), args, electron: process.versions.electron, chrome: process.versions.chrome,
      loading: production ? 'file:// production build' : 'dev-server', placement: behind ? `${away ? 'off the desktop' : 'behind, drawn when covered'}${qos ? `, full-speed QoS${qos.app ? ' (the app\'s own)' : ''}` : ''}` : unseen ? 'on the desktop, transparent, no input or focus' : process.platform === 'darwin' ? 'foreground or on top' : 'on top',
      thresholds: require('./video-in-dom/thresholds.json'), system: { start: system() } }
    const save = () => writeFileSync(join(output, option('name', flag('file') ? 'result-file' : 'result') + '.json'), JSON.stringify(report, null, 2))
    try {
      if (production) server = await fileBuild()
      else { const dev = await require('../support/ui.cjs').devServer(root, probe); server = { url: dev.resolvedUrls.local[0], close: () => dev.close() } }
      const url = server.url
      report.gpu = (await app.getGPUInfo('basic')).gpuDevice?.map(device => ({ vendorId: device.vendorId, deviceId: device.deviceId, active: device.active }))
      // The page reaches nothing but itself; the main process fetches streams, and only with GET.
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(url) }))
      const scenario = require(`./video-in-dom/${experiment}.cjs`)
      // Real rooms: Bilibili's public play-info, read anonymously with GET; every room must be live before a run starts.
      let realSource
      if (REAL) {
        const stream = require(join(root, 'test-results/integration/main/bili/stream.js'))
        const request = async address => {
          const response = await fetch(address, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36', Referer: 'https://live.bilibili.com/' }, signal: AbortSignal.timeout(20000) })
          const body = await response.json()
          if (!response.ok || body.code !== 0) throw new Error(`Bilibili read failed (${response.status}, code ${body.code ?? 'unknown'}): ${body.message ?? body.msg ?? 'no message'}`)
          return body.data
        }
        report.preflight = []
        for (const roomId of roomIds) {
          const info = await stream.getPlayInfo(roomId, 10000, request)
          report.preflight.push({ roomId, liveStatus: info.liveStatus, selectedQn: info.qn, qualities: info.qualities.map(quality => quality.qn) })
          if (info.liveStatus !== 1) throw new Error(`房间 ${roomId} 当前未在直播，请更换 KALEIDO_PROBE_ROOMS 后重跑`)
        }
        realSource = (roomId, qn) => stream.getPlayInfo(roomId, qn, request)
      }
      await scenario({ root, output, profile, url, report, save, flag, option, roomIds, real: REAL, realSource, built: join(root, 'test-results/integration'),
        harness: options => require('../player-integration.cjs')({ built: join(root, 'test-results/integration'), dir: profile, url, desktop: true, showWindow: true, behind, away, unseen, ...options }) })
      report.completedAt = new Date().toISOString()
    } catch (error) {
      report.error = error.stack ?? String(error); code = 1
      console.error(error)
    } finally {
      report.system.end = system()
      save(); clearTimeout(timeout)
      console.log(`${experiment.toUpperCase()} ${report.error ? 'FAILED' : report.verdict ?? 'done'} → ${output}`)
      for (const win of BaseWindow.getAllWindows()) win.destroy()
      await server?.close()
      try { rmSync(profile, { recursive: true, force: true }) } catch { /* Electron may still hold its profile files. */ }
      clearInterval(qosTick)
      qos?.stdin.end(); qos?.kill()
      app.exit(code)
    }
  }).catch(error => { console.error(error); app.exit(1) })
}
