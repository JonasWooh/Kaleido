const { app, BaseWindow, BrowserWindow, session, protocol, webContents } = require('electron')
const { join } = require('node:path')
const { mkdirSync, writeFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const { devServer } = require('./support/ui.cjs')
const { limitFor } = require('./support/suites.cjs')
const root = join(__dirname, '..'), built = join(root, 'test-results/integration'), dir = process.env.KALEIDO_TEST_DIR
const { suites, repeat } = JSON.parse(process.env.KALEIDO_TEST_OPTIONS)
const report = { suites, repeat, cases: [] }, save = () => writeFileSync(process.env.KALEIDO_TEST_REPORT, JSON.stringify(report, null, 2))
app.setPath('userData', dir); app.setPath('sessionData', dir)
// KALEIDO_TEST_GPU=1 leaves the graphics card on, for the branches of the player suite that only run when 超分 and 补帧
// really do (the windows stay unshown either way). Off by default: the checks must not depend on the machine's card.
if (process.env.KALEIDO_TEST_GPU !== '1' && (process.platform !== 'darwin' || !suites.includes('desktop'))) app.disableHardwareAcceleration()
app.commandLine.appendSwitch('mute-audio'); app.on('window-all-closed', () => {})
process.env.NODE_ENV = 'development'
protocol.registerSchemesAsPrivileged([{ scheme: 'kaleido-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
if (!suites.includes('desktop')) for (const Window of [BaseWindow, BrowserWindow]) {
  for (const name of ['show', 'showInactive', 'focus', 'minimize', 'restore', 'setFullScreen']) Window.prototype[name] = () => { throw Error(`Desktop operation ${name} belongs in test:desktop`) }
}
let active, server, cleanup
const fail = error => {
  if (active) Object.assign(active, { ok: false, error: error.stack || String(error) })
  save(); console.error(error)
  try { cleanup?.() } finally { app.exit(1) }
}
process.on('uncaughtException', fail); process.on('unhandledRejection', fail)
async function startup(context) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--mute-audio', join(__dirname, 'main-entry-integration.cjs')], {
      env: { ...process.env, KALEIDO_TEST_DIR: context.dir, KALEIDO_SMOKE_URL: context.url }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = '', done = false
    const timer = setTimeout(() => { child.kill(); reject(Error('Main entry timed out\n' + output)) }, 35000)
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => { clearTimeout(timer); done = true; code === 0 && output.includes('PASS: actual main entry') ? resolve() : reject(Error(`Main entry exited ${code}\n${output}`)) })
    cleanup = () => { if (!done) child.kill() }
  })
}
async function run(name, context) {
  if (name === 'storage') { for (const test of ['archive', 'ledger', 'worker']) await require(`./${test}-integration.cjs`)(context); return }
  if (name === 'startup') return startup(context)
  // A keyframe every 4 s against 1 s segments, as Bilibili's (~4.2 s): three segments in four cannot start a picture.
  if (name === 'hls') return require('./player-integration.cjs')({ ...context, hlsFixture: true, fixture: { width: 320, height: 180, bitrate: 400000, gop: 100 },
    research: require('./integration/hls.cjs') })
  // Room 201's FLV holds sound alone and the same quality is there over HLS; room 202 has the sound-only FLV and nothing else.
  if (name === 'nopicture') return require('./player-integration.cjs')({ ...context, hlsFixture: true, roomIds: [201, 202], fixture: { width: 320, height: 180, bitrate: 400000, gop: 100 },
    soundOnlyFlv: id => id === 201 ? 'hls' : 'alone', research: require('./integration/nopicture.cjs') })
  if (name === 'wake' || name === 'wakehls') return require('./player-integration.cjs')({ ...context,
    hlsFixture: name === 'wakehls', roomIds: [201], research: require('./integration/wake.cjs') })
  if (['stall', 'retry', 'video-loss'].includes(name)) {
    const recovery = require('./integration/recovery.cjs')(name)
    return require('./player-integration.cjs')({ ...context, roomIds: [201], upstreamHook: recovery.hook, research: recovery.run })
  }
  // 回看: a room recorded with the real capture while its picture plays, looked back into from the picture's own bar.
  if (name === 'alignment' || name === 'alignmenthls') return require('./player-integration.cjs')({ ...context,
    hlsFixture: name === 'alignmenthls', roomIds: [201, 202, 203], research: require('./integration/alignment.cjs') })
  if (name === 'recordings') return require('./player-integration.cjs')({ ...context, roomIds: [201], research: require('./integration/recordings.cjs') })
  if (name === 'sleep') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202, 203], research: require('./integration/sleep.cjs') })
  if (name === 'weak-start') return require('./research/weak-start.cjs').run(context)
  if (name === 'archive-watch') {
    const watch = require('./research/archive-watch.cjs')
    return require('./player-integration.cjs')({ ...context, roomIds: Array.from({ length: watch.options.rooms }, (_, i) => 201 + i), research: watch.run })
  }
  if (name === 'motion') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202, 203, 204], research: require('./research/motion.cjs') })
  if (name === 'shift-preview') return require('./player-integration.cjs')({ ...context, roomIds: [201],
    fixture: { width: 1280, height: 720, bitrate: 2500000, gop: 75, seconds: 6 }, research: require('./research/shift-preview.cjs') })
  if (name === 'shiftspeed' || name === 'shiftspeedhls') return require('./player-integration.cjs')({ ...context,
    hlsFixture: name === 'shiftspeedhls', roomIds: [201], fixture: { width: 320, height: 180, bitrate: 400000, gop: 100 },
    research: require('./integration/shiftspeed.cjs').run })
  if (name === 'shift') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202], research: require('./integration/shift.cjs') })
  // 回到最新 from the recording's connection, on connections that each keep their own clock. Eight seconds of numbered
  // pictures: a frame's bytes come round again only after that, longer than any gap between two connections here.
  if (name === 'shiftlive') {
    const scenario = require('./integration/shiftlive.cjs')()
    return require('./player-integration.cjs')({ ...context, roomIds: [201], connectionClock: true,
      fixture: { width: 320, height: 180, bitrate: 400000, barcode: true, seconds: 8 }, upstreamHook: scenario.hook, research: scenario.run })
  }
  if (name === 'seek') return require('./player-integration.cjs')({ ...context, roomIds: [201], research: require('./integration/seek.cjs') })
  // 回看 of a room that only offers HLS: saved by the real capture, listed again and played by hls.js.
  if (name === 'replay-cost') return require('./player-integration.cjs')({ ...context, ...require('./research/replay-cost.cjs').scenario() })
  if (name === 'replay' || name === 'replayhls') return require('./player-integration.cjs')({ ...context,
    hlsFixture: name === 'replayhls', roomIds: [201, 202], fixture: { width: 480, height: 270, bitrate: 600000, gop: 50 },
    research: require('./integration/replay.cjs') })
  if (name === 'shifthls') return require('./player-integration.cjs')({ ...context, hlsFixture: true, roomIds: [201], fixture: { width: 320, height: 180, bitrate: 400000, gop: 100 },
    research: require('./integration/shifthls.cjs') })
  if (name === 'wall-quality') return require('./integration/wall-quality.cjs')(context)
  if (name === 'wall') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202, 203, 204, 205], research: require('./integration/wall.cjs') })
  // Only the test media elements switch between connected outputs.
  if (name === 'mac-audio') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202], research: require('./research/mac-audio.cjs') })
  // Pointer-over states of the controls drawn over a picture (the other surfaces are integration/hover.cjs).
  if (name === 'hoverplayer') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202], research: require('./integration/hover-player.cjs') })
  // The overlay's picture drawn by the main page, its controls by the overlay's own page.
  if (name === 'overlay') return require('./player-integration.cjs')({ ...context, roomIds: [201, 202], research: require('./integration/overlay.cjs') })
  if (['player', 'round', 'desktop'].includes(name)) return require('./player-integration.cjs')({ ...context, desktop: name === 'desktop', retiredSwitch: name === 'player', roundFixture: name === 'round',
    showWindow: name === 'desktop' && process.platform === 'darwin', focus: name === 'desktop' && process.platform === 'darwin',
    round: name === 'round', research: require(name === 'round' ? './research/player-round-local.cjs' : `./integration/${name}.cjs`) })
  const scenario = require(`./integration/${name}.cjs`)
  const fixture = await require('./support/app.cjs')(context, scenario.options)
  cleanup = fixture.dispose
  await scenario.run(fixture); fixture.assertClean()
}
app.whenReady().then(async () => {
  let code = 0
  try {
    if (process.platform === 'darwin' && suites.includes('desktop')) app.setActivationPolicy('regular')
    server = await devServer(root); const url = server.resolvedUrls.local[0]
    for (let iteration = 1; iteration <= repeat; iteration++) for (const name of suites) {
      const caseDir = join(dir, `${iteration}-${name}`); mkdirSync(caseDir)
      active = { name, iteration }; report.cases.push(active); save()
      // Each scenario's own limit (tests/support/suites.cjs); run-tests.cjs gives the whole process the sum of them.
      const limit = limitFor(name)
      const start = performance.now(), timeout = setTimeout(() => fail(Error(`${name} timed out (${limit / 1000}s)`)), limit)
      try {
        await session.defaultSession.clearStorageData({ storages: ['localstorage'] })
        session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(url) }))
        await run(name, { dir: caseDir, built, url })
      } catch (error) {
        active.ok = false; active.error = error.stack; save()
        active.windows = await Promise.all(webContents.getAllWebContents().filter(c => !c.isDestroyed()).map(async c => {
          let url
          try { url = c.getURL(); return { url, state: await c.executeJavaScript('({ready:document.readyState,active:document.activeElement?.outerHTML.slice(0,400),dialogs:[...document.querySelectorAll("[role=dialog],.startup-error,.error")].map(e=>e.textContent.slice(0,500))})') } }
          catch { return { url } }
        })); save(); throw error
      } finally {
        try {
          await cleanup?.(); cleanup = undefined
          for (const win of BaseWindow.getAllWindows()) win.destroy()
        } finally { clearTimeout(timeout) }
      }
      active.ok = true; active.seconds = +((performance.now() - start) / 1000).toFixed(2); save()
      console.log(`PASS: ${name}${repeat > 1 ? ` ${iteration}/${repeat}` : ''} ${active.seconds}s`)
    }
  } catch (error) { if (active) { active.ok = false; active.error ??= error.stack; save() }; console.error(error); code = 1 }
  finally { await server?.close(); app.exit(code) }
})
