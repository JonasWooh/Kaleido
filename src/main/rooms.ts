import { LiveWS } from '@laplace.live/ws'
import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import type { InteractionNotice } from '@shared/community'
import type { AuthService } from './bili/auth'
import type { CookieJar } from './bili/cookies'
import { parseCommand } from './bili/parse'
import { getDanmuConf } from './bili/room'

const FLUSH_INTERVAL_MS = 100
/** Heartbeat replies arrive every ~30s; treat 75s of silence as a dead connection. */
const WATCHDOG_MS = 75_000
const MAX_BACKOFF_MS = 30_000
const SC_DEDUPE_LIMIT = 200

interface Deps {
  auth: AuthService
  jar: CookieJar
  emit: (event: ChatEvent) => void
  interact: (notice: InteractionNotice) => void
  status: (status: RoomStatus) => void
}

/** Also used on its own (without a column) to watch a reserved SC's room for live-start pushes. */
export class RoomConnection {
  state: RoomStatus['state'] = 'connecting'
  private live: LiveWS | undefined
  private stopped = false
  private generation = 0
  private attempt = 0
  private watchdog: NodeJS.Timeout | undefined
  private retryTimer: NodeJS.Timeout | undefined
  private readonly seenSuperChats = new Set<string>()
  private readonly seenInteractions = new Map<string, number>()

  constructor(
    readonly info: RoomInfo,
    private readonly deps: Deps,
  ) {}

  start(): void {
    void this.connect()
  }

  /** Drop the current socket and connect again with fresh credentials (e.g. after login/logout). */
  restart(): void {
    if (this.stopped) return
    this.attempt = 0
    this.teardown()
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    this.teardown()
    this.deps.status({ roomId: this.info.roomId, state: 'closed' })
  }

  private teardown(): void {
    this.generation++
    clearTimeout(this.watchdog)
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
      this.scheduleRetry(err instanceof Error ? err.message : String(err))
      return
    }
    if (!current() || this.live) return

    const live = new LiveWS(roomId, {
      address: conf.address,
      key: conf.key,
      uid: this.deps.auth.uid,
      buvid: this.deps.jar.get('buvid3'),
    })
    this.live = live
    const isCurrent = (): boolean => current() && this.live === live

    live.addEventListener('live', () => {
      if (!isCurrent()) return
      this.attempt = 0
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
      const { event, status, interaction } = parseCommand(roomId, data)
      if (status) this.deps.status({ roomId, state: 'connected', ...status })
      if (event && !this.isDuplicate(event)) this.deps.emit(event)
      if (interaction) {
        const key = `${interaction.action}:${interaction.uid || interaction.name}`, now = Date.now()
        if (now - (this.seenInteractions.get(key) ?? 0) > 5000) {
          this.seenInteractions.set(key, now)
          if (this.seenInteractions.size > 500) this.seenInteractions.delete(this.seenInteractions.keys().next().value!)
          this.deps.interact(interaction)
        }
      }
    })
    live.addEventListener('error', () => {
      if (isCurrent()) console.warn(`[room ${roomId}] socket error`)
    })
    live.addEventListener('close', () => {
      if (!isCurrent()) return
      this.live = undefined
      clearTimeout(this.watchdog)
      this.scheduleRetry('连接已断开')
    })
  }

  private isDuplicate(event: ChatEvent): boolean {
    if (event.kind !== 'superchat') return false
    if (this.seenSuperChats.has(event.id)) return true
    this.seenSuperChats.add(event.id)
    if (this.seenSuperChats.size > SC_DEDUPE_LIMIT) {
      this.seenSuperChats.delete(this.seenSuperChats.values().next().value as string)
    }
    return false
  }

  private feedWatchdog(): void {
    clearTimeout(this.watchdog)
    this.watchdog = setTimeout(() => {
      console.warn(`[room ${this.info.roomId}] no data for ${WATCHDOG_MS}ms, reconnecting`)
      this.live?.close()
    }, WATCHDOG_MS)
  }

  private scheduleRetry(reason: string): void {
    if (this.stopped) return
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempt)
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
  info(roomId: number): RoomInfo | undefined { return this.rooms.get(roomId)?.info }
  connectionStatus(roomId: number): Pick<RoomStatus, 'state'> { return { state: this.rooms.get(roomId)?.state ?? 'closed' } }
  patchInfo(roomId: number, patch: Partial<RoomInfo>): void {
    const info = this.rooms.get(roomId)?.info
    if (info) Object.assign(info, patch)
  }
  private readonly rooms = new Map<number, RoomConnection>()
  private pending = new Map<number, ChatEvent[]>()
  private pendingInteractions = new Map<number, InteractionNotice[]>()
  private readonly flushTimer: NodeJS.Timeout

  constructor(
    private readonly auth: AuthService,
    private readonly jar: CookieJar,
    private readonly sendEvents: (batches: RoomEventBatch[]) => void,
    private readonly sendStatus: (status: RoomStatus) => void,
  ) {
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS)
  }

  has(roomId: number): boolean {
    return this.rooms.has(roomId)
  }

  flushPending(): void { this.flush() }

  join(info: RoomInfo): void {
    if (this.rooms.has(info.roomId)) return
    const conn = new RoomConnection(info, {
      auth: this.auth,
      jar: this.jar,
      emit: (event) => this.queue(event),
      interact: (notice) => {
        const recent = this.pendingInteractions.get(notice.roomId) ?? []
        this.pendingInteractions.set(notice.roomId, [...recent.slice(-7), notice])
      },
      status: (status) => {
        conn.state = status.state
        this.patchInfo(status.roomId, { ...(status.title !== undefined ? { title: status.title } : {}),
          ...(status.liveStatus !== undefined ? { liveStatus: status.liveStatus } : {}) })
        this.sendStatus(status)
      },
    })
    this.rooms.set(info.roomId, conn)
    conn.start()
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
    const list = this.pending.get(event.roomId)
    if (list) list.push(event)
    else this.pending.set(event.roomId, [event])
  }

  leave(roomId: number): void {
    this.flush()
    this.rooms.get(roomId)?.stop()
    this.rooms.delete(roomId)
    this.pending.delete(roomId)
    this.pendingInteractions.delete(roomId)
  }

  restartAll(): void {
    for (const conn of this.rooms.values()) conn.restart()
  }

  dispose(): void {
    clearInterval(this.flushTimer)
    this.flush()
    for (const conn of this.rooms.values()) conn.stop()
    this.rooms.clear()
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
