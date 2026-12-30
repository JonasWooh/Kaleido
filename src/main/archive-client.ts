import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ArchivedRoom, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'
import type { HistoryContext, HistoryExportOptions, HistorySearchQuery, HistorySearchResult, HistorySession } from '@shared/history'
import type { ExportControl } from './archive-export'
import type { AsyncArchive } from './buffered-archive'

/** SQLite and JSON encoding run off Electron's main thread, including reads and shutdown writes. */
export class ArchiveClient implements AsyncArchive {
  private worker?: Worker
  private sequence = 0
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; progress?: ExportControl['progress'] }>()
  /** `absorb`: databases whose messages the store takes in when it first opens (storage.ts). */
  constructor(private file: string, private readonly workerFile = join(__dirname, 'archive-worker.js'), private absorb: readonly string[] = []) {}
  /**
   * Where the records are, once a move at start-up has finished (index.ts). Only before anything was asked of the
   * worker: the database it opened stays the one it uses.
   */
  place(file: string, absorb: readonly string[] = []): void {
    if (this.worker) throw new Error('本地记录已打开')
    this.file = file; this.absorb = absorb
  }
  private rpc<T>(method: string, args: unknown[], signal?: SharedArrayBuffer, progress?: ExportControl['progress']): Promise<T> {
    if (!this.worker) {
      const worker = new Worker(this.workerFile, { workerData: { file: this.file, absorb: this.absorb } })
      this.worker = worker
      worker.on('message', (reply) => {
        const request = this.pending.get(reply.id)
        if (!request) return
        if (reply.progress) { request.progress?.(reply.progress); return }
        this.pending.delete(reply.id)
        if (reply.ok) request.resolve(reply.data)
        else request.reject(Object.assign(new Error(reply.error), reply.code === undefined ? {} : { code: reply.code }, reply.errcode === undefined ? {} : { errcode: reply.errcode }))
      })
      const fail = (error: Error): void => {
        if (this.worker !== worker) return
        this.worker = undefined
        for (const request of this.pending.values()) request.reject(error)
        this.pending.clear()
      }
      worker.on('error', fail)
      worker.on('exit', (code) => fail(new Error(`本地记录进程已退出 (${code})`)))
      // A worker started again after a fault has to be told the limit again; id 0 has no one waiting for its answer.
      if (this.limited() && method !== 'retention') worker.postMessage({ id: 0, method: 'retention', args: [this.keepDays, false, this.keepRooms] })
    }
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, progress })
      try { this.worker!.postMessage(signal ? { id, method, args, signal } : { id, method, args }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }
  /**
   * The session is ending (Windows shutdown or sign-out): the main thread may not get another turn, so it waits here,
   * blocked, while the worker (a thread of its own) writes. Gives up after `ms`; the worker may still finish.
   */
  appendNow(batches: RoomEventBatch[], ms: number): 'saved' | 'failed' | 'timeout' {
    const signal = new SharedArrayBuffer(4), state = new Int32Array(signal)
    this.rpc('append', [batches], signal).catch(() => {})
    Atomics.wait(state, 0, 0, ms)
    const result = Atomics.load(state, 0)
    return result === 1 ? 'saved' : result === 2 ? 'failed' : 'timeout'
  }
  mergeWarning(): Promise<string | undefined> { return this.absorb.length ? this.rpc('mergeWarning', []) : Promise.resolve(undefined) }
  append(batches: RoomEventBatch[]): Promise<void> { return this.rpc('append', [batches]) }
  boundary(roomId: number): Promise<number> { return this.rpc('boundary', [roomId]) }
  page(roomId: number, query: HistoryQuery): Promise<HistoryPage> { return this.rpc('page', [roomId, query]) }
  clear(roomId: number): Promise<void> { return this.rpc('clear', [roomId]) }
  rooms(): Promise<ArchivedRoom[]> { return this.rpc('rooms', []) }
  remember(roomId: number, name: string): Promise<void> { return this.rpc('remember', [roomId, name]) }
  search(query: HistorySearchQuery): Promise<HistorySearchResult> { return this.rpc('search', [query]) }
  context(roomId: number, seq: number, around?: number): Promise<HistoryContext> { return this.rpc('context', [roomId, seq, around]) }
  sessions(roomId: number): Promise<HistorySession[]> { return this.rpc('sessions', [roomId]) }
  exportFile(options: HistoryExportOptions, path: string, control?: ExportControl): Promise<number> {
    return this.rpc('exportFile', [options, path, control?.gate.state], undefined, control?.progress)
  }
  /**
   * How many records a keep-for limit of `days` would remove now, of every room but `except`. With nothing saved yet
   * there is nothing to count, and no worker is started for it.
   */
  expiredCount(days: number, except: readonly number[] = []): Promise<number> {
    if (!this.worker && !existsSync(this.file)) return Promise.resolve(0)
    return this.rpc('expiredCount', [days, except])
  }
  private keepDays = 0
  private keepRooms: Record<string, number> = {}
  private limited(): boolean { return this.keepDays > 0 || Object.values(this.keepRooms).some(days => days > 0) }
  /**
   * Records older than this many days are removed in the background; 0 keeps everything. `now`: the user just changed
   * it, so start in a second instead of half a minute after start-up. With no limit and no worker running, none is
   * started for this: the database is not opened until something is saved or read. `rooms`: the rooms with a limit of
   * their own (0: kept for good).
   */
  async setRetention(days: number, now = false, rooms: Record<string, number> = {}): Promise<void> {
    this.keepDays = days; this.keepRooms = { ...rooms }
    if (this.worker || this.limited()) await this.rpc('retention', [days, now, this.keepRooms])
  }
  /** Gives the space of removed records back to the disk; resolves with the bytes freed. */
  compact(): Promise<number> { return this.rpc('compact', []) }
  async close(): Promise<void> {
    if (!this.worker) return
    try { await this.rpc('close', []) }
    finally { await this.terminate() }
  }
  /** Stops the worker even if it is unresponsive; outstanding requests are rejected. */
  async terminate(): Promise<void> {
    const worker = this.worker
    if (!worker) return
    this.worker = undefined
    const error = new Error('本地记录进程已关闭')
    for (const request of this.pending.values()) request.reject(error)
    this.pending.clear()
    await worker.terminate()
  }
}
