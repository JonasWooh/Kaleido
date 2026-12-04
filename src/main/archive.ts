import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { setImmediate as yieldToWorker } from 'node:timers/promises'
import type { ArchivedRoom, ChatEvent, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'
import { exportHeader, exportLine, ftsQuery, historyKind, indexedFields, SessionBuilder, type HistoryContext, type HistoryExportOptions, type HistorySearchHit, type HistorySearchQuery, type HistorySearchResult, type HistorySession } from '../shared/history'
import { MAX_HISTORY_WINDOW_IDS } from '../shared/messageMemory'

const MAX_WINDOW_IDS = MAX_HISTORY_WINDOW_IDS
const SEARCH_PAGE = 50
/** Most records on each side of a hit that one read returns. */
const MAX_CONTEXT = 60
/** Filters run after the index; this keeps a common word with a narrow filter from walking everything. */
const SEARCH_SCAN_LIMIT = 20_000
const EXPORT_CHUNK = 2000
const SESSION_CACHE_ROOMS = 8
const LATEST_ROOM_SEQUENCE = 'SELECT MAX(seq) AS seq FROM events WHERE room = ?'

/** Lazy, indexed local storage. Arrival sequence (not remote timestamps) defines paging. */
export class ArchiveStore {
  private db?: DatabaseSync
  private appendStatements?: { insert: StatementSync; index: StatementSync }
  private pageStatements?: { first: StatementSync; byId: StatementSync; page: StatementSync }
  private latestRoomSequence?: StatementSync
  /** Every record is in `room_totals`; false until that has been read from the database or reached by counting. */
  private totalsReady = false
  /** Least recently used room first. Only the finished summaries are kept. */
  private readonly sessionCache = new Map<number, { seq: number; sessions: HistorySession[] }>()
  private readonly leftovers: string[]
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
        const other = new DatabaseSync(file)
        try {
          const tables = new Set(other.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row.name)))
          if (tables.has('events')) {
            const insert = db.prepare('INSERT OR IGNORE INTO events(room, id, payload) VALUES (?, ?, ?)')
            const index = db.prepare('INSERT INTO events_fts(rowid, body, sender) VALUES (?, ?, ?)')
            const name = db.prepare('INSERT INTO room_names(room,name) VALUES (?,?) ON CONFLICT(room) DO UPDATE SET name=excluded.name')
            db.exec('BEGIN')
            try {
              for (const row of other.prepare('SELECT room, id, payload FROM events ORDER BY seq').iterate()) {
                const saved = insert.run(Number(row.room), String(row.id), String(row.payload))
                if (!saved.changes) continue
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
      } catch (error) { console.error('[archive] could not take in', file, error) }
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
      CREATE TABLE IF NOT EXISTS room_names (room INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(body, sender, content='', contentless_delete=1, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS fts_backfill (id INTEGER PRIMARY KEY CHECK (id = 1), cursor INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS room_totals (room INTEGER PRIMARY KEY, count INTEGER NOT NULL, bytes INTEGER NOT NULL, latest INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS totals_backfill (id INTEGER PRIMARY KEY CHECK (id = 1), cursor INTEGER NOT NULL);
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

  search(query: HistorySearchQuery): HistorySearchResult {
    if (!query || typeof query.text !== 'string' || query.text.length > 200) throw new Error('无效的搜索内容')
    const match = ftsQuery(query.text), db = this.database()
    const before = Number.isSafeInteger(query.before) && query.before! > 0 ? query.before! : Number.MAX_SAFE_INTEGER
    const kinds = query.kinds?.length ? new Set<string>(query.kinds) : undefined
    const row = db.prepare('SELECT e.room, e.payload, n.name FROM events e LEFT JOIN room_names n ON n.room = e.room WHERE e.seq = ?')
    const hits: HistorySearchHit[] = []
    let scanned = 0, last = before, stopped = false
    for (const found of db.prepare('SELECT rowid AS seq FROM events_fts WHERE events_fts MATCH ? AND rowid < ? ORDER BY rowid DESC').iterate(match, before)) {
      const seq = Number(found.seq)
      last = seq
      if (hits.length >= SEARCH_PAGE || ++scanned > SEARCH_SCAN_LIMIT) { stopped = true; break }
      const record = row.get(seq)
      if (!record || (query.roomId && Number(record.room) !== query.roomId)) continue
      let event: ChatEvent
      try { event = JSON.parse(String(record.payload)) as ChatEvent } catch { continue }
      if (kinds && !kinds.has(event.kind)) continue
      if (query.uid && !('uid' in event && event.uid === query.uid)) continue
      if ((query.from !== undefined && event.ts < query.from) || (query.to !== undefined && event.ts > query.to)) continue
      hits.push({ seq, roomId: Number(record.room), roomName: String(record.name ?? ''), event })
    }
    return { hits, hasMore: stopped, ...(stopped ? { before: last + 1 } : {}),
      indexing: Number(db.prepare('SELECT cursor FROM fts_backfill WHERE id = 1').get()?.cursor ?? 0) > 0 }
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
    const db = this.database()
    const cached = this.sessionCache.get(roomId)
    if (cached && cached.seq === this.lastSequence(roomId)) {
      this.sessionCache.delete(roomId)
      this.sessionCache.set(roomId, cached)
      return structuredClone(cached.sessions)
    }
    const reader = new DatabaseSync(this.file, { readOnly: true })
    let seq: number, sessions: HistorySession[]
    try {
      // The version and the rows must describe the same snapshot, including when an append or clear
      // runs while the scan is yielding. Closing the read connection ends the transaction.
      reader.exec('BEGIN')
      seq = Number(reader.prepare(LATEST_ROOM_SEQUENCE).get(roomId)?.seq ?? 0)
      const builder = new SessionBuilder()
      let scanned = 0
      for (const row of reader.prepare('SELECT payload FROM events WHERE room = ? ORDER BY seq').iterate(roomId)) {
        try { builder.add(JSON.parse(String(row.payload)) as ChatEvent) } catch { /* damaged record */ }
        if (++scanned === 1024) {
          scanned = 0
          await yieldToWorker()
        }
      }
      sessions = builder.finish()
    } finally {
      reader.close()
    }
    if (this.db === db && seq === this.lastSequence(roomId)) {
      this.sessionCache.delete(roomId)
      this.sessionCache.set(roomId, { seq, sessions: structuredClone(sessions) })
      if (this.sessionCache.size > SESSION_CACHE_ROOMS) this.sessionCache.delete(this.sessionCache.keys().next().value!)
    }
    return sessions
  }

  /** Writes to a temporary file first, so a failure never leaves a half-written export under the chosen name. */
  async exportFile(options: HistoryExportOptions, path: string): Promise<number> {
    this.checkRoom(options.roomId)
    const temporary = `${path}.part`, kinds = new Set<string>(options.kinds)
    const fd = openSync(temporary, 'w')
    let count = 0, closed = false
    let reader: DatabaseSync | undefined
    try {
      this.database()
      // The cursor owns one WAL snapshot while the primary connection services queued reads, writes and clears.
      reader = new DatabaseSync(this.file, { readOnly: true })
      let chunk = exportHeader(options), scanned = 0
      for (const row of reader.prepare('SELECT payload FROM events WHERE room = ? ORDER BY seq').iterate(options.roomId)) {
        if (++scanned === EXPORT_CHUNK) {
          if (chunk) writeSync(fd, chunk)
          chunk = ''; scanned = 0
          await yieldToWorker()
        }
        let event: ChatEvent
        try { event = JSON.parse(String(row.payload)) as ChatEvent } catch { continue }
        const kind = historyKind(event)
        if (!kind || !kinds.has(kind)) continue
        if ((options.from !== undefined && event.ts < options.from) || (options.to !== undefined && event.ts > options.to)) continue
        const line = exportLine(event, options)
        if (!line) continue
        chunk += line; count++
      }
      if (chunk) writeSync(fd, chunk)
      closeSync(fd); closed = true
      if (!count) throw new Error('没有符合条件的记录')
      renameSync(temporary, path)
      return count
    } catch (error) {
      if (!closed) closeSync(fd)
      rmSync(temporary, { force: true })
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
    const count = Math.max(1, Math.min(100, Math.trunc(limit)))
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
      db.prepare('DELETE FROM events WHERE room = ?').run(roomId)
      // Nothing of the room is left, counted yet or not, so its totals simply go; what it saves next starts them again.
      db.prepare('DELETE FROM room_totals WHERE room = ?').run(roomId)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    this.sessionCache.delete(roomId)
  }

  /**
   * Removes one stretch of the oldest records whose time is before `cutoff`. Returns true while more may be left.
   * Records are kept in the order they arrived, so the old ones are the start of the table: the first record that is
   * new enough ends the work, and a check with nothing to remove reads a single row. One short transaction a step,
   * like the backfills, so saving and paging go on in between. The file does not shrink (see `compact`); the freed
   * pages are used again, so with a limit in force it stops growing.
   */
  prune(cutoff: number, limit = 2000): boolean {
    // Nothing was ever saved: do not create a database just to find it empty.
    if (!this.db && !existsSync(this.file)) return false
    const db = this.database()
    const oldest = db.prepare("SELECT json_extract(payload, '$.ts') AS ts FROM events ORDER BY seq LIMIT 1").get()
    if (!oldest || Number(oldest.ts) >= cutoff) return false
    const rows = db.prepare("SELECT seq, room, length(CAST(payload AS BLOB)) AS bytes, json_extract(payload, '$.ts') AS ts FROM events ORDER BY seq LIMIT ?").all(limit)
    // A record without a readable time goes with the old ones around it.
    let end = rows.findIndex(row => Number(row.ts) >= cutoff)
    if (end < 0) end = rows.length
    const upTo = Number(rows[end - 1].seq)
    // Only records the totals already include are taken off them (`backfillTotals` counts downwards from its cursor).
    const counted = Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0)
    const removed = new Map<number, { count: number; bytes: number }>()
    for (const row of rows.slice(0, end)) {
      if (Number(row.seq) <= counted) continue
      const room = Number(row.room), total = removed.get(room) ?? { count: 0, bytes: 0 }
      total.count++; total.bytes += Number(row.bytes)
      removed.set(room, total)
    }
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM events_fts WHERE rowid IN (SELECT seq FROM events WHERE seq <= ?)').run(upTo)
      db.prepare('DELETE FROM events WHERE seq <= ?').run(upTo)
      const less = db.prepare('UPDATE room_totals SET count = count - ?, bytes = bytes - ? WHERE room = ?')
      for (const [room, total] of removed) less.run(total.count, total.bytes, room)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    // The summaries are keyed by each room's newest record, which removing old ones does not change.
    this.sessionCache.clear()
    return end === rows.length && rows.length === limit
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
