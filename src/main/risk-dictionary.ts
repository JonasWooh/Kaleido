import { copyFile, readFile, rm } from 'node:fs/promises'
import { DEFAULT_RISK_DICTIONARY, normalizeDictionary, type RiskDictionary } from '../shared/textPlan'
import { atomicWrite, retryWhileHeld } from './atomic-file'

export class RiskDictionaryStore {
  /** Always a normalized (frozen) dictionary: handed out as it is, and the risk worker keeps it until it changes. */
  private value = normalizeDictionary(DEFAULT_RISK_DICTIONARY)
  private saving = false
  /** The file was there but not taken in (damaged, or locked at start): it is copied aside before anything replaces it. */
  private keepAside = false
  constructor(private readonly file: string) {}
  /** `<file>.bad`: what a damaged dictionary file held. One copy, the latest. */
  get backupFile(): string { return `${this.file}.bad` }
  async load(): Promise<void> {
    // Left by versions before 2026-12-17, which saved through a fixed temporary name.
    void rm(`${this.file}.tmp`, { force: true }).catch(() => {})
    let text: string
    // Antivirus or the indexer may hold it for a moment at start; giving up at once would set the user's words aside.
    try { text = await retryWhileHeld(() => readFile(this.file, 'utf8')) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      console.warn('[risk dictionary] unreadable, using defaults', error)
      this.keepAside = true
      return
    }
    try { this.value = normalizeDictionary(JSON.parse(text)) }
    catch (error) {
      console.warn('[risk dictionary] damaged, using defaults', error)
      this.keepAside = true
      await this.setAside().catch(failure => console.warn('[risk dictionary] backup failed', failure))
    }
  }
  /** Copied, not moved: the file stays as it was until the user saves, so a start that cannot copy loses nothing either. */
  private async setAside(): Promise<void> {
    try { await retryWhileHeld(() => copyFile(this.file, this.backupFile)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    this.keepAside = false
  }
  /**
   * The same frozen object until the next save: no copy of a dictionary that may hold a hundred thousand words for
   * every 独轮车 send and every preview, and the risk worker recognises it (`RiskPlannerService`) without receiving it again.
   */
  get(): RiskDictionary { return this.value }
  async update(value: RiskDictionary): Promise<RiskDictionary> {
    const next = normalizeDictionary(value)
    if (this.saving) throw new Error('词典正在保存，请稍后重试')
    this.saving = true
    try {
      if (this.keepAside) await this.setAside().catch(error => { console.warn('[risk dictionary] backup failed', error); throw new Error('原词典文件无法备份，未保存') })
      await atomicWrite(this.file, JSON.stringify(next, null, 2))
      this.value = next
      return this.get()
    } finally { this.saving = false }
  }
}
