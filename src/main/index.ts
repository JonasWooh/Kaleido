import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { AppSettings, HistoryQuery, IpcResult, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus } from '@shared/types'
import { BrowserWindow, app, clipboard, dialog, ipcMain, shell } from 'electron'
import { ArchiveClient } from './archive-client'
import { ArchiveOverflowError, BufferedArchive } from './buffered-archive'
import { SettingsStore } from './settings'
import { StyleAssetsService } from './bili/assets'
import { AuthService } from './bili/auth'
import { CookieJar } from './bili/cookies'
import { DanmakuSender } from './bili/danmaku'
import { CommunityService, communityGateway } from './bili/community'
import { initHttp } from './bili/http'
import { resolveRoom } from './bili/room'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomManager } from './rooms'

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
  sessionReady = Promise.all([jar.load(), settings.load()]).then(() => { archive.configure(settings.get().saveIntervalSeconds) })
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
    (status) => send(IPC.roomStatus, status),
  )

  const community = new CommunityService({ uid: () => auth.uid, csrf: () => jar.get('bili_jct'),
    ensureChecked: () => auth.ensureChecked(), room: (roomId) => rooms.info(roomId), gateway: communityGateway })
  handle(IPC.communityFollowing, (refresh?: boolean) => community.following(refresh))
  handle(IPC.communityRoom, (input: string, refresh?: boolean) => community.roomInfo(input,refresh))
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
      revenue.reset()
      community.reset()
      sender.reset()
      rooms.restartAll()
    }
    return result
  })
  handle(IPC.authLogout, async () => {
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
    rooms.join(info)
    return info
  })
  handle(IPC.roomLeave, async (roomId: number) => {
    revenue.leave(roomId)
    rooms.leave(roomId)
    // The room is closed either way; a save failure is reported separately and its messages stay queued.
    await archive.sync().catch(reportArchiveError)
  })
  handle(IPC.roomRefresh, async (roomId: number) => {
    if (!rooms.has(roomId)) throw new Error('直播间未打开')
    // Re-read title / live status / pinned SCs too; reconnecting must not wait on (or fail with) that lookup.
    const info = resolveRoom(String(roomId)).catch((err) => {
      console.warn(`[room ${roomId}] refresh info failed`, err)
      return null
    })
    rooms.restart(roomId)
    return await info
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
