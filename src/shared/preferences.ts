import type { AppSettings } from './types'
import type { DisplayPreferences, FavoriteRoom } from './community'
import { DEFAULT_DISPLAY, normalizeDisplay } from './display'
import { validLiveReminders } from './live'
import { DEFAULT_DYNAMIC_REMINDERS, REMINDABLE_KINDS, copyDynamicReminders, validDynamicReminders } from './dynamics'
import { validLiveMessageLimit } from './messageMemory'
import { DEFAULT_PLAYBACK_MODE, DEFAULT_PLAYING_LIMIT, DEFAULT_QN, validPlaybackLimit, validPlaybackMode } from './player'
import { MAX_SAVE_INTERVAL_SECONDS, MIN_SAVE_INTERVAL_SECONDS } from './settings'
import { normalizeLayouts, type SavedLayout } from './layouts'
import { normalizeFavorites, saveOrder, validFavorites } from './favorites'
import { validPalette, type Palette } from './palette'
export { normalizeFavorites } from './favorites'

export const PREFERENCE_GROUPS = [
  { id: 'general', label: '常规设置', detail: '本地记录、缓存条数、开播与动态提醒' },
  { id: 'display', label: '外观与弹幕显示', detail: '主题、配色、字号、气泡、合并及礼物提示' },
  { id: 'filters', label: '屏蔽与高亮', detail: '抽奖弹幕、关键词与用户规则' },
  { id: 'favorites', label: '收藏', detail: '收藏的直播间' },
  { id: 'layouts', label: '布局', detail: '已保存的布局方案，不切换当前房间' },
  { id: 'player', label: '播放偏好', detail: '播放模式、上限、延迟、音量与清晰度' },
] as const
export type PreferenceGroup = typeof PREFERENCE_GROUPS[number]['id']
export type ImportMode = 'merge' | 'replace'
export const PREFERENCES_MAX_BYTES = 2 * 1024 * 1024
export const MAX_PREFERENCE_ROOMS = 1000
export const FILTER_KEYS = ['blockedKeywords', 'blockedUsers', 'highlightKeywords', 'highlightUsers'] as const
export const DISPLAY_KEYS = Object.keys(DEFAULT_DISPLAY).filter(key => ![...FILTER_KEYS, 'restorePlayers'].includes(key as typeof FILTER_KEYS[number])) as (keyof DisplayPreferences)[]
export interface PlayerPreferences {
  playbackMode: NonNullable<AppSettings['playbackMode']>
  playbackLimit: number | null
  restorePlayers: boolean
  latency: 'low' | 'normal' | 'stable'
  volume: number
  quality: number
  height: number
  rooms: { roomId: number; volume?: number; quality?: number; height?: number }[]
}
export interface PreferenceData {
  /** `dynamicReminders` is absent in files from before it existed; reading those fills in the default. */
  general?: Pick<AppSettings, 'saveDanmaku' | 'saveIntervalSeconds' | 'liveMessageLimit' | 'liveReminders' | 'dynamicReminders'>
  /** `palette` is absent in files from before palettes existed; importing those keeps the current one. */
  display?: { theme: 'system' | 'light' | 'dark'; palette?: Palette; preferences: Partial<DisplayPreferences> }
  filters?: Pick<DisplayPreferences, typeof FILTER_KEYS[number]> & Pick<Partial<AppSettings>, 'blockLotteryDanmaku'>
  favorites?: FavoriteRoom[]
  layouts?: SavedLayout[]
  player?: PlayerPreferences
}
/** The tag this version writes. */
export const PREFERENCE_FORMAT = 'kaleido-preferences'
/** Tags written before the app was renamed Kaleido (2026-11-29); such files still import and are re-tagged. */
const LEGACY_PREFERENCE_FORMATS: readonly unknown[] = ['lapchat-nexus-preferences']
export interface PreferenceFile { format: typeof PREFERENCE_FORMAT; version: 1; exportedAt: string; appVersion: string; groups: PreferenceData }
export const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('设置文件中的对象格式不正确')
  return value as Record<string, unknown>
}
const check = (valid: unknown, name: string): void => { if (!valid) throw new Error(`设置文件中的「${name}」无效或超出上限`) }
const integer = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const roomId = (value: unknown): value is number => integer(value, 1, Number.MAX_SAFE_INTEGER)
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
const own = (value: object, key: string): boolean => Object.hasOwn(value, key)
const pick = <T extends object>(value: T, keys: readonly string[]): Partial<T> => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, value[key as keyof T]])) as Partial<T>
/**
 * Which settings travel with settings transfer. Every key of AppSettings is listed, so a new one does not compile until
 * this is decided (docs/settings-transfer.md lists what stays behind and why). This drives import (`settingsPatch`);
 * export and the group types in renderer/preferencesTransfer.ts are written out by hand, and tests/preferences.test.ts
 * fails when they carry a different set.
 */
export const SETTINGS_TRANSFER: { readonly [K in keyof AppSettings]-?: boolean } = {
  saveDanmaku: true,
  blockLotteryDanmaku: true,
  saveIntervalSeconds: true,
  liveMessageLimit: true,
  liveReminders: true,
  dynamicReminders: true,
  playbackMode: true,
  playbackLimit: true,
  // Per room, and tied to the rooms on this computer.
  recordRooms: false,
  // Importing a shorter limit would delete older records, which cannot be undone.
  historyKeepDays: false,
  historyKeepRooms: false,
  // Properties of this computer and its network.
  backgroundFullSpeed: false,
  muteShortcut: false,
  checkUpdates: false,
  updateSource: false,
}
const TRANSFERRED_SETTINGS = (Object.keys(SETTINGS_TRANSFER) as (keyof AppSettings)[]).filter(key => SETTINGS_TRANSFER[key])
export function settingsPatch(value: unknown): Partial<AppSettings> {
  const v = record(value), out = pick(v, TRANSFERRED_SETTINGS)
  if (own(out, 'saveDanmaku')) check(typeof out.saveDanmaku === 'boolean', '本地记录')
  if (own(out, 'blockLotteryDanmaku')) check(typeof out.blockLotteryDanmaku === 'boolean', '屏蔽抽奖弹幕')
  if (own(out, 'saveIntervalSeconds')) check(integer(out.saveIntervalSeconds, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS), '保存间隔')
  if (own(out, 'liveMessageLimit')) check(validLiveMessageLimit(out.liveMessageLimit), '缓存条数')
  if (own(out, 'liveReminders')) {
    const reminders = pick(record(out.liveReminders), ['enabled', 'favorites', 'opened', 'system', 'pollSeconds', 'position'])
    check(validLiveReminders(reminders), '开播提醒')
    out.liveReminders = reminders
  }
  if (own(out, 'dynamicReminders')) {
    const reminders = pick(record(out.dynamicReminders), ['enabled', 'system', 'pollSeconds', 'kinds'])
    if (own(reminders, 'kinds')) reminders.kinds = pick(record(reminders.kinds), REMINDABLE_KINDS)
    check(validDynamicReminders(reminders), '动态提醒')
    out.dynamicReminders = reminders as unknown as AppSettings['dynamicReminders']
  }
  if (own(out, 'playbackMode')) check(validPlaybackMode(out.playbackMode), '播放模式')
  if (own(out, 'playbackLimit')) check(validPlaybackLimit(out.playbackLimit), '播放上限')
  return out as Partial<AppSettings>
}
function displayFields(value: unknown, keys: readonly string[]): Partial<DisplayPreferences> {
  const input = record(value), v = pick(input, keys)
  const normalized = normalizeDisplay(v)
  for (const [key, entry] of Object.entries(v)) {
    const normal = normalized[key as keyof DisplayPreferences]
    if (key.endsWith('Keywords')) check(Array.isArray(entry) && entry.length <= 100 && entry.every(word => text(word, 100) && word.trim()), key)
    else if (key.endsWith('Users')) check(Array.isArray(entry) && entry.length <= 200 && entry.every(user => user && roomId(user.uid) && text(user.name, 80)), key)
    else check(JSON.stringify(entry) === JSON.stringify(normal), key)
  }
  return pick(normalized, Object.keys(v))
}
function layouts(value: unknown): SavedLayout[] {
  check(Array.isArray(value) && value.length <= 20, '布局数量')
  const input = value as SavedLayout[]
  for (const layout of input) {
    const v = record(layout)
    check(text(v.id, 100) && v.id && text(v.name, 30) && v.name.trim(), '布局名称')
    check(Array.isArray(v.rooms) && v.rooms.length > 0 && v.rooms.length <= 30 && v.rooms.every(room => room && roomId(room.roomId) && text(room.label, 60)), '布局房间')
    const ids = new Set(layout.rooms.map(room => room.roomId))
    check(ids.size === layout.rooms.length, '重复的布局房间')
    check(Object.entries(record(v.widths)).every(([id, width]) => String(Number(id)) === id && ids.has(Number(id)) && integer(width, 340, 1400)), '布局列宽')
    check(v.players === undefined || (Array.isArray(v.players) && v.players.every(id => ids.has(id))), '布局画面')
    check(typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) && v.updatedAt >= 0, '布局时间')
  }
  const result = normalizeLayouts(value, width => width >= 340 && width <= 1400)
  check(result.length === input.length && new Set(result.map(v => v.name)).size === result.length, '重复布局')
  return result
}
export function sanitizePreferences(value: unknown): PreferenceFile {
  const file = record(value)
  check(file.format === PREFERENCE_FORMAT || LEGACY_PREFERENCE_FORMATS.includes(file.format), '文件标识')
  if (file.version !== 1) throw new Error('不支持该设置文件版本，请更新客户端后再试')
  check(text(file.exportedAt, 40) && Number.isFinite(Date.parse(file.exportedAt)), '导出时间')
  check(text(file.appVersion, 80), '应用版本')
  const input = record(file.groups), groups: PreferenceData = {}
  if (own(input, 'general')) {
    const v = record(input.general), patch = settingsPatch(v)
    check(['saveDanmaku', 'saveIntervalSeconds', 'liveMessageLimit', 'liveReminders'].every(key => own(patch, key)), '常规设置')
    groups.general = { ...pick(patch, ['saveDanmaku', 'saveIntervalSeconds', 'liveMessageLimit', 'liveReminders']),
      dynamicReminders: patch.dynamicReminders ?? copyDynamicReminders(DEFAULT_DYNAMIC_REMINDERS) } as PreferenceData['general']
  }
  if (own(input, 'display')) {
    const v = record(input.display)
    check(['system', 'light', 'dark'].includes(v.theme as string), '主题')
    check(v.palette === undefined || validPalette(v.palette), '浅色配色')
    groups.display = { theme: v.theme as 'system' | 'light' | 'dark', ...(v.palette === undefined ? {} : { palette: v.palette as Palette }), preferences: displayFields(v.preferences, DISPLAY_KEYS) }
  }
  if (own(input, 'filters')) {
    const filters = record(input.filters), v = displayFields(filters, FILTER_KEYS)
    check(FILTER_KEYS.every(key => own(v, key)), '屏蔽与高亮')
    const { blockLotteryDanmaku } = settingsPatch(pick(filters, ['blockLotteryDanmaku']))
    groups.filters = { ...v, ...(blockLotteryDanmaku === undefined ? {} : { blockLotteryDanmaku }) } as PreferenceData['filters']
  }
  if (own(input, 'favorites')) {
    const v = input.favorites
    check(validFavorites(v), '收藏')
    groups.favorites = normalizeFavorites(v)
  }
  if (own(input, 'layouts')) groups.layouts = layouts(input.layouts)
  if (own(input, 'player')) {
    const v = record(input.player)
    check(validPlaybackMode(v.playbackMode) && validPlaybackLimit(v.playbackLimit), '播放模式与上限')
    check(typeof v.restorePlayers === 'boolean' && ['low', 'normal', 'stable'].includes(v.latency as string), '播放偏好')
    check(typeof v.volume === 'number' && v.volume >= 0 && v.volume <= 1 && integer(v.quality, 1, 100_000) && integer(v.height, 96, 900), '音量、清晰度与高度')
    check(Array.isArray(v.rooms) && v.rooms.length <= MAX_PREFERENCE_ROOMS, '房间播放偏好数量')
    const rooms = (v.rooms as unknown[]).map(item => {
      const r = record(item)
      check(roomId(r.roomId) && (r.volume === undefined || (typeof r.volume === 'number' && r.volume >= 0 && r.volume <= 1)) && (r.height === undefined || integer(r.height, 96, 900)) && (r.quality === undefined || integer(r.quality, 1, 100_000)), '房间播放偏好')
      return pick(r, ['roomId', 'volume', 'quality', 'height']) as PlayerPreferences['rooms'][number]
    })
    check(new Set(rooms.map(room => room.roomId)).size === rooms.length, '重复房间播放偏好')
    groups.player = { ...pick(v, ['playbackMode', 'playbackLimit', 'restorePlayers', 'latency', 'volume', 'quality', 'height']), rooms } as PlayerPreferences
  }
  check(Object.keys(groups).length > 0, '可搬运的分组')
  return { format: PREFERENCE_FORMAT, version: 1, exportedAt: file.exportedAt as string, appVersion: file.appVersion as string, groups }
}
export function preferenceFile(groups: PreferenceData, appVersion = ''): PreferenceFile {
  return sanitizePreferences({ format: PREFERENCE_FORMAT, version: 1, exportedAt: new Date().toISOString(), appVersion, groups })
}
export function selectGroups(file: PreferenceFile, selected: readonly PreferenceGroup[]): PreferenceFile {
  return sanitizePreferences({ ...file, groups: pick(file.groups, selected) })
}
export function mergePreferences(current: PreferenceFile, incoming: PreferenceFile, selected: readonly PreferenceGroup[], mode: ImportMode): PreferenceFile {
  const next = { ...current.groups }, source = selectGroups(sanitizePreferences(incoming), selected).groups
  Object.assign(next, source)
  const currentLotteryBlock = current.groups.filters?.blockLotteryDanmaku
  if (source.filters && source.filters.blockLotteryDanmaku === undefined && currentLotteryBlock !== undefined) {
    next.filters = { ...source.filters, blockLotteryDanmaku: currentLotteryBlock }
  }
  if (mode === 'merge') {
    if (source.filters) next.filters = {
      ...next.filters,
      blockedKeywords: [...new Set([...(current.groups.filters?.blockedKeywords ?? []), ...source.filters.blockedKeywords])],
      highlightKeywords: [...new Set([...(current.groups.filters?.highlightKeywords ?? []), ...source.filters.highlightKeywords])],
      blockedUsers: [...new Map([...(current.groups.filters?.blockedUsers ?? []), ...source.filters.blockedUsers].map(v => [v.uid, v])).values()],
      highlightUsers: [...new Map([...(current.groups.filters?.highlightUsers ?? []), ...source.filters.highlightUsers].map(v => [v.uid, v])).values()],
    }
    if (source.favorites) {
      const kept = current.groups.favorites ?? []
      const merged = [...new Map([...kept, ...source.favorites].map(v => [v.roomId, v])).values()]
      // Existing positions win on merge, new rooms join in file order. Replace takes the incoming order as is.
      next.favorites = saveOrder(merged, (kept.length ? kept : source.favorites).some(f => f.position !== undefined))
    }
    if (source.layouts) {
      const combined = new Map((current.groups.layouts ?? []).map(v => [v.id, v])), names = new Set([...combined.values()].map(v => v.name))
      for (const value of source.layouts) {
        let name = value.name, suffix = 1
        if (combined.get(value.id)?.name !== name) while (names.has(name)) { const tail = `（导入${suffix++}）`; name = value.name.slice(0, 30 - tail.length) + tail }
        names.add(name); combined.set(value.id, { ...value, name })
      }
      next.layouts = [...combined.values()]
    }
    if (source.player) {
      const rooms = new Map((current.groups.player?.rooms ?? []).map(v => [v.roomId, v]))
      for (const room of source.player.rooms) rooms.set(room.roomId, { ...rooms.get(room.roomId), ...room })
      next.player = { ...source.player, rooms: [...rooms.values()] }
    }
  }
  // Validate merged limits too; never silently truncate a user's existing rules or layouts.
  return preferenceFile(next, current.appVersion)
}
export const DEFAULT_PLAYER_PREFERENCES: PlayerPreferences = { playbackMode: DEFAULT_PLAYBACK_MODE, playbackLimit: DEFAULT_PLAYING_LIMIT, restorePlayers: false, latency: 'normal', volume: 0.6, quality: DEFAULT_QN, height: 200, rooms: [] }
