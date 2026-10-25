import type { ChatEvent } from '@shared/types'
export const MAX_READING_EVENTS = 2000
export interface ReadingWindow { events: ChatEvent[]; historicalCount: number }
/** Paging shifts a bounded window toward older records. Newer records remain available on disk. */
export function prependHistory(current: ReadingWindow, incoming: ChatEvent[]): ReadingWindow {
  const ids = new Set(current.events.map((e) => e.id))
  const older = incoming.filter((e) => !ids.has(e.id))
  return { events: [...older, ...current.events].slice(0, MAX_READING_EVENTS),
    historicalCount: Math.min(MAX_READING_EVENTS, older.length + current.historicalCount) }
}
