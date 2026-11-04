import { readFile, writeFile, rename } from 'node:fs/promises'
import { DEFAULT_RISK_DICTIONARY, normalizeDictionary, type RiskDictionary } from '../shared/textPlan'

export class RiskDictionaryStore {
  private value = DEFAULT_RISK_DICTIONARY
  private saving = false
  constructor(private readonly file: string) {}
  async load(): Promise<void> {
    try { this.value = normalizeDictionary(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[risk dictionary] using defaults', error) }
  }
  get(): RiskDictionary { return structuredClone(this.value) }
  async update(value: RiskDictionary): Promise<RiskDictionary> {
    const next = normalizeDictionary(value)
    if (this.saving) throw new Error('词典正在保存，请稍后重试')
    this.saving = true
    try {
      await writeFile(`${this.file}.tmp`, JSON.stringify(next, null, 2), 'utf8')
      await rename(`${this.file}.tmp`, this.file)
      this.value = next
      return this.get()
    } finally { this.saving = false }
  }
}
