// Run from the repo root: node_modules/electron/dist/electron.exe tests/research/video-architecture/child-window-probe.cjs
// PROBE_THROTTLING=on keeps Electron's default backgroundThrottling on the opener (the main window's current setting).
// A file:// opener (like the packaged app) mirrors an audible, hidden source into a frameless,
// transparent, always-on-top about:blank child; then the opener is minimized and hidden for a while.
const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const repo = process.env.PROBE_REPO || join(__dirname, '../../..')
const results = join(repo, 'test-results/video-architecture')
require('node:fs').mkdirSync(results, { recursive: true })
const { generate, liveFlv } = require(join(repo, 'tests/flv-fixture.cjs'))
const out = join(results, process.env.PROBE_THROTTLING === 'on' ? 'child-window-throttled.json' : 'child-window.json')
app.commandLine.appendSwitch('mute-audio') // nothing reaches the speakers; elements below are not muted
app.setPath('userData', join(results, 'child-window-profile'))
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('deadline'); app.exit(1) }, 180000)
const mpegts = readFileSync(join(repo, 'node_modules/mpegts.js/dist/mpegts.js'), 'utf8').replace(/<\/script/gi, '<\\/script')

app.whenReady().then(async () => {
  let serve, server, win, child
  const result = { chrome: process.versions.chrome }
  try {
    server = createServer((req, res) => {
      if (req.url.startsWith('/live.flv')) { res.writeHead(200, { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); serve(res); return }
      res.writeHead(404); res.end()
    })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const stream = `http://127.0.0.1:${server.address().port}/live.flv`
    const file = join(results, 'opener.html')
    writeFileSync(file, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111"><script>${mpegts}</script><script>
const sleep = ms => new Promise(r => setTimeout(r, ms))
window.start = async () => {
  const v = document.createElement('video'); v.volume = 0.05; v.muted = false; v.style.width = '320px'; document.body.append(v)
  const p = mpegts.createPlayer({ type: 'flv', isLive: true, url: '${stream}?n=' + Math.random(), hasAudio: true, hasVideo: true },
    { enableWorker: true, enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, liveSync: false, liveBufferLatencyChasing: false })
  p.attachMediaElement(v); p.load(); await p.play().catch(e => window.playError = e.name)
  await new Promise(r => v.requestVideoFrameCallback(r)); await sleep(1000)
  const c = window.open('', 'overlay', 'width=360,height=220')
  const access = (() => { try { return { href: c.location.href, sameOrigin: !!c.document.body } } catch (e) { return { error: e.name } } })()
  c.document.body.style.cssText = 'margin:0;background:transparent'
  const cv = c.document.createElement('video'); cv.muted = true; cv.style.cssText = 'width:100%;height:100%;object-fit:contain;border-radius:12px'
  c.document.body.append(cv); cv.srcObject = v.captureStream(); await cv.play().catch(e => window.childPlayError = e.name)
  Object.assign(window, { __v: v, __cv: cv, __p: p })
  return { origin: location.origin, protocol: location.protocol, access, sourceMuted: v.muted, playError: window.playError ?? null, childPlayError: window.childPlayError ?? null }
}
window.hideSource = () => { __v.style.display = 'none'; return true }
window.fps = async ms => { const a = [__v.getVideoPlaybackQuality().totalVideoFrames, __cv.getVideoPlaybackQuality().totalVideoFrames]; await sleep(ms)
  return { source: +((__v.getVideoPlaybackQuality().totalVideoFrames - a[0]) / ms * 1000).toFixed(1), child: +((__cv.getVideoPlaybackQuality().totalVideoFrames - a[1]) / ms * 1000).toFixed(1), visibility: document.visibilityState, sourcePaused: __v.paused } }
window.stop = () => { __p.destroy(); __v.remove(); return true }
</script>`)
    win = new BrowserWindow({ x: 20, y: 20, width: 520, height: 360, show: true, title: 'video probe 3', webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: process.env.PROBE_THROTTLING === 'on' } })
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { x: 600, y: 40, width: 360, height: 220, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, show: true, webPreferences: { backgroundThrottling: false } } }))
    win.webContents.on('did-create-window', w => { child = w; w.setAlwaysOnTop(true, 'screen-saver'); w.setIgnoreMouseEvents(true, { forward: true }) })
    await win.loadFile(file)
    const js = c => win.webContents.executeJavaScript(c)
    serve = liveFlv(await js(generate({ width: 1280, height: 720, bitrate: 4000000 })))
    result.start = await js('start()')
    result.childWindow = child ? { alwaysOnTop: child.isAlwaysOnTop(), bounds: child.getBounds(), url: child.webContents.getURL(), sameProcess: child.webContents.getOSProcessId() === win.webContents.getOSProcessId() } : null
    result.visible = await js('fps(2000)')
    await js('hideSource()')
    win.minimize(); await new Promise(r => setTimeout(r, 500))
    result.minimizedHiddenSource = []; for (let i = 0; i < 4; i++) result.minimizedHiddenSource.push(await js('fps(4000)'))
    win.restore(); await new Promise(r => setTimeout(r, 500)); win.hide(); await new Promise(r => setTimeout(r, 500))
    result.windowHidden = []; for (let i = 0; i < 2; i++) result.windowHidden.push(await js('fps(4000)'))
    win.show(); await js('stop()')
    console.log(JSON.stringify(result))
    writeFileSync(out, JSON.stringify(result, null, 2)); console.log('WROTE', out)
  } catch (e) { console.error(e); result.failure = String(e && e.stack || e); writeFileSync(out, JSON.stringify(result, null, 2)) }
  finally { clearTimeout(deadline); for (const w of BrowserWindow.getAllWindows()) w.destroy(); server?.closeAllConnections?.(); server?.close(); app.exit(0) }
})
