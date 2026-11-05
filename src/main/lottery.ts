import { lotteryKey, type LotteryState, type LotteryUpdate, type RoomLottery } from '../shared/lottery'
import { BiliApiError } from './bili/http'

/** A room with no lottery is read rarely: pushes announce new ones, this only covers rooms opened mid-lottery. */
const MIN_READ_INTERVAL_MS = 30_000
const VERIFICATION_PAUSE_MS = 5 * 60_000
const MAX_LOTTERIES = 4

interface Room {
  lotteries: Map<string, RoomLottery>; timer?: ReturnType<typeof setTimeout>; lastRead: number; generation: number
  refreshTimer?: ReturnType<typeof setTimeout>; reading?: number
}

/** What is running in each open room. Display only: nothing here joins a lottery. */
export class LotteryService {
  private rooms = new Map<number, Room>()
  private prefs = { icon: true, popup: false }
  private readPauseUntil = 0
  private sessionEpoch = 0
  constructor(private readonly deps: {
    read: (roomId: number) => Promise<RoomLottery[]>
    publish: (state: LotteryState) => void
    now?: () => number
  }) {}
  private now = (): number => this.deps.now?.() ?? Date.now()

  state(roomId: number): LotteryState {
    const room = this.rooms.get(roomId)
    return { roomId, lotteries: room ? [...room.lotteries.values()].sort((a, b) => a.endsAt - b.endsAt) : [], ...this.prefs }
  }
  setPreferences(icon: boolean, popup: boolean): void {
    if (icon === this.prefs.icon && popup === this.prefs.popup) return
    const enabling = icon && !this.prefs.icon
    this.prefs = { icon, popup }
    for (const [roomId, room] of this.rooms) {
      if (!icon) { clearTimeout(room.refreshTimer); room.refreshTimer = undefined; room.generation++ }
      else if (enabling) this.queueRead(roomId)
      this.publish(roomId)
    }
  }
  open(roomId: number): void {
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, { lotteries: new Map(), lastRead: Number.NEGATIVE_INFINITY, generation: 0 })
    void this.read(roomId)
  }
  /** After a reconnect, pushes may have been missed. */
  reconnected(roomId: number): void { if (this.rooms.has(roomId)) void this.read(roomId) }
  /** A new login may satisfy a challenge that affected the previous session. */
  sessionChanged(): void {
    this.sessionEpoch++; this.readPauseUntil = 0
    for (const [roomId, room] of this.rooms) {
      room.generation++; room.lastRead = Number.NEGATIVE_INFINITY
      clearTimeout(room.refreshTimer); room.refreshTimer = undefined
      void this.read(roomId)
    }
  }
  leave(roomId: number): void {
    const room = this.rooms.get(roomId)
    if (!room) return
    clearTimeout(room.timer); clearTimeout(room.refreshTimer); room.generation++
    this.rooms.delete(roomId)
  }
  dispose(): void { for (const roomId of [...this.rooms.keys()]) this.leave(roomId) }

  apply(roomId: number, update: LotteryUpdate): void {
    const room = this.rooms.get(roomId)
    if (!room) return
    if (update.op === 'reread') { room.generation++; this.queueRead(roomId); return }
    // A push is newer than any HTTP snapshot already in flight, including an end with no known entry yet.
    room.generation++
    if (update.op === 'start') {
      if (room.lotteries.size >= MAX_LOTTERIES && !room.lotteries.has(lotteryKey(update.lottery))) return
      room.lotteries.set(lotteryKey(update.lottery), update.lottery)
    } else {
      for (const [key, lottery] of room.lotteries) if (lottery.kind === update.kind && (update.id === undefined || lottery.id === update.id)) room.lotteries.delete(key)
    }
    this.changed(roomId, room)
  }

  /** Coalesce incomplete pushes into one refresh, respecting both the room interval and a verification pause. */
  private queueRead(roomId: number): void {
    const room = this.rooms.get(roomId)
    if (!room || !this.prefs.icon || room.refreshTimer) return
    const delay = Math.max(room.lastRead + MIN_READ_INTERVAL_MS, this.readPauseUntil) - this.now()
    if (delay <= 0) { void this.read(roomId); return }
    room.refreshTimer = setTimeout(() => {
      room.refreshTimer = undefined
      if (this.rooms.get(roomId) === room) this.queueRead(roomId)
    }, delay)
  }

  private async read(roomId: number): Promise<void> {
    const room = this.rooms.get(roomId)
    if (!room || !this.prefs.icon || room.reading !== undefined || this.now() < this.readPauseUntil || this.now() - room.lastRead < MIN_READ_INTERVAL_MS) return
    clearTimeout(room.refreshTimer); room.refreshTimer = undefined
    room.lastRead = this.now()
    const generation = ++room.generation
    const session = this.sessionEpoch
    room.reading = generation
    try {
      const found = await this.deps.read(roomId)
      if (this.rooms.get(roomId) !== room || generation !== room.generation || session !== this.sessionEpoch) return
      room.lotteries = new Map(found.slice(0, MAX_LOTTERIES).map(lottery => [lotteryKey(lottery), lottery]))
      this.changed(roomId, room)
    } catch (error) {
      if (this.rooms.get(roomId) !== room || session !== this.sessionEpoch || !this.prefs.icon) return
      if (error instanceof BiliApiError && error.code === -352) {
        const alreadyPaused = this.now() < this.readPauseUntil
        this.readPauseUntil = this.now() + VERIFICATION_PAUSE_MS
        if (!alreadyPaused) console.warn('[lottery] B 站要求验证（-352），抽奖补查询暂停 5 分钟，实时推送继续工作')
      } else console.warn(`[lottery ${roomId}] read failed`, error)
    } finally {
      if (room.reading === generation) room.reading = undefined
      if (session !== this.sessionEpoch && this.rooms.get(roomId) === room) void this.read(roomId)
    }
  }

  private changed(roomId: number, room: Room): void {
    this.sweep(room)
    clearTimeout(room.timer)
    const next = Math.min(...[...room.lotteries.values()].map(lottery => lottery.endsAt))
    if (Number.isFinite(next)) room.timer = setTimeout(() => { if (this.rooms.get(roomId) === room) this.changed(roomId, room) }, Math.max(0, next - this.now()) + 50)
    this.publish(roomId)
  }
  private sweep(room: Room): void {
    const now = this.now()
    for (const [key, lottery] of room.lotteries) if (lottery.endsAt <= now) room.lotteries.delete(key)
  }
  private publish(roomId: number): void { this.deps.publish(this.state(roomId)) }
}
