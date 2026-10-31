import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { LedgerEntry, LedgerPreferences } from '../shared/ledger'
import type { LedgerDb } from './ledger'

/** Payments are rare, so the ledger writes synchronously on the main thread, apart from the danmaku archive. */
export class SqliteLedgerDb implements LedgerDb {
  private db?: DatabaseSync
  constructor(private readonly file: string) {}

  private database(): DatabaseSync {
    if (this.db) return this.db
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS entries_at ON entries(at);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
    this.db = db
    return db
  }

  all(): LedgerEntry[] {
    const entries: LedgerEntry[] = []
    for (const row of this.database().prepare('SELECT payload FROM entries ORDER BY at DESC, id').all()) {
      try { entries.push(JSON.parse(String(row.payload)) as LedgerEntry) } catch { /* skip a damaged row */ }
    }
    return entries
  }

  put(entry: LedgerEntry): void {
    this.database().prepare('INSERT INTO entries(id, at, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload')
      .run(entry.id, entry.at, JSON.stringify(entry))
  }

  clear(): void { this.database().exec('DELETE FROM entries') }

  preferences(): unknown {
    const row = this.database().prepare("SELECT value FROM meta WHERE key = 'preferences'").get()
    try { return row ? JSON.parse(String(row.value)) : undefined } catch { return undefined }
  }

  savePreferences(value: LedgerPreferences): void {
    this.database().prepare("INSERT INTO meta(key, value) VALUES ('preferences', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(value))
  }

  close(): void { this.db?.close(); this.db = undefined }
}
