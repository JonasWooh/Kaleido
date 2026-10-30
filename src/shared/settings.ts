import type { AppSettings } from './types'
import { DEFAULT_LIVE_REMINDERS } from './live'
export const DEFAULT_SETTINGS: AppSettings = { saveDanmaku: true, saveIntervalSeconds: 30, liveReminders: { ...DEFAULT_LIVE_REMINDERS } }
export const MIN_SAVE_INTERVAL_SECONDS = 5
export const MAX_SAVE_INTERVAL_SECONDS = 300
