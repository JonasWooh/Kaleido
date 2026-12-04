// 超分 on this computer's graphics card: what each mode and strength does to a picture of a given size, what a frame
// costs, and whether the fallbacks work (a hitch, hitches in a row, a lost graphics device). The app's own enhancer
// (src/renderer/src/videoEnhancement.ts) runs on a drawn test picture in a window that is never shown; nothing is
// read from or sent to the network.
//   bun tests/research/enhancement-probe.cjs [--seconds=5]
// What it cannot say: whether a real stream looks better. The "edges" figure is how much fine detail the output has
// next to the input, not a judgement of quality.
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..'), out = join(root, 'test-results/enhancement')
if (!process.versions.electron) {
  const build = spawnSync('bun', ['build', 'src/renderer/src/videoEnhancement.ts', '--target=browser', '--format=esm', `--outdir=${out}`, '--entry-naming=enhance.js'], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('electron'), ['--mute-audio', '--autoplay-policy=no-user-gesture-required', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-enhance-')))
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const SECONDS = Number(process.argv.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 5)
  const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000;overflow:hidden"><div id="stage" style="position:relative"></div><script type="module">
import { enhanceVideo } from './enhance.js'
const wait = ms => new Promise(done => setTimeout(done, ms))
// A drawn picture in the manner of an animation frame: flat colours, dark outlines, text; drawn small and enlarged with
// smoothing so its edges are soft the way a compressed stream's are, with a little block noise on top. It moves slowly.
function source(width, height) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
  const small = document.createElement('canvas'); small.width = Math.round(width * 0.6); small.height = Math.round(height * 0.6)
  const pen = small.getContext('2d'), paint = canvas.getContext('2d')
  let tick = 0
  const draw = () => {
    tick++
    const w = small.width, h = small.height, shift = Math.sin(tick / 40) * w * 0.02
    pen.fillStyle = '#9fd0f0'; pen.fillRect(0, 0, w, h)
    pen.fillStyle = '#f6d9c4'; pen.beginPath(); pen.ellipse(w * 0.5 + shift, h * 0.45, w * 0.16, h * 0.3, 0, 0, 7); pen.fill()
    pen.lineWidth = Math.max(1.5, w / 400); pen.strokeStyle = '#20202a'; pen.stroke()
    pen.fillStyle = '#5a3c8a'; pen.beginPath(); pen.moveTo(w * 0.3 + shift, h * 0.3); pen.quadraticCurveTo(w * 0.5 + shift, h * 0.02, w * 0.7 + shift, h * 0.3); pen.lineTo(w * 0.66 + shift, h * 0.5); pen.lineTo(w * 0.34 + shift, h * 0.5); pen.closePath(); pen.fill(); pen.stroke()
    for (const x of [0.44, 0.56]) { pen.fillStyle = '#fff'; pen.beginPath(); pen.ellipse(w * x + shift, h * 0.44, w * 0.025, h * 0.05, 0, 0, 7); pen.fill(); pen.stroke(); pen.fillStyle = '#2a4fa0'; pen.beginPath(); pen.arc(w * x + shift, h * 0.45, w * 0.012, 0, 7); pen.fill() }
    pen.fillStyle = '#20202a'; pen.font = 'bold ' + Math.round(h * 0.07) + 'px sans-serif'; pen.fillText('超分测试 Kaleido 0123456789', w * 0.08, h * 0.9)
    for (let i = 0; i < 24; i++) { pen.beginPath(); pen.moveTo(w * 0.05, h * (0.05 + i * 0.012)); pen.lineTo(w * 0.25, h * (0.05 + i * 0.012) + (i % 3)); pen.stroke() }
    paint.imageSmoothingEnabled = true; paint.imageSmoothingQuality = 'low'
    paint.drawImage(small, 0, 0, width, height)
    for (let i = 0; i < 400; i++) { paint.fillStyle = 'rgba(' + (i * 37 % 255) + ',' + (i * 91 % 255) + ',' + (i * 53 % 255) + ',0.05)'; paint.fillRect((i * 7919 + tick * 13) % width & ~7, (i * 104729) % height & ~7, 8, 8) }
  }
  draw()
  const timer = setInterval(draw, 1000 / 60)
  return { stream: canvas.captureStream(60), stop: () => clearInterval(timer) }
}

window.runCase = async ({ width, height, viewWidth, viewHeight, mode, strength, seconds, hitches = 0, lose = false }) => {
  const stage = document.getElementById('stage'); stage.textContent = ''
  const video = document.createElement('video'), canvas = document.createElement('canvas')
  video.muted = true; video.playsInline = true
  video.style.cssText = 'position:absolute;left:0;top:0;width:' + viewWidth / devicePixelRatio + 'px;height:' + viewHeight / devicePixelRatio + 'px'
  canvas.style.cssText = video.style.cssText
  stage.append(video, canvas)
  const feed = source(width, height)
  video.srcObject = feed.stream; await Promise.race([video.play(), wait(3000)])
  for (let i = 0; i < 100 && !video.videoWidth; i++) await wait(50)
  // The graphics device the enhancer asks for, so the test can slow it down or take it away.
  const devices = [], request = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = async function (...args) { const device = await request.apply(this, args); devices.push(device)
    const done = device.queue.onSubmittedWorkDone.bind(device.queue); let left = devices.length === 1 ? hitches : 0, warm = 20
    device.queue.onSubmittedWorkDone = async () => { await done(); if (warm > 0) { warm--; return } if (left > 0) { left--; await wait(260) } }
    return device }
  const events = [], states = []
  let last, failed = false, preparing = 0
  const started = performance.now()
  const stop = enhanceVideo(video, canvas, mode, strength, {
    active: state => { last = state; states.push({ at: Math.round(performance.now() - started), label: state.label, ms: state.averageMs === undefined ? null : +state.averageMs.toFixed(2), steppedDown: state.steppedDown }); events.push('active') },
    preparing: () => { preparing++; events.push('preparing') }, failed: reason => { failed = reason || true; events.push('failed') } })
  for (let i = 0; i < 200 && !last && !failed; i++) await wait(50)
  const readyMs = Math.round(performance.now() - started)
  if (lose && devices[0]) { await wait(800); devices[0].destroy() }
  await wait(seconds * 1000)
  // The picture stands still for two captures of the window: the enhanced canvas, then the original under it.
  feed.stop(); await wait(400)
  window.original = () => { canvas.style.visibility = 'hidden' }
  if (last && !failed) { console.log('probe:hold'); await new Promise(done => { window.release = done }) }
  const result = { input: [video.videoWidth, video.videoHeight], shown: [viewWidth, viewHeight], mode, strength, ready: !!last && !failed, readyMs, failed, label: last?.label ?? null, detail: last?.detail ?? null,
    averageMs: last?.averageMs === undefined ? null : +last.averageMs.toFixed(2), steppedDown: !!last?.steppedDown, canvas: [canvas.width, canvas.height], preparing, devices: devices.length, states: states.slice(-6),
  }
  stop(); video.srcObject = null; GPUAdapter.prototype.requestDevice = request
  await wait(200)
  return result
}
window.ready = true
</script>`
  app.whenReady().then(async () => {
    const server = createServer((request, response) => {
      if (request.url === '/enhance.js') { response.setHeader('content-type', 'text/javascript'); response.end(readFileSync(join(out, 'enhance.js'))) }
      else if (request.url.startsWith('/chunk') || request.url.endsWith('.js')) { try { response.setHeader('content-type', 'text/javascript'); response.end(readFileSync(join(out, request.url.slice(1)))) } catch { response.statusCode = 404; response.end() } }
      else { response.setHeader('content-type', 'text/html'); response.end(page) }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    // Never shown: no window on the desktop, nothing takes the focus.
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true } })
    win.webContents.setFrameRate(60)
    const problems = []
    // How much fine detail a capture of the window has: the mean difference between neighbouring pixels.
    const detail = image => { const { width, height } = image.getSize(), data = image.toBitmap(); let sum = 0, bright = 0, count = 0
      for (let y = 0; y < height; y += 2) for (let x = 0; x < width - 1; x += 2) { const i = (y * width + x) * 4; sum += Math.abs(data[i + 1] - data[i + 5]); bright += data[i + 1]; count++ }
      return { detail: sum / count, bright: bright / count } }
    let captured
    win.webContents.on('console-message', (_event, level, message) => {
      if (String(message) === 'probe:hold') {
        void (async () => {
          try {
            const enhanced = detail(await win.webContents.capturePage())
            await win.webContents.executeJavaScript('window.original()', true)
            await new Promise(done => setTimeout(done, 150))
            const original = detail(await win.webContents.capturePage())
            captured = { notBlack: enhanced.bright > 8, detailRatio: original.detail > 0 ? +(enhanced.detail / original.detail).toFixed(2) : null }
          } catch (error) { captured = { captureError: String(error).slice(0, 120) } }
          await win.webContents.executeJavaScript('window.release()', true)
        })()
      } else if (level >= 2 && !/Security Warning|powerPreference/.test(String(message))) problems.push(String(message).slice(0, 300))
    })
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`)
    const run = options => { captured = undefined; return Promise.race([win.webContents.executeJavaScript(`window.runCase(${JSON.stringify({ seconds: SECONDS, ...options })})`, true),
      new Promise((_, reject) => setTimeout(() => reject(Error(`a case did not finish: ${JSON.stringify(options)}; page said: ${problems.slice(-3).join(' / ')}`)), (SECONDS + 40) * 1000))]).then(result => ({ ...result, ...captured })) }
    const gpu = await win.webContents.executeJavaScript(`(async () => { const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); return adapter ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, description: adapter.info.description, fallback: adapter.info.isFallbackAdapter, dpr: devicePixelRatio } : null })()`, true)
    const report = { at: new Date().toISOString(), seconds: SECONDS, gpu, cases: [], fallbacks: {}, problems }
    if (!gpu) { console.log(JSON.stringify(report, null, 2)); throw Error('no WebGPU adapter in this session') }
    const sizes = [
      { name: '1080p 原画，1080p 窗口', width: 1920, height: 1080, viewWidth: 1920, viewHeight: 1080 },
      { name: '720p，1440p 窗口', width: 1280, height: 720, viewWidth: 2560, viewHeight: 1440 },
      { name: '1080p，4K 窗口', width: 1920, height: 1080, viewWidth: 3840, viewHeight: 2160 },
      { name: '1440p，1440p 窗口', width: 2560, height: 1440, viewWidth: 2560, viewHeight: 1440 },
    ]
    for (const size of sizes) for (const [mode, strength] of [['clarity', 'medium'], ['anime', 'low'], ['anime', 'medium'], ['anime', 'high']]) {
      const result = await run({ ...size, mode, strength })
      report.cases.push({ name: size.name, ...result })
      console.log(`${size.name} | ${mode} ${strength} | ${result.ready ? `${result.label} | ${result.canvas.join('x')} | ${result.averageMs} ms | 细节 ×${result.detailRatio}${result.steppedDown ? ' | 已降档' : ''}` : 'FAILED'}`)
    }
    const base = { width: 1280, height: 720, viewWidth: 2560, viewHeight: 1440, mode: 'anime', strength: 'medium' }
    // Two frames that take 260 ms: late frames and nothing else. Six in a row: the next cheaper plan.
    report.fallbacks.twoHitches = await run({ ...base, hitches: 2 })
    report.fallbacks.sixHitches = await run({ ...base, hitches: 6 })
    // The graphics device goes away under it: set up again by itself.
    report.fallbacks.deviceLost = await run({ ...base, lose: true })
    for (const [name, value] of Object.entries(report.fallbacks)) console.log(`${name} | ready ${value.ready} | ${value.label} | 降档 ${value.steppedDown} | 设备 ${value.devices} | 准备 ${value.preparing} 次`)
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
    if (problems.length) console.log('page problems:', problems.slice(0, 5))
    server.close()
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
