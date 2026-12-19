import { afterEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { prepareRecords, recordsToStage, requestRecordsFolder, stageRecords, startRecords, storageUsage } from '../src/main/storage'

const made: string[] = []
afterEach(() => { for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const folder = (): string => { const dir = fs.mkdtempSync(join(tmpdir(), 'kaleido-storage-')); made.push(dir); return dir }
const db = (dir: string, body = 'main'): void => { fs.writeFileSync(join(dir, 'history.sqlite'), body); fs.writeFileSync(join(dir, 'history.sqlite-wal'), 'wal'); fs.writeFileSync(join(dir, 'history.sqlite-shm'), 'shm') }
const parts = (dir: string): string[] => fs.readdirSync(dir).filter(name => name.startsWith('history.sqlite')).sort()
const ALL = ['history.sqlite', 'history.sqlite-shm', 'history.sqlite-wal']
/** As if the chosen folder were on another volume: a rename across volumes is refused and the files are copied. */
const otherVolume = (extra: Partial<typeof fs> = {}): typeof fs => ({ ...fs,
  renameSync: (from: fs.PathLike, to: fs.PathLike) => { if (dirname(String(from)) !== dirname(String(to))) throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); fs.renameSync(from, to) }, ...extra }) as typeof fs

test('without a chosen folder the records stay in the data folder and nothing is written', () => {
  const data = folder()
  expect(prepareRecords(data)).toEqual({ file: join(data, 'history.sqlite') })
  expect(fs.readdirSync(data)).toEqual([])
})

test('a chosen folder waits for the next start, then the database moves there whole and back again', () => {
  const data = folder(), chosen = folder()
  db(data)
  const now = prepareRecords(data)
  const asked = requestRecordsFolder(data, chosen, now)
  expect(asked).toEqual({ file: join(data, 'history.sqlite'), pending: chosen })
  expect(parts(data)).toEqual(ALL)

  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(parts(chosen)).toEqual(ALL); expect(parts(data)).toEqual([])
  expect(fs.readFileSync(join(chosen, 'history.sqlite-wal'), 'utf8')).toBe('wal')
  // Settled: the next start finds them there without moving anything.
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })

  const back = requestRecordsFolder(data, undefined, prepareRecords(data))
  expect(back.pending).toBe(data)
  expect(prepareRecords(data)).toEqual({ file: join(data, 'history.sqlite') })
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
})

test('across volumes the files are copied, and the old ones go only after every part arrived', () => {
  const data = folder(), chosen = folder()
  db(data, 'x'.repeat(5000))
  requestRecordsFolder(data, chosen, prepareRecords(data))
  expect(prepareRecords(data, otherVolume())).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(parts(chosen)).toEqual(ALL); expect(parts(data)).toEqual([])
  expect(fs.statSync(join(chosen, 'history.sqlite')).size).toBe(5000)
})

test('a move that fails half way leaves the records whole where they were and says so', () => {
  const data = folder(), chosen = folder()
  db(data)
  requestRecordsFolder(data, chosen, prepareRecords(data))
  let copies = 0
  const failing = otherVolume({ copyFileSync: ((from: fs.PathLike, to: fs.PathLike) => { if (++copies === 2) throw new Error('磁盘已满'); fs.copyFileSync(from, to) }) as typeof fs.copyFileSync })
  const place = prepareRecords(data, failing)
  expect(place.file).toBe(join(data, 'history.sqlite'))
  expect(place.pending).toBe(chosen)
  expect(place.problem).toContain('磁盘已满')
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
  // The same request is tried again at the next start.
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
})

test('the copying of a move runs ahead, off the main thread, and the move then only publishes it', async () => {
  const data = folder(), chosen = folder()
  db(data, 'x'.repeat(5000))
  expect(recordsToStage(data)).toBeUndefined()
  expect(await stageRecords(data)).toBeUndefined()
  requestRecordsFolder(data, chosen, prepareRecords(data))
  expect(recordsToStage(data)).toEqual({ from: data, to: chosen })
  let copies = 0
  const staged = await stageRecords(data, fs, async (from, to) => { copies++; await fs.promises.copyFile(from, to) })
  expect(staged).toBe(true)
  expect(copies).toBe(3)
  // Nothing has moved yet: a run that ends here still has the records where they were.
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
  const noCopy = { ...fs, copyFileSync: (() => { throw new Error('copied twice') }) as typeof fs.copyFileSync } as typeof fs
  expect(prepareRecords(data, otherVolume(noCopy), staged)).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(parts(chosen)).toEqual(ALL); expect(parts(data)).toEqual([])
  expect(fs.statSync(join(chosen, 'history.sqlite')).size).toBe(5000)
  expect(fs.readFileSync(join(chosen, 'history.sqlite-wal'), 'utf8')).toBe('wal')
  // Settled: nothing left to copy at the next start.
  expect(recordsToStage(data)).toBeUndefined()
})

test('a copy that fails ahead of the move leaves the records whole where they were and says so', async () => {
  const data = folder(), chosen = folder()
  db(data)
  requestRecordsFolder(data, chosen, prepareRecords(data))
  let copies = 0
  const staged = await stageRecords(data, fs, async (from, to) => { if (++copies === 2) throw new Error('磁盘已满'); await fs.promises.copyFile(from, to) })
  expect(staged).toBeInstanceOf(Error)
  const place = prepareRecords(data, fs, staged)
  expect(place.file).toBe(join(data, 'history.sqlite'))
  expect(place.pending).toBe(chosen)
  expect(place.problem).toContain('磁盘已满')
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
  // Tried again at the next start.
  expect(await stageRecords(data)).toBe(true)
  expect(prepareRecords(data, fs, true)).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(parts(chosen)).toEqual(ALL)
})

test('a move an earlier run left half done is not copied ahead: the start finishes it as before', () => {
  const { data } = interruptedMove()
  expect(recordsToStage(data)).toBeUndefined()
})

test('a database already in the chosen folder is never overwritten', () => {
  const data = folder(), chosen = folder(), other = folder()
  db(data, 'mine'); db(other, 'someone else')
  expect(() => requestRecordsFolder(data, other, prepareRecords(data))).toThrow('已有记录文件')
  // It appeared there after the folder was chosen.
  requestRecordsFolder(data, chosen, prepareRecords(data)); db(chosen, 'appeared later')
  const place = prepareRecords(data)
  expect(place.file).toBe(join(data, 'history.sqlite'))
  expect(place.problem).toContain('未覆盖')
  expect(fs.readFileSync(join(chosen, 'history.sqlite'), 'utf8')).toBe('appeared later')
  expect(fs.readFileSync(join(data, 'history.sqlite'), 'utf8')).toBe('mine')
})

const without = (gone: string): typeof fs => ({ ...fs, mkdirSync: ((path: fs.PathLike, options?: fs.MakeDirectoryOptions) => { if (String(path) === gone) throw new Error('ENOENT'); return fs.mkdirSync(path, options) }) as typeof fs.mkdirSync }) as typeof fs

test('when the chosen folder is gone (a drive not connected) this run saves beside the records and they are taken in later', () => {
  const data = folder(), chosen = folder()
  db(data)
  requestRecordsFolder(data, chosen, prepareRecords(data)); prepareRecords(data)
  const place = prepareRecords(data, without(chosen))
  // Not under the records' own name: nothing later mistakes it for them.
  expect(place.file).toBe(join(data, 'history-offline.sqlite'))
  expect(place.problem).toContain('不可用')
  expect(parts(chosen)).toEqual(ALL)
  // Connected again with nothing saved meanwhile: the records there are used, untouched.
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
  // Connected again after messages were saved meanwhile: they are handed over to be taken in.
  fs.writeFileSync(place.file, 'saved while away')
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite'), absorb: [place.file] })
  // Going back to the default place is not blocked by them, and they are taken in there instead.
  expect(requestRecordsFolder(data, undefined, prepareRecords(data)).pending).toBe(data)
  expect(prepareRecords(data)).toEqual({ file: join(data, 'history.sqlite'), absorb: [place.file] })
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
})

test('a database an older version left in the data folder during such a run is taken in too', () => {
  const data = folder(), chosen = folder()
  db(data)
  requestRecordsFolder(data, chosen, prepareRecords(data)); prepareRecords(data)
  db(data, 'saved while away, by an older version')
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite'), absorb: [join(data, 'history.sqlite')] })
})

test('asked back to the default place while the drive is away: nothing is settled until the records can be moved', () => {
  const data = folder(), chosen = folder()
  db(data)
  requestRecordsFolder(data, chosen, prepareRecords(data)); prepareRecords(data)
  const away = prepareRecords(data, without(chosen))
  expect(requestRecordsFolder(data, undefined, away, without(chosen)).pending).toBe(data)
  const place = prepareRecords(data, without(chosen))
  expect(place.file).toBe(join(data, 'history-offline.sqlite'))
  expect(place.pending).toBe(data)
  expect(place.problem).toContain('迁移未执行')
  // The drive is back: the records move as asked.
  expect(prepareRecords(data)).toEqual({ file: join(data, 'history.sqlite') })
  expect(parts(data)).toEqual(ALL); expect(parts(chosen)).toEqual([])
})

test('the start asks a folder that is gone once, not again to place the records after deciding there is nothing to copy', () => {
  const data = folder(), chosen = folder()
  db(data)
  let asked = 0
  // A network share that is gone answers each question only after its timeout.
  const gone = { ...fs, mkdirSync: ((path: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
    if (String(path) === chosen) { asked++; throw new Error('ETIMEDOUT') }
    return fs.mkdirSync(path, options)
  }) as typeof fs.mkdirSync } as typeof fs
  // A move to it is waiting: the records stay where they are.
  requestRecordsFolder(data, chosen, prepareRecords(data))
  const toGone = startRecords(data, gone)
  expect('place' in toGone && toGone.place).toMatchObject({ file: join(data, 'history.sqlite'), pending: chosen })
  expect(asked).toBe(1)
  // Back: the copy goes ahead, and it is what the copying is handed.
  expect(startRecords(data)).toEqual({ stage: { from: data, to: chosen } })
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
  // A move away from it: this run saves beside the records, after one question.
  requestRecordsFolder(data, undefined, prepareRecords(data)); asked = 0
  const fromGone = startRecords(data, gone)
  expect('place' in fromGone && fromGone.place).toMatchObject({ file: join(data, 'history-offline.sqlite'), pending: data })
  expect(asked).toBe(1)
})

test('when the records moved but the new place could not be noted, this run still uses them where they are', () => {
  const data = folder(), chosen = folder()
  db(data, 'mine')
  requestRecordsFolder(data, chosen, prepareRecords(data))
  const noNote = { ...fs, writeFileSync: (() => { throw new Error('磁盘已满') }) as unknown as typeof fs.writeFileSync } as typeof fs
  const place = prepareRecords(data, noNote)
  expect(place.file).toBe(join(chosen, 'history.sqlite'))
  expect(place.pending).toBeUndefined()
  expect(place.problem).toContain('磁盘已满')
  expect(fs.readFileSync(place.file, 'utf8')).toBe('mine')
  expect(parts(data)).toEqual([])
  // The next start finds nothing left to move and settles.
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(prepareRecords(data)).toEqual({ file: join(chosen, 'history.sqlite') })
  expect(fs.readFileSync(join(chosen, 'history.sqlite'), 'utf8')).toBe('mine')
})

for (const mode of ['same volume', 'cross volume', 'legacy split', 'cancel before publish']) {
  test(`a restart recovers both committed WAL records: ${mode}`, () => {
    const live = folder(), data = folder(), chosen = folder(), name = 'history.sqlite'
    const db = new Database(join(live, name), { create: true })
    try {
      db.exec('PRAGMA journal_mode=WAL; CREATE TABLE records(n); INSERT INTO records VALUES (1); PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO records VALUES (2)')
      for (const part of ALL) fs.copyFileSync(join(live, part), join(data, part))
    } finally { db.close() }
    requestRecordsFolder(data, chosen, prepareRecords(data))
    if (mode === 'legacy split') fs.renameSync(join(data, name), join(chosen, name))
    else {
      const io = mode === 'cross volume' ? otherVolume() : fs
      const interrupted = { ...io, renameSync(from: fs.PathLike, to: fs.PathLike) {
        if (String(to) === join(chosen, name)) throw new Error('interrupt')
        io.renameSync(from, to)
      } }
      const failed = prepareRecords(data, interrupted)
      expect(failed.file).toBe(join(data, 'history-offline.sqlite'))
      if (mode === 'cancel before publish') requestRecordsFolder(data, undefined, failed)
    }
    const result = prepareRecords(data)
    expect(result.file).toBe(join(mode === 'cancel before publish' ? data : chosen, name))
    const recovered = new Database(result.file)
    try { expect(recovered.query('SELECT n FROM records ORDER BY n').all()).toEqual([{ n: 1 }, { n: 2 }]) }
    finally { recovered.close() }
  })
}

function interruptedMove() {
  const data = folder(), chosen = folder(), source = join(data, 'history.sqlite'), target = join(chosen, 'history.sqlite')
  db(data, 'original')
  requestRecordsFolder(data, chosen, prepareRecords(data))
  const failed = prepareRecords(data, { ...fs, renameSync(from, to) {
    if (String(to) === target) throw new Error('interrupt')
    fs.renameSync(from, to)
  } })
  expect(failed.problem).toContain('interrupt')
  expect(fs.readFileSync(source + '.moving', 'utf8')).toBe('original')
  return { data, chosen, source, target, failed }
}

test('cancelling an interrupted move restores the source before reuse and leaves the next move safe', () => {
  const { data, chosen, source, target, failed } = interruptedMove()
  fs.writeFileSync(failed.file, 'saved while moving')
  requestRecordsFolder(data, undefined, failed)
  expect(prepareRecords(data)).toEqual({ file: source, absorb: [failed.file] })
  expect(parts(data)).toEqual(ALL)
  expect(fs.readFileSync(source, 'utf8')).toBe('original')
  fs.appendFileSync(source, ' + new')
  requestRecordsFolder(data, chosen, prepareRecords(data))
  expect(prepareRecords(data).file).toBe(target)
  expect(fs.readFileSync(target, 'utf8')).toBe('original + new')
  expect(fs.readFileSync(target + '-wal', 'utf8')).toBe('wal')
})

test('an interrupted move may be redirected without leaving the records in the first folder', () => {
  const { data, failed } = interruptedMove(), other = folder()
  requestRecordsFolder(data, other, failed)
  const next = prepareRecords(data)
  expect(next).toEqual({ file: join(other, 'history.sqlite') })
  expect(fs.readFileSync(next.file, 'utf8')).toBe('original')
  expect(fs.readFileSync(next.file + '-wal', 'utf8')).toBe('wal')
})

test('a failed rollback preserves the pending move, and a legacy cancellation recovers its original', () => {
  const { data, chosen, source, failed } = interruptedMove()
  const locked = { ...fs, renameSync() { throw new Error('locked') } }
  expect(() => requestRecordsFolder(data, undefined, failed, locked)).toThrow('locked')
  expect(JSON.parse(fs.readFileSync(join(data, 'records-location.json'), 'utf8')).directory).toBe(chosen)
  fs.writeFileSync(join(data, 'records-location.json'), '{}')
  expect(prepareRecords(data).file).toBe(source)
  expect(fs.readFileSync(source, 'utf8')).toBe('original')
})

test('an existing source beside a retired database cannot overwrite it on the next move', () => {
  const { data, source } = interruptedMove()
  fs.writeFileSync(source, 'newer')
  expect(prepareRecords(data).problem).toContain('未覆盖')
  expect(fs.readFileSync(source + '.moving', 'utf8')).toBe('original')
  expect(fs.readFileSync(source, 'utf8')).toBe('newer')
})

test('a new database in the destination of an interrupted move cannot displace the original', () => {
  const { data, chosen, source, target } = interruptedMove()
  db(chosen, 'foreign')
  fs.writeFileSync(target + '-wal', 'foreign WAL')
  const conflict = prepareRecords(data)
  expect(conflict.problem).toContain('未覆盖')
  expect(fs.readFileSync(target, 'utf8')).toBe('foreign')
  expect(fs.readFileSync(target + '-wal', 'utf8')).toBe('foreign WAL')
  requestRecordsFolder(data, undefined, conflict)
  expect(prepareRecords(data).file).toBe(source)
  expect(fs.readFileSync(source, 'utf8')).toBe('original')
  expect(fs.readFileSync(source + '-wal', 'utf8')).toBe('wal')
})

test('only a real, writable folder can be chosen', () => {
  const data = folder()
  const now = prepareRecords(data)
  expect(() => requestRecordsFolder(data, 'relative\\path', now)).toThrow('文件夹')
  expect(() => requestRecordsFolder(data, 5 as unknown as string, now)).toThrow('文件夹')
  const locked = { ...fs, accessSync: () => { throw new Error('EACCES') } } as unknown as typeof fs
  expect(() => requestRecordsFolder(data, folder(), now, locked)).toThrow('无法写入')
  expect(fs.existsSync(join(data, 'records-location.json'))).toBe(false)
  // Choosing the data folder itself is the default, not a custom place.
  expect(requestRecordsFolder(data, data, now)).toEqual({ file: join(data, 'history.sqlite') })
})

test('usage separates what can be thrown away, the records and the rest', async () => {
  const data = folder(), chosen = folder()
  fs.mkdirSync(join(data, 'Cache', 'Cache_Data'), { recursive: true }); fs.writeFileSync(join(data, 'Cache', 'Cache_Data', 'a'), 'x'.repeat(300))
  fs.mkdirSync(join(data, 'Code Cache')); fs.writeFileSync(join(data, 'Code Cache', 'b'), 'x'.repeat(200))
  fs.mkdirSync(join(data, 'Local Storage')); fs.writeFileSync(join(data, 'Local Storage', 'c'), 'x'.repeat(40))
  fs.writeFileSync(join(data, 'settings.json'), 'x'.repeat(10))
  db(chosen, 'x'.repeat(1000))
  expect(await storageUsage(data, join(chosen, 'history.sqlite'))).toEqual({ cacheBytes: 500, recordsBytes: 1006, otherBytes: 50 })
  expect(await storageUsage(join(data, 'missing'), join(data, 'missing', 'history.sqlite'))).toEqual({ cacheBytes: 0, recordsBytes: 0, otherBytes: 0 })
})
