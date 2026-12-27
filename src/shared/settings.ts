import type { AppSettings } from './types'
import { DEFAULT_LIVE_REMINDERS } from './live'
import { DEFAULT_DYNAMIC_REMINDERS, copyDynamicReminders } from './dynamics'
import { DEFAULT_LIVE_MESSAGE_LIMIT } from './messageMemory'
export const DEFAULT_SETTINGS: AppSettings = { saveDanmaku: false, checkUpdates: true, blockLotteryDanmaku: true, saveIntervalSeconds: 30, liveReminders: { ...DEFAULT_LIVE_REMINDERS },
  dynamicReminders: copyDynamicReminders(DEFAULT_DYNAMIC_REMINDERS), liveMessageLimit: DEFAULT_LIVE_MESSAGE_LIMIT }
export const MIN_SAVE_INTERVAL_SECONDS = 5
export const MAX_SAVE_INTERVAL_SECONDS = 300
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60_000
export const PARTIAL_UPDATE_INTERVAL_MS = 15 * 60_000
/** Both the on-disk cache and the running window use the same deadline, including after an offline start. */
export const updateCheckInterval = (answer: { partial?: boolean; attemptedAt?: number }): number =>
  answer.partial || answer.attemptedAt !== undefined ? PARTIAL_UPDATE_INTERVAL_MS : UPDATE_CHECK_INTERVAL_MS
/** Choices offered for how long saved messages are kept; 0 keeps everything. Any whole number of days up to the maximum is valid. */
export const HISTORY_KEEP_DAYS = [0, 30, 90, 180, 365] as const
export const MAX_HISTORY_KEEP_DAYS = 3650
export const validHistoryKeepDays = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_HISTORY_KEEP_DAYS
/** Rooms remembered with their own record choice. */
export const MAX_RECORD_ROOMS = 500

/** Whether a room's messages are saved: its own choice, otherwise the all-rooms switch. */
/** What the archive keeps: a room open only in the monitor wall has no header switch, so nothing of it is saved. */
export const archivesRoom = (settings: Pick<AppSettings, 'saveDanmaku' | 'recordRooms'>, roomId: number, wallOnly: ReadonlySet<number>): boolean =>
  !wallOnly.has(roomId) && recordsRoom(settings, roomId)
export const recordsRoom =(settings: Pick<AppSettings, 'saveDanmaku' | 'recordRooms'> | undefined, roomId: number): boolean =>
  !!settings && (settings.recordRooms?.[roomId] ?? settings.saveDanmaku)

const ROOM_KEY = /^[1-9]\d{0,15}$/
export function validRecordRooms(value: unknown): value is Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length <= MAX_RECORD_ROOMS && entries.every(([key, on]) => ROOM_KEY.test(key) && Number.isSafeInteger(Number(key)) && typeof on === 'boolean')
}

/** Rooms with a keep-for limit of their own: days, 0 keeps that room's records for good. */
export function validHistoryKeepRooms(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length <= MAX_RECORD_ROOMS && entries.every(([key, days]) => ROOM_KEY.test(key) && Number.isSafeInteger(Number(key)) && validHistoryKeepDays(days))
}
/** How long a room's records are kept: its own limit, otherwise the one for every room. 0 keeps everything. */
export const keepDaysFor = (settings: Pick<AppSettings, 'historyKeepDays' | 'historyKeepRooms'>, roomId: number): number =>
  settings.historyKeepRooms?.[roomId] ?? settings.historyKeepDays ?? 0
/** One room's limit; `undefined` goes back to the limit for every room. */
export function withRoomKeepDays(settings: Pick<AppSettings, 'historyKeepRooms'>, roomId: number, days: number | undefined): Record<string, number> {
  const next = { ...settings.historyKeepRooms }
  if (days === undefined) delete next[roomId]
  else next[roomId] = days
  return next
}
/** Whether changing a room's limit from `before` to `after` days removes records it has now (0 keeps everything). */
export const keepChangeRemoves = (before: number, after: number): boolean => after > 0 && (before === 0 || after < before)

/**
 * One room's choice. A choice equal to the all-rooms switch is dropped, so the map only holds the exceptions and
 * flipping the switch later applies to every room again.
 */
export function withRoomRecording(settings: Pick<AppSettings, 'saveDanmaku' | 'recordRooms'>, roomId: number, on: boolean): Record<string, boolean> {
  const next = { ...settings.recordRooms }
  if (on === settings.saveDanmaku) delete next[roomId]
  else next[roomId] = on
  return next
}
