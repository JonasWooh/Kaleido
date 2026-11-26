import type { AppSettings } from './types'
import { DEFAULT_LIVE_REMINDERS } from './live'
import { DEFAULT_DYNAMIC_REMINDERS, copyDynamicReminders } from './dynamics'
import { DEFAULT_LIVE_MESSAGE_LIMIT } from './messageMemory'
export const DEFAULT_SETTINGS: AppSettings = { saveDanmaku: false, saveIntervalSeconds: 30, liveReminders: { ...DEFAULT_LIVE_REMINDERS },
  dynamicReminders: copyDynamicReminders(DEFAULT_DYNAMIC_REMINDERS), liveMessageLimit: DEFAULT_LIVE_MESSAGE_LIMIT }
export const MIN_SAVE_INTERVAL_SECONDS = 5
export const MAX_SAVE_INTERVAL_SECONDS = 300
