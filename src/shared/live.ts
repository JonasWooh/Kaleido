import type { LiveStatus } from './types'

export const LIVE_REMINDER_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type LiveReminderPosition = typeof LIVE_REMINDER_POSITIONS[number]
export const validLiveReminderPosition = (value: unknown): value is LiveReminderPosition =>
  LIVE_REMINDER_POSITIONS.includes(value as LiveReminderPosition)

export interface LiveReminderSettings {
  enabled: boolean
  favorites: boolean
  opened: boolean
  system: boolean
  pollSeconds: number
  position: LiveReminderPosition
}

export const DEFAULT_LIVE_REMINDERS: LiveReminderSettings = {
  enabled: true, favorites: true, opened: true, system: false, pollSeconds: 60, position: 'top-left',
}
export const MIN_LIVE_POLL_SECONDS = 30
export const MAX_LIVE_POLL_SECONDS = 300

export function normalizeLiveReminders(value: unknown): LiveReminderSettings {
  const v = value && typeof value === 'object' ? value as Partial<LiveReminderSettings> : {}
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_LIVE_REMINDERS.enabled,
    favorites: typeof v.favorites === 'boolean' ? v.favorites : DEFAULT_LIVE_REMINDERS.favorites,
    opened: typeof v.opened === 'boolean' ? v.opened : DEFAULT_LIVE_REMINDERS.opened,
    system: typeof v.system === 'boolean' ? v.system : DEFAULT_LIVE_REMINDERS.system,
    position: validLiveReminderPosition(v.position) ? v.position : DEFAULT_LIVE_REMINDERS.position,
    pollSeconds: Number.isInteger(v.pollSeconds) && v.pollSeconds! >= MIN_LIVE_POLL_SECONDS && v.pollSeconds! <= MAX_LIVE_POLL_SECONDS
      ? v.pollSeconds! : DEFAULT_LIVE_REMINDERS.pollSeconds,
  }
}

export function validLiveReminders(value: unknown): value is LiveReminderSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as LiveReminderSettings
  return ['enabled', 'favorites', 'opened', 'system'].every(key => typeof v[key as keyof LiveReminderSettings] === 'boolean') &&
    Number.isInteger(v.pollSeconds) && v.pollSeconds >= MIN_LIVE_POLL_SECONDS && v.pollSeconds <= MAX_LIVE_POLL_SECONDS &&
    validLiveReminderPosition(v.position) &&
    Object.keys(v).every(key => key in DEFAULT_LIVE_REMINDERS)
}

export interface LiveRoomSnapshot {
  roomId: number
  anchorName: string
  title: string
  titleUnavailable?: boolean
  liveStatus: LiveStatus
  anchorFace?: string
  updatedAt: number
}
export interface LiveStartedNotice extends LiveRoomSnapshot { name: string }

/** Session-only summaries, in delivery order. The original cards stay in the dynamics cache. */
export const RECENT_NOTICE_LIMIT = 300
export type RecentNotice = { key: number; at: number; name: string; title: string } & (
  | { type: 'live'; roomId: number; status: 'live' | 'ended' | 'unknown' }
  | { type: 'dynamic'; id: string; kind: import('./dynamics').DynamicKind; summary: boolean }
)
