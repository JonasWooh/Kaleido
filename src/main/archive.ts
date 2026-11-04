import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ArchivedRoom, ChatEvent, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'
import { MAX_HISTORY_WINDOW_IDS } from '../shared/messageMemory'

const MAX_WINDOW_IDS = MAX_HISTORY_WINDOW_IDS

/** Lazy, indexed local storage. Arrival sequence (not remote timestamps) defines paging. */
export class ArchiveStore {
  private db?: DatabaseSync
  constructor(private readonly file: string) {}

  private database(): DatabaseSync {
    if (this.db) return this.db
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
        UNIQUE(room, id));
      CREATE INDEX IF NOT EXISTS events_room_seq ON events(room, seq);
      CREATE TABLE IF NOT EXISTS room_names (room INTEGER PRIMARY KEY, name TEXT NOT NULL);`)
    this.db = db
    return db
  }

  boundary(roomId: number): number {
    this.checkRoom(roomId)
    const row = this.database().prepare('SELECT MAX(seq) AS seq FROM events WHERE room = ?').get(roomId)
    return Number(row?.seq ?? 0) + 1
  }

  remember(roomId: number, name: string): void {
    this.checkRoom(roomId)
    if (name) this.database().prepare('INSERT INTO room_names(room,name) VALUES (?,?) ON CONFLICT(room) DO UPDATE SET name=excluded.name').run(roomId,name.slice(0,200))
  }

  rooms(): ArchivedRoom[] {
    // One statement: the newest payload per room is joined back by its seq instead of queried per room.
    return this.database().prepare(`SELECT g.room, g.count, g.bytes, g.latest, n.name, l.payload AS latestPayload FROM (
        SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes, MAX(seq) AS latest FROM events GROUP BY room
      ) g JOIN events l ON l.seq = g.latest LEFT JOIN room_names n ON n.room = g.room
      ORDER BY g.latest DESC`).all().map(row=>{
        let lastTs=0
        try { lastTs=Number(JSON.parse(String(row.latestPayload)).ts)||0 } catch { /* old or damaged timestamp */ }
        return {roomId:Number(row.room),name:String(row.name??''),count:Number(row.count),contentBytes:Number(row.bytes),lastTs}
      })
  }

  append(batches: RoomEventBatch[]): void {
    if (!batches.some((b) => b.events.some((e) => e.kind !== 'superchat-delete'))) return
    const db = this.database()
    const insert = db.prepare('INSERT OR IGNORE INTO events(room, id, payload) VALUES (?, ?, ?)')
    db.exec('BEGIN')
    try {
      for (const { roomId, events } of batches) for (const event of events) {
        if (event.kind !== 'superchat-delete') insert.run(roomId, event.id, JSON.stringify(event))
      }
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  page(roomId: number, query: HistoryQuery, limit = 100): HistoryPage {
    this.checkRoom(roomId)
    if (!query || !Number.isSafeInteger(query.before) || query.before! < 1) throw new Error('无效的历史记录游标')
    const db = this.database()
    let before = query.before!
    const ids = Array.isArray(query.windowIds) ? query.windowIds.filter((id) => typeof id === 'string').slice(0, MAX_WINDOW_IDS) : []
    if (ids.length) {
      // Every record that arrived after the window's first message is part of the window, so anything stored
      // before the window's oldest saved message is older than the whole window. Unsaved windows read from the newest record.
      const row = db.prepare('SELECT MIN(seq) AS seq FROM events WHERE room = ? AND id IN (SELECT value FROM json_each(?))')
        .get(roomId, JSON.stringify(ids))
      before = row?.seq == null ? Number.MAX_SAFE_INTEGER : Number(row.seq)
    } else if (typeof query.beforeId === 'string') {
      const matched = db.prepare('SELECT seq FROM events WHERE room = ? AND id = ?').get(roomId, query.beforeId)
      if (matched) before = Number(matched.seq)
    }
    const count = Math.max(1, Math.min(100, Math.trunc(limit)))
    const rows = db.prepare('SELECT seq, payload FROM events WHERE room = ? AND seq < ? ORDER BY seq DESC LIMIT ?')
      .all(roomId, before, count + 1)
    const selected = rows.slice(0, count)
    return { events: selected.map((r) => JSON.parse(String(r.payload)) as ChatEvent).reverse(),
      before: Number(selected.at(-1)?.seq ?? before), hasMore: rows.length > count }
  }

  clear(roomId: number): void {
    this.checkRoom(roomId)
    this.database().prepare('DELETE FROM events WHERE room = ?').run(roomId)
  }

  close(): void { this.db?.close(); this.db = undefined }
  private checkRoom(id: number): void {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('无效的房间号')
  }
}
