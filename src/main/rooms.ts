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
/** Danmaku ids remembered per room: enough to cover what a read of the recent list can return again after a reconnect. */
const DANMAKU_DEDUPE_LIMIT = 400
/**
 * While the list of recent danmaku is being read, what the new connection pushes is held back so the older ones go
 * first. The read takes 40–250 ms; a connection needs longer than that to deliver its first push, so nothing is
 * usually held at all. Past this the pushes go out and a late list is dropped.
 */
const RECENT_HOLD_MS = 1500
/** A connection that drops and returns at once does not ask for the list again within this. */
const RECENT_INTERVAL_MS = 5000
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
  emit: (event: ChatEvent, receivedAt?: number, retiring?: boolean) => void
  interact: (notice: InteractionNotice) => void
  status: (status: RoomStatus) => void
  lottery: (update: LotteryUpdate) => void
  blocksLotteryDanmaku: () => boolean
  /** The room's recent danmaku, read as a connection is made; absent where nobody would read them. */
  recent?: (roomId: number) => Promise<ChatEvent[]>
  /** Takes the ones not seen yet; they did not arrive live, so they do not go where live events go. */
  emitRecent?: (events: ChatEvent[]) => void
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
  private readonly seenDanmaku = new Set<string>()
  /** Pushes waiting for the recent list (see `RECENT_HOLD_MS`); unset when nothing is being waited for. */
  private held: { event: ChatEvent; receivedAt: number }[] | undefined
  private holdTimer: NodeJS.Timeout | undefined
  private recentAt = 0
  /** The time of the newest danmaku given out so far; 0 before the first. */
  private newestDanmaku = 0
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
    this.drain(true)
    const live = this.live
    this.live = undefined
    try { live?.close() } catch (err) { reportOnce('close socket', err) }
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
      // The status line adds when it tries again; an error's own advice to retry would say it twice.
      const reason = err instanceof BiliApiError ? err.brief : err instanceof Error ? err.message : String(err)
      this.scheduleRetry(reason, err instanceof BiliApiError && RISK_CODES.has(err.code))
      return
    }
    if (!current() || this.live) return
    this.readRecent(current)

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
    // The handshake itself can go silent. Retire this socket before closing it: close may fire synchronously or never.
    this.watchdog = setTimeout(() => {
      if (!isCurrent()) return
      console.warn(`[room ${roomId}] no data for ${WATCHDOG_MS}ms, reconnecting`)
      this.teardown()
      this.scheduleRetry('连接超时')
    }, WATCHDOG_MS)

    live.addEventListener('live', () => {
      if (!isCurrent()) return
      this.attempt = 0; this.refusals = 0
      this.watchdog?.refresh()
      this.deps.status({ roomId, state: 'connected' })
    })
    live.addEventListener('heartbeat', ({ data }) => {
      if (!isCurrent()) return
      this.watchdog?.refresh()
      this.deps.status({ roomId, state: 'connected', online: data })
    })
    live.addEventListener('msg', ({ data }) => {
      if (!isCurrent()) return
      this.watchdog?.refresh()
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
    if (status?.liveStatus !== undefined && status.liveStatus !== this.info.liveStatus) this.drainPending()
    if (status && !skip) this.deps.status({ roomId, state: 'connected', ...status })
    for (const item of events ?? (event ? [event] : [])) {
      if (this.held) this.held.push({ event: item, receivedAt: Date.now() })
      else if (!this.isDuplicate(item)) this.deps.emit(item)
    }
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

  drainPending(): void { if (this.held?.length) this.drain() }

  /** Finish delivery before a broadcast boundary or teardown. A retired socket cannot trigger replies or reservations. */
  drain(retiring = false): void {
    const held = this.held
    if (!held) return
    clearTimeout(this.holdTimer); this.held = undefined
    for (const { event, receivedAt } of held) if (!this.isDuplicate(event)) this.deps.emit(event, receivedAt, retiring)
  }

  /**
   * Reads the recent danmaku for this connection: with a login only (without one the list is empty), and before the
   * socket is opened, so the list is normally back before the first push. The ones already seen (a reconnect returns
   * mostly those) are dropped; the rest go out first, then whatever was pushed meanwhile.
   */
  private readRecent(current: () => boolean): void {
    const { recent, emitRecent } = this.deps
    if (!recent || !emitRecent || this.deps.auth.uid <= 0 || Date.now() - this.recentAt < RECENT_INTERVAL_MS) return
    this.recentAt = Date.now()
    const held: NonNullable<typeof this.held> = []
    const release = (): void => { if (this.held === held) this.drain() }
    this.held = held
    clearTimeout(this.holdTimer)
    this.holdTimer = setTimeout(release, RECENT_HOLD_MS)
    recent(this.info.roomId).then(events => {
      // Too late, or for a connection that is gone: the pushes went out already, and older ones after them would be out of order.
      if (!current() || this.held !== held) return
      // One that was also pushed meanwhile stays the push: that copy is the one live listeners are told about.
      const pushed = new Set(held.map(item => item.event.id))
      // After a reconnect only what was sent while disconnected is added. A busy room's list also holds danmaku this
      // connection was never pushed (the server thins what it pushes); those are older than what is already shown.
      // The list's times are whole seconds, hence the second of slack.
      const since = this.newestDanmaku ? this.newestDanmaku - 1000 : 0
      const fresh = events.filter(event => event.ts >= since && !pushed.has(event.id) && !this.isDuplicate(event))
      if (fresh.length) emitRecent(fresh)
    }).catch(() => { /* a convenience: the room works without it */ }).finally(release)
  }

  private isDuplicate(event: ChatEvent): boolean {
    // Danmaku carry the server's id (`dm-…`): the same one may come from the recent list and as a push.
    if (event.kind === 'danmaku') {
      if (event.id.startsWith('dm-') && this.seenDanmaku.has(event.id)) return true
      if (event.ts > this.newestDanmaku) this.newestDanmaku = event.ts
      if (!event.id.startsWith('dm-')) return false
      this.seenDanmaku.add(event.id)
      if (this.seenDanmaku.size > DANMAKU_DEDUPE_LIMIT) this.seenDanmaku.delete(this.seenDanmaku.values().next().value as string)
      return false
    }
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

/**
 * A column opened on a connection kept for a reservation (or kept after its column closed, for one). What the column
 * just read (the pinned SCs, the archive boundary, the area) is newer than what the connection was opened with, so it
 * replaces that; only what the new read did not get (a name or title the fallback lookup lacks) is taken from the
 * connection. The connection's object stays the same one: its callbacks and `RoomManager.info` hold it.
 */
function adopt(conn: RoomConnection, info: RoomInfo): void {
  const held = conn.info
  if (!info.anchorName && held.anchorName) info.anchorName = held.anchorName
  if (!info.anchorFace && held.anchorFace) info.anchorFace = held.anchorFace
  if (info.titleUnavailable && !held.titleUnavailable) { info.title = held.title; delete info.titleUnavailable }
  info.connectionState = conn.state
  // As with any change of the live state: what is held back belongs to the broadcast before it.
  if (info.liveStatus !== held.liveStatus) conn.drainPending()
  for (const key of Object.keys(held) as (keyof RoomInfo)[]) if (!(key in info)) delete (held as Partial<RoomInfo>)[key]
  Object.assign(held, info)
}

/** Owns every open room connection and batches their events towards the renderer. */
export class RoomManager {
  info(roomId: number): RoomInfo | undefined { return this.opened.has(roomId) ? this.rooms.get(roomId)?.info : undefined }
  connectionStatus(roomId: number): Pick<RoomStatus, 'state'> { return { state: this.rooms.get(roomId)?.state ?? 'closed' } }
  patchInfo(roomId: number, patch: Partial<RoomInfo>): void {
    const info = this.rooms.get(roomId)?.info
    if (info && patch.liveStatus !== undefined && patch.liveStatus !== info.liveStatus) this.rooms.get(roomId)?.drainPending()
    if (info) Object.assign(info, patch)
  }
  private readonly rooms = new Map<number, RoomConnection>()
  private readonly opened = new Set<number>()
  private readonly watchers = new Map<number, Set<{ status: (s: RoomStatus) => void; event: (e: ChatEvent, receivedAt?: number) => void }>>()
  private pending = new Map<number, ChatEvent[]>()
  private pendingInteractions = new Map<number, InteractionNotice[]>()
  private echoFlushQueued = false
  private readonly flushTimer: NodeJS.Timeout

  constructor(
    private readonly auth: AuthService,
    private readonly jar: CookieJar,
    private readonly sendEvents: (batches: RoomEventBatch[]) => void,
    private readonly sendStatus: (status: RoomStatus) => void,
    private readonly onEvent?: (event: ChatEvent, receivedAt?: number, retiring?: boolean) => void,
    private readonly onLottery?: (roomId: number, update: LotteryUpdate) => void,
    private readonly blocksLotteryDanmaku: () => boolean = () => DEFAULT_SETTINGS.blockLotteryDanmaku,
    /** The recent danmaku of a room that has a column; see `RoomConnection.readRecent`. */
    private readonly recent?: (roomId: number) => Promise<ChatEvent[]>,
  ) {
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS)
  }

  has(roomId: number): boolean {
    return this.opened.has(roomId)
  }

  /** History reads, clears and changes to the recording policy must include pushes still waiting on the recent list. */
  flushForArchive(): void {
    for (const conn of this.rooms.values()) if (this.opened.has(conn.info.roomId)) conn.drainPending()
    this.flush()
  }

  flushPending(boundaryRoom?: number): void {
    if (boundaryRoom !== undefined) this.rooms.get(boundaryRoom)?.drainPending()
    this.flush()
  }

  join(info: RoomInfo): void {
    if (this.opened.has(info.roomId)) return
    const kept = this.rooms.get(info.roomId)
    if (kept && kept.info !== info) adopt(kept, info)
    this.opened.add(info.roomId)
    const conn = this.connect(info)
    info.connectionState = conn.state
  }

  /** Open columns and background reservations hold references to the same room socket. */
  watch(info: RoomInfo, status: (s: RoomStatus) => void, event: (e: ChatEvent, receivedAt?: number) => void): () => void {
    const listeners = this.watchers.get(info.roomId) ?? new Set()
    const listener = { status, event }
    this.watchers.set(info.roomId, listeners); listeners.add(listener)
    const connection = this.connect(info)
    // A re-attached reservation has just rejected the socket's cached status via HTTP. Never replay it as a new push.
    queueMicrotask(() => { if (listeners.has(listener)) status({ roomId: info.roomId, state: connection.state }) })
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
      emit: (event, receivedAt, retiring) => {
        if (!retiring) for (const listener of [...(this.watchers.get(info.roomId) ?? [])]) listener.event(event, receivedAt)
        if (this.opened.has(info.roomId)) this.queue(event, receivedAt, retiring)
      },
      interact: (notice) => {
        if (!this.opened.has(info.roomId)) return
        const recent = this.pendingInteractions.get(notice.roomId) ?? []
        this.pendingInteractions.set(notice.roomId, [...recent.slice(-7), notice])
      },
      lottery: (update) => { if (this.opened.has(info.roomId)) this.onLottery?.(info.roomId, update) },
      // Only for a room with a column: a connection kept for a reservation shows nothing.
      ...(this.recent ? { recent: async (roomId: number) => this.opened.has(roomId) ? this.recent!(roomId) : [] } : {}),
      // Straight to the column and the archive. Not to `onEvent` or the watchers: a reservation waiting for the
      // streamer to speak, 独轮车 and the session's rank act on what happens now, not on what was said before.
      emitRecent: (events) => {
        if (!this.opened.has(info.roomId)) return
        const list = this.pending.get(info.roomId)
        if (list) list.push(...events)
        else this.pending.set(info.roomId, [...events])
      },
      status: (status) => {
        conn.state = status.state
        conn.info.connectionState = status.state
        this.patchInfo(status.roomId, { ...(status.title !== undefined ? { title: status.title, titleUnavailable: false } : {}),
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

  private queue(event: ChatEvent, receivedAt?: number, retiring?: boolean): void {
    this.onEvent?.(event, receivedAt, retiring)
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
    this.rooms.get(roomId)?.drain(true)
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
    for (const conn of this.rooms.values()) conn.stop()
    this.flush()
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
