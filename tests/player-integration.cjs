// Background: real decoders, the real main-process player services and the real page. --desktop adds OS window operations only.
const { app, ipcMain, protocol, screen, webContents, WebContentsView } = require('electron')
const { createServer } = require('node:http')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { page, until, trapErrors } = require('./support/ui.cjs')
const { generate, generateMp4, liveFlv, liveHls } = require('./flv-fixture.cjs')
// `research(context)` is the scenario; it runs once the first room plays (`autoplay`, the default) or once the room is open.
// The page plays every picture itself (docs/plan-video-in-dom-2026-11-26.md, option B; the native pictures were removed
// on 2026-12-18). The main scenario is tests/integration/player.cjs.
// `retiredSwitch`: the page first starts with the removed switch to the native pictures still stored, as an install that
// had it on upgrades; it must be cleared and change nothing.
// `hlsFixture`: every room only offers HLS (fMP4 H.264 on two hosts, from tests/flv-fixture.cjs's liveHls).
// `soundOnlyFlv(roomId)`: that room's FLV holds sound alone; 'hls' also offers the same quality over HLS (needs
// `hlsFixture`), 'alone' offers nothing else. Other rooms are untouched.
// `fixture.savedPreferences`: reopen the isolated profile after the first-launch guide with these local settings.
// `connectionClock`: each FLV connection numbers its tags from its own first picture, as Bilibili's do (see liveFlv).
// `upstreamHook(req, response, roomId, answer)`: true takes the request; `answer()` serves it the usual way later (a
// slow host), from the keyframe current at that moment.
module.exports = async ({ built, dir, url, desktop, research, sourceFactory, roomIds = [201, 202, 203, 204, 205, 206], showWindow = false, behind = false, away = false, unseen = false, focus = false, round = false, roundFixture = false, hlsFixture = false, soundOnlyFlv, fixture = { width: 320, height: 180, bitrate: 400000 }, retiredSwitch = false, liveStatuses = {}, autoplay = true, upstreamHook, connectionClock = false }) => {
  const load = name => require(join(built, `main/${name}.js`))
  const { createLayeredWindow, uiWindow } = load('layered-window'), { PlayerViewService } = load('player-view')
  const { PlaybackCoordinator } = load('playback'), { StreamProxy, EmptyLiveStreamError, StreamUnplayableError } = load('stream-proxy')
  const { PopoutService } = load('popout'), { createOverlayWindow } = load('overlay-window')
  // The checks player-runtime.ts makes on the player IPC, the same code rather than a copy.
  const gates = load('player-gates'), switchInFlight = new Map(), playbackClients = new Set()
  const { OverlayService } = load('overlay')
  // The directory, playback and settings dialog share the same complete profile as the running app.
  const settings = new (load('settings').SettingsStore)(join(dir, 'player-settings.json'))
  // This local-only decoder fixture has no release server or update IPC.
  await settings.update({ checkUpdates: false })
  const primaryRoomId = roomIds[0]
  // The face is opaque on purpose: the wall draws it blurred behind a picture until the picture plays.
  const face = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#f8a"/></svg>').toString('base64')
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const room = { roomId: primaryRoomId, shortId: 0, anchorUid: 789, anchorName: '测试主播', anchorFace: face, title: '本地视频', liveStatus: round ? 2 : 1, historyBefore: 1, superChats: [] }
  const rooms = new Map(roomIds.map(id => [id, { ...room, roomId: id, anchorName: `测试主播 ${id}`, connectionState: 'connected', ...(liveStatuses[id] === undefined ? {} : { liveStatus: liveStatuses[id] }) }]))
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
  // Option B: the main process's side of a page that hosts its own pictures (src/main/player-dom.ts), and switches a
  // scenario can flip to make the picture window fail at either step, or fail to close.
  let domHost, popoutChild
  const leases = [], proxyRequests = new Map(), faults = { popoutIpc: false, popoutWindow: false, popoutClose: false, emptyLive: false, unplayable: undefined }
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
      if (faults.unplayable && (faults.unplayable.roomId === undefined || faults.unplayable.roomId === roomId)) throw new StreamUnplayableError(faults.unplayable.reason, faults.unplayable.message)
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
  const revealed = []
  const library = research.withRecorder && new (load('recording-library').RecordingLibrary)(join(dir, 'recordings.sqlite'))
  const recorder = research.withRecorder && load('recorder/service').createRecorderService({
    handle: (channel, fn) => handle(channel, (_event, ...args) => fn(...args)),
    library, file: join(dir, 'recorder.json'), videos: dir, ready: Promise.resolve(), streams: proxy, userAgent: 'fixture',
    openRoom: id => rooms.get(id), chooseFolder: async () => {}, reveal: async (path, file) => { revealed.push({ path, file }) },
    rooms: async () => rooms, playInfo: async id => ({ ...rooms.get(id), qn: 10000, qualities: [], urls: [`http://127.0.0.1:${port}/live/${id}`] }),
    send: (name, value) => {
      shifts = value.shifts ?? []
      if (win && !win.isDestroyed()) { win.webContents.send(name, value); views?.publishTimelines(shifts, win) }
    },
  })
  if (recorder) shift.source(recorder.shift)
  for (const [channel, fn] of Object.entries({
    'auth:status': () => ({ loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } }),
    'settings:get': () => settings.get(),
    'settings:update': (_event, patch) => settings.update(patch),
    'ledger:get': () => ({ uid: 123, revision: 0, preferences: { enabled: true, monthlyReminderGold: 0 }, entries: [] }),
    'live:watch': () => [], 'display:update': () => {}, 'history:rooms': () => [],
    ...(!recorder && { 'recorder:get': () => recorderSnapshot() }),
    // 回看, as player-runtime.ts: where a picture that looks back starts in the room's recording.
    'player:timelines': event => uiWindow(event.sender) ? shifts : [],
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
    'room:emoticons': (_event, roomId) => ({ roomId, uid: 123, packs: [{ id: 'pack', name: '表情包', cover: image, recentIds: [],
      emoticons: [{ id: 'inline:[笑]', name: '笑', image, kind: 'inline', text: '[笑]', allowed: true, width: 60, height: 60 }] }] }),
    'community:following': () => ({ rooms: [202, 203].map(id => ({ roomId: id, uid: id, name: `关注主播 ${id}`, title: '关注直播', liveStatus: 1 })), notLiveCount: 0, fetchedAt: Date.now() }),
    'community:room': (_event, input) => rooms.get(Number(input)),
    'community:room-states': (_event, ids) => ({ rooms: ids.flatMap(id => rooms.has(id) ? [{ roomId: id, anchorName: rooms.get(id).anchorName, title: rooms.get(id).title, liveStatus: rooms.get(id).liveStatus, fetchedAt: Date.now() }] : []), failed: [] }),
    'revenue:catalog': (_event, _id, source) => ({ room, source, wallet: { gold: 100000 }, gifts: [], tabs: [], tiers: [] }),
    // Payments switched on for the fixture account, so the gift and SC buttons behave as they did before the lock.
    'payments:get': () => 1, 'payments:set': (_event, _uid, on) => on ? 1 : null,
    'payments:confirmations': () => ({ review: true, highValue: true }),
    'room:leave': (_event, id) => { leaveCalls.push(id); if (recorder) void recorder.closeRoom(id); views.closeRoom(id); playback.stopRoom(id); proxy.stop(id, true); popout.roomClosed(id) },
    'room:refresh': (_event, id) => { proxy.stop(id); views.refresh(id); return rooms.get(id) },
    'player:info': (_event, id, qn, decoders, options) => {
      if (!gates.validAttempt(options) || !playback.canPlay(id, options.owner)) throw Error('播放已停止或选流参数无效')
      return proxy.info(id, qn, decoders, options)
    },
    'player:diagnostics': (_event, id, revision) => proxy.diagnostics(id, revision),
    'player:signal': (_event, id, owner, kind) => proxy.signal(id, owner, kind),
    // A background run draws the window off screen and never shows it: the page is told it is seen, as on a desktop.
    // Told otherwise it pauses its animations and reports its pictures as unseen (playerMode.ts, integrations.css).
    'player:host': event => { const state = domHost.declare(event.sender); return offscreen ? { ...state, hidden: false } : state },
    'player:claim': (event, owner, id) => {
      // As player-runtime.ts: only the page that plays the room may claim, and only while the room is meant to play.
      if (!views.hosts(event.sender, id) || !views.canStream(id)) throw Error('播放已停止')
      gates.watchPlayerPage(playbackClients, event.sender, client => playback.releaseClient(client))
      return playback.claim(owner, id, event.sender.id)
    },
    'player:release': (event, owner) => playback.release(owner, event.sender.id),
    'player:view-state': (_event, id) => views.state(id), 'player:ui-state': (_event, id) => views.uiState(id),
    'player:playback-state': () => views.playbackState(), 'player:playback-mode': (_event, mode) => views.setMode(mode),
    'player:playback-limit': (_event, limit) => views.setLimit(limit),
    'player:sleep': (_event, request, current) => views.setSleep(request, current),
    'player:recording': (event, id, status) => views.reportRecording(event.sender, id, status),
    'player:mute-all': (_event, restore) => views.muteAll(restore),
    'player:ui-report': (event, state) => { if (round) console.log('ROUND UI',state.roomId,state.phase,state.message ?? ''); return views.report(event.sender, state) },
    'player:command': (event, command) => {
      const next = gates.gateSwitch(command, { fromWindow: !!uiWindow(event.sender), diagnostics: id => proxy.diagnostics(id),
        canPlay: (id, source) => playback.canPlay(id, source) && views.canStream(id), switchHost: (id, source) => proxy.switchHost(id, source), inFlight: switchInFlight })
      if (next) return views.command(event.sender, next)
    },
    'player:attach': (event, spec) => views.attach(uiWindow(event.sender), spec),
    'player:detach': (event, id) => views.detach(uiWindow(event.sender), id),
    'popout:state': () => popout.state(), 'popout:open': (_event, id) => {
      if (faults.popoutIpc) throw Error('模拟小窗打开失败')
      overlay.yieldPicture(id)
      return popout.open({ roomId: id, title: rooms.get(id).anchorName, liveStatus: 1 })
    },
    'popout:drag': (_event, roomId, dx, dy, first) => popout.drag(roomId, dx, dy, first),
    'popout:close': () => { if (faults.popoutClose) throw Error('模拟小窗收回失败'); return popout.close() }, 'window:fullscreen': () => false,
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
      if (recorder && request.url.startsWith('kaleido-stream://recording/')) return recorder.media(request)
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
    views = new PlayerViewService({ room: id => rooms.get(id), openRooms: () => [...rooms.keys()],
      publish: state => broadcast('player:view-changed', state),
      publishPlayback: state => broadcast('player:playback-changed', state) })
    popout = new PopoutService({ file: join(dir, 'player-popout.json'),
      displays,
      publish: state => broadcast('popout:changed', state) })
    overlay = new OverlayService({ file: join(dir, 'player-overlay.json'),
      displays,
      shortcuts: { register: () => true, unregister: () => {} },
      createWindow: bounds => (overlayWindow = createOverlayWindow(bounds, { offscreen, preload, load: view => { watch(view.webContents); void view.loadURL(url + '#overlay') } })),
      publish: state => { if (win && !win.isDestroyed()) win.webContents.send('overlay:changed', state) },
      // As index.ts: the main page's page for the overlay's picture becomes a view under the messages.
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
    // `focus` (the macOS desktop scenario): the window is brought to the front and focused after load instead.
    else if (desktop && showWindow && !focus) win.setAlwaysOnTop(true, 'floating')
    const { createDomPlayerHost } = load('player-dom')
    domHost = createDomPlayerHost({ window: () => win, playerView: views, playback, popout, overlay })
    // As app-window.ts: the one window the page may open is its own picture window. A background run keeps it off the
    // desktop: drawn off screen, and never shown (player-dom.ts shows it without activating it, which the background
    // runs forbid, tests/integration.cjs).
    win.webContents.setWindowOpenHandler(details => {
      const answer = (!faults.popoutWindow && domHost.windowOpen(details)) || { action: 'deny' }
      if (unseen && answer.overrideBrowserWindowOptions) {
        Object.assign(answer.overrideBrowserWindowOptions, { opacity: 0, focusable: false, hasShadow: false, show: false })
      }
      if (offscreen && answer.overrideBrowserWindowOptions) answer.overrideBrowserWindowOptions.webPreferences = { ...answer.overrideBrowserWindowOptions.webPreferences, offscreen: true }
      return answer
    })
    win.webContents.on('did-create-window', (child, details) => {
      popoutChild = child; watch(child.webContents); child.once('closed', () => { if (popoutChild === child) popoutChild = undefined })
      if (unseen) {
        // adopt() shows this window. Apply the same safeguards as its opener before handing it over.
        if (child.getOpacity() !== 0 || child.isFocusable()) { child.destroy(); throw Error('Unsafe unseen player window') }
        child.setIgnoreMouseEvents(true)
      }
      if (offscreen) child.showInactive = () => {}
      domHost.adopt(child, details)
    })
    // As app-lifecycle.ts does on a reload.
    win.webContents.on('did-navigate', () => proxy.dispose())
    const ui = page(win.webContents)
    // The suite owns its storage; use one renderer load instead of clearing and bootstrapping it twice.
    if (!url.startsWith('file:')) await win.webContents.session.clearStorageData({ origin: new URL(url).origin, storages: ['localstorage'] })
    // The page declares itself the pictures' host as it starts (playerMode.ts); the `player:host` answer above takes it.
    await win.loadURL(url)
    if (desktop && showWindow && focus) {
      win.show()
      app.focus({ steal: true })
      win.focus()
      await until(() => win.isVisible() && win.isFocused(), 'visible and focused macOS desktop fixture window')
      win.webContents.focus()
    }
    // The follow card would pop out over the players in the top-right corner; it reads this after the guide closes.
    await ui.evaluate('localStorage.setItem("followEgg.seen.v1","1");void 0')
    await until(() => domHost.host === win.webContents, 'the page hosts its pictures')
    if (retiredSwitch) {
      // 设置 → 直播画面 → 使用旧版画面 was on (removed 2026-12-18): the next start clears it, asks nothing, and still plays
      // every picture in the page.
      await ui.evaluate('localStorage.setItem("player.inDom.v1","off");void 0')
      await win.loadURL(url)
      await until(() => domHost.host === win.webContents, 'the page hosts its pictures after the upgrade')
      await ui.wait('document.querySelector(".account-name")')
      assert.equal(await ui.evaluate('localStorage.getItem("player.inDom.v1")'), null, 'the removed switch is cleared at start')
      assert.equal(await ui.evaluate('document.documentElement.classList.contains("players-in-dom")'), true, 'the page plays its pictures itself')
    }
    await ui.wait('document.querySelector(".account-name")')
    await ui.click('.tour-skip'); await ui.wait('!document.querySelector(".tour")')
    if (fixture.savedPreferences) {
      // Reopen the same isolated profile with existing viewer preferences before joining any room.
      await ui.evaluate(`Object.entries(${JSON.stringify(fixture.savedPreferences)}).forEach(([key, value]) => localStorage.setItem(key, value))`)
      await win.loadURL(url)
      await until(() => domHost.host === win.webContents, 'the page hosts its pictures after restoring preferences')
      await ui.wait('document.querySelector(".account-name") && !document.querySelector(".tour")')
    }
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
    // A real source takes its time; a round-play room first reads its item and position.
    const startLimit = sourceFactory ? 90000 : round ? 20000 : 8000
    {
      const context = { win, views, ui, host: ui, broadcast, rooms, playback, proxy, popout, overlay, overlayWindow: () => overlayWindow, domHost, popoutChild: () => popoutChild,
        roomConnections, sourceReads, proxyRequests, leases, faults, port, fixture, encoded, setMp4: value => { mp4 = value }, upstreamActive: () => active, checks, dir, built,
        liveReads, hls: hls && { requests: hls.requests, hosts: hlsHosts, log: hlsLog },
        shift, recorder, library, revealed, liveTap: read => { tapSource = read },
        // Every upstream connection so far, and what the page asked of the main process about rooms.
        connections: () => connections, joins: () => joins, joinFlags, wallOnlyCalls, leaveCalls }
      if (autoplay) {
        await ui.click('.player-toggle')
        await until(() => views.uiState(primaryRoomId)?.phase === 'playing', 'real video playing in the page', startLimit)
        await until(() => ui.evaluate('(()=>{const v=document.querySelector(".player-source video");return Boolean(v&&v.videoWidth>0&&v.currentTime>0)})()'), 'first video frame in the page', startLimit)
      }
      await research(context)
    }
  } catch (error) { console.error('Player scenario failed:', error); throw error }
  finally {
    if (recorder) await recorder.stopAll()
    views?.dispose(); popout?.dispose(); overlay?.dispose(); proxy.dispose()
    if (win && !win.isDestroyed()) win.destroy()
    protocol.unhandle('kaleido-stream')
    // A closing renderer (the picture window, the overlay's picture page) can still release a
    // lease or finish a queued report. Keep IPC installed until the renderers have actually gone away. Stop accepting
    // connections before draining the fixture server.
    const closed = new Promise(resolve => upstream.close(resolve))
    upstream.closeAllConnections()
    await closed
    await until(() => !renderers.size, 'player renderers closed before IPC teardown')
    for (const channel of channels) ipcMain.removeHandler(channel)
  }
}
