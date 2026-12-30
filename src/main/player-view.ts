import type { WebContents } from 'electron'
import { uiWindows, type UiWindow } from './layered-window'
import { validRecordingId } from '../shared/recordingLibrary'
import { IPC } from '../shared/ipc'
import type { PlaybackMode, PlaybackState, PlayerSurfaceResult, PlayerSurfaceSpec, PlayerViewState, PlayerUiState, PlayerCommand } from '../shared/player'
import type { RoomInfo } from '../shared/types'
import type { ShiftTimeline } from '../shared/recorder'
import { FADE_MS, validSleep, type SleepTimer } from '../shared/sleep'
import { PlaybackPolicy } from './playback'
import { ALIGN_STEP_MS, MAX_ALIGNMENT_MS, canEnhancePlayer, SHIFT_RATES } from '../shared/player'

function livePicture(ui?: PlayerUiState): boolean {
  return ui?.phase === 'playing' && !ui.shift && !ui.round && !ui.audioOnly && !ui.soundOnly
}

interface Surface extends PlayerSurfaceSpec { window: UiWindow }
interface Session {
  roomId: number; value: PlayerViewState; ui?: PlayerUiState
  requested: boolean; resumeSound?: boolean; detachTimer?: ReturnType<typeof setTimeout>
  replacement?: { previous: Session; reused: boolean; undo: () => boolean; finish: (error?: string) => void }
}

/**
 * Every room's playing session: whether it may stream (the playback limit), whether it is heard, and where it is shown.
 * The main window's page decodes and draws every picture itself (player-dom.ts); this keeps each room's intent, sound
 * and state, checks what may be asked of a player, and tells every window.
 */
export class PlayerViewService {
  private disposed = false
  private referenceRoom?: number
  private sessions = new Map<number, Session>()
  private surfaces = new Map<string, Surface>()
  private clients = new Set<number>()
  private policy = new PlaybackPolicy()
  private revision = 0
  private recentRoom?: number
  private sleep?: SleepTimer
  private sleepSequence = 0
  private sleepTimeout?: ReturnType<typeof setTimeout>
  private sleepPaused = new Set<number>()
  private recording?: PlaybackState['recording']
  private fadeUntil?: number
  /** The page that plays every room, once it has said so (player-dom.ts); nothing plays without one. */
  private dom?: WebContents
  /** A page says so once, when it starts. Sessions of a round that had or gets a hosting page end first. */
  setDomHost(contents: WebContents | undefined): void {
    if (!this.dom && !contents) return
    this.surfaces.clear()
    this.recording = undefined
    this.reset()
    this.dom = contents
  }
  /** Whether `sender` is where the room's player runs: the hosting page, while the room has a session. */
  hosts(sender: WebContents, roomId: number): boolean {
    return this.dom !== undefined && sender === this.dom && this.sessions.has(roomId)
  }
  constructor(private readonly deps: {
    room: (id: number) => RoomInfo | undefined
    openRooms?: () => number[]
    publish: (state: PlayerViewState) => void; publishPlayback?: (state: PlaybackState) => void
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
  /** The main window gets the full recorder snapshot; every other window (the overlay's controls) gets the timelines. */
  publishTimelines(timelines: ShiftTimeline[], mainWindow: UiWindow | null): void {
    for (const win of uiWindows()) if (win !== mainWindow && !win.isDestroyed())
      win.webContents.send(IPC.playerTimelinesChanged, timelines)
  }
  /** One local player, no room, stream lease or slot in the monitor. A pause
   * or a manual selection retires the old source. Continuous parts share the same ID. */
  reportRecording(sender: WebContents, id: unknown, status: unknown): void {
    if (this.disposed || sender !== this.dom || !validRecordingId(id)) return
    if (status === 'paused') {
      if (this.recording?.id !== id) return
      this.recording = undefined
    } else {
      if (status !== 'sound' && status !== 'quiet') return
      if (this.recording?.id === id && this.recording.status === status) return
      // Global restore already set 'sound'. Only a newly audible local selection supersedes the live snapshot.
      if (status === 'sound') this.policy.forgetRestore()
      this.recording = { id, status }
    }
    this.publishPlayback()
  }
  private get restoreSound(): boolean {
    if (!this.recording) return this.policy.canRestoreSound
    return (this.policy.canRestoreSound || this.recording?.status === 'held') &&
      this.recording?.status !== 'sound' && !this.policy.snapshot().listening.length
  }
  playbackState(): PlaybackState {
    const policy = this.policy.snapshot()
    return { ...(this.sleep ? { sleep: { ...this.sleep } } : {}),
      ...(this.referenceRoom !== undefined ? { referenceRoom: this.referenceRoom } : {}),
      ...(this.recording ? { recording: this.recording } : {}),
      ...(this.sleepPaused.size ? { sleepPaused: [...this.sleepPaused] } : {}),
      mode: policy.mode, limit: this.policy.limit, canRestoreSound: this.restoreSound, soloRoom: this.policy.soloRoom, revision: this.revision, rooms: [...this.sessions.values()].map(s => ({
      roomId: s.roomId, title: this.deps.room(s.roomId)?.anchorName || `直播间 ${s.roomId}`,
      playing: policy.playing.includes(s.roomId), listening: policy.listening.includes(s.roomId),
      ...(s.requested && livePicture(s.ui) ? { canAlign: true } : {}),
      ...(s.value.delayMs ? { delayMs: s.value.delayMs } : {}),
      ...(s.ui?.shift ? { replaying: true } : {}),
    })) }
  }
  private forgetRecordingRestore(): void {
    if (this.recording?.status === 'held') this.recording = { ...this.recording, status: 'quiet' }
  }
  setMode(mode: PlaybackMode): PlaybackState {
    const before = this.policy.mode
    this.policy.setMode(mode)
    if (before !== mode) this.forgetRecordingRestore()
    this.applyPolicy()
    return this.playbackState()
  }
  get limit(): number | null { return this.policy.limit }
  canStream(roomId: number): boolean { return this.sessions.get(roomId)?.requested === true }
  /** A picture of the room is open, playing, paused or looking back: 回到最新 may start from its recording (live-tap.ts). */
  showsRoom(roomId: number): boolean { return this.sessions.has(roomId) }
  // Lowering the user limit governs admission; already admitted rooms retain their reconnect slot.
  get streamLimit(): number | null { return this.limit === null ? null : Math.max(this.limit, this.policy.snapshot().playing.length) }
  setLimit(limit: number | null): PlaybackState { this.policy.setLimit(limit); this.publishPlayback(); return this.playbackState() }
  /** Replace only the timer the user saw, even when another window edits it first. */
  setSleep(request: unknown, current: unknown): PlaybackState {
    if (this.disposed) throw new Error('播放器已关闭')
    if (current !== (this.sleep?.id ?? null)) throw new Error('睡眠定时已变化，请重新设置')
    if (request !== null && !validSleep(request)) throw new Error('定时时长须为 1 到 1440 分钟')
    this.sleep = request ? { ...request, id: ++this.sleepSequence, at: Date.now() + request.minutes * 60_000 } : undefined
    this.checkSleep()
    return this.playbackState()
  }
  /** A system sleep may have paused an element directly while the room was
   * still playing. Never resume a room that the viewer or a timer paused. */
  systemResumed(now = Date.now()): void {
    this.checkSleep(now)
    const player = this.dom
    if (this.disposed || !player || player.isDestroyed()) return
    for (const { requested, ui, roomId } of this.sessions.values()) {
      if (requested && ui?.phase === 'playing' && ui.shift) {
        player.send(IPC.playerCommand, { roomId, action: 'wake-replay', tape: ui.shift.tape } satisfies PlayerCommand)
      }
    }
  }

  /** One timeout, no polling. A system resume rechecks wall time before the next timeout. */
  checkSleep(now = Date.now()): void {
    if (this.disposed || (!this.sleep && !this.sleepTimeout)) return
    clearTimeout(this.sleepTimeout)
    this.sleepTimeout = undefined
    const timer = this.sleep
    const left = timer ? timer.at - now : 0
    this.fadeUntil = timer?.fade && left > 0 && left <= FADE_MS ? timer.at : undefined
    if (!timer || left > 0) {
      if (timer) this.sleepTimeout = setTimeout(() => this.checkSleep(), timer.fade && left > FADE_MS ? left - FADE_MS : left)
      this.applyPolicy()
      return
    }
    this.sleep = undefined
    if (timer.action === 'mute') { this.muteAll(); return }
    // One admission change. Pausing room by room lets each free slot start a waiting tile before the next pause.
    if (this.recording) this.recording = { ...this.recording, status: 'stop' }
    this.sleepPaused = new Set(this.deps.openRooms?.() ?? [])
    for (const session of this.sessions.values()) {
      const { roomId } = session
      this.sleepPaused.add(roomId)
      if (!session.requested) continue
      session.resumeSound = this.policy.isSelected(roomId)
      if (this.dom && !this.dom.isDestroyed()) this.dom.send(IPC.playerCommand, { roomId, action: 'pause' } satisfies PlayerCommand)
      this.policy.pause(roomId)
    }
    this.applyPolicy()
  }
  toggleMuteAll(): void {
    if (!this.disposed) this.muteAll(this.restoreSound && this.policy.soloRoom === undefined)
  }
  muteAll(restore = false): void {
    if (restore === true) {
      this.policy.restoreSound()
      if (this.recording?.status === 'held') this.recording = { ...this.recording, status: 'sound' }
    } else if (restore === false) {
      if (this.recording?.status === 'sound') this.recording = { ...this.recording, status: 'held' }
      for (const session of this.sessions.values()) session.resumeSound = false
      this.policy.muteAll()
    } else return
    this.applyPolicy()
  }
  report(sender: WebContents, state: PlayerUiState): void {
    const session = this.sessions.get(state?.roomId)
    if (this.disposed || !session || sender !== this.dom) return
    const changedSource = Boolean(session.ui?.shift) !== Boolean(state.shift) || livePicture(session.ui) !== livePicture(state)
    const ended = (state.phase === 'offline' || state.round) && this.forgetAlignment(session)
    session.ui = state
    if (session.replacement) {
      if (state.phase === 'playing') this.endReplacement(session)
      else if (state.phase === 'error' || state.phase === 'offline' || state.phase === 'yielded') {
        if (this.failReplacement(session)) return
      }
    }
    if (ended || changedSource) this.publishPlayback()
    // The page that plays it has told its own controls already (playerRegistry.ts `acceptPlayerUi`).
    for (const win of uiWindows()) if (!win.isDestroyed() && win.webContents !== this.dom) win.webContents.send(IPC.playerUiChanged, state)
  }
  private replace(previous: Session | undefined, next: number, sender: WebContents): Promise<void> {
    const paused = this.sessions.get(next)
    if (sender !== this.dom || !previous?.requested || previous.replacement || !Number.isSafeInteger(next) ||
        (paused && (paused.requested || paused.value.variant !== 'wall' || paused.ui?.phase !== 'paused')) ||
        this.deps.room(next)?.liveStatus !== 1) throw new Error('播放状态已变化，请重新选择')
    const heard = this.policy.isSelected(previous.roomId)
    const undo = this.policy.replace(previous.roomId, next)
    previous.resumeSound = heard
    // The bar's pause keeps the position of a room looking back at its recording.
    sender.send(IPC.playerCommand, { roomId: previous.roomId, action: 'pause' } satisfies PlayerCommand)
    const incoming: Session = paused ?? { roomId: next, value: { roomId: next, variant: 'wall', revision: this.revision }, requested: false }
    const ready = new Promise<void>((resolve, reject) => {
      incoming.replacement = { previous, reused: !!paused, undo, finish: error => error ? reject(new Error(error)) : resolve() }
    })
    this.sleepPaused.delete(next)
    this.refused.delete(next)
    this.sessions.set(next, incoming)
    this.applyPolicy()
    // The admission above mounts the waiting tile. Use the same surface lifetime as a move between windows.
    this.place(incoming)
    return ready
  }

  private failReplacement(incoming: Session): boolean {
    const reused = incoming.replacement?.reused
    if (!this.endReplacement(incoming, true)) return false
    // A paused tile owns a surface and potentially a seek position. Only a newly admitted tile goes back to waiting.
    if (reused) this.applyPolicy()
    else this.destroySession(incoming.roomId)
    return true
  }
  private endReplacement(incoming: Session, failed = false): boolean {
    const change = incoming.replacement
    if (!change) return false
    incoming.replacement = undefined
    if (!failed) {
      if (incoming.requested) incoming.resumeSound = undefined
      change.finish()
      return false
    }
    const previous = change.previous
    const room = this.deps.room(previous.roomId)
    const restored = this.sessions.get(previous.roomId) === previous && !previous.requested &&
      !!room && (room.liveStatus !== 0 || !!previous.ui?.shift) && change.undo()
    if (restored) previous.resumeSound = undefined
    change.finish(restored ? `新画面未能起播，正在恢复${previous.value.title || '原画面'}` : '新画面未能起播，原画面无法恢复')
    return restored
  }

  private setDelay(session: Session, ms: number): void {
    if ((session.value.delayMs ?? 0) === ms) return
    session.value = { ...session.value, delayMs: ms || undefined }
    this.publish(session)
  }
  /** A calibration belongs to one viewing session. Losing the reference also removes its offsets. */
  private forgetAlignment(session: Session): boolean {
    if (session.roomId === this.referenceRoom) {
      this.referenceRoom = undefined
      for (const room of this.sessions.values()) this.setDelay(room, 0)
    } else if (session.value.delayMs) this.setDelay(session, 0)
    else return false
    return true
  }
  private align(session: Session, { reference, value }: Extract<PlayerCommand, { action: 'align' }>): void {
    // A stale control must not edit offsets relative to a different picture.
    if (reference !== (this.referenceRoom ?? null)) throw Error('基准画面已更换，请重新选择')
    if (value === 'reset') {
      if (session.roomId !== reference) return
      this.forgetAlignment(session)
    } else {
      if (!session.requested || !livePicture(session.ui)) throw Error('请先播放直播画面')
      if (value === 'reference') {
        if (![...this.sessions.values()].some(s => s !== session && s.requested && livePicture(s.ui))) throw Error('需要同时播放两路直播画面')
        this.referenceRoom = session.roomId
        this.setDelay(session, 0)
      } else {
        const base = reference !== null && this.sessions.get(reference)
        if (!base || base === session || !base.requested || !livePicture(base.ui)) throw Error('请先选择正在播放的基准画面')
        if (!Number.isInteger(value) || value < 0 || value > MAX_ALIGNMENT_MS || value % ALIGN_STEP_MS) throw Error('延后时间无效')
        this.setDelay(session, value)
      }
    }
    this.publishPlayback()
  }
  command(sender: WebContents, command: PlayerCommand): void | Promise<void> {
    if (this.disposed || !command || typeof command !== 'object') return
    const session = this.sessions.get(command.roomId)
    const player = this.dom
    if (!player || player.isDestroyed()) return
    // The app's own windows (the main page, which also passes on the system's 播放 and 暂停 keys, and the overlay's
    // controls) share every control, including for rooms playing in another window. Nothing else is heard: a page
    // whose window is gone, say.
    if (command.action === 'wake-replay' || !uiWindows().some(win => win.webContents === sender)) return
    if (command.action === 'replace') return this.replace(session, command.nextRoom, sender)
    if (!session) {
      // A waiting tile that never had a decoder before 睡眠定时 expired. Reserve just the requested room.
      if (command.action === 'play' && !command.resume && sender === this.dom && this.sleepPaused.has(command.roomId) &&
          this.deps.room(command.roomId)?.liveStatus === 1) {
        const { roomId } = command
        this.policy.open(roomId)
        this.sleepPaused.delete(roomId)
        const started: Session = { roomId, value: { roomId, variant: 'wall', revision: this.revision }, requested: false }
        this.sessions.set(roomId, started)
        this.refused.delete(roomId)
        this.applyPolicy()
        this.place(started)
        return
      }
      // Refused at the limit and shown by a window that does not place it (the overlay's controls): its 播放 asks the
      // page that places it to try again, as that page's own 播放 does.
      if (command.action === 'play' && this.refused.has(command.roomId)) player.send(IPC.playerCommand, { roomId: command.roomId, action: 'play' } satisfies PlayerCommand)
      return
    }
    // The 播放 key brings back only a room it stopped; one already playing is not started again.
    if (command.action === 'align') return this.align(session, command)
    const resume = command.action === 'play' && command.resume === true
    if (resume && (session.requested || this.sleepPaused.has(command.roomId))) return
    if (!['play', 'pause', 'mute', 'solo', 'catchup', 'audio', 'volume', 'quality', 'latency', 'enhancement', 'interpolation', 'compare', 'switch-line', 'codec', 'shift', 'shift-rate'].includes(command.action)) return
    if (command.action === 'shift-rate' && (!session.ui?.shift || command.tape !== session.ui.shift.tape || !SHIFT_RATES.includes(command.value))) return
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
    if (command.action === 'solo') {
      if (typeof command.value === 'boolean') { this.policy.soloListen(command.roomId, command.value); this.applyPolicy() }
      return
    }
    if (command.action === 'mute') {
      if (!session.requested) return
      this.forgetRecordingRestore()
      this.policy.listen(command.roomId)
      this.applyPolicy()
      return
    }
    const toLive = command.action === 'shift' && command.value === null
    if (!session.requested && (command.action === 'play' || toLive)) {
      // First check admission. Clear a held seek before publishing "requested" so it cannot briefly reopen that file.
      this.policy.open(command.roomId)
      this.sleepPaused.delete(command.roomId)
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
      if (session.requested) session.resumeSound = this.policy.isSelected(command.roomId)
      player.send(IPC.playerCommand, command); this.policy.pause(command.roomId); this.applyPolicy(); return
    }
    player.send(IPC.playerCommand, command)
  }
  attach(window: UiWindow, specs: PlayerSurfaceSpec[]): PlayerSurfaceResult[] {
    if (this.disposed) throw new Error('播放器已关闭')
    // Only the page that plays the rooms places them. A page that has not said so yet, or a late call from the page
    // before a reload, would otherwise open a session nobody plays and hold a place under the limit.
    if (!this.dom || window.webContents !== this.dom) throw new Error('播放器已关闭')
    if (!Array.isArray(specs)) throw new Error('无效的播放器位置')
    const clientId = window.id
    if (!this.clients.has(clientId)) {
      this.clients.add(clientId)
      // A close request can be vetoed by the quit confirmation. Keep every surface until it actually closes.
      window.once('closed', () => { this.clients.delete(clientId); this.removeWindow(window) })
      window.webContents.on('did-start-loading', () => this.removeWindow(window))
    }
    const affected = new Set<number>(), errors = new Map<string, string>(), refusals = new Map<number, { variant: PlayerSurfaceSpec['variant']; error: string }>()
    let created = false
    for (const spec of specs) {
      try {
        if (!spec || typeof spec.id !== 'string' || !/^[\w-]{1,100}$/.test(spec.id) || !['column', 'focus', 'wall', 'popout', 'overlay'].includes(spec.variant) || !this.deps.room(spec.roomId)) throw new Error('无效的播放器位置')
        if (spec.effect && !['clear', 'conceal'].includes(spec.effect)) throw new Error('无效的播放器显示策略')
        if (spec.fullscreen !== undefined && typeof spec.fullscreen !== 'boolean') throw new Error('无效的播放器全屏状态')
        if (!spec.bounds || Object.values(spec.bounds).some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 100000)) throw new Error('无效的播放器范围')
        this.surfaces.set(`${window.webContents.id}:${spec.id}`, { ...spec, window })
        if (!this.sessions.has(spec.roomId) && spec.activate) {
          try {
            if (spec.variant !== 'wall' || !this.sleepPaused.has(spec.roomId)) {
              this.policy.open(spec.roomId)
              this.sleepPaused.delete(spec.roomId)
            }
          } catch (error) {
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
    // Every window that shows a refused room hears why, not only the one that asked (the overlay's controls).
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
  observe(roomId: number): void {
    const session = this.sessions.get(roomId)
    if (!session) return
    if (session.replacement && this.deps.room(roomId)?.liveStatus !== 1 && this.failReplacement(session)) return
    if (this.deps.room(roomId)?.liveStatus === 0) this.forgetAlignment(session)
    this.reconcile()
    this.publishPlayback()
  }
  closeRoom(roomId: number): void {
    const held = this.sleepPaused.delete(roomId)
    for (const [key, surface] of this.surfaces) if (surface.roomId === roomId) this.surfaces.delete(key)
    this.dropRefusals()
    if (held && !this.sessions.has(roomId)) this.publishPlayback()
    this.destroySession(roomId)
  }
  /** Reconnect only an already requested player, preserving its picture, quality, sound and paused state. */
  refresh(roomId: number): void {
    const session = this.sessions.get(roomId), player = this.dom
    if (session?.requested && player && !player.isDestroyed()) player.send(IPC.playerCommand, { roomId, action: 'refresh' } satisfies PlayerCommand)
  }
  private applyPolicy(): void {
    const { playing, listening } = this.policy.snapshot()
    // One page plays every room and mutes by these messages, in this order: every room that falls silent is told before
    // the room that is now heard, so two sources never sound at once.
    const ordered = [...this.sessions.values()].sort((a, b) => Number(listening.includes(a.roomId)) - Number(listening.includes(b.roomId)))
    for (const s of ordered) {
      const requested = playing.includes(s.roomId), audible = listening.includes(s.roomId)
      s.requested = requested
      if (!requested && s.replacement) this.endReplacement(s)
      const fadeUntil = audible ? this.fadeUntil : undefined
      if (s.value.listening !== audible || s.value.requested !== requested || s.value.fadeUntil !== fadeUntil) {
        s.value = { ...s.value, listening: audible, requested, fadeUntil }
        this.publish(s)
      }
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
      if (s.value.visible !== false) { s.value = { ...s.value, visible: false }; this.publish(s) }
      // Allow the replacement surface to mount before releasing this room's decoder.
      s.detachTimer ??= setTimeout(() => this.destroySession(s.roomId), 250)
      return
    }
    clearTimeout(s.detachTimer); s.detachTimer = undefined
    const rank = { overlay: 5, popout: 4, focus: 3, wall: 2, column: 1 }
    const surface = candidates.filter(p => p.visible && p.bounds.width > 1 && p.bounds.height > 1).sort((a, b) => rank[b.variant] - rank[a.variant])[0]
    // The page has already put the picture there. A minimized window hides nothing from its picture window either.
    this.updateTarget(s, surface ?? candidates[0], Boolean(surface))
  }
  private updateTarget(s: Session, target: Surface, visible: boolean): void {
    const room = this.deps.room(s.roomId)!
    const next = { surfaceId: target.id, effect: target.effect ?? 'clear', roomId: room.roomId, title: room.anchorName || `直播间 ${room.roomId}`, subtitle: room.title, liveStatus: room.liveStatus, variant: target.variant, visible, fullscreen: target.fullscreen === true }
    if (Object.entries(next).some(([key, value]) => s.value[key as keyof PlayerViewState] !== value)) { s.value = { ...s.value, ...next }; this.publish(s) }
  }
  private publish(s: Session): void {
    s.value.revision = ++this.revision
    this.deps.publish({ ...s.value })
  }
  private publishPlayback(): void { this.revision++; this.deps.publishPlayback?.(this.playbackState()) }
  private destroySession(roomId: number): void {
    const s = this.sessions.get(roomId)
    if (!s) return
    clearTimeout(s.detachTimer)
    if (s.replacement) this.endReplacement(s, !this.disposed && !s.value.surfaceId)
    this.sessions.delete(roomId); this.policy.pause(roomId)
    if (roomId === this.referenceRoom) this.forgetAlignment(s)
    s.value = { roomId, variant: 'column', revision: this.revision, listening: false }
    this.publish(s); this.applyPolicy()
  }
  reset(): void { this.sleepPaused.clear(); this.refused.clear(); for (const id of [...this.sessions.keys()]) this.destroySession(id); this.policy.reset(); this.publishPlayback() }
  dispose(): void { clearTimeout(this.sleepTimeout); this.sleep = undefined; this.disposed = true; this.surfaces.clear(); this.reset() }
}
