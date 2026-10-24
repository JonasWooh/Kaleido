import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { IpcResult, RevenueRequest, RevenueSource, RoomEventBatch, RoomStatus } from '@shared/types'
import { BrowserWindow, app, ipcMain, shell } from 'electron'
import { StyleAssetsService } from './bili/assets'
import { AuthService } from './bili/auth'
import { CookieJar } from './bili/cookies'
import { DanmakuSender } from './bili/danmaku'
import { initHttp } from './bili/http'
import { resolveRoom } from './bili/room'
import { revenueGateway } from './bili/revenue-api'
import { RevenueService } from './bili/revenue'
import { RoomManager } from './rooms'

let mainWindow: BrowserWindow | null = null
let sessionReady: Promise<void> = Promise.resolve()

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
  sessionReady = jar.load()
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
    (batches) => send(IPC.roomEvents, batches),
    (status) => send(IPC.roomStatus, status),
  )

  handle(IPC.authStatus, () => auth.status())
  handle(IPC.authStartQr, () => auth.startQr())
  handle(IPC.authPollQr, async (key: string) => {
    const result = await auth.pollQr(key)
    // Reconnect open rooms so danmaku arrive with real (unmasked) user names.
    if (result.state === 'success') {
      revenue.reset()
      sender.reset()
      rooms.restartAll()
    }
    return result
  })
  handle(IPC.authLogout, async () => {
    revenue.reset()
    await auth.logout()
    sender.reset()
    rooms.restartAll()
  })
  handle(IPC.roomJoin, async (input: string) => {
    const info = await resolveRoom(input)
    await auth.ensureBuvid()
    rooms.join(info)
    return info
  })
  handle(IPC.roomLeave, (roomId: number) => { revenue.leave(roomId); rooms.leave(roomId) })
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

  app.on('before-quit', () => rooms.dispose())
})

app.on('window-all-closed', () => {
  app.quit()
})
