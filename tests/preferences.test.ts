import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { DEFAULT_DISPLAY } from '../src/shared/display'
import { DEFAULT_PLAYER_PREFERENCES, MAX_PREFERENCE_ROOMS, PREFERENCES_MAX_BYTES, SETTINGS_TRANSFER, mergePreferences, preferenceFile, sanitizePreferences, selectGroups } from '../src/shared/preferences'
import { applyPreferenceImport, collectPreferenceReport, collectPreferences, mergeBlockedBy, recoverPreferenceImport, TRANSFER_JOURNAL } from '../src/renderer/src/preferencesTransfer'
import { atomicWrite } from '../src/main/atomic-file'
import { readPreferences, writePreferences } from '../src/main/preferences-files'
import { SettingsStore } from '../src/main/settings'

class MemoryStorage {
  values = new Map<string, string>()
  failKey = ''
  get length() { return this.values.size }
  key(index: number) { return [...this.values.keys()][index] ?? null }
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { if (key === this.failKey) { this.failKey = ''; throw new Error('storage full') }; this.values.set(key, value) }
  removeItem(key: string) { this.values.delete(key) }
}
const layout = (id: string, name = id) => ({ id, name, rooms: [{ roomId: 123, label: '主播' }], widths: { '123': 400 }, players: [123], updatedAt: 10 })
function setup() {
  const store = new MemoryStorage()
  store.setItem('themePreference', 'dark')
  store.setItem('displayPreferences.v2', JSON.stringify(DEFAULT_DISPLAY))
  store.setItem('favoriteRooms.v1', JSON.stringify([{ roomId: 1, name: '原收藏' }]))
  store.setItem('layouts.v1', JSON.stringify([layout('old')]))
  store.setItem('SESSDATA', 'private-session')
  store.setItem('autoSendDraft.v1:1', 'private draft')
  store.setItem('openRooms', '[1]')
  let settings = structuredClone(DEFAULT_SETTINGS)
  const updates: object[] = []
  const api = { get: async () => structuredClone(settings), update: async (patch: Partial<typeof settings>) => { updates.push(patch); settings = { ...settings, ...structuredClone(patch) }; return structuredClone(settings) } }
  return { store, api, updates, settings: () => settings }
}
const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

test('portable collection and JSON round trip include only explicit preferences, never credentials or runtime state', () => {
  const s = setup()
  s.store.setItem('player.volume.v1.123', '0.2')
  s.store.setItem('player.qn.v1.123', '250')
  s.store.setItem('player.height.v1.123', '244')
  s.store.setItem('panel.position', '{"x":9999}')
  const file = collectPreferences(s.store, s.settings()), json = JSON.stringify(file)
  expect(sanitizePreferences(JSON.parse(json))).toEqual(file)
  expect(json).not.toContain('private-session'); expect(json).not.toContain('private draft')
  expect(json).not.toContain('openRooms'); expect(json).not.toContain('panel.position')
  expect(file.groups.player!.rooms).toEqual([{ roomId: 123, volume: 0.2, quality: 250, height: 244 }])
})

test('export carries exactly the settings SETTINGS_TRANSFER lets through, so import and export never drift apart', () => {
  const s = setup()
  const file = collectPreferences(s.store, { ...s.settings(), blockLotteryDanmaku: true })
  const exported = new Set(Object.values(file.groups).flatMap(group => group && typeof group === 'object' && !Array.isArray(group) ? Object.keys(group) : []))
  for (const [key, carried] of Object.entries(SETTINGS_TRANSFER)) expect([key, exported.has(key)]).toEqual([key, carried])
})

test('unknown fields are stripped at all portable nesting levels', () => {
  const file = preferenceFile({ general: structuredClone(DEFAULT_SETTINGS), display: { theme: 'dark', preferences: DEFAULT_DISPLAY }, layouts: [layout('one')], player: DEFAULT_PLAYER_PREFERENCES })
  const injected = JSON.parse(JSON.stringify(file))
  injected.cookies = 'secret'; injected.groups.cloud = { token: 'secret' }
  injected.groups.general.csrf = 'secret'; injected.groups.display.preferences.csrf = 'secret'
  injected.groups.general.liveReminders.constructor = { token: 'secret' }
  injected.groups.layouts[0].path = 'secret'; injected.groups.layouts[0].rooms[0].cookie = 'secret'
  injected.groups.player.rooms = [{ roomId: 123, volume: 0, Cookie: 'secret' }]
  expect(JSON.stringify(sanitizePreferences(injected))).not.toContain('secret')
})

test('files exported before the Kaleido rename still import and are re-tagged', () => {
  const file = preferenceFile({ player: DEFAULT_PLAYER_PREFERENCES })
  expect(file.format).toBe('kaleido-preferences')
  const old = sanitizePreferences({ ...JSON.parse(JSON.stringify(file)), format: 'lapchat-nexus-preferences' })
  expect(old).toEqual(file)
})

test('unsupported versions, malformed data and known out-of-range fields fail before mutation', () => {
  const file = preferenceFile({ player: DEFAULT_PLAYER_PREFERENCES })
  for (const bad of [null, [], {}, { ...file, version: 2 }, { ...file, format: 'other' }, { ...file, groups: { player: { ...DEFAULT_PLAYER_PREFERENCES, volume: 2 } } },
    { ...file, groups: { general: { ...DEFAULT_SETTINGS, liveMessageLimit: -1 } } },
    { ...file, groups: { display: { theme: 'dark', preferences: { chatFontSize: 999 } } } },
    { ...file, groups: { favorites: [{ roomId: 0, name: '无效' }] } },
    { ...file, groups: { layouts: [{ ...layout('bad'), widths: { '123': 5000 } }] } }]) expect(() => sanitizePreferences(bad)).toThrow()
})

test('partial v1 display files retain newer preferences; absent groups remain untouched', async () => {
  const s = setup()
  const incoming = preferenceFile({ display: { theme: 'light', preferences: { chatFontSize: 16 } } })
  await applyPreferenceImport(s.store, s.api, incoming, ['display'], 'replace', async () => {})
  expect(s.store.getItem('themePreference')).toBe('light')
  expect(JSON.parse(s.store.getItem('displayPreferences.v2')!)).toEqual({ ...DEFAULT_DISPLAY, chatFontSize: 16 })
  expect(s.settings()).toEqual(DEFAULT_SETTINGS)
  expect(s.store.getItem('favoriteRooms.v1')).toContain('原收藏')
  expect(s.updates).toHaveLength(0)
})

test('legacy display migration and malformed optional player preferences retain normal application fallbacks', async () => {
  const s = setup()
  s.store.removeItem('displayPreferences.v2')
  s.store.setItem('displayPreferences.v1', JSON.stringify({ chatFontSize: 17, entryHints: true }))
  s.store.setItem('player.volume.v1.1', 'NaN'); s.store.setItem('player.qn.v1', '-1')
  s.store.setItem('player.volume.v1', '{"volume":99}'); s.store.setItem('player.height.v1', '0'); s.store.setItem('player.latency.v1', 'invalid')
  const file = collectPreferences(s.store, s.settings())
  expect(file.groups.display!.preferences.chatFontSize).toBe(17)
  expect(file.groups.display!.preferences.entryHints).toBe(false)
  expect(file.groups.player).toEqual(DEFAULT_PLAYER_PREFERENCES)
  await applyPreferenceImport(s.store, s.api, preferenceFile({ favorites: [] }), ['favorites'], 'replace', async () => {})
  expect(s.store.getItem('displayPreferences.v1')).toContain('17')
  expect(s.store.getItem('displayPreferences.v2')).toBeNull()
})

test('full storage restores original values after freeing imported keys, without dropping the recovery snapshot early', async () => {
  const s = setup(), original = Object.fromEntries(s.store.values)
  const set = s.store.setItem.bind(s.store)
  let quota = Infinity
  s.store.setItem = (key, value) => {
    const next = new Map(s.store.values); next.set(key, value)
    const size = [...next].reduce((total, [k, v]) => total + k.length + v.length, 0)
    if (size > quota) throw Error('quota exceeded')
    set(key, value)
    if (key === TRANSFER_JOURNAL) quota = size + 16
  }
  await expect(applyPreferenceImport(s.store, s.api, preferenceFile({ player: DEFAULT_PLAYER_PREFERENCES }), ['player'], 'replace', async () => {})).rejects.toThrow('quota exceeded')
  expect(Object.fromEntries(s.store.values)).toEqual(original)
})

test('unavailable optional preference storage does not prevent normal startup when no import can be recovered', async () => {
  const s = setup()
  s.store.getItem = () => { throw Error('storage unavailable') }
  expect(await recoverPreferenceImport(s.store, s.api)).toBe(false)
  expect(s.updates).toHaveLength(0)
})

test('merge deduplicates rules/favorites, retains per-room fields and disambiguates layout names', () => {
  const current = preferenceFile({ filters: { blockedKeywords: ['旧'], blockedUsers: [{ uid: 1, name: '旧备注' }], highlightKeywords: [], highlightUsers: [] },
    favorites: [{ roomId: 1, name: '旧' }], layouts: [layout('old', '同名')], player: { ...DEFAULT_PLAYER_PREFERENCES, rooms: [{ roomId: 1, volume: 0.3, quality: 250 }] } })
  const incoming = preferenceFile({ filters: { blockedKeywords: ['旧', '新'], blockedUsers: [{ uid: 1, name: '新备注' }], highlightKeywords: [], highlightUsers: [] },
    favorites: [{ roomId: 1, name: '新' }, { roomId: 2, name: '第二个' }], layouts: [layout('new', '同名')], player: { ...DEFAULT_PLAYER_PREFERENCES, rooms: [{ roomId: 1, quality: 400 }] } })
  const next = mergePreferences(current, incoming, ['filters', 'favorites', 'layouts', 'player'], 'merge')
  expect(next.groups.filters!.blockedKeywords).toEqual(['旧', '新'])
  expect(next.groups.filters!.blockedUsers).toEqual([{ uid: 1, name: '新备注' }])
  expect(next.groups.favorites).toEqual([{ roomId: 1, name: '新' }, { roomId: 2, name: '第二个' }])
  expect(next.groups.layouts!.map(v => v.name)).toEqual(['同名', '同名（导入1）'])
  expect(next.groups.player!.rooms).toEqual([{ roomId: 1, volume: 0.3, quality: 400 }])
  expect(mergePreferences(current, incoming, ['favorites'], 'replace').groups.favorites).toEqual(incoming.groups.favorites)
  expect(() => selectGroups(current, [])).toThrow()
})

test('merging beyond list limits rejects rather than truncating existing data', () => {
  const current = preferenceFile({ favorites: Array.from({ length: 100 }, (_, i) => ({ roomId: i + 1, name: '' })) })
  const incoming = preferenceFile({ favorites: [{ roomId: 999, name: '新' }] })
  expect(() => mergePreferences(current, incoming, ['favorites'], 'merge')).toThrow('收藏')
  expect(mergePreferences(current, incoming, ['favorites'], 'replace').groups.favorites).toHaveLength(1)
})

test('successful import backs up the old full bundle, changes selected groups and leaves unrelated keys intact', async () => {
  const s = setup(), before = collectPreferences(s.store, s.settings())
  let backup: unknown
  const incoming = preferenceFile({ general: { ...DEFAULT_SETTINGS, saveIntervalSeconds: 90 }, favorites: [] })
  await applyPreferenceImport(s.store, s.api, incoming, ['general', 'favorites'], 'replace', async file => { backup = file })
  expect((backup as typeof before).groups).toEqual(before.groups)
  expect(s.settings().saveIntervalSeconds).toBe(90)
  expect(s.store.getItem('favoriteRooms.v1')).toBe('[]')
  expect(s.store.getItem('SESSDATA')).toBe('private-session')
  expect(s.store.getItem('openRooms')).toBe('[1]')
  expect(s.store.getItem(TRANSFER_JOURNAL)).toBeNull()
})

test('backup failure prevents all writes; storage failure rolls back previous keys exactly', async () => {
  const s = setup(), original = [...s.store.values]
  const incoming = preferenceFile({ display: { theme: 'light', preferences: { chatFontSize: 16 } }, favorites: [] })
  await expect(applyPreferenceImport(s.store, s.api, incoming, ['display'], 'replace', async () => { throw Error('backup failed') })).rejects.toThrow('backup failed')
  expect(Object.fromEntries(s.store.values)).toEqual(Object.fromEntries(original))
  s.store.failKey = 'favoriteRooms.v1'
  await expect(applyPreferenceImport(s.store, s.api, incoming, ['display', 'favorites'], 'replace', async () => {})).rejects.toThrow('storage full')
  expect(Object.fromEntries(s.store.values)).toEqual(Object.fromEntries(original))
})

test('an IPC failure after settings were persisted rolls both stores back, including newly added keys', async () => {
  const s = setup(), original = [...s.store.values]
  let once = true
  const api = { ...s.api, update: async (patch: object) => { const result = await s.api.update(patch); if (once) { once = false; throw Error('reply lost') }; return result } }
  const incoming = preferenceFile({ general: { ...DEFAULT_SETTINGS, saveDanmaku: true }, player: { ...DEFAULT_PLAYER_PREFERENCES, rooms: [{ roomId: 99, volume: 0.2 }] } })
  await expect(applyPreferenceImport(s.store, api, incoming, ['general', 'player'], 'replace', async () => {})).rejects.toThrow('reply lost')
  expect(Object.fromEntries(s.store.values)).toEqual(Object.fromEntries(original))
  expect(s.settings().saveDanmaku).toBe(false)
})

test('failed rollback retains a journal and next-launch recovery restores only affected keys', async () => {
  const s = setup(), before = s.store.getItem('favoriteRooms.v1')
  const broken = { ...s.api, update: async () => { throw Error('disk unavailable') } }
  const incoming = preferenceFile({ general: { ...DEFAULT_SETTINGS, saveDanmaku: false }, favorites: [] })
  await expect(applyPreferenceImport(s.store, broken, incoming, ['general', 'favorites'], 'replace', async () => {})).rejects.toThrow('恢复记录已保留')
  expect(s.store.getItem(TRANSFER_JOURNAL)).not.toBeNull()
  s.store.setItem('favoriteRooms.v1', '[]') // Simulate interrupted recovery before all original values were restored.
  s.store.setItem('unrelated', 'keep')
  expect(await recoverPreferenceImport(s.store, s.api)).toBe(true)
  expect(s.store.getItem('favoriteRooms.v1')).toBe(before)
  expect(s.store.getItem('unrelated')).toBe('keep')
  expect(await recoverPreferenceImport(s.store, s.api)).toBe(false)
})

test('rollback preserves an explicitly unlimited playback limit instead of replacing null with a default', async () => {
  const s = setup()
  await s.api.update({ playbackLimit: null })
  let once = true
  const api = { ...s.api, update: async (patch: object) => { const result = await s.api.update(patch); if (once) { once = false; throw Error('reply lost') }; return result } }
  await expect(applyPreferenceImport(s.store, api, preferenceFile({ player: DEFAULT_PLAYER_PREFERENCES }), ['player'], 'replace', async () => {})).rejects.toThrow('reply lost')
  expect(s.settings().playbackLimit).toBeNull()
  expect(s.store.getItem(TRANSFER_JOURNAL)).toBeNull()
})

test('recovery rejects journal keys outside the preference allowlist', async () => {
  const s = setup()
  s.store.setItem(TRANSFER_JOURNAL, JSON.stringify({ version: 1, before: { SESSDATA: 'injected' }, settings: {} }))
  await expect(recoverPreferenceImport(s.store, s.api)).rejects.toThrow('恢复记录损坏')
  expect(s.store.getItem('SESSDATA')).toBe('private-session')
})

test('the light palette travels with the display group; older files without one keep the current palette', async () => {
  const s = setup()
  s.store.setItem('themePalette', 'purple')
  const exported = collectPreferences(s.store, s.settings())
  expect(exported.groups.display!.palette).toBe('purple')
  expect(() => sanitizePreferences({ ...exported, groups: { display: { ...exported.groups.display, palette: 'neon' } } })).toThrow('浅色配色')
  await applyPreferenceImport(s.store, s.api, preferenceFile({ display: { theme: 'light', preferences: {} } }), ['display'], 'replace', async () => {})
  expect(s.store.getItem('themePalette')).toBe('purple')
  await applyPreferenceImport(s.store, s.api, preferenceFile({ display: { theme: 'light', palette: 'pink', preferences: {} } }), ['display'], 'replace', async () => {})
  expect(s.store.getItem('themePalette')).toBe('pink')
})

test('startup can tell a damaged recovery record, which retrying cannot fix, from a restore that failed for now', async () => {
  const s = setup()
  for (const raw of ['not json', '{"version":2,"before":{},"settings":{}}', '{"version":1,"before":{},"settings":{"saveIntervalSeconds":-1}}']) {
    s.store.setItem(TRANSFER_JOURNAL, raw)
    await expect(recoverPreferenceImport(s.store, s.api)).rejects.toMatchObject({ name: 'PreferenceJournalCorrupt' })
  }
  s.store.setItem(TRANSFER_JOURNAL, JSON.stringify({ version: 1, before: {}, settings: { saveDanmaku: true } }))
  const failed = await recoverPreferenceImport(s.store, { ...s.api, update: async () => { throw new Error('EPERM') } }).catch(error => error)
  expect(failed.name).not.toBe('PreferenceJournalCorrupt')
  expect(s.store.getItem(TRANSFER_JOURNAL)).not.toBeNull() // Kept, so the retry button has something to retry.
  expect(await recoverPreferenceImport(s.store, s.api)).toBe(true)
  expect(s.store.getItem(TRANSFER_JOURNAL)).toBeNull()
})

test('fractional local column widths are rounded instead of blocking every export and import', async () => {
  const s = setup()
  s.store.setItem('layouts.v1', JSON.stringify([{ ...layout('fractional'), widths: { '123': 412.5 } }]))
  const collected = collectPreferenceReport(s.store, s.settings())
  expect(collected.skipped).toEqual([])
  expect(collected.file.groups.layouts![0].widths).toEqual({ '123': 413 })
  await applyPreferenceImport(s.store, s.api, preferenceFile({ favorites: [{ roomId: 7, name: '收藏' }] }), ['favorites'], 'replace', async () => {})
  expect(JSON.parse(s.store.getItem('favoriteRooms.v1')!)).toEqual([{ roomId: 7, name: '收藏' }])
})

test('more room preferences than a file can hold are left out and counted, and merging never deletes them', async () => {
  const s = setup()
  for (let id = 1; id <= MAX_PREFERENCE_ROOMS + 5; id++) s.store.setItem(`player.volume.v1.${id}`, '0.5')
  const collected = collectPreferenceReport(s.store, s.settings())
  expect(collected.omittedRooms).toBe(5)
  expect(collected.file.groups.player!.rooms).toHaveLength(MAX_PREFERENCE_ROOMS)
  await applyPreferenceImport(s.store, s.api, preferenceFile({ player: { ...DEFAULT_PLAYER_PREFERENCES, rooms: [{ roomId: 1, volume: 0.9 }] } }), ['player'], 'merge', async () => {})
  expect(s.store.getItem('player.volume.v1.1')).toBe('0.9')
  expect(s.store.getItem(`player.volume.v1.${MAX_PREFERENCE_ROOMS + 5}`)).toBe('0.5')
})

test('a local group that cannot be repaired only costs that group, and cannot be merged over', async () => {
  const s = setup()
  // Two layouts named alike: the app never saves this, and which one to keep is not ours to guess.
  const broken = JSON.stringify([layout('a', '同名'), layout('b', '同名')])
  s.store.setItem('layouts.v1', broken)
  const collected = collectPreferenceReport(s.store, s.settings())
  expect(collected.skipped).toEqual(['layouts'])
  expect(Object.keys(collected.file.groups)).toContain('favorites')
  expect(mergeBlockedBy(collected.skipped, ['favorites'], 'merge')).toBeUndefined()
  expect(mergeBlockedBy(collected.skipped, ['layouts'], 'replace')).toBeUndefined()
  expect(mergeBlockedBy(collected.skipped, ['layouts'], 'merge')).toContain('布局')
  const incoming = preferenceFile({ favorites: [{ roomId: 7, name: '收藏' }], layouts: [layout('new')] })
  await expect(applyPreferenceImport(s.store, s.api, incoming, ['layouts'], 'merge', async () => {})).rejects.toThrow('无法合并')
  expect(s.store.getItem('layouts.v1')).toBe(broken)
  await applyPreferenceImport(s.store, s.api, incoming, ['favorites'], 'merge', async () => {})
  expect(s.store.getItem('layouts.v1')).toBe(broken)
  await applyPreferenceImport(s.store, s.api, incoming, ['layouts'], 'replace', async () => {})
  expect(JSON.parse(s.store.getItem('layouts.v1')!).map((v: { id: string }) => v.id)).toEqual(['new'])
})

test('a brief file lock is retried; anything else fails at once and leaves no temporary file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-atomic-')); dirs.push(dir)
  const path = join(dir, 'settings.json'), locked = (code: string) => Object.assign(new Error(code), { code })
  await writeFile(path, 'old')
  const waits: number[] = []
  let renames = 0
  await atomicWrite(path, 'new', { wait: async ms => { waits.push(ms) }, rename: async (from, to) => { if (++renames < 3) throw locked('EPERM'); await rename(from, to) } })
  expect(await readFile(path, 'utf8')).toBe('new')
  expect(waits).toEqual([50, 100])
  await expect(atomicWrite(path, 'never', { wait: async () => {}, rename: async () => { throw locked('EBUSY') } })).rejects.toThrow('被其他程序占用')
  renames = 0
  await expect(atomicWrite(path, 'never', { wait: async () => {}, rename: async () => { renames++; throw locked('ENOSPC') } })).rejects.toThrow('ENOSPC')
  expect(renames).toBe(1)
  expect(await readFile(path, 'utf8')).toBe('new')
  expect(await readdir(dir)).toEqual(['settings.json'])
})

test('player replacement removes old per-room overrides while retaining runtime playback state', async () => {
  const s = setup()
  s.store.setItem('player.volume.v1.88', '0.8'); s.store.setItem('player.open.v1', '[88]')
  await applyPreferenceImport(s.store, s.api, preferenceFile({ player: { ...DEFAULT_PLAYER_PREFERENCES, rooms: [{ roomId: 99, quality: 400 }] } }), ['player'], 'replace', async () => {})
  expect(s.store.getItem('player.volume.v1.88')).toBeNull()
  expect(s.store.getItem('player.qn.v1.99')).toBe('400')
  expect(s.store.getItem('player.open.v1')).toBe('[88]')
})

test('native file IO round trips UTF-8/BOM, rejects oversize and leaves no temporary files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-preferences-')); dirs.push(dir)
  const path = join(dir, 'settings.json'), file = preferenceFile({ favorites: [{ roomId: 123, name: '中文收藏' }] })
  await writePreferences(path, file, '0.2.5')
  expect((await readPreferences(path)).groups).toEqual(file.groups)
  expect((await readPreferences(path)).appVersion).toBe('0.2.5')
  await writeFile(path, '\uFEFF' + await readFile(path, 'utf8'))
  expect((await readPreferences(path)).groups).toEqual(file.groups)
  await writeFile(path, 'x'.repeat(PREFERENCES_MAX_BYTES + 1))
  await expect(readPreferences(path)).rejects.toThrow('2 MB')
  await writeFile(path, 'invalid json'); await expect(readPreferences(path)).rejects.toThrow('JSON')
  expect(await readdir(dir)).toEqual(['settings.json'])
})

test('duplicate import requests cannot overwrite the same transaction snapshot', async () => {
  const s = setup(), file = preferenceFile({ favorites: [] })
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), backupStarted = new Promise<void>(resolve => { started = resolve })
  const first = applyPreferenceImport(s.store, s.api, file, ['favorites'], 'replace', async () => { started(); await gate })
  await backupStarted
  await expect(applyPreferenceImport(s.store, s.api, file, ['favorites'], 'replace', async () => {})).rejects.toThrow('正在进行')
  release(); await first
  expect(s.store.getItem('favoriteRooms.v1')).toBe('[]')
  expect(s.store.getItem(TRANSFER_JOURNAL)).toBeNull()
})

test('atomic settings persistence preserves concurrent updates and reloads the complete configuration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-settings-')); dirs.push(dir)
  const path = join(dir, 'settings.json'), store = new SettingsStore(path)
  await Promise.all([store.update({ saveDanmaku: false }), store.update({ saveIntervalSeconds: 90 }), store.update({ playbackLimit: null })])
  const reloaded = new SettingsStore(path); await reloaded.load()
  expect(reloaded.get()).toEqual({ ...DEFAULT_SETTINGS, saveDanmaku: false, saveIntervalSeconds: 90, playbackLimit: null })
  expect(await readdir(dir)).toEqual(['settings.json'])
})

test('dynamics reminders and the favorites\' dynamics switch travel with the file; older files fall back to the default', async () => {
  const s = setup()
  const custom = { enabled: true, system: true, pollSeconds: 300, kinds: { video: true, draw: false, word: true, article: false, forward: true } }
  const file = preferenceFile({ general: { ...structuredClone(DEFAULT_SETTINGS), dynamicReminders: custom },
    favorites: [{ roomId: 7, name: '静音', dynamics: false }, { roomId: 8, name: '照常', dynamics: true } as never, { roomId: 9, name: '旧' }] })
  const parsed = sanitizePreferences(JSON.parse(JSON.stringify(file)))
  expect(parsed.groups.general!.dynamicReminders).toEqual(custom)
  // Only `false` is kept, so favorites saved before this switch keep their exact shape.
  expect(parsed.groups.favorites).toEqual([{ roomId: 7, name: '静音', dynamics: false }, { roomId: 8, name: '照常' }, { roomId: 9, name: '旧' }])
  await applyPreferenceImport(s.store, s.api, parsed, ['general', 'favorites'], 'replace', async () => {})
  expect(s.settings().dynamicReminders).toEqual(custom)
  expect(JSON.parse(s.store.getItem('favoriteRooms.v1')!)).toEqual(parsed.groups.favorites)
  expect(collectPreferences(s.store, s.settings()).groups.general!.dynamicReminders).toEqual(custom)

  // An export from before dynamics existed: no dynamicReminders at all. It imports, with the default filled in.
  const legacy = JSON.parse(JSON.stringify(preferenceFile({ general: structuredClone(DEFAULT_SETTINGS) })))
  delete legacy.groups.general.dynamicReminders
  const old = sanitizePreferences(legacy)
  expect(old.groups.general!.dynamicReminders).toEqual(DEFAULT_SETTINGS.dynamicReminders)
  await applyPreferenceImport(s.store, s.api, old, ['general'], 'replace', async () => {})
  expect(s.settings().dynamicReminders).toEqual(DEFAULT_SETTINGS.dynamicReminders)

  const injected = JSON.parse(JSON.stringify(file))
  injected.groups.general.dynamicReminders.token = 'secret'; injected.groups.general.dynamicReminders.kinds.cookie = 'secret'
  expect(JSON.stringify(sanitizePreferences(injected))).not.toContain('secret')
  for (const bad of [{ ...custom, pollSeconds: 30 }, { ...custom, kinds: { video: true } }, { ...custom, enabled: 'yes' }]) {
    expect(() => sanitizePreferences({ ...file, groups: { general: { ...DEFAULT_SETTINGS, dynamicReminders: bad } } })).toThrow('动态提醒')
  }
  expect(() => sanitizePreferences({ ...file, groups: { favorites: [{ roomId: 1, name: 'x', dynamics: 'off' }] } })).toThrow('收藏')
})

test('lottery filtering moves with the filters group and legacy filter files preserve the local switch', async () => {
  const s = setup()
  const filters = { blockedKeywords: [], blockedUsers: [], highlightKeywords: [], highlightUsers: [] }
  const replacement = preferenceFile({ filters: { ...filters, blockLotteryDanmaku: false } })
  await applyPreferenceImport(s.store, s.api, replacement, ['filters'], 'replace', async saved => {
    expect(saved.groups.filters?.blockLotteryDanmaku).toBe(true)
  })
  expect(s.updates).toEqual([{ blockLotteryDanmaku: false }])
  expect(collectPreferences(s.store, s.settings()).groups.filters?.blockLotteryDanmaku).toBe(false)

  const legacy = preferenceFile({ filters })
  for (const mode of ['merge', 'replace'] as const) {
    await applyPreferenceImport(s.store, s.api, legacy, ['filters'], mode, async () => {})
    expect(s.settings().blockLotteryDanmaku).toBe(false)
  }
  expect(s.updates).toHaveLength(1)

  const enable = preferenceFile({ filters: { ...filters, blockLotteryDanmaku: true } })
  await applyPreferenceImport(s.store, s.api, enable, ['filters'], 'merge', async () => {})
  expect(s.settings().blockLotteryDanmaku).toBe(true)
  expect(() => preferenceFile({ filters: { ...filters, blockLotteryDanmaku: 'false' as never } })).toThrow('屏蔽抽奖弹幕')

  const { blockLotteryDanmaku: _unsupported, ...legacyMain } = s.settings()
  const legacyApi = { ...s.api, get: async () => legacyMain as typeof DEFAULT_SETTINGS }
  expect(collectPreferences(s.store, await legacyApi.get()).groups.filters).toEqual(filters)
  await applyPreferenceImport(s.store, legacyApi, legacy, ['filters'], 'merge', async () => {})
  await expect(applyPreferenceImport(s.store, legacyApi, replacement, ['filters'], 'replace', async () => {
    throw Error('the unsupported setting should be caught before making a backup')
  })).rejects.toThrow('重启客户端')
})

test('favorite delivery exceptions survive transfer, while defaults and unknown fields stay out of storage', async () => {
  const s = setup()
  const favorites = [{ roomId: 1, name: '甲', live: false, appOnly: true, dynamics: false },
    { roomId: 2, name: '乙', live: true, appOnly: false, token: 'secret' }]
  const file = preferenceFile({ favorites })
  const parsed = sanitizePreferences(file)
  await applyPreferenceImport(s.store, s.api, parsed, ['favorites'], 'replace', async () => {})
  expect(collectPreferences(s.store, s.settings()).groups.favorites).toEqual([favorites[0], { roomId: 2, name: '乙' }])
  for (const bad of [{ live: 1 }, { appOnly: null }]) {
    expect(() => sanitizePreferences({ ...file, groups: { favorites: [{ ...favorites[0], ...bad }] } })).toThrow('收藏')
  }
})
