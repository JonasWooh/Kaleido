import type { AppSettings } from '../../shared/types'
import { DEFAULT_SETTINGS } from '../../shared/settings'
import { normalizeLiveReminders } from '../../shared/live'
import { normalizeDynamicReminders } from '../../shared/dynamics'
import { normalizeLayouts, type SavedLayout } from '../../shared/layouts'
import { DEFAULT_PALETTE, validPalette } from '../../shared/palette'
import { STORAGE_KEYS } from '../../shared/storageKeys'
import { DEFAULT_PLAYER_PREFERENCES, DISPLAY_KEYS, FILTER_KEYS, MAX_PREFERENCE_ROOMS, PREFERENCE_GROUPS, mergePreferences, normalizeFavorites, preferenceFile, record, sanitizePreferences, settingsPatch,
  type ImportMode, type PreferenceData, type PreferenceFile, type PreferenceGroup } from '../../shared/preferences'
import { readDisplay } from './displayPreferences'

type LocalStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
type SettingsApi = { get(): Promise<AppSettings>; update(patch: Partial<AppSettings>): Promise<AppSettings> }
export const TRANSFER_JOURNAL = STORAGE_KEYS.transferJournal
/** `mount.tsx` tells this apart from a failed restore: retrying cannot help a damaged record. */
const JOURNAL_CORRUPT = 'PreferenceJournalCorrupt'
const DISPLAY = STORAGE_KEYS.display
const fixedKeys: string[] = [DISPLAY, STORAGE_KEYS.theme, STORAGE_KEYS.palette, STORAGE_KEYS.favorites, STORAGE_KEYS.layouts, STORAGE_KEYS.playerLatency, STORAGE_KEYS.playerVolume, STORAGE_KEYS.playerQuality, STORAGE_KEYS.playerHeight]
const portableKey = (key: string): boolean => fixedKeys.includes(key) || /^player\.(volume|qn|height)\.v1\.[1-9]\d{0,15}$/.test(key)
const keys = (store: LocalStore): string[] => Array.from({ length: store.length }, (_, i) => store.key(i)).filter((v): v is string => v !== null)
const json = (store: LocalStore, key: string, fallback: unknown): any => { try { return JSON.parse(store.getItem(key) ?? 'null') ?? fallback } catch { return fallback } }
const number = (store: LocalStore, key: string, fallback: number): number => store.getItem(key) === null ? fallback : Number(store.getItem(key))
const validVolume = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
const validQuality = (value: number): boolean => Number.isSafeInteger(value) && value > 0 && value <= 100_000
const groupLabel = (group: PreferenceGroup): string => PREFERENCE_GROUPS.find(item => item.id === group)!.label
/** Older versions could store fractional column widths; they are still perfectly good widths. */
const wholeWidths = (layout: SavedLayout): SavedLayout => ({ ...layout, widths: Object.fromEntries(Object.entries(layout.widths).map(([id, width]) => [id, Math.round(width)])) })

export interface CollectedPreferences {
  file: PreferenceFile
  /** Groups whose local data could not be used. The rest stay usable. */
  skipped: PreferenceGroup[]
  /** Room playback preferences past the file's limit, left out of the file but kept on this computer. */
  omittedRooms: number
}

/**
 * Explicit allowlist only: account state, history, drafts, window coordinates and open rooms never enter this file.
 * Strict validation is for files from elsewhere. Local data is repaired where possible, and one bad value only costs its group.
 */
export function collectPreferenceReport(store: LocalStore, settings: AppSettings): CollectedPreferences {
  const display = readDisplay(store)
  const theme = store.getItem(STORAGE_KEYS.theme), palette = store.getItem(STORAGE_KEYS.palette)
  const rooms = new Map<number, { roomId: number; volume?: number; quality?: number; height?: number }>()
  for (const key of keys(store)) {
    const match = /^player\.(volume|qn|height)\.v1\.([1-9]\d*)$/.exec(key)
    if (!match || !Number.isSafeInteger(Number(match[2]))) continue
    const id = Number(match[2]), entry = rooms.get(id) ?? { roomId: id }
    const value = Number(store.getItem(key))
    if (match[1] === 'volume') { if (validVolume(value)) entry.volume = value }
    else if (match[1] === 'height') { if (Number.isInteger(value) && value >= 96 && value <= 900) entry.height = value }
    else if (validQuality(value)) entry.quality = value
    if (entry.volume === undefined && entry.quality === undefined && entry.height === undefined) continue
    rooms.set(id, entry)
  }
  const globalVolume = json(store, STORAGE_KEYS.playerVolume, { volume: 0.6 })?.volume
  const globalQuality = number(store, STORAGE_KEYS.playerQuality, DEFAULT_PLAYER_PREFERENCES.quality)
  const height = number(store, STORAGE_KEYS.playerHeight, 200), latency = store.getItem(STORAGE_KEYS.playerLatency)
  const candidates: PreferenceData = {
    general: { saveDanmaku: settings.saveDanmaku, saveIntervalSeconds: settings.saveIntervalSeconds, liveMessageLimit: settings.liveMessageLimit ?? DEFAULT_SETTINGS.liveMessageLimit, liveReminders: normalizeLiveReminders(settings.liveReminders),
      dynamicReminders: normalizeDynamicReminders(settings.dynamicReminders) },
    display: { theme: theme === 'light' || theme === 'dark' ? theme : 'system', palette: validPalette(palette) ? palette : DEFAULT_PALETTE, preferences: Object.fromEntries(DISPLAY_KEYS.map(key => [key, display[key]])) },
    filters: { blockedKeywords: display.blockedKeywords, blockedUsers: display.blockedUsers,
      highlightKeywords: display.highlightKeywords, highlightUsers: display.highlightUsers,
      ...(typeof settings.blockLotteryDanmaku === 'boolean' ? { blockLotteryDanmaku: settings.blockLotteryDanmaku } : {}) },
    favorites: normalizeFavorites(json(store, STORAGE_KEYS.favorites, [])),
    layouts: normalizeLayouts(json(store, STORAGE_KEYS.layouts, []), width => width >= 340 && width <= 1400).map(wholeWidths),
    player: { ...DEFAULT_PLAYER_PREFERENCES, playbackMode: settings.playbackMode ?? DEFAULT_PLAYER_PREFERENCES.playbackMode,
      playbackLimit: settings.playbackLimit === undefined ? DEFAULT_PLAYER_PREFERENCES.playbackLimit : settings.playbackLimit,
      restorePlayers: display.restorePlayers, latency: latency === 'low' || latency === 'stable' ? latency : 'normal',
      volume: validVolume(globalVolume) ? globalVolume : 0.6, quality: validQuality(globalQuality) ? globalQuality : DEFAULT_PLAYER_PREFERENCES.quality,
      height: Number.isInteger(height) && height >= 96 && height <= 900 ? height : 200, rooms: [...rooms.values()].slice(0, MAX_PREFERENCE_ROOMS) },
  }
  const groups: PreferenceData = {}, skipped: PreferenceGroup[] = []
  for (const { id } of PREFERENCE_GROUPS) {
    try { Object.assign(groups, preferenceFile({ [id]: candidates[id] }).groups) }
    catch { skipped.push(id) }
  }
  if (!Object.keys(groups).length) throw new Error('本机设置数据异常，无法读取')
  return { file: preferenceFile(groups), skipped, omittedRooms: Math.max(0, rooms.size - MAX_PREFERENCE_ROOMS) }
}
export const collectPreferences = (store: LocalStore, settings: AppSettings): PreferenceFile => collectPreferenceReport(store, settings).file

/** Merging needs the existing list. Without it, "keep what is there" would silently throw that data away. */
export function mergeBlockedBy(skipped: readonly PreferenceGroup[], selected: readonly PreferenceGroup[], mode: ImportMode): string | undefined {
  const blocked = mode === 'merge' ? selected.filter(group => skipped.includes(group)) : []
  return blocked.length ? `本机${blocked.map(group => `「${groupLabel(group)}」`).join('、')}数据异常，无法合并` : undefined
}

interface Journal { version: 1; before: Record<string, string | null>; settings: Partial<AppSettings> }
async function restore(store: LocalStore, api: SettingsApi, journal: Journal): Promise<void> {
  // Each operation is repeatable if recovery itself is interrupted.
  // Free imported values first so a larger original value can be restored even after quota exhaustion.
  for (const key of Object.keys(journal.before)) store.removeItem(key)
  for (const [key, value] of Object.entries(journal.before)) if (value !== null) store.setItem(key, value)
  if (Object.keys(journal.settings).length) await api.update(journal.settings)
  store.removeItem(TRANSFER_JOURNAL)
}
function parseJournal(raw: string): Journal {
  try {
    const value = record(JSON.parse(raw)), before = record(value.before)
    if (value.version !== 1 || !Object.entries(before).every(([key, text]) => portableKey(key) && (text === null || typeof text === 'string'))) throw new Error('invalid')
    return { version: 1, before: before as Journal['before'], settings: settingsPatch(value.settings) }
  } catch { throw Object.assign(new Error('设置导入恢复记录损坏，未继续修改设置'), { name: JOURNAL_CORRUPT }) }
}
export async function recoverPreferenceImport(store: LocalStore, api: SettingsApi): Promise<boolean> {
  let raw: string | null
  try { raw = store.getItem(TRANSFER_JOURNAL) } catch { return false }
  if (!raw) return false
  await restore(store, api, parseJournal(raw))
  return true
}
/** Do not publish UI changes until both stores commit. Failure and next-launch recovery restore the same snapshot. */
const importsInProgress = new WeakSet<object>()
export async function applyPreferenceImport(store: LocalStore, api: SettingsApi, incoming: PreferenceFile, selected: PreferenceGroup[], mode: ImportMode,
  backup: (file: PreferenceFile) => Promise<void>): Promise<AppSettings> {
  if (importsInProgress.has(store)) throw new Error('设置导入正在进行，请稍后重试')
  importsInProgress.add(store)
  try { return await performImport(store, api, incoming, selected, mode, backup) }
  finally { importsInProgress.delete(store) }
}
async function performImport(store: LocalStore, api: SettingsApi, incoming: PreferenceFile, selected: PreferenceGroup[], mode: ImportMode,
  backup: (file: PreferenceFile) => Promise<void>): Promise<AppSettings> {
  if (store.getItem(TRANSFER_JOURNAL)) throw new Error('上次设置导入尚未恢复，请重新打开应用后再试')
  const beforeSettings = await api.get(), collected = collectPreferenceReport(store, beforeSettings), current = collected.file
  const blocked = mergeBlockedBy(collected.skipped, selected, mode)
  if (blocked) throw new Error(`${blocked}。请改用「替换」，或取消这一组`)
  const file = mergePreferences(current, sanitizePreferences(incoming), selected, mode)
  const writes: Record<string, string | null> = {}, patch: Partial<AppSettings> = {}
  if (selected.includes('general') && incoming.groups.general) Object.assign(patch, file.groups.general)
  const display = readDisplay(store)
  if (selected.includes('display') && file.groups.display) {
    Object.assign(display, file.groups.display.preferences)
    writes[STORAGE_KEYS.theme] = file.groups.display.theme
    if (file.groups.display.palette) writes[STORAGE_KEYS.palette] = file.groups.display.palette
  }
  const filters = selected.includes('filters') ? file.groups.filters : undefined
  if (filters) {
    for (const key of FILTER_KEYS) Object.assign(display, { [key]: filters[key] })
    const { blockLotteryDanmaku } = filters
    if (blockLotteryDanmaku !== undefined && blockLotteryDanmaku !== beforeSettings.blockLotteryDanmaku) {
      if (typeof beforeSettings.blockLotteryDanmaku !== 'boolean') throw Error('请重启客户端后再导入抽奖弹幕屏蔽设置')
      patch.blockLotteryDanmaku = blockLotteryDanmaku
    }
  }
  if (selected.includes('favorites') && file.groups.favorites) writes[STORAGE_KEYS.favorites] = JSON.stringify(file.groups.favorites)
  if (selected.includes('layouts') && file.groups.layouts) writes[STORAGE_KEYS.layouts] = JSON.stringify(file.groups.layouts)
  if (selected.includes('player') && file.groups.player) {
    const player = file.groups.player
    Object.assign(patch, { playbackMode: player.playbackMode, playbackLimit: player.playbackLimit })
    display.restorePlayers = player.restorePlayers
    writes[STORAGE_KEYS.playerLatency] = player.latency
    writes[STORAGE_KEYS.playerVolume] = JSON.stringify({ volume: player.volume })
    writes[STORAGE_KEYS.playerQuality] = String(player.quality)
    writes[STORAGE_KEYS.playerHeight] = String(player.height)
    // Merging keeps every other room, including any past the file's limit that `current` could not carry.
    if (mode === 'replace') for (const key of keys(store)) if (/^player\.(volume|qn|height)\.v1\.[1-9]\d*$/.test(key) && portableKey(key)) writes[key] = null
    for (const room of player.rooms) {
      if (room.height !== undefined) writes[`${STORAGE_KEYS.playerHeight}.${room.roomId}`] = String(room.height)
      if (room.volume !== undefined) writes[`${STORAGE_KEYS.playerVolume}.${room.roomId}`] = String(room.volume)
      if (room.quality !== undefined) writes[`${STORAGE_KEYS.playerQuality}.${room.roomId}`] = String(room.quality)
    }
  }
  if (selected.some(group => ['display', 'filters', 'player'].includes(group))) writes[DISPLAY] = JSON.stringify(display)
  const defaults: AppSettings = { ...DEFAULT_SETTINGS, playbackMode: DEFAULT_PLAYER_PREFERENCES.playbackMode, playbackLimit: DEFAULT_PLAYER_PREFERENCES.playbackLimit }
  const journal: Journal = { version: 1, before: Object.fromEntries(Object.keys(writes).map(key => [key, store.getItem(key)])),
    settings: Object.fromEntries(Object.keys(patch).map(key => {
      const value = beforeSettings[key as keyof AppSettings]
      return [key, value === undefined ? defaults[key as keyof AppSettings] : value]
    })) }
  // Back up the full allowlisted preferences before any mutation, including for partial imports.
  await backup(current)
  store.setItem(TRANSFER_JOURNAL, JSON.stringify(journal))
  try {
    for (const [key, value] of Object.entries(writes)) { if (value === null) store.removeItem(key); else store.setItem(key, value) }
    const result = Object.keys(patch).length ? await api.update(patch) : beforeSettings
    store.removeItem(TRANSFER_JOURNAL)
    return result
  } catch (error) {
    try { await restore(store, api, journal) }
    catch { throw new Error('导入未完成，恢复记录已保留。请重新打开应用以恢复原设置。') }
    throw error
  }
}
