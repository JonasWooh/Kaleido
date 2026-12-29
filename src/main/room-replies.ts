import type { DanmakuReply, RoomEventBatch, RoomInfo } from '@shared/types'

interface Targets {
  byId: Map<string, number>
  order: string[]
  next: number
}

/** Just the public id→uid pairs offered by B 站 during this opening. No text, names or history reads. */
export class RoomReplies {
  private readonly rooms = new Map<number, Targets>()

  observe({ roomId, events }: RoomEventBatch, limit: number): void {
    let targets = this.rooms.get(roomId)
    for (const event of events) {
      if (event.kind !== 'danmaku' || !event.canReply || event.roomId !== roomId) continue
      if (!targets) this.rooms.set(roomId, targets = { byId: new Map(), order: [], next: 0 })
      const { byId, order } = targets
      if (byId.has(event.id)) continue
      if (order.length === limit) {
        byId.delete(order[targets.next])
        order[targets.next] = event.id
        targets.next = (targets.next + 1) % limit
      } else order.push(event.id)
      byId.set(event.id, event.uid)
    }
  }

  resize(roomId: number, limit: number): void {
    const targets = this.rooms.get(roomId)
    if (!targets) return
    // Map iteration is insertion ordered. Rebuild the ring only on a user change of limit or wall membership.
    const ids = Array.from(targets.byId.keys())
    for (let i = 0; i < ids.length - limit; i++) targets.byId.delete(ids[i])
    targets.order = ids.slice(-limit)
    targets.next = 0
  }

  close(roomId: number): void { this.rooms.delete(roomId) }

  check(room: RoomInfo | undefined, reply: DanmakuReply): void {
    if (!room?.danmakuReply || !room.anchorUid || room.anchorUid === reply.uid || room.roomId !== reply.roomId ||
      this.rooms.get(room.roomId)?.byId.get(reply.id) !== reply.uid) throw new Error('原弹幕已过期或不可回复，请重新选择')
  }
}
