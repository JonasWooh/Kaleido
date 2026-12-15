import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import type { AppSettings, UpdateSource } from '@shared/types'
import { DEFAULT_SETTINGS, MAX_RECORD_ROOMS, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS, validHistoryKeepDays, validHistoryKeepRooms, validRecordRooms, withRoomKeepDays, withRoomRecording } from '../shared/settings'
import { normalizeLiveReminders, validLiveReminders } from '../shared/live'
import { copyDynamicReminders, normalizeDynamicReminders, validDynamicReminders } from '../shared/dynamics'
import { validLiveMessageLimit } from '../shared/messageMemory'
import { validPlaybackLimit, validPlaybackMode } from '../shared/player'

const DEFAULTS = DEFAULT_SETTINGS
const KEYS = ['saveDanmaku', 'blockLotteryDanmaku', 'recordRooms', 'saveIntervalSeconds', 'liveReminders', 'dynamicReminders', 'liveMessageLimit', 'playbackMode', 'playbackLimit', 'backgroundFullSpeed', 'historyKeepDays', 'historyKeepRooms', 'checkUpdates', 'updateSource']
const validUpdateSource = (value: unknown): value is UpdateSource => value === 'auto' || value === 'github' || value === 'cnb'
/** Nested objects are copied too: callers and IPC input must never share them with the stored state. */
const copy = ({ recordRooms, historyKeepRooms, ...settings }: AppSettings): AppSettings =>
  ({ ...settings, liveReminders: { ...settings.liveReminders }, dynamicReminders: copyDynamicReminders(settings.dynamicReminders),
    // Only the exceptions are stored, so an empty map is the same as none and stays out of the shape.
    ...(recordRooms && Object.keys(recordRooms).length ? { recordRooms: { ...recordRooms } } : {}),
    ...(historyKeepRooms && Object.keys(historyKeepRooms).length ? { historyKeepRooms: { ...historyKeepRooms } } : {}) })

export class SettingsStore {
  private current: AppSettings = copy(DEFAULTS)
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8')) as Partial<AppSettings>
      if (typeof stored.saveDanmaku === 'boolean') this.current.saveDanmaku = stored.saveDanmaku
      if (typeof stored.blockLotteryDanmaku === 'boolean') this.current.blockLotteryDanmaku = stored.blockLotteryDanmaku
      if (validRecordRooms(stored.recordRooms)) this.current.recordRooms = { ...stored.recordRooms }
      if (this.validInterval(stored.saveIntervalSeconds)) this.current.saveIntervalSeconds = stored.saveIntervalSeconds!
      if (validLiveMessageLimit(stored.liveMessageLimit)) this.current.liveMessageLimit = stored.liveMessageLimit
      if (validPlaybackMode(stored.playbackMode)) this.current.playbackMode = stored.playbackMode
      if (validPlaybackLimit(stored.playbackLimit)) this.current.playbackLimit = stored.playbackLimit
      if (typeof stored.backgroundFullSpeed === 'boolean') this.current.backgroundFullSpeed = stored.backgroundFullSpeed
      if (validHistoryKeepDays(stored.historyKeepDays)) this.current.historyKeepDays = stored.historyKeepDays
      if (validHistoryKeepRooms(stored.historyKeepRooms)) this.current.historyKeepRooms = { ...stored.historyKeepRooms }
      if (typeof stored.checkUpdates === 'boolean') this.current.checkUpdates = stored.checkUpdates
      if (validUpdateSource(stored.updateSource)) this.current.updateSource = stored.updateSource
      this.current.liveReminders = normalizeLiveReminders(stored.liveReminders)
      this.current.dynamicReminders = normalizeDynamicReminders(stored.dynamicReminders)
    } catch {
      // Missing or unreadable: keep defaults.
    }
  }

  get blockLotteryDanmaku(): boolean { return this.current.blockLotteryDanmaku }

  get(): AppSettings {
    return copy(this.current)
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    if (!patch || typeof patch !== 'object' ||
      (patch.saveDanmaku !== undefined && typeof patch.saveDanmaku !== 'boolean') ||
      (Object.hasOwn(patch, 'blockLotteryDanmaku') && typeof patch.blockLotteryDanmaku !== 'boolean') ||
      (patch.recordRooms !== undefined && !validRecordRooms(patch.recordRooms)) ||
      (patch.saveIntervalSeconds !== undefined && !this.validInterval(patch.saveIntervalSeconds)) ||
      (patch.liveReminders !== undefined && !validLiveReminders(patch.liveReminders)) ||
      (patch.dynamicReminders !== undefined && !validDynamicReminders(patch.dynamicReminders)) ||
      (patch.liveMessageLimit !== undefined && !validLiveMessageLimit(patch.liveMessageLimit)) ||
      (patch.playbackMode !== undefined && !validPlaybackMode(patch.playbackMode)) ||
      (patch.playbackLimit !== undefined && !validPlaybackLimit(patch.playbackLimit)) ||
      (patch.backgroundFullSpeed !== undefined && typeof patch.backgroundFullSpeed !== 'boolean') ||
      (patch.historyKeepDays !== undefined && !validHistoryKeepDays(patch.historyKeepDays)) ||
      (patch.historyKeepRooms !== undefined && !validHistoryKeepRooms(patch.historyKeepRooms)) ||
      (patch.checkUpdates !== undefined && typeof patch.checkUpdates !== 'boolean') ||
      (Object.hasOwn(patch, 'updateSource') && !validUpdateSource(patch.updateSource)) ||
      Object.keys(patch).some((key) => !KEYS.includes(key))) throw new Error('部分设置项数值超出范围，请检查后重试')
    // Copy IPC input before it waits in the write queue.
    patch = { ...patch, ...(patch.liveReminders ? { liveReminders: { ...patch.liveReminders } } : {}),
      ...(patch.dynamicReminders ? { dynamicReminders: copyDynamicReminders(patch.dynamicReminders) } : {}),
      ...(patch.recordRooms ? { recordRooms: { ...patch.recordRooms } } : {}),
      ...(patch.historyKeepRooms ? { historyKeepRooms: { ...patch.historyKeepRooms } } : {}) }
    let next: AppSettings
    const write = this.writeQueue
      .catch(() => {})
      .then(async () => {
        next = { ...this.current, ...patch }
        // Flipping the all-rooms switch applies to every room again: per-room exceptions go with it.
        if (patch.saveDanmaku !== undefined && patch.saveDanmaku !== this.current.saveDanmaku && patch.recordRooms === undefined) next.recordRooms = {}
        await atomicWrite(this.file, JSON.stringify(next, null, 2))
        this.current = next
      })
    this.writeQueue = write
    await write
    return copy(next!)
  }

  /** One room's record choice, merged in the write queue so quick toggles of several rooms never lose one. */
  async recordRoom(roomId: unknown, on: unknown): Promise<AppSettings> {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0 || typeof on !== 'boolean') throw new Error('无效的直播间')
    let next: AppSettings
    const write = this.writeQueue
      .catch(() => {})
      .then(async () => {
        const recordRooms = withRoomRecording(this.current, roomId, on)
        if (Object.keys(recordRooms).length > MAX_RECORD_ROOMS) throw new Error(`最多为 ${MAX_RECORD_ROOMS} 个直播间单独设置本地记录`)
        next = { ...this.current, recordRooms }
        await atomicWrite(this.file, JSON.stringify(next, null, 2))
        this.current = next
      })
    this.writeQueue = write
    await write
    return copy(next!)
  }

  /** One room's keep-for limit (`null`: the limit for every room again), merged in the write queue like `recordRoom`. */
  async keepRoom(roomId: unknown, days: unknown): Promise<AppSettings> {
    if (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId <= 0 || (days !== null && !validHistoryKeepDays(days))) throw new Error('无效的保留期限')
    let next: AppSettings
    const write = this.writeQueue
      .catch(() => {})
      .then(async () => {
        const historyKeepRooms = withRoomKeepDays(this.current, roomId, days ?? undefined)
        if (Object.keys(historyKeepRooms).length > MAX_RECORD_ROOMS) throw new Error(`最多为 ${MAX_RECORD_ROOMS} 个直播间单独设置保留期限`)
        next = { ...this.current, historyKeepRooms }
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
