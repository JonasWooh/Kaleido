import { prepareStartup, traceStartup } from './startup'
import { createLayeredWindow, setReloadGuard, uiWindow, uiWindows, type UiWindow } from './layered-window'
import { PlayerViewService } from './player-view'
import type { PlaybackMode, PlayerShortcut, PlayerSurfaceSpec, PlayerCommand, PlayerUiState } from '../shared/player'
import type { DisplayPreferences } from '../shared/community'
import { PlaybackCoordinator } from './playback'
import { RiskDictionaryStore } from './risk-dictionary'
import { RiskPlannerService } from './risk-planner'
import type { RiskDictionary } from '../shared/textPlan'
import { writeFile } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { AppSettings, HistoryQuery, IpcResult, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus } from '@shared/types'
import { Menu, Notification, app, clipboard, dialog, globalShortcut, ipcMain, protocol, screen, shell, webContents } from 'electron'
import { readWindowState, restoredBounds, trackWindowState } from './window-state'
import { describeActiveWork } from './exit-guard'
import { ArchiveClient } from './archive-client'
import { ArchiveOverflowError, BufferedArchive } from './buffered-archive'
import { SettingsStore } from './settings'
import { readPreferences, writePreferences } from './preferences-files'
import { sanitizePreferences } from '../shared/preferences'
import { StyleAssetsService } from './bili/assets'
import { AuthService } from './bili/auth'
import { CookieJar } from './bili/cookies'
import { DanmakuSender } from './bili/danmaku'
import { CommunityService, communityGateway } from './bili/community'
import { initHttp, USER_AGENT } from './bili/http'
import { getRoomLotteries } from './bili/lottery'
import { parseRoomInput, resolveRoom } from './bili/room'
import { LotteryService } from './lottery'
import { SessionRankService } from './session-rank'
import { validExportOptions, type HistoryExportOptions, type HistorySearchQuery } from '@shared/history'
import type { RankKind } from '@shared/community'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomManager } from './rooms'
import { LiveMonitor } from './live-monitor'
import { AutoSendService } from './auto-send'
import { ScReservationService } from './sc-reservations'
import { LedgerService } from './ledger'
import { SqliteLedgerDb } from './ledger-db'
import { dayKey, filterLedger, ledgerCsv, normalizeLedgerFilter } from '@shared/ledger'
import { STREAM_SCHEME } from '@shared/player'
import { getPlayInfo } from './bili/stream'
import { StreamProxy } from './stream-proxy'
import { OverlayService } from './overlay'
import { createOverlayWindow, createPopoutWindow } from './overlay-window'
import { PopoutService } from './popout'
import type { AutoSendAction, AutoSendRequest } from '@shared/autoSend'
import type { ScReservationRequest } from '@shared/scReservation'

// Rebranding keeps existing local data and browser storage. Respect explicit test / user-data-dir overrides.
const originalUserData = app.getPath('userData')
const originalSessionData = app.getPath('sessionData')
if (originalUserData === join(app.getPath('appData'), app.getName()) && !app.commandLine.hasSwitch('user-data-dir')) {
  const legacyUserData = join(app.getPath('appData'), 'laplace-chat-local')
  mkdirSync(legacyUserData, { recursive: true })
  app.setPath('userData', legacyUserData)
  if (originalSessionData === originalUserData) app.setPath('sessionData', legacyUserData)
}
app.setName('LapChat Nexus')

// Two copies would share one login file and one SQLite database. The second one just brings the first forward.
if (!app.requestSingleInstanceLock()) app.exit(0)
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show(); mainWindow.focus()
})

// Must run before `ready`: lets the renderer fetch/stream the proxied live video like an ordinary https resource.
protocol.registerSchemesAsPrivileged([{ scheme: STREAM_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])

let mainWindow: UiWindow | null = null
let sessionReady: Promise<void> = Promise.resolve()
const QUIT_SAVE_TIMEOUT_MS = 15_000

const MIN_WINDOW = { width: 720, height: 480 }

function createWindow(): UiWindow {
  const stateFile = join(app.getPath('userData'), 'window-state.json')
  const saved = readWindowState(stateFile)
  const bounds = restoredBounds(saved, screen.getAllDisplays().map(d => d.workArea), screen.getPrimaryDisplay().workArea, MIN_WINDOW)
  const win = createLayeredWindow({
    show: false,
    width: 1280,
    height: 820,
    ...bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'LapChat Nexus',
    backgroundColor: '#14151a',
    // The packaged exe carries its own icon; while developing, the window would show Electron's.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  }, traceStartup)
  prepareStartup(win)
  if (saved.maximized) win.once('show', () => win.maximize())
  trackWindowState(win, stateFile)

  // Links (e.g. a streamer's space page) open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  loadRenderer(win)
  return win
}

/** The overlay is the same renderer bundle; `#overlay` makes main.tsx render the overlay page instead of the app. */
function loadRenderer(win: UiWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash ? `#${hash}` : ''}`).catch(error => console.error('[startup] 页面加载失败', error))
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined).catch(error => console.error('[startup] 页面加载失败', error))
  }
}


function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (_event, ...args): Promise<IpcResult<R>> => {
    try {
      // Render the window immediately, but never let an IPC request race persisted login loading.
      await sessionReady
      return { ok: true, data: await fn(...(args as A)) }
    } catch (err) {
      console.error(`[ipc ${channel}]`, err)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

app.whenReady().then(() => {
  traceStartup('Electron 就绪')
  // Electron's default English menu would appear on Alt, and its Ctrl+W would close the window without any question.
  Menu.setApplicationMenu(null)
  // Match the installer shortcut's AUMID; development uses Electron's executable identity.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'local.laplace-chat.desktop' : process.execPath)
  const jar = new CookieJar(join(app.getPath('userData'), 'session.bin'), undefined, status => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.authStorageChanged, status) })
  const dictionary = new RiskDictionaryStore(join(app.getPath('userData'), 'risk-dictionary.json'))
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  const archiveClient = new ArchiveClient(join(app.getPath('userData'), 'history.sqlite'))
  const reportArchiveError = (error: unknown): void => {
    console.error('[archive] save failed', error)
    const message = error instanceof ArchiveOverflowError ? error.message : '本地记录保存失败，未保存消息保留在内存中，将在下次保存时重试'
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.archiveError, message)
  }
  const archive = new BufferedArchive(archiveClient, reportArchiveError)
  /** While a pause request is being applied, new batches are no longer queued for saving. */
  let pausing = 0
  sessionReady = Promise.all([jar.load(), settings.load(), dictionary.load()]).then(() => {
    archive.configure(settings.get().saveIntervalSeconds)
    liveMonitor.configure(settings.get().liveReminders)
    playerView.setMode(settings.get().playbackMode ?? 'multi-single')
    if (settings.get().playbackLimit !== undefined) playerView.setLimit(settings.get().playbackLimit!)
  })
  initHttp(jar)
  const playerView = new PlayerViewService({ preload: join(__dirname, '../preload/index.js'), room: id => rooms.info(id),
    load: view => {
      if (process.env.ELECTRON_RENDERER_URL) void view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}#player`)
      else void view.webContents.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'player' })
    },
    publish: state => { for (const win of uiWindows()) win.webContents.send(IPC.playerViewChanged, state) },
    publishPlayback: state => { for (const win of uiWindows()) win.webContents.send(IPC.playbackChanged, state) },
  })
  ipcMain.handle(IPC.playerKey, (event, key: PlayerShortcut) => {
    const roomId = playerView.roomFor(event.sender)
    if (roomId && key && ['Escape','KeyF','KeyR','KeyL','Tab','Comma','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9'].includes(key.code)) {
      mainWindow?.webContents.send(IPC.playerShortcut, { ...key, roomId })
    }
    return { ok: true, data: undefined }
  })
  ipcMain.handle(IPC.playerViewState, (event, roomId?: number) => ({ ok: true, data: playerView.state(playerView.roomFor(event.sender) ?? roomId) }))
  ipcMain.handle(IPC.playerUiReport, (event, state: PlayerUiState) => {
    playerView.report(event.sender, state); return { ok: true, data: undefined }
  })
  ipcMain.handle(IPC.playerCommand, (event, command: PlayerCommand) => {
    try { playerView.command(event.sender, command); return { ok: true, data: undefined } }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  ipcMain.handle(IPC.playerUiState, (event, roomId?: number) => ({ ok: true, data: playerView.uiState(playerView.roomFor(event.sender) ?? roomId) }))
  handle(IPC.playbackState, () => playerView.playbackState())
  handle(IPC.playbackMode, async (mode: PlaybackMode) => {
    await sessionReady
    await settings.update({ playbackMode: mode })
    return playerView.setMode(mode)
  })
  handle(IPC.playbackLimit, async (limit: number | null) => {
    await sessionReady
    await settings.update({ playbackLimit: limit })
    return playerView.setLimit(limit)
  })
  ipcMain.handle(IPC.playerAttach, async (event, specs: PlayerSurfaceSpec[]) => {
    try {
      await sessionReady
      const win = uiWindow(event.sender)
      if (!win) throw new Error('找不到播放器所在窗口')
      return { ok: true, data: playerView.attach(win, specs) }
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) } }
  })
  ipcMain.handle(IPC.playerDetach, (event, id: string) => {
    const win = uiWindow(event.sender)
    if (win) playerView.detach(win, id)
    return { ok: true, data: undefined }
  })
  const playback = new PlaybackCoordinator(leases => {
    const owners = leases.map(lease => lease.owner)
    streams.retainOwners(owners)
    for (const contents of webContents.getAllWebContents()) if (!contents.isDestroyed()) contents.send(IPC.playerChanged, owners)
  })
  const playbackClients = new Set<number>()
  ipcMain.handle(IPC.playerClaim, async (event, owner: string, roomId: number) => {
    try {
      await sessionReady
      if (playerView.roomFor(event.sender) !== roomId || !playerView.canStream(roomId)) throw new Error('播放已停止')
      if (!playbackClients.has(event.sender.id)) {
        playbackClients.add(event.sender.id)
        const id = event.sender.id
        event.sender.once('destroyed', () => { playback.releaseClient(id); playbackClients.delete(id) })
        event.sender.on('did-start-loading', () => playback.releaseClient(id))
      }
      playback.claim(owner, roomId, event.sender.id)
      return { ok: true, data: undefined }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  ipcMain.handle(IPC.playerRelease, (event, owner: string) => { playback.release(owner, event.sender.id); return { ok: true, data: undefined } })
  const streams = new StreamProxy({ canPlay: (roomId, owner) => playerView.canStream(roomId) && playback.canPlay(roomId, owner), maxStreams: () => playerView.streamLimit, playInfo: getPlayInfo, fetch: (url, init) => fetch(url, init), userAgent: USER_AGENT })
  protocol.handle(STREAM_SCHEME, async (request) => { await sessionReady; return streams.handle(request) })
  const auth = new AuthService(jar)
  const sender = new DanmakuSender(auth, jar)
  const manualSendRooms = new Map<number, object>()
  const assets = new StyleAssetsService()
  let ledgerErrorAt = 0
  const ledger = new LedgerService({
    db: new SqliteLedgerDb(join(app.getPath('userData'), 'ledger.sqlite')),
    publish: () => {},
    publishUpdate: update => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.ledgerUpdate, update) },
    onError: (error) => {
      console.error('[ledger]', error)
      if (Date.now() - ledgerErrorAt < 10_000 || !mainWindow || mainWindow.isDestroyed()) return
      ledgerErrorAt = Date.now()
      mainWindow.webContents.send(IPC.ledgerError, '消费账本写入失败，付款本身不受影响；请检查磁盘空间或权限，并以 B 站记录为准')
    },
  })
  void sessionReady.then(() => ledger.ready())
  const revenue = new RevenueService(revenueGateway, async () => {
    await ledger.ready()
    const status = await auth.status(true)
    const csrf = jar.get('bili_jct')
    if (!status.loggedIn || !csrf) throw new Error('请先登录后再赠送礼物或发送 SC')
    return { uid: status.user.uid, csrf }
  }, Date.now, ledger)

  const overlay = new OverlayService({
    file: join(app.getPath('userData'), 'overlay.json'),
    createWindow: (bounds) => createOverlayWindow(bounds, { preload: join(__dirname, '../preload/index.js'), load: (win) => loadRenderer(win, 'overlay') }),
    displays: () => ({ workAreas: screen.getAllDisplays().map((d) => d.workArea), primary: screen.getPrimaryDisplay().workArea }),
    shortcuts: {
      // Another app may own the accelerator; the overlay still works through its own buttons.
      register: (accelerator, run) => { try { return globalShortcut.register(accelerator, run) } catch { return false } },
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
    },
    publish: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.overlayChanged, state) },
  })
  void overlay.load()
  const lottery = new LotteryService({
    read: getRoomLotteries,
    publish: (state) => { for (const win of uiWindows()) win.webContents.send(IPC.lotteryChanged, state) },
  })
  const sessionRank = new SessionRankService()
  handle(IPC.displayUpdate, (value: DisplayPreferences) => {
    overlay.setDisplay(value)
    lottery.setPreferences(value?.lotteryIcon !== false, value?.lotteryPopup === true)
  })
  const popout = new PopoutService({
    file: join(app.getPath('userData'), 'popout.json'),
    createWindow: (bounds) => createPopoutWindow(bounds, { preload: join(__dirname, '../preload/index.js'), load: (win) => loadRenderer(win, 'popout') }),
    displays: () => ({ workAreas: screen.getAllDisplays().map((d) => d.workArea), primary: screen.getPrimaryDisplay().workArea }),
    publish: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.popoutChanged, state) },
  })
  void popout.load()

  const send = (channel: string, payload: RoomEventBatch[] | RoomStatus): void => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
  }
  const rooms = new RoomManager(
    auth,
    jar,
    (batches) => {
      if (!pausing && settings.get().saveDanmaku) {
        archive.enqueue(batches)
      }
      send(IPC.roomEvents, batches)
      overlay.forward(batches)
    },
    (status) => {
      liveMonitor.status(status)
      reservations.observe(status.roomId, status.liveStatus, status.title)
      autoSend.observeStatus(status.roomId, status.liveStatus, status.title)
      playerView.observe(status.roomId)
      popout.observe(status.roomId, status.liveStatus, status.title)
      overlay.observe(status.roomId, status.liveStatus)
      sessionRank.status(status)
      // Heartbeats also report "connected"; only a real return from a dropped connection may have missed pushes.
      const previous = connectionStates.get(status.roomId)
      connectionStates.set(status.roomId, status.state)
      if (status.state === 'connected' && previous && previous !== 'connected') lottery.reconnected(status.roomId)
      send(IPC.roomStatus, status)
    },
    event => { autoSend.observeEvent(event); reservations.observeEvent(event); sessionRank.observe(event) },
    (roomId, update) => lottery.apply(roomId, update),
  )
  const connectionStates = new Map<number, RoomStatus['state']>()

  const community = new CommunityService({ uid: () => auth.uid, csrf: () => jar.get('bili_jct'),
    ensureChecked: () => auth.ensureChecked(), room: (roomId) => rooms.info(roomId), gateway: communityGateway })
  const riskPlanner = new RiskPlannerService()
  const autoSend = new AutoSendService({
    planner: riskPlanner,
    room: roomId => rooms.info(roomId), dictionary: () => dictionary.get(),
    uid: () => auth.uid, hasRoom: (roomId) => rooms.has(roomId), config: (roomId) => sender.getConfig(roomId),
    availableIn: (roomId) => sender.availableIn(roomId), send: (roomId, text, check, customMaxLength) => sender.send(roomId, text, check, customMaxLength),
    emoticons: roomId => sender.getEmoticons(roomId), sendEmoticon: (roomId, id, check) => sender.sendEmoticon(roomId, id, check),
    publish: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.autoSendChanged, state)
    },
  })
  handle(IPC.riskDictionaryGet, () => dictionary.get())
  handle(IPC.riskDictionaryPreview, (text: string, limit: number, mode: 'repeat' | 'split') => {
    if (typeof text !== 'string' || text.length > 50_000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !['repeat', 'split'].includes(mode)) throw new Error('无效的预览参数')
    return riskPlanner.preview(text.trim(), limit, dictionary.get(), mode)
  })
  handle(IPC.riskDictionaryUpdate, async (value: RiskDictionary) => {
    const result = await dictionary.update(value)
    autoSend.dictionaryUpdated()
    for (const win of uiWindows()) win.webContents.send(IPC.riskDictionaryChanged, result)
    return result
  })
  handle(IPC.autoSendState, (roomId: number) => autoSend.state(roomId))
  handle(IPC.autoSendList, () => autoSend.list())
  handle(IPC.autoSendStart, (request: AutoSendRequest) => autoSend.start(request))
  handle(IPC.autoSendControl, (roomId: number, action: AutoSendAction) => autoSend.control(roomId, action))
  const notifications = new Set<Notification>()
  const showNotification = (title: string, body: string, onClick?: () => void): void => {
    try {
      const notification = new Notification({ title, body, silent: true, timeoutType: 'default' })
      notifications.add(notification)
      notification.on('click', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show(); mainWindow.focus()
        onClick?.()
      })
      const release = () => notifications.delete(notification)
      notification.once('close', release); notification.once('failed', release)
      notification.show()
    } catch (error) { console.warn('[notification] unavailable', error) }
  }
  const countdownNotified = new Set<string>()
  const reservations = new ScReservationService({
    uid: () => auth.uid,
    catalog: (roomId) => revenue.catalog(roomId, 'superchat', true),
    roomInfo: (roomId) => community.roomInfo(String(roomId), true),
    danmakuConfig: (roomId) => sender.getConfig(roomId),
    sendDanmaku: (roomId, text, beforePost) => sender.send(roomId, text, beforePost),
    availableIn: (roomId) => sender.availableIn(roomId),
    watch: (info, onStatus, onEvent) => rooms.watch(info, onStatus, onEvent),
    pay: async (payment, beforeSubmit) => {
      const quote = await revenue.prepare({ source: 'superchat', roomId: payment.roomId, tierId: payment.tierId, text: payment.text })
      if (quote.uid !== payment.uid || quote.room.anchorUid !== payment.anchorUid || quote.totalGold !== payment.totalGold) {
        revenue.cancel(quote.id)
        throw new Error('账号、主播或金额与预约时不一致')
      }
      return revenue.confirm(quote.id, payment.amountText, (fresh) => {
        if (payment.requireLive && fresh.room.liveStatus !== 1) throw new Error('付款前主播未在直播')
        beforeSubmit()
      }, 'reservation')
    },
    publish: (list) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.scReservationChanged, list)
      // The countdown is the last chance to cancel; surface it even when the app is in the background.
      for (const item of list) {
        if (item.phase !== 'countdown' || countdownNotified.has(item.id)) continue
        countdownNotified.add(item.id)
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused() && Notification.isSupported()) {
          showNotification('预约 SC 即将发送', `${item.anchorName} · ¥${item.price}，约 10 秒后付款；点击回到应用可取消`)
        }
      }
    },
  })
  handle(IPC.scReservationList, () => reservations.list())
  handle(IPC.scReservationCreate, (request: ScReservationRequest) => reservations.create(request))
  handle(IPC.scReservationCancel, (id: string) => reservations.cancel(id))
  handle(IPC.scReservationDismiss, (id: string) => reservations.dismiss(id))
  const liveMonitor = new LiveMonitor({
    load: (roomId) => community.roomInfo(String(roomId), true),
    publish: (snapshots) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.liveRooms, snapshots)
      for (const snapshot of snapshots) {
        reservations.observe(snapshot.roomId, snapshot.liveStatus, snapshot.title)
        popout.observe(snapshot.roomId, snapshot.liveStatus, snapshot.title)
        overlay.observe(snapshot.roomId, snapshot.liveStatus)
        if (!rooms.has(snapshot.roomId)) continue
        rooms.patchInfo(snapshot.roomId, { title: snapshot.title, liveStatus: snapshot.liveStatus,
          anchorName: snapshot.anchorName, anchorFace: snapshot.anchorFace })
        // Also repairs the column's metadata after a missed push while reconnecting.
        send(IPC.roomStatus, { roomId: snapshot.roomId, ...rooms.connectionStatus(snapshot.roomId), title: snapshot.title, liveStatus: snapshot.liveStatus })
      }
    },
    notify: (notice) => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      mainWindow.webContents.send(IPC.liveStarted, notice)
      if (!settings.get().liveReminders.system || mainWindow.isFocused() || !Notification.isSupported()) return
      showNotification(`${notice.name} 开播了`, notice.title || `直播间 ${notice.roomId}`,
        () => mainWindow?.webContents.send(IPC.liveOpen, notice.roomId))
    },
  })
  handle(IPC.liveWatch, (favorites: unknown) => liveMonitor.setFavorites(favorites))
  handle(IPC.communityFollowing, (refresh?: boolean) => community.following(refresh))
  handle(IPC.communityRoom, (input: string, refresh?: boolean) => refresh
    ? liveMonitor.refresh(parseRoomInput(input), () => community.roomInfo(input, true)) : community.roomInfo(input))
  handle(IPC.communityUser, (roomId: number, uid: number) => community.user(roomId, uid))
  handle(IPC.communityMedals, (roomId: number, page?: number, refresh?: boolean) => community.medals(roomId, page, refresh))
  handle(IPC.communityWear, (roomId: number, medalId: number | null) => community.wear(roomId, medalId))
  handle(IPC.communityRank, (roomId: number, kind: RankKind, refresh?: boolean) => community.rank(roomId, kind, refresh))
  handle(IPC.appInfo, () => ({ version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    system: `${release()} ${process.arch}`, dataPath: app.getPath('userData') }))
  handle(IPC.openDataFolder, async () => {
    const failure = await shell.openPath(app.getPath('userData'))
    if (failure) throw new Error(failure)
  })
  handle(IPC.sessionRank, (roomId: number) => sessionRank.state(roomId))
  handle(IPC.lotteryState, (roomId: number) => lottery.state(roomId))
  handle(IPC.openRoomPage, async (roomId: unknown) => {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0) throw new Error('无效的直播间号')
    await shell.openExternal(`https://live.bilibili.com/${roomId}`)
  })

  handle(IPC.settingsGet, () => settings.get())
  const preferenceBackup = join(app.getPath('userData'), 'preferences-before-import.json')
  handle(IPC.preferencesExport, async (value: unknown) => {
    const file = sanitizePreferences(value)
    const options = { title: '导出设置', filters: [{ name: 'LapChat Nexus 设置', extensions: ['json'] }], defaultPath: `LapChatNexus-settings-${dayKey(Date.now())}.json` }
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writePreferences(picked.filePath, file, app.getVersion())
    return picked.filePath
  })
  handle(IPC.preferencesImport, async () => {
    const options = { title: '导入设置', filters: [{ name: 'LapChat Nexus 设置', extensions: ['json'] }], properties: ['openFile'] as ['openFile'] }
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    return readPreferences(picked.filePaths[0])
  })
  handle(IPC.preferencesBackup, (value: unknown) => writePreferences(preferenceBackup, value, app.getVersion()))
  handle(IPC.preferencesReadBackup, async () => {
    try { return await readPreferences(preferenceBackup) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('还没有导入前的设置备份'); throw error }
  })
  handle(IPC.settingsUpdate, async (patch: Partial<AppSettings>) => {
    // Messages received before the request are still saved; nothing after it is queued.
    rooms.flushPending()
    const pause = patch?.saveDanmaku === false
    if (pause) pausing++
    try {
      if (pause) await archive.sync()
      const next = await settings.update(patch)
      archive.configure(next.saveIntervalSeconds)
      liveMonitor.configure(next.liveReminders)
      if (patch.playbackMode !== undefined) playerView.setMode(next.playbackMode!)
      if (patch.playbackLimit !== undefined) playerView.setLimit(next.playbackLimit!)
      return next
    } finally { if (pause) pausing-- }
  })
  handle(IPC.historyPage, (roomId: number, query: HistoryQuery) => archive.page(roomId, query))
  handle(IPC.historyRooms, () => { rooms.flushPending(); return archive.rooms() })
  handle(IPC.historyClear, async (roomId: number) => {
    rooms.flushPending()
    await archive.clear(roomId)
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.historyCleared, roomId)
  })
  // Queued messages are written first, so these see everything received so far.
  const savedHistory = async (): Promise<ArchiveClient> => { rooms.flushPending(); await archive.sync(); return archiveClient }
  handle(IPC.historySearch, async (query: HistorySearchQuery) => (await savedHistory()).search(query))
  handle(IPC.historyContext, async (roomId: number, seq: number) => (await savedHistory()).context(roomId, seq))
  handle(IPC.historySessions, async (roomId: number) => (await savedHistory()).sessions(roomId))
  handle(IPC.historyExport, async (options: HistoryExportOptions) => {
    if (!validExportOptions(options)) throw new Error('无效的导出设置')
    const store = await savedHistory()
    const dialogOptions = { title: '导出本地记录', filters: [{ name: options.format.toUpperCase(), extensions: [options.format] }],
      defaultPath: join(app.getPath('documents'), `LapChatNexus-${options.roomId}-${dayKey(Date.now())}.${options.format}`) }
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (picked.canceled || !picked.filePath) return null
    return { path: picked.filePath, count: await store.exportFile(options, picked.filePath) }
  })
  handle(IPC.clipboardCopy, (text: string) => {
    if (typeof text !== 'string' || text.length > 10000) throw new Error('无效的复制内容')
    clipboard.writeText(text)
  })
  handle(IPC.clipboardRead, () => clipboard.readText())
  handle(IPC.authStatus, async () => ({ ...await auth.status(), storage: jar.storageStatus() }))
  handle(IPC.authStartQr, () => auth.startQr())
  handle(IPC.authPollQr, async (key: string) => {
    const result = await auth.pollQr(key)
    // Reconnect open rooms so danmaku arrive with real (unmasked) user names.
    if (result.state === 'success') {
      lottery.sessionChanged()
      playerView.reset(); playback.reset(); streams.reset()
      autoSend.reset()
      reservations.reset()
      revenue.reset()
      community.reset()
      sender.reset()
      rooms.restartAll()
    }
    return result
  })
  handle(IPC.authLogout, async () => {
    playerView.reset(); playback.reset(); streams.reset()
    autoSend.reset()
    reservations.reset()
    community.reset()
    revenue.reset()
    await auth.logout()
    lottery.sessionChanged()
    sender.reset()
    rooms.restartAll()
  })
  handle(IPC.roomJoin, async (input: string) => {
    const info = await resolveRoom(input)
    await Promise.all([
      auth.ensureBuvid(),
      (async () => { try { await archive.remember(info.roomId, info.anchorName); info.historyBefore = await archive.boundary(info.roomId) } catch (error) { console.error('[archive] unavailable', error) } })(),
    ])
    liveMonitor.open(info)
    sessionRank.open(info.roomId, info.liveStatus)
    rooms.join(info)
    lottery.open(info.roomId)
    return info
  })
  handle(IPC.roomLeave, async (roomId: number) => {
    if (revenue.isPaying(roomId) || reservations.list().some(item => item.roomId === roomId && item.action === 'superchat' && item.phase === 'sending')) throw new Error('付款正在处理，请等待结果后再关闭直播间')
    manualSendRooms.delete(roomId)
    autoSend.leave(roomId)
    revenue.leave(roomId)
    playerView.closeRoom(roomId)
    playback.stopRoom(roomId)
    streams.stop(roomId, true)
    overlay.roomClosed(roomId)
    popout.roomClosed(roomId)
    liveMonitor.close(roomId)
    rooms.leave(roomId)
    lottery.leave(roomId)
    sessionRank.leave(roomId)
    connectionStates.delete(roomId)
    // The room is closed either way; a save failure is reported separately and its messages stay queued.
    await archive.sync().catch(reportArchiveError)
  })
  handle(IPC.roomRefresh, async (roomId: number) => {
    if (!rooms.has(roomId)) throw new Error('直播间未打开')
    // Re-read title / live status / pinned SCs too; reconnecting must not wait on (or fail with) that lookup.
    const info = liveMonitor.refresh(roomId, () => resolveRoom(String(roomId))).catch((err) => {
      console.warn(`[room ${roomId}] refresh info failed`, err)
      return null
    })
    rooms.restart(roomId)
    const result = await info
    if (result && rooms.has(roomId)) {
      rooms.patchInfo(roomId, result)
    }
    return result
  })
  handle(IPC.roomSendConfig, (roomId: number) => sender.getConfig(roomId))
  const sendRoomCheck = (roomId: number): (() => void) => {
    if (!rooms.has(roomId)) throw new Error('直播间已关闭，未发送弹幕')
    const room = manualSendRooms.get(roomId) ?? {}
    manualSendRooms.set(roomId, room)
    return () => { if (!rooms.has(roomId) || manualSendRooms.get(roomId) !== room) throw new Error('直播间已关闭，未发送弹幕') }
  }
  handle(IPC.roomSendDanmaku, (roomId: number, text: string) => sender.send(roomId, text, sendRoomCheck(roomId)))
  handle(IPC.roomEmoticons, (roomId: number) => sender.getEmoticons(roomId))
  handle(IPC.roomSendEmoticon, (roomId: number, unique: string) => sender.sendEmoticon(roomId, unique, sendRoomCheck(roomId)))
  handle(IPC.assetsGet, () => assets.get())
  handle(IPC.revenueCatalog, (roomId: number, source: RevenueSource, fresh: boolean = false) => revenue.catalog(roomId, source, fresh))
  handle(IPC.revenuePrepare, (request: RevenueRequest) => revenue.prepare(request))
  handle(IPC.revenueConfirm, async (quoteId: string, amountText?: string) => {
    try { return await revenue.confirm(quoteId, amountText) }
    catch (err) {
      // RevenueService only throws before submission; transport failures after submission are receipts.
      return { state: 'failed' as const, message: `未发送：${err instanceof Error ? err.message : String(err)}` }
    }
  })
  handle(IPC.revenueCancel, (quoteId: string) => revenue.cancel(quoteId))
  handle(IPC.playerInfo, (roomId: unknown, qn: unknown) => streams.info(roomId, qn))
  handle(IPC.windowFullscreen, (on: unknown) => {
    if (typeof on !== 'boolean') throw new Error('无效的全屏设置')
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen() !== on) mainWindow.setFullScreen(on)
    return on
  })
  handle(IPC.popoutState, () => popout.state())
  handle(IPC.popoutOpen, (roomId: unknown) => {
    const info = typeof roomId === 'number' ? rooms.info(roomId) : undefined
    if (!info) throw new Error('请先在主窗口打开这个直播间')
    // One picture per room: the overlay outranks the picture window, so give the picture back first.
    const shown = overlay.state()
    if (shown.open && shown.roomId === info.roomId && shown.preferences.showVideo) overlay.update({ showVideo: false })
    return popout.open({ roomId: info.roomId, title: info.anchorName || `直播间 ${info.roomId}`, subtitle: info.title, liveStatus: info.liveStatus })
  })
  handle(IPC.popoutClose, () => popout.close())
  handle(IPC.overlayState, () => overlay.state())
  handle(IPC.overlayOpen, (roomId: unknown) => {
    const info = typeof roomId === 'number' ? rooms.info(roomId) : undefined
    if (!info) throw new Error('请先在主窗口打开这个直播间')
    const state = overlay.open(info.roomId, info.anchorName || `直播间 ${info.roomId}`, info.liveStatus)
    if (state.preferences.showVideo) popout.roomClosed(info.roomId)
    return state
  })
  handle(IPC.overlayClose, () => overlay.close())
  handle(IPC.overlayLock, (locked: unknown) => overlay.setLocked(locked))
  handle(IPC.overlayUpdate, (patch: unknown) => {
    const state = overlay.update(patch)
    if (state.preferences.showVideo && state.roomId !== undefined) popout.roomClosed(state.roomId)
    return state
  })
  handle(IPC.overlayResize, (width: unknown, height: unknown) => overlay.resize(width, height))
  handle(IPC.ledgerGet, async () => { await ledger.ready(); return ledger.snapshot() })
  handle(IPC.ledgerPreferences, async (patch: unknown) => { await ledger.ready(); return ledger.setPreferences(patch) })
  handle(IPC.ledgerMark, async (id: unknown, verdict: unknown, note: unknown) => { await ledger.ready(); return ledger.mark(id, verdict, note) })
  handle(IPC.ledgerClear, async () => { await ledger.ready(); return ledger.clear() })
  handle(IPC.ledgerExport, async (filter: unknown) => {
    await ledger.ready()
    const entries = filterLedger(ledger.snapshot().entries, normalizeLedgerFilter(filter))
    if (!entries.length) throw new Error('没有可导出的记录')
    const options = { title: '导出消费账本', filters: [{ name: 'CSV', extensions: ['csv'] }],
      defaultPath: join(app.getPath('documents'), `LapChatNexus-消费账本-${dayKey(Date.now())}.csv`) }
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writeFile(picked.filePath, ledgerCsv(entries), 'utf8')
    return picked.filePath
  })

  mainWindow = createWindow()
  /**
   * A native dialog on purpose: it must still work when the page is hung, and closing is where a stuck page matters most.
   * `exitConfirmed` keeps the close and quit paths from asking twice.
   */
  let exitConfirmed = false
  let asking: Promise<boolean> | undefined
  const confirmLeaving = (action: string, proceed: string): Promise<boolean> => {
    const lines = describeActiveWork({ reservations: reservations.list(), paying: revenue.isAnyPaying() })
    if (!lines.length) return Promise.resolve(true)
    asking ??= dialog.showMessageBox(mainWindow!, { type: 'warning', title: 'LapChat Nexus', message: `${action}会中断正在进行的任务`, detail: `${lines.join('\n')}\n\n这些任务不会在之后自动恢复。`,
      buttons: [proceed, '取消'], defaultId: 1, cancelId: 1, noLink: true }).then(({ response }) => response === 0).finally(() => { asking = undefined })
    return asking
  }
  setReloadGuard(mainWindow, () => confirmLeaving('刷新窗口', '仍然刷新'))
  mainWindow.on('close', (event) => {
    if (exitConfirmed || !describeActiveWork({ reservations: reservations.list(), paying: revenue.isAnyPaying() }).length) return
    event.preventDefault()
    void confirmLeaving('关闭窗口', '仍然关闭').then(leave => {
      if (!leave || !mainWindow || mainWindow.isDestroyed()) return
      exitConfirmed = true
      mainWindow.close()
    })
  })
  // Reloads/crashes never leave a sender running without its visible controls.
  // Reservations too: their countdown (the last chance to cancel) must always be on screen.
  mainWindow.webContents.on('did-navigate', () => { manualSendRooms.clear(); autoSend.reset(); reservations.reset('界面已刷新，预约已取消'); streams.dispose() })
  mainWindow.webContents.on('render-process-gone', () => { manualSendRooms.clear(); autoSend.reset(); reservations.reset('界面异常退出，预约已取消') })
  mainWindow.on('closed', () => {
    mainWindow = null
    // Closing the window ends 独轮车 right away, without waiting for the app to finish quitting.
    autoSend.reset()
    // The overlay and picture window would otherwise keep the app alive with no main window.
    overlay.dispose()
    popout.dispose()
  })

  let quitting = false
  let closing = false
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    if (closing) return
    closing = true
    revenue.reset()
    autoSend.dispose()
    riskPlanner.dispose()
    reservations.dispose()
    playerView.dispose()
    streams.dispose()
    overlay.dispose()
    popout.dispose()
    lottery.dispose()
    liveMonitor.dispose()
    for (const notification of notifications) notification.close()
    notifications.clear()
    rooms.dispose()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`本地记录在 ${QUIT_SAVE_TIMEOUT_MS / 1000} 秒内未完成保存`)), QUIT_SAVE_TIMEOUT_MS)
    })
    void Promise.race([archive.close(), timeout]).catch((error) => {
      console.error('[archive] final save failed', error)
      dialog.showErrorBox('本地记录未能全部保存', `请检查磁盘空间或权限。尚未写入的消息可能丢失。\n${String(error)}`)
    }).finally(async () => {
      clearTimeout(timer)
      // An unresponsive worker must never keep the app alive.
      await archiveClient.terminate().catch(() => {})
      // A payment still in flight stays `submitting` on disk and is shown as 待核实 next time.
      ledger.close()
      quitting = true
      app.quit()
    })
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
