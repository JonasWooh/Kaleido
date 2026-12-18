// Files that hold what the user cannot get back easily are written whole and survive a file briefly held by antivirus or
// the search indexer (atomic-file.ts). The login file's case is in ipc-handler.test.ts, which stands in for Electron.
import { expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWrite, retryWhileHeld } from '../src/main/atomic-file'
import { RiskDictionaryStore } from '../src/main/risk-dictionary'
import { DEFAULT_RISK_DICTIONARY } from '../src/shared/textPlan'

const folder = (): string => mkdtempSync(join(tmpdir(), 'kaleido-disk-'))
/** Read-only for a moment, as a scanner holding the file looks to a rename on Windows (EPERM), then free again. */
function holdBriefly(file: string, ms = 150): Promise<void> {
  chmodSync(file, 0o444)
  return new Promise(resolve => setTimeout(() => { chmodSync(file, 0o666); resolve() }, ms))
}

test('bytes are written as they are, and no temporary file is left behind', async () => {
  const dir = folder(), file = join(dir, 'nested', 'session.bin')
  try {
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x41])
    await atomicWrite(file, bytes, { mode: 0o600 })
    expect(readFileSync(file).equals(bytes)).toBe(true)
    await atomicWrite(file, '文字')
    expect(readFileSync(file, 'utf8')).toBe('文字')
    expect(readdirSync(join(dir, 'nested'))).toEqual(['session.bin'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test.skipIf(process.platform !== 'win32')('a dictionary saved while the file is briefly held is saved', async () => {
  const dir = folder(), file = join(dir, 'risk-dictionary.json')
  try {
    const store = new RiskDictionaryStore(file); await store.load()
    await store.update({ ...DEFAULT_RISK_DICTIONARY, words: ['第一'] })
    const freed = holdBriefly(file)
    await store.update({ ...DEFAULT_RISK_DICTIONARY, words: ['第二'] })
    await freed
    expect(JSON.parse(readFileSync(file, 'utf8')).words).toEqual(['第二'])
  } finally { chmodSync(file, 0o666); rmSync(dir, { recursive: true, force: true }) }
})

test('a file held for a moment is tried again; other errors and a lasting hold are not hidden', async () => {
  const waits: number[] = [], wait = async (ms: number) => { waits.push(ms) }
  const busy = (code: string) => Object.assign(new Error(code), { code })
  let calls = 0
  expect(await retryWhileHeld(async () => { if (calls++ < 2) throw busy('EBUSY'); return 'read' }, wait)).toBe('read')
  expect(waits).toEqual([50, 100])
  await expect(retryWhileHeld(async () => { throw busy('ENOENT') }, wait)).rejects.toMatchObject({ code: 'ENOENT' })
  waits.length = 0
  await expect(retryWhileHeld(async () => { throw busy('EACCES') }, wait)).rejects.toThrow('EACCES')
  expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1100)
})

test('the fixed-name temporary files older versions could leave are removed at start', async () => {
  const dir = folder(), file = join(dir, 'risk-dictionary.json')
  try {
    writeFileSync(`${file}.tmp`, '{}')
    await new RiskDictionaryStore(file).load()
    for (let i = 0; i < 50 && existsSync(`${file}.tmp`); i++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(readdirSync(dir)).toEqual([])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a damaged dictionary is copied aside before defaults are used, and saving does not lose it', async () => {
  const warn = console.warn
  console.warn = () => {}
  const dir = folder(), file = join(dir, 'risk-dictionary.json')
  try {
    const damaged = '{"words":["自定义词", "白名单'
    writeFileSync(file, damaged)
    const store = new RiskDictionaryStore(file); await store.load()
    expect(store.get()).toEqual(DEFAULT_RISK_DICTIONARY)
    expect(readFileSync(`${file}.bad`, 'utf8')).toBe(damaged)
    // Nothing is replaced until the user saves; the copy stays after that.
    expect(readFileSync(file, 'utf8')).toBe(damaged)
    await store.update({ ...DEFAULT_RISK_DICTIONARY, words: ['新词'] })
    expect(JSON.parse(readFileSync(file, 'utf8')).words).toEqual(['新词'])
    expect(readFileSync(`${file}.bad`, 'utf8')).toBe(damaged)
    // A file that passes JSON but not the dictionary's rules is kept the same way.
    writeFileSync(file, JSON.stringify({ ...DEFAULT_RISK_DICTIONARY, words: ['***'] }))
    const invalid = new RiskDictionaryStore(file); await invalid.load()
    expect(invalid.get()).toEqual(DEFAULT_RISK_DICTIONARY)
    expect(JSON.parse(readFileSync(`${file}.bad`, 'utf8')).words).toEqual(['***'])
    // No file at all is the ordinary first start: nothing to copy.
    const fresh = new RiskDictionaryStore(join(dir, 'none.json')); await fresh.load()
    expect(existsSync(join(dir, 'none.json.bad'))).toBe(false)
  } finally { console.warn = warn; rmSync(dir, { recursive: true, force: true }) }
})
