import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/main/settings'
import { HISTORY_KEEP_DAYS, MAX_HISTORY_KEEP_DAYS, validHistoryKeepDays } from '../src/shared/settings'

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
    await expect(store.update({ historyKeepDays: -3 })).rejects.toThrow('无效的设置')
    expect((await store.update({ historyKeepDays: 90 })).historyKeepDays).toBe(90)
    const again = new SettingsStore(file)
    await again.load()
    expect(again.get().historyKeepDays).toBe(90)
    expect((await again.update({ historyKeepDays: 0 })).historyKeepDays).toBe(0)
    expect(JSON.parse(await readFile(file, 'utf8')).historyKeepDays).toBe(0)
  } finally { await rm(dir, { recursive: true, force: true }) }
})