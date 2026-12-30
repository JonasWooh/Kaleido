import { createWindow, loadRenderer } from './app-window'
import { installApplicationMenu } from './app-menu'
import { installAppLifecycle } from './app-lifecycle'
import { replacesPage } from './reconnect'
import { createIpcHandler, handleWithEvent, markIpcPage } from './ipc-handler'
import { createPlayerRuntime } from './player-runtime'
import { registerPreferencesIpc, registerHistoryIpc, registerLedgerIpc } from './data-ipc'
import { traceStartup } from './startup'
import { uiWindows, type UiWindow } from './layered-window'
import type { DisplayPreferences } from '../shared/community'
import { RiskDictionaryStore } from './risk-dictionary'
import { RiskPlannerService } from './risk-planner'
import type { RiskDictionary } from '../shared/textPlan'
import { mkdirSync } from 'node:fs'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import { IPC } from '../shared/ipc'
import type { AppSettings, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus, StorageInfo, UpdateSource } from '@shared/types'
import { Notification, WebContentsView, app, clipboard, dialog, globalShortcut, ipcMain, powerSaveBlocker, protocol, screen, session, shell } from 'electron'
import { startFailed } from './start-failure'
import { nativeDialogOpen, pickFile } from './native-dialog'
import { createDomPlayerHost } from './player-dom'
import { ArchiveClient } from './archive-client'
import { BufferedArchive } from './buffered-archive'
import { archiveErrorReporter } from './archive-errors'
import { SettingsStore } from './settings'
import { MuteShortcut } from './mute-shortcut'
import { PaymentConsentStore } from './payment-consent'
import { CountdownVisibility } from './countdown-visibility'
import { StyleAssetsService } from './bili/assets'
import { AuthService, loginProblem } from './bili/auth'
import { accountReset } from './account-scope'
import { createRoomReconciler, keptRooms } from './room-reconcile'
import { CookieJar } from './bili/cookies'
import { DanmakuSender, unconfirmedAsResult } from './bili/danmaku'
import { CommunityService, communityGateway } from './bili/community'
import { USER_AGENT, initHttp } from './bili/http'
import { getPlayInfo } from './bili/stream'
import { roomBatchPausedUntil } from './bili/room-base'
import { RecordingLibrary } from './recording-library'
import { createRecorderService } from './recorder/service'
import { createRecordingAwake } from './recording-awake'
import { takesPlace } from '../shared/recorder'
import { getRoomLotteries } from './bili/lottery'
import { canonicalRoomId, getRecentDanmaku, parseRoomInput, resolveRoom, roomsBaseInfo } from './bili/room'
import { LiveDiscoveryService, liveSearchUrl } from './bili/live-discovery'
import { LotteryService } from './lottery'
import { SessionRankService } from './session-rank'
import type { RankKind } from '@shared/community'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomManager } from './rooms'
import { RoomReplies } from './room-replies'
import { WALL_ONLY_MESSAGE_LIMIT } from '../shared/messageMemory'
import type { DanmakuReply } from '@shared/types'
import { LiveMonitor } from './live-monitor'
import { RecentNotices } from './recent-notices'
import { DynamicsPush } from './dynamics-push'
import { DynamicsMonitor } from './dynamics-monitor'
import { DynamicsStore } from './dynamics-store'
import { dynamicDetail, dynamicsGateway, roomUids } from './bili/dynamics'
import { replyGateway } from './bili/replies'
import { DynamicInteractions } from './dynamic-interactions'
import { noticeBody, noticeTitle } from '../shared/dynamics'
import { archivesRoom } from '../shared/settings'
import { AutoSendService } from './auto-send'
import { countdownNotice, payThroughRevenue, reservationResultNotice, ScReservationService } from './sc-reservations'
import { LedgerService } from './ledger'
import { SqliteLedgerDb } from './ledger-db'
import { DEFAULT_PLAYBACK_MODE, STREAM_SCHEME } from '../shared/player'
import { OverlayService } from './overlay'
import { createOverlayWindow } from './overlay-window'
import { PopoutService } from './popout'
import { chooseUserData } from './user-data'
import { DISK_CACHE_BYTES, OFFLINE_FILE, prepareRecords, requestRecordsFolder, stageRecords, startRecords, storageUsage, type RecordsPlace } from './storage'
import { createFullSpeed } from './full-speed'
import { childGone, installDiagnostics, pageDiagnostics } from './diagnostics'
import { UpdateChecker, type Origin } from './update-check'
import { UpdateInstaller } from './update-install'
import { bootInfo, plainFs } from './code-bundle'
import { UPDATE_PUBLIC_KEY } from './update-key'
import { CNB_REPOSITORY } from './update-mirror'
import { appVersion } from './version'
import type { AutoSendAction, AutoSendRequest } from '@shared/autoSend'
import { isActiveReservation, type ScReservationRequest } from '../shared/scReservation'

// The start-up entry (boot.ts) ran first: it picked the data folder and decided that this code is the one to run, from
// the installed package or from a downloaded bundle. Absent only when this file is started on its own.
const boot = bootInfo()
if (!boot) {
  // Data lives in %APPDATA%\Kaleido; the first start after the rename moves the old folder there (see user-data.ts).
  // Explicit test / --user-data-dir overrides are left alone.
  const originalUserData = app.getPath('userData')
  const originalSessionData = app.getPath('sessionData')
  if (originalUserData === join(app.getPath('appData'), app.getName()) && !app.commandLine.hasSwitch('user-data-dir')) {
    const { path: userData } = chooseUserData(app.getPath('appData'))
    mkdirSync(userData, { recursive: true })
    app.setPath('userData', userData)
    if (originalSessionData === originalUserData) app.setPath('sessionData', userData)
  }
}
app.setName('Kaleido')
// Before `ready`. Without a size the HTTP cache only grows (341 MB on one machine after five weeks).
app.commandLine.appendSwitch('disk-cache-size', String(DISK_CACHE_BYTES))

// Two copies would share one login file and one SQLite database. The second one just brings the first forward.
if (!app.requestSingleInstanceLock()) app.exit(0)
// From here on warnings and errors are also kept in <data folder>/logs, and an uncaught fault no longer ends the app.
const log = installDiagnostics(join(app.getPath('userData'), 'logs'), `Kaleido ${appVersion()}${boot && boot.baseVersion !== appVersion() ? `（安装包 ${boot.baseVersion}）` : ''} · Electron ${process.versions.electron} · ${process.platform} ${release()}`)
// The pages' errors, hangs and crashes go into the same log (diagnostics.ts); every window's page, the overlay's included.
const watchPage = pageDiagnostics((level, parts) => console[level](...parts))
app.on('web-contents-created', (_event, contents) => watchPage(contents))
// Said once, at the start that went back (the state keeps it for 设置 → 关于 until that version is tried again).
if (boot?.failed && Date.now() - boot.failed.at < 60_000) console.warn(`[update] ${boot.failed.version} 启动失败，已回到 ${appVersion()}`)
/** Set once the window's lifecycle is installed (app-lifecycle.ts). */
let reopenAfterQuit: (() => boolean) | undefined
function revealMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show(); mainWindow.focus()
}
app.on('second-instance', () => {
  // Started again while this copy saves before quitting: it opens again when that is done.
  if (reopenAfterQuit?.()) return
  revealMainWindow()
})
if (process.platform === 'darwin') app.on('activate', revealMainWindow)

// Must run before `ready`: lets the renderer fetch/stream the proxied live video like an ordinary https resource.
protocol.registerSchemesAsPrivileged([{ scheme: STREAM_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])

/** How long opening a room waits for where its saved records end (`roomJoin`). */
const ROOM_JOIN_RECORDS_MS = 2000
let mainWindow: UiWindow | null = null
/**
 * The main window is full screen because the page asked (the 窗口全屏 buttons of the focus stage and the wall) and has
 * not left it since. A full screen entered any other way (on a Mac, the window's green button) is not the page's to
 * end: a replaced page leaves only its own (app-lifecycle.ts).
 */
let fullscreenByPage = false
let sessionReady: Promise<void> = Promise.resolve()

const handle = createIpcHandler(() => sessionReady)
const handlePayment = createIpcHandler(() => sessionReady, () => mainWindow?.webContents)

app.whenReady().then(() => {
  traceStartup('Electron 就绪')
  installApplicationMenu({ about: () => { revealMainWindow(); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.appOpenSettings, 'about') } })
  // Match the installer shortcut's AUMID; development uses Electron's executable identity.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'local.kaleido.desktop' : process.execPath)
  const jar = new CookieJar(join(app.getPath('userData'), 'session.bin'), undefined, status => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.authStorageChanged, status) })
  const dictionary = new RiskDictionaryStore(join(app.getPath('userData'), 'risk-dictionary.json'))
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  // Per account, apart from settings.json: nothing that saves or imports settings can switch payments on.
  const paymentConsent = new PaymentConsentStore(join(app.getPath('userData'), 'payment-consent.json'))
  const dynamicsStore = new DynamicsStore(join(app.getPath('userData'), 'dynamics.json'))
  // The records may live in a folder the user chose (another drive); a move asked for last time happens here, before
  // anything opens the database.
  // Synchronous on purpose (everything below opens the database it picks). A folder on a drive that is slow to answer
  // (a sleeping disk, a network share that is gone) holds the start here; the log says for how long.
  // Except copying a whole database to the chosen folder (storage.ts `stageRecords`): that runs off the main thread
  // while the window comes up (正在启动…, then the app with its settings button waiting; the taskbar button shows
  // progress). Nothing opens the database before `sessionReady`, which waits for it: every IPC handler waits for that,
  // rooms are only opened through one, and saving starts once it is there.
  const userData = app.getPath('userData')
  const recordsStarted = performance.now()
  const recordsStart = startRecords(userData)
  const recordsMoving = 'stage' in recordsStart
  // Until the copy is done this names no database anything has opened; it is replaced before anything can.
  let records: RecordsPlace = 'place' in recordsStart ? recordsStart.place : { file: join(userData, OFFLINE_FILE) }
  let recordsSettled = !recordsMoving
  const reportRecords = (): void => {
    const recordsMs = Math.round(performance.now() - recordsStarted)
    if (recordsMs >= 1000) console.warn(`[storage] the records folder took ${recordsMs} ms to ${recordsMoving ? 'move' : 'check'}`)
    if (records.problem) console.warn('[storage]', records.problem)
  }
  // Created before the move below so its `place` never depends on when the copy settles; the worker starts at the
  // first request, and every request waits for `sessionReady`.
  const archiveClient = new ArchiveClient(records.file, undefined, records.absorb)
  const recordsReady = !('stage' in recordsStart) ? Promise.resolve() : stageRecords(userData, undefined, undefined, recordsStart.stage).then(staged => {
    records = prepareRecords(userData, undefined, staged)
    archiveClient.place(records.file, records.absorb)
  }).catch((error: unknown) => {
    records = { file: join(userData, OFFLINE_FILE), problem: `移动记录失败：${error instanceof Error ? error.message : String(error)}。本次记录暂存在默认位置。` }
  }).finally(() => {
    recordsSettled = true
    reportRecords()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1)
  })
  if (!recordsMoving) reportRecords()
  // At most one notice every 10 s, with the reason and the count of dropped messages (archive-errors.ts).
  const reportArchiveError = archiveErrorReporter(message => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.archiveError, message) })
  const archive = new BufferedArchive(archiveClient, reportArchiveError, undefined, reportArchiveError.recovered)
  sessionReady = Promise.all([jar.load(), settings.load(), paymentConsent.load(), dictionary.load(), dynamicsStore.load(), recordsReady]).then(() => {
    archive.configure(settings.get().saveIntervalSeconds)
    void archiveClient.setRetention(settings.get().historyKeepDays ?? 0, false, settings.get().historyKeepRooms).catch(error => console.error('[archive] retention', error))
    liveMonitor.configure(settings.get().liveReminders)
    dynamics.configure(settings.get().dynamicReminders)
    playerView.setMode(settings.get().playbackMode ?? DEFAULT_PLAYBACK_MODE)
    muteShortcut.start(settings.get().muteShortcut)
    if (settings.get().playbackLimit !== undefined) playerView.setLimit(settings.get().playbackLimit!)
    // After the start-up rush: the helper it runs takes about a second of one core.
    setTimeout(() => fullSpeed.setEnabled(settings.get().backgroundFullSpeed === true), 5000).unref()
  })
  // Windows may slow an app that has neither the foreground window nor sound (full-speed.ts). When the user has switched
  // this on (设置 → 直播画面; off by default), each process of the app opts out once, and new ones (a window's page, a
  // restarted GPU process) are picked up a moment after they appear.
  const fullSpeed = createFullSpeed({ pids: () => app.getAppMetrics().map(metric => metric.pid), log: message => console.warn(message) })
  const refreshFullSpeed = (): void => { setTimeout(() => fullSpeed.refresh(), 3000).unref() }
  app.on('web-contents-created', refreshFullSpeed)
  app.on('child-process-gone', (_event, details) => {
    const gone = childGone(details)
    if (gone) console.warn(gone)
    refreshFullSpeed()
  })
  initHttp(jar)
  const { playerView, playback, streams } = createPlayerRuntime({ handle, sessionReady, settings,
    room: id => rooms.info(id), openRooms: () => rooms.openRooms(), shift: (id, tape) => recorder.shift(id, tape), media: request => recorder.media(request),
    timelines: () => recorder.shifts(), broadcast: (roomId, liveTime) => recorder.broadcast(roomId, liveTime), liveTap: roomId => recorder.liveTap(roomId) })
  const auth = new AuthService(jar)
  const sender = new DanmakuSender(auth, jar, roomId => rooms.info(roomId)?.anchorUid)
  const manualSendRooms = new Map<number, object>()
  const assets = new StyleAssetsService()
  let ledgerErrorAt = 0
  const ledger = new LedgerService({
    getUid: () => auth.uid,
    db: new SqliteLedgerDb(join(app.getPath('userData'), 'ledger.sqlite')),
    publish: () => {},
    publishUpdate: update => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.ledgerUpdate, update) },
    onError: (error) => {
      console.error('[ledger]', error)
      if (Date.now() - ledgerErrorAt < 10_000 || !mainWindow || mainWindow.isDestroyed()) return
      ledgerErrorAt = Date.now()
      mainWindow.webContents.send(IPC.ledgerError, '消费账本读写失败（不影响付款），请检查磁盘空间或权限，并以 B 站记录为准')
    },
  })
  void sessionReady.then(() => ledger.ready())
  const revenue = new RevenueService(revenueGateway, async () => {
    await ledger.ready()
    const status = await auth.status(true)
    const csrf = jar.get('bili_jct')
    if (!status.loggedIn || !csrf) throw new Error('请先登录后再赠送礼物或发送 SC')
    return { uid: status.user.uid, csrf }
  }, Date.now, ledger, uid => auth.uid === uid && paymentConsent.allowed(uid),
    uid => paymentConsent.confirmations(uid), uid => paymentConsent.revision(uid))

  const muteShortcut = new MuteShortcut(globalShortcut, () => playerView.toggleMuteAll())
  app.once('will-quit', () => muteShortcut.dispose())
  const overlay = new OverlayService({
    file: join(app.getPath('userData'), 'overlay.json'),
    createWindow: (bounds) => createOverlayWindow(bounds, { preload: join(__dirname, '../preload/index.js'), load: (win) => { markIpcPage(win.webContents, 'overlay'); loadRenderer(win, 'overlay') } }),
    displays: () => ({ workAreas: screen.getAllDisplays().map((d) => d.workArea), primary: screen.getPrimaryDisplay().workArea }),
    shortcuts: {
      // Another app may own the accelerator; the overlay still works through its own buttons.
      register: (accelerator, run) => { try { return globalShortcut.register(accelerator, run) } catch { return false } },
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
    },
    publish: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.overlayChanged, state) },
    pictureView: (contents) => new WebContentsView({ webContents: contents }),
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
    displays: () => ({ workAreas: screen.getAllDisplays().map((d) => d.workArea), primary: screen.getPrimaryDisplay().workArea }),
    publish: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.popoutChanged, state) },
  })
  void popout.load()
  // The main page plays every picture and declares itself once per load; see player-dom.ts.
  const domPlayers = createDomPlayerHost({ window: () => mainWindow, playerView, playback, popout, overlay })
  handleWithEvent(IPC.playerHost, async (event) => {
    try {
      await sessionReady
      return { ok: true, data: domPlayers.declare(event.sender) }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })

  const send =(channel: string, payload: RoomEventBatch[] | RoomStatus): void => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
  }
  /** Rooms opened from the monitor wall without a column: connected and playing, never saved to the archive. */
  const wallOnlyRooms = new Set<number>()
  const replies = new RoomReplies()
  const replyLimit = (roomId: number) => wallOnlyRooms.has(roomId) ? WALL_ONLY_MESSAGE_LIMIT : settings.liveMessageLimit
  /** Which rooms are saved, as the settings are now (settings.get copies them: once per batch of rooms, not per room). */
  const recordChoice = (): ((roomId: number) => boolean) => {
    const current = settings.get()
    return roomId => archivesRoom(current, roomId, wallOnlyRooms)
  }
  // 录像: saves a room's stream to files. Its reads carry every codec: nothing is decoded, so H.265 is as good as H.264.
  // A recording alone (no picture, no sound) does not keep a Mac awake; recording-awake.ts does, from the first to the last.
  const recordingAwake = createRecordingAwake({ start: () => powerSaveBlocker.start('prevent-app-suspension'), stop: id => powerSaveBlocker.stop(id) })
  const recorder = createRecorderService({ handle, file: join(app.getPath('userData'), 'recorder.json'), videos: app.getPath('videos'), ready: sessionReady,
    // Every change of a recording's state passes here on its way to the page.
    send: (channel, payload) => {
      recordingAwake.update(payload.recordings.filter(takesPlace).length)
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
      playerView.publishTimelines(payload.shifts ?? [], mainWindow)
    },
    chooseFolder: async () => {
      const options = { title: '选择保存录像的文件夹', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
      const picked = await pickFile(mainWindow, options)
      return picked.canceled ? undefined : picked.filePaths[0]
    },
    library: new RecordingLibrary(join(app.getPath('userData'), 'recordings.sqlite')),
    reveal: async (path, file) => { if (file) shell.showItemInFolder(path); else { const failure = await shell.openPath(path); if (failure) throw new Error(failure) } },
    playInfo: (roomId, qn) => getPlayInfo(roomId, qn, undefined, { hevc: true, av1: true }), rooms: roomsBaseInfo, roomsPausedUntil: roomBatchPausedUntil, userAgent: USER_AGENT,
    streams, pictured: roomId => playerView.showsRoom(roomId),
    // Asked only once a request or a session runs, after `rooms` below is made.
    openRoom: roomId => rooms.info(roomId),
    canonical: canonicalRoomId })
  const rooms = new RoomManager(
    auth,
    jar,
    (batches) => {
      // Each room's own record choice, otherwise the all-rooms switch (asked once the switch is done for a room being switched).
      archive.enqueue(batches, recordChoice)
      for (const batch of batches) if (rooms.has(batch.roomId)) replies.observe(batch, replyLimit(batch.roomId))
      send(IPC.roomEvents, batches)
      overlay.forward(batches)
    },
    (status) => {
      const previousLiveStatus = playerView.state(status.roomId).liveStatus
      if (status.liveStatus !== undefined && previousLiveStatus !== undefined && previousLiveStatus !== status.liveStatus) streams.stop(status.roomId)
      liveMonitor.status(status)
      recorder.observe(status.roomId, status.liveStatus)
      reservations.observe(status.roomId, status.liveStatus, status.title)
      autoSend.observeStatus(status.roomId, status.liveStatus, status.title)
      // Heartbeats and audience counts arrive every few seconds per room; only the title and the live state are shown
      // by a picture, so only those re-place the pictures and republish what is playing.
      if (status.title !== undefined || status.liveStatus !== undefined) playerView.observe(status.roomId)
      popout.observe(status.roomId, status.liveStatus, status.title)
      overlay.observe(status.roomId, status.liveStatus, status.state)
      sessionRank.status(status)
      // Heartbeats also report "connected"; only a real return from a dropped connection may have missed pushes.
      const previous = connectionStates.get(status.roomId)
      connectionStates.set(status.roomId, status.state)
      if (status.state === 'connected' && previous && previous !== 'connected') lottery.reconnected(status.roomId)
      send(IPC.roomStatus, status)
    },
    (event, receivedAt, retiring) => { if (!retiring) autoSend.observeEvent(event, receivedAt); sessionRank.observe(event) },
    (roomId, update) => lottery.apply(roomId, update),
    () => settings.blockLotteryDanmaku,
    getRecentDanmaku,
  )
  const connectionStates = new Map<number, RoomStatus['state']>()

  const community = new CommunityService({ uid: () => auth.uid, csrf: () => jar.get('bili_jct'),
    ensureChecked: () => auth.ensureChecked(), room: (roomId) => rooms.info(roomId), gateway: communityGateway })
  const discovery = new LiveDiscoveryService()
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
  const countdowns = new CountdownVisibility()
  const canCancel = () => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() &&
    !mainWindow.isMinimized() && mainWindow.isEnabled() && !nativeDialogOpen()
  const reservations = new ScReservationService({
    uid: () => auth.uid,
    catalog: (roomId) => revenue.catalog(roomId, 'superchat', true),
    roomInfo: (roomId) => community.roomInfo(String(roomId), true),
    danmakuConfig: (roomId) => sender.getConfig(roomId),
    sendDanmaku: (roomId, text, beforePost) => sender.send(roomId, text, beforePost),
    availableIn: (roomId) => sender.availableIn(roomId),
    watch: (info, onStatus, onEvent) => rooms.watch(info, onStatus, onEvent),
    pay: payThroughRevenue(revenue),
    paymentsAllowed: uid => paymentConsent.allowed(uid),
    paymentVersion: uid => paymentConsent.revision(uid),
    paymentBusy: () => revenue.isAnyPaying(),
    countdownVisible: (id, fireAt) => canCancel() && countdowns.visible(id, fireAt),
    countdownInterrupted: (id, fireAt) => countdowns.interrupted(id, fireAt),
    publish: (list) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.scReservationChanged, list)
      // The countdown is the last chance to cancel; surface it, and how it ended, even when the app is in the background.
      const away = !!mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused() && Notification.isSupported()
      for (const id of countdownNotified) {
        const item = list.find(entry => entry.id === id)
        if (item && isActiveReservation(item)) continue
        countdownNotified.delete(id)
        const notice = item && away ? reservationResultNotice(item) : undefined
        if (notice) showNotification(notice.title, notice.body)
      }
      for (const item of list) {
        if (item.phase !== 'countdown' || countdownNotified.has(item.id)) continue
        countdownNotified.add(item.id)
        // Shown but unfocused, the countdown runs by itself; minimized or hidden, it waits for the window to come back.
        if (away) { const notice = countdownNotice(item, canCancel()); showNotification(notice.title, notice.body) }
      }
    },
  })
  handlePayment(IPC.scReservationVisible, (ids: string[]) => {
    const active = reservations.list().filter(item => item.action === 'superchat' &&
      (item.phase === 'countdown' || (item.phase === 'checking' && item.countdownAt !== undefined)))
    countdowns.report(canCancel() && Array.isArray(ids) ? active.filter(item => ids.includes(item.id)).map(item => item.id) : [])
    // A countdown starts once its banner is seen, and goes back to waiting when it has been out of sight.
    if (active.length) reservations.countdownSeen()
  })
  handlePayment(IPC.scReservationList, () => reservations.list())
  handlePayment(IPC.scReservationCreate, (request: ScReservationRequest) => reservations.create(request))
  handlePayment(IPC.scReservationCancel, (id: string) => reservations.cancel(id))
  handlePayment(IPC.scReservationDismiss, (id: string) => reservations.dismiss(id))
  handlePayment(IPC.paymentsGet, (uid: unknown) => {
    if (!auth.uid || auth.uid !== uid) throw new Error('登录账号已变化，请重新确认')
    return paymentConsent.enabledAt(uid)
  })
  handlePayment(IPC.paymentsConfirmations, (uid: unknown) => {
    if (!auth.uid || auth.uid !== uid) throw new Error('登录账号已变化，请重新确认')
    return paymentConsent.confirmations(uid)
  })
  handlePayment(IPC.paymentsSetConfirmations, async (uid: unknown, value: unknown) => {
    if (!auth.uid) await auth.ensureChecked()
    if (!auth.uid || uid !== auth.uid) throw new Error('登录账号已变化，请重新确认')
    return paymentConsent.setConfirmations(uid, value)
  })
  // Only for the account signed in now: a window still showing the previous account cannot switch this one.
  handlePayment(IPC.paymentsSet, async (uid: unknown, on: unknown) => {
    if (!auth.uid) await auth.ensureChecked()
    if (!auth.uid || uid !== auth.uid) throw new Error('登录账号已变化，请重新确认')
    // Locked in memory before the first await; the account's reserved SCs end in the same step.
    const saved = paymentConsent.set(uid, on)
    if (on === false) {
      revenue.invalidateConfirmations()
      reservations.cancelPayments(auth.uid)
    }
    return saved
  })
  const recent = new RecentNotices()
  const liveMonitor = new LiveMonitor({
    load: (roomId) => community.roomInfo(String(roomId), true, true),
    loadMany: roomsBaseInfo,
    publish: (snapshots, source) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.liveRooms, snapshots)
      for (const snapshot of snapshots) {
        const { roomId, liveStatus } = snapshot, title = snapshot.titleUnavailable ? undefined : snapshot.title
        if (liveStatus !== 1) recent.ended(roomId)
        popout.observe(roomId, liveStatus, title)
        overlay.observe(roomId, liveStatus)
        // Published only on a change, for open and favourite rooms alike; reservations recheck over HTTP before acting.
        if (source !== 'resume') reservations.observe(roomId, liveStatus, title)
        const info = rooms.info(roomId)
        if (!info) continue
        // A push has already patched the room. Only a fresh HTTP correction advances the background baseline here.
        const changed = info.liveStatus !== liveStatus
        const renamed = title !== undefined && (info.titleUnavailable || info.title !== title)
        rooms.patchInfo(roomId, { ...(title !== undefined ? { title, titleUnavailable: false } : {}), liveStatus,
          anchorName: snapshot.anchorName, anchorFace: snapshot.anchorFace })
        if (!changed && !renamed) continue
        const status = { roomId, ...rooms.connectionStatus(roomId), title, liveStatus }
        if (changed) {
          streams.stop(roomId)
          sessionRank.status(status)
          recorder.observe(roomId, liveStatus)
        }
        autoSend.observeStatus(roomId, liveStatus, title, false)
        playerView.observe(roomId)
        send(IPC.roomStatus, status)
      }
    },
    notify: (notice, allowSystem) => {
      recent.started(notice)
      if (!mainWindow || mainWindow.isDestroyed()) return
      mainWindow.webContents.send(IPC.liveStarted, notice)
      if (!allowSystem || !settings.get().liveReminders.system || mainWindow.isFocused() || !Notification.isSupported()) return
      showNotification(`${notice.name} 开播了`, notice.title || `直播间 ${notice.roomId}`,
        () => mainWindow?.webContents.send(IPC.liveOpen, notice.roomId))
    },
  })
  const dynamicsPush = new DynamicsPush()
  const dynamics = new DynamicsMonitor({
    gateway: dynamicsGateway,
    uid: () => auth.uid,
    ensureChecked: () => auth.ensureChecked(),
    loginRejected: () => auth.recheck(),
    resolveUid: async (roomId) => rooms.info(roomId)?.anchorUid || (await community.roomInfo(String(roomId), false, true)).anchorUid,
    // Open rooms already know their streamer; the rest are asked for together.
    resolveUids: async (roomIds) => {
      const found = new Map<number, number>(), rest: number[] = []
      for (const roomId of roomIds) {
        const uid = rooms.info(roomId)?.anchorUid
        if (uid) found.set(roomId, uid); else rest.push(roomId)
      }
      if (rest.length) for (const [roomId, uid] of await roomUids(rest)) found.set(roomId, uid)
      return found
    },
    detail: dynamicDetail,
    store: dynamicsStore,
    publish: state => {
      const payload = dynamicsPush.payload(state)
      if (mainWindow && !mainWindow.isDestroyed() && payload !== undefined) mainWindow.webContents.send(IPC.dynamicsChanged, payload)
    },
    notify: (notice, system, items) => {
      recent.dynamics(items, notice.summary, Date.now())
      if (!mainWindow || mainWindow.isDestroyed()) return
      mainWindow.webContents.send(IPC.dynamicsNotice, notice)
      if (!system || mainWindow.isFocused() || !Notification.isSupported()) return
      showNotification(noticeTitle(system), noticeBody(system), () => mainWindow?.webContents.send(IPC.dynamicsOpen))
    },
  })
  handle(IPC.liveRecent, (uid: unknown) => recent.list(!!uid && uid === auth.uid, roomId => liveMonitor.monitored(roomId)))
  // Both monitors validate the same favorites before updating their own subscriptions.
  handle(IPC.liveWatch, (favorites: unknown) => {
    const snapshots = liveMonitor.setFavorites(favorites)
    dynamics.setFavorites(favorites)
    return snapshots
  })
  handle(IPC.dynamicsState, (open?: unknown) => {
    if (typeof open === 'boolean') dynamicsPush.open = open
    const state = dynamics.state()
    if (open !== false) return state
    return state.status === 'off' ? 0 : state.unread
  })
  handle(IPC.dynamicsRead, (uid?: unknown) => dynamics.read(uid))
  handle(IPC.dynamicsRefresh, (uid?: unknown) => dynamics.refresh(uid))
  handle(IPC.dynamicsMore, (uid?: unknown, filter?: unknown) => dynamics.more(uid, filter))
  handle(IPC.dynamicsAuthor, (uid: unknown) => dynamics.author(uid))
  const interactions = new DynamicInteractions({
    uid: () => auth.uid, csrf: () => jar.get('bili_jct'), ensureChecked: () => auth.ensureChecked(),
    gateway: replyGateway, detail: dynamicDetail,
    liked: (id, liked) => dynamics.patchLike(id, liked), refreshed: item => dynamics.refreshItem(item),
  })
  handle(IPC.dynamicsDetail, (id: unknown) => interactions.detail(id))
  handle(IPC.dynamicsStats, (ids: unknown) => dynamics.refreshStats(ids))
  handle(IPC.dynamicsLike, (id: unknown, liked: unknown) => interactions.like(id, liked))
  handle(IPC.repliesList, (target: unknown, sort: unknown, page?: unknown) => interactions.replies(target, sort, page))
  handle(IPC.repliesChildren, (target: unknown, root: unknown, page?: unknown) => interactions.children(target, root, page))
  handle(IPC.repliesLike, (target: unknown, rpid: unknown, liked: unknown) => interactions.likeReply(target, rpid, liked))
  handle(IPC.repliesPost, (target: unknown, message: unknown, reply?: unknown) => interactions.post(target, message, reply))
  handle(IPC.repliesEmotes, (refresh?: unknown) => interactions.emotes(refresh))
  handle(IPC.repliesChargeEmotes, (up: unknown, refresh?: unknown) => interactions.chargeEmotes(up, refresh))
  const discoveryScope = (scope: unknown, intent: unknown): scope is string =>
    typeof scope === 'string' && /^[\da-f-]{36}$/i.test(scope) && typeof intent === 'number' && Number.isSafeInteger(intent) && intent > 0
  handleWithEvent(IPC.communityDiscover, async (event, scope: unknown, intent: number, input: unknown) => {
    try {
      if (event.sender !== mainWindow?.webContents || !discoveryScope(scope, intent)) throw new Error('无效的直播查询')
      await sessionReady
      return { ok: true, data: await discovery.read(scope, intent, input) }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handleWithEvent(IPC.communityCancelDiscovery, (event, scope: unknown, intent: number) => {
    if (event.sender === mainWindow?.webContents && discoveryScope(scope, intent)) discovery.cancel(scope, intent)
    return { ok: true, data: undefined }
  })
  handle(IPC.openLiveSearch, (keyword: unknown) => shell.openExternal(liveSearchUrl(keyword)))
  handle(IPC.communityFollowing, (refresh?: boolean) => community.following(refresh))
  handle(IPC.communityFollowingPage, (page?: number) => community.followingPage(page))
  // `background`: a risk refusal fails at once instead of trying room_init (the column's later read of its pinned SCs).
  handle(IPC.communityRoom, async (input: string, refresh?: boolean, background?: boolean | 'resume') => {
    if (!refresh) return community.roomInfo(input)
    const id = parseRoomInput(input), open = rooms.info(id)
    const info = await liveMonitor.refresh(id, () => community.roomInfo(input, true, background === true || background === 'resume'),
      background === 'resume' ? 'resume' : undefined)
    if (open && open === rooms.info(id) && info.roomId === id && info.danmakuReply !== undefined) rooms.patchInfo(id, { danmakuReply: info.danmakuReply })
    return info
  })
  handle(IPC.communityRoomStates, (roomIds: unknown, refresh?: unknown) => community.roomStates(roomIds, refresh === true))
  handle(IPC.communityUser, (roomId: number, uid: number) => community.user(roomId, uid))
  handle(IPC.communityMedals, (roomId: number, page?: number, refresh?: boolean) => community.medals(roomId, page, refresh))
  handle(IPC.communityWear, (roomId: number, medalId: number | null) => community.wear(roomId, medalId))
  handle(IPC.communityRank, (roomId: number, kind: RankKind, refresh?: boolean) => community.rank(roomId, kind, refresh))
  handle(IPC.appInfo, () => ({ version: appVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    system: `${release()} ${process.arch}`, dataPath: app.getPath('userData') }))
  handle(IPC.openDataFolder, async () => {
    const failure = await shell.openPath(app.getPath('userData'))
    if (failure) throw new Error(failure)
  })
  const storageProblem = async (): Promise<string | undefined> => {
    const warning = await archiveClient.mergeWarning().catch(() => '本地记录暂时无法读取')
    // A damaged settings file turns 本地记录 off with everything else; it is said where the records are (after
    // sessionReady, which `handle` waits for, so the file has been read).
    return [records.problem, warning, settings.problem].filter(Boolean).join('\n') || undefined
  }
  const storageInfo = async (): Promise<StorageInfo> => ({ ...await storageUsage(app.getPath('userData'), records.file),
    recordsFolder: dirname(records.file), recordsCustom: dirname(records.file) !== app.getPath('userData'),
    ...(records.pending ? { recordsPending: records.pending } : {}), recordsProblem: await storageProblem() })
  handle(IPC.storageInfo, storageInfo)
  handle(IPC.storageProblem, storageProblem)
  handle(IPC.storageClearCache, async () => {
    // Only what can be fetched or compiled again: pictures, scripts' compiled code and the GPU's shaders.
    await session.defaultSession.clearCache()
    await session.defaultSession.clearCodeCaches({})
    await session.defaultSession.clearStorageData({ storages: ['shadercache'] })
    return storageInfo()
  })
  handle(IPC.storageCompact, async () => {
    // What is waiting to be saved goes in first, so the rewrite does not sit between a message and its place on disk.
    await archive.sync().catch(() => {})
    await archiveClient.compact()
    return storageInfo()
  })
  handle(IPC.storageChooseRecords, async () => {
    const options = { title: '选择保存弹幕记录的文件夹', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const picked = await pickFile(mainWindow, options)
    if (picked.canceled || !picked.filePaths[0]) return null
    records = { ...requestRecordsFolder(app.getPath('userData'), picked.filePaths[0], records), ...(records.problem && !records.pending ? { problem: records.problem } : {}) }
    return storageInfo()
  })
  handle(IPC.storageResetRecords, async () => {
    records = requestRecordsFolder(app.getPath('userData'), undefined, records)
    return storageInfo()
  })
  // Asks first when a reservation or payment would be cut short, as closing the window does (app-lifecycle.ts).
  let relaunch: (() => Promise<boolean>) | undefined
  handle(IPC.appRelaunch, async () => { await relaunch?.() })
  // Opening About only reads local state, even if a scheduled check is overdue.
  // Installing from inside the app needs the start-up entry and a package to fall back to (boot.ts); without them a
  // new version is only ever a link.
  // Each platform has releases of its own (update-check.ts `releaseLine`); this installation asks for its platform's.
  const bundles = boot?.updates ? { runtime: boot.runtime, publicKey: UPDATE_PUBLIC_KEY, platform: process.platform } : undefined
  // The mirror holds the Windows releases only: a Mac asks GitHub, whatever source its settings file names.
  const mirror = CNB_REPOSITORY && process.platform !== 'darwin' ? { repository: CNB_REPOSITORY, publicKey: UPDATE_PUBLIC_KEY } : undefined
  const updateSource = (): UpdateSource => mirror ? settings.get().updateSource ?? 'auto' : 'auto'
  const checkers = new Map<UpdateSource, UpdateChecker>()
  let preferred: Origin | undefined
  let desktopOffer: { source: UpdateSource; version: string } | undefined
  const installer = boot?.updates && bundles ? new UpdateInstaller({ ...bundles, mirror: mirror?.repository, dir: boot.updates, current: appVersion(), fs: plainFs(),
    onProgress: progress => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.appUpdateProgress, progress) } }) : undefined
  handle(IPC.appCheckUpdate, async (repository: unknown, force: unknown) => {
    // What is already on this machine (downloaded, or failed to start) is said without asking anyone. `cached` only
    // reads the last answer from disk, so a check by hand is remembered with automatic checks off too.
    if (force !== true && force !== 'cached' && settings.get().checkUpdates !== true) return { current: appVersion(), checkedAt: 0, ...installer?.status() }
    const source = updateSource()
    let updates = checkers.get(source)
    if (!updates) {
      const file = join(app.getPath('userData'), source === 'auto' ? 'update-check.json' : `update-check-${source}.json`)
      updates = new UpdateChecker({ file, current: appVersion(), bundles, mirror, source, platform: process.platform })
      checkers.set(source, updates)
    }
    const result = force === 'cached' ? await updates.cached() : await updates.check(repository, force === true)
    if (source === 'auto' && result?.code?.source) preferred = result.code.source
    if (force !== 'cached' && source === (settings.get().updateSource ?? 'auto')) {
      desktopOffer = !force && result?.latest && result.url && result.attemptedAt === undefined ? { source, version: result.latest } : undefined
    }
    return { current: appVersion(), checkedAt: 0, ...result, ...installer?.status() }
  })
  // The page can request the last automatic offer once. The main process supplies all notification text.
  handle(IPC.appNotifyUpdate, (version: unknown) => {
    const offer = desktopOffer
    if (!offer || offer.version !== version || offer.source !== (settings.get().updateSource ?? 'auto')) return
    desktopOffer = undefined
    if (!settings.get().checkUpdates || !mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused() || mainWindow.isFullScreen() || !Notification.isSupported()) return
    const status = installer?.status()
    if (status?.staged === version || status?.failed === version) return
    showNotification(`Kaleido ${offer.version} 可用`, `当前版本 ${appVersion()}，点击查看更新`, () => mainWindow?.webContents.send(IPC.appUpdateOpen))
  })
  // Only ever on the user's own click in 设置 → 关于 (update-install.ts). It takes effect at the next start.
  handle(IPC.appDownloadUpdate, async (repository: unknown, tag: unknown) => {
    if (!installer) throw new Error('此版本不支持应用内更新，请到发布页下载')
    const source = updateSource()
    await installer.download(repository, tag, source, preferred)
    return installer.status()
  })
  handle(IPC.appCancelUpdate, () => { installer?.cancel() })
  // The page is up: a bundle that was on trial since this start is kept (code-bundle.ts).
  ipcMain.on(IPC.startup, (event, stage: unknown) => { if (stage === 'ready' && mainWindow && event.sender === mainWindow.webContents) boot?.confirm() })
  handle(IPC.sessionRank, (roomId: number) => sessionRank.state(roomId))
  handle(IPC.lotteryState, (roomId: number) => lottery.state(roomId))
  handle(IPC.openRoomPage, async (roomId: unknown) => {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0) throw new Error('无效的直播间号')
    await shell.openExternal(`https://live.bilibili.com/${roomId}`)
  })

  handle(IPC.settingsGet, () => {
    const current = settings.get()
    return muteShortcut.unavailable(current.muteShortcut) ? { ...current, muteShortcutUnavailable: true } : current
  })
  registerPreferencesIpc(handle, () => mainWindow)
  handle(IPC.settingsUpdate, async (patch: Partial<AppSettings>) => {
    const pause = patch?.saveDanmaku !== undefined || patch?.recordRooms !== undefined
    const save = () => {
      if (!pause) return settings.update(patch)
      rooms.flushForArchive()
      return archive.withRecordingPaused(undefined, () => settings.update(patch))
    }
    const next = patch?.muteShortcut === undefined ? await save() : await muteShortcut.change(patch.muteShortcut, save)
    if (patch.saveIntervalSeconds !== undefined) archive.configure(next.saveIntervalSeconds)
    if (patch.liveMessageLimit !== undefined) for (const id of rooms.openRooms()) replies.resize(id, replyLimit(id))
    if (patch.historyKeepDays !== undefined || patch.historyKeepRooms !== undefined) await archiveClient.setRetention(next.historyKeepDays ?? 0, true, next.historyKeepRooms)
    if (patch.liveReminders !== undefined) liveMonitor.configure(next.liveReminders)
    if (patch.dynamicReminders !== undefined) dynamics.configure(next.dynamicReminders)
    if (patch.playbackMode !== undefined) playerView.setMode(next.playbackMode!)
    if (patch.playbackLimit !== undefined) playerView.setLimit(next.playbackLimit!)
    if (patch.backgroundFullSpeed !== undefined) fullSpeed.setEnabled(next.backgroundFullSpeed === true)
    return next
  })
  handle(IPC.settingsRecordRoom, async (roomId: unknown, on: unknown) => {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0 || typeof on !== 'boolean') throw new Error('无效的直播间')
    rooms.flushPending(roomId)
    return archive.withRecordingPaused(roomId, () => settings.recordRoom(roomId, on))
  })
  handle(IPC.settingsKeepRoom, async (roomId: unknown, days: unknown) => {
    const next = await settings.keepRoom(roomId, days)
    await archiveClient.setRetention(next.historyKeepDays ?? 0, true, next.historyKeepRooms)
    return next
  })
  registerHistoryIpc({ handle, mainWindow: () => mainWindow, archive, archiveClient,
    temporary: () => records.file === join(app.getPath('userData'), OFFLINE_FILE), flushRooms: () => rooms.flushForArchive(),
    ownLimits: () => settings.get().historyKeepRooms })
  handle(IPC.clipboardCopy, (text: string) => {
    if (typeof text !== 'string' || text.length > 10000) throw new Error('无效的复制内容')
    clipboard.writeText(text)
  })
  handle(IPC.clipboardRead, () => clipboard.readText())
  // Every change of account (QR login, logout, a session that expired, a stored login confirmed late) resets the same
  // list, in the same turn as the switch, and every window hears the new state.
  const resetAccount = accountReset({ lottery, playerView, playback, streams, autoSend, reservations, revenue, community,
    discovery, dynamics, interactions, sender, rooms })
  auth.listen((status, accountChanged, requested) => {
    // Reconnects open rooms too, so danmaku arrive with real (unmasked) user names. Pictures belong to no account: only
    // a QR login or a logout the user asked for stops them, not a login confirmed late or a session found expired.
    if (accountChanged) {
      recent.accountChanged()
      resetAccount({ keepPictures: !requested })
    }
    for (const win of uiWindows()) if (!win.isDestroyed()) win.webContents.send(IPC.authChanged, status)
  })
  const paymentBusy = (): boolean => revenue.isAnyPaying() || reservations.submittedCount() > 0
  // A check that fails answers what is known (a stored login is `unconfirmed`), so the window never shows 未登录 for it.
  handle(IPC.authStatus, async () => ({ ...await auth.status().catch((error: unknown) =>
    ({ ...auth.current(), problem: loginProblem(error) })), storage: jar.storageStatus() }))
  const handleLogin = createIpcHandler(() => sessionReady, () => mainWindow?.webContents)
  handleLogin(IPC.authCancelQr, (key: string) => auth.cancelQr(key))
  handleLogin(IPC.authStartQr, () => auth.startQr())
  handleLogin(IPC.authPollQr, (key: string) => auth.pollQr(key, () => {
    if (paymentBusy()) throw new Error('付款正在处理，请等待结果后再扫码登录')
  }))
  handleLogin(IPC.authLogout, () => {
    if (paymentBusy()) throw new Error('付款正在处理，请等待结果后再退出登录')
    // Drops the in-memory identity (and resets the account's services) before waiting on the server.
    return auth.logout()
  })
  /** A payment for the room is under way: closing it is refused (the page asks first; this is the main process's own check). */
  const roomPaying = (roomId: number): boolean => revenue.isPaying(roomId) ||
    reservations.list().some(item => item.roomId === roomId && item.action === 'superchat' && item.phase === 'sending')
  const reconciler = createRoomReconciler({ openRooms: () => rooms.openRooms(), close: roomId => closeRoom(roomId), busy: roomPaying })
  // Include the old page's last batches, even when no new socket will be opened. Never reuse an old boundary.
  const savedBoundary = async (roomId: number): Promise<number | undefined> => {
    try {
      const before = await archive.boundaryWithin(roomId, ROOM_JOIN_RECORDS_MS)
      if (before === undefined) console.warn(`[archive] room ${roomId} opened before its saved records answered`)
      return before
    } catch (error) { console.error('[archive] unavailable', error); return undefined }
  }
  handle(IPC.roomJoin, async (input: string, wallOnly?: unknown) => {
    // A reload while the room is read or opened leaves no page waiting for it: see `orphaned` below.
    const page = reconciler.page()
    const id = parseRoomInput(input)
    const existing = wallOnly !== true && reconciler.inherited(id) && !wallOnlyRooms.has(id) && rooms.info(id)
    if (existing) {
      reconciler.claimed(id)
      rooms.flushPending(id)
      const historyBefore = await savedBoundary(id)
      if (page !== reconciler.page() || existing !== rooms.info(id) || wallOnlyRooms.has(id)) throw new Error('直播间已关闭')
      // Copy after the wait so pushes win. The original list of pins could be hours old or contain deleted SCs.
      return { ...existing, historyBefore, superChats: undefined, resumed: true }
    }
    const info = await resolveRoom(input, false, { base: true })
    if (reconciler.page() === page) reconciler.claimed(info.roomId)
    // Marked before the connection starts, so not one batch of a wall-only room reaches the archive. For a room that
    // is already open, what it received so far is handed on first, under the choice it arrived with.
    rooms.flushPending(info.roomId)
    if (wallOnly === true) wallOnlyRooms.add(info.roomId)
    else wallOnlyRooms.delete(info.roomId)
    replies.resize(info.roomId, replyLimit(info.roomId))
    void archive.remember(info.roomId, info.anchorName).catch(error => console.error('[archive] unavailable', error))
    const [, before] = await Promise.all([
      // One of the risk-control inputs, not a condition: the room was read already and connects without it. The
      // connection asks for it again (`RoomConnection.connect`).
      auth.ensureBuvid().catch((error: unknown) => console.warn('[auth] buvid unavailable, connecting without it', error)),
      savedBoundary(info.roomId),
    ])
    if (before !== undefined) info.historyBefore = before
    liveMonitor.open(info)
    sessionRank.open(info.roomId, info.liveStatus)
    replies.open(info.roomId)
    rooms.join(info)
    lottery.open(info.roomId)
    if (reconciler.page() !== page && reconciler.orphaned(info.roomId)) {
      console.warn(`[rooms] closed after the page was reloaded, asked for by the old page: ${info.roomId}`)
      await archive.sync().catch(reportArchiveError)
    }
    return info
  })
  handle(IPC.roomWallOnly, (roomId: unknown, on: unknown) => {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0 || typeof on !== 'boolean') throw new Error('无效的直播间')
    // Messages wait up to 100 ms to be handed on, and whether they are saved is decided then. Hand on what is waiting
    // first: what arrived while the room was in the wall only is not saved once it gets a column, and the other way round.
    rooms.flushPending(roomId)
    if (on) wallOnlyRooms.add(roomId)
    else wallOnlyRooms.delete(roomId)
    replies.resize(roomId, replyLimit(roomId))
  })
  const closeRoom = (roomId: number): void => {
    manualSendRooms.delete(roomId)
    replies.close(roomId)
    autoSend.leave(roomId)
    revenue.leave(roomId)
    playerView.closeRoom(roomId)
    playback.stopRoom(roomId)
    void recorder.closeRoom(roomId)
    streams.stop(roomId, true)
    overlay.roomClosed(roomId)
    popout.roomClosed(roomId)
    liveMonitor.close(roomId)
    rooms.leave(roomId)
    wallOnlyRooms.delete(roomId)
    lottery.leave(roomId)
    sessionRank.leave(roomId)
    connectionStates.delete(roomId)
  }
  handle(IPC.roomLeave, async (roomId: number) => {
    if (roomPaying(roomId)) throw new Error('付款正在处理，请等待结果后再关闭直播间')
    closeRoom(roomId)
    // The room is closed either way; a save failure is reported separately and its messages stay queued.
    await archive.sync().catch(reportArchiveError)
  })
  handle(IPC.roomReconcile, async (keep: unknown) => {
    const closed = reconciler.reconcile(keptRooms(keep))
    if (closed.length) {
      console.warn(`[rooms] closed after the page was reloaded, not in its list: ${closed.join(', ')}`)
      await archive.sync().catch(reportArchiveError)
    }
    return closed
  })
  handle(IPC.roomRefresh, async (roomId: number) => {
    if (!rooms.has(roomId)) throw new Error('直播间未打开')
    // Re-read title / live status / pinned SCs too; reconnecting must not wait on (or fail with) that lookup.
    const info = liveMonitor.refresh(roomId, () => resolveRoom(String(roomId), false, { base: true })).catch((err) => {
      console.warn(`[room ${roomId}] refresh info failed`, err)
      return null
    })
    rooms.restart(roomId)
    streams.stop(roomId)
    playerView.refresh(roomId)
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
  handle(IPC.roomSendDanmaku, (roomId: number, text: string, reply?: DanmakuReply) => {
    const check = sendRoomCheck(roomId)
    if (reply === undefined) return unconfirmedAsResult(sender.send(roomId, text, check))
    return unconfirmedAsResult(sender.reply(roomId, text, reply, () => { check(); replies.check(rooms.info(roomId), reply) }))
  })
  handle(IPC.roomEmoticons, (roomId: number, refresh?: boolean) => sender.getEmoticons(roomId, refresh === true))
  handle(IPC.roomSendEmoticon, (roomId: number, unique: string) => unconfirmedAsResult(sender.sendEmoticon(roomId, unique, sendRoomCheck(roomId))))
  handle(IPC.assetsGet, (retry?: unknown) => assets.get(retry === true))
  handlePayment(IPC.revenueCatalog, (roomId: number, source: RevenueSource, fresh: boolean = false) => revenue.catalog(roomId, source, fresh))
  handlePayment(IPC.revenuePrepare, (request: RevenueRequest) => revenue.prepare(request))
  handlePayment(IPC.revenueConfirm, async (quoteId: string, amountText?: string, direct?: boolean) => {
    try { return await revenue.confirm(quoteId, amountText, undefined, direct === true ? 'direct' : 'manual') }
    catch (err) {
      // RevenueService only throws before submission; transport failures after submission are receipts.
      return { state: 'failed' as const, message: `未发送：${err instanceof Error ? err.message : String(err)}` }
    }
  })
  handlePayment(IPC.revenueCancel, (quoteId: string) => revenue.cancel(quoteId))
  handle(IPC.windowFullscreen, (on?: unknown) => {
    if (on !== undefined && typeof on !== 'boolean') throw new Error('无效的全屏设置')
    if (!mainWindow || mainWindow.isDestroyed()) return false
    if (on === undefined || mainWindow.isFullScreen() === on) return mainWindow.isFullScreen()
    mainWindow.setFullScreen(on)
    fullscreenByPage = on
    // macOS changes it in an animation; `window:fullscreen-changed` follows once it has. Windows changes it at once.
    return process.platform === 'darwin' ? on : mainWindow.isFullScreen()
  })
  handle(IPC.popoutState, () => popout.state())
  handle(IPC.popoutOpen, (roomId: unknown) => {
    const info = typeof roomId === 'number' ? rooms.info(roomId) : undefined
    if (!info) throw new Error('请先在主窗口打开该直播间')
    // One picture per room: the overlay on the same room gives its picture up, for this opening only.
    overlay.yieldPicture(info.roomId)
    return popout.open({ roomId: info.roomId, title: info.anchorName || `直播间 ${info.roomId}`, subtitle: info.title, liveStatus: info.liveStatus })
  })
  handle(IPC.popoutDrag, (roomId: unknown, dx: unknown, dy: unknown, first: unknown) => popout.drag(roomId, dx, dy, first))
  handle(IPC.popoutClose, () => popout.close())
  handle(IPC.overlayState, () => overlay.state())
  handle(IPC.overlayOpen, (roomId: unknown) => {
    const info = typeof roomId === 'number' ? rooms.info(roomId) : undefined
    if (!info) throw new Error('请先在主窗口打开该直播间')
    const state = overlay.open(info.roomId, info.anchorName || `直播间 ${info.roomId}`, info.liveStatus, connectionStates.get(info.roomId))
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
  handle(IPC.overlayVideoPreview, (position: unknown) => overlay.previewVideoPosition(position))
  registerLedgerIpc(handlePayment, () => mainWindow, ledger, () => auth.uid)

  mainWindow = createWindow(domPlayers)
  // Above 1: an indeterminate bar on the taskbar button (Windows), cleared when the records are in place.
  if (recordsMoving && !recordsSettled) mainWindow.setProgressBar(2)
  mainWindow.on('minimize', () => countdowns.report([]))
  mainWindow.on('hide', () => countdowns.report([]))
  // The window's full screen, whoever changed it (the focus stage, the wall, a picture's own full screen): the page's
  // buttons show this, not what they last asked for.
  for (const [event, on] of [['enter-full-screen', true], ['leave-full-screen', false]] as const) {
    mainWindow.on(event as 'enter-full-screen', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.windowFullscreenChanged, on) })
  }
  // Left by any means, it is no longer the page's.
  mainWindow.on('leave-full-screen', () => { fullscreenByPage = false })
  const mainContents = mainWindow.webContents
  // Only a navigation that goes ahead: a file dropped on the window leaves the page, its QR login and its open
  // dynamics panel as they are.
  mainContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument && replacesPage(mainContents, details.url)) { auth.cancelQr(); dynamicsPush.open = false }
  })
  mainWindow.webContents.on('render-process-gone', () => auth.cancelQr())
  ;({ relaunch, reopenAfterQuit } = installAppLifecycle({ mainWindow, saveSession: () => { auth.cancelQr(); auth.dispose(); return jar.flush() }, onClosed: () => { auth.cancelQr(); mainWindow = null },
    // The new page restores the columns from its saved list and opens them again. Rooms open in the monitor wall only
    // are in no list, so nothing would ever close them: they are closed here, with the page that showed them. The rest
    // wait for the new page's list (room-reconcile.ts).
    onPageReplaced: () => { for (const roomId of [...wallOnlyRooms]) closeRoom(roomId); reconciler.pageReplaced() },
    fullscreenByPage: () => fullscreenByPage,
    manualSendRooms,
    autoSend, reservations, revenue, paymentConsent, playerView, streams, overlay, popout, lottery, liveMonitor, dynamics, dynamicsStore,
    riskPlanner, notifications, rooms, archive, archiveClient, ledger, recorder }))
}).catch(error => startFailed(error, { flushLog: () => log.flushSync(), logFile: log.file,
  showError: (title, content) => dialog.showErrorBox(title, content), exit: code => app.exit(code) }))

app.on('window-all-closed', () => {
  app.quit()
})
