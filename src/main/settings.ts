import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import type { AppSettings } from '@shared/types'
import { DEFAULT_SETTINGS, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '../shared/settings'
import { normalizeLiveReminders, validLiveReminders } from '../shared/live'
import { copyDynamicReminders, normalizeDynamicReminders, validDynamicReminders } from '../shared/dynamics'
import { validLiveMessageLimit } from '../shared/messageMemory'
import { validPlaybackLimit, validPlaybackMode } from '../shared/player'

const DEFAULTS = DEFAULT_SETTINGS
const KEYS = ['saveDanmaku', 'saveIntervalSeconds', 'liveReminders', 'dynamicReminders', 'liveMessageLimit', 'playbackMode', 'playbackLimit']
/** Nested objects are copied too: callers and IPC input must never share them with the stored state. */
const copy = (settings: AppSettings): AppSettings =>
  ({ ...settings, liveReminders: { ...settings.liveReminders }, dynamicReminders: copyDynamicReminders(settings.dynamicReminders) })

export class SettingsStore {
  private current: AppSettings = copy(DEFAULTS)
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8')) as Partial<AppSettings>
      if (typeof stored.saveDanmaku === 'boolean') this.current.saveDanmaku = stored.saveDanmaku
      if (this.validInterval(stored.saveIntervalSeconds)) this.current.saveIntervalSeconds = stored.saveIntervalSeconds!
      if (validLiveMessageLimit(stored.liveMessageLimit)) this.current.liveMessageLimit = stored.liveMessageLimit
      if (validPlaybackMode(stored.playbackMode)) this.current.playbackMode = stored.playbackMode
      if (validPlaybackLimit(stored.playbackLimit)) this.current.playbackLimit = stored.playbackLimit
      this.current.liveReminders = normalizeLiveReminders(stored.liveReminders)
      this.current.dynamicReminders = normalizeDynamicReminders(stored.dynamicReminders)
    } catch {
      // Missing or unreadable: keep defaults.
    }
  }

  get(): AppSettings {
    return copy(this.current)
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    if (!patch || typeof patch !== 'object' ||
      (patch.saveDanmaku !== undefined && typeof patch.saveDanmaku !== 'boolean') ||
      (patch.saveIntervalSeconds !== undefined && !this.validInterval(patch.saveIntervalSeconds)) ||
      (patch.liveReminders !== undefined && !validLiveReminders(patch.liveReminders)) ||
      (patch.dynamicReminders !== undefined && !validDynamicReminders(patch.dynamicReminders)) ||
      (patch.liveMessageLimit !== undefined && !validLiveMessageLimit(patch.liveMessageLimit)) ||
      (patch.playbackMode !== undefined && !validPlaybackMode(patch.playbackMode)) ||
      (patch.playbackLimit !== undefined && !validPlaybackLimit(patch.playbackLimit)) ||
      Object.keys(patch).some((key) => !KEYS.includes(key))) throw new Error('无效的设置（保存间隔 5–300 秒，开播检查间隔 30–300 秒，动态检查间隔 60–600 秒，实时缓存每房间 100–50000 条，均须为整数）')
    // Copy IPC input before it waits in the write queue.
    patch = { ...patch, ...(patch.liveReminders ? { liveReminders: { ...patch.liveReminders } } : {}),
      ...(patch.dynamicReminders ? { dynamicReminders: copyDynamicReminders(patch.dynamicReminders) } : {}) }
    let next: AppSettings
    const write = this.writeQueue
      .catch(() => {})
      .then(async () => {
        next = { ...this.current, ...patch }
        await atomicWrite(this.file, JSON.stringify(next, null, 2))
        this.current = next
      })
    this.writeQueue = write
    await write
    return copy(next!)
  }

  private validInterval(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= MIN_SAVE_INTERVAL_SECONDS && value <= MAX_SAVE_INTERVAL_SECONDS
  }
}
