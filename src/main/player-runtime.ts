import { ipcMain, protocol, webContents } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/ipc'
import { STREAM_SCHEME, type PlaybackMode, type PlayerShortcut, type PlayerSurfaceSpec, type PlayerCommand, type PlayerUiState } from '../shared/player'
import type { RoomInfo } from '@shared/types'
import { uiWindow, uiWindows, type UiWindow } from './layered-window'
import { PlayerViewService } from './player-view'
import { PlaybackCoordinator } from './playback'
import { StreamProxy } from './stream-proxy'
import { getPlayInfo } from './bili/stream'
import { USER_AGENT } from './bili/http'
import type { SettingsStore } from './settings'
import type { IpcHandler } from './ipc-handler'

interface Options {
  handle: IpcHandler
  sessionReady: Promise<void>
  settings: SettingsStore
  room: (id: number) => RoomInfo | undefined
  mainWindow: () => UiWindow | null
}

/** Native player views, stream ownership and the protocol share one lifetime. */
export function createPlayerRuntime({ handle, sessionReady, settings, room, mainWindow }: Options) {
  const playerView = new PlayerViewService({ preload: join(__dirname, '../preload/index.js'), room,
    load: view => {
      if (process.env.ELECTRON_RENDERER_URL) void view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}#player`)
      else void view.webContents.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'player' })
    },
    publish: state => { for (const win of uiWindows()) win.webContents.send(IPC.playerViewChanged, state) },
    publishPlayback: state => { for (const win of uiWindows()) win.webContents.send(IPC.playbackChanged, state) },
  })
  ipcMain.handle(IPC.playerKey, (event, key: PlayerShortcut) => {
    const shortcut = playerView.shortcut(event.sender, key)
    if (shortcut) mainWindow()?.webContents.send(IPC.playerShortcut, shortcut)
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
  ipcMain.handle(IPC.playerStill, async (event, roomId: number) => {
    // A missing frame only makes a transition plainer, so a failed capture is not an error to report.
    try { return { ok: true, data: uiWindow(event.sender) ? await playerView.still(roomId) : undefined } }
    catch { return { ok: true, data: undefined } }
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
      if (!playerView.hosts(event.sender, roomId) || !playerView.canStream(roomId)) throw new Error('播放已停止')
      if (!playbackClients.has(event.sender.id)) {
        playbackClients.add(event.sender.id)
        const id = event.sender.id
        event.sender.once('destroyed', () => { playback.releaseClient(id); playbackClients.delete(id) })
        event.sender.on('did-start-loading', () => playback.releaseClient(id))
        // A crashed page neither loads nor is destroyed; its leases would outlive every player it had.
        event.sender.on('render-process-gone', () => playback.releaseClient(id))
      }
      playback.claim(owner, roomId, event.sender.id)
      return { ok: true, data: undefined }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  ipcMain.handle(IPC.playerRelease, (event, owner: string) => { playback.release(owner, event.sender.id); return { ok: true, data: undefined } })
  const streams = new StreamProxy({ canPlay: (roomId, owner) => playerView.canStream(roomId) && playback.canPlay(roomId, owner), maxStreams: () => playerView.streamLimit, playInfo: (roomId, qn, decoders) => getPlayInfo(roomId, qn, undefined, decoders), fetch: (url, init) => fetch(url, init), userAgent: USER_AGENT })
  protocol.handle(STREAM_SCHEME, async (request) => { await sessionReady; return streams.handle(request) })
  return { playerView, playback, streams }
}
