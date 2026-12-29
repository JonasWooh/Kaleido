import type { ChatEvent } from '@shared/types'
import type { Alerting } from './highlightAlerts'
import type { RoomView } from './useRooms'
import { deletedSuperChatIds } from './superChats'

type Room = Pick<RoomView, 'events' | 'received' | 'superChats'>
type Allows = (event: ChatEvent) => boolean
export interface ImportantHit {
  key: number
  roomId: number
  name: string
  at: number
  reasons: number
  /** Position in one opening of the room, independent of how many earlier rows the cache has dropped. */
  ordinal?: number
}
const RECENT_MARKS = 300

/**
 * A line belongs to the bounded room cache. An index entry never holds the line, its author or its text alive.
 * A few recent marks survive eviction so a late click can say what happened. Unexpired matches have no such cap.
 */
export class ImportantMessages {
  private marks = new WeakMap<ChatEvent, ImportantHit>()
  private recent = new Map<number, ImportantHit>()
  private listeners = new Set<() => void>()
  private serial = 0

  subscribe = (notify: () => void): (() => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  get newest(): number { return this.serial }
  remember(event: Alerting, reasons: number, name: string): void {
    const hit = { key: ++this.serial, roomId: event.roomId, at: event.ts, name, reasons }
    this.marks.set(event, hit)
    this.recent.set(hit.key, hit)
    this.recent.delete(hit.key - RECENT_MARKS)
    this.listeners.forEach(notify => notify())
  }

  /** Only on opening or explicitly refreshing. A burst never moves the row under the pointer. */
  list(rooms: Iterable<Room>, allows: Allows): ImportantHit[] {
    if (!this.serial) return []
    const expired = new Map(this.recent)
    const hits: ImportantHit[] = []
    for (const room of rooms) {
      const deleted = deletedSuperChatIds(room.superChats)
      const start = room.received - room.events.length
      for (let i = 0; i < room.events.length; i++) {
        const event = room.events[i]
        const mark = this.marks.get(event)
        if (!mark) continue
        expired.delete(mark.key)
        if (allows(event) && !(event.kind === 'superchat' && deleted.has(event.id))) hits.push({ ...mark, ordinal: start + i })
      }
    }
    return hits.concat([...expired.values()]).sort((a, b) => b.key - a.key)
  }

  /** Ordinals start over when a room reopens. Check object identity as well, even if the server reused the id. */
  line(room: Room | undefined, hit: ImportantHit): Alerting | undefined {
    if (!room || hit.ordinal === undefined) return
    const event = room.events[hit.ordinal - room.received + room.events.length]
    if (!event || (event.kind !== 'danmaku' && event.kind !== 'superchat') || this.marks.get(event)?.key !== hit.key) return
    if (event.kind === 'superchat' && room.superChats.some(sc => sc.deleted && sc.event.id === event.id)) return
    return event
  }
}

/** The same two visible lines on either side as 查找弹幕, before merging repeated messages. */
export function nearbyMessages(room: Room, hit: ImportantHit, allows: Allows): Alerting[] {
  if (hit.ordinal === undefined) return []
  const at = hit.ordinal - room.received + room.events.length
  const deleted = deletedSuperChatIds(room.superChats)
  const take = (step: number) => {
    const lines: Alerting[] = []
    for (let i = at + step; i >= 0 && i < room.events.length && lines.length < 2; i += step) {
      const e = room.events[i]
      if ((e.kind === 'danmaku' || (e.kind === 'superchat' && !deleted.has(e.id))) && allows(e)) lines.push(e)
    }
    return lines
  }
  const line = room.events[at]
  if (!(line?.kind === 'danmaku' || (line?.kind === 'superchat' && !deleted.has(line.id))) || !allows(line)) return []
  return [...take(-1).reverse(), line, ...take(1)]
}
