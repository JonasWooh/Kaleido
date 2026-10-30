import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { AppSettings, HistoryQuery, IpcResult, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus } from '@shared/types'
import { BrowserWindow, Notification, app, clipboard, dialog, ipcMain, shell } from 'electron'
import { ArchiveClient } from './archive-client'
import { ArchiveOverflowError, BufferedArchive } from './buffered-archive'
import { SettingsStore } from './settings'
import { StyleAssetsService } from './bili/assets'
import { AuthService } from './bili/auth'
import { CookieJar } from './bili/cookies'
import { DanmakuSender } from './bili/danmaku'
import { CommunityService, communityGateway } from './bili/community'
import { initHttp } from './bili/http'
import { parseRoomInput, resolveRoom } from './bili/room'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomManager } from './rooms'
import { LiveMonitor } from './live-monitor'
import { AutoSendService } from './auto-send'
import type { AutoSendAction, AutoSendRequest } from '@shared/autoSend'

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

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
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
  const auth = new AuthService(jar)
  const sender = new DanmakuSender(auth, jar)
  const assets = new StyleAssetsService()
  const revenue = new RevenueService(revenueGateway, async () => {
    const status = await auth.status()
    const csrf = jar.get('bili_jct')
    if (!status.loggedIn || !csrf) throw new Error('请先登录后再赠送礼物或发送 SC')
    return { uid: status.user.uid, csrf }
  })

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
    },
    (status) => { liveMonitor.status(status); send(IPC.roomStatus, status) },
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
  const liveMonitor = new LiveMonitor({
    load: (roomId) => community.roomInfo(String(roomId), true),
    publish: (snapshots) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.liveRooms, snapshots)
      for (const snapshot of snapshots) {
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
      try {
        const notification = new Notification({ title: `${notice.name} 开播了`, body: notice.title || `直播间 ${notice.roomId}`,
          silent: true, timeoutType: 'default' })
        notifications.add(notification)
        notification.on('click', () => {
          if (!mainWindow || mainWindow.isDestroyed()) return
          if (mainWindow.isMinimized()) mainWindow.restore()
          mainWindow.show(); mainWindow.focus()
          mainWindow.webContents.send(IPC.liveOpen, notice.roomId)
        })
        const release = () => notifications.delete(notification)
        notification.once('close', release); notification.once('failed', release)
        notification.show()
      } catch (error) { console.warn('[live] system notification unavailable', error) }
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
      autoSend.reset()
      revenue.reset()
      community.reset()
      sender.reset()
      rooms.restartAll()
    }
    return result
  })
  handle(IPC.authLogout, async () => {
    autoSend.reset()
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

  mainWindow = createWindow()
  // Reloads/crashes never leave a sender running without its visible controls.
  mainWindow.webContents.on('did-navigate', () => autoSend.reset())
  mainWindow.webContents.on('render-process-gone', () => autoSend.reset())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  let quitting = false
  let closing = false
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    if (closing) return
    closing = true
    autoSend.dispose()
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
      quitting = true
      app.quit()
    })
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
