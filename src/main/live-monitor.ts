import type { FavoriteRoom } from '../shared/community'
import { DEFAULT_LIVE_REMINDERS, type LiveReminderSettings, type LiveRoomSnapshot, type LiveStartedNotice } from '../shared/live'
import type { RoomInfo, RoomStatus } from '../shared/types'
import { BiliApiError } from './bili/http'
import type { RoomBase } from './bili/room'
import { RISK_CODES } from './reconnect'
import { ROOM_BATCH as LIVE_BATCH, ROOM_PAUSE_MS } from './bili/room-base'

const REMINDER_COOLDOWN_MS = 5 * 60_000
/** How often one room may get a lookup of its own while the batch covers its state. */
const DETAIL_RETRY_MS = 10 * 60_000
export const REFUSED_PAUSE_MS = ROOM_PAUSE_MS
interface WatchedRoom {
  favorite?: FavoriteRoom
  opened: boolean
  connected: boolean
  info?: LiveRoomSnapshot
  revision: number
  armed: boolean
  notifiedAt?: number
  /** When this room last got a lookup of its own. */
  detailAt?: number
}

/** One state machine per canonical room: HTTP polling and websocket messages share the same baseline. */
export class LiveMonitor {
  private entries = new Map<number, WatchedRoom>()
  private settings: LiveReminderSettings = { ...DEFAULT_LIVE_REMINDERS }
  private timer?: ReturnType<typeof setTimeout>
  private pending?: Promise<void>
  private disposed = false
  private pausedUntil = 0

  constructor(private readonly deps: {
    load: (roomId: number) => Promise<RoomInfo>
    /** States of up to twenty rooms in one request; rooms it leaves out fall back to `load`. */
    loadMany?: (roomIds: number[]) => Promise<Map<number, RoomBase>>
    publish: (rooms: LiveRoomSnapshot[], source?: 'resume') => void
    notify: (notice: LiveStartedNotice) => void
    now?: () => number
    autoPoll?: boolean
  }) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }
  private eligible(entry: WatchedRoom): boolean {
    return this.settings.enabled && ((this.settings.favorites && !!entry.favorite) || (this.settings.opened && entry.opened))
  }
  configure(next: LiveReminderSettings): void {
    const reset = ['enabled', 'favorites', 'opened'].some(key => this.settings[key as keyof LiveReminderSettings] !== next[key as keyof LiveReminderSettings])
    const changed = reset || this.settings.pollSeconds !== next.pollSeconds
    this.settings = { ...next }
    if (reset) for (const entry of this.entries.values()) {
      // Connected rooms still receive statuses while reminders are disabled; their baseline stays current.
      entry.armed = this.eligible(entry) && entry.opened && entry.connected && !!entry.info
      entry.revision++
    }
    if (changed) this.schedule(true)
  }

  setFavorites(value: unknown): LiveRoomSnapshot[] {
    if (!Array.isArray(value) || value.length > 100 || value.some(v => !v || !Number.isSafeInteger(v.roomId) || v.roomId <= 0 || typeof v.name !== 'string' || v.name.length > 80)) {
      throw new Error('无效的收藏列表')
    }
    const favorites = new Map<number, FavoriteRoom>(value.map(v => [v.roomId, { roomId: v.roomId, name: v.name }]))
    let changed = false
    for (const [roomId, entry] of this.entries) {
      const wasEligible = this.eligible(entry)
      if (!!entry.favorite !== favorites.has(roomId)) changed = true
      entry.favorite = favorites.get(roomId)
      if (wasEligible !== this.eligible(entry)) {
        entry.armed = this.eligible(entry) && entry.opened && entry.connected && !!entry.info
        entry.revision++
      }
      if (!entry.favorite && !entry.opened) this.entries.delete(roomId)
    }
    for (const [roomId, favorite] of favorites) {
      let entry = this.entries.get(roomId)
      if (!entry) {
        entry = { opened: false, connected: false, revision: 0, armed: false }
        this.entries.set(roomId, entry); changed = true
      }
      if (!entry.favorite) changed = true
      entry.favorite = favorite
    }
    if (changed) this.schedule(true)
    return this.snapshots()
  }

  open(info: RoomInfo): void {
    let entry = this.entries.get(info.roomId)
    if (entry?.opened) return
    if (!entry) {
      entry = { opened: true, connected: false, revision: 0, armed: false }
      this.entries.set(info.roomId, entry)
    }
    entry.opened = true
    this.accept(entry, info)
    this.schedule()
  }

  close(roomId: number): void {
    const entry = this.entries.get(roomId)
    if (!entry) return
    entry.opened = false; entry.connected = false
    entry.revision++
    if (!entry.favorite) this.entries.delete(roomId)
    else if (!this.eligible(entry)) entry.armed = false
    this.schedule()
  }

  status(status: RoomStatus): void {
    const entry = this.entries.get(status.roomId)
    if (!entry?.opened) return
    const connected = status.state === 'connected'
    if (entry.connected !== connected) { entry.connected = connected; this.schedule() }
    if (!entry.info || (status.title === undefined && status.liveStatus === undefined)) return
    this.accept(entry, { ...entry.info, ...(status.title !== undefined ? { title: status.title, titleUnavailable: false } : {}),
      ...(status.liveStatus !== undefined ? { liveStatus: status.liveStatus } : {}) })
  }

  snapshots(): LiveRoomSnapshot[] { return [...this.entries.values()].flatMap(e => e.info ? [{ ...e.info }] : []) }

  /** Explicit fresh reads share the push baseline; an in-flight read cannot roll metadata backwards. */
  async refresh(roomId: number, load: () => Promise<RoomInfo>, source?: 'resume'): Promise<RoomInfo> {
    const entry = this.entries.get(roomId), revision = entry?.revision
    const info = await load()
    if (this.disposed || info.roomId !== roomId) return info
    const latest = this.entries.get(roomId)
    if (entry && latest === entry && entry.revision === revision) this.accept(entry, info, source)
    return { ...info, title: latest?.info?.title ?? info.title, titleUnavailable: latest?.info ? latest.info.titleUnavailable : info.titleUnavailable, liveStatus: latest?.info?.liveStatus ?? info.liveStatus }
  }

  private accept(entry: WatchedRoom, info: Pick<RoomInfo, 'roomId' | 'anchorName' | 'title' | 'titleUnavailable' | 'liveStatus' | 'anchorFace'>, source?: 'resume'): void {
    if (![0, 1, 2].includes(info.liveStatus)) return
    const previous = entry.info
    const next: LiveRoomSnapshot = { roomId: info.roomId, anchorName: info.anchorName || previous?.anchorName || '',
      title: info.titleUnavailable ? previous?.title ?? '' : info.title,
      ...(info.titleUnavailable && (!previous || previous.titleUnavailable) ? { titleUnavailable: true } : {}), anchorFace: info.anchorFace || previous?.anchorFace,
      liveStatus: info.liveStatus, updatedAt: this.now() }
    const eligible = this.eligible(entry)
    const started = source !== 'resume' && eligible && entry.armed && previous && previous.liveStatus !== 1 && next.liveStatus === 1
    entry.info = next; entry.revision++; entry.armed = eligible
    // Heartbeats never reach here. Unchanged polling results do not rerender the application.
    if (!previous || ['title', 'titleUnavailable', 'liveStatus', 'anchorName', 'anchorFace'].some(key => previous[key as keyof LiveRoomSnapshot] !== next[key as keyof LiveRoomSnapshot])) {
      this.deps.publish([next], source)
    }
    if (started && (entry.notifiedAt === undefined || this.now() - entry.notifiedAt >= REMINDER_COOLDOWN_MS)) {
      entry.notifiedAt = this.now()
      this.deps.notify({ ...next, name: entry.favorite?.name || next.anchorName || `直播间 ${info.roomId}` })
    }
  }

  private targets(): number[] {
    return [...this.entries].filter(([, e]) => this.eligible(e) && (!e.opened || !e.connected)).map(([id]) => id)
  }

  /**
   * One round: no overlapping rounds, and a failure leaves the last known state as it was.
   * With `loadMany`, the states come twenty rooms to a request. A single lookup is then only made for a room the batch
   * did not return, or once for a room whose avatar is not known yet (the batch has none), and for any one room at most
   * every ten minutes: a hundred favourites cost five requests a round instead of a hundred signed ones.
   */
  poll(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.pending) return this.pending
    clearTimeout(this.timer)
    this.timer = undefined
    this.pending = this.round(this.targets()).catch(() => {}).finally(() => { this.pending = undefined; this.schedule() })
    return this.pending
  }

  private async round(ids: number[]): Promise<void> {
    // Refused for asking too often: every further request in the next minutes would only prolong it.
    if (this.now() < this.pausedUntil) return
    let single = ids
    const { loadMany } = this.deps
    if (loadMany) {
      single = []
      for (let start = 0; start < ids.length && !this.disposed; start += LIVE_BATCH) {
        const chunk = ids.slice(start, start + LIVE_BATCH).flatMap(roomId => {
          const entry = this.entries.get(roomId)
          return entry && this.eligible(entry) ? [{ roomId, entry, revision: entry.revision }] : []
        })
        if (!chunk.length) continue
        let found: Map<number, RoomBase>
        try { found = await loadMany(chunk.map(item => item.roomId)) } catch (error) {
          if (this.refused(error)) return
          continue
        }
        for (const { roomId, entry, revision } of chunk) {
          const info = found.get(roomId)
          // A pushed status, removal/re-add, or scope change must not be undone by an older HTTP request.
          if (info && !this.disposed && this.entries.get(roomId) === entry && entry.revision === revision && this.eligible(entry)) this.accept(entry, info)
          if ((!info || !entry.info?.anchorFace) && (entry.detailAt === undefined || this.now() - entry.detailAt >= DETAIL_RETRY_MS)) single.push(roomId)
        }
      }
    }
    let index = 0
    await Promise.all(Array.from({ length: Math.min(3, single.length) }, async () => {
      while (index < single.length && !this.disposed && this.now() >= this.pausedUntil) {
        const roomId = single[index++], entry = this.entries.get(roomId)
        if (!entry || !this.eligible(entry)) continue
        const revision = entry.revision
        entry.detailAt = this.now()
        try {
          const info = await this.deps.load(roomId)
          if (!this.disposed && this.entries.get(roomId) === entry && entry.revision === revision && this.eligible(entry) && info.roomId === roomId) this.accept(entry, info)
        } catch (error) { this.refused(error) /* Otherwise unknown, never an offline transition or a toast on every interval. */ }
      }
    }))
  }

  private refused(error: unknown): boolean {
    if (!(error instanceof BiliApiError) || !RISK_CODES.has(error.code)) return false
    this.pausedUntil = this.now() + REFUSED_PAUSE_MS
    return true
  }
  private schedule(immediate = false): void {
    if (this.disposed || this.deps.autoPoll === false || this.pending || !this.targets().length) {
      clearTimeout(this.timer); this.timer = undefined; return
    }
    // Socket reconnects must not continually postpone the favorites' next check.
    if (this.timer && !immediate) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = undefined; void this.poll() }, immediate ? 0 : this.settings.pollSeconds * 1000)
  }

  dispose(): void { this.disposed = true; clearTimeout(this.timer); this.entries.clear() }
}
