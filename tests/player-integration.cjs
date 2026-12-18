// Background: real decoder and persistent view. --desktop adds OS window operations only.
const { app, ipcMain, protocol, screen, webContents, WebContentsView } = require('electron')
const { createServer } = require('node:http')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, until, trapErrors } = require('./support/ui.cjs')
const { generate, generateMp4, liveFlv, liveHls } = require('./flv-fixture.cjs')
// `inDom` runs the page with pictures in the page (option B of docs/plan-video-in-dom-2026-11-26.md) and hands over to
// `research` once the first room plays; the scenario below is the native mode's.
// `hlsFixture`: every room only offers HLS (fMP4 H.264 on two hosts, from tests/flv-fixture.cjs's liveHls).
// `soundOnlyFlv(roomId)`: that room's FLV holds sound alone; 'hls' also offers the same quality over HLS (needs
// `hlsFixture`), 'alone' offers nothing else. Other rooms are untouched.
// `connectionClock`: each FLV connection numbers its tags from its own first picture, as Bilibili's do (see liveFlv).
// `upstreamHook(req, response, roomId, answer)`: true takes the request; `answer()` serves it the usual way later (a
// slow host), from the keyframe current at that moment.
module.exports = async ({ built, dir, url, desktop, research, sourceFactory, roomIds = [201, 202, 203, 204, 205, 206], showWindow = false, behind = false, away = false, unseen = false, round = false, roundFixture = false, hlsFixture = false, soundOnlyFlv, fixture = { width: 320, height: 180, bitrate: 400000 }, inDom = false, liveStatuses = {}, autoplay = true, upstreamHook, connectionClock = false }) => {
  const load = name => require(join(built, `main/${name}.js`))
  const { createLayeredWindow, uiWindow } = load('layered-window'), { PlayerViewService } = load('player-view')
  const { PlaybackCoordinator } = load('playback'), { StreamProxy, EmptyLiveStreamError, StreamUnplayableError } = load('stream-proxy')
  const { PopoutService } = load('popout'), { createPopoutWindow, createOverlayWindow } = load('overlay-window')
  // The checks player-runtime.ts makes on the player IPC, the same code rather than a copy.
  const gates = load('player-gates'), switchInFlight = new Map(), playbackClients = new Set()
  const { OverlayService } = load('overlay')
  const primaryRoomId = roomIds[0]
  // The face is opaque on purpose: the wall draws it blurred behind a picture until the picture plays.
  const face = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#f8a"/></svg>').toString('base64')
  const room = { roomId: primaryRoomId, shortId: 0, anchorUid: 789, anchorName: '测试主播', anchorFace: face, title: '本地视频', liveStatus: round ? 2 : 1, historyBefore: 1, superChats: [] }
  const rooms = new Map(roomIds.map(id => [id, { ...room, roomId: id, anchorName: `测试主播 ${id}`, connectionState: 'connected', ...(liveStatuses[id] === undefined ? {} : { liveStatus: liveStatuses[id] }) }]))
  if (!research && !desktop && !round) {
    // A cancelled close keeps the same playback session. Other tiles never extend a removed tile's lifetime.
    const host = createLayeredWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    const view = new PlayerViewService({ preload: '', load() {}, room: id => ({ ...room, roomId: id }), publish() {} })
    const tile = roomId => ({ id: 'test' + roomId, roomId, activate: true, variant: 'column', visible: true, bounds: { x: 0, y: 0, width: 640, height: 360 } })
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
    try {
      await host.loadURL('data:text/html,<title>test</title>')
      view.setDomHost(host.webContents)
      view.attach(host, [tile(42)])
      host.once('close', event => event.preventDefault())
      const before = view.state(42)
      host.close()
      await delay(420)
      assert.ok(!host.isDestroyed() && view.canStream(42))
      assert.deepEqual(view.state(42), before)
      view.attach(host, [tile(43), tile(44)])
      view.detach(host, 'test43')
      for (let i = 0; i < 8; i++) { await delay(80); view.observe(44) }
      assert.ok(!view.playbackState().rooms.some(item => item.roomId === 43))
      view.detach(host, 'test42'); await delay(40); view.attach(host, [tile(42)])
      await delay(280)
      assert.ok(view.playbackState().rooms.some(item => item.roomId === 42))
      host.close()
      await until(() => !view.playbackState().rooms.length, 'closed window releases every player')
    } finally { view.dispose(); if (!host.isDestroyed()) host.destroy() }
  }
  const offscreen = !showWindow
  const displays = () => showWindow && process.platform === 'darwin'
    ? { workAreas: screen.getAllDisplays().map(display => display.workArea), primary: screen.getPrimaryDisplay().workArea }
    : { workAreas: [{ x: 0, y: 0, width: 1920, height: 1080 }], primary: { x: 0, y: 0, width: 1920, height: 1080 } }
  let joins = 0
  const joinFlags = [], wallOnlyCalls = [], leaveCalls = []
  const broadcast = (channel, value) => { for (const contents of webContents.getAllWebContents()) if (!contents.isDestroyed()) contents.send(channel, value) }
  const roomConnections = new Map()
  const sourceReads = new Map()
  const channels = [], checks = [], upstream = createServer((req, response) => {
    const path = new URL(req.url,'http://localhost').pathname, roomId = Number(path.startsWith('/hls') ? path.split('/')[2] : path.split('/').at(-1))
    roomConnections.set(roomId, (roomConnections.get(roomId) ?? 0) + 1)
    let closed = false
    connections++; active++; response.once('close', () => { closed = true; active-- })
    const answer = () => {
      // Answered late by a hook: a client that has gone meanwhile gets nothing (the live source would pump on forever).
      if (closed) return
      if (path.startsWith('/hls')) { hlsHosts.push(path.split('/')[1]); hls.serve(path, response); return }
      if(path.startsWith('/round/')) {
        const requested=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''),start=requested?Number(requested[1]):0,end=requested?.[2]?Math.min(Number(requested[2]),mp4.length-1):mp4.length-1
        response.writeHead(requested?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(requested?{'Content-Range':`bytes ${start}-${end}/${mp4.length}`}:{})});response.end(mp4.subarray(start,end+1));return
      }
      liveReads.set(roomId, (liveReads.get(roomId) ?? 0) + 1)
      response.writeHead(200, { 'Content-Type': 'video/x-flv' }); (soundOnlyFlv?.(roomId) ? serveSound : serve)(response)
    }
    if (upstreamHook?.(req, response, roomId, answer)) return
    answer()
  })
  let win, views, popout, overlay, overlayWindow, serve, serveSound, mp4, hls, port, connections = 0, active = 0
  const hlsHosts = [], hlsLog = [], liveReads = new Map()
  let popoutOpenFails = false, popoutCloseFails = false
  // Option B: the main process's side of a page that hosts its own pictures (src/main/player-dom.ts), and switches a
  // scenario can flip to make the picture window fail at either step.
  let domHost, popoutChild
  const leases = [], proxyRequests = new Map(), faults = { popoutIpc: false, popoutWindow: false, emptyLive: false, unplayable: undefined }
  // 回看: a scenario that records a room says what its recording holds (as the recorder service would) and where to read it.
  let shiftSource, recordings = [], shifts = []
  // 回到最新: the room's recording connection, held in memory, as recorder.liveTap gives it to player-runtime.ts.
  let tapSource
  const shiftAsked = [], shiftFrames = [], shiftLoads = []
  const recorderSnapshot = () => ({ settings: { qn: 10000, splitMinutes: 0, autoRooms: [] }, folder: '', defaultFolder: '', recordings, shifts })
  const playback = new PlaybackCoordinator(current => {
    leases.splice(0, leases.length, ...current); const owners = current.map(l => l.owner); proxy.retainOwners(owners); reads.retain()
    gates.dropSwitches(switchInFlight, owners)
    broadcast('player:changed', owners)
  })
  const reads = new (load('shift-playback').ShiftPlayback)({
    source: (id, tape) => shiftSource?.(id, tape), active: (id, owner) => views.canStream(id) && playback.canPlay(id, owner),
    state: id => views.uiState(id)?.shift,
  })
  const shift = {
    source: read => { shiftSource = read }, asked: shiftAsked, frames: shiftFrames, loads: shiftLoads,
    tell: (list, timelines) => {
      recordings = list; shifts = timelines
      if (!win.isDestroyed()) win.webContents.send('recorder:changed', recorderSnapshot())
      views.publishTimelines(shifts, win)
    },
  }
  const proxy = new StreamProxy({ requirePrepared: true, userAgent: sourceFactory ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36' : 'fixture', canPlay: (id, owner) => views.canStream(id) && playback.canPlay(id, owner),
    maxStreams: () => views.streamLimit, liveTap: (...args) => tapSource?.(...args),
    fetch: async (address, options) => { const response = await fetch(address, options); if (round) console.log('ROUND CDN', response.status, options.headers.Range ?? '', response.headers.get('content-range')); return response },
    playInfo: async (roomId, qn, decoders) => {
      sourceReads.set(roomId, (sourceReads.get(roomId) ?? 0) + 1)
      if (faults.emptyLive) throw new EmptyLiveStreamError({ playurl: { stream: [] } })
      // A room with nothing to play, as the site says it (a password, a closed room, a stream this computer cannot decode).
      if (faults.unplayable) throw new StreamUnplayableError(faults.unplayable.reason, faults.unplayable.message)
      if (sourceFactory) {
        // A research run reads real rooms through bili/stream bundled on its own, with its own copy of the error classes:
        // one with nothing to play is handed on as the proxy's type, so the player stops as it would in the app.
        try { return await sourceFactory(roomId, qn, decoders) }
        catch (error) { throw error && typeof error.reason === 'string' && !(error instanceof StreamUnplayableError) ? new StreamUnplayableError(error.reason, error.message) : error }
      }
      return soundOnlyFlv?.(roomId)
      ? { roomId, qn: 10000, liveStatus: 1, qualities: [{ qn: 10000, name: '1080P 原画' }, { qn: 250, name: '720P 超清' }], codec: 'avc', urls: [`http://127.0.0.1:${port}/live/${roomId}`],
        ...(soundOnlyFlv(roomId) === 'hls' ? { segmented: [{ format: 'hls', container: 'fmp4', codec: 'avc', urls: [`http://127.0.0.1:${port}/hls/${roomId}/index.m3u8`] }] } : {}) } : hlsFixture
      ? { roomId, qn: 250, liveStatus: 1, qualities: [{ qn: 10000, name: '1080P 原画' }, { qn: 250, name: '720P 超清' }], format: 'hls', container: 'fmp4', codec: 'avc', urls: ['hls', 'hls-b'].map(host => `http://127.0.0.1:${port}/${host}/${roomId}/index.m3u8`) } : roundFixture && rooms.get(roomId).liveStatus===2 ? {roomId,qn:64,liveStatus:2,format:'mp4',qualities:[],round:{id:sourceReads.get(roomId),position:.1,syncedAt:Date.now(),duration:5},urls:[`http://127.0.0.1:${port}/round/${roomId}?item=${sourceReads.get(roomId)}`]} : { roomId, qn, liveStatus: 1, qualities: [{ qn: 10000, name: '1080P 原画' }], urls: [`http://127.0.0.1:${port}/live/${roomId}`] } } })
  const handle = (channel, fn) => {
    channels.push(channel)
    ipcMain.handle(channel, async (event, ...args) => {
      try { return { ok: true, data: await fn(event, ...args) } }
      catch (error) { return { ok: false, error: error.message } }
    })
  }
  for (const [channel, fn] of Object.entries({
    'auth:status': () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }),
    'settings:get': () => ({ saveDanmaku: false, blockLotteryDanmaku: true, saveIntervalSeconds: 30, liveMessageLimit: 5000 }),
    // The settings dialog saves through here (E6 switches the picture mode the way a user does).
    'settings:update': (_event, patch) => ({ saveDanmaku: false, blockLotteryDanmaku: true, saveIntervalSeconds: 30, liveMessageLimit: 5000, ...patch }),
    'ledger:get': () => ({ uid: 123, revision: 0, preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }),
    'live:watch': () => [], 'display:update': () => {}, 'history:rooms': () => [],
    'recorder:get': () => recorderSnapshot(),
    // 回看, as player-runtime.ts: where a picture that looks back starts in the room's recording.
    'player:timelines': event => shifts.filter(item => views.roomFor(event.sender) === undefined || item.roomId === views.roomFor(event.sender)),
    'player:shift': (event, id, owner, at, tape) => {
      if (!views.hosts(event.sender, id)) throw Error('播放已停止')
      const start = reads.prepare(id, owner, at, tape)
      shiftAsked.push({ roomId: id, at, startMs: start.startMs, hls: !!start.hls, tape })
      return start
    },
    'player:shift-next': (event, id, owner, tape, start) => {
      if (!views.hosts(event.sender, id)) throw Error('播放已停止')
      return reads.next(id, owner, tape, start)
    },
    // The small picture over the pointer, as player-runtime.ts: one keyframe of the recording.
    'player:shift-frame': async (_event, id, at, tape) => {
      const source = Number.isFinite(at) ? shiftSource?.(id, tape) : undefined
      const frame = source && source.tape === tape ? await load('recorder/shift').shiftFrame(source, Math.max(0, at)) : undefined
      shiftFrames.push({ roomId: id, at, tape, ms: frame?.ms, codec: frame?.codec, bytes: frame?.data.length })
      return frame
    },
    'dynamics:state': () => ({ status: 'off', authors: [], resolving: 0, items: [], authorRead: {}, unread: 0, hasMore: false, full: false }),
    'history:page': () => ({ events: [], before: 1, hasMore: false }),
    'assets:get': () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }),
    'overlay:state': () => overlay ? overlay.state() : ({ open: false }), 'sc-reservation:list': () => [], 'auto-send:state': () => null,
    // One picture per room, as index.ts: the overlay and the picture window take it from each other.
    'overlay:update': (_event, patch) => { const state = overlay.update(patch); if (state.preferences.showVideo && state.roomId !== undefined) popout.roomClosed(state.roomId); return state },
    'overlay:lock': (_event, locked) => overlay.setLocked(locked),
    'overlay:video-preview': (_event, position) => overlay.previewVideoPosition(position),
    'overlay:close': () => overlay.close(),
    'overlay:open': (_event, id) => { const state = overlay.open(id, rooms.get(id).anchorName, 1); if (state.preferences.showVideo) popout.roomClosed(id); return state },
    'lottery:state': (_event, id) => ({ roomId: id, lotteries: [], icon: true, popup: false }), 'auto-send:list': () => [],
    'room:join': (_event, input, wallOnly) => {
      const id = Number(/(?:^|\/)(\d+)\/?$/.exec(input)?.[1])
      if (!rooms.has(id)) throw Error('请输入有效的直播间号或链接')
      joinFlags.push([id, wallOnly === true])
      joins++; return rooms.get(id)
    }, 'room:wall-only': (_event, roomId, on) => { wallOnlyCalls.push([roomId, on]) }, 'room:reconcile': () => [],
    'room:send-config': () => ({ canSend: true, maxLength: 20 }), 'storage:problem': () => undefined,
    'community:following': () => ({ rooms: [202, 203].map(id => ({ roomId: id, uid: id, name: `关注主播 ${id}`, title: '关注直播', liveStatus: 1 })), notLiveCount: 0, fetchedAt: Date.now() }),
    'community:room': (_event, input) => rooms.get(Number(input)),
    'community:room-states': (_event, ids) => ({ rooms: ids.flatMap(id => rooms.has(id) ? [{ roomId: id, anchorName: rooms.get(id).anchorName, title: rooms.get(id).title, liveStatus: rooms.get(id).liveStatus, fetchedAt: Date.now() }] : []), failed: [] }),
    'revenue:catalog': (_event, _id, source) => ({ room, source, wallet: { gold: 100000 }, gifts: [], tabs: [], tiers: [] }),
    // Payments switched on for the fixture account, so the gift and SC buttons behave as they did before the lock.
    'payments:get': () => 1, 'payments:set': (_event, _uid, on) => on ? 1 : null,
    'payments:confirmations': () => ({ review: true, highValue: true }),
    'room:leave': (_event, id) => { leaveCalls.push(id); views.closeRoom(id); playback.stopRoom(id); proxy.stop(id, true); popout.roomClosed(id) },
    'room:refresh': (_event, id) => { proxy.stop(id); views.refresh(id); return rooms.get(id) },
    'player:info': (_event, id, qn, decoders, options) => {
      if (!gates.validAttempt(options) || !playback.canPlay(id, options.owner)) throw Error('播放已停止或选流参数无效')
      return proxy.info(id, qn, decoders, options)
    },
    'player:diagnostics': (_event, id, revision) => proxy.diagnostics(id, revision),
    'player:signal': (_event, id, owner, kind) => proxy.signal(id, owner, kind),
    // Pictures in the page are the default since 2026-11-27; the native scenarios keep testing the way back (option A).
    'player:host': (event, wanted) => domHost.declare(event.sender, inDom ? wanted : false),
    'player:claim': (event, owner, id) => {
      // As player-runtime.ts: only the room's own player may claim, and only while the room is meant to play.
      if (inDom && (!views.hosts(event.sender, id) || !views.canStream(id))) throw Error('播放已停止')
      gates.watchPlayerPage(playbackClients, event.sender, client => playback.releaseClient(client))
      return playback.claim(owner, id, event.sender.id)
    },
    'player:release': (event, owner) => playback.release(owner, event.sender.id),
    'player:view-state': (event, id) => views.state(views.roomFor(event.sender) ?? id), 'player:ui-state': (event, id) => views.uiState(views.roomFor(event.sender) ?? id),
    'player:playback-state': () => views.playbackState(), 'player:playback-mode': (_event, mode) => views.setMode(mode),
    'player:playback-limit': (_event, limit) => views.setLimit(limit),
    'player:mute-all': () => views.muteAll(),
    'player:ui-report': (event, state) => { if (round) console.log('ROUND UI',state.roomId,state.phase,state.message ?? ''); return views.report(event.sender, state) },
    'player:command': (event, command) => {
      const next = gates.gateSwitch(command, { fromWindow: !!uiWindow(event.sender), diagnostics: id => proxy.diagnostics(id),
        canPlay: (id, source) => playback.canPlay(id, source) && views.canStream(id), switchHost: (id, source) => proxy.switchHost(id, source), inFlight: switchInFlight })
      if (next) views.command(event.sender, next)
    },
    // As player-runtime.ts: a window shortcut typed while a picture has the keyboard goes on to the main window.
    'player:key': (event, key) => { const shortcut = views.shortcut(event.sender, key); if (shortcut) win.webContents.send('player:shortcut', shortcut) },
    // As player-runtime.ts: one frame of a room's native picture for a transition. The native scenario below runs with
    // view transitions off and never asks; the A/B experiments (tests/research/video-in-dom) run with them on.
    'player:still': (event, id) => uiWindow(event.sender) ? views.still(id).catch(() => undefined) : undefined,
    'player:attach': (event, spec) => views.attach(uiWindow(event.sender), spec),
    'player:detach': (event, id) => views.detach(uiWindow(event.sender), id),
    'popout:state': () => popout.state(), 'popout:open': (_event, id) => {
      if (popoutOpenFails || faults.popoutIpc) throw Error('模拟小窗打开失败')
      overlay.yieldPicture(id)
      return popout.open({ roomId: id, title: rooms.get(id).anchorName, liveStatus: 1 })
    },
    'popout:close': () => { if (popoutCloseFails) throw Error('模拟小窗收回失败'); return popout.close() }, 'window:fullscreen': () => false,
  })) handle(channel, fn)
  const preload = join(built, 'preload/index.js')
  const renderers = new Set()
  const watch = contents => {
    checks.push(trapErrors(contents))
    renderers.add(contents)
    contents.once('destroyed', () => renderers.delete(contents))
  }
  try {
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve)); port = upstream.address().port
    protocol.handle('kaleido-stream', request => {
      const id = Number(new URL(request.url).pathname.split('/')[1])
      // 回看, as player-runtime.ts: the recording, read from its files.
      const { parseShiftUrl } = load('recorder/shift'), back = parseShiftUrl(request.url)
      if (back) {
        if (back.what !== 'stream') shiftLoads.push({ roomId: back.roomId, what: back.what, t: back.t, part: back.part, bytes: back.what === 'piece' ? back.to - back.from : undefined })
        return reads.answer(back, request.signal)
      }
      proxyRequests.set(id, (proxyRequests.get(id) ?? 0) + 1)
      return proxy.handle(request)
    })
    views = new PlayerViewService({ preload, offscreen, room: id => rooms.get(id),
      load: view => { watch(view.webContents); void view.webContents.loadURL(url + '#player') },
      publish: state => { for (const c of webContents.getAllWebContents()) if (!c.isDestroyed() && views.roomFor(c) === undefined) c.send('player:view-changed', state) },
      publishPlayback: state => broadcast('player:playback-changed', state) })
    popout = new PopoutService({ file: join(dir, 'player-popout.json'),
      displays,
      createWindow: bounds => createPopoutWindow(bounds, { offscreen, preload, load: view => { watch(view.webContents); void view.loadURL(url + '#popout') } }),
      publish: state => broadcast('popout:changed', state) })
    overlay = new OverlayService({ file: join(dir, 'player-overlay.json'),
      displays,
      shortcuts: { register: () => true, unregister: () => {} },
      createWindow: bounds => (overlayWindow = createOverlayWindow(bounds, { offscreen, preload, load: view => { watch(view.webContents); void view.loadURL(url + '#overlay') } })),
      publish: state => { if (win && !win.isDestroyed()) win.webContents.send('overlay:changed', state) },
      // As index.ts: in option B the main page's page for the overlay's picture becomes a view under the messages.
      pictureView: contents => { watch(contents); return new WebContentsView({ webContents: contents }) } })
    win = createLayeredWindow({ show: showWindow && !behind && !unseen, width: 1100, height: 820, ...(unseen ? { opacity: 0, focusable: false, hasShadow: false } : {}), webPreferences: {
      preload, additionalArguments: ['--kaleido-main-ui'], contextIsolation: true, sandbox: true, offscreen, backgroundThrottling: false,
      disableHtmlFullscreenWindowResize: !desktop,
    } })
    watch(win.webContents)
    // hls.js's own recoveries (logged by LivePlayer at debug level) tell a clean start from one that had to retry.
    win.webContents.on('console-message', event => { if (event.message.startsWith('[player] hls')) hlsLog.push(event.message.slice(0, 200)) })
    // On a desktop the window must stay drawn, and Chromium stops drawing a window that is covered entirely (E1 lost runs
    // to it on 2026-11-27). `behind`: the caller has turned that detection off (video-in-dom.cjs does by default), so the
    // window opens without taking the focus and stays wherever the user's own windows leave it, drawn even when covered.
    // Otherwise it is kept above ordinary windows; the picture window and the overlay stay above it.
    // Shown without activation a window still opens above the others, and E3's is nearly the size of the screen
    // (2026-12-01: it covered what the user was working in). `away` places it beyond the right edge of every display
    // before it is shown, and keeps it there when a scenario resizes or centres it: drawn, never seen.
    // `unseen` (macOS, where a window cannot be put off the desktop): on a display and drawn, with nothing of it to see
    // or to click, and never given the focus.
    if (showWindow && unseen) {
      if (win.getOpacity() !== 0) throw new Error('The unseen window is not transparent; not shown')
      win.setIgnoreMouseEvents(true)
      win.setAlwaysOnTop(true, 'floating')
      win.showInactive()
    }
    else if (showWindow && behind && !away) win.showInactive()
    else if (showWindow && behind) {
      const { screen } = require('electron')
      const beyond = () => { const edge = Math.max(...screen.getAllDisplays().map(display => display.bounds.x + display.bounds.width)); win.setPosition(edge + 200, 0) }
      win.center = beyond
      beyond()
      win.showInactive()
      beyond()
    }
    // On macOS, native-view tests focus the window after load instead; DOM tests keep it above ordinary windows.
    else if (desktop && showWindow && !unseen && (process.platform !== 'darwin' || inDom)) win.setAlwaysOnTop(true, 'floating')
    const { createDomPlayerHost } = load('player-dom')
    domHost = createDomPlayerHost({ window: () => win, playerView: views, playback, popout, overlay })
    // As app-window.ts: the one window the page may open is its own picture window.
    win.webContents.setWindowOpenHandler(details => (!faults.popoutWindow && domHost.windowOpen(details)) || { action: 'deny' })
    win.webContents.on('did-create-window', (child, details) => { popoutChild = child; watch(child.webContents); child.once('closed', () => { if (popoutChild === child) popoutChild = undefined }); domHost.adopt(child, details) })
    // As app-lifecycle.ts does on a reload. Only here: the native scenario below was written without it.
    if (inDom) win.webContents.on('did-navigate', () => proxy.dispose())
    const ui = page(win.webContents)
    const wallPixel = roomId => ui.evaluate(`(()=>{const tile=document.querySelector('.wall-tile[data-room-id="${roomId}"]'),r=(tile.querySelector('.live-player-stage')??tile).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:1,height:1}})()`)
    // The suite owns its storage; use one renderer load instead of clearing and bootstrapping it twice.
    if (!url.startsWith('file:')) await win.webContents.session.clearStorageData({ origin: new URL(url).origin, storages: ['localstorage'] })
    await win.loadURL(url)
    if (desktop && showWindow && !unseen && !inDom && process.platform === 'darwin') {
      win.show()
      app.focus({ steal: true })
      win.focus()
      await until(() => win.isVisible() && win.isFocused(), 'visible and focused macOS desktop fixture window')
      win.webContents.focus()
    }
    // The follow card would pop out over the players in the top-right corner; it reads this after the guide closes.
    await ui.evaluate('localStorage.setItem("followEgg.seen.v1","1");void 0')
    if (inDom) {
      // The page reads the switch once, when it starts.
      await ui.evaluate('localStorage.setItem("player.inDom.v1","on");void 0')
      const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
      win.webContents.reload(); await loaded
      await until(() => domHost.host === win.webContents, 'the page hosts its pictures')
    }
    await ui.wait('document.querySelector(".account-name")')
    await ui.click('.tour-skip'); await ui.wait('!document.querySelector(".tour")')
    await ui.evaluate('document.startViewTransition=undefined;void 0')
    // What follows checks one voice among several pictures; a new install starts with independent voices.
    assert.equal(views.playbackState().mode, 'multi-mix', 'a new install starts in 多画面 · 多声音')
    await ui.evaluate('window.api.player.setMode("multi-single").then(()=>true)')
    const encoded=await ui.evaluate(generate(fixture))
    serve = liveFlv(encoded, { connectionClock }); serveSound = liveFlv(encoded, { picture: false, connectionClock })
    if(roundFixture)mp4=generateMp4(encoded,require(join(built,'mp4-generator.cjs')).default)
    if (hlsFixture) hls = liveHls(encoded, require(join(built, 'mp4-generator.cjs')).default)
    await ui.fill('.join-form input', String(primaryRoomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(".player-toggle")')
    if (inDom) {
      const context = { win, views, ui, host: ui, broadcast, rooms, playback, proxy, popout, overlay, overlayWindow: () => overlayWindow, domHost, popoutChild: () => popoutChild,
        roomConnections, sourceReads, proxyRequests, leases, faults, port, fixture, encoded, setMp4: value => { mp4 = value }, upstreamActive: () => active, checks, dir, built,
        liveReads, hls: hls && { requests: hls.requests, hosts: hlsHosts, log: hlsLog },
        shift, liveTap: read => { tapSource = read } }
      if (autoplay) {
        await ui.click('.player-toggle')
        await until(() => views.uiState(primaryRoomId)?.phase === 'playing', 'real video playing in the page', sourceFactory ? 90000 : 8000)
        await until(() => ui.evaluate('(()=>{const v=document.querySelector(".player-source video");return Boolean(v&&v.videoWidth>0&&v.currentTime>0)})()'), 'first video frame in the page', sourceFactory ? 90000 : 8000)
      }
      await research(context)
      return
    }
    await ui.click('.player-toggle')
    if (round) {
      const deadline = Date.now()+110000
      while ((!views.contents || views.uiState()?.phase !== 'playing') && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,100))
      assert.equal(views.uiState()?.phase,'playing',JSON.stringify(views.uiState()))
    } else await until(() => views.contents && views.uiState()?.phase === 'playing', 'real video playing', sourceFactory ? 90000 : 8000).catch(error => {
      throw new Error(`${error.message}: ${JSON.stringify({ windowVisible: win.isVisible(), state: views.state(primaryRoomId), ui: views.uiState(primaryRoomId), connections })}`)
    })
    const host = page(views.contents)
    const firstVideoReady = `document.querySelector("video").videoWidth${sourceFactory || roundFixture ? '>0' : `===${fixture.width}`} && document.querySelector("video").currentTime>0`
    await until(() => host.evaluate(firstVideoReady).then(Boolean), 'first video frame', sourceFactory ? 90000 : 8000)
    await host.evaluate('window.originalVideo=document.querySelector("video");void 0')
    const id = views.contents.id
    if (research) { await research({ win, views, ui, host, broadcast, rooms, playback, proxy, roomConnections, sourceReads, overlay, overlayWindow: () => overlayWindow, shift, fixture, encoded, dir, built, port }); return }
    let initial = roomConnections.get(201)
    const same = async label => {
      assert.equal(views.contentsFor(201).id, id, label + ': same renderer')
      assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true, label + ': same video')
      assert.equal(roomConnections.get(201), initial, label + ': same upstream')
    }
    const visible = () => win.contentView.children.find(view => view.webContents?.id === id)?.getVisible() === true
    const readsBeforeRefresh = sourceReads.get(201)
    const volumeBeforeRefresh = await host.evaluate('document.querySelector("video").volume')
    await ui.click('[aria-label="刷新直播间连接"]')
    await until(() => roomConnections.get(201) > initial && views.uiState(201)?.phase === 'playing', 'room refresh reconnects video')
    await host.wait('document.querySelector("video").currentTime>0')
    assert.equal(sourceReads.get(201), readsBeforeRefresh + 1, 'refresh requests a fresh source even inside the cache TTL')
    assert.equal(await host.evaluate('document.querySelector("video").volume'), volumeBeforeRefresh)
    initial = roomConnections.get(201)
    await same('refresh preserves renderer and video')
    const startTime = await host.evaluate('document.querySelector("video").currentTime')
    // Native decoding can lead the React chrome, the column entrance and the fade of the stage's black cover. Sample
    // pixels after every finite animation in the column has ended.
    await ui.wait('document.querySelector(".player-surface.is-active .live-player.phase-playing") && !document.querySelector(".room-column").getAnimations({subtree:true}).some(a=>a.playState==="running"&&a.effect.getComputedTiming().iterations!==Infinity)')
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    const center = await ui.evaluate('(()=>{const r=document.querySelector(".live-player-stage").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:1,height:1}})()')
    assert.equal((await ui.capture(center)).toBitmap()[3], 0, 'upper UI leaves video transparent')
    // The focus transition moves one captured frame of the picture; a room without a player has none. The frame is
    // the picture alone: this view is not the video's shape, and a frame with its letterbox would show the picture
    // smaller than it really is wherever the frame is fitted next.
    const still = await views.still(201), stillSize = require('electron').nativeImage.createFromDataURL(still ?? '').getSize()
    const shape = await host.evaluate('(()=>{const v=document.querySelector("video"),b=v.getBoundingClientRect();return {video:v.videoWidth/v.videoHeight,view:b.width/b.height}})()')
    assert(still?.startsWith('data:image/jpeg;base64,') && stillSize.width > 1 && stillSize.width <= 1280 && stillSize.height > 1, `a showing picture yields one frame: ${JSON.stringify(stillSize)}`)
    assert(Math.abs(shape.video - shape.view) > 0.2, `the view must differ from the video for this check to mean anything: ${JSON.stringify(shape)}`)
    assert(Math.abs(stillSize.width / stillSize.height - shape.video) < 0.02, `the frame has the video's shape, not the view's: ${JSON.stringify({ stillSize, shape })}`)
    assert.equal(await views.still(999), undefined)
    await ui.click('.composer-toggle')
    await ui.wait('document.querySelector(".composer-reveal").getBoundingClientRect().height<1')
    await same('collapsing composer')
    await ui.click('.composer-toggle'); await ui.settled('.composer')
    await same('expanding composer')
    const columnWindowBounds = win.getBounds()
    await win.webContents.executeJavaScript('document.querySelector(".player-surface [aria-label=全屏]").click()', true)
    await ui.wait('document.querySelector(".live-player-stage:fullscreen [aria-label=画面增强]")')
    await until(() => views.state(201).variant === 'column' && views.state(201).fullscreen === true, 'column fullscreen protocol')
    assert.equal(await ui.evaluate('document.querySelector(".live-player-stage:fullscreen [aria-label=画面增强]").disabled'), false)
    const [fullscreenWidth, fullscreenHeight] = win.getContentSize()
    assert.deepEqual(views.contentsView(201).getBounds(), { x:0, y:0, width:fullscreenWidth, height:fullscreenHeight }, 'fullscreen picture fills the native content view')
    await same('column fullscreen')
    // The rest of the page is hidden under a fullscreen picture, by a class on the root (playerFullscreen.ts) rather than
    // a `:has()` on the body; the picture and its controls stay visible.
    const pageHiddenUnder = () => ui.evaluate(`[document.documentElement.classList.contains('player-fullscreen'),getComputedStyle(document.querySelector('#root')).visibility,getComputedStyle(document.fullscreenElement??document.querySelector('.live-player-stage')).visibility]`)
    assert.deepEqual(await pageHiddenUnder(), [true, 'hidden', 'visible'], 'the page is hidden under the fullscreen picture')
    await ui.click('[aria-label="退出画面全屏"]')
    await ui.wait('!document.fullscreenElement && !document.querySelector("[aria-label=画面增强]")')
    assert.deepEqual(await pageHiddenUnder(), [false, 'visible', 'visible'], 'the page is back after fullscreen')
    await until(() => views.state(201).fullscreen === false, 'column fullscreen exit protocol')
    await same('column fullscreen exit')
    if (!desktop) {
      assert.equal(win.isVisible(), false, 'background fullscreen never opens a desktop window')
      assert.deepEqual(win.getBounds(), columnWindowBounds, 'background fullscreen leaves OS window bounds unchanged')
    }
    await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus'); await same('focus')
    // 超分: a menu in two levels. The first names the ways of enhancing (and off); opening one shows that way's own three
    // strengths beside it, so the strength of one says nothing about the other. Off until chosen, off again after leaving
    // focus, and nothing is kept. Whether the graphics card can do it is its own question: either it runs and says
    // what it does, or the original picture stays.
    const enhancement = () => views.uiState()?.enhancement
    const menu = 'button[aria-label=画面增强]', outer = '.enhancement-menu:not(.enhancement-submenu):popover-open', inner = '.enhancement-submenu:popover-open'
    const press = async keyCode => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode }); await new Promise(done => setTimeout(done, 30)) }
    const inside = selector => ui.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })()`)
    const pickEnhancement = async value => {
      if (!await ui.evaluate(`!!document.querySelector('${outer}')`)) await ui.click(menu)
      await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
      if (value === 'off') { await ui.click(`${outer} > [data-enhance=off]`); return }
      await ui.click(`${outer} > [data-enhance-way=${value.split(':')[0]}]`)
      await ui.wait(`document.querySelector('${inner}')?.dataset.positioned === '' && document.querySelector('${inner} [data-enhance="${value}"]')`)
      await ui.click(`${inner} [data-enhance="${value}"]`)
      await ui.wait(`!document.querySelector('${outer}') && !document.querySelector('${inner}')`)
    }
    await ui.wait(`document.querySelector("${menu}")?.dataset.value === "off" && document.querySelector("${menu}").textContent === "超分：关"`)
    assert.equal(await ui.evaluate('!!document.querySelector("[aria-label=增强强度]") || !!document.querySelector("select[aria-label=画面增强]")'), false, 'no second control for the strength')
    // The first level: off, and the two ways, each saying what it is. Nothing is chosen by opening it.
    await ui.click(menu); await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
    assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${outer} > button')].map(b => [b.getAttribute('role'), b.textContent, b.getAttribute('aria-checked'), b.getAttribute('aria-haspopup')])`), [
      ['menuitemradio', '关', 'true', null], ['menuitem', '轻量增强放大加锐化，显卡负担小', null, 'menu'], ['menuitem', '动漫超分先修复噪点和糊边，需要时再放大', null, 'menu']])
    assert.equal(await ui.evaluate(`!!document.querySelector('${inner}')`), false, 'the strengths are not there until a way is opened')
    assert.equal(await inside(outer), true, 'the menu is inside the window')
    // Opening a way shows its own three strengths beside it; opening the other replaces them with that one's.
    await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner}')?.dataset.positioned === ''`)
    assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${inner} > button')].map(b => [b.dataset.enhance, b.textContent, b.getAttribute('aria-checked')])`), [
      ['anime:low', '弱柔和修复，模型最小', 'false'], ['anime:medium', '中修复', 'false'], ['anime:high', '强高质量修复，显卡占用最高', 'false']])
    assert.equal(await inside(inner), true, 'the second level is inside the window')
    assert.equal(await ui.evaluate(`(() => { const a = document.querySelector('${outer}').getBoundingClientRect(), b = document.querySelector('${inner}').getBoundingClientRect(); return b.left >= a.right - 1 || b.right <= a.left + 1 })()`), true, 'beside the first level, not over it')
    assert.equal(enhancement()?.mode ?? 'off', 'off', 'nothing is chosen by opening the levels')
    // The control's own description stays away while its menu is open: over the control it would cover the items.
    // The pointer on an item is inside the described element in the page, and somewhere else on screen.
    const tipOpen = () => ui.evaluate('!!document.querySelector(".app-tooltip:popover-open")')
    const centre = selector => ui.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
    for (const selector of [`${outer} > [data-enhance-way=clarity]`, `${inner} > button`, menu]) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 }); await ui.frames()
      win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(selector) }); await new Promise(done => setTimeout(done, 500))
      assert.equal(await tipOpen(), false, `no description over the open menu (pointer on ${selector})`)
      assert.equal(await ui.evaluate(`!!document.querySelector('${menu}').closest('.enhancement-control').getAttribute('title')`), false, 'and the browser gets no title to draw its own bubble from')
    }
    await ui.wait(`document.querySelector('${outer}') && document.querySelector('${inner}')`, 'moving over the items closes nothing')
    await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner} [data-enhance="anime:low"]')`)
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
    if (process.env.KALEIDO_UI_SHOTS) await require('./support/shots.cjs')(ui, 'enhancement-menu')
    await ui.click(`${outer} > [data-enhance-way=clarity]`); await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:low"]')`)
    assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${inner} > button')].map(b => b.dataset.enhance)`), ['clarity:low', 'clarity:medium', 'clarity:high'])
    // With a real mouse: pointing at a way opens its strengths, and clicking it then leaves them open with the focus
    // inside, however often. The press light-dismisses the inner level (the item's nearest open popover is the outer
    // one), which el.click() above never does: each click used to close or open the strengths in turn.
    const mouseClick = async selector => {
      const point = await centre(selector)
      win.webContents.sendInputEvent({ type: 'mouseMove', ...point }); await ui.frames()
      win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
      await ui.frames(); await ui.frames()
    }
    await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').focus()`)
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${outer} > [data-enhance-way=anime]`) })
    await ui.wait(`document.querySelector('${inner} [data-enhance="anime:low"]')`, 'pointing at a way opens its strengths')
    assert.equal(await ui.evaluate(`document.activeElement?.dataset.enhanceWay`), 'anime', 'pointing does not take the focus')
    for (const round of [1, 2]) {
      await mouseClick(`${outer} > [data-enhance-way=anime]`)
      assert.equal(await ui.evaluate(`!!document.querySelector('${inner} [data-enhance="anime:low"]') && document.querySelector('${inner}').contains(document.activeElement)`), true,
        `a real click on a way leaves its strengths open with the focus inside (click ${round})`)
    }
    // Pointing at the other way afterwards shows its strengths; the menu stays open.
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${outer} > [data-enhance-way=clarity]`) })
    await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:low"]') && document.querySelector('${outer}')`)
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
    // The keyboard: Esc closes the second level and leaves the first; → opens it again with the focus inside; ← goes back.
    await press('Escape'); await ui.wait(`!document.querySelector('${inner}') && document.querySelector('${outer}')`)
    await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').focus()`)
    await press('Right'); await ui.wait(`document.querySelector('${inner}')?.contains(document.activeElement)`)
    await press('Left'); await ui.wait(`!document.querySelector('${inner}') && document.activeElement?.dataset.enhanceWay === 'anime'`)
    await press('Escape'); await ui.wait(`!document.querySelector('${outer}')`)
    assert.equal(enhancement()?.mode ?? 'off', 'off', 'closing it chooses nothing')
    await pickEnhancement('anime:medium')
    await until(() => enhancement()?.mode === 'anime' && enhancement()?.strength === 'medium' && ['active', 'unavailable'].includes(enhancement()?.status), 'the enhancement settled')
    await ui.wait(`document.querySelector("${menu}").dataset.value === "anime:medium" && document.querySelector("${menu}").textContent === "动漫超分 · 中"`)
    // Opened again it says what is on: the way carries its strength, and that strength is the checked one inside.
    await ui.click(menu); await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
    assert.equal(await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').textContent`), '动漫超分当前：中')
    await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner} [data-enhance="anime:medium"]')?.getAttribute('aria-checked') === 'true'`)
    await ui.click(`${outer} > [data-enhance-way=clarity]`); await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:medium"]')?.getAttribute('aria-checked') === 'false'`)
    await press('Escape'); await press('Escape'); await ui.wait(`!document.querySelector('${outer}')`)
    const ran = enhancement().status === 'active'
    if (ran) {
      assert.match(enhancement().message, /^(已降档：)?(柔和修复|修复|高质量修复|锐化|放大 \+ 锐化)( \+ 2 倍放大)?$/, 'the bar says what is being done, not what it costs')
      assert.match(enhancement().detail, /修复.*\d+×\d+/, 'what is being done and at which size, for the hover text')
      const shown = () => host.evaluate('[getComputedStyle(document.querySelector("canvas.enhanced-video")).visibility, getComputedStyle(document.querySelector("video")).visibility]')
      await host.wait('getComputedStyle(document.querySelector("canvas.enhanced-video")).visibility === "visible" && getComputedStyle(document.querySelector("video")).visibility === "hidden"')
      // Held down, the original picture shows and says so; let go, the processed one is back without being set up again.
      const compare = '.variant-focus .compare-original'
      await ui.wait(`document.querySelector('${compare}')?.getAttribute('aria-pressed') === 'false'`)
      const point = await ui.evaluate(`(() => { const r = document.querySelector('${compare}').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
      win.webContents.sendInputEvent({ type: 'mouseMove', ...point }); win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
      await until(() => views.uiState()?.comparing === true, 'holding the control shows the original')
      await ui.wait(`document.querySelector('${compare}').getAttribute('aria-pressed') === 'true' && document.querySelector('.variant-focus .compare-tag')?.textContent === '原画'`)
      assert.deepEqual(await shown(), ['hidden', 'visible'], 'the original picture is on screen while held')
      assert.equal(enhancement().status, 'active', 'the enhancement goes on behind it')
      if (process.env.KALEIDO_UI_SHOTS) await require('./support/shots.cjs')(ui, 'enhancement-compare')
      win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
      await until(() => !views.uiState()?.comparing, 'letting go ends it')
      await ui.wait(`document.querySelector('${compare}').getAttribute('aria-pressed') === 'false' && !document.querySelector('.variant-focus .compare-tag')`)
      assert.deepEqual(await shown(), ['visible', 'hidden'], 'the processed picture is back')
    } else {
      await ui.wait('document.querySelector(".enhancement-control [role=status]")?.textContent === "已回退原画"')
      assert.equal(await ui.evaluate('!!document.querySelector(".compare-original")'), false, 'nothing to compare when nothing is processed')
    }
    if (!ran) assert.match(enhancement().detail, /（.+），可重选再试/, 'says why')
    console.log(`PASS: 超分 ${ran ? `ran on this graphics card: ${enhancement().message}` : `is not available in this session and the original picture stayed (${enhancement().detail})`}`)
    await pickEnhancement('anime:high')
    await until(() => enhancement()?.strength === 'high' && ['active', 'unavailable'].includes(enhancement()?.status), 'the strength applies')
    if (ran) assert.match(enhancement().detail, /高质量修复|已自动降档/)
    assert.equal(await ui.evaluate(`(()=>{const bar=document.querySelector('.variant-focus .live-player-bar'),bounds=bar.getBoundingClientRect();return [...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).every(el=>{const r=el.getBoundingClientRect();return r.left>=bounds.left-.5 && r.right<=bounds.right+.5})})()`), true, 'the controls still fit the bar with the way, its strength and the status shown')
    if (process.env.KALEIDO_UI_SHOTS) { win.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 320, y: 420 }); await require('./support/shots.cjs')(ui, 'enhancement-controls') }
    // The other way is chosen with a strength of its own: 强 of the one is not carried over.
    await pickEnhancement('clarity:low')
    await until(() => enhancement()?.mode === 'clarity' && enhancement()?.strength === 'low', 'each way has its own strength')
    // Leaving focus switches it off, and coming back does not start it again: nothing heavy loads during the move.
    await ui.click('.focus-exit'); await until(() => views.state().variant === 'column' && enhancement()?.mode === 'off', 'leaving focus stops the enhancement')
    await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus again')
    await ui.wait(`document.querySelector("${menu}")?.dataset.value === "off"`)
    await new Promise(resolve => setTimeout(resolve, 300))
    assert.deepEqual([enhancement()?.mode, enhancement()?.status], ['off', 'off'], 'still off in focus until chosen again')
    assert.equal(await ui.evaluate('localStorage.getItem("player.enhancementStrength.v1")'), null, 'nothing about it is stored')
    await pickEnhancement('clarity:medium')
    await until(() => enhancement()?.mode === 'clarity' && enhancement()?.strength === 'medium', 'on again')
    await pickEnhancement('off')
    await until(() => enhancement()?.status === 'off' && enhancement()?.mode === 'off', 'switched off')
    await host.wait('getComputedStyle(document.querySelector("video")).visibility === "visible"')
    // 补帧 (experimental): off until chosen, runs together with 超分 as one chain, off again after leaving focus. Whether the
    // graphics card can do it is its own question, as with 超分.
    const interpolation = () => views.uiState()?.interpolation
    await ui.wait('document.querySelector("[aria-label=补帧]")?.value === "off"')
    assert.match(await ui.evaluate('document.querySelector(".interpolation-control").title'), /补帧 ×2（实验），显卡占用较高/, 'the price is in the hover text before it is switched on')
    await pickEnhancement('clarity:medium')
    await until(() => enhancement()?.mode === 'clarity', '超分 on first')
    await ui.fill('[aria-label=补帧]', 'on', 'HTMLSelectElement')
    // Running, both report the one chain; once it has failed, 超分 reports for itself.
    await until(() => interpolation()?.on && enhancement()?.mode === 'clarity' && (interpolation()?.status === 'active' ? enhancement()?.status === 'active'
      : interpolation()?.status === 'unavailable' && ['active', 'unavailable'].includes(enhancement()?.status)), '补帧 settled with 超分 still chosen')
    await ui.wait('document.querySelector("button[aria-label=画面增强]").dataset.value === "clarity:medium"')
    const interpolated = interpolation().status === 'active'
    if (interpolated) {
      assert.match(interpolation().detail, /^补帧 ×2（实验）：\d+×\d+.*每帧同步超分/)
      assert.match(enhancement().detail, /^(锐化|Lanczos).*与补帧同开/, 'the hover text of 超分 is about 超分, not a copy of the one of 补帧')
      await host.wait('getComputedStyle(document.querySelector("canvas.enhanced-video")).visibility === "visible" && getComputedStyle(document.querySelector("video")).visibility === "hidden"')
    } else {
      // The chain could not run: 补帧 says why, and 超分 is handed back to run by itself. Without a graphics card that
      // fails for its own reason and the original picture stays; when it runs (a 60-frame stream on a 60 Hz display),
      // its picture is the one on screen and 对比 is offered, by one rule, and 补帧 does not claim the original is back.
      assert.match(interpolation().detail, /^补帧不可用，超分改为单独运行（.+），可重选再试/, 'says why, and that 超分 is handed back')
      if (enhancement().status === 'active') {
        assert.match(enhancement().detail, /^(锐化|Lanczos)/, '超分 reports for itself again')
        await host.wait('getComputedStyle(document.querySelector("canvas.enhanced-video")).visibility === "visible" && getComputedStyle(document.querySelector("video")).visibility === "hidden"')
        await ui.wait('document.querySelector(".variant-focus .compare-original")')
        await ui.wait('document.querySelector(".interpolation-control [role=status]")?.textContent === "不可用"')
      } else {
        assert.match(enhancement().detail, /^画面增强不可用/, '超分 reports for itself again')
        await ui.wait('document.querySelector(".interpolation-control [role=status]")?.textContent === "已回退原画"')
        await host.wait('getComputedStyle(document.querySelector("video")).visibility === "visible"')
        assert.equal(await ui.evaluate('!!document.querySelector(".compare-original")'), false, 'nothing to compare when nothing is processed')
      }
    }
    console.log(`PASS: 补帧 ${interpolated ? `ran on this graphics card: ${interpolation().message}` : `is not available in this session and the original picture stayed (${interpolation().detail})`}`)
    assert.equal(await ui.evaluate(`(()=>{const bar=document.querySelector('.variant-focus .live-player-bar'),bounds=bar.getBoundingClientRect();return [...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).every(el=>{const r=el.getBoundingClientRect();return r.left>=bounds.left-.5 && r.right<=bounds.right+.5})})()`), true, 'the controls still fit the bar with 补帧 and its status shown')
    // The rate beside 补帧 goes between two and three digits while it runs: nothing to its left may move with it.
    const lefts = await ui.evaluate(`(()=>{const status=document.querySelector('.variant-focus .interpolation-control [role=status]'),was=status.textContent,bar=status.closest('.live-player-bar')
      const read=text=>{status.textContent=text;return [...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect().left)}
      const out=['8 帧','98 帧','111 帧','119 帧','240 帧'].map(read);status.textContent=was;return out})()`)
    assert.ok(lefts[0].length > 5 && lefts.every(row => row.every((left, index) => Math.abs(left - lefts[0][index]) < 0.01)), `a rate of one, two or three digits leaves every control where it was: ${JSON.stringify(lefts.map(row => row[0]))}`)
    if (process.env.KALEIDO_UI_SHOTS) { win.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 320, y: 420 }); await require('./support/shots.cjs')(ui, 'interpolation-controls') }
    // Either can be switched off by itself; the other goes on.
    await pickEnhancement('off')
    await until(() => enhancement()?.mode === 'off' && enhancement()?.status === 'off' && interpolation()?.on === true && ['active', 'unavailable'].includes(interpolation()?.status), '超分 off, 补帧 goes on alone')
    if (!interpolated) assert.match(interpolation().detail, /^补帧不可用/)
    await pickEnhancement('clarity:medium'); await until(() => enhancement()?.mode === 'clarity' && interpolation()?.on === true, 'both again')
    await ui.fill('[aria-label=补帧]', 'off', 'HTMLSelectElement')
    await until(() => interpolation()?.on === false && interpolation()?.status === 'off' && enhancement()?.mode === 'clarity' && ['active', 'unavailable'].includes(enhancement()?.status), '补帧 off, 超分 goes on alone')
    await ui.fill('[aria-label=补帧]', 'on', 'HTMLSelectElement'); await until(() => interpolation()?.on === true, 'both once more')
    await ui.click('.focus-exit'); await until(() => views.state().variant === 'column' && interpolation()?.on === false && enhancement()?.mode === 'off', 'leaving focus stops both')
    assert.equal(await ui.evaluate('!!document.querySelector("[aria-label=补帧]")'), false, 'no 补帧 control on a column')
    await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus once more')
    await ui.wait('document.querySelector("[aria-label=补帧]")?.value === "off"')
    await new Promise(resolve => setTimeout(resolve, 300))
    assert.deepEqual([interpolation()?.on, interpolation()?.status], [false, 'off'], '补帧 stays off in focus until chosen again')
    await host.wait('getComputedStyle(document.querySelector("video")).visibility === "visible"')
    await same('focus')
    const escapePopover = async () => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await ui.wait('!document.querySelector(":popover-open")')
    }
    const checkSoundBars = async () => {
      await ui.wait('document.querySelector(".playback-panel:popover-open .playback-source .sound-bars")')
      await ui.evaluate('Promise.allSettled(document.querySelector(".playback-panel:popover-open").getAnimations().map(a=>a.finished))')
      const layout=await ui.evaluate(`(()=>{const panel=document.querySelector('.playback-panel:popover-open'),trigger=document.querySelector('[aria-label="播放模式"][aria-expanded=true]'),badge=trigger.querySelector('.sound-bars'),t=trigger.getBoundingClientRect(),b=badge.getBoundingClientRect();return {badgeInside:b.left>=t.left&&b.right<=t.right&&b.top>=t.top&&b.bottom<=t.bottom,rows:[...panel.querySelectorAll('.playback-source .sound-bars')].map(bars=>{const r=bars.closest('.playback-source').getBoundingClientRect(),s=bars.getBoundingClientRect();return {inside:s.left>=r.left&&s.right<=r.right&&s.top>=r.top&&s.bottom<=r.bottom,centered:Math.abs((s.top+s.bottom-r.top-r.bottom)/2)<1}})}})()`)
      assert.equal(layout.badgeInside,true,'compact sound badge stays inside its trigger')
      assert.ok(layout.rows.length>0)
      assert.ok(layout.rows.every(row=>row.inside&&row.centered),'each listening indicator stays centered in its own source row')
    }
    await ui.click('.focus-bar .playback-menu-trigger');await checkSoundBars();await escapePopover()
    await ui.wait('document.querySelector(".room-slot.is-focused .player-volume-trigger")')
    await ui.click('.room-slot.is-focused .player-volume-trigger')
    await ui.wait('document.querySelector(".player-volume-panel:popover-open input").getAttribute("aria-orientation")==="horizontal"')
    await ui.fill('.player-volume-panel:popover-open input', '0.36')
    await host.wait('document.querySelector("video").volume===0.36')
    await escapePopover()
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'volume Escape preserves focus mode')
    win.setSize(720, 820)
    await ui.wait('innerWidth<750')
    assert.equal(await ui.evaluate('(()=>{const bar=document.querySelector(".focus-bar"), last=bar.lastElementChild.getBoundingClientRect();return last.right<=bar.getBoundingClientRect().right})()'), true, 'focus controls fit narrow window')
    await ui.click('.focus-bar .playback-menu-trigger');await checkSoundBars()
    await escapePopover()
    await same('narrow focus')
    win.setSize(1100, 820); await ui.wait('innerWidth>1000')
    await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="0"')
    assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-trigger").textContent'), '', 'edge button is icon only')
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 84 })
    await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="1"')
    assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-trigger").getBoundingClientRect().width'), 28)
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 180 })
    await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="0"')
    await ui.click('.focus-navigation-toolbar'); await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
    await ui.click('.focus-navigation-toolbar')
    await ui.wait('!document.querySelector(".focus-navigation") && document.activeElement===document.querySelector(".focus-navigation-toolbar")')
    await ui.click('.focus-navigation-toolbar'); await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
    await ui.fill('.focus-navigation-join input', 'https://live.bilibili.com/202')
    await ui.evaluate('document.querySelector(".focus-navigation-join").requestSubmit()')
    await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
    const chat = index => ({ id: `preview-${index}`, kind: 'danmaku', roomId: 202, ts: Date.now(), uid: 99, uname: '预览观众', text: `预览弹幕 ${index}` })
    broadcast('room:events', [{ roomId: 202, events: Array.from({ length: 120 }, (_, i) => chat(i)) }])
    await ui.wait('document.querySelectorAll(".focus-chat-preview [data-event-id]").length===100')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-chat-preview [data-event-id=preview-0]"))'), false)
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-chat-preview [aria-label=加一发送相同弹幕]"))'), false)
    await ui.evaluate('(()=>{const el=document.querySelector(".focus-chat-preview .event-list");el.scrollTop=0;el.dispatchEvent(new Event("scroll"))})()')
    await ui.wait('document.querySelector(".focus-preview-latest")')
    broadcast('room:events', [{ roomId: 202, events: [chat(120)] }])
    await ui.wait('document.querySelector(".focus-chat-preview [data-event-id=preview-120]")')
    assert.equal(await ui.evaluate('document.querySelector(".focus-chat-preview .event-list").scrollTop'), 0, 'reading position retained')
    await ui.click('.focus-preview-latest')
    await ui.fill('.focus-navigation-join input', 'bad-address'); await ui.evaluate('document.querySelector(".focus-navigation-join").requestSubmit()')
    await ui.wait('document.querySelector(".focus-navigation [role=alert]")')
    await ui.button('.focus-navigation-tabs', '直播列表'); await ui.button('.directory-modes', 'B 站关注')
    await ui.wait('document.querySelectorAll(".focus-navigation .following-card").length===2')
    const joined = joins
    await ui.click('.focus-navigation .following-card'); await ui.wait('document.querySelector(".focus-chat-preview [data-event-id=preview-120]")')
    assert.equal(joins, joined, 'already opened preview reuses connection')
    await ui.button('.focus-navigation-tabs', '直播列表'); await ui.button('.directory-modes', 'B 站关注')
    await ui.wait('document.querySelectorAll(".focus-navigation .following-card").length===2')
    await ui.evaluate('document.querySelectorAll(".focus-navigation .following-card")[1].click()')
    // A room opened from the directory leaves the directory showing, so several can be opened in a row.
    await ui.wait('document.querySelectorAll(".focus-navigation .following-card.is-opened").length===2')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-navigation-directory"))'), true, 'opening from the directory stays there')
    await ui.click('.focus-navigation-tabs button')
    await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
    // The room in focus is listed, but its chat is already on screen: nothing to preview.
    assert.equal(await ui.evaluate(`!document.querySelector('[data-preview-room="201"]') && document.querySelector('.focus-room[data-current] .focus-room-tag').textContent`), '聚焦中')
    // Room 202 was put away when the directory opened; what arrives after that is counted on its row.
    broadcast('room:events', [{ roomId: 202, events: [chat(121), chat(122)] }])
    await ui.wait(`document.querySelector('[data-preview-room="202"]').closest('.focus-room').querySelector('.focus-room-unseen')?.textContent==='+2'`)
    await ui.fill('.focus-navigation-join input', '203')
    await ui.wait('document.querySelectorAll(".focus-navigation-rooms .focus-room").length===1')
    await ui.fill('.focus-navigation-join input', '')
    await ui.wait('document.querySelectorAll(".focus-navigation-rooms .focus-room").length===3')
    // The arrow keys move the preview from the input, skipping the room in focus.
    await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))')
    await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
    await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowUp",bubbles:true}))')
    await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
    // The same keys work with the keyboard on the panel, which is where opening it leaves it; starting to type goes to the input.
    const panelKey = key => ui.evaluate(`(()=>{const panel=document.querySelector(".focus-navigation");panel.focus();panel.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},bubbles:true}))})();void 0`)
    await panelKey('ArrowDown'); await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
    await panelKey('ArrowUp'); await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
    assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".focus-navigation")'), true, 'the arrow keys leave the keyboard on the panel')
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".focus-navigation")).outlineStyle'), 'none', 'the panel draws no frame for it')
    await panelKey('2'); await ui.wait('document.activeElement===document.querySelector(".focus-navigation-join input")')
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".focus-navigation-join input")).outlineStyle'), 'none', 'the box shows the focus, not a second frame inside it')
    if (process.env.KALEIDO_NAV_SHOTS) {
      const { mkdirSync, writeFileSync } = require('node:fs')
      mkdirSync(process.env.KALEIDO_NAV_SHOTS, { recursive: true }); await new Promise(resolve => setTimeout(resolve, 400))
      writeFileSync(require('node:path').join(process.env.KALEIDO_NAV_SHOTS, 'nav-input-focused.png'), (await ui.capture({ x: 0, y: 0, width: 480, height: 300 })).toPNG())
      // The whole focus view with the player's controls showing: the window's and the picture's full-screen buttons together.
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 620, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 640, y: 420 })
      await new Promise(resolve => setTimeout(resolve, 500))
      writeFileSync(require('node:path').join(process.env.KALEIDO_NAV_SHOTS, 'focus-controls.png'), (await ui.capture()).toPNG())
    }
    await ui.evaluate('document.querySelector(".focus-navigation").focus();void 0')
    assert.equal(await ui.evaluate('document.querySelector(".room-slot.is-focused").dataset.roomId'), '201', 'preview preserves main room')
    assert.equal(views.state().effect, 'clear', 'sidebar does not blur or conceal playback')
    await same('sidebar preview')
    // Nonmodal sidebar paints above the native video while leaving its remainder transparent.
    assert.equal((await ui.capture({ x: 60, y: 400, width: 1, height: 1 })).toBitmap()[3], 255)
    // Design previews, on request only: KALEIDO_NAV_SHOTS=<folder>.
    if (process.env.KALEIDO_NAV_SHOTS) {
      const { mkdirSync, writeFileSync } = require('node:fs')
      mkdirSync(process.env.KALEIDO_NAV_SHOTS, { recursive: true })
      const before = await ui.evaluate('document.documentElement.dataset.theme')
      for (const theme of ['dark', 'light', before]) {
        await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};void 0`); await new Promise(resolve => setTimeout(resolve, 500))
        writeFileSync(require('node:path').join(process.env.KALEIDO_NAV_SHOTS, `nav-${theme}.png`), (await ui.capture({ x: 0, y: 0, width: 480, height: 820 })).toPNG())
      }
    }
    // A press inside the panel keeps it open; a press anywhere else in the window puts it away, still in focus mode.
    await ui.evaluate('document.querySelector(".focus-navigation-rooms").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0'); await ui.frames()
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-navigation:not([data-leaving])"))'), true, 'a press inside keeps the sidebar')
    await ui.evaluate('document.querySelector(".focus-stage").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
    await ui.wait('!document.querySelector(".focus-navigation")')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'a press outside only closes the sidebar')
    await ui.click('.focus-navigation-toolbar'); await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
    await ui.wait('!document.querySelector(".focus-navigation") && document.activeElement===document.querySelector(".focus-navigation-toolbar")')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'first Esc only closes sidebar')
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyL",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true}))')
    await ui.wait('document.querySelector(".focus-navigation-join input")===document.activeElement')
    // With nothing typed, Enter takes the previewed room into focus.
    assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-action button").getAttribute("aria-label").startsWith("切换聚焦到")'), true)
    await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))')
    await ui.wait('document.querySelector(".room-slot.is-focused").dataset.roomId==="202" && !document.querySelector(".focus-navigation")')
    await until(() => views.state().roomId === 202, 'explicit focus switch changes player room')
    // Return through the same navigation for the remaining player transition checks.
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 84 })
    await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="1"')
    await ui.click('.focus-navigation-trigger'); await ui.click('[data-preview-room="201"]'); await ui.click('.focus-navigation-action button')
    await until(() => views.state().roomId === 201 && views.uiState()?.roomId === 201 && views.uiState()?.phase === 'playing', 'return to main room')
    // Switching rooms intentionally starts new streams; subsequent layout moves preserve this stream.
    assert.equal(views.contents.id, id)
    await host.wait('document.querySelector("video").currentTime>0')
    await host.evaluate('window.originalVideo=document.querySelector("video");void 0')
    initial = roomConnections.get(201)
    await ui.click('.focus-exit'); await until(() => views.state().variant === 'column', 'column'); await same('column')
    await ui.click('[aria-label=打开关注直播]'); await until(() => views.state().effect === 'blur', 'drawer blurs')
    await ui.click('[aria-label=打开设置]'); await until(() => !visible() && views.state().effect === 'conceal', 'modal conceals')
    await ui.button('.settings-modal', '取消'); await until(() => visible() && views.state().effect === 'blur', 'drawer blur restored')
    await ui.click('.community-backdrop:not([hidden]) [aria-label="关闭"]'); await until(() => views.state().effect === 'clear', 'clear restored')
    await ui.evaluate('window.api.player.command({roomId:201,action:"volume",value:0.25})')
    await host.wait('document.querySelector("video").volume===0.25')
    popoutOpenFails = true
    await ui.click('[aria-label=小窗播放]')
    await ui.wait('document.querySelector(".player-transfer-error[role=alert]")?.textContent.includes("模拟小窗打开失败")')
    await same('failed opening leaves playback in column')
    assert.equal(popout.state().open, false)
    // It does not stay over the picture: gone after five seconds, as the 回看 notices.
    await ui.wait('!document.querySelector(".player-transfer-error")')
    popoutOpenFails = false
    await ui.click('[aria-label=小窗播放]'); await until(() => views.state().variant === 'popout', 'move into hidden picture')
    await same('popout'); assert.equal(await host.evaluate('document.querySelector("video").volume'), 0.25)
    popoutCloseFails = true
    await ui.button('.player-placeholder', '收回到这里')
    await ui.wait('document.querySelector(".player-placeholder [role=alert]")?.textContent.includes("模拟小窗收回失败")')
    assert.equal(views.state().variant, 'popout')
    await same('failed return leaves playback in popout')
    popoutCloseFails = false
    await ui.button('.player-placeholder', '收回到这里')
    await until(() => views.state().variant === 'column', 'return'); await same('return')
    await until(() => host.evaluate(`document.querySelector("video").currentTime>${startTime + 0.1}`), 'video advances across moves')

    // The always-on-top window can host the same decoder under its messages, as an option.
    overlay.open(201, '测试主播 201', 1)
    const overlayPage = page(overlayWindow.webContents)
    await overlayPage.wait('document.querySelector(".overlay-video-toggle")')
    assert.equal(await overlayPage.evaluate('document.querySelector(".overlay-video-toggle").getAttribute("aria-pressed")'), 'false', 'off by default')
    assert.equal(views.state().variant, 'column')
    await overlayPage.click('.overlay-video-toggle')
    await until(() => views.state().variant === 'overlay', 'picture moves under the overlay'); await same('overlay')
    assert.ok(overlayWindow.contentView.children.indexOf(views.contentsView(201)) < overlayWindow.contentView.children.length - 1, 'picture stays below the messages')
    await ui.wait('document.querySelector(".player-placeholder")?.textContent.includes("置顶弹幕窗")')
    await overlayPage.wait('document.querySelector(".overlay.has-video .live-player.variant-overlay")')
    assert.equal(await overlayPage.evaluate('["ledger","payments","scReservations","revenue"].some(key=>key in window.api)'), false)
    assert.equal(await overlayPage.evaluate('getComputedStyle(document.querySelector(".overlay")).backgroundColor'), 'rgba(0, 0, 0, 0)')
    await require('./overlay-video-integration.cjs')({ ui: overlayPage, host, win: overlayWindow, views, roomId: 201, same })
    await overlayPage.evaluate('window.api.overlay.setLocked(true)')
    await overlayPage.wait('getComputedStyle(document.querySelector(".overlay")).display!=="" && document.querySelector(".overlay.is-locked")')
    await overlayPage.evaluate('window.api.overlay.setLocked(false)')
    await ui.click('.player-placeholder button')
    await until(() => views.state().variant === 'column', 'picture returns'); await same('overlay return')
    assert.equal(overlay.state().preferences.showVideo, false)
    // Closing the window while it holds the picture also gives it back.
    overlay.update({ showVideo: true })
    await until(() => views.state().variant === 'overlay', 'second move'); await same('overlay again')
    overlay.update({ showVideo: false }); overlay.close()
    await until(() => views.state().variant === 'column', 'overlay closed'); await same('overlay closed')

    // Multiple real decoders, two transparent holes, independent volume and centralized sound selection.
    const second = '.room-slot[data-room-id="202"]'
    await ui.click(second + ' .player-toggle')
    await until(() => views.uiState(202)?.phase === 'playing' && views.uiState(201)?.phase === 'playing', 'two rooms playing')
    const host2 = page(views.contentsFor(202)), secondId = views.contentsFor(202).id
    await host2.wait('document.querySelector("video").currentTime>0 && document.querySelector("video").muted')
    await host2.evaluate('window.originalVideo=document.querySelector("video");void 0')
    await require('./reorder-integration.cjs')({ win, views, ui, connections: () => connections })
    for (const roomId of [201, 202]) {
      const pixel = await ui.evaluate(`(()=>{const r=document.querySelector('.room-slot[data-room-id="${roomId}"] .live-player-stage').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:1,height:1}})()`)
      assert.equal((await ui.capture(pixel)).toBitmap()[3], 0, `room ${roomId}: transparent UI hole`)
    }
    const resizeSecond = key => ui.evaluate(`document.querySelector('${second} .col-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
    // Exercise the vertical volume control at a deliberately narrow column width.
    await resizeSecond('ArrowLeft')
    await resizeSecond('ArrowLeft')
    await ui.click(second + ' .player-volume-trigger')
    await ui.wait('document.querySelector(".player-volume-panel:popover-open input")?.getAttribute("aria-orientation")==="vertical"')
    await ui.fill('.player-volume-panel:popover-open input', '0.23')
    await host2.wait('document.querySelector("video").volume===0.23')
    assert.equal(await host.evaluate('document.querySelector("video").volume'), 0.25, 'room volumes are independent')
    const track = await ui.evaluate('(()=>{const r=document.querySelector(".player-volume-panel:popover-open input").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),low:Math.round(r.y+r.height*0.8),high:Math.round(r.y+r.height*0.2)}})()')
    win.webContents.sendInputEvent({ type: 'mouseMove', x: track.x, y: track.low })
    win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: track.x, y: track.low })
    win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: track.x, y: track.high })
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: track.x, y: track.high })
    await host2.wait('document.querySelector("video").volume>0.6')
    const secondVolume = await host2.evaluate('document.querySelector("video").volume')
    await escapePopover()
    // The quality's name carries the picture's height (`1080P 原画`): the bar still holds every control in the narrowest column.
    for (let step = 0; step < 12; step++) { await resizeSecond('ArrowLeft'); await ui.frames() }
    const narrowBar = await ui.evaluate(`(()=>{const bar=document.querySelector('${second} .live-player-bar'),bounds=bar.getBoundingClientRect(),items=[...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length&&!el.closest('[popover]')).map(el=>({name:el.getAttribute('aria-label')||el.textContent,left:Math.round(el.getBoundingClientRect().left-bounds.left),right:Math.round(el.getBoundingClientRect().right-bounds.left)})).sort((a,b)=>a.left-b.left);return {width:Math.round(bounds.width),quality:bar.querySelector('select[aria-label="清晰度"]').selectedOptions[0]?.textContent,items}})()`)
    assert.ok(narrowBar.width <= 340, 'the column is at its narrowest'); assert.equal(narrowBar.quality, '1080P 原画')
    assert.ok(narrowBar.items[0].left >= 0 && narrowBar.items.at(-1).right <= narrowBar.width && narrowBar.items.every((item, index) => !index || item.left >= narrowBar.items[index - 1].right), `the controls fit the bar of the narrowest column: ${JSON.stringify(narrowBar)}`)
    await resizeSecond('Home')
    await ui.click(second + ' .listen-toggle')
    await host.wait('document.querySelector("video").muted'); await host2.wait('!document.querySelector("video").muted')
    assert.equal(views.contentsFor(201).isAudioMuted(), true); assert.equal(views.contentsFor(202).isAudioMuted(), false)
    const soundConnections = connections
    await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
    const mode = async index => {
      await ui.evaluate(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[${index}].click()`)
      await ui.wait(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[${index}].getAttribute('aria-checked')==='true'`)
    }
    await mode(2); await ui.click('[data-listen-room="201"]')
    await host.wait('!document.querySelector("video").muted'); await host2.wait('!document.querySelector("video").muted')
    await checkSoundBars()
    await escapePopover()
    await ui.click(second + ' [aria-label=小窗播放]'); await until(() => views.state(202).variant === 'popout', 'second room moves to picture window')
    assert.equal(views.contentsFor(201).id, id); assert.equal(views.contentsFor(202).id, secondId)
    assert.equal(views.contentsFor(201).isAudioMuted(), false); assert.equal(views.contentsFor(202).isAudioMuted(), false)
    await ui.evaluate('window.api.popout.close()'); await until(() => views.state(202).variant === 'column', 'second room returns')
    await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
    await mode(1); await host2.wait('document.querySelector("video").muted')
    assert.equal(await host.evaluate('document.querySelector("video").muted'), false, 'single sound retains last selected room')
    assert.equal(connections, soundConnections, 'audio selection and mode changes do not reload streams')
    assert.equal(views.contentsFor(202).id, secondId)
    assert.equal(await host2.evaluate('document.querySelector("video")===window.originalVideo'), true)
    assert.equal(await host2.evaluate('document.querySelector("video").volume'), secondVolume)
    // The arrow keys only move between the modes: from the last one they once went round to 单画面 and chose it.
    await ui.evaluate(`document.querySelector('.playback-panel:popover-open [role=radio][aria-checked=true]').focus()`)
    for (const key of ['ArrowDown', 'ArrowDown']) await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
    assert.ok((await ui.evaluate('document.activeElement.textContent')).startsWith('单画面'), 'the arrow keys move to 单画面')
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(views.playbackState().mode, 'multi-single', 'the arrow keys choose nothing')
    // 单画面 with another picture playing asks first, in the menu.
    await ui.evaluate(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0].click()`)
    await ui.wait(`document.querySelector('.playback-panel:popover-open .playback-confirm')?.textContent.includes('将暂停其他 1 路画面')`)
    assert.equal(views.playbackState().mode, 'multi-single', '单画面 waits for 切换')
    assert.equal(views.uiState(202)?.phase, 'playing')
    await ui.evaluate(`document.querySelector('.playback-panel:popover-open .playback-confirm .danger').click()`)
    await ui.wait(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0].getAttribute('aria-checked')==='true' && !document.querySelector('.playback-confirm')`)
    // The question's row is gone and the modes were disabled for a moment: the keyboard is back on the chosen mode.
    await ui.wait(`document.activeElement===document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0]`)
    await until(() => views.uiState(202)?.phase === 'paused', 'single-picture pauses other rooms')
    await mode(1); await escapePopover()
    await ui.click(second + ' [aria-label=播放直播画面]')
    await until(() => views.uiState(202)?.phase === 'playing', 'resume second picture')
    await ui.click(second + ' .listen-toggle'); await host.wait('document.querySelector("video").muted')
    await ui.click(second + ' [aria-label=暂停直播画面]')
    await until(() => !views.playbackState().rooms.some(r => r.listening), 'pausing selected source leaves silence')
    await ui.click('.room-slot[data-room-id="203"] .player-toggle')
    await until(() => views.uiState(203)?.phase === 'playing', 'third room plays silently')
    assert.equal(views.contentsFor(203).isAudioMuted(), true)
    await ui.click(second + ' [aria-label=播放直播画面]')
    await until(() => views.playbackState().rooms.filter(r => r.playing).length === 3, 'three pictures active')
    await ui.fill('.join-form input', '204'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(\'.room-slot[data-room-id="204"] .player-toggle\')')
    await ui.click('.room-slot[data-room-id="204"] .player-toggle')
    await ui.wait('[...document.querySelectorAll(".player-placeholder")].some(el=>el.textContent.includes("已播放 3 路"))')
    assert.equal(views.contentsFor(204), undefined, 'fourth picture cannot evict an existing decoder')
    assert.equal(views.contentsFor(201).id, id); assert.equal(views.contentsFor(202).id, secondId)
    await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
    await ui.fill('[aria-label="同时播放上限"]', '6', 'HTMLSelectElement')
    await until(() => views.limit === 6, 'user selects six-room limit'); await escapePopover()
    await ui.click('.room-slot[data-room-id="204"] .player-placeholder button')
    for (const roomId of [205, 206]) {
      await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.wait(`document.querySelector('.room-slot[data-room-id="${roomId}"] .player-toggle')`)
      await ui.click(`.room-slot[data-room-id="${roomId}"] .player-toggle`)
    }
    await until(() => [201,202,203,204,205,206].every(roomId => views.uiState(roomId)?.phase === 'playing') && active === 6, 'six live decoders and streams')
    await until(async () => (await Promise.all([201,202,203,204,205,206].map(roomId => views.contentsFor(roomId).executeJavaScript('document.querySelector("video")?.videoWidth===320 && document.querySelector("video").currentTime>0')))).every(Boolean), 'all six video clocks advance')
    const sixConnections = connections
    await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
    await ui.fill('[aria-label="同时播放上限"]', 'custom', 'HTMLSelectElement')
    await ui.fill('[aria-label="自定义播放上限"]', '5'); await ui.evaluate('document.querySelector(".playback-custom-limit").requestSubmit()')
    await until(() => views.limit === 5, 'custom limit applies')
    assert.equal(active, 6); assert.equal(connections, sixConnections, 'lowering limit preserves existing streams')
    win.setSize(1100, 500); await ui.wait('innerHeight<550')
    await ui.wait('(()=>{const r=document.querySelector(".playback-panel:popover-open").getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight})()')
    win.setSize(1100, 820); await ui.wait('innerHeight>750')
    await ui.fill('[aria-label="同时播放上限"]', 'unlimited', 'HTMLSelectElement')
    await until(() => views.limit === null, 'explicit unlimited mode')
    await ui.fill('[aria-label="同时播放上限"]', '3', 'HTMLSelectElement')
    await until(() => views.limit === 3, 'restore default limit'); await escapePopover()
    const sixthConnection = roomConnections.get(206), sixthRenderer = views.contentsFor(206).id
    await ui.evaluate('window.api.player.command({roomId:206,action:"play"})')
    await until(() => roomConnections.get(206) === sixthConnection + 1 && views.uiState(206)?.phase === 'playing' && active === 6, 'admitted room reconnects above lowered limit')
    assert.equal(views.contentsFor(206).id, sixthRenderer)
    for (const roomId of [205, 206]) await ui.click(`.room-slot[data-room-id="${roomId}"] [aria-label=关闭直播间]`)
    await until(() => !views.contentsFor(205) && !views.contentsFor(206), 'extra streams released')
    await ui.click('.room-slot[data-room-id="203"] [aria-label=暂停直播画面]')
    await until(() => active === 3 && views.uiState(203)?.phase === 'paused', 'three active streams remain')
    await ui.click(second + ' [aria-label=关闭直播间]'); await until(() => !views.contentsFor(202), 'close second room')
    await ui.fill('.join-form input', '202'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait('document.querySelector(\'.room-slot[data-room-id="202"] .player-toggle\')')
    // Two other playing rooms remain; reopening has the third slot and restores only its own volume.
    await ui.click(second + ' .player-toggle')
    await until(() => views.uiState(202)?.phase === 'playing', 'reopen restores room player')
    assert.equal(await page(views.contentsFor(202)).evaluate('document.querySelector("video").volume'), secondVolume, 'per-room volume survives decoder recreation')
    for (const roomId of [202, 203, 204]) await ui.click(`.room-slot[data-room-id="${roomId}"] [aria-label=关闭直播间]`)
    await until(() => [202, 203, 204].every(roomId => !views.contentsFor(roomId)), 'closing other rooms releases their decoders')
    await ui.click('.room-slot[data-room-id="201"] .listen-toggle')
    await host.wait('!document.querySelector("video").muted')

    await ui.click('[aria-label=暂停直播画面]'); await until(() => active === 0, 'pause stops stream')
    const paused = connections
    await ui.click('[aria-label="刷新直播间连接"]')
    await ui.wait('!document.querySelector("[aria-label=刷新直播间连接]").disabled')
    assert.equal(views.uiState(201).phase, 'paused'); assert.equal(connections, paused, 'refresh never starts a paused player')

    // Browser play() can hang without rejecting. A bounded start retries and can recover without a new view.
    await host.evaluate(`window.savedVideoPlay=HTMLMediaElement.prototype.play;window.savedStartTimeout=window.setTimeout;HTMLMediaElement.prototype.play=function(){return new Promise(()=>{})};window.setTimeout=function(fn,ms,...args){return window.savedStartTimeout(fn,ms===30000?40:ms,...args)};void 0`)
    await ui.click('[aria-label=播放直播画面]')
    await until(() => views.uiState(201)?.message?.includes('连接超时'), 'pending play has a deadline')
    await host.evaluate('HTMLMediaElement.prototype.play=window.savedVideoPlay;window.setTimeout=window.savedStartTimeout;delete window.savedVideoPlay;delete window.savedStartTimeout;void 0')
    await until(() => views.uiState(201)?.phase === 'playing', 'startup recovers on its next retry')
    await host.wait('document.querySelector("video").currentTime>0')
    assert.equal(views.contentsFor(201).id, id)
    await ui.click('[aria-label=暂停直播画面]'); await until(() => active === 0, 'pause after recovery stops stream')
    const pausedAfterRecovery = connections
    await ui.click('.focus-toggle'); await until(() => views.state(201).variant === 'focus', 'paused focus')
    assert.equal(views.uiState(201).phase, 'paused'); assert.equal(connections, pausedAfterRecovery)
    await ui.click('.focus-exit')
    await ui.click('.room-slot [aria-label="关闭直播间"]'); await until(() => !views.contentsFor(201), 'room closes player')
    // A rapid single-picture switch must also reach renderers which have not finished loading yet.
    await ui.evaluate('window.api.player.setMode("single")')
    for (const roomId of [202, 203]) {
      await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.wait(`document.querySelector('.room-slot[data-room-id="${roomId}"] .player-toggle')`)
    }
    const beforeRapid = roomConnections.get(202)
    await ui.evaluate('[202,203].forEach(id=>document.querySelector(`.room-slot[data-room-id="${id}"] .player-toggle`).click())')
    await until(() => views.uiState(202)?.phase === 'paused' && views.uiState(203)?.phase === 'playing', 'rapid single-picture selection')
    assert.equal(roomConnections.get(202), beforeRapid, 'late renderer cannot start a deselected stream')
    for (const roomId of [202, 203]) await ui.click(`.room-slot[data-room-id="${roomId}"] [aria-label=关闭直播间]`)
    await until(() => !views.contentsFor(202) && !views.contentsFor(203), 'rapid switch cleanup')
    await ui.wait('!document.querySelector(".room-slot")')

    // The wall keeps a picture that was already playing, fills the remaining slots in room order,
    // and releases only the wall-started decoders when it exits.
    rooms.get(204).liveStatus = 0
    rooms.get(205).liveStatus = 2
    await ui.evaluate('(async()=>{await window.api.player.setLimit(3);await window.api.player.setMode("single")})()')
    for (const roomId of [201, 202, 203, 204, 205, 206]) {
      await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.wait(`document.querySelector('.room-slot[data-room-id="${roomId}"] .player-toggle')`)
    }
    await ui.click('.room-slot[data-room-id="201"] .player-toggle')
    await until(() => views.uiState(201)?.phase === 'playing', 'existing picture starts before wall entry')
    const wallHost = page(views.contentsFor(201)), wallRenderer = views.contentsFor(201).id
    await wallHost.wait('document.querySelector("video").currentTime>0')
    await wallHost.evaluate('window.originalVideo=document.querySelector("video");void 0')
    const wallConnection = roomConnections.get(201)
    // 单画面: the button asks in its own place (it was a window.confirm, which held the whole page until 2026-12-17).
    await ui.click('.wall-trigger')
    await ui.wait('document.querySelector(".wall-confirm .confirm-actions") && document.activeElement?.textContent==="取消"')
    assert.equal(await ui.evaluate('document.querySelector(".wall-confirm").textContent.includes("将切换为「多画面 · 单声音」")'), true, 'the question says the mode stays changed')
    await ui.button('.wall-confirm', '取消')
    await ui.wait('!document.querySelector(".wall-confirm") && document.querySelector(".wall-trigger")')
    assert.equal(await ui.evaluate('document.activeElement?.classList.contains("wall-trigger")'), true, '取消 puts focus back on the 监控室 button')
    assert.equal(views.playbackState().mode, 'single', 'cancelling the mode confirmation leaves playback mode unchanged')
    assert.equal(await ui.evaluate('!!document.querySelector(".app.is-wall")'), false, 'cancelling the mode confirmation stays in columns')
    // Esc answers 取消 as well; Alt+W asks the same question.
    await ui.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'w',code:'KeyW',altKey:true,metaKey:window.api.platform==='darwin',bubbles:true}));void 0`)
    await ui.wait('document.activeElement?.closest(".wall-confirm")')
    await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0`)
    await ui.wait('!document.querySelector(".wall-confirm") && document.activeElement?.classList.contains("wall-trigger")')
    assert.equal(views.playbackState().mode, 'single', 'Esc leaves playback mode unchanged')

    await ui.click('.wall-trigger')
    await ui.button('.wall-confirm', '切换并进入')
    await until(() => views.playbackState().mode === 'multi-single' && [201, 202, 203].every(id => views.state(id).variant === 'wall'), 'wall enters after confirmed playback mode change')
    await until(() => [201, 202, 203].every(id => views.uiState(id)?.phase === 'playing') && active === 3, 'wall fills the three available live slots')
    const wallRenderer202 = views.contentsFor(202).id
    await ui.wait('document.querySelectorAll(".wall-tile").length===6')
    await wallHost.wait('document.querySelector("video").currentTime>0')
    assert.equal(views.contentsFor(201).id, wallRenderer, 'the column picture keeps its renderer in the wall')
    assert.equal(await wallHost.evaluate('document.querySelector("video")===window.originalVideo'), true, 'the column picture keeps its video element in the wall')
    assert.equal(roomConnections.get(201), wallConnection, 'the column picture keeps its stream in the wall')
    assert.equal((await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\\"204\\\"] .wall-tile-state").textContent')).trim(), '未开播')
    assert.equal(views.contentsFor(204), undefined, 'an offline room does not create a decoder')
    assert.match(await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\\"205\\\"] .wall-tile-state").textContent'), /轮播中/)
    assert.equal(views.contentsFor(205), undefined, 'round playback does not start until requested')
    for (const roomId of [206]) {
      assert.match(await ui.evaluate(`document.querySelector('.wall-tile[data-room-id="${roomId}"] .wall-tile-state').textContent`), /已播放 3 路，请先暂停其他画面或调高上限/)
      assert.equal(views.contentsFor(roomId), undefined, `room ${roomId} is not opened above the playback limit`)
    }

    for (const roomId of [201, 202, 203]) {
      const rect = await ui.evaluate(`(()=>{const r=document.querySelector('.wall-tile[data-room-id="${roomId}"]').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
      assert.deepEqual(views.contentsView(roomId).getBounds(), rect, `room ${roomId} native picture matches its wall tile`)
    }
    // Matching bounds are not enough: the grid, the tile and its blurred avatar used to paint over every picture.
    await ui.wait('[201,202,203].every(id=>document.querySelector(`.wall-tile[data-room-id="${id}"] .live-player.phase-playing`))')
    await ui.settled('.wall-tile')
    for (const roomId of [201, 202, 203]) assert.equal((await ui.capture(await wallPixel(roomId))).toBitmap()[3], 0, `room ${roomId}: the wall leaves its picture visible`)
    assert.equal((await ui.capture(await wallPixel(204))).toBitmap()[3], 255, 'an offline tile keeps its own background')
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".monitor-wall")).colorScheme'), 'dark', 'the layout list opens dark, whatever the app theme')

    const resizeWrites = new Map(), resizeOriginals = new Map()
    for (const roomId of [201, 202, 203]) {
      const view = views.contentsView(roomId), original = view.setBounds.bind(view)
      resizeWrites.set(roomId, 0); resizeOriginals.set(roomId, original)
      view.setBounds = bounds => { resizeWrites.set(roomId, resizeWrites.get(roomId) + 1); original(bounds) }
    }
    const oldWidth = await ui.evaluate('document.querySelector(".wall-grid").clientWidth')
    win.setSize(1000, 720)
    await ui.wait('document.querySelector(".wall-grid").clientWidth!=='+oldWidth)
    await ui.frames(); await new Promise(resolve => setTimeout(resolve, 80))
    assert.ok([...resizeWrites.values()].every(count => count <= 1), `one resize repositions each native picture once: ${JSON.stringify([...resizeWrites])}`)
    for (const roomId of [201, 202, 203]) views.contentsView(roomId).setBounds = resizeOriginals.get(roomId)

    await ui.click('.wall-tile[data-room-id="202"]')
    await until(() => views.playbackState().rooms.find(room => room.roomId === 202)?.listening === true, 'clicking a wall tile selects its sound')
    await ui.wait('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").classList.contains("is-listening")')
    await ui.click('.wall-tile[data-room-id="202"]')
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(views.playbackState().rooms.find(room => room.roomId === 202)?.listening, true, 'clicking an already audible tile is idempotent')

    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"1",code:"Digit1",bubbles:true,cancelable:true}));void 0')
    await until(() => views.playbackState().rooms.find(room => room.roomId === 201)?.listening === true, 'wall number key selects audio')
    await ui.wait('document.querySelector(".wall-tile.is-selected[data-room-id=\\"201\\"]")')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",code:"ArrowRight",bubbles:true,cancelable:true}));void 0')
    await ui.wait('document.querySelector(".wall-tile.is-selected[data-room-id=\\"202\\"]")')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",bubbles:true,cancelable:true}));void 0')
    await until(() => views.state(202).variant === 'focus' && active === 3, 'wall arrow navigation and Enter focus the selected tile')
    await ui.click('.focus-exit')
    await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall', 'keyboard focus returns to the wall')

    // The drawer opens over the wall: rooms are added without leaving it, and the pictures stay connected.
    await ui.evaluate('document.querySelector(".wall-bar").dataset.near="";void 0')
    await ui.button('.wall-bar', '直播列表')
    await ui.wait('document.querySelector(".community-tabs [data-tab=following]")?.getAttribute("aria-pressed")==="true" && !document.querySelector(".community-backdrop").hidden && document.querySelector(".app.is-wall")')
    await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
    assert.ok([201, 202, 203].every(id => views.uiState(id)?.phase === 'playing'), 'opening the drawer over the wall keeps every picture playing')
    await ui.evaluate('delete document.querySelector(".wall-bar").dataset.near;void 0')

    // Picked with the mouse, the list lets go of focus so the bar can fade again.
    await ui.evaluate('document.querySelector(".wall-layout-choice select").focus();document.querySelector(".wall-layout-choice select").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
    await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
    await ui.wait('localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelector(".wall-tile.is-main")')
    assert.equal(await ui.evaluate('document.activeElement?.matches(".wall-layout-choice select")'), false, 'a mouse pick does not pin the bar open')
    await ui.evaluate('document.querySelector(".wall-live-filter input").click();void 0')
    await ui.wait('localStorage.getItem("wall.liveOnly.v1")==="true" && document.querySelectorAll(".wall-tile").length===4')
    await ui.evaluate('document.querySelector(".wall-live-filter input").click();void 0')
    await ui.wait('localStorage.getItem("wall.liveOnly.v1")==="false" && document.querySelectorAll(".wall-tile").length===6')

    await require('./wall-order-integration.cjs')({ win, views, ui })
    await require('./wall-free-integration.cjs')({ win, views, ui })
    await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
    await ui.wait('localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelector(".wall-tile.is-main") && !document.querySelector(".wall-gutter")')
    await ui.settled('.wall-tile')

    await ui.evaluate('document.querySelector(".monitor-wall").focus();void 0')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"f",code:"KeyF",bubbles:true,cancelable:true}));void 0')
    await ui.wait('document.querySelector(".wall-tile.is-selected .live-player-stage:fullscreen")')
    await ui.click('.wall-tile.is-selected [aria-label="退出画面全屏"]')
    await ui.wait('!document.fullscreenElement')
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"f",code:"KeyF",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
    await until(() => views.state(202).variant === 'focus' && active === 3, 'Alt+F focuses the selected wall tile')
    await ui.click('.focus-exit')
    await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall', 'Alt+F focus returns to the wall')

    await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));void 0')
    await ui.wait('document.querySelector(".wall-tile.is-main[data-room-id=\\"202\\"]") && document.querySelector(".app.is-wall")')
    await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));void 0')
    await until(() => views.state(202).variant === 'focus' && active === 3, 'double-clicking a grid tile enters focus without stopping the other decoders')
    assert.equal(views.contentsFor(202).id, wallRenderer202, 'wall-to-focus keeps the promoted room decoder')
    await ui.click('.focus-exit')
    await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall' && active === 3, 'leaving focus returns to the wall')
    const altExit = await ui.evaluate('(()=>{const event=new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()')
    assert.equal(altExit, true, 'Alt+W is handled')
    await ui.wait('!document.querySelector(".app.is-wall")')
    await require('./wall-morph-integration.cjs')({ win, views, ui })
    await require('./wall-list-integration.cjs')({ win, views, ui, joinFlags, wallOnlyCalls, leaveCalls })
    await require('./wall-send-integration.cjs')({ win, ui })
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
    await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && [201,202,203].every(id => views.state(id).variant === 'wall'), 'Alt+W reenters the wall')
    // Pausing a picture gives its slot to the live tile still waiting (wallAdmission.ts), and the paused tile keeps its
    // picture with its own 播放. Until 2026-12-17 the paused tile, earlier in the order, took the slot straight back:
    // 206 kept saying 「请先暂停其他画面」 however many were paused.
    const tileState = roomId => `(document.querySelector('.wall-tile[data-room-id="${roomId}"] .wall-tile-state')?.textContent ?? '')`
    await until(() => [201, 202, 203].every(id => views.uiState(id)?.phase === 'playing'), 'the wall plays three pictures again')
    await ui.wait(`${tileState(206)}.includes('已播放 3 路')`)
    await ui.evaluate('window.api.player.command({ roomId: 203, action: "pause" }).then(()=>true)')
    await until(() => views.uiState(203)?.phase === 'paused' && views.uiState(206)?.phase === 'playing', 'the paused slot goes to the waiting tile')
    await ui.wait(`document.querySelector('.wall-tile[data-room-id="203"] .player-surface') && !${tileState(203)} && !${tileState(206)}`)
    // Back as it was: 206 paused (it keeps its picture), 203 playing in the slot that frees.
    await ui.evaluate('window.api.player.command({ roomId: 206, action: "pause" }).then(()=>true)')
    await until(() => views.uiState(206)?.phase === 'paused', 'the second picture pauses')
    await ui.evaluate('window.api.player.command({ roomId: 203, action: "play" }).then(()=>true)')
    await until(() => views.uiState(203)?.phase === 'playing' && views.playbackState().rooms.filter(room => room.playing).length === 3, 'the first one plays again in the freed slot')
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
    await ui.wait('!document.querySelector(".app.is-wall")')
    await until(() => views.state(201).variant === 'column' && !views.contentsFor(202) && !views.contentsFor(203) && active === 1, 'wall exit preserves the original picture and stops wall-only pictures')
    assert.equal(views.contentsFor(201).id, wallRenderer)
    assert.equal(await wallHost.evaluate('document.querySelector("video")===window.originalVideo'), true)
    for (const roomId of [201, 202, 203, 204, 205, 206]) await ui.click(`.room-slot[data-room-id="${roomId}"] [aria-label="关闭直播间"]`)
    await ui.wait('!document.querySelector(".room-slot")')
    await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    views.dispose()
    assert.throws(() => views.attach(win, {}), /播放器已关闭/)
    for (const check of checks) check()
  } catch (error) { console.error('Player scenario failed:', error); throw error }
  finally {
    views?.dispose(); popout?.dispose(); overlay?.dispose(); proxy.dispose()
    if (win && !win.isDestroyed()) win.destroy()
    protocol.unhandle('kaleido-stream')
    // A closing WebContentsView can still release a lease or finish a queued layout. Keep IPC installed until
    // the renderer has actually gone away. Stop accepting connections before draining the fixture server.
    const closed = new Promise(resolve => upstream.close(resolve))
    upstream.closeAllConnections()
    await closed
    await until(() => !renderers.size, 'player renderers closed before IPC teardown')
    for (const channel of channels) ipcMain.removeHandler(channel)
  }
}
