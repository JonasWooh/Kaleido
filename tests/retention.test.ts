import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/main/settings'
import { HISTORY_KEEP_DAYS, MAX_HISTORY_KEEP_DAYS, keepChangeRemoves, keepDaysFor, validHistoryKeepDays, validHistoryKeepRooms, withRoomKeepDays } from '../src/shared/settings'

test('the keep-for limit is off by default, validated, and kept across restarts', async () => {
  expect(HISTORY_KEEP_DAYS[0]).toBe(0)
  for (const days of [...HISTORY_KEEP_DAYS, 1, MAX_HISTORY_KEEP_DAYS]) expect(validHistoryKeepDays(days)).toBe(true)
  for (const bad of [-1, 1.5, MAX_HISTORY_KEEP_DAYS + 1, '30', null, NaN]) expect(validHistoryKeepDays(bad)).toBe(false)
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-keep-'))
  try {
    const file = join(dir, 'settings.json')
    const store = new SettingsStore(file)
    await store.load()
    // Nothing is ever removed unless the user chose a limit.
    expect(store.get().historyKeepDays).toBeUndefined()
    await expect(store.update({ historyKeepDays: -3 })).rejects.toThrow('部分设置项数值超出范围')
    expect((await store.update({ historyKeepDays: 90 })).historyKeepDays).toBe(90)
    const again = new SettingsStore(file)
    await again.load()
    expect(again.get().historyKeepDays).toBe(90)
    expect((await again.update({ historyKeepDays: 0 })).historyKeepDays).toBe(0)
    expect(JSON.parse(await readFile(file, 'utf8')).historyKeepDays).toBe(0)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
test('a room may have a limit of its own, kept across restarts and merged one room at a time', async () => {
  expect(keepDaysFor({ historyKeepDays: 90, historyKeepRooms: { 1: 0, 2: 30 } }, 1)).toBe(0)
  expect(keepDaysFor({ historyKeepDays: 90, historyKeepRooms: { 1: 0, 2: 30 } }, 2)).toBe(30)
  expect(keepDaysFor({ historyKeepDays: 90, historyKeepRooms: { 1: 0 } }, 3)).toBe(90)
  expect(keepDaysFor({}, 3)).toBe(0)
  expect(withRoomKeepDays({ historyKeepRooms: { 1: 0 } }, 2, 30)).toEqual({ 1: 0, 2: 30 })
  expect(withRoomKeepDays({ historyKeepRooms: { 1: 0, 2: 30 } }, 1, undefined)).toEqual({ 2: 30 })
  // Only a change that takes records away is worth asking about.
  expect([[0, 30], [90, 30], [30, 90], [30, 0], [30, 30], [0, 0]].map(([a, b]) => keepChangeRemoves(a, b))).toEqual([true, true, false, false, false, false])
  for (const bad of [{ x: 30 }, { 1: -1 }, { 1: 1.5 }, { 0: 30 }, [], null, { 1: '30' }]) expect(validHistoryKeepRooms(bad)).toBe(false)
  expect(validHistoryKeepRooms({ 1: 0, 22: 365 })).toBe(true)
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-keep-rooms-'))
  try {
    const file = join(dir, 'settings.json'), store = new SettingsStore(file)
    await store.load()
    expect(store.get().historyKeepRooms).toBeUndefined()
    await Promise.all([store.keepRoom(1, 0), store.keepRoom(2, 30), store.keepRoom(3, 90)])
    expect(store.get().historyKeepRooms).toEqual({ 1: 0, 2: 30, 3: 90 })
    expect((await store.keepRoom(2, null)).historyKeepRooms).toEqual({ 1: 0, 3: 90 })
    for (const [room, days] of [[0, 30], [1.5, 30], ['1', 30], [1, -1], [1, 1.5], [1, undefined]] as const) await expect(store.keepRoom(room, days)).rejects.toThrow('无效的保留期限')
    // Changing the limit for every room leaves the exceptions alone.
    expect((await store.update({ historyKeepDays: 180 })).historyKeepRooms).toEqual({ 1: 0, 3: 90 })
    await expect(store.update({ historyKeepRooms: { 1: -5 } })).rejects.toThrow('部分设置项数值超出范围')
    store.get().historyKeepRooms![9] = 1
    const again = new SettingsStore(file)
    await again.load()
    expect(again.get().historyKeepRooms).toEqual({ 1: 0, 3: 90 })
    await again.keepRoom(1, null); await again.keepRoom(3, null)
    expect(again.get().historyKeepRooms).toBeUndefined()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
