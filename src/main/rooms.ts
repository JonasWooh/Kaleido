import { LiveWS } from '@laplace.live/ws'
import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import type { InteractionNotice } from '@shared/community'
import type { LotteryUpdate } from '@shared/lottery'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { AuthService } from './bili/auth'
import type { CookieJar } from './bili/cookies'
import { parseCommand } from './bili/parse'
import { createIdentityTrace } from './bili/identity-trace'
import { getDanmuConf } from './bili/room'
import { BiliApiError } from './bili/http'
import { reconnectDelay, RISK_CODES } from './reconnect'

const FLUSH_INTERVAL_MS = 100
/** Heartbeat replies arrive every ~30s; treat 75s of silence as a dead connection. */
const WATCHDOG_MS = 75_000
const AUDIENCE_INTERVAL_MS = 5000
const SC_DEDUPE_LIMIT = 200
const GIFT_DEDUPE_LIMIT = 500
const traceIdentity = createIdentityTrace()
/** After a login change every room reconnects; this far apart, so their token requests do not leave in one burst. */
const RESTART_STAGGER_MS = 200

const reported = new Set<string>()
/** A push the code cannot handle is skipped and logged once per kind of failure, never thrown at the whole app. */
function reportOnce(scope: string, error: unknown): void {
  const key = `${scope}: ${error instanceof Error ? error.message : String(error)}`
  if (reported.has(key) || reported.size >= 50) return
  reported.add(key)
  console.error(`[room] ${scope}`, error)
}

interface Deps {
  auth: AuthService
  jar: CookieJar
  emit: (event: ChatEvent) => void
  interact: (notice: InteractionNotice) => void
  status: (status: RoomStatus) => void
  lottery: (update: LotteryUpdate) => void
  blocksLotteryDanmaku: () => boolean
}

/** Also used on its own (without a column) to watch a reserved SC's room for live-start pushes. */
export class RoomConnection {
  state: RoomStatus['state'] = 'connecting'
  private live: LiveWS | undefined
  private stopped = false
  private generation = 0
  private attempt = 0
  private refusals = 0
  private audience: number | undefined
  private audienceAt = 0
  private watchdog: NodeJS.Timeout | undefined
  private retryTimer: NodeJS.Timeout | undefined
  private readonly seenSuperChats = new Set<string>()
  private readonly seenGifts = new Set<string>()
  private readonly seenInteractions = new Map<string, number>()

  constructor(
    readonly info: RoomInfo,
    private readonly deps: Deps,
  ) {}

  start(): void {
    void this.connect()
  }

  /** Drop the current socket and connect again with fresh credentials (e.g. after login/logout). */
  restart(delay = 0): void {
    if (this.stopped) return
    this.attempt = 0; this.refusals = 0
    this.teardown()
    if (delay <= 0) { void this.connect(); return }
    this.deps.status({ roomId: this.info.roomId, state: 'reconnecting' })
    this.retryTimer = setTimeout(() => void this.connect(), delay)
  }

  stop(): void {
    this.stopped = true
    this.teardown()
    this.deps.status({ roomId: this.info.roomId, state: 'closed' })
  }

  private teardown(): void {
    this.generation++
    this.clearWatchdog()
    clearTimeout(this.retryTimer)
    const live = this.live
    this.live = undefined
    live?.close()
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation
    const current = (): boolean => !this.stopped && generation === this.generation
    const { roomId } = this.info
    this.deps.status({ roomId, state: this.attempt === 0 ? 'connecting' : 'reconnecting' })

    let conf: Awaited<ReturnType<typeof getDanmuConf>>
    try {
      await this.deps.auth.ensureChecked()
      if (!current()) return
      conf = await getDanmuConf(roomId)
    } catch (err) {
      if (!current()) return
      this.scheduleRetry(err instanceof Error ? err.message : String(err), err instanceof BiliApiError && RISK_CODES.has(err.code))
      return
    }
    if (!current() || this.live) return

    let live: LiveWS
    try {
      live = new LiveWS(roomId, {
        address: conf.address,
        key: conf.key,
        uid: this.deps.auth.uid,
        buvid: this.deps.jar.get('buvid3'),
      })
    } catch (err) {
      // An address the socket refuses outright would otherwise leave the room on 正在连接 for good.
      this.scheduleRetry(err instanceof Error ? err.message : String(err))
      return
    }
    this.live = live
    const isCurrent = (): boolean => current() && this.live === live

    live.addEventListener('live', () => {
      if (!isCurrent()) return
      this.attempt = 0; this.refusals = 0
      this.feedWatchdog()
      this.deps.status({ roomId, state: 'connected' })
    })
    live.addEventListener('heartbeat', ({ data }) => {
      if (!isCurrent()) return
      this.feedWatchdog()
      this.deps.status({ roomId, state: 'connected', online: data })
    })
    live.addEventListener('msg', ({ data }) => {
      if (!isCurrent()) return
      this.feedWatchdog()
      try { this.receive(data) } catch (err) { reportOnce(`push ${String((data as { cmd?: unknown } | undefined)?.cmd)}`, err) }
    })
    live.addEventListener('error', () => {
      if (isCurrent()) console.warn(`[room ${roomId}] socket error`)
    })
    live.addEventListener('close', () => {
      if (!isCurrent()) return
      this.live = undefined
      this.clearWatchdog()
      this.scheduleRetry('连接已断开')
    })
  }

  private receive(data: Parameters<typeof parseCommand>[1]): void {
    const { roomId } = this.info
    const { event, events, status, interaction, lottery } = parseCommand(roomId, data, this.deps.blocksLotteryDanmaku())
    traceIdentity(roomId, data, this.deps.auth.uid, event)
    // The audience count comes about every three seconds; one in five seconds is enough for a number in a chip.
    const audience = status?.audience
    const skip = audience !== undefined && Object.keys(status!).length === 1 && (audience === this.audience || Date.now() - this.audienceAt < AUDIENCE_INTERVAL_MS)
    if (audience !== undefined && !skip) { this.audience = audience; this.audienceAt = Date.now() }
    if (status && !skip) this.deps.status({ roomId, state: 'connected', ...status })
    for (const item of events ?? (event ? [event] : [])) if (!this.isDuplicate(item)) this.deps.emit(item)
    if (lottery) this.deps.lottery(lottery)
    if (interaction) {
      const key = `${interaction.action}:${interaction.uid || interaction.name}`, now = Date.now()
      if (now - (this.seenInteractions.get(key) ?? 0) > 5000) {
        this.seenInteractions.set(key, now)
        if (this.seenInteractions.size > 500) this.seenInteractions.delete(this.seenInteractions.keys().next().value!)
        this.deps.interact(interaction)
      }
    }
  }

  private isDuplicate(event: ChatEvent): boolean {
    if (event.kind === 'gift' && event.tid) {
      if (this.seenGifts.has(event.tid)) return true
      this.seenGifts.add(event.tid)
      if (this.seenGifts.size > GIFT_DEDUPE_LIMIT) this.seenGifts.delete(this.seenGifts.values().next().value as string)
      return false
    }
    if (event.kind !== 'superchat') return false
    if (this.seenSuperChats.has(event.id)) return true
    this.seenSuperChats.add(event.id)
    if (this.seenSuperChats.size > SC_DEDUPE_LIMIT) {
      this.seenSuperChats.delete(this.seenSuperChats.values().next().value as string)
    }
    return false
  }

  private feedWatchdog(): void {
    if (this.watchdog) {
      this.watchdog.refresh()
      return
    }
    this.watchdog = setTimeout(() => {
      this.watchdog = undefined
      console.warn(`[room ${this.info.roomId}] no data for ${WATCHDOG_MS}ms, reconnecting`)
      this.live?.close()
    }, WATCHDOG_MS)
  }

  private clearWatchdog(): void {
    clearTimeout(this.watchdog)
    this.watchdog = undefined
  }

  private scheduleRetry(reason: string, refused = false): void {
    if (this.stopped) return
    const delay = reconnectDelay(refused ? this.refusals : this.attempt, refused)
    if (refused) this.refusals++
    this.attempt++
    this.deps.status({
      roomId: this.info.roomId,
      state: 'reconnecting',
      message: `${reason}，${Math.round(delay / 1000)} 秒后重试`,
    })
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.connect(), delay)
  }
}

/** Owns every open room connection and batches their events towards the renderer. */
export class RoomManager {
  info(roomId: number): RoomInfo | undefined { return this.opened.has(roomId) ? this.rooms.get(roomId)?.info : undefined }
  connectionStatus(roomId: number): Pick<RoomStatus, 'state'> { return { state: this.rooms.get(roomId)?.state ?? 'closed' } }
  patchInfo(roomId: number, patch: Partial<RoomInfo>): void {
    const info = this.rooms.get(roomId)?.info
    if (info) Object.assign(info, patch)
  }
  private readonly rooms = new Map<number, RoomConnection>()
  private readonly opened = new Set<number>()
  private readonly watchers = new Map<number, Set<{ status: (s: RoomStatus) => void; event: (e: ChatEvent) => void }>>()
  private pending = new Map<number, ChatEvent[]>()
  private pendingInteractions = new Map<number, InteractionNotice[]>()
  private echoFlushQueued = false
  private readonly flushTimer: NodeJS.Timeout

  constructor(
    private readonly auth: AuthService,
    private readonly jar: CookieJar,
    private readonly sendEvents: (batches: RoomEventBatch[]) => void,
    private readonly sendStatus: (status: RoomStatus) => void,
    private readonly onEvent?: (event: ChatEvent) => void,
    private readonly onLottery?: (roomId: number, update: LotteryUpdate) => void,
    private readonly blocksLotteryDanmaku: () => boolean = () => DEFAULT_SETTINGS.blockLotteryDanmaku,
  ) {
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS)
  }

  has(roomId: number): boolean {
    return this.opened.has(roomId)
  }

  flushPending(): void { this.flush() }

  join(info: RoomInfo): void {
    if (this.opened.has(info.roomId)) return
    this.opened.add(info.roomId)
    const conn = this.connect(info)
    Object.assign(info, conn.info)
    info.connectionState = conn.state
  }

  /** Open columns and background reservations hold references to the same room socket. */
  watch(info: RoomInfo, status: (s: RoomStatus) => void, event: (e: ChatEvent) => void): () => void {
    const listeners = this.watchers.get(info.roomId) ?? new Set()
    const listener = { status, event }
    this.watchers.set(info.roomId, listeners); listeners.add(listener)
    const connection = this.connect(info)
    queueMicrotask(() => { if (listeners.has(listener)) status({ roomId: info.roomId, state: connection.state, liveStatus: connection.info.liveStatus, title: connection.info.title }) })
    return () => {
      listeners.delete(listener)
      if (!listeners.size) this.watchers.delete(info.roomId)
      if (!listeners.size && !this.opened.has(info.roomId)) { this.rooms.get(info.roomId)?.stop(); this.rooms.delete(info.roomId) }
    }
  }

  private connect(info: RoomInfo): RoomConnection {
    const existing = this.rooms.get(info.roomId)
    if (existing) return existing
    const conn = new RoomConnection(info, {
      auth: this.auth,
      jar: this.jar,
      blocksLotteryDanmaku: this.blocksLotteryDanmaku,
      emit: (event) => {
        for (const listener of [...(this.watchers.get(info.roomId) ?? [])]) listener.event(event)
        if (this.opened.has(info.roomId)) this.queue(event)
      },
      interact: (notice) => {
        if (!this.opened.has(info.roomId)) return
        const recent = this.pendingInteractions.get(notice.roomId) ?? []
        this.pendingInteractions.set(notice.roomId, [...recent.slice(-7), notice])
      },
      lottery: (update) => { if (this.opened.has(info.roomId)) this.onLottery?.(info.roomId, update) },
      status: (status) => {
        conn.state = status.state
        conn.info.connectionState = status.state
        this.patchInfo(status.roomId, { ...(status.title !== undefined ? { title: status.title } : {}),
          ...(status.liveStatus !== undefined ? { liveStatus: status.liveStatus } : {}) })
        for (const listener of [...(this.watchers.get(info.roomId) ?? [])]) listener.status(status)
        if (this.opened.has(info.roomId)) this.sendStatus(status)
      },
    })
    this.rooms.set(info.roomId, conn)
    conn.start()
    return conn
  }

  /** User-requested reconnect (e.g. the stream looks stuck): fresh token, new socket, and a note in the chat. */
  restart(roomId: number): boolean {
    const conn = this.rooms.get(roomId)
    if (!conn) return false
    conn.restart()
    this.queue({ kind: 'system', id: `${roomId}-refresh-${Date.now().toString(36)}`, roomId, ts: Date.now(), text: '已手动刷新连接' })
    return true
  }

  private queue(event: ChatEvent): void {
    this.onEvent?.(event)
    const list = this.pending.get(event.roomId)
    if (list) list.push(event)
    else this.pending.set(event.roomId, [event])
    // Real self echoes should not wait for the ordinary 100 ms batch. Coalesce the current socket turn,
    // retaining earlier messages in order. UID 0 is ambiguous and must not make every anonymous message urgent.
    if (event.kind === 'danmaku' && this.auth.uid > 0 && event.uid === this.auth.uid && !this.echoFlushQueued) {
      this.echoFlushQueued = true
      queueMicrotask(() => { this.echoFlushQueued = false; this.flush() })
    }
  }

  leave(roomId: number): void {
    this.flush()
    this.opened.delete(roomId)
    if (!this.watchers.has(roomId)) { this.rooms.get(roomId)?.stop(); this.rooms.delete(roomId) }
    this.pending.delete(roomId)
    this.pendingInteractions.delete(roomId)
  }

  restartAll(): void {
    let index = 0
    for (const conn of this.rooms.values()) conn.restart(index++ * RESTART_STAGGER_MS)
  }

  dispose(): void {
    clearInterval(this.flushTimer)
    this.flush()
    for (const conn of this.rooms.values()) conn.stop()
    this.rooms.clear()
    this.opened.clear(); this.watchers.clear()
  }

  private flush(): void {
    if (this.pending.size === 0 && this.pendingInteractions.size === 0) return
    const ids = new Set([...this.pending.keys(), ...this.pendingInteractions.keys()])
    const batches: RoomEventBatch[] = [...ids].map((roomId) => ({ roomId, events: this.pending.get(roomId) ?? [],
      ...(this.pendingInteractions.has(roomId) ? { interactions: this.pendingInteractions.get(roomId) } : {}) }))
    this.pending = new Map()
    this.pendingInteractions = new Map()
    this.sendEvents(batches)
  }
}
