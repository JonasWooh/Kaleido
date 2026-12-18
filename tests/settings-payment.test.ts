import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/main/settings'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

test('retired SC amount option is ignored on load, rejected on update and dropped on the next save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-sc-settings-'))
  try {
    const file = join(dir, 'settings.json')
    const store = new SettingsStore(file)
    expect(store.get()).not.toHaveProperty('scAnyAmount')
    const kept = { ...DEFAULT_SETTINGS, checkUpdates: false, recordRooms: { 123: true }, saveIntervalSeconds: 90 }
    await writeFile(file, JSON.stringify({ ...kept, scAnyAmount: true }))
    await store.load()
    expect(store.get()).toEqual(kept)
    await expect(store.update({ scAnyAmount: true } as never)).rejects.toThrow('部分设置项数值超出范围')
    const saved = await store.update({ historyKeepDays: 30 })
    expect(saved).toEqual({ ...kept, historyKeepDays: 30 })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(saved)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
