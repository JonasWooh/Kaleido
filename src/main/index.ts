import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { AppSettings, HistoryQuery, IpcResult, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus } from '@shared/types'
import { BrowserWindow, Notification, app, clipboard, dialog, globalShortcut, ipcMain, protocol, screen, shell } from 'electron'
import { ArchiveClient } from './archive-client'
import { ArchiveOverflowError, BufferedArchive } from './buffered-archive'
import { SettingsStore } from './settings'
import { StyleAssetsService } from './bili/assets'
import { AuthService } from './bili/auth'
import { CookieJar } from './bili/cookies'
import { DanmakuSender } from './bili/danmaku'
import { CommunityService, communityGateway } from './bili/community'
import { initHttp, USER_AGENT } from './bili/http'
import { parseRoomInput, resolveRoom } from './bili/room'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomConnection, RoomManager } from './rooms'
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

// Must run before `ready`: lets the renderer fetch/stream the proxied live video like an ordinary https resource.
protocol.registerSchemesAsPrivileged([{ scheme: STREAM_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])

let mainWindow: BrowserWindow | null = null
let sessionReady: Promise<void> = Promise.resolve()
const QUIT_SAVE_TIMEOUT_MS = 15_000

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'LAPLACE Chat Local',
    backgroundColor: '#14151a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // Links (e.g. a streamer's space page) open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  loadRenderer(win)
  return win
}

/** The overlay is the same renderer bundle; `#overlay` makes main.tsx render the overlay page instead of the app. */
function loadRenderer(win: BrowserWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash ? `#${hash}` : ''}`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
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
  // Match the installer shortcut's AUMID; development uses Electron's executable identity.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'local.laplace-chat.desktop' : process.execPath)
  const jar = new CookieJar(join(app.getPath('userData'), 'session.bin'))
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
  sessionReady = Promise.all([jar.load(), settings.load()]).then(() => {
    archive.configure(settings.get().saveIntervalSeconds)
    liveMonitor.configure(settings.get().liveReminders)
  })
  initHttp(jar)
  const streams = new StreamProxy({ playInfo: getPlayInfo, fetch: (url, init) => fetch(url, init), userAgent: USER_AGENT })
  protocol.handle(STREAM_SCHEME, async (request) => { await sessionReady; return streams.handle(request) })
  const auth = new AuthService(jar)
  const sender = new DanmakuSender(auth, jar)
  const assets = new StyleAssetsService()
  let ledgerErrorAt = 0
  const ledger = new LedgerService({
    db: new SqliteLedgerDb(join(app.getPath('userData'), 'ledger.sqlite')),
    publish: (snapshot) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.ledgerChanged, snapshot) },
    onError: (error) => {
      console.error('[ledger]', error)
      if (Date.now() - ledgerErrorAt < 10_000 || !mainWindow || mainWindow.isDestroyed()) return
      ledgerErrorAt = Date.now()
      mainWindow.webContents.send(IPC.ledgerError, '消费账本写入失败，付款本身不受影响；请检查磁盘空间或权限，并以 B 站记录为准')
    },
  })
  const revenue = new RevenueService(revenueGateway, async () => {
    const status = await auth.status()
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
      popout.observe(status.roomId, status.liveStatus, status.title)
      send(IPC.roomStatus, status)
    },
  )

  const community = new CommunityService({ uid: () => auth.uid, csrf: () => jar.get('bili_jct'),
    ensureChecked: () => auth.ensureChecked(), room: (roomId) => rooms.info(roomId), gateway: communityGateway })
  const autoSend = new AutoSendService({
    uid: () => auth.uid, hasRoom: (roomId) => rooms.has(roomId), config: (roomId) => sender.getConfig(roomId),
    availableIn: (roomId) => sender.availableIn(roomId), send: (roomId, text, check) => sender.send(roomId, text, check),
    publish: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.autoSendChanged, state)
    },
  })
  handle(IPC.autoSendState, (roomId: number) => autoSend.state(roomId))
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
    catalog: (roomId) => revenue.catalog(roomId, 'superchat'),
    roomInfo: (roomId) => community.roomInfo(String(roomId), true),
    danmakuConfig: (roomId) => sender.getConfig(roomId),
    sendDanmaku: (roomId, text, beforePost) => sender.send(roomId, text, beforePost),
    availableIn: (roomId) => sender.availableIn(roomId),
    watch: (info, onStatus) => {
      // A column-less connection, shared by a room's reservations: only its status (live start, ROOM_CHANGE title,
      // connection state) is used, never its messages.
      const connection: RoomConnection = new RoomConnection({ ...info }, { auth, jar, emit: () => {}, interact: () => {},
        status: (status) => { connection.state = status.state; onStatus(status) } })
      connection.start()
      return () => connection.stop()
    },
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

  handle(IPC.settingsGet, () => settings.get())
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
  handle(IPC.clipboardCopy, (text: string) => {
    if (typeof text !== 'string' || text.length > 10000) throw new Error('无效的复制内容')
    clipboard.writeText(text)
  })
  handle(IPC.authStatus, () => auth.status())
  handle(IPC.authStartQr, () => auth.startQr())
  handle(IPC.authPollQr, async (key: string) => {
    const result = await auth.pollQr(key)
    // Reconnect open rooms so danmaku arrive with real (unmasked) user names.
    if (result.state === 'success') {
      streams.reset()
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
    streams.reset()
    autoSend.reset()
    reservations.reset()
    community.reset()
    revenue.reset()
    await auth.logout()
    sender.reset()
    rooms.restartAll()
  })
  handle(IPC.roomJoin, async (input: string) => {
    const info = await resolveRoom(input)
    await auth.ensureBuvid()
    try { await archive.remember(info.roomId,info.anchorName); info.historyBefore = await archive.boundary(info.roomId) }
    catch (error) { console.error('[archive] unavailable', error) }
    liveMonitor.open(info)
    rooms.join(info)
    return info
  })
  handle(IPC.roomLeave, async (roomId: number) => {
    autoSend.leave(roomId)
    revenue.leave(roomId)
    streams.stop(roomId)
    overlay.roomClosed(roomId)
    popout.roomClosed(roomId)
    liveMonitor.close(roomId)
    rooms.leave(roomId)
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
  handle(IPC.roomSendDanmaku, (roomId: number, text: string) => sender.send(roomId, text))
  handle(IPC.roomEmoticons, (roomId: number) => sender.getEmoticons(roomId))
  handle(IPC.roomSendEmoticon, (roomId: number, unique: string) => sender.sendEmoticon(roomId, unique))
  handle(IPC.assetsGet, () => assets.get())
  handle(IPC.revenueCatalog, (roomId: number, source: RevenueSource) => revenue.catalog(roomId, source))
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
    return popout.open({ roomId: info.roomId, title: info.anchorName || `直播间 ${info.roomId}`, subtitle: info.title, liveStatus: info.liveStatus })
  })
  handle(IPC.popoutClose, () => popout.close())
  handle(IPC.overlayState, () => overlay.state())
  handle(IPC.overlayOpen, (roomId: unknown) => {
    const info = typeof roomId === 'number' ? rooms.info(roomId) : undefined
    if (!info) throw new Error('请先在主窗口打开这个直播间')
    return overlay.open(info.roomId, info.anchorName || `直播间 ${info.roomId}`)
  })
  handle(IPC.overlayClose, () => overlay.close())
  handle(IPC.overlayLock, (locked: unknown) => overlay.setLocked(locked))
  handle(IPC.overlayUpdate, (patch: unknown) => overlay.update(patch))
  handle(IPC.overlayResize, (width: unknown, height: unknown) => overlay.resize(width, height))
  handle(IPC.ledgerGet, () => ledger.snapshot())
  handle(IPC.ledgerPreferences, (patch: unknown) => ledger.setPreferences(patch))
  handle(IPC.ledgerMark, (id: unknown, verdict: unknown, note: unknown) => ledger.mark(id, verdict, note))
  handle(IPC.ledgerClear, () => ledger.clear())
  handle(IPC.ledgerExport, async (filter: unknown) => {
    const entries = filterLedger(ledger.snapshot().entries, normalizeLedgerFilter(filter))
    if (!entries.length) throw new Error('没有可导出的记录')
    const options = { title: '导出消费账本', filters: [{ name: 'CSV', extensions: ['csv'] }],
      defaultPath: join(app.getPath('documents'), `LaplaceChat-消费账本-${dayKey(Date.now())}.csv`) }
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writeFile(picked.filePath, ledgerCsv(entries), 'utf8')
    return picked.filePath
  })

  mainWindow = createWindow()
  // Reloads/crashes never leave a sender running without its visible controls.
  // Reservations too: their countdown (the last chance to cancel) must always be on screen.
  mainWindow.webContents.on('did-navigate', () => { autoSend.reset(); reservations.reset('界面已刷新，预约已取消'); streams.dispose() })
  mainWindow.webContents.on('render-process-gone', () => { autoSend.reset(); reservations.reset('界面异常退出，预约已取消') })
  mainWindow.on('closed', () => {
    mainWindow = null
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
    autoSend.dispose()
    reservations.dispose()
    streams.dispose()
    overlay.dispose()
    popout.dispose()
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
