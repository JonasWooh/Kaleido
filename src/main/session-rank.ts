import type { SessionRank, SessionRankEntry } from '../shared/community'
import type { ChatEvent, LiveStatus, RoomStatus } from '../shared/types'

const SHOWN = 100

interface Room { startedAt: number; interrupted: boolean; liveStatus?: LiveStatus; totalGold: number; entries: Map<string, SessionRankEntry> }

/**
 * A rough local tally of paid gifts, Super Chats and 大航海 received by this connection. Bilibili's contribution list is
 * authoritative; this one exists because it shows money, but it misses anything from before the room was opened.
 */
export class SessionRankService {
  private rooms = new Map<number, Room>()
  constructor(private readonly now: () => number = Date.now) {}

  open(roomId: number, liveStatus?: LiveStatus): void {
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, { startedAt: this.now(), interrupted: false, liveStatus, totalGold: 0, entries: new Map() })
  }
  leave(roomId: number): void { this.rooms.delete(roomId) }

  status(status: RoomStatus): void {
    const room = this.rooms.get(status.roomId)
    if (!room) return
    if (status.state === 'reconnecting') room.interrupted = true
    if (status.liveStatus === undefined) return
    // A new broadcast starts a new tally; the old one stays visible after the stream ends until then.
    if (status.liveStatus === 1 && room.liveStatus !== undefined && room.liveStatus !== 1) {
      room.entries.clear(); room.totalGold = 0; room.startedAt = this.now(); room.interrupted = false
    }
    room.liveStatus = status.liveStatus
  }

  observe(event: ChatEvent): void {
    const room = this.rooms.get(event.roomId)
    if (!room) return
    if (event.kind === 'gift') this.add(room, event.uid, event.uname, 'giftGold', event.paidGold ?? 0)
    else if (event.kind === 'superchat') this.add(room, event.uid, event.uname, 'superChatGold', Math.round(event.price * 1000))
    else if (event.kind === 'guard') this.add(room, event.uid, event.uname, 'guardGold', event.price)
  }

  state(roomId: number): SessionRank {
    const room = this.rooms.get(roomId)
    if (!room) return { roomId, startedAt: this.now(), interrupted: false, totalGold: 0, entries: [] }
    const all = [...room.entries.values()]
    return { roomId, startedAt: room.startedAt, interrupted: room.interrupted, totalGold: room.totalGold,
      entries: all.sort((a, b) => b.paidGold - a.paidGold).slice(0, SHOWN) }
  }

  private add(room: Room, uid: number, name: string, field: 'giftGold' | 'superChatGold' | 'guardGold', gold: number): void {
    if (!(gold > 0)) return
    room.totalGold += gold
    // Anonymous connections often lack the sender's uid, and hidden viewers have none.
    const key = uid > 0 ? `u${uid}` : `n${name}`
    let entry = room.entries.get(key)
    if (!entry) {
      entry = { key, uid: uid > 0 ? uid : 0, name: name || '匿名观众', paidGold: 0, giftGold: 0, superChatGold: 0, guardGold: 0 }
      room.entries.set(key, entry)
    }
    if (name) entry.name = name
    entry[field] += gold
    entry.paidGold += gold
  }
}
