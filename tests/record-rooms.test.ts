import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/main/settings'
import { archivesRoom, recordsRoom, validRecordRooms, withRoomRecording } from '../src/shared/settings'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })
async function store() {
  const dir = await mkdtemp(join(tmpdir(), 'record-rooms-')); dirs.push(dir)
  const file = join(dir, 'settings.json'), settings = new SettingsStore(file)
  await settings.load()
  return { settings, file }
}

test('a room records by its own choice, otherwise by the all-rooms switch', () => {
  expect(recordsRoom({ saveDanmaku: false }, 1)).toBe(false)
  expect(recordsRoom({ saveDanmaku: false, recordRooms: { 1: true } }, 1)).toBe(true)
  expect(recordsRoom({ saveDanmaku: true, recordRooms: { 1: false } }, 1)).toBe(false)
  expect(recordsRoom({ saveDanmaku: true, recordRooms: { 1: false } }, 2)).toBe(true)
  expect(recordsRoom(undefined, 1)).toBe(false)
  // Only exceptions are kept: a choice equal to the switch is dropped.
  expect(withRoomRecording({ saveDanmaku: false, recordRooms: { 1: true } }, 2, true)).toEqual({ 1: true, 2: true })
  expect(withRoomRecording({ saveDanmaku: false, recordRooms: { 1: true } }, 1, false)).toEqual({})
  for (const bad of [null, [], { x: true }, { 0: true }, { 1: 'yes' }, Object.fromEntries(Array.from({ length: 501 }, (_, i) => [i + 1, true]))]) expect(validRecordRooms(bad)).toBe(false)
  expect(validRecordRooms({ 21452505: true, 1: false })).toBe(true)
})

test('a room open in the monitor wall only is never archived, whatever the switches say', () => {
  const wallOnly = new Set([2])
  expect(archivesRoom({ saveDanmaku: true }, 1, wallOnly)).toBe(true)
  expect(archivesRoom({ saveDanmaku: true }, 2, wallOnly)).toBe(false)
  expect(archivesRoom({ saveDanmaku: false, recordRooms: { 2: true } }, 2, wallOnly)).toBe(false)
  // Given a column, it follows the switches like any room.
  expect(archivesRoom({ saveDanmaku: false, recordRooms: { 2: true } }, 2, new Set())).toBe(true)
})

test('one room is switched on its own, quick toggles of several rooms all land, and it is kept across restarts', async () => {
  const { settings, file } = await store()
  await Promise.all([settings.recordRoom(1, true), settings.recordRoom(2, true), settings.recordRoom(3, true)])
  expect(settings.get().recordRooms).toEqual({ 1: true, 2: true, 3: true })
  await settings.recordRoom(2, false)
  expect(settings.get().recordRooms).toEqual({ 1: true, 3: true })
  const reopened = new SettingsStore(file); await reopened.load()
  expect(reopened.get().recordRooms).toEqual({ 1: true, 3: true })
  for (const [roomId, on] of [[0, true], [1.5, true], ['1', true], [1, 'yes']] as const) await expect(settings.recordRoom(roomId, on)).rejects.toThrow()
  // The returned copy cannot change the stored one.
  settings.get().recordRooms![9] = true
  expect(settings.get().recordRooms).toEqual({ 1: true, 3: true })
})

test('flipping the all-rooms switch applies to every room again; saving it unchanged keeps the exceptions', async () => {
  const { settings, file } = await store()
  await settings.recordRoom(1, true)
  await settings.update({ saveDanmaku: false, saveIntervalSeconds: 30 })
  expect(settings.get().recordRooms).toEqual({ 1: true })
  await settings.update({ saveDanmaku: true })
  expect(settings.get().saveDanmaku).toBe(true)
  expect(settings.get().recordRooms).toBeUndefined()
  expect(recordsRoom(settings.get(), 1)).toBe(true)
  await settings.recordRoom(5, false)
  expect(recordsRoom(settings.get(), 5)).toBe(false)
  expect(recordsRoom(settings.get(), 6)).toBe(true)
  await expect(settings.update({ recordRooms: { x: true } as never })).rejects.toThrow()
  // A damaged stored map is ignored, the rest of the settings kept.
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), recordRooms: { 1: 'yes' } }))
  const reopened = new SettingsStore(file); await reopened.load()
  expect(reopened.get().saveDanmaku).toBe(true)
  expect(reopened.get().recordRooms).toBeUndefined()
})

test('lottery filtering defaults on for old settings and keeps a saved off choice across restart', async () => {
  const { settings, file } = await store()
  expect(settings.blockLotteryDanmaku).toBe(true)
  await writeFile(file, JSON.stringify({ saveDanmaku: true }))
  const upgraded = new SettingsStore(file); await upgraded.load()
  expect(upgraded.get()).toMatchObject({ saveDanmaku: true, blockLotteryDanmaku: true })
  await upgraded.update({ blockLotteryDanmaku: false })
  expect(upgraded.blockLotteryDanmaku).toBe(false)
  for (const value of [null, undefined, 'false']) {
    await expect(upgraded.update({ blockLotteryDanmaku: value as never })).rejects.toThrow()
  }
  const reopened = new SettingsStore(file); await reopened.load()
  expect(reopened.get()).toMatchObject({ saveDanmaku: true, blockLotteryDanmaku: false })
})
