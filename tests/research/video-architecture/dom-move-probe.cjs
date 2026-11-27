// Light probe: can a <video> live in the UI renderer instead of a native WebContentsView?
// Run from the repo root: node_modules/electron/dist/electron.exe tests/research/video-architecture/dom-move-probe.cjs
// Covers: API availability, same-document moves, a move into a window.open child, captureStream mirroring, 4 players under main-thread load.
const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const repo = process.env.PROBE_REPO || join(__dirname, '../../..')
const results = join(repo, 'test-results/video-architecture')
require('node:fs').mkdirSync(results, { recursive: true })
const { generate, liveFlv } = require(join(repo, 'tests/flv-fixture.cjs'))
const out = join(results, 'dom-move.json')
app.commandLine.appendSwitch('mute-audio')
app.setPath('userData', join(results, 'dom-move-profile'))
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('deadline'); app.exit(1) }, 240000)

const mpegts = readFileSync(join(repo, 'node_modules/mpegts.js/dist/mpegts.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
const page = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111}video{width:160px;height:90px;background:#000}</style><body><script>${mpegts}</script><script>
const sleep = ms => new Promise(r => setTimeout(r, ms))
const ahead = v => v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : 0
const base = { enableWorker: true, enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, liveSync: false, liveBufferLatencyChasing: false }
function makeVideo(parent = document.body) { const v = document.createElement('video'); v.muted = true; v.playsInline = true; parent.append(v); return v }
function makePlayer(v, opts = {}) {
  const p = mpegts.createPlayer({ type: 'flv', isLive: true, url: location.origin + '/live.flv?n=' + Math.random(), hasAudio: true, hasVideo: true }, { ...base, ...opts })
  p.on(mpegts.Events.ERROR, (t, d) => (window.errors ??= []).push(t + ':' + d))
  p.attachMediaElement(v); p.load(); p.play().catch(() => {}); return p
}
const firstFrame = (v, ms = 5000) => new Promise(r => { const t = setTimeout(() => r(false), ms); v.requestVideoFrameCallback(() => { clearTimeout(t); r(true) }) })
function frameLog(v) { const log = []; let stop = false; const cb = (now, m) => { log.push({ now, pf: m.presentedFrames }); if (!stop) v.requestVideoFrameCallback(cb) }; v.requestVideoFrameCallback(cb); return { log, stop: () => { stop = true } } }
function watch(v) { const ev = []; for (const e of ['emptied', 'loadstart', 'abort', 'pause', 'waiting', 'error']) v.addEventListener(e, () => ev.push(e)); return ev }
function gapAround(log, t) { let g = 0; for (let i = 1; i < log.length; i++) if (log[i].now > t - 200) g = Math.max(g, log[i].now - log[i - 1].now); return Math.round(g) }

window.env = () => ({ moveBefore: typeof Element.prototype.moveBefore === 'function', documentPiP: 'documentPictureInPicture' in window,
  mseInWorker: typeof MediaSource.canConstructInDedicatedWorker === 'boolean' ? MediaSource.canConstructInDedicatedWorker : null,
  captureStream: typeof HTMLMediaElement.prototype.captureStream === 'function', ua: navigator.userAgent })

// Handover readiness from a local GOP cache: first frame, and the app's start-up hold (pause until 0.8 s ahead, at most 2.5 s).
window.readiness = async () => {
  const v = makeVideo(), t0 = performance.now(), p = makePlayer(v)
  const ok = await firstFrame(v); const first = performance.now() - t0, startAhead = ahead(v)
  let ready = null
  if (ok) { v.pause(); const end = performance.now() + 2500; while (performance.now() < end) { if (ahead(v) >= 0.8) break; await sleep(20) } ready = performance.now() - t0; await v.play().catch(() => {}) }
  await sleep(300); p.destroy(); v.remove()
  return { ok, firstFrameMs: Math.round(first), startAheadS: +startAhead.toFixed(2), readyMs: ready && Math.round(ready) }
}

// Same-document re-parenting while playing.
window.moveTest = async (mode) => {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a, b)
  const v = makeVideo(a), p = makePlayer(v); await firstFrame(v); await sleep(1200)
  const ev = watch(v), fl = frameLog(v); await sleep(400)
  const t = performance.now(), ct = v.currentTime
  if (mode === 'moveBefore') b.moveBefore(v, null); else if (mode === 'remove-then-append') { v.remove(); await sleep(0); b.append(v) } else b.append(v)
  await sleep(1500); fl.stop()
  const r = { mode, events: ev, paused: v.paused, maxGapMs: gapAround(fl.log, t), framesAfter: fl.log.filter(x => x.now > t).length, advancedS: +(v.currentTime - ct).toFixed(2) }
  p.destroy(); a.remove(); b.remove(); return r
}

async function openChild(name) {
  const child = window.open('/child', name, 'width=320,height=200')
  for (let i = 0; i < 100; i++) { try { if (child.document.readyState === 'complete' && child.location.pathname === '/child') break } catch {} await sleep(50) }
  return child
}
// Move a playing element into a same-origin window.open child.
window.crossDocTest = async () => {
  const v = makeVideo(), p = makePlayer(v); await firstFrame(v); await sleep(1200)
  const child = await openChild('cross'); const ev = watch(v), ct = v.currentTime, t = performance.now()
  child.document.body.append(v)
  await sleep(2500)
  const r = { events: ev, paused: v.paused, readyState: v.readyState, networkState: v.networkState, error: v.error && v.error.code, advancedS: +(v.currentTime - ct).toFixed(2), errors: window.errors ?? [] }
  p.destroy(); v.remove(); child.close(); return r
}
// One decoder in this document, its frames shown in a child window via captureStream.
window.captureSetup = async () => {
  const v = makeVideo(), p = makePlayer(v); await firstFrame(v); await sleep(800)
  const child = await openChild('capture'); const cv = child.document.createElement('video'); cv.muted = true; child.document.body.append(cv)
  cv.srcObject = v.captureStream(); await cv.play().catch(e => (window.errors ??= []).push('cv:' + e.name))
  Object.assign(window, { __v: v, __cv: cv, __p: p, __child: child }); return true
}
window.captureSample = async (ms) => {
  const q0 = __v.getVideoPlaybackQuality(), c0 = __cv.getVideoPlaybackQuality(); await sleep(ms)
  const q1 = __v.getVideoPlaybackQuality(), c1 = __cv.getVideoPlaybackQuality()
  return { sourceDecodedPerS: +((q1.totalVideoFrames - q0.totalVideoFrames) / ms * 1000).toFixed(1), childFramesPerS: +((c1.totalVideoFrames - c0.totalVideoFrames) / ms * 1000).toFixed(1), childW: __cv.videoWidth, sourceAdvanced: true }
}
window.captureTeardown = () => { __p.destroy(); __v.remove(); __child.close(); return true }

// Several players while this renderer's main thread is ~90% busy (45 ms of every 50 ms).
window.loadTest = async (n, opts, busyMs) => {
  const vs = [], ps = []; for (let i = 0; i < n; i++) { const v = makeVideo(); vs.push(v); ps.push(makePlayer(v, opts)) }
  await Promise.all(vs.map(v => firstFrame(v, 8000))); await sleep(2500)
  const waits = vs.map(watch)
  const snap = () => vs.map(v => { const q = v.getVideoPlaybackQuality(); return { t: q.totalVideoFrames, d: q.droppedVideoFrames } })
  const sum = (a, b) => ({ decoded: b.reduce((s, x, i) => s + x.t - a[i].t, 0), dropped: b.reduce((s, x, i) => s + x.d - a[i].d, 0) })
  const s0 = snap(); await sleep(3000); const s1 = snap()
  let busy = true, minAhead = Infinity; const spin = () => { if (!busy) return; const end = performance.now() + busyMs; while (performance.now() < end) {} for (const v of vs) minAhead = Math.min(minAhead, ahead(v)); setTimeout(spin, 5) }; spin()
  await sleep(6000); busy = false; await sleep(50); const s2 = snap()
  const r = { n, worker: opts.enableWorker !== false, mseInWorker: !!opts.enableWorkerForMSE, idle: sum(s0, s1), busy: sum(s1, s2), waitingDuringRun: waits.map(w => w.filter(e => e === 'waiting').length), minAheadBusyS: +minAhead.toFixed(2), errors: window.errors ?? [] }
  ps.forEach(p => p.destroy()); vs.forEach(v => v.remove()); window.errors = []; return r
}
</script>`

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
    win = new BrowserWindow({ x: 20, y: 20, width: 700, height: 420, show: true, title: 'video probe', webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { x: 740, y: 20, width: 340, height: 220, show: true, webPreferences: { backgroundThrottling: false } } }))
    await win.loadURL(origin)
    const js = code => win.webContents.executeJavaScript(code)
    const fixture = await js(generate({ width: 1280, height: 720, bitrate: 4000000 }))
    serve = liveFlv(fixture)
    result.env = await js('env()')
    console.log('env', JSON.stringify(result))
    await js('readiness()') // warm-up: decoder and worker initialisation
    result.readiness = []; for (let i = 0; i < 5; i++) { result.readiness.push(await js('readiness()')); await new Promise(r => setTimeout(r, 700 + i * 170)) }
    console.log('readiness', JSON.stringify(result.readiness))
    result.move = []; for (const mode of ['append', 'moveBefore', 'remove-then-append']) if (mode !== 'moveBefore' || result.env.moveBefore) result.move.push(await js(`moveTest('${mode}')`))
    console.log('move', JSON.stringify(result.move))
    result.crossDoc = await js('crossDocTest()')
    console.log('crossDoc', JSON.stringify(result.crossDoc))
    await js('captureSetup()')
    result.capture = { visible: await js('captureSample(2500)') }
    win.minimize(); await new Promise(r => setTimeout(r, 800))
    result.capture.mainMinimized = await js('captureSample(3000)')
    win.restore(); await new Promise(r => setTimeout(r, 800))
    result.capture.restored = await js('captureSample(2000)')
    await js('captureTeardown()')
    console.log('capture', JSON.stringify(result.capture))
    result.load = []
    for (const opts of [{ enableWorker: true, enableWorkerForMSE: false }, { enableWorker: true, enableWorkerForMSE: true }, { enableWorker: false }]) {
      result.load.push(await js(`loadTest(4, ${JSON.stringify(opts)}, 45)`)); console.log('load', JSON.stringify(result.load.at(-1)))
    }
    result.notes = 'Loopback fixture 1280x720 H.264 4 Mbps, 1 s GOP, silent AAC; hardware acceleration on; visible windows; muted.'
    writeFileSync(out, JSON.stringify(result, null, 2))
    console.log('WROTE', out)
  } catch (e) { console.error(e); result.failure = String(e && e.stack || e); writeFileSync(out, JSON.stringify(result, null, 2)) }
  finally { clearTimeout(deadline); for (const w of BrowserWindow.getAllWindows()) w.destroy(); server?.closeAllConnections?.(); server?.close(); app.exit(0) }
})
