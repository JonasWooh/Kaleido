import type { ChatEvent } from './types'

/** A wall-only room retains just enough to populate a new column. */
export const WALL_ONLY_MESSAGE_LIMIT = 200
export const DEFAULT_LIVE_MESSAGE_LIMIT = 5000
export const MIN_LIVE_MESSAGE_LIMIT = 100
export const MAX_LIVE_MESSAGE_LIMIT = 50_000
/**
 * Rows a column mounts while it follows the latest message; scrolling up pages earlier ones in from memory, 100 at a
 * time. Every frame does work for each mounted row, not just the dozen on screen: 200 instead of 500 roughly doubled
 * the frame rate with many busy columns (docs/ui-frame-rate-2026-11-27.md).
 */
export const LIVE_RENDER_LIMIT = 200
export const MAX_RENDERED_HISTORY_EVENTS = 2000
export const MAX_HISTORY_WINDOW_IDS = MAX_LIVE_MESSAGE_LIMIT + MAX_RENDERED_HISTORY_EVENTS
export const validLiveMessageLimit = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= MIN_LIVE_MESSAGE_LIMIT && value <= MAX_LIVE_MESSAGE_LIMIT
export const liveMessageLimit = (value: unknown): number => validLiveMessageLimit(value) ? value : DEFAULT_LIVE_MESSAGE_LIMIT

export interface MessageMemorySample { roomCount: number; currentMessages: number; sampleCount: number; averageUtf16Bytes: number }
/** A bounded, content-free summary. No raw messages are copied out or persisted. */
export function sampleMessageMemory(buffers: readonly (readonly ChatEvent[])[]): MessageMemorySample {
  const quota = Math.max(1, Math.floor(256 / Math.max(1, buffers.length)))
  let count = 0, bytes = 0, currentMessages = 0
  for (const events of buffers) {
    currentMessages += events.length
    const take = Math.min(quota, events.length, 256 - count)
    for (let i = 0; i < take; i++) {
      const at = Math.min(events.length - 1, Math.floor((i + 0.5) * events.length / take))
      try { bytes += JSON.stringify(events[at]).length * 2; count++ } catch { /* unusable samples fall back to the generic model */ }
    }
  }
  return { roomCount: buffers.length, currentMessages, sampleCount: count, averageUtf16Bytes: count ? bytes / count : 1024 }
}
/** Heuristic heap model, deliberately a range: JS objects/strings and array references, NOT total process RSS. */
export function estimateMessageMemory(limit: number, sample: MessageMemorySample) {
  const average = Number.isFinite(sample.averageUtf16Bytes) && sample.averageUtf16Bytes > 0 ? sample.averageUtf16Bytes : 1024
  const perMessageLow = Math.max(1024, average * 1.5 + 384) + 16
  const perMessageHigh = Math.max(2048, average * 3 + 1024) + 32
  const count = liveMessageLimit(limit)
  return { perRoomLow: Math.ceil(count * perMessageLow), perRoomHigh: Math.ceil(count * perMessageHigh),
    allRoomsLow: Math.ceil(count * perMessageLow * sample.roomCount), allRoomsHigh: Math.ceil(count * perMessageHigh * sample.roomCount) }
}
export const memoryRange = (low: number, high: number): string => `${(low / 1048576).toFixed(1)}–${(high / 1048576).toFixed(1)} MiB`
