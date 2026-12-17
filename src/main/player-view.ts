import { WebContentsView, type Rectangle, type WebContents } from 'electron'
import { reloadWindow, uiWindows, type UiWindow } from './layered-window'
import { IPC } from '../shared/ipc'
import type { PlaybackMode, PlaybackState, PlayerShortcut, PlayerSurfaceResult, PlayerSurfaceSpec, PlayerViewState, PlayerUiState, PlayerCommand } from '../shared/player'
import type { RoomInfo } from '../shared/types'
import type { ShiftTimeline } from '../shared/recorder'
import { PlaybackPolicy } from './playback'
import { canEnhancePlayer, PLAYER_SHORTCUT_CODES } from '../shared/player'

const STILL_MAX_WIDTH = 1280
/** Run in the player host: where the video's own pixels sit inside the page, in CSS pixels. */
const PICTURE_RECT = `(() => {
  const video = document.querySelector('video')
  if (!video || !video.videoWidth || !video.videoHeight) return null
  const box = video.getBoundingClientRect(), style = getComputedStyle(video)
  if (style.objectFit !== 'contain') return { x: box.left, y: box.top, width: box.width, height: box.height }
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight)
  const width = video.videoWidth * scale, height = video.videoHeight * scale
  const [px, py] = style.objectPosition.split(' ').map(value => value.endsWith('%') ? parseFloat(value) / 100 : 0.5)
  return { x: box.left + (box.width - width) * px, y: box.top + (box.height - height) * py, width, height }
})()`
interface Surface extends PlayerSurfaceSpec { window: UiWindow }
interface Session {
  roomId: number; value: PlayerViewState; ui?: PlayerUiState; view?: WebContentsView; parent?: UiWindow
  requested: boolean; resumeSound?: boolean; detachTimer?: ReturnType<typeof setTimeout>
  bounds?: { x: number; y: number; width: number; height: number }; visible?: boolean; raised?: boolean
}

/** One persistent decoder per room, moved between column, focus and picture-window surfaces. */
export class PlayerViewService {
  private disposed = false
  private sessions = new Map<number, Session>()
  private surfaces = new Map<string, Surface>()
  private clients = new Set<number>()
  private policy = new PlaybackPolicy()
  private revision = 0
  private recentRoom?: number
  /**
   * Option B (plan-video-in-dom): this page decodes and draws every room itself. Sessions then carry the room's
   * intent, sound and state as before, but no native view; the page places the picture among its own surfaces.
   */
  private dom?: WebContents
  get domHost(): WebContents | undefined { return this.dom }
  /** A page decides its mode once, when it starts. Sessions of a round that had or gets a hosting page end first. */
  setDomHost(contents: WebContents | undefined): void {
    if (!this.dom && !contents) return
    this.surfaces.clear()
    this.reset()
    this.dom = contents
  }
  /** Whether `sender` is where the room's player runs: the room's own view, or the hosting page in option B. */
  hosts(sender: WebContents, roomId: number): boolean {
    return this.dom ? sender === this.dom && this.sessions.has(roomId) : this.roomFor(sender) === roomId
  }
  constructor(private readonly deps: {
    preload: string; load: (view: WebContentsView) => void; room: (id: number) => RoomInfo | undefined
    publish: (state: PlayerViewState) => void; publishPlayback?: (state: PlaybackState) => void; offscreen?: boolean
  }) {}
  /**
   * Rooms a surface asked to start that the policy refused (the playback limit), and why, for as long as a surface of
   * theirs remains and they have no session. Usually empty.
   */
  private refused = new Map<number, string>()
  state(roomId = this.recentRoom): PlayerViewState {
    const session = roomId === undefined ? undefined : this.sessions.get(roomId)
    if (session) return { ...session.value }
    const error = roomId === undefined ? undefined : this.refused.get(roomId)
    return { roomId, variant: 'column', revision: this.revision, listening: false, ...(error ? { error } : {}) }
  }
  uiState(roomId = this.recentRoom): PlayerUiState | undefined { return roomId === undefined ? undefined : this.sessions.get(roomId)?.ui }
  /** Main UI gets the full recorder snapshot. A standalone decoder needs just its room's timeline. */
  publishTimelines(timelines: ShiftTimeline[], mainWindow: UiWindow | null): void {
    for (const win of uiWindows()) if (win !== mainWindow && !win.isDestroyed())
      win.webContents.send(IPC.playerTimelinesChanged, timelines)
    if (this.dom) return
    for (const { roomId, view } of this.sessions.values()) if (view && !view.webContents.isDestroyed())
      view.webContents.send(IPC.playerTimelinesChanged, timelines.filter(item => item.roomId === roomId))
  }
  roomFor(sender: WebContents): number | undefined { return [...this.sessions.values()].find(s => s.view?.webContents === sender)?.roomId }
  /** A key a picture's page passed on, as the main window should get it; nothing for a key that is no window shortcut. */
  shortcut(sender: WebContents, key: PlayerShortcut): PlayerShortcut | undefined {
    const roomId = this.roomFor(sender)
    return roomId && key && typeof key.code === 'string' && PLAYER_SHORTCUT_CODES.includes(key.code) ? { ...key, roomId } : undefined
  }
  contentsFor(roomId: number) { return this.sessions.get(roomId)?.view?.webContents }
  contentsView(roomId: number) { return this.sessions.get(roomId)?.view }
  get contents() { return this.recentRoom === undefined ? undefined : this.contentsFor(this.recentRoom) }
  playbackState(): PlaybackState {
    const policy = this.policy.snapshot()
    return { mode: policy.mode, limit: this.policy.limit, revision: this.revision, rooms: [...this.sessions.values()].filter(s => s.view || this.dom).map(s => ({
      roomId: s.roomId, title: this.deps.room(s.roomId)?.anchorName || `直播间 ${s.roomId}`,
      playing: policy.playing.includes(s.roomId), listening: policy.listening.includes(s.roomId),
      ...(s.ui?.shift ? { replaying: true } : {}),
    })) }
  }
  setMode(mode: PlaybackMode): PlaybackState { this.policy.setMode(mode); this.applyPolicy(); return this.playbackState() }
  get limit(): number | null { return this.policy.limit }
  canStream(roomId: number): boolean { return this.sessions.get(roomId)?.requested === true }
  /** A picture of the room is open, playing, paused or looking back: 回到最新 may start from its recording (live-tap.ts). */
  showsRoom(roomId: number): boolean { return this.sessions.has(roomId) }
  // Lowering the user limit governs admission; already admitted rooms retain their reconnect slot.
  get streamLimit(): number | null { return this.limit === null ? null : Math.max(this.limit, this.policy.snapshot().playing.length) }
  setLimit(limit: number | null): PlaybackState { this.policy.setLimit(limit); this.publishPlayback(); return this.playbackState() }
  muteAll(): void {
    for (const session of this.sessions.values()) session.resumeSound = false
    this.policy.muteAll()
    this.applyPolicy()
  }
  report(sender: WebContents, state: PlayerUiState): void {
    const session = this.sessions.get(state?.roomId)
    if (this.disposed || !session || sender !== (this.dom ?? session.view?.webContents)) return
    const changedSource = Boolean(session.ui?.shift) !== Boolean(state.shift)
    session.ui = state
    if (changedSource) this.publishPlayback()
    // Option B: the page that plays it has told its own controls already (playerRegistry.ts `acceptPlayerUi`).
    for (const win of uiWindows()) if (!win.isDestroyed() && win.webContents !== this.dom) win.webContents.send(IPC.playerUiChanged, state)
  }
  command(sender: WebContents, command: PlayerCommand): void {
    if (this.disposed || !command || typeof command !== 'object') return
    const session = this.sessions.get(command.roomId)
    const player = this.dom ?? session?.view?.webContents
    if (!player || player.isDestroyed()) return
    // Trusted UI windows share sound controls, including rooms currently playing in another window. The room's own
    // player may pass on the system's 播放 and 暂停 keys (mediaKeys.ts), and nothing else.
    const trusted = uiWindows().some(win => win.webContents === sender)
    if (!trusted && !((command.action === 'play' || command.action === 'pause') && this.hosts(sender, command.roomId))) return
    if (!session) {
      // Refused at the limit and shown by a window that does not place it (the overlay's controls in option B): its 播放
      // asks the page that places it to try again, as that page's own 播放 does.
      if (this.dom && trusted && command.action === 'play' && this.refused.has(command.roomId)) this.dom.send(IPC.playerCommand, { roomId: command.roomId, action: 'play' } satisfies PlayerCommand)
      return
    }
    // The 播放 key brings back only a room it stopped; one already playing is not started again.
    const resume = command.action === 'play' && command.resume === true
    if (resume && session.requested) return
    if (!['play', 'pause', 'mute', 'catchup', 'audio', 'volume', 'quality', 'latency', 'enhancement', 'interpolation', 'compare', 'switch-line', 'codec', 'shift'].includes(command.action)) return
    if (command.action === 'shift') {
      if (typeof command.tape !== 'string' || !command.tape) return
      // A late End from a previous broadcast must not displace the room that is playing now.
      if (command.value === null ? session.ui?.shift?.tape !== command.tape : !Number.isFinite(command.value) || command.value < 0) return
    }
    if (command.action === 'compare' && typeof command.value !== 'boolean') return
    if (command.action === 'interpolation' && (typeof command.value !== 'boolean' || (command.value && (!canEnhancePlayer(session.value.variant, session.value.fullscreen) || !session.value.visible || session.value.effect !== 'clear')))) return
    if (command.action === 'enhancement' && (!['off', 'clarity', 'anime'].includes(command.value) || (command.strength !== undefined && !['low', 'medium', 'high'].includes(command.strength)) || (command.value !== 'off' && (!canEnhancePlayer(session.value.variant, session.value.fullscreen) || !session.value.visible || session.value.effect !== 'clear')))) return
    if (command.action === 'volume' && (!Number.isFinite(command.value) || command.value < 0 || command.value > 1)) return
    if (command.action === 'quality' && !session.ui?.qualities.some(q => q.qn === command.value)) return
    if (command.action === 'latency' && !['low', 'normal', 'stable'].includes(command.value)) return
    if (command.action === 'mute') { this.policy.listen(command.roomId); this.applyPolicy(); return }
    const toLive = command.action === 'shift' && command.value === null
    if (!session.requested && (command.action === 'play' || toLive)) {
      // First check admission. Clear a held seek before publishing "requested" so it cannot briefly reopen that file.
      this.policy.open(command.roomId)
      const { listening } = this.policy.snapshot()
      if ((session.ui?.shift || resume) && session.resumeSound !== undefined) {
        const selected = listening.includes(command.roomId)
        if (selected !== session.resumeSound && (selected || !listening.length || this.policy.mode === 'multi-mix'))
          this.policy.listen(command.roomId)
      }
      session.resumeSound = undefined
      if (toLive) player.send(IPC.playerCommand, command)
      this.applyPolicy()
      return
    }
    // The player hears of a pause asked for by hand before the policy takes its picture away: 回看 keeps the place then.
    if (command.action === 'pause') {
      if (session.requested) session.resumeSound = session.value.listening
      player.send(IPC.playerCommand, command); this.policy.pause(command.roomId); this.applyPolicy(); return
    }
    player.send(IPC.playerCommand, command)
  }
  attach(window: UiWindow, specs: PlayerSurfaceSpec[]): PlayerSurfaceResult[] {
    if (this.disposed) throw new Error('播放器已关闭')
    if (!Array.isArray(specs)) throw new Error('无效的播放器位置')
    const clientId = window.id
    if (!this.clients.has(clientId)) {
      this.clients.add(clientId)
      // A close request can be vetoed by the quit confirmation. Keep every surface until it actually closes.
      window.once('closed', () => { this.clients.delete(clientId); this.removeWindow(window) })
      const reconcile = () => { setImmediate(() => { if (!window.isDestroyed()) this.reconcile() }) }
      window.on('minimize', reconcile); window.on('restore', reconcile); window.on('hide', reconcile); window.on('show', reconcile)
      window.webContents.on('did-start-loading', () => this.removeWindow(window))
    }
    const affected = new Set<number>(), errors = new Map<string, string>(), refusals = new Map<number, { variant: PlayerSurfaceSpec['variant']; error: string }>()
    let created = false
    for (const spec of specs) {
      try {
        if (!spec || typeof spec.id !== 'string' || !/^[\w-]{1,100}$/.test(spec.id) || !['column', 'focus', 'wall', 'popout', 'overlay'].includes(spec.variant) || !this.deps.room(spec.roomId)) throw new Error('无效的播放器位置')
        if (spec.effect && !['clear', 'blur', 'conceal'].includes(spec.effect)) throw new Error('无效的播放器显示策略')
        if (spec.fullscreen !== undefined && typeof spec.fullscreen !== 'boolean') throw new Error('无效的播放器全屏状态')
        if (!spec.bounds || Object.values(spec.bounds).some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 100000)) throw new Error('无效的播放器范围')
        this.surfaces.set(`${window.webContents.id}:${spec.id}`, { ...spec, window })
        if (!this.sessions.has(spec.roomId) && spec.activate) {
          try { this.policy.open(spec.roomId) } catch (error) {
            refusals.set(spec.roomId, { variant: spec.variant, error: error instanceof Error ? error.message : String(error) })
            throw error
          }
          this.sessions.set(spec.roomId, { roomId: spec.roomId, value: { roomId: spec.roomId, variant: spec.variant, revision: this.revision }, requested: false })
          // The session's own state, published below, says it is there now.
          this.refused.delete(spec.roomId); refusals.delete(spec.roomId)
          created = true
        }
        if (spec.activate) this.recentRoom = spec.roomId
        affected.add(spec.roomId)
      } catch (error) { errors.set(spec?.id, error instanceof Error ? error.message : String(error)) }
    }
    // Every window that shows a refused room hears why, not only the one that asked (the overlay's controls in option B).
    for (const [roomId, { variant, error }] of refusals) {
      this.refused.set(roomId, error)
      this.deps.publish({ roomId, variant, revision: ++this.revision, listening: false, error })
    }
    if (created) this.applyPolicy()
    for (const id of affected) { const session = this.sessions.get(id); if (session) this.place(session) }
    return specs.map(spec => errors.has(spec?.id) ? { id: spec?.id, error: errors.get(spec?.id) } : { id: spec.id, state: this.state(spec.roomId) })
  }
  detach(window: UiWindow, id: string): void { this.surfaces.delete(`${window.webContents.id}:${id}`); this.dropRefusals(); this.reconcile() }
  private removeWindow(window: UiWindow): void {
    for (const [key, surface] of this.surfaces) if (surface.window === window) this.surfaces.delete(key)
    for (const session of this.sessions.values()) if (session.parent === window && session.view) {
      if (!window.isDestroyed()) window.contentView.removeChildView(session.view)
      session.parent = undefined
    }
    this.dropRefusals()
    this.reconcile()
  }
  /** A refused room no surface shows any more: nothing is waiting to start, so nothing is said. */
  private dropRefusals(): void {
    if (!this.refused.size) return
    for (const roomId of [...this.refused.keys()]) {
      if (this.sessions.has(roomId) || [...this.surfaces.values()].some(surface => surface.roomId === roomId)) continue
      this.refused.delete(roomId)
      this.deps.publish({ roomId, variant: 'column', revision: ++this.revision, listening: false })
    }
  }
  observe(roomId: number): void { if (this.sessions.has(roomId)) { this.reconcile(); this.publishPlayback() } }
  closeRoom(roomId: number): void {
    for (const [key, surface] of this.surfaces) if (surface.roomId === roomId) this.surfaces.delete(key)
    this.dropRefusals()
    this.destroySession(roomId)
  }
  /**
   * One frame of what the room's player shows now, as a JPEG data URL. The page animates this frame where the native
   * view cannot follow (see focusMorph.ts). Nothing when the picture is not showing.
   */
  async still(roomId: number): Promise<string | undefined> {
    const s = this.sessions.get(roomId)
    // In option B the picture is in the page itself, which needs no copy of it from here.
    if (this.disposed || this.dom || !s?.view || s.visible !== true || s.view.webContents.isDestroyed()) return undefined
    const contents = s.view.webContents
    // Only the picture, not the view. The view is whatever shape its place in the layout is (a focus stage is much
    // taller than 16:9), and a frame that carried the letterbox would show a smaller picture wherever it is fitted next.
    let area: Rectangle | undefined
    try {
      const found = await contents.executeJavaScript(PICTURE_RECT) as Rectangle | null
      if (found && found.width >= 2 && found.height >= 2) area = { x: Math.round(found.x), y: Math.round(found.y), width: Math.round(found.width), height: Math.round(found.height) }
    } catch { /* The whole view is still better than nothing. */ }
    if (contents.isDestroyed()) return undefined
    const image = await (area ? contents.capturePage(area) : contents.capturePage())
    if (image.isEmpty()) return undefined
    // It is on screen for a third of a second, moving. A wide frame costs more to encode and send than it shows.
    const frame = image.getSize().width > STILL_MAX_WIDTH ? image.resize({ width: STILL_MAX_WIDTH, quality: 'good' }) : image
    return `data:image/jpeg;base64,${frame.toJPEG(80).toString('base64')}`
  }
  /** Reconnect only an already requested player, preserving its view, quality, sound and paused state. */
  refresh(roomId: number): void {
    const session = this.sessions.get(roomId), player = this.dom ?? session?.view?.webContents
    if (session?.requested && player && !player.isDestroyed()) player.send(IPC.playerCommand, { roomId, action: 'refresh' } satisfies PlayerCommand)
  }
  private applyPolicy(): void {
    const { playing, listening } = this.policy.snapshot()
    // Mute previous sources in the main process before enabling the new source, without waiting for React/IPC.
    for (const s of this.sessions.values()) if (!listening.includes(s.roomId)) s.view?.webContents.setAudioMuted(true)
    // Option B has one page for every room and mutes by these messages, in this order: every room that falls silent is
    // told before the room that is now heard, so two sources never sound at once.
    const ordered = [...this.sessions.values()].sort((a, b) => Number(listening.includes(a.roomId)) - Number(listening.includes(b.roomId)))
    for (const s of ordered) {
      const requested = playing.includes(s.roomId), audible = listening.includes(s.roomId)
      s.requested = requested
      if (audible) s.view?.webContents.setAudioMuted(false)
      if (s.value.listening !== audible || s.value.requested !== requested) { s.value = { ...s.value, listening: audible, requested }; this.publish(s) }
    }
    this.publishPlayback()
  }
  private reconcile(): void {
    if (this.disposed) return
    for (const s of this.sessions.values()) this.place(s)
  }
  private place(s: Session): void {
    const candidates = [...this.surfaces.values()].filter(p => p.roomId === s.roomId && !p.window.isDestroyed())
    if (!candidates.length) {
      if (s.view && s.visible !== false) { s.view.setVisible(false); s.visible = false }
      if (s.value.visible !== false) { s.value = { ...s.value, visible: false }; this.publish(s) }
      // Allow the replacement surface to mount before releasing this room's decoder.
      s.detachTimer ??= setTimeout(() => this.destroySession(s.roomId), 250)
      return
    }
    clearTimeout(s.detachTimer); s.detachTimer = undefined
    const rank = { overlay: 5, popout: 4, focus: 3, wall: 2, column: 1 }
    const surface = candidates.filter(p => p.visible && p.bounds.width > 1 && p.bounds.height > 1).sort((a, b) => rank[b.variant] - rank[a.variant])[0]
    if (!surface && s.view) { if (s.visible !== false) s.view.setVisible(false); s.visible = false; this.updateTarget(s, candidates[0], false); return }
    const target = surface ?? candidates[0]
    if (this.dom) {
      // The page has already put the picture there. A minimized window hides nothing from its picture window either.
      s.visible = Boolean(surface)
      this.updateTarget(s, target, s.visible)
      return
    }
    if (target.window.isMinimized() || (!this.deps.offscreen && !target.window.isVisible())) {
      if (s.view && s.visible !== false) { s.view.setVisible(false); s.visible = false }
      this.updateTarget(s, target, false); return
    }
    if (!s.view) {
      s.view = new WebContentsView({ webPreferences: { preload: this.deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, ...(this.deps.offscreen ? { offscreen: true } : {}) } })
      s.view.setBackgroundColor(target.variant === 'overlay' ? '#00000000' : '#000000')
      s.view.webContents.setAudioMuted(!s.value.listening)
      s.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      // Its page identity (markIpcPage) belongs to the webContents: no other document may take it over, a dropped file included.
      s.view.webContents.on('will-navigate', event => event.preventDefault())
      // The picture never needs the keyboard: every control is in the page above it. A view that takes focus (a new one
      // starting, for instance) hands it straight back, or Alt+W and the other shortcuts would go to the picture.
      s.view.webContents.on('focus', () => {
        const parent = s.parent
        if (parent && !parent.isDestroyed() && parent.isFocused() && !parent.webContents.isDestroyed()) parent.webContents.focus()
      })
      s.view.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && (input.control || input.meta) && input.code === 'KeyR') {
          event.preventDefault()
          if (s.parent) void reloadWindow(s.parent, input.shift)
        }
      })
      this.deps.load(s.view)
      this.publishPlayback()
    }
    if (s.parent !== target.window) {
      s.parent?.contentView.removeChildView(s.view)
      target.window.contentView.addChildView(s.view, 0)
      s.parent = target.window
      s.bounds = undefined; s.visible = undefined; s.raised = undefined
    }
    if (s.value.variant !== target.variant) s.view.setBackgroundColor(target.variant === 'overlay' ? '#00000000' : '#000000')
    const [width, height] = target.window.getContentSize(), b = target.bounds
    const x = Math.round(b.x), y = Math.round(b.y)
    const bounds = { x, y, width: Math.max(1, Math.min(width - x, Math.round(b.width))), height: Math.max(1, Math.min(height - y, Math.round(b.height))) }
    if (!s.bounds || Object.entries(bounds).some(([key, value]) => s.bounds![key as keyof typeof bounds] !== value)) { s.view.setBounds(bounds); s.bounds = bounds }
    const visible = Boolean(surface) && target.effect !== 'conceal'
    if (visible !== s.visible) { s.view.setVisible(visible); s.visible = visible }
    if (target.raised && !s.raised) target.window.contentView.addChildView(s.view, Math.max(0, target.window.contentView.children.length - 2))
    s.raised = target.raised
    this.updateTarget(s, target, visible)
  }
  private updateTarget(s: Session, target: Surface, visible: boolean): void {
    const room = this.deps.room(s.roomId)!
    const next = { surfaceId: target.id, effect: target.effect ?? 'clear', roomId: room.roomId, title: room.anchorName || `直播间 ${room.roomId}`, subtitle: room.title, liveStatus: room.liveStatus, variant: target.variant, visible, fullscreen: target.fullscreen === true }
    if (Object.entries(next).some(([key, value]) => s.value[key as keyof PlayerViewState] !== value)) { s.value = { ...s.value, ...next }; this.publish(s) }
  }
  private publish(s: Session): void {
    s.value.revision = ++this.revision
    this.deps.publish({ ...s.value })
    if (s.view && !s.view.webContents.isDestroyed()) s.view.webContents.send(IPC.playerViewChanged, s.value)
  }
  private publishPlayback(): void { this.revision++; this.deps.publishPlayback?.(this.playbackState()) }
  private destroySession(roomId: number): void {
    const s = this.sessions.get(roomId)
    if (!s) return
    clearTimeout(s.detachTimer)
    if (s.view) { s.parent?.contentView.removeChildView(s.view); s.view.webContents.close() }
    this.sessions.delete(roomId); this.policy.pause(roomId)
    s.view = undefined; s.value = { roomId, variant: 'column', revision: this.revision, listening: false }
    this.publish(s); this.publishPlayback()
  }
  reset(): void { this.refused.clear(); for (const id of [...this.sessions.keys()]) this.destroySession(id); this.policy.reset(); this.publishPlayback() }
  dispose(): void { this.disposed = true; this.surfaces.clear(); this.reset() }
}
