import { randomUUID } from 'node:crypto'
import { opendir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { RECORDINGS_PAGE, RECORDING_PARTS_PAGE, type RecordingDetails, type RecordingFile, type RecordingItem, type RecordingPage, type RecordingQuery, type RecordingScan } from '../shared/recordingLibrary'
import type { LibraryRequest, RecordingChange } from './recording-library'
import { fileState, inspectRecording, recordingPath, type IndexedFile } from './recorder/media'

/** Session boundaries are the recorder's. Neither dates nor similar file
 * names tell us whether a broadcast stopped, resumed or changed folders. */
const db = new DatabaseSync(workerData.file)
const run: string = workerData.run
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS shows (
    id TEXT PRIMARY KEY, roomId INTEGER NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL,
    startedAt INTEGER NOT NULL, kind TEXT NOT NULL, search TEXT NOT NULL, owner TEXT, error TEXT
  );
  CREATE INDEX IF NOT EXISTS by_time ON shows(startedAt, id);
  CREATE TABLE IF NOT EXISTS parts (
    id TEXT PRIMARY KEY, showId TEXT NOT NULL REFERENCES shows(id), number INTEGER NOT NULL,
    path TEXT NOT NULL, startedAt INTEGER NOT NULL, gap INTEGER NOT NULL,
    bytes INTEGER, ms INTEGER, entries TEXT, UNIQUE(showId, number)
  );
  CREATE INDEX IF NOT EXISTS by_path ON parts(path)`)

const insertShow = db.prepare('INSERT OR IGNORE INTO shows VALUES(?,?,?,?,?,?,?,?,NULL)')
const insertPart = db.prepare('INSERT INTO parts VALUES(?,?,?,?,?,?,?,?,?)')
const finish = db.prepare('UPDATE shows SET owner = NULL, error = ? WHERE id = ?')
const closePart = db.prepare('UPDATE parts SET bytes = ?, ms = ?, entries = ? WHERE showId = ? AND number = ?')
const legacy = db.prepare("SELECT s.id FROM parts p JOIN shows s ON s.id = p.showId WHERE path = ? AND s.kind = 'legacy'")
const known = db.prepare('SELECT 1 FROM parts WHERE path = ? LIMIT 1')
const normalize = (value: string): string => value.normalize('NFKC').toLowerCase()

function record(change: RecordingChange): void {
  if (change.type === 'finish') { finish.run(change.error || null, change.showId); return }
  const { number, saved } = change
  const entries = saved?.index ? JSON.stringify(saved.index) : null
  if (change.type === 'closed') {
    closePart.run(change.saved.bytes, change.saved.ms, entries, change.showId, number)
    return
  }
  const { show, path, at, gap } = change
  // A clip can finish while a folder scan is reading its header. Replace
  // the scan's provisional metadata, never the recording on disk.
  if (show.kind === 'clip') for (const row of legacy.all(path)) {
    db.prepare('DELETE FROM parts WHERE showId = ?').run(row.id)
    db.prepare('DELETE FROM shows WHERE id = ?').run(row.id)
  }
  insertShow.run(show.id, show.roomId, show.name, show.title, show.startedAt, show.kind,
    normalize([show.name, show.roomId, show.title].join('\n')), saved ? null : run)
  insertPart.run(randomUUID(), show.id, number, path, at, Number(gap), saved?.bytes ?? null, saved?.ms ?? null, entries)
}

function transaction(changes: RecordingChange[]): number {
  let applied = 0
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const change of changes) {
      if (change.type === 'open' && change.show.kind === 'legacy' && known.get(change.path)) continue
      record(change)
      applied++
    }
    db.exec('COMMIT')
    return applied
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

// Page the shows first. A November search need not sum a year's files.
function page({ text, before, day }: RecordingQuery, id?: string): RecordingPage {
  const where: string[] = [], args: (number | string)[] = []
  if (id) { where.push('id = ?'); args.push(id) }
  if (day) { where.push('startedAt >= ? AND startedAt < ?'); args.push(day.from, day.to) }
  if (before) { where.push('(startedAt, id) < (?, ?)'); args.push(before.at, before.id) }
  if (text.trim()) { where.push('instr(search, ?)'); args.push(normalize(text.trim())) }
  const rows = db.prepare(`WITH recent AS (
    SELECT * FROM shows ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY startedAt DESC, id DESC LIMIT ?
  )
  SELECT s.id, s.roomId, s.name, s.title, s.startedAt, s.kind, s.owner, s.error, COUNT(*) AS files,
    SUM(p.gap) AS gaps, TOTAL(p.bytes) AS bytes, TOTAL(p.ms) AS ms
    FROM recent s JOIN parts p ON p.showId = s.id
    GROUP BY s.id ORDER BY s.startedAt DESC, s.id DESC`).all(...args, RECORDINGS_PAGE + 1)
  const more = rows.length > RECORDINGS_PAGE
  if (more) rows.pop()
  const items = rows.map(row => {
    const { owner, error, ...show } = row
    const interrupted = error || (owner && owner !== run ? '上次录像未正常结束' : '')
    return { ...show, ...(interrupted ? { error: interrupted } : {}),
      phase: interrupted ? 'interrupted' : owner ? 'recording' : 'saved' } as RecordingItem
  })
  return { more, items }
}

// A power loss can leave the last part without a final size. The first
// query that includes that show stats only its unfinished files. Never
// count in-flight bytes twice, and never read a movie to guess duration.
const unfinished = db.prepare('SELECT id, path FROM parts WHERE showId = ? AND bytes IS NULL')
const recover = db.prepare('UPDATE parts SET bytes = ? WHERE id = ? AND bytes IS NULL')
async function measured(result: RecordingPage): Promise<RecordingPage> {
  await Promise.all(result.items.map(async item => {
    if (item.phase === 'saved') return
    for (const part of unfinished.all(item.id)) {
      const info = await fileState({ id: String(part.id), roomId: item.roomId, path: String(part.path), writing: false, bytes: 0 })
      if (info.state !== 'ready') continue
      item.bytes += info.bytes
      if (item.phase === 'interrupted') recover.run(info.bytes, part.id)
    }
  }))
  return result
}

const files = db.prepare(`SELECT id, number, path, startedAt, gap, bytes, ms, entries IS NOT NULL AS indexed
  FROM parts WHERE showId = ? AND number > ? ORDER BY number LIMIT ?`)
async function details(id: string, after: number): Promise<RecordingDetails> {
  const [item] = (await measured(page({ text: '' }, id))).items
  if (!item) throw Error('录像不存在')
  const rows = files.all(id, after, RECORDING_PARTS_PAGE + 1), more = rows.length > RECORDING_PARTS_PAGE
  if (more) rows.pop()
  const result = await Promise.all(rows.map(async row => {
    const path = String(row.path), id = String(row.id)
    const state = await fileState({ path, id, roomId: item.roomId, bytes: Number(row.bytes), writing: row.bytes === null && item.phase === 'recording' })
    return { id, number: Number(row.number), filename: basename(path), folder: dirname(path),
      startedAt: Number(row.startedAt), format: extname(path).slice(1) as RecordingFile['format'], ms: Number(row.ms),
      gap: !!row.gap, indexed: !!row.indexed, ...state }
  }))
  return { item, files: result, more }
}

const part = db.prepare(`SELECT p.path, p.bytes, s.owner, s.roomId FROM parts p JOIN shows s ON s.id = p.showId WHERE p.id = ?`)
const entries = db.prepare('SELECT entries FROM parts WHERE id = ?')
function lookup(id: string, playlist: boolean): IndexedFile | undefined {
  const row = part.get(id)
  if (!row) return
  const index = playlist && entries.get(id)?.entries
  return { id, path: String(row.path), bytes: Number(row.bytes), writing: row.bytes === null && row.owner === run, roomId: Number(row.roomId),
    ...(index ? { index: JSON.parse(String(index)) } : {}) }
}

let stopping = false
/** Only on the viewer's request, two levels in the configured folder.
 * Read headers, never video bodies. Yield to current recordings between
 * entries, and check again for a registration made during a disk read. */
async function find(folder: string): Promise<RecordingScan> {
  let added = 0, failed = 0
  const batch: RecordingChange[] = []
  const flush = () => {
    if (!batch.length) return
    added += transaction(batch)
    batch.length = 0
  }
  const root = await opendir(folder).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (root) for await (const dir of root) {
    if (stopping) break
    if (!dir.isDirectory() || !/_\d+$/.test(dir.name)) continue
    const path = join(folder, dir.name)
    const children = await opendir(path).catch(() => { failed++; return undefined })
    if (!children) continue
    for await (const file of children) {
      if (stopping) break
      if (!file.isFile()) continue
      const full = join(path, file.name), parsed = recordingPath(full)
      if (!parsed || known.get(full)) continue
      const { roomId, name, startedAt } = parsed
      const bytes = await inspectRecording(full, roomId).catch(() => 0)
      if (!bytes) { failed++; continue }
      batch.push({ type: 'open', show: { id: randomUUID(), roomId, name, title: '', startedAt, kind: 'legacy' },
        path: full, at: startedAt, number: 1, gap: false, saved: { bytes, ms: 0 } })
      if (batch.length === 100) flush()
    }
  }
  flush()
  return { added, failed }
}

async function answer(request: LibraryRequest): Promise<unknown> {
  switch (request.type) {
    case 'list': return measured(page(request.query))
    case 'details': return details(request.id, request.after)
    case 'file': return lookup(request.id, request.playlist)
    case 'find': return find(request.folder)
    case 'close': stopping = true; return
    default: transaction([request])
  }
}

const port = parentPort!
let active = 0, closeId: number | undefined
port.on('message', async ({ id, request }: { id: number; request: LibraryRequest }) => {
  active++
  try {
    const result = await answer(request)
    if (request.type === 'close') closeId = id
    else port.postMessage({ id, result })
  } catch {
    port.postMessage({ id, error: request.type === 'find' ? '无法查找旧录像，请检查录像文件夹' : '无法读取本地录像列表' })
  } finally {
    if (--active === 0 && stopping) {
      db.close()
      if (closeId !== undefined) port.postMessage({ id: closeId })
      port.close()
    }
  }
})
