import type { ChatEvent } from '@shared/types'
import { LIVE_RENDER_LIMIT, MAX_RENDERED_HISTORY_EVENTS, MAX_HISTORY_WINDOW_IDS } from '../../shared/messageMemory'
export const MAX_READING_EVENTS = MAX_RENDERED_HISTORY_EVENTS
/**
 * `lastOrdinal`: the place in the room's stream of the window's newest live message (see useRoomTimeline), kept from
 * when reading began; pages only add older messages above it.
 */
export interface ReadingWindow { events: ChatEvent[]; historicalCount: number; lastOrdinal?: number }
/** Paging shifts a bounded window toward older records. Newer records remain available on disk. */
export function prependHistory(current: ReadingWindow, incoming: ChatEvent[]): ReadingWindow {
  const ids = new Set(current.events.map((e) => e.id))
  const older = incoming.filter((e) => !ids.has(e.id))
  const all = [...older, ...current.events], dropped = Math.max(0, all.length - MAX_READING_EVENTS)
  return { ...current, events: all.slice(0, MAX_READING_EVENTS),
    historicalCount: Math.min(MAX_READING_EVENTS, older.length + current.historicalCount),
    // The newest messages leave the bounded window first.
    ...(current.lastOrdinal === undefined ? {} : { lastOrdinal: current.lastOrdinal - dropped }) }
}

/**
 * Reading on from saved records (a window opened on a search hit): newer records go below, and the bounded window
 * drops its oldest rows instead. The rows that stay keep their places, so their chunks are not rebuilt.
 */
export function appendHistory(current: ReadingWindow, incoming: ChatEvent[]): ReadingWindow {
  const ids = new Set(current.events.map((e) => e.id))
  const newer = incoming.filter((e) => !ids.has(e.id))
  const all = [...current.events, ...newer], events = all.slice(Math.max(0, all.length - MAX_READING_EVENTS))
  return { events, historicalCount: events.length, ...(current.lastOrdinal === undefined ? {} : { lastOrdinal: current.lastOrdinal + newer.length }) }
}

export const liveWindow = (events: ChatEvent[]): ChatEvent[] => events.length > LIVE_RENDER_LIMIT ? events.slice(-LIVE_RENDER_LIMIT) : events
/** Earlier buffered messages precede disk paging, even if recording is disabled. */
export function bufferedPage(current: ReadingWindow, buffer: ChatEvent[], size = 100): ChatEvent[] {
  if (!current.events.length || current.historicalCount) return []
  const index = buffer.findIndex(event => event.id === current.events[0].id)
  return index > 0 ? buffer.slice(Math.max(0, index - size), index) : []
}
export function prependBuffered(current: ReadingWindow, incoming: ChatEvent[]): ReadingWindow {
  const next = prependHistory(current, incoming)
  return { ...next, historicalCount: Math.min(current.historicalCount, next.events.length) }
}
/** One first-page lookup only: preserve every possible stored anchor in a bounded cache, including save-off gaps. */
export function historyWindowIds(snapshot: ReadingWindow, buffer: ChatEvent[]): string[] {
  const ids = new Set<string>()
  for (const event of snapshot.events) ids.add(event.id)
  for (const event of buffer) ids.add(event.id)
  return [...ids].slice(0, MAX_HISTORY_WINDOW_IDS)
}
