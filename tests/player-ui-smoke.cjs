// Development React/Chromium, real preload and the real StreamProxy behind the laplace-stream:// protocol.
// A local HTTP server stands in for the CDN and replays a real H.264/AAC FLV generated with WebCodecs (flv-fixture.cjs)
// as an endless live stream, so this checks actual decoding (worker and main-thread pipelines) as well as the proxy,
// CSP/CORS, failover, one-at-a-time playback and stream shutdown. Real Bilibili CDNs still need a manual check.
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron')
const { createServer } = require('node:http')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..'), results = join(root, 'test-results'), built = join(results, 'player')
const { StreamProxy } = require(join(built, 'main/stream-proxy.js'))
const { STREAM_SCHEME } = require(join(built, 'shared/player.js'))
const { PopoutService } = require(join(built, 'main/popout.js'))
const { createPopoutWindow } = require(join(built, 'main/overlay-window.js'))
const { generate, liveFlv } = require('./flv-fixture.cjs')
// PLAYER_FIXTURE=720p uses a 1280×720 / 4 Mbit/s stream (closer to 原画) for the worker comparison; default is small.
const FIXTURE = process.env.PLAYER_FIXTURE === '720p' ? { width: 1280, height: 720, bitrate: 4_000_000 } : { width: 320, height: 180, bitrate: 400_000 }
const LOAD_BUSY_MS = Number(process.env.PLAYER_LOAD_BUSY_MS) || 150
let serveLive
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-player-')))
app.disableHardwareAcceleration()
process.env.NODE_ENV = 'development'
protocol.registerSchemesAsPrivileged([{ scheme: STREAM_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])

let win, server, upstream, port
const errors = [], requests = [], open = new Map()
const liveRooms = new Set([201, 202])
const FLV_HEADER = Buffer.from([0x46, 0x4c, 0x56, 0x01, 0x05, 0, 0, 0, 9, 0, 0, 0, 0])
// A short connect timeout makes the regression visible quickly: a stream must outlive it.
const proxy = new StreamProxy({ userAgent: 'test', fetch: (url, init) => fetch(url, init), connectTimeoutMs: 400,
  playInfo: async (roomId, qn) => {
    if (!liveRooms.has(roomId)) throw Error('主播未开播')
    return { roomId, liveStatus: 1, qn: 400, qualities: [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }],
      urls: [`http://127.0.0.1:${port}/fail/${roomId}`, `http://127.0.0.1:${port}/ok/${roomId}`] }
  } })
const room = id => ({ roomId: id, shortId: 0, anchorUid: id + 1000, anchorName: `主播${id}`, title: `直播 ${id}`, liveStatus: liveRooms.has(id) ? 1 : 0, historyBefore: 1 })
const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (err) { return { ok: false, error: err.message } } })
handle('live:watch', () => [])
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('history:rooms', () => [])
handle('history:page', () => ({ events: [], before: 1, hasMore: false }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:join', input => room(Number(input)))
handle('room:leave', id => proxy.stop(id))
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('sc-reservation:list', () => [])
handle('auto-send:state', () => null)
handle('ledger:get', () => ({ preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }))
handle('player:info', (id, qn) => proxy.info(id, qn))
// The real picture-window service and window factory (offscreen, so nothing appears on the desktop).
const popout = new PopoutService({ file: join(app.getPath('userData'), 'popout.json'),
  createWindow: bounds => createPopoutWindow(bounds, { preload: join(built, 'preload/index.js'), offscreen: true, load: w => {
    w.webContents.on('console-message', event => { if (event.level === 'error' && !/No handler registered|mpegts|MSE|Media/i.test(event.message)) errors.push(`popout: ${event.message}`) })
    void w.loadURL(`${server.resolvedUrls.local[0]}#popout`)
  } }),
  displays: () => ({ workAreas: [{ x: 0, y: 0, width: 1920, height: 1040 }], primary: { x: 0, y: 0, width: 1920, height: 1040 } }),
  publish: state => { if (win && !win.isDestroyed()) win.webContents.send('popout:changed', state) } })
handle('popout:state', () => popout.state())
handle('popout:open', id => popout.open({ roomId: id, title: `主播${id}`, subtitle: `直播 ${id}`, liveStatus: liveRooms.has(id) ? 1 : 0 }))
handle('popout:close', () => popout.close())
const popoutWindow = () => BrowserWindow.getAllWindows().find(w => w !== win && !w.isDestroyed())

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (await evaluate(`Boolean(${code})`)) return; await delay(25) } throw Error('Timeout: ' + code) }
async function until(check, label, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return; await delay(25) } throw Error('Timeout: ' + label) }
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const fill = (selector, value) => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const toggle = id => click(`.room-slot[data-room-id="${id}"] .player-toggle`)
const player = id => `document.querySelector('.live-player[data-room-id="${id}"]')`
const streaming = id => (open.get(id) ?? 0) > 0
async function joinRoom(id) {
  await fill('.join-form input', String(id)); await evaluate('document.querySelector(".join-form").requestSubmit()')
  await waitFor(`document.querySelector('.room-slot[data-room-id="${id}"]') && !document.querySelector('.room-placeholder')`)
}
const measures = {}
/** The column's video really plays: frames of the fixture's size, advancing time, phase "playing". */
async function decodes(id) {
  const v = `${player(id)}.querySelector('video')`
  await waitFor(`${v}.readyState >= 3 && ${v}.videoWidth === ${FIXTURE.width} && ${player(id)}.classList.contains('phase-playing')`, 15000)
  // The start-up hold keeps it paused until ~0.8 s is buffered (≤ 2.5 s); then it must play smoothly: steady progress
  // and no stall in the first seconds (the "stutters right after starting" the hold exists to prevent).
  // Playback may run ~0.25 s before the controller's first tick starts the hold, so wait until it is clearly past it.
  await waitFor(`!${v}.paused && !${player(id)}.querySelector('.live-player-buffering') && ${v}.currentTime > 0.5`, 6000)
  const run = await evaluate(`(async()=>{const x=${v};let waits=0;const on=()=>waits++;x.addEventListener('waiting',on);const t0=x.currentTime;const p0=performance.now();
    const tl=[];for(let i=0;i<25;i++){await new Promise(r=>setTimeout(r,100));const e=x.buffered.length?x.buffered.end(x.buffered.length-1):0;tl.push([+x.currentTime.toFixed(2),+(e-x.currentTime).toFixed(2),x.paused?'P':'-',x.playbackRate])}
    x.removeEventListener('waiting',on);return {advanced:+(x.currentTime-t0).toFixed(2),wall:Math.round(performance.now()-p0),waits,tl}})()`)
  assert.ok(run.advanced > run.wall / 1000 * 0.85 && run.waits === 0, `smooth playback after start: ${JSON.stringify(run)}`)
}
/** Keeps the page's main thread busy (LOAD_BUSY_MS of every +50 ms) for 3 s and reports what the video suffered (compared, not asserted). */
function underLoad(id) {
  return evaluate(`(async()=>{const v=${player(id)}.querySelector('video');const q0=v.getVideoPlaybackQuality();let waits=0;const on=()=>waits++;
    v.addEventListener('waiting',on);const t0=v.currentTime;const end=performance.now()+3000;
    while(performance.now()<end){const s=performance.now();while(performance.now()-s<${LOAD_BUSY_MS}){}await new Promise(r=>setTimeout(r,50))}
    v.removeEventListener('waiting',on);const q1=v.getVideoPlaybackQuality();
    return {dropped:q1.droppedVideoFrames-q0.droppedVideoFrames,frames:q1.totalVideoFrames-q0.totalVideoFrames,waits,advanced:Math.round((v.currentTime-t0)*100)/100}})()`)
}
/** With no extra load: how late the page's own timers run while the video plays (what danmaku rendering would feel). */
function uiLag() {
  return evaluate(`(async()=>{const lags=[];let last=performance.now();await new Promise(done=>{const t=setInterval(()=>{const now=performance.now();lags.push(now-last-10);last=now;
    if(lags.length>=300){clearInterval(t);done()}},10)});lags.sort((a,b)=>a-b);
    return {p50:+lags[150].toFixed(1),p99:+lags[296].toFixed(1),max:+lags[299].toFixed(1),over16:lags.filter(l=>l>16).length}})()`)
}
const timeout = setTimeout(() => { console.error('player UI timeout'); app.exit(1) }, 150000)

app.whenReady().then(async () => {
  try {
    mkdirSync(results, { recursive: true })
    upstream = createServer((req, res) => {
      const [, kind, id] = req.url.split('/'); const roomId = Number(id)
      requests.push(`${kind}/${roomId}`)
      if (kind !== 'ok') { res.writeHead(404); res.end(); return }
      assert.equal(req.headers.referer, 'https://live.bilibili.com/')
      res.writeHead(200, { 'Content-Type': 'video/x-flv' })
      open.set(roomId, (open.get(roomId) ?? 0) + 1)
      res.on('close', () => { open.set(roomId, open.get(roomId) - 1) })
      if (serveLive) serveLive(res)
      else res.write(FLV_HEADER) // Only before the fixture exists (the CSP probe); never decoded.
    })
    await new Promise(r => upstream.listen(0, '127.0.0.1', r)); port = upstream.address().port
    protocol.handle(STREAM_SCHEME, request => proxy.handle(request))
    const vite = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
    server = await vite.createServer({ configFile: false, root: join(root, 'src/renderer'), plugins: [react()], resolve: { alias: { '@shared': join(root, 'src/shared') } }, server: { host: '127.0.0.1', port: 0 } })
    await server.listen()
    // Only the Vite page is reachable from the renderer; the fake CDN is reached by the main process alone.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) =>
      callback({ cancel: !details.url.startsWith(server.resolvedUrls.local[0].replace(/\/$/, '')) }))
    win = new BrowserWindow({ show: false, width: 1300, height: 820, webPreferences: { preload: join(built, 'preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true } })
    win.webContents.on('console-message', event => { if (event.level === 'error' && !/No handler registered|mpegts|MSE|Media/i.test(event.message)) errors.push(event.message) })
    await win.loadURL(server.resolvedUrls.local[0])
    await waitFor('document.querySelector(".account-name")')
    await evaluate('document.startViewTransition=undefined;void 0')
    // The page is a secure context (127.0.0.1), so it can encode the test stream with WebCodecs.
    const fixture = await evaluate(generate(FIXTURE))
    assert.ok(fixture.video.length >= 90 && fixture.audio.length > 100, 'test stream encoded')
    serveLive = liveFlv(fixture)
    for (const id of [201, 202, 203]) await joinRoom(id)

    // The page's CSP allows the stream scheme, and bytes pass through unchanged; cancelling closes the upstream.
    const head = await evaluate(`(async()=>{const r=await fetch('laplace-stream://live/202?qn=10000&n=probe');const reader=r.body.getReader();const {value}=await reader.read();await reader.cancel();return [r.status,r.headers.get('content-type'),[...value.slice(0,3)]]})()`)
    assert.deepEqual(head, [200, 'video/x-flv', [0x46, 0x4c, 0x56]])
    await until(() => !streaming(202), 'probe upstream closed')
    assert.deepEqual(requests.slice(0, 2), ['fail/202', 'ok/202'], 'a failing CDN host falls back to the next')
    const blocked = await evaluate(`fetch('http://127.0.0.1:${port}/ok/202').then(()=>'reached',()=>'blocked')`)
    assert.equal(blocked, 'blocked', 'the renderer itself cannot reach the CDN')
    await delay(100)
    assert.ok(errors.some(e => e.includes('Content Security Policy')), 'blocked by the page CSP')
    errors.length = 0 // Those CSP reports were the expected result of this probe.

    // Nothing streams until a picture is opened.
    assert.ok(![...open.values()].some(n => n > 0))
    await toggle(201); await waitFor(player(201))
    await until(() => streaming(201), 'room 201 streams after opening')
    // Real decoding through the worker pipeline (MSE in a dedicated worker hands the element a MediaSourceHandle).
    await decodes(201)
    assert.equal(await evaluate(`${player(201)}.querySelector('video').srcObject?.constructor.name ?? 'none'`), 'MediaSourceHandle', 'worker MSE in use')
    measures.worker = { ...await underLoad(201), uiLag: await uiLag() }
    // Regression: the connect timeout used to abort the running stream (a drop every 10 s in real use).
    const reconnects = () => requests.filter(r => r === 'ok/201').length
    const opened = reconnects()
    await delay(1500)
    assert.ok(streaming(201), 'still streaming well past the connect timeout')
    assert.equal(reconnects(), opened, 'the stream was not cut and reopened')

    // Height: 200px by default (leaves room for danmaku), adjustable by keyboard or drag and remembered.
    const stageHeight = () => evaluate(`Math.round(${player(201)}.querySelector('.live-player-stage').getBoundingClientRect().height)`)
    assert.equal(await stageHeight(), 200)
    await evaluate(`(()=>{const h=${player(201)}.querySelector('.live-player-resize');h.focus();h.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))})()`)
    await waitFor(`Math.round(${player(201)}.querySelector('.live-player-stage').getBoundingClientRect().height) === 180`)
    assert.equal(await evaluate('localStorage.getItem("player.height.v1")'), '180')

    // Live duration: the MediaSource the player hands to mpegts.js reports Infinity (no seek bar in picture-in-picture),
    // and the page's global MediaSource is the original one again afterwards.
    const live = await evaluate(`(async()=>{const {LiveMediaSource}=await import('/src/LivePlayer.tsx');const ms=new LiveMediaSource();const v=document.createElement('video');
      v.src=URL.createObjectURL(ms);await new Promise(r=>ms.addEventListener('sourceopen',r,{once:true}));await new Promise(r=>setTimeout(r));
      return [ms.duration, window.MediaSource.name]})()`)
    assert.deepEqual(live, [Infinity, 'MediaSource'], 'duration is Infinity and the global is restored')

    // Latency mode: switching reconnects with the new settings and is remembered. The worker switch is turned off first,
    // so the reconnect also exercises the main-thread fallback pipeline.
    await evaluate('localStorage.setItem("player.worker.v1", "off")')
    const beforeMode = reconnects()
    await evaluate(`(()=>{const s=${player(201)}.querySelector('select[aria-label="延迟模式"]');s.value='low';s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await until(() => reconnects() > beforeMode && streaming(201), 'reconnected in low-latency mode')
    assert.equal(await evaluate('localStorage.getItem("player.latency.v1")'), 'low')
    await decodes(201)
    assert.ok(await evaluate(`(()=>{const v=${player(201)}.querySelector('video');return !v.srcObject && v.src.startsWith('blob:')})()`), 'main-thread MSE in use')
    measures.mainThread = { ...await underLoad(201), uiLag: await uiLag() }
    await evaluate('localStorage.removeItem("player.worker.v1")')
    await waitFor(`${player(201)}.querySelector('select[aria-label="清晰度"]').options.length === 2`)
    assert.equal(await evaluate(`${player(201)}.querySelector('select[aria-label="清晰度"]').value`), '400', 'the quality the server chose is shown')
    await screenshot('player-open')

    // Opening a second picture stops the first one.
    await toggle(202); await waitFor(player(202))
    await waitFor(`${player(201)}.classList.contains('phase-yielded')`)
    await until(() => !streaming(201) && streaming(202), 'only 202 streams')
    await click(`.live-player[data-room-id="201"] .live-player-overlay button`)
    await until(() => streaming(201) && !streaming(202), 'resuming 201 stops 202')
    await waitFor(`${player(202)}.classList.contains('phase-yielded')`)

    // Pause and collapse both stop pulling.
    await click(`.live-player[data-room-id="201"] [aria-label="暂停直播画面"]`)
    await until(() => !streaming(201), 'pause closes the stream')
    await toggle(202); await waitFor(`!${player(202)}`)

    // An offline room waits, then starts by itself when the room goes live.
    await toggle(203); await waitFor(`${player(203)}?.textContent.includes('主播未开播')`)
    assert.ok(!streaming(203))
    liveRooms.add(203)
    win.webContents.send('room:status', { roomId: 203, state: 'connected', liveStatus: 1 })
    await until(() => streaming(203), 'room 203 starts when live')

    // Our picture window: the column hands its stream over (one connection), and takes it back when the window closes.
    await click(`.live-player[data-room-id="201"] [aria-label="小窗播放"]`)
    await until(() => popoutWindow(), 'picture window opened')
    assert.equal(popoutWindow().isAlwaysOnTop(), true)
    const inPopout = code => popoutWindow().webContents.executeJavaScript(code)
    await until(() => inPopout(`Boolean(document.querySelector('.live-player.variant-popout[data-room-id="201"]'))`), 'popout player')
    assert.equal(await inPopout('Boolean(document.querySelector(".live-player-resize, [aria-label=小窗播放]"))'), false, 'no column-only controls')
    await waitFor(`${player(201)}.classList.contains('phase-popped')`)
    await until(() => streaming(201), 'popout streams')
    await delay(500)
    assert.equal(open.get(201), 1, 'exactly one connection: the column stopped its own')
    await click(`.live-player[data-room-id="201"] .live-player-overlay button`)
    await until(() => !popoutWindow(), 'picture window closed')
    await waitFor(`!${player(201)}.classList.contains('phase-popped')`)
    await until(() => streaming(201), 'the column plays again')
    await click(`.live-player[data-room-id="201"] [aria-label="暂停直播画面"]`)
    await until(() => !streaming(201), 'paused')

    // Closing the column stops its stream (room:leave → proxy.stop).
    await click('.room-slot[data-room-id="203"] [aria-label="关闭直播间"]')
    await until(() => !streaming(203), 'closing the room closes the stream')
    assert.equal(proxy.streams, 0)
    assert.deepEqual(errors, [])
    console.log('PASS:', JSON.stringify({ cspAndCors: true, failover: true, rendererCannotReachCdn: true, lazy: true, qualities: true,
      onePlaying: true, pauseStops: true, collapseStops: true, offlineThenLive: true, popoutHandover: true, closeStops: true, realDecode: true, upstreamRequests: requests.length, underMainThreadLoad: measures }))
    clearTimeout(timeout); popout.dispose(); win.destroy(); await server.close(); upstream.close(); app.exit(0)
  } catch (error) {
    console.error(error); clearTimeout(timeout)
    if (win && !win.isDestroyed()) { await screenshot('player-failure').catch(() => {}); win.destroy() }
    if (server) await server.close(); if (upstream) upstream.close(); app.exit(1)
  }
})

async function screenshot(name) {
  await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); await delay(250)
  writeFileSync(join(results, name + '.png'), (await win.webContents.capturePage()).toPNG())
}
