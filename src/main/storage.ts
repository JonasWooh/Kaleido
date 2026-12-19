import * as nodeFs from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/** The HTTP cache (avatars, emoticons, covers) is Chromium's to trim; without a size it only grows. */
export const DISK_CACHE_BYTES = 128 * 1024 * 1024
/** Folders of the data folder that only hold what can be fetched or built again. */
const CACHE_FOLDERS = ['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache']

export const RECORDS_FILE = 'history.sqlite'
/** SQLite keeps its write-ahead log and index next to the database; the three move together or not at all. */
const RECORDS_PARTS = ['', '-wal', '-shm']
const STAGED_RECORDS = '.kaleido-records-copy'
const LOCATION_FILE = 'records-location.json'
/**
 * Where a run saves while the records' own folder cannot be reached (a drive not connected). A name of its own, in the
 * data folder: it never passes for the records themselves, and the next run that reaches them takes its messages in.
 */
export const OFFLINE_FILE = 'history-offline.sqlite'

/** `directory`: where the user wants the records (absent: the data folder). `applied`: where they are now. */
interface Location { directory?: string; applied?: string }
export interface RecordsPlace {
  /** The database this run uses. */
  file: string
  /** Set while a chosen folder is waiting for the next start. */
  pending?: string
  problem?: string
  /** Databases left by runs that could not reach the records, oldest first: their messages belong in `file` (archive.ts). */
  absorb?: string[]
}

type Fs = Pick<typeof nodeFs, 'accessSync' | 'copyFileSync' | 'existsSync' | 'mkdirSync' | 'readFileSync' | 'renameSync' | 'rmSync' | 'statSync' | 'unlinkSync' | 'writeFileSync'>

const same = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

function readLocation(userData: string, fs: Fs): Location {
  try {
    const saved = JSON.parse(fs.readFileSync(join(userData, LOCATION_FILE), 'utf8')) as Location
    const folder = (value: unknown): string | undefined => typeof value === 'string' && isAbsolute(value) && value.length < 1024 ? value : undefined
    return { directory: folder(saved?.directory), applied: folder(saved?.applied) }
  } catch { return {} }
}
/**
 * Written beside the file and renamed over it: a crash in the middle leaves the old location or the new one. A torn
 * file would read as "the default folder", start an empty database there, and that database would then refuse the
 * user's own folder ("already has records").
 */
function writeLocation(userData: string, location: Location, fs: Fs): void {
  const file = join(userData, LOCATION_FILE), temporary = `${file}.tmp`
  try {
    fs.writeFileSync(temporary, JSON.stringify(location))
    fs.renameSync(temporary, file)
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }) } catch { /* nothing to remove */ }
    throw error
  }
}
/**
 * What the start found of each folder it asked about, by folder. A drive that is slow to answer (a network share that is
 * gone answers only after its timeout) holds the start each time it is asked: `startRecords` asks it once.
 */
type Probes = Map<string, boolean>

function usable(folder: string, fs: Fs, probes?: Probes): boolean {
  const key = resolve(folder).toLowerCase(), known = probes?.get(key)
  if (known !== undefined) return known
  let ok: boolean
  try { fs.mkdirSync(folder, { recursive: true }); fs.accessSync(folder, nodeFs.constants.W_OK); ok = true } catch { ok = false }
  probes?.set(key, ok)
  return ok
}

// Until the staged main file is published, the original WAL and SHM still sit beside the retired main file.
function restoreSource(source: string, fs: Fs): void {
  if (fs.existsSync(source)) throw new Error('原目录中有两份记录，未覆盖，请先备份并检查')
  fs.renameSync(source + '.moving', source)
}

/**
 * What `stageRecords` did ahead of `prepareRecords` in this run: `true`, every part is copied beside the destination;
 * an Error, copying failed and the move is put off as if it had failed in `prepareRecords` itself.
 */
export type Staged = true | Error

const copiedWhole = (source: string, copy: string, fs: Fs): void => {
  if (fs.statSync(source).size !== fs.statSync(copy).size) throw new Error('复制不完整')
}

/** Copy first. Publishing the main file after its WAL commits the move. */
function moveRecords(from: string, to: string, fs: Fs, staged?: Staged): void {
  const source = join(from, RECORDS_FILE), target = join(to, RECORDS_FILE)
  const retired = source + '.moving', stage = join(to, STAGED_RECORDS)
  if (fs.existsSync(target + '.moving')) throw new Error('目标目录有尚未迁移完成的记录，未覆盖')
  if (fs.existsSync(retired)) {
    if (fs.existsSync(source)) throw new Error('原目录中有两份记录，未覆盖，请先备份并检查')
    // A published database consumes the stage. Both together mean someone else put a database here.
    if (fs.existsSync(target) && fs.existsSync(stage)) throw new Error('目标目录已有记录文件，未覆盖')
  }
  const copy = (part: string): void => {
    fs.copyFileSync(source + part, stage + part)
    copiedWhole(source + part, stage + part, fs)
  }
  if (fs.existsSync(source)) {
    if (staged instanceof Error) throw staged
    // Copied this run by `stageRecords`, and nothing has opened the database since.
    if (!staged) for (const part of RECORDS_PARTS) {
      if (fs.existsSync(source + part)) copy(part)
      else fs.rmSync(stage + part, { force: true })
    }
    fs.renameSync(source, retired)
  }
  if (fs.existsSync(retired)) {
    if (!fs.existsSync(target)) {
      for (const part of ['-wal', '-shm']) {
        if (fs.existsSync(stage + part)) fs.renameSync(stage + part, target + part)
        else if (!fs.existsSync(source + part)) fs.rmSync(target + part, { force: true })
      }
      fs.renameSync(stage, target)
    }
    for (const part of ['-wal', '-shm']) fs.rmSync(source + part, { force: true })
    fs.unlinkSync(retired)
  } else if (fs.existsSync(target)) {
    // Older versions moved the main file before its WAL.
    for (const part of ['-wal', '-shm']) {
      if (!fs.existsSync(source + part)) continue
      copy(part)
      fs.renameSync(stage + part, target + part)
      fs.unlinkSync(source + part)
    }
  }
}

/**
 * Called once, before the database is opened, so nothing holds the files. Carries out a move asked for in the last run.
 * Whatever goes wrong, the app starts with a usable database and says what happened; it never overwrites a database
 * that is already in the chosen folder, and never opens an empty one where the user expects their records without saying so.
 */
export function prepareRecords(userData: string, fs: Fs = nodeFs, staged?: Staged, probes?: Probes): RecordsPlace {
  const location = readLocation(userData, fs)
  const from = location.applied ?? userData, to = location.directory ?? userData
  const at = (folder: string): string => join(folder, RECORDS_FILE)
  const offline = join(userData, OFFLINE_FILE)
  const reachable = (folder: string): boolean => same(folder, userData) || usable(folder, fs, probes)
  /** The records are reached: whatever earlier runs saved without them goes back in. */
  const reached = (file: string, ...older: string[]): RecordsPlace => {
    const absorb = [...older, offline].filter(left => !same(left, file) && fs.existsSync(left))
    return { file, ...(absorb.length ? { absorb } : {}) }
  }
  if (same(from, to)) {
    // Versions before the file above saved such a run as an ordinary database in the data folder; it is taken in too.
    if (reachable(to)) {
      // A cancelled move in an older version could leave only the retired file behind.
      if (fs.existsSync(at(to) + '.moving')) {
        try { restoreSource(at(to), fs) }
        catch (error) { return { file: offline, problem: `恢复原记录失败：${error instanceof Error ? error.message : String(error)}。本次记录暂存在默认位置。` } }
      }
      return same(to, userData) ? reached(at(to)) : reached(at(to), at(userData))
    }
    return { file: offline, problem: `记录目录「${to}」不可用，本次记录暂存于默认位置，恢复后重启应用将自动合并。` }
  }
  if (!reachable(from)) {
    return { file: offline, pending: to, problem: `原记录目录「${from}」不可用，迁移未执行，本次记录暂存于默认位置，恢复后重启将继续迁移。` }
  }
  const fallback = (problem: string): RecordsPlace => fs.existsSync(at(from))
    ? { ...reached(at(from)), pending: to, problem: problem + '。记录仍保存在原位置。' }
    : { file: offline, pending: to, problem: problem + '。本次记录暂存在默认位置，下次启动会重试迁移。' }
  if (!usable(to, fs, probes)) return fallback(`记录文件夹「${to}」无法写入`)
  try {
    if (fs.existsSync(at(from)) && fs.existsSync(at(to))) {
      return { ...reached(at(from)), pending: to, problem: `「${to}」中已有记录文件（${RECORDS_FILE}），未覆盖；请移走该文件或更换目录。` }
    }
    moveRecords(from, to, fs, staged)
  } catch (error) {
    return fallback(`移动记录到「${to}」失败：${error instanceof Error ? error.message : String(error)}`)
  }
  // From here the records are in `to`, and this run must use them there whether or not the note below gets written:
  // opening the old place instead would start an empty database beside the real one. With the note missing, the next
  // start finds nothing left to move and writes it then.
  try {
    writeLocation(userData, { ...(location.directory ? { directory: location.directory, applied: location.directory } : {}) }, fs)
  } catch (error) {
    return { ...reached(at(to)), problem: `记录已移至「${to}」，但路径配置保存失败（${error instanceof Error ? error.message : String(error)}），下次启动再试。` }
  }
  return reached(at(to))
}

/**
 * The folders of a move `prepareRecords` would start by copying the whole database: asked last time, both folders
 * reachable, the records where they were and nothing in the way. A move an earlier run left half done is not one of
 * them; `prepareRecords` finishes it as before. Reads a small file and looks for a few others.
 */
export function recordsToStage(userData: string, fs: Fs = nodeFs, probes?: Probes): { from: string; to: string } | undefined {
  const location = readLocation(userData, fs)
  const from = location.applied ?? userData, to = location.directory ?? userData
  if (same(from, to)) return undefined
  const source = join(from, RECORDS_FILE), target = join(to, RECORDS_FILE)
  if (!(same(from, userData) || usable(from, fs, probes)) || !usable(to, fs, probes)) return undefined
  if (!fs.existsSync(source) || fs.existsSync(target) || fs.existsSync(source + '.moving') || fs.existsSync(target + '.moving')) return undefined
  return { from, to }
}

/**
 * Where the start finds the records, before anything opens them: a move to copy ahead (`stage`, for `stageRecords`),
 * or the place this run uses now. Asks each folder once for both: with a move pending to or from a network share that
 * is gone, asking `recordsToStage` and then `prepareRecords` held the start for two of its timeouts.
 */
export function startRecords(userData: string, fs: Fs = nodeFs): { stage: { from: string; to: string } } | { place: RecordsPlace } {
  const probes: Probes = new Map()
  const stage = recordsToStage(userData, fs, probes)
  return stage ? { stage } : { place: prepareRecords(userData, fs, undefined, probes) }
}

/**
 * The copying part of such a move, off the main thread (a large database on a slow drive takes a while, and the window
 * is up meanwhile). Nothing is renamed or removed here: `prepareRecords(…, staged)` publishes the copies as before, so a
 * run that ends in the middle leaves the records where they were. `move`: what `startRecords` just found, so the
 * folders are not asked again. Never rejects.
 */
export async function stageRecords(userData: string, fs: Fs = nodeFs, copyFile: (from: string, to: string) => Promise<void> = nodeFs.promises.copyFile,
  move = recordsToStage(userData, fs)): Promise<Staged | undefined> {
  if (!move) return undefined
  const source = join(move.from, RECORDS_FILE), stage = join(move.to, STAGED_RECORDS)
  try {
    for (const part of RECORDS_PARTS) {
      if (!fs.existsSync(source + part)) { fs.rmSync(stage + part, { force: true }); continue }
      await copyFile(source + part, stage + part)
      copiedWhole(source + part, stage + part, fs)
    }
    return true
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

/** Remembers where the records should go; `prepareRecords` moves them at the next start. `undefined` means the data folder. */
export function requestRecordsFolder(userData: string, folder: string | undefined, current: RecordsPlace, fs: Fs = nodeFs): RecordsPlace {
  const location = readLocation(userData, fs), target = folder ?? userData
  // While a run saves beside the records (their folder is not connected), the records are still where they were.
  const now = same(current.file, join(userData, OFFLINE_FILE)) ? location.applied ?? userData : dirname(current.file)
  if (folder !== undefined) {
    if (typeof folder !== 'string' || !isAbsolute(folder) || folder.length >= 1024) throw new Error('请选择一个文件夹')
    if (!usable(folder, fs)) throw new Error('该文件夹无法写入，请换一个')
    if (!same(folder, now) && fs.existsSync(join(folder, RECORDS_FILE))) throw new Error(`该目录已有记录文件（${RECORDS_FILE}），请移走该文件或更换目录`)
  }
  const previous = location.directory ?? userData
  const source = join(now, RECORDS_FILE)
  if (!same(previous, target) && !same(previous, now) && fs.existsSync(source + '.moving')) {
    // Changing the destination loses the reference to the staged files. Roll back first, or keep the old
    // request if publication may have completed already (the staged main file is gone or inaccessible).
    if (!fs.existsSync(join(previous, STAGED_RECORDS))) throw new Error('上次迁移尚未完成，请确认原目标目录可用后重启应用')
    restoreSource(source, fs)
  }
  writeLocation(userData, { ...(folder !== undefined && !same(folder, userData) ? { directory: folder } : {}), ...(!same(now, userData) ? { applied: now } : {}) }, fs)
  return { file: current.file, ...(current.absorb ? { absorb: current.absorb } : {}), ...(same(target, now) ? {} : { pending: target }) }
}

async function folderBytes(path: string): Promise<number> {
  let total = 0
  let entries: nodeFs.Dirent[]
  try { entries = await readdir(path, { withFileTypes: true }) } catch { return 0 }
  for (const entry of entries) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) total += await folderBytes(child)
    else if (entry.isFile()) total += await stat(child).then(info => info.size, () => 0)
  }
  return total
}

/** What the data folder holds, in three kinds: what can be thrown away, the records, and everything else. */
export async function storageUsage(userData: string, recordsFile: string): Promise<{ cacheBytes: number; recordsBytes: number; otherBytes: number }> {
  let cacheBytes = 0, otherBytes = 0
  const records = RECORDS_PARTS.flatMap(part => [RECORDS_FILE + part, OFFLINE_FILE + part])
  let entries: nodeFs.Dirent[] = []
  try { entries = await readdir(userData, { withFileTypes: true }) } catch { /* A folder that cannot be read counts as empty. */ }
  for (const entry of entries) {
    const child = join(userData, entry.name)
    if (entry.isDirectory()) { const bytes = await folderBytes(child); if (CACHE_FOLDERS.includes(entry.name)) cacheBytes += bytes; else otherBytes += bytes }
    else if (entry.isFile() && !records.includes(entry.name)) otherBytes += await stat(child).then(info => info.size, () => 0)
  }
  let recordsBytes = 0
  for (const part of RECORDS_PARTS) recordsBytes += await stat(recordsFile + part).then(info => info.size, () => 0)
  return { cacheBytes, recordsBytes, otherBytes }
}
