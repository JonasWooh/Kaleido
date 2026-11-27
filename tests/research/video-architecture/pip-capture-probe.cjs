// Run from the repo root: node_modules/electron/dist/electron.exe tests/research/video-architecture/pip-capture-probe.cjs
// Covers: Document Picture-in-Picture in Electron 45, captureStream cost and hidden or minimized sources.
const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const repo = process.env.PROBE_REPO || join(__dirname, '../../..')
const results = join(repo, 'test-results/video-architecture')
require('node:fs').mkdirSync(results, { recursive: true })
const { generate, liveFlv } = require(join(repo, 'tests/flv-fixture.cjs'))
const out = join(results, 'pip-capture.json')
app.commandLine.appendSwitch('mute-audio')
app.setPath('userData', join(results, 'pip-capture-profile'))
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('deadline'); app.exit(1) }, 180000)
const mpegts = readFileSync(join(repo, 'node_modules/mpegts.js/dist/mpegts.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
const page = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111}video{width:320px;height:180px;background:#000}</style><body><script>${mpegts}</script><script>
const sleep = ms => new Promise(r => setTimeout(r, ms))
function makeVideo(parent = document.body) { const v = document.createElement('video'); v.muted = true; v.playsInline = true; parent.append(v); return v }
function makePlayer(v) {
  const p = mpegts.createPlayer({ type: 'flv', isLive: true, url: location.origin + '/live.flv?n=' + Math.random(), hasAudio: true, hasVideo: true },
    { enableWorker: true, enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, liveSync: false, liveBufferLatencyChasing: false })
  p.attachMediaElement(v); p.load(); p.play().catch(() => {}); return p
}
const firstFrame = (v, ms = 5000) => new Promise(r => { const t = setTimeout(() => r(false), ms); v.requestVideoFrameCallback(() => { clearTimeout(t); r(true) }) })
window.secure = () => ({ isSecureContext, origin: location.origin, hasDocPiP: 'documentPictureInPicture' in window })
window.pipOpen = async () => {
  const v = makeVideo(), p = makePlayer(v); await firstFrame(v); await new Promise(r => setTimeout(r, 1000))
  Object.assign(window, { __v: v, __p: p })
  try { const w = await documentPictureInPicture.requestWindow({ width: 360, height: 220 }); window.__pip = w; return { opened: true, isPip: !!w, title: typeof w.document } }
  catch (e) { return { opened: false, error: e.name + ': ' + e.message } }
}
window.pipMove = async () => {
  const v = __v, ev = []; for (const e of ['emptied', 'loadstart', 'abort', 'pause', 'waiting', 'error']) v.addEventListener(e, () => ev.push(e))
  const q0 = v.getVideoPlaybackQuality().totalVideoFrames, ct = v.currentTime
  __pip.document.body.append(v); await sleep(2000)
  const r = { events: ev, paused: v.paused, readyState: v.readyState, error: v.error && v.error.code, advancedS: +(v.currentTime - ct).toFixed(2), decodedInPip: v.getVideoPlaybackQuality().totalVideoFrames - q0 }
  document.body.append(v); await sleep(1500)
  r.back = { paused: v.paused, readyState: v.readyState, advancedS: +(v.currentTime - ct).toFixed(2) }
  __pip.close(); __p.destroy(); v.remove(); return r
}
async function openChild() {
  const child = window.open('/child', 'capture', 'width=320,height=200')
  for (let i = 0; i < 100; i++) { try { if (child.document.readyState === 'complete' && child.location.pathname === '/child') break } catch {} await sleep(50) }
  return child
}
window.capStart = async (n) => {
  window.__set = []
  for (let i = 0; i < n; i++) { const v = makeVideo(), p = makePlayer(v); await firstFrame(v); __set.push({ v, p }) }
  await sleep(1500); return true
}
window.capAttach = async () => {
  window.__child = await openChild()
  for (const s of __set) { const cv = __child.document.createElement('video'); cv.muted = true; cv.style.width = '160px'; __child.document.body.append(cv); cv.srcObject = s.v.captureStream(); await cv.play().catch(() => {}); s.cv = cv }
  await sleep(1000); return true
}
window.capHide = (how) => { for (const s of __set) { if (how === 'display') s.v.style.display = 'none'; if (how === 'visibility') s.v.style.visibility = 'hidden'; if (how === 'tiny') { s.v.style.width = '1px'; s.v.style.height = '1px' } } return true }
window.capFps = async (ms) => {
  const a = __set.map(s => [s.v.getVideoPlaybackQuality().totalVideoFrames, s.cv?.getVideoPlaybackQuality().totalVideoFrames ?? 0]); await sleep(ms)
  return __set.map((s, i) => ({ source: +((s.v.getVideoPlaybackQuality().totalVideoFrames - a[i][0]) / ms * 1000).toFixed(1), child: s.cv ? +((s.cv.getVideoPlaybackQuality().totalVideoFrames - a[i][1]) / ms * 1000).toFixed(1) : null }))
}
window.capStop = () => { for (const s of __set) { s.p.destroy(); s.v.remove() } __child?.close(); return true }
</script>`

async function cpu(ms) {
  app.getAppMetrics(); await new Promise(r => setTimeout(r, ms))
  const by = {}; for (const m of app.getAppMetrics()) by[m.type] = +((by[m.type] ?? 0) + m.cpu.percentCPUUsage).toFixed(1)
  return by
}

app.whenReady().then(async () => {
  let serve, server, win
  const result = { electron: process.versions.electron, chrome: process.versions.chrome }
  try {
    server = createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page); return }
      if (req.url === '/child') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><body style="margin:0;background:#222">'); return }
      if (req.url.startsWith('/live.flv')) { res.writeHead(200, { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store' }); serve(res); return }
      res.writeHead(404); res.end()
    })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const origin = `http://127.0.0.1:${server.address().port}`
    win = new BrowserWindow({ x: 20, y: 20, width: 700, height: 460, show: true, title: 'video probe 2', webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    const created = []
    app.on('browser-window-created', (_e, w) => created.push({ title: w.getTitle(), bounds: w.getBounds() }))
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { x: 740, y: 20, width: 360, height: 420, show: true, webPreferences: { backgroundThrottling: false } } }))
    await win.loadURL(origin)
    const js = (code, gesture = false) => win.webContents.executeJavaScript(code, gesture)
    serve = liveFlv(await js(generate({ width: 1280, height: 720, bitrate: 4000000 })))
    result.secure = await js('secure()')
    result.pip = await js('pipOpen()', true)
    result.pip.windowsAfterOpen = BrowserWindow.getAllWindows().length
    if (result.pip.opened) result.pip.move = await js('pipMove()')
    else await js('__p.destroy(); __v.remove(); true')
    console.log('pip', JSON.stringify(result.pip))
    // captureStream cost: 3 sources, then the same 3 mirrored into a child window.
    await js('capStart(3)')
    result.cap = { sourcesOnly: { cpu: await cpu(3000), fps: await js('capFps(1500)') } }
    await js('capAttach()')
    result.cap.mirrored = { cpu: await cpu(3000), fps: await js('capFps(1500)') }
    win.minimize(); await new Promise(r => setTimeout(r, 800))
    result.cap.mainMinimized = { cpu: await cpu(3000), fps: await js('capFps(1500)') }
    win.restore(); await new Promise(r => setTimeout(r, 600))
    for (const how of ['visibility', 'tiny', 'display']) { await js(`capHide('${how}')`); await new Promise(r => setTimeout(r, 800)); result.cap['source_' + how] = await js('capFps(2000)') }
    win.minimize(); await new Promise(r => setTimeout(r, 800))
    result.cap.sourceHiddenAndMinimized = await js('capFps(2500)')
    win.restore(); await js('capStop()')
    result.windowsCreated = created
    console.log('cap', JSON.stringify(result.cap))
    writeFileSync(out, JSON.stringify(result, null, 2)); console.log('WROTE', out)
  } catch (e) { console.error(e); result.failure = String(e && e.stack || e); writeFileSync(out, JSON.stringify(result, null, 2)) }
  finally { clearTimeout(deadline); for (const w of BrowserWindow.getAllWindows()) w.destroy(); server?.closeAllConnections?.(); server?.close(); app.exit(0) }
})
