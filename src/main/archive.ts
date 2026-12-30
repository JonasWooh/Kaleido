import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { setImmediate as yieldToWorker } from 'node:timers/promises'
import type { ArchivedRoom, ChatEvent, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'
import { exportHeader, exportLine, ftsQuery, historyKind, indexedFields, SessionBuilder, type HistoryContext, type HistoryExportOptions, type HistorySearchHit, type HistorySearchQuery, type HistorySearchResult, type HistorySession } from '../shared/history'
import type { ExportControl } from './archive-export'
import { MAX_HISTORY_WINDOW_IDS } from '../shared/messageMemory'

/** writeSync can make partial progress, even in the middle of a multi-byte character. */
export function writeExportChunk(fd: number, text: string, write = writeSync): void {
  const bytes = Buffer.from(text)
  for (let offset = 0; offset < bytes.length;) {
    const n = write(fd, bytes, offset, bytes.length - offset)
    if (!Number.isSafeInteger(n) || n <= 0 || n > bytes.length - offset) throw new Error('导出文件写入失败')
    offset += n
  }
}

const MAX_WINDOW_IDS = MAX_HISTORY_WINDOW_IDS
const SEARCH_PAGE = 50
/** Most records on each side of a hit that one read returns. */
const MAX_CONTEXT = 60
/** Fewer removed records than this are never worth a pass over the search index. */
const TIDY_MIN = 20_000
/** Keep the span (including holes). Separate aggregates let SQLite use the
 * two ends of the rowid tree. Putting both in one SELECT scans every row. */
export const SEQUENCE_SPAN = 'SELECT COALESCE((SELECT MAX(seq) FROM events) - (SELECT MIN(seq) FROM events) + 1, 0) AS n'
/**
 * Search reads the index newest first in stretches of sequence numbers, starting with this many; a stretch that was
 * quick makes the next one twice as long. Room and type are checked inside SQLite, so a common word in a small room
 * does not hand every other room's record to JS.
 * The budget is only checked between stretches, so the longest stretch bounds how far one request can run over it
 * when a word rare in recent records is common further back: 1M sequence numbers are about one budget even when a
 * third of them match.
 */
const SEARCH_SPAN = 100_000
const MAX_SEARCH_SPAN = 1_000_000
/** One request reads stretches for about this long, then says how far it got; the worker serves other requests between. */
const SEARCH_BUDGET_MS = 250
const EVENT_TIME = "CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload, '$.ts'), 0) ELSE 0 END"
const EXPORT_CHUNK = 2000
const EXPORT_PROGRESS_MS = 150
const SESSION_CACHE_ROOMS = 8
const LATEST_ROOM_SEQUENCE = 'SELECT MAX(seq) AS seq FROM events WHERE room = ?'

/** Lazy, indexed local storage. Arrival sequence (not remote timestamps) defines paging. */
export class ArchiveStore {
  private db?: DatabaseSync
  private appendStatements?: { insert: StatementSync; index: StatementSync }
  private pageStatements?: { first: StatementSync; byId: StatementSync; page: StatementSync; newer: StatementSync }
  private latestRoomSequence?: StatementSync
  /** Every record is in `room_totals`; false until that has been read from the database or reached by counting. */
  private totalsReady = false
  private tidying?: { steps: number; idle?: number }
  /** Least recently used room first. Only the finished summaries are kept. */
  private readonly sessionCache = new Map<number, { seq: number; sessions: HistorySession[]; builder: SessionBuilder }>()
  private deletionGeneration = 0
  private readonly leftovers: string[]
  private unmerged = false
  /** Set when the worker is closing: long reads (exports, summaries) give up at their next step. */
  private stopping = false
  stopReads(): void { this.stopping = true }
  private checkStopping(): void { if (this.stopping) throw new Error('应用正在退出，已取消') }

  /** Only called at startup when a previous database was actually found. */
  mergeWarning(): string | undefined {
    this.database()
    return this.unmerged ? '部分记录库未能合并，已保留原文件' : undefined
  }
  /** `absorb`: databases of runs that could not reach this one (storage.ts), oldest first. */
  constructor(private readonly file: string, absorb: readonly string[] = []) { this.leftovers = [...absorb] }

  /**
   * Takes in the messages of each left-over database in the order they arrived, then removes it. This runs when the
   * database opens, before anything new is saved, so they come after what was here and before what follows. A message
   * already here is skipped; a file that cannot be read is kept as it is and tried again at the next start.
   */
  private absorb(db: DatabaseSync): void {
    for (const file of this.leftovers.splice(0)) {
      if (!existsSync(file)) continue
      try {
        const other = new DatabaseSync(file, { readOnly: true })
        try {
          const tables = new Set(other.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row.name)))
          const fields = other.prepare('PRAGMA table_info(events)').all()
          const known = new Set(['events', 'sqlite_sequence', 'room_names', 'room_totals', 'totals_backfill', 'fts_backfill', 'index_debt',
            'events_fts', 'events_fts_data', 'events_fts_idx', 'events_fts_content', 'events_fts_docsize', 'events_fts_config', 'sqlite_stat1', 'sqlite_stat4'])
          const unique = other.prepare(`SELECT 1 FROM pragma_index_list('events') i WHERE i.[unique] = 1 AND i.partial = 0
            AND (SELECT group_concat(name) FROM pragma_index_info(i.name)) = 'room,id'`).get()
          if (!unique || !tables.has('events') || [...tables].some(table => !known.has(table)) || other.prepare('PRAGMA user_version').get()?.user_version !== 0 ||
            fields.map(field => field.name).join(',') !== 'seq,room,id,payload' || fields[0].pk !== 1 || fields.slice(1).some(field => !field.notnull) ||
            fields.map(field => String(field.type).toUpperCase()).join(',') !== 'INTEGER,INTEGER,TEXT,TEXT') {
            throw new Error('无法识别记录库，已保留原文件')
          }
          {
            const insert = db.prepare('INSERT OR IGNORE INTO events(room, id, payload) VALUES (?, ?, ?)')
            const index = db.prepare('INSERT INTO events_fts(rowid, body, sender) VALUES (?, ?, ?)')
            const name = db.prepare('INSERT INTO room_names(room,name) VALUES (?,?) ON CONFLICT(room) DO UPDATE SET name=excluded.name')
            const exists = db.prepare('SELECT 1 FROM events WHERE room = ? AND id = ?')
            db.exec('BEGIN')
            try {
              for (const row of other.prepare('SELECT room, id, payload FROM events ORDER BY seq').iterate()) {
                const saved = insert.run(Number(row.room), String(row.id), String(row.payload))
                if (!saved.changes) {
                  if (!exists.get(Number(row.room), String(row.id))) throw new Error('合并记录失败，已保留原文件')
                  continue
                }
                let fields
                try { fields = indexedFields(JSON.parse(String(row.payload)) as ChatEvent) } catch { continue } // Damaged record: kept, not indexed.
                if (fields) index.run(Number(saved.lastInsertRowid), fields.text, fields.name)
              }
              if (tables.has('room_names')) for (const row of other.prepare('SELECT room, name FROM room_names').all()) name.run(Number(row.room), String(row.name))
              db.exec('COMMIT')
            } catch (error) { db.exec('ROLLBACK'); throw error }
          }
        } finally { other.close() }
        for (const part of ['', '-wal', '-shm']) rmSync(file + part, { force: true })
      } catch (error) {
        this.unmerged = true
        console.error('[archive] could not take in', file, error)
      }
    }
  }

  private database(): DatabaseSync {
    if (this.db) return this.db
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
        UNIQUE(room, id));
      CREATE INDEX IF NOT EXISTS events_room_seq ON events(room, seq);
      CREATE INDEX IF NOT EXISTS events_expiry ON events(${EVENT_TIME});
      CREATE INDEX IF NOT EXISTS events_room_expiry ON events(room, ${EVENT_TIME});
      CREATE TABLE IF NOT EXISTS room_names (room INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(body, sender, content='', contentless_delete=1, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS fts_backfill (id INTEGER PRIMARY KEY CHECK (id = 1), cursor INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS room_totals (room INTEGER PRIMARY KEY, count INTEGER NOT NULL, bytes INTEGER NOT NULL, latest INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS totals_backfill (id INTEGER PRIMARY KEY CHECK (id = 1), cursor INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS index_debt (id INTEGER PRIMARY KEY CHECK (id = 1), removed INTEGER NOT NULL);
      INSERT OR IGNORE INTO index_debt(id, removed) VALUES (1, 0);
      CREATE TRIGGER IF NOT EXISTS events_totals AFTER INSERT ON events BEGIN
        INSERT OR IGNORE INTO room_totals(room, count, bytes, latest) VALUES (NEW.room, 0, 0, 0);
        UPDATE room_totals SET count = count + 1, bytes = bytes + length(CAST(NEW.payload AS BLOB)), latest = max(latest, NEW.seq) WHERE room = NEW.room;
      END;`)
    // Records from before the index existed are indexed newest first, in the background; new ones as they are saved.
    db.exec('INSERT OR IGNORE INTO fts_backfill(id, cursor) SELECT 1, COALESCE(MAX(seq), 0) FROM events')
    // The same for each room's totals (the list of saved rooms): the trigger above counts every record saved from now
    // on, in the transaction that saves it and whichever statement does the saving; the ones already here are counted
    // in steps (`backfillTotals`). A record a duplicate insert skips fires no trigger, so it is not counted twice.
    db.exec('INSERT OR IGNORE INTO totals_backfill(id, cursor) SELECT 1, COALESCE(MAX(seq), 0) FROM events')
    // Left to itself the index rewrites a whole segment, inside the transaction that removes records, once a tenth of
    // it is gone: 0.2-0.5 s at 300 thousand records and more as it grows, with saving and paging waiting behind it.
    // Switched off; what removing leaves behind is cleared in short steps instead (`tidyIndex`).
    if (Number(db.prepare("SELECT v FROM events_fts_config WHERE k = 'deletemerge'").get()?.v ?? -1) !== 0) db.exec("INSERT INTO events_fts(events_fts, rank) VALUES('deletemerge', 0)")
    this.absorb(db)
    this.db = db
    return db
  }

  /** Indexes one batch of older records. Returns false when nothing is left. */
  backfill(limit = 2000): boolean {
    const db = this.database()
    const cursor = Number(db.prepare('SELECT cursor FROM fts_backfill WHERE id = 1').get()?.cursor ?? 0)
    if (cursor <= 0) return false
    const rows = db.prepare('SELECT seq, payload FROM events WHERE seq <= ? ORDER BY seq DESC LIMIT ?').all(cursor, limit)
    const insert = db.prepare('INSERT INTO events_fts(rowid, body, sender) VALUES (?, ?, ?)')
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        let fields
        try { fields = indexedFields(JSON.parse(String(row.payload)) as ChatEvent) } catch { continue } // Damaged record: skip it.
        if (fields) insert.run(Number(row.seq), fields.text, fields.name)
      }
      const next = rows.length ? Number(rows.at(-1)!.seq) - 1 : 0
      db.prepare('UPDATE fts_backfill SET cursor = ? WHERE id = 1').run(next)
      db.exec('COMMIT')
      return next > 0
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  /**
   * Counts one stretch of the records that were here before the totals existed, newest first. Returns false when
   * nothing is left. Each step is one short transaction, so saving and paging go on between them.
   */
  backfillTotals(span = 10_000): boolean {
    if (this.totalsReady) return false
    const db = this.database()
    const cursor = Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0)
    // Straight to the next record that exists: cleared rooms leave long empty stretches of sequence numbers.
    const top = cursor > 0 ? Number(db.prepare('SELECT MAX(seq) AS seq FROM events WHERE seq <= ?').get(cursor)?.seq ?? 0) : 0
    const next = Math.max(0, top - span)
    db.exec('BEGIN')
    try {
      if (top > 0) db.prepare(`INSERT INTO room_totals(room, count, bytes, latest)
        SELECT room, COUNT(*), SUM(length(CAST(payload AS BLOB))), MAX(seq) FROM events WHERE seq > ? AND seq <= ? GROUP BY room
        ON CONFLICT(room) DO UPDATE SET count = count + excluded.count, bytes = bytes + excluded.bytes, latest = max(latest, excluded.latest)`).run(next, top)
      db.prepare('UPDATE totals_backfill SET cursor = ? WHERE id = 1').run(next)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    this.totalsReady = next <= 0
    return !this.totalsReady
  }

  /**
   * Newest first, a page at a time. A page is full at `SEARCH_PAGE` hits; otherwise the request stops after about
   * `budget` ms and says where it got to (`before`, and the time of that record as `reached`), so a word that is
   * everywhere except in the chosen room costs a few short requests instead of one long one.
   */
  search(query: HistorySearchQuery, budget = SEARCH_BUDGET_MS, firstSpan = SEARCH_SPAN): HistorySearchResult {
    if (!query || typeof query.text !== 'string' || query.text.length > 200) throw new Error('无效的搜索内容')
    const match = ftsQuery(query.text), db = this.database()
    const indexing = Number(db.prepare('SELECT cursor FROM fts_backfill WHERE id = 1').get()?.cursor ?? 0) > 0
    const before = Number.isSafeInteger(query.before) && query.before! > 0 ? query.before! : Number.MAX_SAFE_INTEGER
    const roomId = Number.isSafeInteger(query.roomId) && query.roomId! > 0 ? query.roomId! : undefined
    const kinds = Array.isArray(query.kinds) && query.kinds.length ? JSON.stringify(query.kinds) : undefined
    // Separate subqueries: each is one step in an index, where MIN and MAX together would read the whole room.
    const range = roomId === undefined ? db.prepare('SELECT (SELECT MIN(seq) FROM events) AS low, (SELECT MAX(seq) FROM events) AS high').get()
      : db.prepare('SELECT (SELECT MIN(seq) FROM events WHERE room = ?) AS low, (SELECT MAX(seq) FROM events WHERE room = ?) AS high').get(roomId, roomId)
    if (range?.low == null || range.high == null) return { hits: [], hasMore: false, indexing }
    const newer = query.after !== undefined
    if (newer && (!Number.isSafeInteger(query.after) || query.after! <= 0 || query.after! >= before)) throw new Error('无效的搜索范围')
    const low = Math.max(Number(range.low), newer ? query.after! + 1 : 1)
    const high = Math.min(before, Number(range.high) + 1)
    // The index outside, in its own order (CROSS JOIN keeps SQLite from turning it round); each match is one step in
    // the records' primary key. The JSON test keeps a damaged record from failing the whole query.
    const stretch = db.prepare(`SELECT f.rowid AS seq, e.room, e.payload, n.name FROM events_fts f CROSS JOIN events e ON e.seq = f.rowid
      LEFT JOIN room_names n ON n.room = e.room
      WHERE f.events_fts MATCH ? AND f.rowid < ? AND f.rowid >= ?${roomId === undefined ? '' : ' AND e.room = ?'}${kinds === undefined ? ''
        : " AND CASE WHEN json_valid(e.payload) THEN json_extract(e.payload, '$.kind') END IN (SELECT value FROM json_each(?))"}
      ORDER BY f.rowid ${newer ? 'ASC' : 'DESC'}`)
    const filters = [...(roomId === undefined ? [] : [roomId]), ...(kinds === undefined ? [] : [kinds])]
    const hits: HistorySearchHit[] = []
    const started = performance.now()
    let edge = newer ? low : high, span = firstSpan, cursor: number | undefined
    while (newer ? edge < high : edge > low) {
      const from = newer ? edge : Math.max(low, edge - span)
      const to = newer ? Math.min(high, edge + span) : edge
      const began = performance.now()
      for (const found of stretch.iterate(match, to, from, ...filters)) {
        const seq = Number(found.seq)
        if (hits.length >= SEARCH_PAGE) { cursor = newer ? seq - 1 : seq + 1; break }
        let event: ChatEvent
        try { event = JSON.parse(String(found.payload)) as ChatEvent } catch { continue }
        if (query.uid && !('uid' in event && event.uid === query.uid)) continue
        if ((query.from !== undefined && event.ts < query.from) || (query.to !== undefined && event.ts > query.to)) continue
        hits.push({ seq, roomId: Number(found.room), roomName: String(found.name ?? ''), event })
      }
      if (cursor !== undefined) break
      edge = newer ? to : from
      if (hits.length >= SEARCH_PAGE || performance.now() - started >= budget) break
      const took = performance.now() - began
      if (took < budget / 16) span = Math.min(MAX_SEARCH_SPAN, span * 2)
      else if (took > budget / 2) span = Math.max(firstSpan / 10, Math.floor(span / 2))
    }
    if (newer) hits.reverse() // The list is always newest first.
    if (cursor === undefined && (newer ? edge < high : edge > low)) cursor = newer ? edge - 1 : edge
    if (cursor === undefined) return { hits, hasMore: false, indexing }
    // Of any room: everything saved since that record has been looked through.
    const reached = Number(db.prepare(`SELECT ${EVENT_TIME} AS ts FROM events WHERE seq ${newer ? '<=' : '>='} ?
      ORDER BY seq ${newer ? 'DESC' : 'ASC'} LIMIT 1`).get(cursor)?.ts ?? 0)
    return { hits, hasMore: true, ...(newer ? { after: cursor } : { before: cursor }), ...(reached > 0 ? { reached } : {}), indexing }
  }

  /**
   * How many records a keep-for limit of `cutoff` for every room would remove now: of every room but `except` (the
   * rooms with a limit of their own). Counted in the time indexes, without reading a record.
   */
  expiredCount(cutoff: number, except: readonly number[] = []): number {
    if (!this.db && !existsSync(this.file)) return 0
    const db = this.database()
    const all = db.prepare(`SELECT COUNT(*) AS n FROM events WHERE ${EVENT_TIME} < ?`)
    const room = db.prepare(`SELECT COUNT(*) AS n FROM events WHERE room = ? AND ${EVENT_TIME} < ?`)
    const count = (id?: number): number => Number((id === undefined ? all.get(cutoff) : room.get(id, cutoff))?.n ?? 0)
    const own = [...new Set(except)].filter(id => Number.isSafeInteger(id) && id > 0)
    return Math.max(0, count() - own.reduce((sum, id) => sum + count(id), 0))
  }

  /** The messages around a search hit. */
  context(roomId: number, seq: number, around = 8): HistoryContext {
    this.checkRoom(roomId)
    if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('无效的记录位置')
    const db = this.database()
    around = Number.isSafeInteger(around) ? Math.max(1, Math.min(MAX_CONTEXT, around)) : 8
    const read = (rows: Record<string, unknown>[]) => rows.map(r => JSON.parse(String(r.payload)) as ChatEvent)
    const before = db.prepare('SELECT seq, payload FROM events WHERE room = ? AND seq <= ? ORDER BY seq DESC LIMIT ?').all(roomId, seq, around + 1).reverse()
    const older = read(before)
    const newer = read(db.prepare('SELECT payload FROM events WHERE room = ? AND seq > ? ORDER BY seq LIMIT ?').all(roomId, seq, around))
    // `before`: where paging further back continues (the column showing a search hit, see useRoomTimeline).
    return { events: [...older, ...newer], hitId: Number(before.at(-1)?.seq) === seq ? older.at(-1)!.id : '', before: Number(before[0]?.seq ?? seq) }
  }

  /** Reuse unchanged summaries, or scan one WAL snapshot and yield so paging and recording can continue. */
  async sessions(roomId: number): Promise<HistorySession[]> {
    this.checkRoom(roomId)
    this.checkStopping()
    const db = this.database()
    const generation = this.deletionGeneration
    const cached = this.sessionCache.get(roomId)
    if (cached && cached.seq === this.lastSequence(roomId)) {
      this.sessionCache.delete(roomId)
      this.sessionCache.set(roomId, cached)
      return structuredClone(cached.sessions)
    }
    const reader = new DatabaseSync(this.file, { readOnly: true })
    const builder = cached?.builder.fork() ?? new SessionBuilder()
    let seq: number, sessions: HistorySession[]
    try {
      // The version and the rows must describe the same snapshot, including when an append or clear
      // runs while the scan is yielding. Closing the read connection ends the transaction.
      reader.exec('BEGIN')
      seq = Number(reader.prepare(LATEST_ROOM_SEQUENCE).get(roomId)?.seq ?? 0)
      let scanned = 0
      for (const row of reader.prepare('SELECT seq, payload FROM events WHERE room = ? AND seq > ? ORDER BY seq').iterate(roomId, cached?.seq ?? 0)) {
        try { builder.add(JSON.parse(String(row.payload)) as ChatEvent, Number(row.seq)) } catch { /* damaged record */ }
        if (++scanned === 1024) {
          scanned = 0
          await yieldToWorker()
          this.checkStopping()
        }
      }
      sessions = builder.snapshot()
    } finally {
      reader.close()
    }
    if (generation === this.deletionGeneration && this.db === db && seq === this.lastSequence(roomId)) {
      this.sessionCache.delete(roomId)
      this.sessionCache.set(roomId, { seq, builder, sessions })
      if (this.sessionCache.size > SESSION_CACHE_ROOMS) this.sessionCache.delete(this.sessionCache.keys().next().value!)
    }
    return structuredClone(sessions)
  }

  /** Writes to a temporary file first, so a failure never leaves a half-written export under the chosen name. */
  async exportFile(options: HistoryExportOptions, path: string, control?: ExportControl): Promise<number> {
    this.checkRoom(options.roomId)
    const check = (): void => { this.checkStopping(); control?.gate.check() }
    check()
    const temporary = `${path}.${randomUUID()}.part`, kinds = new Set<string>(options.kinds)
    const fd = openSync(temporary, 'wx')
    let count = 0, closed = false
    let reader: DatabaseSync | undefined
    try {
      this.database()
      // The cursor owns one WAL snapshot while the primary connection services queued reads, writes and clears.
      reader = new DatabaseSync(this.file, { readOnly: true })
      // The room total belongs to this same snapshot. Reading it is constant
      // work even when a date or kind filter matches only a handful of rows.
      reader.exec('BEGIN')
      const total = control && Number(reader.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor) === 0
        ? Number(reader.prepare('SELECT count FROM room_totals WHERE room = ?').get(options.roomId)?.count ?? 0)
        : undefined
      let chunk = exportHeader(options), scanned = 0, lastReport = performance.now()
      for (const row of reader.prepare('SELECT payload FROM events WHERE room = ? ORDER BY seq').iterate(options.roomId)) {
        if (scanned && scanned % EXPORT_CHUNK === 0) {
          check()
          if (chunk) writeExportChunk(fd, chunk)
          chunk = ''
          if (control && performance.now() - lastReport >= EXPORT_PROGRESS_MS) {
            control.progress({ scanned, count, total })
            lastReport = performance.now()
          }
          await yieldToWorker()
          check()
        }
        scanned++
        let event: ChatEvent
        try { event = JSON.parse(String(row.payload)) as ChatEvent } catch { continue }
        const kind = historyKind(event)
        if (!kind || !kinds.has(kind)) continue
        if ((options.from !== undefined && event.ts < options.from) || (options.to !== undefined && event.ts > options.to)) continue
        const line = exportLine(event, options)
        if (!line) continue
        chunk += line; count++
      }
      check()
      if (!count) throw new Error('没有符合条件的记录')
      if (chunk) writeExportChunk(fd, chunk)
      // Do not retry close on a descriptor that may have been released.
      closed = true; closeSync(fd)
      control?.gate.commit()
      renameSync(temporary, path)
      return count
    } catch (error) {
      try { if (!closed) closeSync(fd) }
      finally { rmSync(temporary, { force: true }) }
      throw error
    } finally { reader?.close() }
  }

  boundary(roomId: number): number {
    this.checkRoom(roomId)
    return this.lastSequence(roomId) + 1
  }

  private lastSequence(roomId: number): number {
    const query = this.latestRoomSequence ??= this.database().prepare(LATEST_ROOM_SEQUENCE)
    return Number(query.get(roomId)?.seq ?? 0)
  }

  remember(roomId: number, name: string): void {
    this.checkRoom(roomId)
    if (name) this.database().prepare('INSERT INTO room_names(room,name) VALUES (?,?) ON CONFLICT(room) DO UPDATE SET name=excluded.name').run(roomId,name.slice(0,200))
  }

  rooms(): ArchivedRoom[] {
    const db = this.database()
    this.totalsReady ||= Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0) <= 0
    // One row per room from the kept totals. Until the older records are all counted, the totals are read from the
    // records themselves: right, and as slow as the database is large (every payload is read to measure it).
    const totals = this.totalsReady ? 'SELECT room, count, bytes, latest FROM room_totals WHERE count > 0'
      : 'SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes, MAX(seq) AS latest FROM events GROUP BY room'
    // One statement: the newest payload per room is joined back by its seq instead of queried per room.
    return db.prepare(`SELECT g.room, g.count, g.bytes, g.latest, n.name, l.payload AS latestPayload FROM (${totals}) g
      JOIN events l ON l.seq = g.latest LEFT JOIN room_names n ON n.room = g.room
      ORDER BY g.latest DESC`).all().map(row=>{
        let lastTs=0
        try { lastTs=Number(JSON.parse(String(row.latestPayload)).ts)||0 } catch { /* old or damaged timestamp */ }
        return {roomId:Number(row.room),name:String(row.name??''),count:Number(row.count),contentBytes:Number(row.bytes),lastTs}
      })
  }

  append(batches: RoomEventBatch[]): void {
    if (!batches.some((b) => b.events.some((e) => e.kind !== 'superchat-delete'))) return
    const db = this.database()
    const { insert, index } = this.appendStatements ??= {
      insert: db.prepare('INSERT OR IGNORE INTO events(room, id, payload) VALUES (?, ?, ?)'),
      index: db.prepare('INSERT INTO events_fts(rowid, body, sender) VALUES (?, ?, ?)'),
    }
    db.exec('BEGIN')
    try {
      for (const { roomId, events } of batches) for (const event of events) {
        if (event.kind === 'superchat-delete') continue
        const saved = insert.run(roomId, event.id, JSON.stringify(event))
        const fields = saved.changes ? indexedFields(event) : undefined
        if (fields) index.run(Number(saved.lastInsertRowid), fields.text, fields.name)
      }
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  page(roomId: number, query: HistoryQuery, limit = 100): HistoryPage {
    this.checkRoom(roomId)
    if (!query || !Number.isSafeInteger(query.before) || query.before! < 1) throw new Error('无效的历史记录游标')
    const db = this.database()
    const statements = this.pageStatements ??= {
      first: db.prepare('SELECT MIN(seq) AS seq FROM events WHERE room = ? AND id IN (SELECT value FROM json_each(?))'),
      byId: db.prepare('SELECT seq FROM events WHERE room = ? AND id = ?'),
      page: db.prepare('SELECT seq, payload FROM events WHERE room = ? AND seq < ? ORDER BY seq DESC LIMIT ?'),
      newer: db.prepare('SELECT seq, payload FROM events WHERE room = ? AND seq > ? ORDER BY seq LIMIT ?'),
    }
    const count = Math.max(1, Math.min(100, Math.trunc(limit)))
    if (typeof query.afterId === 'string') {
      const from = statements.byId.get(roomId, query.afterId)
      if (!from) return { events: [], before: query.before!, hasMore: false }
      const rows = statements.newer.all(roomId, Number(from.seq), count + 1)
      return { events: rows.slice(0, count).map((r) => JSON.parse(String(r.payload)) as ChatEvent), before: Number(from.seq), hasMore: rows.length > count }
    }
    let before = query.before!
    const ids = Array.isArray(query.windowIds) ? query.windowIds.filter((id) => typeof id === 'string').slice(0, MAX_WINDOW_IDS) : []
    if (ids.length) {
      // Every record that arrived after the window's first message is part of the window, so anything stored
      // before the window's oldest saved message is older than the whole window. Unsaved windows read from the newest record.
      const row = statements.first.get(roomId, JSON.stringify(ids))
      before = row?.seq == null ? Number.MAX_SAFE_INTEGER : Number(row.seq)
    } else if (typeof query.beforeId === 'string') {
      const matched = statements.byId.get(roomId, query.beforeId)
      if (matched) before = Number(matched.seq)
    }
    const rows = statements.page.all(roomId, before, count + 1)
    const selected = rows.slice(0, count)
    return { events: selected.map((r) => JSON.parse(String(r.payload)) as ChatEvent).reverse(),
      before: Number(selected.at(-1)?.seq ?? before), hasMore: rows.length > count }
  }

  clear(roomId: number): void {
    this.checkRoom(roomId)
    const db = this.database()
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM events_fts WHERE rowid IN (SELECT seq FROM events WHERE room = ?)').run(roomId)
      const gone = Number(db.prepare('DELETE FROM events WHERE room = ?').run(roomId).changes)
      db.prepare('UPDATE index_debt SET removed = removed + ? WHERE id = 1').run(gone)
      // Nothing of the room is left, counted yet or not, so its totals simply go; what it saves next starts them again.
      db.prepare('DELETE FROM room_totals WHERE room = ?').run(roomId)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    this.deletionGeneration++
    this.sessionCache.delete(roomId)
  }

  /** Remove at most one batch, including late arrivals interleaved with newer records. */
  private removeExpired(cutoff: number, limit: number, room?: number): number {
    const db = this.database()
    const where = room === undefined ? '' : 'room = ? AND '
    const rows = db.prepare(`SELECT seq, room, length(CAST(payload AS BLOB)) AS bytes FROM events
      WHERE ${where}${EVENT_TIME} < ? LIMIT ?`).all(...(room === undefined ? [] : [room]), cutoff, limit)
    if (!rows.length) return 0
    const ids = JSON.stringify(rows.map(row => Number(row.seq)))
    const cursor = Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0)
    const removed = new Map<number, { count: number; bytes: number }>()
    for (const row of rows) {
      const id = Number(row.room), delta = removed.get(id) ?? { count: 0, bytes: 0 }
      if (Number(row.seq) > cursor) { delta.count++; delta.bytes += Number(row.bytes) }
      removed.set(id, delta)
    }
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM events_fts WHERE rowid IN (SELECT value FROM json_each(?))').run(ids)
      db.prepare('DELETE FROM events WHERE seq IN (SELECT value FROM json_each(?))').run(ids)
      const less = db.prepare('UPDATE room_totals SET count = count - ?, bytes = bytes - ?, latest = COALESCE((SELECT MAX(seq) FROM events WHERE room = ? AND seq > ?), 0) WHERE room = ?')
      for (const [id, delta] of removed) less.run(delta.count, delta.bytes, id, cursor, id)
      db.prepare('UPDATE index_debt SET removed = removed + ? WHERE id = 1').run(rows.length)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    this.deletionGeneration++
    for (const id of removed.keys()) this.sessionCache.delete(id)
    return rows.length
  }

  prune(cutoff: number, limit = 2000): boolean {
    if (!this.db && !existsSync(this.file)) return false
    return this.removeExpired(cutoff, limit) === limit
  }

  /** Where `pruneRooms` carries on: rooms before this one were found to hold nothing old in this pass. */
  private pruneFrom = 0

  /**
   * `prune` for rooms that do not all share one limit: one stretch of one room's oldest records a step. `cutoffOf`
   * gives the time before which a room's records go, or nothing for a room that keeps everything. `only`: the rooms to
   * look at, when the others keep everything anyway. Returns true while more may be left.
   *
   * Timestamp indexes also cover messages imported or received out of time order.
   */
  /** The limits changed: the next step looks at every room again. */
  restartPrune(): void { this.pruneFrom = 0 }

  pruneRooms(cutoffOf: (roomId: number) => number | undefined, only?: readonly number[], limit = 2000): boolean {
    if (!this.db && !existsSync(this.file)) return false
    const db = this.database()
    // Each room is one seek in the room index, instead of a walk over every record.
    const rooms = only ? [...only].sort((a, b) => a - b) : db.prepare(`WITH RECURSIVE r(room) AS (SELECT MIN(room) FROM events
      UNION ALL SELECT (SELECT MIN(room) FROM events WHERE room > r.room) FROM r WHERE r.room IS NOT NULL)
      SELECT room FROM r WHERE room IS NOT NULL`).all().map(row => Number(row.room))
    for (const room of rooms) {
      if (room < this.pruneFrom) continue
      const cutoff = cutoffOf(room)
      if (cutoff === undefined) continue
      const removed = this.removeExpired(cutoff, limit, room)
      if (!removed) continue
      this.pruneFrom = removed === limit ? room : room + 1
      return true
    }
    this.pruneFrom = 0
    return false
  }

  /**
   * One short step of clearing removed records out of the search index. Returns true while more is left. Nothing is
   * done until what was removed since the last time is a fair share of the records (a tenth, and at least
   * `TIDY_MIN`); until then the removed entries only cost space, and searching skips them.
   *
   * The index's own clean-up is switched on for the length of one bounded `merge` and off again: asked for this way it
   * rewrites the segments that lost records a few pages at a time and carries on where the last step stopped, and new
   * records may be saved in between. (A negative page count, SQLite's "optimize in steps", is not usable here: with
   * records arriving between the steps it never finishes and piles up segments until saving fails.)
   */
  tidyIndex(pages = 8): boolean {
    if (!this.db && !existsSync(this.file)) return false
    const db = this.database()
    if (!this.tidying) {
      const debt = Number(db.prepare('SELECT removed FROM index_debt WHERE id = 1').get()?.removed ?? 0)
      if (debt < TIDY_MIN) return false
      const span = Number(db.prepare(SEQUENCE_SPAN).get()?.n ?? 0)
      if (debt < span / 10) return false
      // Far more steps than the clean-up needs (under 100 at 300 thousand records): a stop for a pass that would
      // otherwise go on with the small merges every newly saved record leaves to do.
      this.tidying = { steps: 200 + Math.ceil(span / 500) }
    }
    const changes = (): number => Number(db.prepare('SELECT total_changes() AS n').get()?.n ?? 0)
    const step = (merge: boolean): number => {
      const before = changes()
      db.exec('BEGIN')
      try {
        db.exec("INSERT INTO events_fts(events_fts, rank) VALUES('deletemerge', 10)")
        if (merge) db.prepare("INSERT INTO events_fts(events_fts, rank) VALUES('merge', ?)").run(pages)
        db.exec("INSERT INTO events_fts(events_fts, rank) VALUES('deletemerge', 0)")
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
      return changes() - before
    }
    // SQLite's test for "the merge found nothing to do" is fewer than two changes; the two switches count as well.
    this.tidying.idle ??= step(false)
    if (step(true) - this.tidying.idle >= 2 && --this.tidying.steps > 0) return true
    db.prepare('UPDATE index_debt SET removed = 0 WHERE id = 1').run()
    this.tidying = undefined
    return false
  }

  /**
   * Rewrites the file without the space that removed records left behind. Asked for by the user: it reads and writes
   * the whole database (seconds for hundreds of MB, and as much free disk space again), and nothing else is saved or
   * read meanwhile. Returns the bytes given back.
   */
  compact(): number {
    if (!this.db && !existsSync(this.file)) return 0
    const db = this.database()
    const size = (): number => Number(db.prepare('PRAGMA page_count').get()?.page_count ?? 0) * Number(db.prepare('PRAGMA page_size').get()?.page_size ?? 0)
    const before = size()
    // Prepared statements are made again afterwards; none may be in use while the file is rewritten.
    this.appendStatements = undefined; this.pageStatements = undefined; this.latestRoomSequence = undefined
    db.exec("INSERT INTO events_fts(events_fts) VALUES('optimize')")
    db.exec('UPDATE index_debt SET removed = 0 WHERE id = 1'); this.tidying = undefined
    db.exec('VACUUM')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    return Math.max(0, before - size())
  }

  close(): void {
    this.db?.close()
    this.db = undefined
    this.appendStatements = undefined
    this.pageStatements = undefined
    this.latestRoomSequence = undefined
    this.totalsReady = false
    this.sessionCache.clear()
  }
  private checkRoom(id: number): void {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('无效的房间号')
  }
}
