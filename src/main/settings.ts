import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AppSettings } from '@shared/types'
import { DEFAULT_SETTINGS, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '../shared/settings'

const DEFAULTS = DEFAULT_SETTINGS

export class SettingsStore {
  private current: AppSettings = { ...DEFAULTS }
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8')) as Partial<AppSettings>
      if (typeof stored.saveDanmaku === 'boolean') this.current.saveDanmaku = stored.saveDanmaku
      if (this.validInterval(stored.saveIntervalSeconds)) this.current.saveIntervalSeconds = stored.saveIntervalSeconds!
    } catch {
      // Missing or unreadable: keep defaults.
    }
  }

  get(): AppSettings {
    return { ...this.current }
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    if (!patch || typeof patch !== 'object' ||
      (patch.saveDanmaku !== undefined && typeof patch.saveDanmaku !== 'boolean') ||
      (patch.saveIntervalSeconds !== undefined && !this.validInterval(patch.saveIntervalSeconds)) ||
      Object.keys(patch).some((key) => !['saveDanmaku', 'saveIntervalSeconds'].includes(key))) throw new Error('无效的本地记录设置（保存间隔须为 5–300 秒的整数）')
    let next: AppSettings
    const write = this.writeQueue
      .catch(() => {})
      .then(async () => {
        next = { ...this.current, ...patch }
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(this.file, JSON.stringify(next, null, 2), 'utf8')
        this.current = next
      })
    this.writeQueue = write
    await write
    return next!
  }

  private validInterval(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= MIN_SAVE_INTERVAL_SECONDS && value <= MAX_SAVE_INTERVAL_SECONDS
  }
}
