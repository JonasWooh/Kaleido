import { displayFilter, highlightMatcher } from '../../shared/display'
import type { DisplayPreferences } from '@shared/community'
import type { ChatEvent, RoomEventBatch } from '@shared/types'

/** One room says so at most this often, however many highlighted messages it gets. */
export const ALERT_COOLDOWN_MS = 30_000
/** Older messages than this are not news: a room replays its recent 醒目留言 when it is opened or reconnects. */
export const ALERT_FRESH_MS = 60_000

export type Alerting = Extract<ChatEvent, { kind: 'danmaku' | 'superchat' }>

/**
 * 高亮提醒: picks, from the batches as they arrive, the messages worth a notice when their room is not being looked
 * at. A message counts when the highlight rules match it (a keyword, a marked user, the account's own name), no block
 * rule hides it, it is new, and it is not the user's own. Each room is then quiet for half a minute.
 *
 * With a collector, each matching line is indexed even when the column is visible, notices are off or the room
 * is quiet. The toast still consults the layout at most once per eligible batch.
 */
export function createHighlightAlerter(preferences: DisplayPreferences, self: { uid: number; name: string }, now: () => number = Date.now,
  quietUntil = new Map<number, number>(), collect?: (event: Alerting, reasons: number) => void) {
  const matcher = highlightMatcher(preferences, self.name, self.uid), filter = displayFilter(preferences)
  const idle = !matcher.words.length && !preferences.highlightUsers.length && !(preferences.highlightMentions && self.uid)
  return (batch: RoomEventBatch, watched: (roomId: number) => boolean): Alerting | undefined => {
    if (idle) return undefined
    const at = now()
    let mayAlert = preferences.highlightAlerts && (quietUntil.get(batch.roomId) ?? 0) <= at
    if (!mayAlert && !collect) return undefined
    let notice: Alerting | undefined
    for (const event of batch.events) {
      if (event.kind !== 'danmaku' && event.kind !== 'superchat') continue
      if (event.kind === 'danmaku' && event.recent) continue
      if (self.uid && event.uid === self.uid) continue
      const reasons = matcher.reasons(event)
      if (!reasons || !filter.event(event)) continue
      collect?.(event, reasons)
      if (!mayAlert || !(at - event.ts < ALERT_FRESH_MS)) continue
      mayAlert = false
      if (!watched(batch.roomId)) {
        quietUntil.set(batch.roomId, at + ALERT_COOLDOWN_MS)
        notice = event
      }
      if (!collect) break
    }
    return notice
  }
}

/** The room's column is in view in a window that has the focus: its highlighted row is notice enough. */
export function columnWatched(roomId: number): boolean {
  if (!document.hasFocus()) return false
  const slot = document.querySelector<HTMLElement>(`.room-slot[data-room-id="${roomId}"] .event-list`)
  if (!slot?.checkVisibility()) return false
  const box = slot.getBoundingClientRect()
  return box.width > 0 && box.height > 0 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
}
