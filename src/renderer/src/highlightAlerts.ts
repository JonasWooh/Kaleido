import { displayFilter, highlightMatcher } from '../../shared/display'
import type { DisplayPreferences } from '@shared/community'
import type { ChatEvent, RoomEventBatch } from '@shared/types'

/** One room says so at most this often, however many highlighted messages it gets. */
export const ALERT_COOLDOWN_MS = 30_000
/** Older messages than this are not news: a room replays its recent 醒目留言 when it is opened or reconnects. */
export const ALERT_FRESH_MS = 60_000

type Alerting = Extract<ChatEvent, { kind: 'danmaku' | 'superchat' }>

/**
 * 高亮提醒: picks, from the batches as they arrive, the messages worth a notice when their room is not being looked
 * at. A message counts when the highlight rules match it (a keyword, a marked user, the account's own name), no block
 * rule hides it, it is new, and it is not the user's own. Each room is then quiet for half a minute.
 *
 * Only made while the switch is on, so with it off a batch costs nothing here. With it on, each danmaku or SC costs the
 * same substring tests its row already does when it is drawn.
 */
export function createHighlightAlerter(preferences: DisplayPreferences, self: { uid: number; name: string }, now: () => number = Date.now,
  /**
   * When each room may speak again. Kept by the caller across alerters, so a change of any display setting (which makes
   * a new alerter) does not let every room speak at once.
   */
  quietUntil = new Map<number, number>()) {
  const matcher = highlightMatcher(preferences, self.name), filter = displayFilter(preferences)
  const idle = !matcher.words.length && !preferences.highlightUsers.length
  return (batch: RoomEventBatch, watched: (roomId: number) => boolean): Alerting | undefined => {
    if (idle) return undefined
    const at = now()
    if ((quietUntil.get(batch.roomId) ?? 0) > at) return undefined
    for (const event of batch.events) {
      if (event.kind !== 'danmaku' && event.kind !== 'superchat') continue
      // Read from the server's recent list on joining: sent before anyone here was listening.
      if (event.kind === 'danmaku' && event.recent) continue
      if (self.uid && event.uid === self.uid) continue
      if (!(at - event.ts < ALERT_FRESH_MS) || !matcher.event(event) || !filter.event(event)) continue
      // Looked up last, and once: it reads the layout.
      if (watched(batch.roomId)) return undefined
      quietUntil.set(batch.roomId, at + ALERT_COOLDOWN_MS)
      return event
    }
    return undefined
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
