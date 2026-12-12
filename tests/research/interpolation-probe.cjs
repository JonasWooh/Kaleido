// 补帧 on this computer's graphics card: does the picture between two frames follow what moved, how many pictures a
// second come out, and what a pair of frames costs. The app's own code (src/renderer/src/frameInterpolation.ts) runs on
// a drawn test picture in a window that is never shown; nothing is read from or sent to the network.
//   bun tests/research/interpolation-probe.cjs [--seconds=5]
// A marked block moves a known number of pixels per frame. In the picture in between it should sit halfway (0.5) and be
// as large as in a real frame (1.0). A plain mix of both frames would show no block of full colour at all (0), and
// "show the earlier frame" puts it at 0 of the way.
// What it cannot say: how a real stream looks. Hair, subtitles, effects and camera cuts are not in this picture.
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..'), out = join(root, 'test-results/interpolation')
if (!process.versions.electron) {
  const build = spawnSync('bun', ['build', 'src/renderer/src/frameInterpolation.ts', '--target=browser', '--format=esm', `--outdir=${out}`, '--entry-naming=interpolate.js'], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('electron'), ['--mute-audio', '--autoplay-policy=no-user-gesture-required', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-interpolate-')))
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const SECONDS = Number(process.argv.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 5)
  const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000;overflow:hidden"><div id="stage" style="position:relative"></div><script type="module">
import { interpolateVideo } from './interpolate.js'
const wait = ms => new Promise(done => setTimeout(done, ms))
const BLOCK = 120
// A still, finely patterned background and a block of its own colour and pattern that moves "speed" pixels a frame.
// With "pan" the background moves along with it, as when the camera turns.
function source(width, height, fps, speed, pan, every) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
  const paint = canvas.getContext('2d')
  const ground = document.createElement('canvas'); ground.width = width * 2; ground.height = height
  const pen = ground.getContext('2d'); let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let y = 0; y < height; y += 12) for (let x = 0; x < width * 2; x += 12) { const v = 60 + Math.floor(random() * 30); pen.fillStyle = 'rgb(' + v + ',' + (130 + Math.floor(random() * 90)) + ',' + v + ')'; pen.fillRect(x, y, 12, 12) }
  const block = document.createElement('canvas'); block.width = block.height = BLOCK
  const dot = block.getContext('2d'); dot.fillStyle = 'rgb(255,0,255)'; dot.fillRect(0, 0, BLOCK, BLOCK)
  for (let y = 0; y < BLOCK; y += 10) for (let x = 0; x < BLOCK; x += 10) if (random() < 0.5) { dot.fillStyle = 'rgb(255,' + (30 + Math.floor(random() * 50)) + ',255)'; dot.fillRect(x, y, 10, 10) }
  const span = width - BLOCK - 40, row = Math.round(height * 0.4)
  let n = 0, ticks = 0, running = true
  const track = () => canvas.captureStream(0)
  const stream = track(), video = stream.getVideoTracks()[0]
  const draw = () => {
    const travelled = n * speed, x = 20 + (span > 0 ? travelled % span : 0)
    paint.drawImage(ground, pan ? -(travelled % width) : 0, 0)
    paint.drawImage(block, pan ? Math.round(width * 0.4) : x, row)
    n++; video.requestFrame()
  }
  const loop = () => { if (!running) return; requestAnimationFrame(loop); if (ticks++ % every === 0) draw() }
  draw(); requestAnimationFrame(loop)
  return { stream, row, stop: () => { running = false } }
}

window.runCase = async ({ width, height, fps, speed, pan = false, every, seconds, shot = false }) => {
  const stage = document.getElementById('stage'); stage.textContent = ''
  const video = document.createElement('video'), canvas = document.createElement('canvas')
  video.muted = true; video.playsInline = true
  video.style.cssText = 'position:absolute;left:0;top:0;width:640px;height:360px'; canvas.style.cssText = video.style.cssText
  stage.append(video, canvas)
  const feed = source(width, height, fps, speed, pan, every)
  video.srcObject = feed.stream; await Promise.race([video.play(), wait(3000)])
  for (let i = 0; i < 100 && !video.videoWidth; i++) await wait(50)
  // One row of the picture through the block, read back in the task that put the picture on the canvas.
  const strip = document.createElement('canvas'); strip.width = width; strip.height = 1
  const read = strip.getContext('2d', { willReadFrequently: true })
  const crop = document.createElement('canvas'); crop.width = 480; crop.height = 240
  const seen = [], shots = {}
  let last, failed = false, measuring = false
  const started = performance.now()
  const stop = interpolateVideo(video, canvas, {
    active: state => { last = state }, preparing: () => {}, failed: reason => { failed = reason || true },
    presented: kind => {
      if (!measuring) return
      read.drawImage(canvas, 0, feed.row + BLOCK / 2, width, 1, 0, 0, width, 1)
      const data = read.getImageData(0, 0, width, 1).data; let count = 0, sum = 0, lit = 0
      for (let x = 0; x < width; x++) { const i = x * 4; lit += data[i + 1]; if (data[i] > 200 && data[i + 1] < 100 && data[i + 2] > 200) { count++; sum += x } }
      seen.push({ kind, at: performance.now(), x: count ? sum / count : null, count, lit: lit / width })
      if (shot && !shots[kind] && count && seen.length > 20) { const x = Math.max(0, Math.min(width - 480, Math.round(sum / count) - 240)); crop.getContext('2d').drawImage(canvas, x, feed.row - 60, 480, 240, 0, 0, 480, 240); shots[kind] = crop.toDataURL('image/png') }
    } })
  for (let i = 0; i < 240 && !last && !failed; i++) await wait(50)
  const readyMs = Math.round(performance.now() - started)
  await wait(2500); measuring = true; const from = performance.now()
  await wait(seconds * 1000); measuring = false
  const took = (performance.now() - from) / 1000
  // Every picture in between, next to the real frames shown before and after it.
  const ratios = [], sizes = []; let lost = 0, wrapped = 0
  for (let i = 1; i < seen.length - 1; i++) {
    if (seen[i].kind !== 'between' || seen[i - 1].kind !== 'frame' || seen[i + 1].kind !== 'frame') continue
    const a = seen[i - 1], b = seen[i + 1], m = seen[i]
    if (a.x === null || b.x === null) continue
    if (pan) { sizes.push(m.count / ((a.count + b.count) / 2)); continue }
    if (Math.abs(b.x - a.x - speed) > 2) { wrapped++; continue }
    if (m.x === null) { lost++; ratios.push(null); sizes.push(0); continue }
    ratios.push((m.x - a.x) / (b.x - a.x)); sizes.push(m.count / ((a.count + b.count) / 2))
  }
  const real = ratios.filter(v => v !== null).sort((a, b) => a - b), middle = list => list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : null
  const result = { input: [video.videoWidth, video.videoHeight], fps, speed, pan, ready: !!last && !failed, readyMs, failed, detail: last?.detail ?? null,
    averageMs: last?.averageMs === undefined ? null : +last.averageMs.toFixed(2), sourceFps: last?.sourceFps ? +last.sourceFps.toFixed(1) : null, outputFps: last?.outputFps ? +last.outputFps.toFixed(1) : null,
    presented: +(seen.length / took).toFixed(1), betweens: +(seen.filter(s => s.kind === 'between').length / took).toFixed(1), notBlack: seen.length ? seen.reduce((s, e) => s + e.lit, 0) / seen.length > 20 : false,
    pairs: ratios.length, lost, wrapped, where: real.length ? +middle(real).toFixed(3) : null, whereLow: real.length ? +real[Math.floor(real.length * 0.1)].toFixed(3) : null, whereHigh: real.length ? +real[Math.floor(real.length * 0.9)].toFixed(3) : null,
    size: sizes.length ? +middle(sizes).toFixed(3) : null, sizeLow: sizes.length ? +[...sizes].sort((a, b) => a - b)[Math.floor(sizes.length * 0.1)].toFixed(3) : null, shots }
  stop(); feed.stop(); video.srcObject = null
  await wait(200)
  return result
}
// A picture more like a stream: soft edges (drawn small, enlarged), gradients, flat areas, grain that changes every
// frame, a background that drifts, a figure that sways, a thin line that swings fast, and a subtitle and a box that
// stand still on top of it all.
function scene(width, height, every) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
  const paint = canvas.getContext('2d')
  const small = document.createElement('canvas'); small.width = Math.round(width * 0.6); small.height = Math.round(height * 0.6)
  const pen = small.getContext('2d')
  const grain = document.createElement('canvas'); grain.width = grain.height = 512
  { const g = grain.getContext('2d'), image = g.createImageData(512, 512); let seed = 11
    for (let i = 0; i < image.data.length; i += 4) { seed = (seed * 16807) % 2147483647; const v = seed % 256; image.data[i] = image.data[i + 1] = image.data[i + 2] = v; image.data[i + 3] = 22 }
    g.putImageData(image, 0, 0) }
  let n = 0, ticks = 0, running = true
  const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0]
  const draw = () => {
    const w = small.width, h = small.height, drift = (n * 1.2) % w, sway = Math.sin(n / 25) * w * 0.08, bob = Math.sin(n / 9) * h * 0.01
    const sky = pen.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#31466e'); sky.addColorStop(1, '#c58f7a'); pen.fillStyle = sky; pen.fillRect(0, 0, w, h)
    for (let i = 0; i < 9; i++) for (const wrap of [0, w]) { pen.fillStyle = ['#e9d28a', '#7fb3a6', '#b5647c'][i % 3]; pen.globalAlpha = 0.55; pen.beginPath(); pen.arc((i * 0.137 * w + w * 0.05) % w - drift + wrap, h * (0.15 + (i * 0.29) % 0.7), w * (0.03 + (i % 4) * 0.012), 0, 7); pen.fill() }
    pen.globalAlpha = 1
    for (let i = 0; i < 14; i++) for (const wrap of [0, w]) { pen.fillStyle = '#22283a'; pen.fillRect((i * 0.071 * w) % w - drift + wrap, h * 0.72, w * 0.012, h * 0.28) }
    const cx = w * 0.5 + sway, cy = h * 0.45 + bob
    pen.lineWidth = Math.max(1.5, w / 400); pen.strokeStyle = '#20202a'
    pen.fillStyle = '#5a3c8a'; pen.beginPath(); pen.moveTo(cx - w * 0.2, cy - h * 0.15); pen.quadraticCurveTo(cx, cy - h * 0.43, cx + w * 0.2, cy - h * 0.15); pen.lineTo(cx + w * 0.16, cy + h * 0.25); pen.lineTo(cx - w * 0.16, cy + h * 0.25); pen.closePath(); pen.fill(); pen.stroke()
    pen.fillStyle = '#f6d9c4'; pen.beginPath(); pen.ellipse(cx, cy, w * 0.11, h * 0.2, 0, 0, 7); pen.fill(); pen.stroke()
    for (const x of [-0.045, 0.045]) { pen.fillStyle = '#fff'; pen.beginPath(); pen.ellipse(cx + w * x, cy - h * 0.01, w * 0.02, h * 0.04, 0, 0, 7); pen.fill(); pen.stroke(); pen.fillStyle = '#2a4fa0'; pen.beginPath(); pen.arc(cx + w * x, cy, w * 0.01, 0, 7); pen.fill() }
    const swing = Math.sin(n / 4) * 0.9; pen.lineWidth = w / 160; pen.strokeStyle = '#f6d9c4'; pen.beginPath(); pen.moveTo(cx + w * 0.14, cy + h * 0.2); pen.lineTo(cx + w * 0.14 + Math.sin(swing) * w * 0.14, cy + h * 0.2 - Math.cos(swing) * w * 0.14); pen.stroke()
    paint.imageSmoothingEnabled = true; paint.drawImage(small, 0, 0, width, height)
    paint.fillStyle = 'rgba(20,20,30,0.55)'; paint.fillRect(width * 0.02, height * 0.03, width * 0.2, height * 0.09)
    paint.font = 'bold ' + Math.round(height * 0.035) + 'px sans-serif'; paint.fillStyle = '#fff'; paint.fillText('排行 12345', width * 0.03, height * 0.09)
    paint.font = 'bold ' + Math.round(height * 0.055) + 'px sans-serif'; paint.lineWidth = Math.max(2, height / 270); paint.strokeStyle = '#101018'
    paint.strokeText('这是一行不动的字幕 Subtitle 0123', width * 0.22, height * 0.93); paint.fillText('这是一行不动的字幕 Subtitle 0123', width * 0.22, height * 0.93)
    paint.fillStyle = paint.createPattern(grain, 'repeat'); const ox = (n * 193) % 512, oy = (n * 71) % 512
    paint.save(); paint.translate(-ox, -oy); paint.fillRect(ox, oy, width, height); paint.restore()
    n++; track.requestFrame()
  }
  const loop = () => { if (!running) return; requestAnimationFrame(loop); if (ticks++ % every === 0) draw() }
  draw(); requestAnimationFrame(loop)
  return { stream, stop: () => { running = false } }
}
// Flicker, in numbers. Three pictures in a row, a real frame A, the picture in between M, the real frame B:
// "path" = (|M-A| + |B-M|) / |B-A| over the whole picture at a small size. 1 when M lies on the way from A to B;
// more when it goes somewhere else and comes back, which is what the eye sees as flicker.
// "sharp" = fine detail of M next to that of A and B at full size. Below 1, every other picture is softer.
window.runScene = async ({ width, height, every, seconds, enhance, viewWidth = 640, viewHeight = 360, light = false }) => {
  const stage = document.getElementById('stage'); stage.textContent = ''
  const video = document.createElement('video'), canvas = document.createElement('canvas')
  video.muted = true; video.playsInline = true
  video.style.cssText = 'position:absolute;left:0;top:0;width:' + viewWidth / devicePixelRatio + 'px;height:' + viewHeight / devicePixelRatio + 'px'; canvas.style.cssText = video.style.cssText
  stage.append(video, canvas)
  const feed = scene(width, height, every)
  video.srcObject = feed.stream; await Promise.race([video.play(), wait(3000)])
  for (let i = 0; i < 100 && !video.videoWidth; i++) await wait(50)
  const LW = 480, LH = 270, areas = { 人物: [0.36, 0.2], 字幕: [0.3, 0.78], 背景: [0.72, 0.3] }
  const low = document.createElement('canvas'); low.width = LW; low.height = LH; const lowPen = low.getContext('2d', { willReadFrequently: true })
  const part = document.createElement('canvas'); part.width = 256; part.height = 256; const partPen = part.getContext('2d', { willReadFrequently: true })
  const keep = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; return c })
  const recent = [], paths = [], sharps = {}, pathsBy = {}, shots = {}; let last, failed = false, measuring = false, triples = 0, preparing = 0, steppedAt = 0
  for (const name of Object.keys(areas)) { sharps[name] = []; pathsBy[name] = [] }
  const distance = (a, b, x0 = 0, y0 = 0, x1 = LW, y1 = LH) => { let s = 0, c = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * LW + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); c++ } return s / c / 3 }
  const stop = interpolateVideo(video, canvas, {
    active: state => { last = state; if (state.enhancement?.steppedDown && !steppedAt) steppedAt = preparing }, preparing: () => { preparing++ }, failed: reason => { failed = reason || true },
    presented: kind => {
      // "light": nothing is read back, so the page is as free as it is in the app; only the rates and the cost are told.
      if (!measuring || light) return
      lowPen.drawImage(canvas, 0, 0, LW, LH)
      const entry = { kind, low: lowPen.getImageData(0, 0, LW, LH).data, detail: {} }
      const zoom = canvas.width / width
      for (const [name, [x, y]] of Object.entries(areas)) { partPen.drawImage(canvas, Math.round(width * x * zoom), Math.round(height * y * zoom), 256 * zoom, 256 * zoom, 0, 0, 256, 256); const d = partPen.getImageData(0, 0, 256, 256).data; let s = 0
        for (let i = 0; i < d.length - 4; i += 4) s += Math.abs(d[i + 1] - d[i + 5]); entry.detail[name] = s / (d.length / 4) }
      const slot = keep[recent.length ? (recent[recent.length - 1].slot + 1) % 3 : 0]; entry.slot = keep.indexOf(slot)
      slot.getContext('2d').drawImage(canvas, Math.round(width * 0.3 * zoom), Math.round(height * 0.25 * zoom), 640 * zoom, 360 * zoom, 0, 0, 640, 360)
      recent.push(entry); if (recent.length > 3) recent.shift()
      if (recent.length < 3 || recent[0].kind !== 'frame' || recent[1].kind !== 'between' || recent[2].kind !== 'frame') return
      const [a, m, b] = recent, whole = distance(b.low, a.low)
      if (whole > 0.05) paths.push((distance(m.low, a.low) + distance(b.low, m.low)) / whole)
      for (const [name, [x, y]] of Object.entries(areas)) { sharps[name].push(m.detail[name] / ((a.detail[name] + b.detail[name]) / 2))
        const box = [Math.round(LW * x), Math.round(LH * y), Math.round(LW * x + 256 * LW / width), Math.round(LH * y + 256 * LH / height)], base = distance(b.low, a.low, ...box)
        if (base > 0.05) pathsBy[name].push((distance(m.low, a.low, ...box) + distance(b.low, m.low, ...box)) / base) }
      if (++triples === 40) for (const [i, name] of ['a', 'between', 'b'].entries()) shots[name] = keep[recent[i].slot].toDataURL('image/png')
    } }, enhance)
  for (let i = 0; i < 240 && !last && !failed; i++) await wait(50)
  await wait(2500); measuring = true
  await wait(seconds * 1000); measuring = false
  const middle = list => list.length ? +[...list].sort((a, b) => a - b)[list.length >> 1].toFixed(2) : null, high = list => list.length ? +[...list].sort((a, b) => a - b)[Math.floor(list.length * 0.9)].toFixed(2) : null
  const result = { input: [video.videoWidth, video.videoHeight], preparing, canvas: [canvas.width, canvas.height], enhancement: last?.enhancement ?? null, outputFps: last?.outputFps ? +last.outputFps.toFixed(1) : null, ready: !!last && !failed, failed, detail: last?.detail ?? null, averageMs: last?.averageMs === undefined ? null : +last.averageMs.toFixed(2), triples,
    path: middle(paths), pathHigh: high(paths), pathBy: Object.fromEntries(Object.entries(pathsBy).map(([k, v]) => [k, middle(v)])), sharp: Object.fromEntries(Object.entries(sharps).map(([k, v]) => [k, middle(v)])), shots }
  stop(); feed.stop(); video.srcObject = null
  await wait(200)
  return result
}
window.ready = true
</script>`
  app.whenReady().then(async () => {
    const server = createServer((request, response) => {
      if (request.url.endsWith('.js')) { try { response.setHeader('content-type', 'text/javascript'); response.end(readFileSync(join(out, request.url.slice(1)))) } catch { response.statusCode = 404; response.end() } }
      else { response.setHeader('content-type', 'text/html'); response.end(page) }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    // Never shown: no window on the desktop, nothing takes the focus.
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true } })
    const problems = []
    win.webContents.on('console-message', (_event, level, message) => { if (level >= 2 && !/Security Warning|powerPreference/.test(String(message))) problems.push(String(message).slice(0, 400)) })
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`)
    // "display" is how often this hidden window draws: the display the code believes it has.
    const run = async ({ display = 120, ...options }) => {
      win.webContents.setFrameRate(display); await new Promise(done => setTimeout(done, 300))
      const every = Math.round(display / options.fps)
      return Promise.race([win.webContents.executeJavaScript(`window.runCase(${JSON.stringify({ seconds: SECONDS, every, ...options })})`, true),
        new Promise((_, reject) => setTimeout(() => reject(Error(`a case did not finish: ${JSON.stringify(options)}; page said: ${problems.slice(-3).join(' / ')}`)), (SECONDS + 40) * 1000))]).then(result => ({ display, ...result }))
    }
    const gpu = await win.webContents.executeJavaScript(`(async () => { const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); return adapter ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, description: adapter.info.description, fallback: adapter.info.isFallbackAdapter } : null })()`, true)
    const report = { at: new Date().toISOString(), seconds: SECONDS, gpu, cases: [], problems }
    if (!gpu) { console.log(JSON.stringify(report, null, 2)); throw Error('no WebGPU adapter in this session') }
    const cases = [
      { name: '1080p 30 帧，方块每帧 6 像素', width: 1920, height: 1080, fps: 30, speed: 6 },
      { name: '1080p 30 帧，方块每帧 16 像素', width: 1920, height: 1080, fps: 30, speed: 16, shot: true },
      { name: '1080p 30 帧，方块每帧 40 像素', width: 1920, height: 1080, fps: 30, speed: 40 },
      { name: '1080p 30 帧，方块每帧 80 像素', width: 1920, height: 1080, fps: 30, speed: 80 },
      { name: '1080p 30 帧，方块每帧 160 像素（超出搜索范围）', width: 1920, height: 1080, fps: 30, speed: 160, shot: true },
      { name: '1080p 30 帧，整个画面每帧平移 20 像素', width: 1920, height: 1080, fps: 30, speed: 20, pan: true },
      { name: '720p 30 帧，方块每帧 16 像素', width: 1280, height: 720, fps: 30, speed: 16 },
      { name: '1440p 30 帧，方块每帧 16 像素', width: 2560, height: 1440, fps: 30, speed: 16 },
      { name: '1080p 60 帧，方块每帧 8 像素', width: 1920, height: 1080, fps: 60, speed: 8 },
      { name: '1080p 60 帧，显示器只有 60 Hz', width: 1920, height: 1080, fps: 60, speed: 8, display: 60 },
    ]
    report.scenes = []
    const anime = strength => ({ mode: 'anime', strength }), chains = [
      { name: '1080p 30 帧 + 轻量增强（中），1080p 窗口', key: 'chain-clarity', width: 1920, height: 1080, fps: 30, viewWidth: 1920, viewHeight: 1080, enhance: { mode: 'clarity', strength: 'medium' } },
      { name: '1080p 30 帧 + 动漫超分（中），1080p 窗口', key: 'chain-anime', width: 1920, height: 1080, fps: 30, viewWidth: 1920, viewHeight: 1080, enhance: anime('medium') },
      { name: '1080p 30 帧 + 动漫超分（强），1080p 窗口', key: 'chain-anime-high', width: 1920, height: 1080, fps: 30, viewWidth: 1920, viewHeight: 1080, enhance: anime('high') },
      { name: '720p 30 帧 + 动漫超分（中），1440p 窗口', key: 'chain-anime-up', width: 1280, height: 720, fps: 30, viewWidth: 2560, viewHeight: 1440, enhance: anime('medium') },
      { name: '1080p 30 帧 + 动漫超分（强），4K 窗口', key: 'chain-anime-4k', width: 1920, height: 1080, fps: 30, viewWidth: 3840, viewHeight: 2160, enhance: anime('high') },
      { name: '1080p 60 帧 + 动漫超分（强），1080p 窗口', key: 'chain-anime-60', width: 1920, height: 1080, fps: 60, viewWidth: 1920, viewHeight: 1080, enhance: anime('high') },
    ]
    const lights = chains.map(item => ({ ...item, name: item.name + '（不读回画面）', key: undefined, light: true }))
    for (const item of process.argv.includes('--light') ? lights : [{ name: '1080p 30 帧，仿直播画面', width: 1920, height: 1080, fps: 30 }, { name: '720p 30 帧，仿直播画面', width: 1280, height: 720, fps: 30 }, ...chains, ...lights]) {
      win.webContents.setFrameRate(120); await new Promise(done => setTimeout(done, 300))
      const { shots = {}, ...result } = await Promise.race([win.webContents.executeJavaScript(`window.runScene(${JSON.stringify({ seconds: SECONDS, every: 120 / item.fps, ...item })})`, true),
        new Promise((_, reject) => setTimeout(() => reject(Error(`the scene did not finish; page said: ${problems.slice(-3).join(' / ')}`)), (SECONDS + 40) * 1000))])
      for (const [kind, url] of Object.entries(shots)) writeFileSync(join(out, `scene-${item.key ?? item.height}-${kind}.png`), Buffer.from(url.split(',')[1], 'base64'))
      report.scenes.push({ name: item.name, ...result })
      if (result.enhancement?.detail) console.log('  超分的悬停说明：' + result.enhancement.detail)
      console.log(`${item.name} | ${result.ready ? `${result.canvas.join('x')} | ${result.outputFps} 帧/秒 | ${result.enhancement ? `${result.enhancement.label}${result.enhancement.steppedDown ? '（已降档）' : ''} | ` : ''}${result.averageMs} ms | 回原画准备 ${result.preparing} 次 | 路径 ${result.path}（九成以内 ${result.pathHigh}；${Object.entries(result.pathBy).map(([k, v]) => `${k} ${v}`).join('，')}）| 清晰度 ${Object.entries(result.sharp).map(([k, v]) => `${k} ${v}`).join('，')} | ${result.triples} 组` : `未运行：${result.failed}`}`)
    }
    if (process.argv.includes('--scenes')) { writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2)); if (problems.length) console.log('page problems:', problems.slice(0, 5)); server.close(); return }
    for (const item of cases) {
      const { shots = {}, ...result } = await run(item)
      for (const [kind, url] of Object.entries(shots)) writeFileSync(join(out, `speed-${item.speed}-${kind}.png`), Buffer.from(url.split(',')[1], 'base64'))
      report.cases.push({ name: item.name, ...result })
      console.log(`${item.name} | ${result.ready ? `${result.sourceFps} → ${result.outputFps} 帧/秒（实数 ${result.presented}，补 ${result.betweens}）| ${result.averageMs} ms | 位置 ${result.where} [${result.whereLow}, ${result.whereHigh}] | 大小 ${result.size}（低 ${result.sizeLow}）| 丢 ${result.lost}/${result.pairs}` : `未运行：${result.failed}`}`)
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
    if (problems.length) console.log('page problems:', problems.slice(0, 5))
    server.close()
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
