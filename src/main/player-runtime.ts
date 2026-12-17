import { protocol, webContents } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/ipc'
import { STREAM_SCHEME, type PlaybackMode, type PlayerShortcut, type PlayerSurfaceSpec, type PlayerCommand, type PlayerUiState, type StreamAttemptOptions } from '../shared/player'
import type { RoomInfo } from '@shared/types'
import { uiWindow, uiWindows, type UiWindow } from './layered-window'
import { PlayerViewService } from './player-view'
import { PlaybackCoordinator } from './playback'
import { StreamProxy } from './stream-proxy'
import { getPlayInfo } from './bili/stream'
import { USER_AGENT } from './bili/http'
import type { SettingsStore } from './settings'
import { handleWithEvent, markIpcPage, type IpcHandler } from './ipc-handler'
import { parseShiftUrl, shiftFrame, type ShiftSource } from './recorder/shift'
import type { LiveTap } from './live-tap'
import { ShiftPlayback } from './shift-playback'
import type { ShiftTimeline } from '../shared/recorder'

interface Options {
  handle: IpcHandler
  sessionReady: Promise<void>
  settings: SettingsStore
  room: (id: number) => RoomInfo | undefined
  mainWindow: () => UiWindow | null
  /** 回看: the files saved of a room's broadcast, if any can be looked back into. */
  shift: (roomId: number, tape: string) => ShiftSource | undefined
  timelines: () => ShiftTimeline[]
  /** 回看: told of the broadcast (by when it began) each time a room's stream is found for playing. */
  broadcast?: (roomId: number, liveTime: number | undefined) => void
  /** 回到最新: the room's recording connection, for a live start to begin from (live-tap.ts). */
  liveTap?: (roomId: number) => LiveTap | undefined
}

/** Native player views, stream ownership and the protocol share one lifetime. */
export function createPlayerRuntime({ handle, sessionReady, settings, room, mainWindow, shift, timelines, broadcast, liveTap }: Options) {
  const playerView = new PlayerViewService({ preload: join(__dirname, '../preload/index.js'), room,
    load: view => {
      markIpcPage(view.webContents, 'player')
      if (process.env.ELECTRON_RENDERER_URL) void view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}#player`)
      else void view.webContents.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'player' })
    },
    publish: state => { for (const win of uiWindows()) win.webContents.send(IPC.playerViewChanged, state) },
    publishPlayback: state => { for (const win of uiWindows()) win.webContents.send(IPC.playbackChanged, state) },
  })
  const switchInFlight = new Map<number, string>()
  handleWithEvent(IPC.playerKey, (event, key: PlayerShortcut) => {
    const shortcut = playerView.shortcut(event.sender, key)
    if (shortcut) mainWindow()?.webContents.send(IPC.playerShortcut, shortcut)
    return { ok: true, data: undefined }
  })
  handleWithEvent(IPC.playerViewState, (event, roomId?: number) => ({ ok: true, data: playerView.state(playerView.roomFor(event.sender) ?? roomId) }))
  handleWithEvent(IPC.playerUiReport, (event, state: PlayerUiState) => {
    playerView.report(event.sender, state); return { ok: true, data: undefined }
  })
  handleWithEvent(IPC.playerCommand, (event, command: PlayerCommand) => {
    try {
      if (command?.action === 'switch-line' || command?.action === 'codec') {
        const { roomId, source } = command
        const diagnostic = streams.diagnostics(roomId)
        if (!uiWindow(event.sender) || !diagnostic?.firstFrame || diagnostic.source !== source ||
          !playback.canPlay(roomId, source) || !playerView.canStream(roomId) || switchInFlight.get(roomId) === source)
          throw new Error('播放状态已变化，请刷新诊断后再试')
        if (command.action === 'switch-line') {
          const host = streams.switchHost(roomId, source)
          if (!host) throw new Error('当前没有可切换的备用线路')
          command = { ...command, host }
        } else if (diagnostic.codec === command.value) {
          return { ok: true, data: undefined }
        } else if (command.value !== 'auto' && !diagnostic.codecs.includes(command.value)) {
          throw new Error('当前清晰度没有该编码')
        }
        switchInFlight.set(roomId, source)
      }
      playerView.command(event.sender, command)
      return { ok: true, data: undefined }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handleWithEvent(IPC.playerUiState, (event, roomId?: number) => ({ ok: true, data: playerView.uiState(playerView.roomFor(event.sender) ?? roomId) }))
  handle(IPC.playbackState, () => playerView.playbackState())
  handle(IPC.playbackMuteAll, () => playerView.muteAll())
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
  handleWithEvent(IPC.playerAttach, async (event, specs: PlayerSurfaceSpec[]) => {
    try {
      await sessionReady
      const win = uiWindow(event.sender)
      if (!win) throw new Error('找不到播放器所在窗口')
      return { ok: true, data: playerView.attach(win, specs) }
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) } }
  })
  handleWithEvent(IPC.playerStill, async (event, roomId: number) => {
    // A missing frame only makes a transition plainer, so a failed capture is not an error to report.
    try { return { ok: true, data: uiWindow(event.sender) ? await playerView.still(roomId) : undefined } }
    catch { return { ok: true, data: undefined } }
  })
  handleWithEvent(IPC.playerDetach, (event, id: string) => {
    const win = uiWindow(event.sender)
    if (win) playerView.detach(win, id)
    return { ok: true, data: undefined }
  })
  const playback = new PlaybackCoordinator(leases => {
    const owners = leases.map(lease => lease.owner)
    streams.retainOwners(owners)
    recordings.retain()
    for (const [roomId, source] of switchInFlight) if (!owners.includes(source)) switchInFlight.delete(roomId)
    for (const contents of webContents.getAllWebContents()) if (!contents.isDestroyed()) contents.send(IPC.playerChanged, owners)
  })
  const playbackClients = new Set<number>()
  handleWithEvent(IPC.playerClaim, async (event, owner: string, roomId: number) => {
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
  handleWithEvent(IPC.playerRelease, (event, owner: string) => { playback.release(owner, event.sender.id); return { ok: true, data: undefined } })
  const streams = new StreamProxy({ requirePrepared: true, canPlay: (roomId, owner) => playerView.canStream(roomId) && playback.canPlay(roomId, owner), maxStreams: () => playerView.streamLimit, playInfo: (roomId, qn, decoders) => getPlayInfo(roomId, qn, undefined, decoders).then(source => { broadcast?.(roomId, source.liveTime); return source }), fetch: (url, init) => fetch(url, init), userAgent: USER_AGENT, liveTap })
  handleWithEvent(IPC.playerInfo, async (event, roomId: number, qn: unknown, decoders: unknown, options?: StreamAttemptOptions) => {
    try {
      await sessionReady
      if (!playerView.hosts(event.sender, roomId) || !options || !playback.canPlay(roomId, options.owner) ||
        options.codec !== undefined && !['auto', 'avc', 'hevc', 'av1'].includes(options.codec) ||
        options.avoidHost !== undefined && (typeof options.avoidHost !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(options.avoidHost)))
        throw new Error('播放已停止或选流参数无效')
      return { ok: true, data: await streams.info(roomId, qn, decoders, options) }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handleWithEvent(IPC.playerDiagnostics, (event, roomId: number, knownRevision?: number) => ({
    ok: true, data: uiWindow(event.sender) ? streams.diagnostics(roomId, knownRevision) : undefined,
  }))
  handleWithEvent(IPC.playerSignal, (event, roomId: number, owner: string, kind: 'first-frame' | 'media-error') => {
    if (playerView.hosts(event.sender, roomId) && playback.canPlay(roomId, owner) && (kind === 'first-frame' || kind === 'media-error'))
      streams.signal(roomId, owner, kind)
    return { ok: true, data: undefined }
  })
  const recordings = new ShiftPlayback({
    source: shift, active: (id, owner) => playerView.canStream(id) && playback.canPlay(id, owner),
    state: id => playerView.uiState(id)?.shift,
  })
  handleWithEvent(IPC.playerTimelines, event => {
    const roomId = playerView.roomFor(event.sender)
    return { ok: true, data: uiWindow(event.sender) ? timelines() : timelines().filter(item => item.roomId === roomId) }
  })
  handleWithEvent(IPC.playerShift, (event, roomId: number, owner: string, at: number, tape: string) => {
    try {
      if (!playerView.hosts(event.sender, roomId)) throw new Error('播放已停止')
      return { ok: true, data: recordings.prepare(roomId, owner, at, tape) }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handleWithEvent(IPC.playerShiftNext, (event, roomId: number, owner: string, tape: string, startMs: number) => {
    try {
      if (!playerView.hosts(event.sender, roomId)) throw new Error('播放已停止')
      return { ok: true, data: recordings.next(roomId, owner, tape, startMs) }
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  // 回看: one picture of a place on the bar, for the small picture shown over the pointer. Read from the user's own
  // recording; a window of the app, or the room's own player, may ask.
  handleWithEvent(IPC.playerShiftFrame, async (event, roomId: number, at: number, tape: string) => {
    try {
      const source = (uiWindow(event.sender) || playerView.roomFor(event.sender) === roomId) && Number.isFinite(at) && typeof tape === 'string' && tape ? shift(roomId, tape) : undefined
      return { ok: true, data: source && source.tape === tape ? await shiftFrame(source, Math.max(0, at)) : undefined }
    } catch { return { ok: true, data: undefined } }
  })
  protocol.handle(STREAM_SCHEME, async (request) => {
    await sessionReady
    const back = parseShiftUrl(request.url)
    if (!back) return streams.handle(request)
    return recordings.answer(back, request.signal)
  })
  return { playerView, playback, streams }
}
