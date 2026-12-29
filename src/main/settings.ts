import { copyFile, readFile } from 'node:fs/promises'
import { atomicWrite, retryWhileHeld } from './atomic-file'
import type { AppSettings, UpdateSource } from '@shared/types'
import { DEFAULT_SETTINGS, MAX_RECORD_ROOMS, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS, validHistoryKeepDays, validHistoryKeepRooms, validRecordRooms, withRoomKeepDays, withRoomRecording } from '../shared/settings'
import { normalizeLiveReminders, validLiveReminders } from '../shared/live'
import { copyDynamicReminders, normalizeDynamicReminders, validDynamicReminders } from '../shared/dynamics'
import { validLiveMessageLimit } from '../shared/messageMemory'
import { validMuteShortcut } from '../shared/muteShortcut'
import { validPlaybackLimit, validPlaybackMode } from '../shared/player'

const DEFAULTS = DEFAULT_SETTINGS
const validUpdateSource = (value: unknown): value is UpdateSource => value === 'auto' || value === 'github' || value === 'cnb'
const validInterval = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_SAVE_INTERVAL_SECONDS && value <= MAX_SAVE_INTERVAL_SECONDS
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const copyMap = (value: unknown): unknown => ({ ...(value as object) })

interface Field {
  /** What `update` accepts and what `load` takes from the file. */
  valid: (value: unknown) => boolean
  /** An explicit `undefined` in a patch is refused as well (the others treat it as "not given"). */
  strict?: true
  /** Applied to the stored value whatever it is: a missing or partly wrong value becomes a whole one. */
  normalize?: (value: unknown) => unknown
  /** How a valid stored value is taken in, when it must not be shared with the parsed file. */
  copy?: (value: unknown) => unknown
}
/**
 * Every setting, in one place: `load`, `update` and the list of known keys are all read from here, and the type makes a
 * new key in AppSettings fail to compile until it has an entry. Whether it is carried by settings transfer is decided
 * in shared/preferences.ts (`SETTINGS_TRANSFER`), which the type forces in the same way.
 */
const FIELDS: { readonly [K in keyof AppSettings]-?: Field } = {
  saveDanmaku: { valid: isBoolean },
  blockLotteryDanmaku: { valid: isBoolean, strict: true },
  recordRooms: { valid: validRecordRooms, copy: copyMap },
  saveIntervalSeconds: { valid: validInterval },
  liveReminders: { valid: validLiveReminders, normalize: normalizeLiveReminders },
  dynamicReminders: { valid: validDynamicReminders, normalize: normalizeDynamicReminders },
  liveMessageLimit: { valid: validLiveMessageLimit },
  playbackMode: { valid: validPlaybackMode },
  playbackLimit: { valid: validPlaybackLimit },
  backgroundFullSpeed: { valid: isBoolean },
  muteShortcut: { valid: key => validMuteShortcut(key, process.platform === 'darwin'), strict: true },
  historyKeepDays: { valid: validHistoryKeepDays },
  historyKeepRooms: { valid: validHistoryKeepRooms, copy: copyMap },
  checkUpdates: { valid: isBoolean },
  updateSource: { valid: validUpdateSource, strict: true },
}
export const SETTING_KEYS = Object.keys(FIELDS) as (keyof AppSettings)[]
const field = (key: string): Field | undefined => Object.hasOwn(FIELDS, key) ? FIELDS[key as keyof AppSettings] : undefined
const validPatch = (patch: unknown): patch is Partial<AppSettings> => !!patch && typeof patch === 'object' &&
  Object.entries(patch).every(([key, value]) => { const entry = field(key); return !!entry && ((value === undefined && !entry.strict) || entry.valid(value)) })
/** Nested objects are copied too: callers and IPC input must never share them with the stored state. */
const copy = ({ recordRooms, historyKeepRooms, ...settings }: AppSettings): AppSettings =>
  ({ ...settings, liveReminders: { ...settings.liveReminders }, dynamicReminders: copyDynamicReminders(settings.dynamicReminders),
    // Only the exceptions are stored, so an empty map is the same as none and stays out of the shape.
    ...(recordRooms && Object.keys(recordRooms).length ? { recordRooms: { ...recordRooms } } : {}),
    ...(historyKeepRooms && Object.keys(historyKeepRooms).length ? { historyKeepRooms: { ...historyKeepRooms } } : {}) })

export class SettingsStore {
  private current: AppSettings = copy(DEFAULTS)
  private writeQueue: Promise<void> = Promise.resolve()
  /** The file was there but not taken in (damaged, or held at start): it is copied aside before anything replaces it. */
  private keepAside = false
  /** Why the file was not taken in; names the problem again once the copy beside it exists. */
  private fault: '损坏' | '无法读取' | undefined
  /** Said in 设置 → 记录与缓存 and once at start: the settings in use are not the ones the user saved. */
  problem: string | undefined

  constructor(private readonly file: string) {}

  /** `<file>.bad`: what a damaged settings file held. One copy, the latest. */
  get backupFile(): string { return `${this.file}.bad` }

  async load(): Promise<void> {
    let text: string
    // Antivirus or the indexer may hold it for a moment at start; giving up at once would put every setting back.
    try { text = await retryWhileHeld(() => readFile(this.file, 'utf8')) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      console.warn('[settings] unreadable, using defaults', error)
      this.keepAside = true
      this.fault = '无法读取'
      // Until a save the file is untouched, so the next start may still read it; after one it lives on in the copy.
      this.problem = '设置文件无法读取，暂用默认设置'
      return
    }
    let stored: Record<string, unknown>
    try {
      const value: unknown = JSON.parse(text.replace(/^﻿/, ''))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
      stored = value as Record<string, unknown>
    } catch (error) {
      // Saving later would write the defaults over it: what it held is kept beside it first.
      console.warn('[settings] damaged, using defaults', error)
      this.keepAside = true
      this.fault = '损坏'
      this.problem = '设置文件损坏，已恢复默认'
      await this.setAside().catch(failure => { console.warn('[settings] backup failed', failure) })
      return
    }
    const next = this.current as unknown as Record<string, unknown>
    for (const key of SETTING_KEYS) {
      const { valid, normalize, copy: take } = FIELDS[key], value = stored[key]
      if (normalize) next[key] = normalize(value)
      else if (valid(value)) next[key] = take ? take(value) : value
    }
  }

  /** Copied, not moved: the file stays as it was until a save replaces it, so a start that cannot copy loses nothing either. */
  private async setAside(): Promise<void> {
    try {
      await retryWhileHeld(() => copyFile(this.file, this.backupFile))
      // Whether copied at start or only before the first save: from here the user's settings are in the copy.
      this.problem = `设置文件${this.fault}，已恢复默认（原文件存为 settings.json.bad）`
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    this.keepAside = false
  }

  /** Runs in the write queue, before each write. */
  private async beforeWrite(): Promise<void> {
    if (!this.keepAside) return
    await this.setAside().catch(error => { console.warn('[settings] backup failed', error); throw new Error('原设置文件无法备份，未保存') })
  }

  get liveMessageLimit(): number { return this.current.liveMessageLimit }
  get blockLotteryDanmaku(): boolean { return this.current.blockLotteryDanmaku }

  get(): AppSettings {
    return copy(this.current)
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    if (!validPatch(patch)) throw new Error('部分设置项数值超出范围，请检查后重试')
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
        await this.beforeWrite()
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
        await this.beforeWrite()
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
        await this.beforeWrite()
        await atomicWrite(this.file, JSON.stringify(next, null, 2))
        this.current = next
      })
    this.writeQueue = write
    await write
    return copy(next!)
  }
}
