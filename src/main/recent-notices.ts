import type { DynamicItem } from '../shared/dynamics'
import { RECENT_NOTICE_LIMIT, type LiveStartedNotice, type RecentNotice } from '../shared/live'

/** One bounded list for the app run, including while the drawer is closed or the main page reloads. */
export class RecentNotices {
  private items: RecentNotice[] = []
  private sequence = 0

  started({ updatedAt, name, title, roomId }: LiveStartedNotice): void {
    this.ended(roomId)
    this.items.unshift({ type: 'live', key: ++this.sequence, at: updatedAt, name, title, roomId, status: 'live' })
    if (this.items.length > RECENT_NOTICE_LIMIT) this.items.pop()
  }

  /** A later broadcast in the same room must never revive a previous broadcast's reminder. */
  ended(roomId: number): void {
    const item = this.items.find(n => n.type === 'live' && n.roomId === roomId)
    if (item?.type === 'live') item.status = 'ended'
  }

  dynamics(items: readonly DynamicItem[], summary: boolean, at: number): void {
    const entries = items.slice(0, RECENT_NOTICE_LIMIT).map(({ id, name, kind, title, text, origin }): RecentNotice => {
      const line = (title || text || origin?.title || origin?.text || '').replace(/\s+/g, ' ').trim()
      return { type: 'dynamic', key: ++this.sequence, at, name, id, kind, summary,
        title: line.length > 160 ? Array.from(line).slice(0, 160).join('') + '…' : line }
    })
    this.items = entries.concat(this.items).slice(0, RECENT_NOTICE_LIMIT)
  }

  accountChanged(): void {
    this.items = this.items.filter(item => item.type === 'live')
  }

  list(sameAccount: boolean, monitored: (roomId: number) => boolean): RecentNotice[] {
    const result: RecentNotice[] = []
    for (const item of this.items) {
      if (item.type === 'dynamic') {
        if (sameAccount) result.push({ ...item })
      } else {
        result.push(item.status === 'live' && !monitored(item.roomId) ? { ...item, status: 'unknown' } : { ...item })
      }
    }
    return result
  }
}
