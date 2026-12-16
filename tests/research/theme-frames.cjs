// node tests/research/theme-frames.cjs [target Hz]. Real renderer and View Transitions, offline room fixtures.
const { join, resolve } = require('node:path')
const { execFileSync } = require('node:child_process')
const root = resolve(__dirname, '../..')
const built = join(root, 'test-results/integration')
const hz = Number(process.argv[2] || 120)
if (!Number.isInteger(hz) || hz < 30 || hz > 360) throw Error('Expected a frame rate between 30 and 360')
if (!process.versions.electron) {
  const services = ['settings', 'preferences-files', 'risk-planner', 'risk-worker', 'auto-send', 'ledger', 'ledger-db',
    'bili/revenue', 'bili/revenue-api', 'payment-consent', 'sc-reservations', 'overlay', 'overlay-window', 'layered-window', 'startup']
  const options = { cwd: root, stdio: 'inherit' }
  execFileSync('bun', ['tests/build-integration.ts', 'src/preload/index.ts', ...services.map(name => `src/main/${name}.ts`)], options)
  execFileSync(require('electron'), [__filename, String(hz)], options)
  return
}

const { app, session } = require('electron')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-theme-')))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('mute-audio')
app.on('window-all-closed', () => {})
setTimeout(() => { console.error('Theme benchmark timed out'); app.exit(1) }, 120_000).unref()
const output = join(root, 'test-results/theme-frames')
const round = value => +value.toFixed(1)
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const at = fraction => round(sorted[Math.ceil(fraction * sorted.length) - 1])
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}
function frames(intervals) {
  if (!intervals.length) throw Error('No animation frames captured')
  const slow = intervals.slice().sort((a, b) => b - a).slice(0, Math.ceil(intervals.length / 100))
  const fps = times => round(1000 * times.length / times.reduce((sum, ms) => sum + ms, 0))
  return { ...stats(intervals), fps: fps(intervals), low1: fps(slow) }
}

// Runs in the page. Measure wall time at each callback, including the gap while Chromium suppresses rendering.
// Stop after the first two frames following finished so the cost of restoring hover transitions counts too.
async function toggle() {
  const now = () => performance.now()
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const previous = document.documentElement.dataset.theme
  localStorage.setItem('themePreference', previous === 'dark' ? 'dark' : 'system')
  let transition, ready, finished
  document.startViewTransition = update => {
    transition = Document.prototype.startViewTransition.call(document, update)
    transition.ready.then(() => { ready = now() })
    transition.finished.then(() => { finished = now() })
    return transition
  }
  await frame()
  const click = now(), ticks = [click]
  document.querySelector('.theme-toggle').click()
  await Promise.resolve()
  delete document.startViewTransition
  if (!transition) throw Error('Expected a theme reveal')
  const tick = async () => { await frame(); ticks.push(now()) }
  while (!finished) await tick()
  await tick()
  await tick()
  if (!ready || previous === document.documentElement.dataset.theme) throw Error('Reveal did not run')
  return { clickEpoch: performance.timeOrigin + click, ready: ready - click, finished: finished - click, ticks: ticks.map(t => t - click) }
}

async function measure({ ui, win, join: open, send, assertClean }) {
  const web = win.webContents
  web.setFrameRate(hz)
  win.setSize(2250, 1350)
  const rooms = [456, 457, 458, 459, 460]
  for (const room of rooms) await open(room)
  let sequence = 0
  const push = count => send('room:events', rooms.map(roomId => ({ roomId, events: Array.from({ length: count }, () => {
    const id = ++sequence
    return { id: 'msg-' + id, roomId, kind: 'danmaku', ts: Date.now(), uid: id + 1000, uname: '观众' + id, text: '测试弹幕' + id,
      guardLevel: 0, isAdmin: false, medal: { name: '粉丝牌', level: 12, anchorUid: 789, color: '#5199ee' } }
  }) })))
  push(5000)
  await ui.wait('document.querySelectorAll(".event-list [data-event-id]").length === 1000')
  await ui.settled()
  web.debugger.attach()
  await web.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  const point = await ui.evaluate(`(() => {
    const b = document.querySelector('.theme-toggle').getBoundingClientRect()
    return { x: Math.round(b.left + b.width / 2) - 17, y: Math.round(b.top + b.height / 2), width: 1, height: 1 }
  })()`)
  const timer = setInterval(() => push(3), 125)
  const samples = []
  try {
    for (let i = -4; i < 32; i++) {
      // Sample one pixel outside the icon until it changes. Paint delivery includes offscreen readback latency.
      const light = await ui.evaluate('document.documentElement.dataset.theme === "light"')
      let changed
      const paint = (_, dirty, image) => {
        if (changed) return
        const green = image.crop(point).toBitmap()[1]
        if (light ? green < 80 : green > 180) changed = performance.timeOrigin + performance.now()
      }
      web.on('paint', paint)
      let sample
      try { sample = await ui.evaluate(`(${toggle})()`) } finally { web.off('paint', paint) }
      if (!changed || changed <= sample.clickEpoch) throw Error('Missing colour change at the edge of the button')
      if (i >= 0) samples.push({ ...sample, firstColour: changed - sample.clickEpoch })
      await delay(50)
    }
    assertClean()
  } finally { clearInterval(timer); web.debugger.detach() }
  // Pool intervals, never bridge two separate clicks or average per-run percentiles.
  const intervals = ticks => ticks.slice(1).map((time, i) => time - ticks[i])
  const summary = { hz, switches: samples.length, readyMs: stats(samples.map(s => s.ready)), firstColourMs: stats(samples.map(s => s.firstColour)),
    firstGapMs: stats(samples.map(s => s.ticks[1])),
    cleanupGapMs: stats(samples.map(s => Math.max(...intervals(s.ticks.slice(-3))))),
    whole: frames(samples.flatMap(s => intervals(s.ticks))),
    reveal: frames(samples.flatMap(s => intervals(s.ticks.filter(t => t >= s.ready && t <= s.finished)))) }
  console.log(JSON.stringify(summary, null, 2))
  writeFileSync(join(output, `frames-${hz}.json`), JSON.stringify({ summary, samples }, null, 2))
}

app.whenReady().then(async () => {
  const server = await require('./renderer-server.cjs')(root, { outputDir: join(output, 'renderer') })
  const url = server.resolvedUrls.local[0], dir = join(profile, 'app')
  mkdirSync(dir)
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(url) }))
  try {
    const fixture = await require('../support/app.cjs')({ dir, built, url })
    try { await measure(fixture) } finally { await fixture.dispose() }
  } finally { await server.close() }
}).then(() => app.exit(0), error => { console.error(error, error.cause); app.exit(1) })
